import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Invoked only by the owned isolated HTTP harness. It uses real authenticated
// requests and observed PostgreSQL waits, never sleep alone as contention proof.
export async function verifyProfileContention({owner,query,manager,read,org,actor,user,role,path}){
 const bodyOf=(p,phone)=>({name:p.name,operatingProfile:p.operatingProfile,defaultTimezone:p.defaultTimezone,expectedRevision:p.revision,contactDetails:{phone}});
 async function snapshot(){const r={organization:(await query('SELECT to_jsonb(o) data FROM eogp.organizations o WHERE id=$1',[org]))[0].data};for(const table of ['audit_events','outbox_events','idempotency_records'])r[table]=(await query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) data FROM eogp.${table} t WHERE organization_id=$1`,[org]))[0].data;return r;}
 async function blocked(minimum=1){for(let n=0;n<150;n++){await owner.query('SELECT pg_stat_clear_snapshot()');const r=await owner.query('SELECT count(*)::integer n FROM pg_stat_activity WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid))>0');if(r.rows[0].n>=minimum)return;await sleep(20);}assert.fail('Actual profile request did not reach observed lock barrier');}
 async function reset(){await query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL",[org,user]);await query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]);}
 const initial=await read();await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);await owner.query('SELECT id FROM eogp.organizations WHERE id=$1 FOR UPDATE',[org]);
 const first=manager.request(path,'PATCH',bodyOf(initial,'Concurrent winner A')),second=manager.request(path,'PATCH',bodyOf(initial,'Concurrent winner B'));
 let observationError;try{await blocked(2);}catch(e){observationError=e;}finally{await owner.query('COMMIT');}
 const outcomes=await Promise.all([first,second]);if(observationError)throw observationError;assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,412]);assert.equal((await read()).revision,initial.revision+1);
 for(const kind of ['session','grant']){
  const profile=await read(),before=await snapshot(),end=new Date(Date.now()+2500).toISOString();
  if(kind==='session')await query('UPDATE eogp.user_sessions SET expires_at=$3 WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL',[org,user,end]);
  else await query('UPDATE eogp.user_role_grants SET expires_at=$4 WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role,end]);
  await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);await owner.query('SELECT id FROM eogp.organizations WHERE id=$1 FOR UPDATE',[org]);
  const attempt=manager.request(path,'PATCH',bodyOf(profile,kind+' must roll back'));
  try{await blocked();await sleep(Math.max(0,Date.parse(end)-Date.now())+70);}finally{await owner.query('COMMIT');}
  try{const denied=await attempt;assert.equal(denied.status,403,JSON.stringify(denied.body));assert.deepEqual(await snapshot(),before,kind+' wait retained a partial effect');}finally{await reset();}
 }
 for(const stage of ['audit','cache']){
  const profile=await read(),before=await snapshot(),key=randomUUID(),relation=stage==='audit'?'audit_events':'idempotency_records',functionName='ci_org_contact_'+stage+'_barrier';
  const condition=stage==='audit'?"NEW.action='organization.profile.updated'":`NEW.operation_id='organization.profile.update' AND NEW.idempotency_key='${key}'`;
  await query(`CREATE FUNCTION eogp.${functionName}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.organization_id='${org}'::uuid AND ${condition} THEN PERFORM pg_advisory_xact_lock(260076260);END IF;RETURN NEW;END;$$`);
  await query(`REVOKE ALL ON FUNCTION eogp.${functionName}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
  await query(`CREATE TRIGGER ${functionName} BEFORE ${stage==='audit'?'INSERT':'UPDATE'} ON eogp.${relation} FOR EACH ROW EXECUTE FUNCTION eogp.${functionName}()`);
  const end=new Date(Date.now()+2500).toISOString();await query('UPDATE eogp.user_sessions SET expires_at=$3 WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL',[org,user,end]);
  let attempt;
  try{
   await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(260076260)');attempt=manager.request(path,'PATCH',bodyOf(profile,stage+' must roll back'),key);
   await blocked();await sleep(Math.max(0,Date.parse(end)-Date.now())+70);await owner.query('COMMIT');
   const denied=await attempt;assert.equal(denied.status,403,JSON.stringify(denied.body));assert.deepEqual(await snapshot(),before,stage+' retained a partial organization/audit/cache effect');
  }finally{await owner.query('ROLLBACK');if(attempt)await attempt;await query(`DROP TRIGGER IF EXISTS ${functionName} ON eogp.${relation}`);await query(`DROP FUNCTION IF EXISTS eogp.${functionName}()`);await reset();}
 }
 console.log('PASS observed real HTTP competing editors, natural session/grant expiry behind organization locks and final audit/cache-write expiry with full organization/audit/outbox/receipt rollback');
}
