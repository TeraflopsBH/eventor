import {randomUUID} from 'node:crypto';
import {readinessFixture} from './readiness-fixture.mjs';
export async function externalFixture(c){
 const f=await readinessFixture(c),{call,args}=f;
 const moduleRead=(key='coordinator',offset=0)=>call(key,'SELECT eogp.read_external_prerequisite_module($1,$2,$3,$4,$5) result',[...args(key),offset]);
 const moduleCommand=(key,input,id=randomUUID())=>call(key,'SELECT eogp.execute_external_prerequisite_module($1,$2,$3,$4,$5,$6::jsonb) result',[...args(key),id,JSON.stringify(input)]);
 const command=(key,id,action,input,commandId=randomUUID())=>call(key,'SELECT eogp.execute_external_prerequisite($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[...args(key),id,commandId,action,JSON.stringify(input)]);
 const read=(key,id,offset=0)=>call(key,'SELECT eogp.read_external_prerequisite($1,$2,$3,$4,$5,$6) result',[...args(key),id,offset]);
 const list=(key='coordinator',retired=false,offset=0,legacyOffset=0)=>call(key,'SELECT eogp.read_external_prerequisites($1,$2,$3,$4,$5,$6,$7) result',[...args(key),retired,offset,legacyOffset]);
 const events=(key='coordinator')=>call(key,'SELECT eogp.list_external_prerequisite_events($1,$2,$3,0) result',args(key).slice(0,3));
 const base=(d,m)=>({expectedVersion:d.version,expectedModuleVersion:m.version,sourceFingerprint:d.sourceFingerprint,reviewed:true,reason:'Synthetic explicitly reviewed recorded coordination'});
 async function configure(enabled=true,key='coordinator'){const m=await moduleRead(key);return moduleCommand(key,{expectedVersion:m.version,sourceFingerprint:m.sourceFingerprint,enabled,reviewed:true,reason:'Synthetic explicit optional module configuration'});}
 async function create(extra={}){const m=await moduleRead(),id=randomUUID();await command('coordinator',id,'create',{expectedVersion:0,expectedModuleVersion:m.version,title:'Synthetic venue prerequisite',authorityLabel:'Synthetic independent institution',dueAt:'2032-01-01T10:30:00.123456Z',required:true,reviewed:true,reason:'Synthetic explicit external requirement',...extra});return id;}
 return {...f,moduleRead,moduleCommand,command,read,list,events,base,configure,create};
}
