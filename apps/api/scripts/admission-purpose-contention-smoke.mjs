import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {admissionFixture} from './admission-fixture.mjs';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function verifyAdmissionPurposeContention(owner,env){
 const f=await admissionFixture(owner),{org,eventId,sessionId,members}=f,actor=members.supervisor,clients=[];
 const token=BigInt('0x'+randomUUID().replaceAll('-','').slice(0,14)).toString();
 const counts=async()=>{
  const result={};for(const table of ['event_admission_commands','event_admission_purposes','audit_events','outbox_events'])
   result[table]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${table} t WHERE organization_id=$1`,[org])).rows[0].rows;
  return result;
 };
 async function open(){const c=new pg.Client({connectionString:env.ADMIN_URL});await c.connect();clients.push(c);c.pid=(await c.query('SELECT pg_backend_pid() id')).rows[0].id;return c;}
 async function begin(c){await c.query('BEGIN');await c.query('SET LOCAL ROLE eventor_owner');await c.query("SET LOCAL statement_timeout='10s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor.member]);}
 async function observed(waiter,blocker){const until=Date.now()+8000;while(Date.now()<until){const row=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[waiter.pid])).rows[0];if(row?.wait_event_type==='Lock'&&row.blockers.includes(blocker.pid))return;await pause(10);}throw Error('Expected admission lock wait was not observed');}
 const expiry=async(seconds)=>(await owner.query("SELECT clock_timestamp()+make_interval(secs=>$1) expiry",[seconds])).rows[0].expiry;
 const assign=async(c,command,until)=>(await c.query("SELECT eogp.assign_admission_purpose($1,$2,$3,$4,$5,$6,$7,'gate_operator',ARRAY['validate','arrive'],$8) result",[org,actor.member,actor.session,eventId,sessionId,command,members.gate.member,until])).rows[0].result;
 try{
  const first=await open(),second=await open(),command=randomUUID(),until=await expiry(600);
  await begin(first);const original=await assign(first,command,until);
  await begin(second);let pending=assign(second,command,until).then(value=>({value}),error=>({error}));
  await observed(second,first);await first.query('COMMIT');let result=await pending;
  assert.ok(!result.error,result.error?.message);assert.equal(result.value.createdNow,false);assert.deepEqual(result.value.receipt,original.receipt);await second.query('COMMIT');
  // Clock expiry after an observed actual-session row lock wait.
  const before=await counts();await first.query('BEGIN');
  await first.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 second' WHERE id=$1",[actor.session]);
  await begin(second);pending=assign(second,randomUUID(),until).then(value=>({value}),error=>({error}));
  await observed(second,first);await first.query('SELECT pg_sleep(1.1)');await first.query('COMMIT');result=await pending;
  assert.equal(result.error?.code,'42501');await second.query('ROLLBACK');assert.deepEqual(await counts(),before);
  await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[actor.session]);
  // Hold the actual audit side effect, let the new duty expire naturally, then
  // verify its purpose/journal/audit/outbox are all rolled back at final checks.
  await owner.query(`CREATE FUNCTION eogp.test_admission_effect_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='${org}'::uuid AND NEW.action='event.admission.purpose.assign' THEN PERFORM pg_advisory_xact_lock(${token}::bigint);END IF;RETURN NEW;END;$$`);
  await owner.query('CREATE TRIGGER test_admission_effect_wait BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.test_admission_effect_wait()');
  const finalBefore=await counts();await first.query('BEGIN');await first.query('SELECT pg_advisory_xact_lock($1::bigint)',[token]);
  const short=await expiry(2);await begin(second);pending=assign(second,randomUUID(),short).then(value=>({value}),error=>({error}));
  await observed(second,first);
  while(!(await owner.query('SELECT clock_timestamp()>$1::timestamptz expired',[short])).rows[0].expired)await pause(50);
  await first.query('COMMIT');result=await pending;assert.equal(result.error?.code,'42501');await second.query('ROLLBACK');assert.deepEqual(await counts(),finalBefore);
  await owner.query('DROP TRIGGER test_admission_effect_wait ON eogp.audit_events');await owner.query('DROP FUNCTION eogp.test_admission_effect_wait()');
  // A mandatory outbox failure cannot leave a successfully assigned duty.
  await owner.query(`CREATE FUNCTION eogp.test_admission_effect_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='${org}'::uuid AND NEW.topic='event.admission.purpose_changed.v1' THEN RAISE EXCEPTION 'synthetic admission outbox failure' USING ERRCODE='P2699';END IF;RETURN NEW;END;$$`);
  await owner.query('CREATE TRIGGER test_admission_effect_fail BEFORE INSERT ON eogp.outbox_events FOR EACH ROW EXECUTE FUNCTION eogp.test_admission_effect_fail()');
  const failureBefore=await counts();await begin(second);await assert.rejects(assign(second,randomUUID(),until),error=>error.code==='P2699');await second.query('ROLLBACK');assert.deepEqual(await counts(),failureBefore);
  await owner.query('DROP TRIGGER test_admission_effect_fail ON eogp.outbox_events');await owner.query('DROP FUNCTION eogp.test_admission_effect_fail()');
  console.log('PASS observed same-command serialization, natural actual-session/final-effect duty expiry, and mandatory outbox failure with exact purpose/journal/audit/outbox rollback');
 }finally{
  for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}
  await owner.query('DROP TRIGGER IF EXISTS test_admission_effect_wait ON eogp.audit_events');await owner.query('DROP FUNCTION IF EXISTS eogp.test_admission_effect_wait()');
  await owner.query('DROP TRIGGER IF EXISTS test_admission_effect_fail ON eogp.outbox_events');await owner.query('DROP FUNCTION IF EXISTS eogp.test_admission_effect_fail()');
 }
}
