import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {timetableFixture} from './production-timetable-fixture.mjs';

export async function operationalIssueFixture(owner){
 assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]{16}$/);
 const fixture=await timetableFixture(owner);
 return {...fixture,origin:'http://localhost:4173',args(key){const actor=fixture.actors[key];return[fixture.org,actor.member,actor.session,fixture.eventId];}};
}
export async function issueCall(client,fixture,key,statement,extra=[]){
 const actor=fixture.actors[key];await client.query('BEGIN');
 try{
  await client.query('SET LOCAL ROLE eventor_runtime');await client.query("SET LOCAL statement_timeout='15s'");
  await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[fixture.org,actor.member]);
  const result=(await client.query(statement,[fixture.org,actor.member,actor.session,fixture.eventId,...extra])).rows[0]?.result;
  await client.query('COMMIT');return result;
 }catch(error){await client.query('ROLLBACK');throw error;}
}
export function issueCommands(client,fixture){
 const call=(key,statement,extra=[])=>issueCall(client,fixture,key,statement,extra);
 const source=(taskId=null,key='coordinator')=>call(key,'SELECT eogp.read_operational_issue_source($1,$2,$3,$4,$5) result',[taskId]);
 const run=(key,id,action,input,commandId=randomUUID())=>call(key,'SELECT eogp.execute_operational_issue($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[id,commandId,action,JSON.stringify(input)]);
 const read=(key,id,offset=0)=>call(key,'SELECT eogp.read_operational_issue($1,$2,$3,$4,$5,$6) result',[id,offset]);
 const workspace=(key='coordinator',closed=false,offset=0)=>call(key,'SELECT eogp.read_operational_issues($1,$2,$3,$4,$5,$6) result',[closed,offset]);
 const base=(expectedVersion,reason='Synthetic explicitly reviewed ordinary coordination')=>({expectedVersion,reviewed:true,reason});
 async function report({taskId=fixture.tasks[0],title='Synthetic ordinary projector issue',id=randomUUID(),key='coordinator'}={}){
  const src=await source(taskId,key),commandId=randomUUID(),input={...base(0),title,summary:'Synthetic safe ordinary coordination summary',taskId,sourceFingerprint:src.sourceFingerprint,privateContextCiphertext:null,privateContextFingerprint:null};
  const result=await run(key,id,'report',input,commandId);return{id,input,commandId,result,source:src};
 }
 return{call,source,run,read,workspace,base,report};
}
export async function operationalIssueEffects(owner,org){
 await owner.query('RESET ROLE');const result={};
 for(const {tablename}of(await owner.query("SELECT tablename FROM pg_tables WHERE schemaname='eogp' AND tablename NOT IN('schema_migrations','auth_login_rate_limits') ORDER BY tablename")).rows){
  const columns=(await owner.query("SELECT column_name FROM information_schema.columns WHERE table_schema='eogp' AND table_name=$1",[tablename])).rows.map(r=>r.column_name);
  if(columns.includes('organization_id'))result[tablename]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${tablename} t WHERE organization_id=$1`,[org])).rows[0].rows;
 }
 return result;
}
