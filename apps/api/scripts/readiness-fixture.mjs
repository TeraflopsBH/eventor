import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {checklistFixture} from './event-checklist-fixture.mjs';
export async function readinessFixture(c){
 assert.match((await c.query('SELECT current_database() name')).rows[0].name,/^eventor_(manual|checklist)_[a-f0-9]{16}$/);
 const f=await checklistFixture(c),{org,eventId,actors}=f;
 async function owner(fn){await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actors.coordinator.member]);const r=await fn();await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
 await owner(()=>c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'event.manage')",[org,actors.coordinator.role]));
 async function call(key,sql,values=[]){const a=typeof key==='string'?actors[key]:key;await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,a.member]);const r=(await c.query(sql,values)).rows[0]?.result;await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
 const args=key=>[org,actors[key].member,actors[key].session,eventId];
 const taskCommand=(key,task,action,input,id=randomUUID())=>call(key,'SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[...args(key),task,id,action,JSON.stringify(input)]);
 const task=(await taskCommand('coordinator',null,'create',{label:'Synthetic internal task to verify',dueAt:'2032-01-01T10:30:00.123456Z',assigneeMembershipId:actors.performer.member,reason:'Synthetic explicit task assignment'})).receipt.taskId;
 const command=(key,id,action,input,commandId=randomUUID())=>call(key,'SELECT eogp.execute_event_readiness($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[...args(key),id,commandId,action,JSON.stringify(input)]);
 const read=(key,id,offset=0)=>call(key,'SELECT eogp.read_event_readiness_requirement($1,$2,$3,$4,$5,$6) result',[...args(key),id,offset]);
 const list=(key,retired=false,offset=0)=>call(key,'SELECT eogp.read_event_readiness($1,$2,$3,$4,$5,$6) result',[...args(key),retired,offset]);
 const events=key=>call(key,'SELECT eogp.list_event_readiness_events($1,$2,$3,0) result',[org,actors[key].member,actors[key].session]);
 async function complete(){await taskCommand('performer',task,'acknowledge',{expectedRevision:1,reason:'Synthetic assignment acknowledged'});await taskCommand('performer',task,'start',{expectedRevision:2,evidenceNote:null,reason:'Synthetic canonical task started'});await taskCommand('performer',task,'complete',{expectedRevision:3,evidenceNote:'Synthetic canonical task note stays private to its own projection',reason:'Synthetic canonical task completed'});}
 return{...f,owner,call,args,task,taskCommand,command,read,list,events,complete};
}
export async function separateReadinessManagement(c,f){
 const role=randomUUID(),grant=randomUUID();await f.owner(async()=>{
  await c.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='event.manage'",[f.org,f.actors.coordinator.role]);
  await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic independent event management','event')",[role,f.org,'CI-READINESS-EVENT-'+role]);
  await c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'event.manage')",[f.org,role]);
  await c.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,$4,'event',$5,$6)",[grant,f.org,f.actors.coordinator.member,role,f.eventId,f.actors.preparer.member]);
 });
 const taskGrant=await f.owner(async()=>(await c.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actors.coordinator.member,f.actors.coordinator.role])).rows[0].id);
 return{eventGrant:grant,taskGrant};
}
