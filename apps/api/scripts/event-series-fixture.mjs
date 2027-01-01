import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productionApprovalFixture} from './production-approval-fixture.mjs';
export async function eventSeriesFixture(owner){
 assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]{16}$/);
 const f=await productionApprovalFixture(owner),seriesId=randomUUID();
 const args=(key='preparer')=>[f.org,f.actors[key].member,f.actors[key].session];
 const configuration=patch=>({title:'Synthetic finite briefing',timezoneName:'Europe/Sarajevo',startsAtLocal:'2027-10-24T02:30',frequency:'weekly',interval:1,count:3,durationSeconds:3600,exclusions:[],overrides:[],...patch});
 const choices=[{ordinal:1,startsAt:'2027-10-24T00:30:00Z'},{ordinal:2,startsAt:'2027-10-31T01:30:00Z'}];
 const preview=(config=configuration(),selected=choices,id=seriesId,key='preparer')=>f.call(key,'SELECT eogp.preview_event_series($1,$2,$3,$4,$5::jsonb,$6::jsonb) result',[...args(key),id,JSON.stringify(config),JSON.stringify(selected)]);
 const input=(prepared,selected=choices)=>({configuration:prepared.configuration,choices:selected,expectedVersion:prepared.expectedVersion,
  sourceFingerprint:prepared.sourceFingerprint,reviewFingerprint:prepared.reviewFingerprint,reviewed:true,acknowledgedIndependentDrafts:true,reason:'Synthetic explicit independent draft review'});
 const execute=(request,id=seriesId,commandId=randomUUID(),key='preparer')=>f.call(key,'SELECT eogp.execute_event_series($1,$2,$3,$4,$5,$6::jsonb) result',[...args(key),id,commandId,JSON.stringify(request)]);
 const recover=(request,id,command,current=false,key='preparer')=>f.call(key,'SELECT eogp.recover_event_series($1,$2,$3,$4,$5,$6::jsonb,$7) result',[...args(key),id,command,JSON.stringify(request),current]);
 const read=(id=seriesId,key='preparer')=>f.call(key,'SELECT eogp.read_event_series($1,$2,$3,$4) result',[...args(key),id]);
 return{...f,args,seriesId,configuration,choices,preview,input,execute,recover,read};
}

/** Whole tenant-row snapshot, including child events/capabilities/cache/audit/outbox and grants. */
export async function eventSeriesEffects(owner,fixture){
 return fixture.owner(async()=>{
  const tables=(await owner.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p') AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='organization_id' AND a.attnum>0 AND NOT a.attisdropped) ORDER BY c.relname")).rows;
  const result={};for(const{relname}of tables){assert.match(relname,/^[a-z0-9_]+$/);result[relname]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') value FROM eogp.${relname} t WHERE organization_id=$1`,[fixture.org])).rows[0].value;}
  return result;
 });
}
