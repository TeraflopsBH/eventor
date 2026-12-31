import {randomUUID} from 'node:crypto';
import {stagedProductionApprovalFixture} from './staged-production-approval-fixture.mjs';
export async function conditionalProductionApprovalFixture(owner,options){
 const f=await stagedProductionApprovalFixture(owner,options);
 const condition=(fact,operator,threshold)=>({conditionId:randomUUID(),fact,operator,threshold});
 async function input(conditions){const policy=await f.policyRead('preparer');return{expectedVersion:policy.version,enabled:true,format:3,stages:f.stages,conditions};}
 async function configureConditions(conditions){const proposed=await input(conditions),preview=await f.policyPreview(proposed),commandId=randomUUID(),body={...proposed,reviewFingerprint:preview.reviewFingerprint,reviewed:true,reason:'Synthetic explicitly reviewed typed source conditions'};return{input:body,commandId,result:await f.policyCommand(body,commandId)};}
 const synthetic=(policy,facts,key='preparer')=>f.call(key,'SELECT eogp.preview_production_approval_conditions($1,$2,$3,$4,$5::jsonb) result',[...f.args(key),JSON.stringify({policy,facts})]);
 return{...f,condition,conditionalInput:input,configureConditions,synthetic};
}

// Explicit synthetic policies for reusing the unchanged stage authority/race
// matrix. Domain/HTTP/browser tests separately exercise actual failing rules.
export async function conditionalContentionFixture(owner){
 const f=await conditionalProductionApprovalFixture(owner);
 return{...f,configureStages:async()=>{const result=await f.configureConditions([f.condition('windowCount','at_least',1),f.condition('unplannedTaskCount','at_least',0)]);const current=await f.policyRead('preparer');if(current.document.format!==3)throw Error('Conditional contention policy was not published');return result;}};
}
