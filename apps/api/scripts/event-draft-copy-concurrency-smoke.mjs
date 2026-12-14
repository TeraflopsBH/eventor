// Run only against disposable synthetic integration fixtures after migration252.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
assert.equal(process.env.EVENTOR_SYNTHETIC_COPY_PROBE,'yes','Explicit disposable-fixture opt-in required');
const org='22222222-2222-4222-8222-222222222222',actor='bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const connections=[];
async function client(url){const c=new pg.Client({connectionString:url});await c.connect();connections.push(c);return c;}
async function begin(c){await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
async function blocked(observer,c,blocker){for(let n=0;n<200;n++){const r=await observer.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS blocked',[c.processID,blocker.processID]);if(r.rows[0].blocked)return;await new Promise(r=>setTimeout(r,20));}throw Error('Expected copy lock wait was not observed');}
try{
 const owner=await client(process.env.MIGRATOR_URL),a=await client(process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL),b=await client(process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL),lock=await client(process.env.MIGRATOR_URL);
 await owner.query('SET ROLE eventor_owner');await lock.query('SET ROLE eventor_owner');
 await owner.query("SELECT set_config('app.organization_id',$1,false),set_config('app.actor_membership_id',$2,false)",[org,actor]);
 const sid=randomUUID(),tag=randomUUID();
 await owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES($1,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',$2,$3,encode(sha256(convert_to($4,'UTF8')),'hex'),repeat('a',64),clock_timestamp()+interval '1 hour')",[sid,org,actor,tag]);
 await begin(a);const src=(await a.query("SELECT eogp.create_organizer_event($1,$2,$3,'Synthetic concurrent source',NULL,'2031-01-01T10:00Z','2031-01-01T12:00Z','UTC','{}','{}') AS data",[org,actor,'RACE-'+tag])).rows[0].data;await a.query('COMMIT');
 const source=src.eventId;
 async function review(){await begin(a);const v=(await a.query('SELECT eogp.read_event_draft_copy_context($1,$2,$3,$4) AS data',[org,source,actor,sid])).rows[0].data;await a.query('COMMIT');return v;}
 function body(v){return {reviewFingerprint:v.reviewFingerprint,eventCode:('COPY-'+randomUUID()).toUpperCase(),title:'Synthetic concurrency draft',startsAt:'2032-01-01T10:00:00Z',endsAt:'2032-01-01T12:00:00Z',timezoneName:'UTC',copyDescription:false,sessionIds:[],reviewed:true,resolution:'copy_selected_into_separate_draft'};}
 function copy(c,key,input){return c.query('SELECT eogp.copy_organizer_event_draft($1,$2,$3,$4,$5,$6::jsonb) AS data',[org,source,actor,sid,key,JSON.stringify(input)]);}
 // Observe the parent wait, commit an independent edit, then require stale refusal.
 let input=body(await review());await begin(lock);await lock.query('SELECT id FROM eogp.events WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source]);await begin(a);
 let pending=copy(a,randomUUID(),input).then(r=>({r}),e=>({e}));await blocked(owner,a,lock);await lock.query("UPDATE eogp.events SET title='Synthetic independently edited source',details_revision=details_revision+1 WHERE organization_id=$1 AND id=$2",[org,source]);await lock.query('COMMIT');assert.equal((await pending).e?.code,'P2521');await a.query('ROLLBACK');
 // Concurrent identical requests serialize and return the same retained new IDs.
 input=body(await review());const nonce=randomUUID();await begin(a);const first=(await copy(a,nonce,input)).rows[0].data;await begin(b);pending=copy(b,nonce,input).then(r=>({r}),e=>({e}));await blocked(owner,b,a);await a.query('COMMIT');const second=await pending;assert.ifError(second.e);assert.deepEqual(second.r.rows[0].data,first);await b.query('COMMIT');
 assert.equal((await owner.query('SELECT count(*)::int AS n FROM eogp.events WHERE organization_id=$1 AND event_code=$2',[org,input.eventCode])).rows[0].n,1);
 // Natural expiry while blocked must be noticed after the wait and leave no draft.
 input=body(await review());await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[sid]);await begin(lock);await lock.query('SELECT id FROM eogp.events WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source]);await begin(a);pending=copy(a,randomUUID(),input).then(r=>({r}),e=>({e}));await blocked(owner,a,lock);
 for(let n=0;n<150;n++){if((await owner.query('SELECT expires_at<=clock_timestamp() AS expired FROM eogp.user_sessions WHERE id=$1',[sid])).rows[0].expired)break;await new Promise(r=>setTimeout(r,20));}
 await lock.query('COMMIT');assert.equal((await pending).e?.code,'42501');await a.query('ROLLBACK');assert.equal((await owner.query('SELECT count(*)::int AS n FROM eogp.events WHERE organization_id=$1 AND event_code=$2',[org,input.eventCode])).rows[0].n,0);
 await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[sid]);
 // Block the last copy audit after all destination writes, then let authority expire.
 await owner.query(`CREATE FUNCTION eogp.ci_event_copy_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.action='event.draft_copied.v1' AND current_setting('app.ci_event_copy_wait',true)='yes' THEN PERFORM pg_advisory_xact_lock(2520068);END IF;RETURN NEW;END;$$;
  CREATE TRIGGER ci_event_copy_wait BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.ci_event_copy_wait()`);
 try{
  async function counts(){return(await owner.query(`SELECT jsonb_build_array(
   (SELECT count(*) FROM eogp.events),(SELECT count(*) FROM eogp.event_sessions),(SELECT count(*) FROM eogp.event_schedule_revisions),
   (SELECT count(*) FROM eogp.event_capability_sets),(SELECT count(*) FROM eogp.event_capability_revisions),(SELECT count(*) FROM eogp.audit_events)) AS data`)).rows[0].data;}
  for(const expire of ['session','grant']){
   input=body(await review());const before=await counts();
   let grants=[];
   if(expire==='session')await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[sid]);
   else{
    grants=(await owner.query(`SELECT g.id,g.expires_at FROM eogp.user_role_grants g WHERE g.organization_id=$1 AND g.membership_id=$2 AND g.scope_kind='organization'
     AND g.revoked_at IS NULL AND EXISTS(SELECT 1 FROM eogp.role_permissions rp WHERE rp.organization_id=g.organization_id AND rp.role_id=g.role_id AND rp.permission_code='event.manage')`,[org,actor])).rows;assert.ok(grants.length);
    await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=ANY($1::uuid[])",[grants.map(g=>g.id)]);
   }
   try{
    await begin(lock);await lock.query('SELECT pg_advisory_xact_lock(2520068)');await begin(a);await a.query("SELECT set_config('app.ci_event_copy_wait','yes',true)");pending=copy(a,randomUUID(),input).then(r=>({r}),e=>({e}));await blocked(owner,a,lock);
    let expired=false;for(let n=0;n<150;n++){
     expired=expire==='session'?(await owner.query('SELECT expires_at<=clock_timestamp() AS expired FROM eogp.user_sessions WHERE id=$1',[sid])).rows[0].expired:
      (await owner.query('SELECT bool_and(expires_at<=clock_timestamp()) AS expired FROM eogp.user_role_grants WHERE id=ANY($1::uuid[])',[grants.map(g=>g.id)])).rows[0].expired;
     if(expired)break;await new Promise(r=>setTimeout(r,20));
    }assert.equal(expired,true);await lock.query('COMMIT');assert.equal((await pending).e?.code,'42501');await a.query('ROLLBACK');assert.deepEqual(await counts(),before);
   }finally{
    await a.query('ROLLBACK');await lock.query('ROLLBACK');
    await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[sid]);
    for(const g of grants)await owner.query('UPDATE eogp.user_role_grants SET expires_at=$2 WHERE id=$1',[g.id,g.expires_at]);
   }
  }
 }finally{await owner.query('DROP TRIGGER ci_event_copy_wait ON eogp.audit_events;DROP FUNCTION eogp.ci_event_copy_wait()');}
 console.log('PASS observed source lock/edit refusal, concurrent exact receipt with one draft, session expiry after parent wait, and complete late-audit rollback after session/grant expiry');
}finally{for(const c of connections){await c.query('ROLLBACK').catch(()=>{});await c.end();}}
