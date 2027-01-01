import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {eventSeriesFixture,eventSeriesEffects} from './event-series-fixture.mjs';

export async function verifyEventSeriesContention({owner,env}){
 const f=await eventSeriesFixture(owner),blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();
 const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
 const wait=async(test,message)=>{const deadline=Date.now()+10000;while(Date.now()<deadline){if(await test())return;await new Promise(resolve=>setTimeout(resolve,15));}throw Error(message);};
 async function invoke(id,input,command,tag){
  const client=new pg.Client({connectionString:env.RUNTIME_URL});await client.connect();
  try{await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='15s'");
   await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true),set_config('application_name',$3,true)",[f.org,f.actors.preparer.member,tag]);
   const value=(await client.query('SELECT eogp.execute_event_series($1,$2,$3,$4,$5,$6::jsonb) result',[...f.args(),id,command,JSON.stringify(input)])).rows[0].result;
   await client.query('COMMIT');return{value};
  }catch(error){await client.query('ROLLBACK');return{error:error.code,message:error.message};}finally{await client.end();}
 }
 async function lock(key){await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);}
 const release=()=>blocker.query('ROLLBACK');
 async function observed(tag,count=1){await wait(async()=>Number((await owner.query("SELECT count(*) n FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1 AND wait_event_type='Lock' AND cardinality(pg_blocking_pids(pid))>0",[tag])).rows[0].n)===count,'All intended series contenders must be observed waiting');}
 async function race(same){
  const id=randomUUID(),prepared=await f.preview(f.configuration(),f.choices,id),input=f.input(prepared),command=randomUUID(),tag='ci-series-race-'+randomUUID();let pending;
  await lock('eventor:organization-access:'+f.org);
  try{pending=Array.from({length:20},()=>invoke(id,input,same?command:randomUUID(),tag));await observed(tag,20);await release();
   const rows=await Promise.all(pending);assert.equal(rows.filter(row=>row.value?.createdNow).length,1);
   if(same){assert.equal(rows.filter(row=>row.value?.createdNow===false).length,19);assert.ok(rows.every(row=>JSON.stringify(row.value.receipt)===JSON.stringify(rows[0].value.receipt)));}
   else assert.equal(rows.filter(row=>row.error==='P2861').length,19);
   assert.equal((await f.read(id)).created.length,2);
  }finally{await release().catch(()=>{});if(pending)await Promise.allSettled(pending);}
 }
 let activeHook=null;
 async function hook(table,when,deferred,body){
  assert.equal(activeHook,null);const name='ci_series_'+randomUUID().replaceAll('-','');activeHook={table,name};
  const condition=table==='outbox_events'?"NEW.topic='event.series.applied.v1'":"NEW.action='event.series.applied.v1'";
  await f.owner(async()=>{
   await owner.query(`CREATE FUNCTION eogp.${name}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $probe$ BEGIN IF NEW.organization_id=${quote(f.org)}::uuid THEN ${body} END IF;RETURN NEW;END;$probe$`);
   await owner.query(`REVOKE ALL ON FUNCTION eogp.${name}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
   await owner.query(`CREATE ${deferred?'CONSTRAINT ':''}TRIGGER ${name} ${when} INSERT ON eogp.${table} ${deferred?'DEFERRABLE INITIALLY DEFERRED ':''}FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.${name}()`);
  });
 }
 async function removeHook(){if(!activeHook)return;const{table,name}=activeHook;await f.owner(async()=>{await owner.query(`DROP TRIGGER IF EXISTS ${name} ON eogp.${table}`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${name}()`);});activeHook=null;}
 const grant=(await owner.query("SELECT id,expires_at::text expiry FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND scope_kind='organization' AND revoked_at IS NULL",[f.org,f.actors.preparer.member,f.actors.preparer.role])).rows;
 assert.equal(grant.length,1);
 async function expiry(kind,phase){
  const id=randomUUID(),prepared=await f.preview(f.configuration(),f.choices,id),input=f.input(prepared),tag='ci-series-expiry-'+randomUUID(),gate='ci:series:expiry:'+randomUUID();let pending;
  const table=kind==='session'?'user_sessions':'user_role_grants',target=kind==='session'?f.actors.preparer.session:grant[0].id;
  const original=(await owner.query(`SELECT expires_at::text expiry FROM eogp.${table} WHERE id=$1`,[target])).rows[0].expiry;
  if(phase!=='initial')await hook('outbox_events',phase==='deferred'?'AFTER':'BEFORE',phase==='deferred',`PERFORM pg_advisory_xact_lock(hashtextextended(${quote(gate)},0));`);
  await lock(phase==='initial'?'eventor:organization-access:'+f.org:gate);
  try{
   const expiryValue=(await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 RETURNING expires_at::text expiry`,[target])).rows[0].expiry;
   const before=await eventSeriesEffects(owner,f);pending=invoke(id,input,randomUUID(),tag);await observed(tag);
   await wait(async()=>(await owner.query('SELECT clock_timestamp()>$1::timestamptz expired',[expiryValue])).rows[0].expired,'Natural series authority expiry was not reached');
   await release();assert.equal((await pending).error,'42501',kind+' '+phase+' must roll back');
   assert.deepEqual(await eventSeriesEffects(owner,f),before,'Expired series command persisted child/wrapper effects');
  }finally{
   await release().catch(()=>{});if(pending)await pending;
   await owner.query(`UPDATE eogp.${table} SET expires_at=$2::timestamptz WHERE id=$1`,[target,original]);await removeHook();
  }
  const result=await f.execute(input,id);assert.equal(result.createdNow,true,'Unchanged preparation should work after authority restoration');
 }
 async function rejectedEffect(table,deferred,body,code){
  const id=randomUUID(),prepared=await f.preview(f.configuration(),f.choices,id),input=f.input(prepared),before=await eventSeriesEffects(owner,f);
  await hook(table,deferred?'AFTER':'BEFORE',deferred,body);
  try{const result=await invoke(id,input,randomUUID(),'ci-series-effect-'+randomUUID());assert.equal(result.error,code,result.message);assert.deepEqual(await eventSeriesEffects(owner,f),before,'Failed effect persisted canonical child or wrapper data');}
  finally{await removeHook();}
  assert.equal((await f.execute(input,id)).createdNow,true,'Unchanged preparation was lost after rolled-back effects');
 }
 try{
  await race(true);await race(false);
  for(const phase of ['initial','immediate','deferred'])for(const kind of ['session','grant'])await expiry(kind,phase);
  await rejectedEffect('audit_events',false,"RAISE EXCEPTION 'synthetic forced series audit failure' USING ERRCODE='23514';",'23514');
  await rejectedEffect('outbox_events',false,"RAISE EXCEPTION 'synthetic forced series outbox failure' USING ERRCODE='23514';",'23514');
  for(const deferred of [false,true]){
   const event="(NEW.payload->'created'->0->'receipt'->>'eventId')::uuid";
   await rejectedEffect('outbox_events',deferred,`PERFORM eogp.update_organizer_event_details(${quote(f.org)}::uuid,${event},${quote(f.actors.preparer.member)}::uuid,1,'Synthetic valid nested independent edit',NULL);`,'P2861');
   await rejectedEffect('outbox_events',deferred,`PERFORM eogp.enable_event_guest_registry(${quote(f.org)}::uuid,${event},${quote(f.actors.preparer.member)}::uuid);`,'P2861');
  }
  console.log('PASS observed20-way same-command/CAS series contention; initial/immediate/deferred natural selected-session and organization grant expiry; forced audit/outbox and valid nested canonical event/guest-module changes fully roll back, preserving unchanged preparation');
 }finally{await release().catch(()=>{});await removeHook();await blocker.end();}
}
