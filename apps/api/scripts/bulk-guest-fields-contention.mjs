import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Only the owned synthetic HTTP harness invokes this probe.
export async function verifyBulkFieldContention({owner,query,staff,org,actor,user,role,eventId,fieldId,selection}){
 const path=`/events/${eventId}/guest-custom-fields/${fieldId}/bulk-values`;
 async function snapshot(){const result={};for(const table of ['event_participations','guest_custom_field_values','audit_events','outbox_events','idempotency_records'])result[table]=(await query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) data FROM eogp.${table} t WHERE organization_id=$1`,[org]))[0].data;return result;}
 async function blocked(minimum=1){for(let n=0;n<150;n++){await owner.query('SELECT pg_stat_clear_snapshot()');const r=await owner.query('SELECT count(*)::integer n FROM pg_stat_activity WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid))>0');if(r.rows[0].n>=minimum)return;await sleep(20);}assert.fail('Bulk field request did not reach an observed PostgreSQL lock wait');}
 async function reset(){await query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL",[org,user]);await query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]);}
 async function lockEvent(){await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);await owner.query('SELECT id FROM eogp.events WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,eventId]);}
 const guests=await selection([0,1]);await lockEvent();
 const attempts=[staff.request(path,'PATCH',{guests,value:21}),staff.request(path,'PATCH',{guests,value:22})];
 let observationError;try{await blocked(2);}catch(e){observationError=e;}finally{await owner.query('COMMIT');}
 const outcomes=await Promise.all(attempts);if(observationError)throw observationError;assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,412]);
 for(const kind of ['session','grant']){
  const chosen=await selection([0,1]),before=await snapshot(),end=new Date(Date.now()+2500).toISOString();
  if(kind==='session')await query('UPDATE eogp.user_sessions SET expires_at=$3 WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL',[org,user,end]);
  else await query('UPDATE eogp.user_role_grants SET expires_at=$4 WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role,end]);
  await lockEvent();const attempt=staff.request(path,'PATCH',{guests:chosen,value:23});
  try{await blocked();await sleep(Math.max(0,Date.parse(end)-Date.now())+70);}finally{await owner.query('COMMIT');}
  try{const denied=await attempt;assert.equal(denied.status,403,JSON.stringify(denied.body));assert.deepEqual(await snapshot(),before,kind+' wait retained a partial effect');}finally{await reset();}
 }
 for(const stage of ['audit','cache','deferred']){
  const chosen=await selection([0,1]),before=await snapshot(),key=randomUUID(),relation=stage==='cache'?'idempotency_records':'audit_events',name='ci_bulk_field_'+stage+'_barrier';
  const condition=stage==='cache'?`NEW.operation_id='guest.field.bulk_set' AND NEW.idempotency_key='${key}'`:"NEW.action='guest.field.changed'";
  await query(`CREATE FUNCTION eogp.${name}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.organization_id='${org}'::uuid AND ${condition} THEN PERFORM pg_advisory_xact_lock(261078261);END IF;RETURN NEW;END;$$`);
  await query(`REVOKE ALL ON FUNCTION eogp.${name}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
  await query(`CREATE ${stage==='deferred'?'CONSTRAINT ':''}TRIGGER ${name} ${stage==='deferred'?'AFTER':'BEFORE'} ${stage==='cache'?'UPDATE':'INSERT'} ON eogp.${relation} ${stage==='deferred'?'DEFERRABLE INITIALLY DEFERRED ':''}FOR EACH ROW EXECUTE FUNCTION eogp.${name}()`);
  const end=new Date(Date.now()+2500).toISOString();await query('UPDATE eogp.user_sessions SET expires_at=$3 WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL',[org,user,end]);let attempt;
  try{
   await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(261078261)');attempt=staff.request(path,'PATCH',{guests:chosen,value:24},key);
   await blocked();await sleep(Math.max(0,Date.parse(end)-Date.now())+70);await owner.query('COMMIT');
   const denied=await attempt;assert.equal(denied.status,403,JSON.stringify(denied.body));assert.deepEqual(await snapshot(),before,stage+' retained partial fields/revisions/audits/outbox/receipt');
  }finally{await owner.query('ROLLBACK');if(attempt)await attempt;await query(`DROP TRIGGER IF EXISTS ${name} ON eogp.${relation}`);await query(`DROP FUNCTION IF EXISTS eogp.${name}()`);await reset();}
 }
 console.log('PASS observed HTTP competing bulk editors, natural session/grant expiry behind event locks and immediate audit/cache/deferred expiry with complete field/revision/audit/outbox/receipt rollback');
}
