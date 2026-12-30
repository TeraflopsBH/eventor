import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productionDependencyFixture} from './production-dependencies-fixture.mjs';
import {timetableEffects} from './production-timetable-fixture.mjs';
export async function productionApprovalFixture(c){
 assert.match((await c.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]{16}$/);
 const f=await productionDependencyFixture(c,{precise:true}),{org,eventId,actors}=f;
 async function owner(fn){await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actors.preparer.member]);const r=await fn();await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
 const reviewerRole=randomUUID(),reviewerGrants={};
 await owner(async()=>{
  await c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.manage'),($1,$2,'task.assign')",[org,actors.preparer.role]);
  await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic independent production reviewer','event')",[reviewerRole,org,'CI-PPA-'+reviewerRole]);
  await c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'event.manage'),($1,$2,'task.assign')",[org,reviewerRole]);
  for(const key of ['replacement','performer']){reviewerGrants[key]=randomUUID();await c.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,$4,'event',$5,$6)",[reviewerGrants[key],org,actors[key].member,reviewerRole,eventId,actors.preparer.member]);}
 });
 const args=key=>{const a=typeof key==='string'?actors[key]:key;return[org,a.member,a.session,eventId];};
 async function call(key,sql,values=[]){const a=typeof key==='string'?actors[key]:key;await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,a.member]);const r=(await c.query(sql,values)).rows[0]?.result;await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
 const policyRead=(key='coordinator',offset=0)=>call(key,'SELECT eogp.read_production_approval_policy($1,$2,$3,$4,$5) result',[...args(key),offset]);
 const policyPreview=(input,key='preparer')=>call(key,'SELECT eogp.preview_production_approval_policy($1,$2,$3,$4,$5::jsonb) result',[...args(key),JSON.stringify(input)]);
 const policyCommand=(input,id=randomUUID(),key='preparer')=>call(key,'SELECT eogp.execute_production_approval_policy($1,$2,$3,$4,$5,$6::jsonb) result',[...args(key),id,JSON.stringify(input)]);
 const command=(key,id,action,input,cmd=randomUUID())=>call(key,'SELECT eogp.execute_production_approval($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[...args(key),id,cmd,action,JSON.stringify(input)]);
 const read=(id,key='coordinator',offset=0)=>call(key,'SELECT eogp.read_production_approval($1,$2,$3,$4,$5,$6) result',[...args(key),id,offset]);
 const list=(key='coordinator',offset=0)=>call(key,'SELECT eogp.read_production_approvals($1,$2,$3,$4,$5) result',[...args(key),offset]);
 const plan=(key='coordinator')=>call(key,'SELECT eogp.read_production_plan($1,$2,$3,$4) result',args(key));
 const native=(action,input,id=randomUUID(),key='coordinator',legacy=false)=>call(key,'SELECT eogp.'+(legacy?'execute_event_timetable':'execute_production_plan')+'($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args(key),id,action,JSON.stringify(input)]);
 async function configure({enabled=true,reviewers=['replacement'],quorum=1}={}){const p=await policyRead(),input={expectedVersion:p.version,enabled,reviewerMembershipIds:enabled?reviewers.map(k=>actors[k]?.member??k):[],quorum:enabled?quorum:1},preview=await policyPreview(input);return policyCommand({...input,reviewFingerprint:preview.reviewFingerprint,reviewed:true,reason:'Synthetic explicitly reviewed independent policy'});}
 async function prepare(){const p=await plan(),windows=f.windows.map((w,i)=>i?{...w,startsAt:'2032-01-01T09:00:00.123456Z',endsAt:'2032-01-01T09:30:00.123456Z'}:w);await native('save',{expectedVersion:p.headVersion,windows,dependencyDocument:f.dependencyDocument,reason:'Synthetic exact graph and windows'});const draft=await plan();await native('review',{expectedVersion:draft.headVersion,reviewFingerprint:draft.reviewFingerprint,acknowledgedUnplanned:true,reason:'Synthetic explicitly reviewed canonical graph'});return plan();}
 async function submit({key='coordinator',validUntil='2032-01-01T12:00:00.123456Z',id=randomUUID()}={}){const p=await plan(key),policy=await policyRead(key);const input={expectedVersion:0,expectedPolicyVersion:policy.version,expectedPlanVersion:p.headVersion,sourceFingerprint:p.revision.sourceFingerprint,validUntil,reviewed:true,reason:'Synthetic exact reviewed plan submission'},cmd=randomUUID();const result=await command(key,id,'submit',input,cmd);return{id,input,cmd,result};}
 const base=(version,reason='Synthetic explicit independent action')=>({expectedVersion:version,reviewed:true,reason});
 return{...f,owner,args,call,policyRead,policyPreview,policyCommand,command,read,list,plan,native,configure,prepare,submit,base,reviewerRole,reviewerGrants};
}
export async function productionApprovalEffects(c,org){const result=await timetableEffects(c,org);for(const t of ['production_approval_policy_revisions','production_approval_revisions'])result[t]=(await c.query("SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp."+t+' t WHERE organization_id=$1',[org])).rows[0].rows;return result;}
