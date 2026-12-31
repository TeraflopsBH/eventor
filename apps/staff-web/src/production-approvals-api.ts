import type {ProductionApprovalEvents,ProductionApprovalWorkspace,ProductionApprovalPolicy,ProductionApprovalPolicyInput,ProductionApprovalPolicyPreview,ProductionApprovalPolicyCommand,ProductionApprovalCommand,ProductionApprovalReceipt,ProductionApprovalDetails,ProductionApprovalSyntheticInput,ProductionApprovalSyntheticPreview} from '../../../packages/contracts/production-approvals.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createProductionApprovalsApi(request:Request){
 const root=(o:string,e:string)=>'/organizations/'+encodeURIComponent(o)+'/events/'+encodeURIComponent(e)+'/production-approvals';
 return {
  listProductionApprovalEvents:(o:string,offset=0)=>request<{data:ProductionApprovalEvents}>('/organizations/'+encodeURIComponent(o)+'/production-approvals/events?offset='+offset),
  getProductionApprovals:(o:string,e:string,offset=0)=>request<{data:ProductionApprovalWorkspace}>(root(o,e)+'?offset='+offset),
  getProductionApprovalPolicy:(o:string,e:string,offset=0)=>request<{data:ProductionApprovalPolicy}>(root(o,e)+'/policy?offset='+offset),
  getProductionApproval:(o:string,e:string,id:string,offset=0)=>request<{data:ProductionApprovalDetails}>(root(o,e)+'/'+encodeURIComponent(id)+'?offset='+offset),
  listProductionApprovalReviewers:(o:string,e:string,q='',offset=0)=>request<{data:{members:{membershipId:string;displayName:string}[];nextOffset:number|null}}>(root(o,e)+'/reviewers?q='+encodeURIComponent(q)+'&offset='+offset),
  previewProductionApprovalPolicy:(o:string,e:string,body:ProductionApprovalPolicyInput)=>request<{data:ProductionApprovalPolicyPreview}>(root(o,e)+'/policy/preview',{method:'POST',body}),
  previewProductionApprovalConditions:(o:string,e:string,body:ProductionApprovalSyntheticInput)=>request<{data:ProductionApprovalSyntheticPreview}>(root(o,e)+'/policy/conditions/preview',{method:'POST',body}),
  configureProductionApprovalPolicy:(o:string,e:string,body:ProductionApprovalPolicyCommand,key:string)=>request<{data:ProductionApprovalReceipt}>(root(o,e)+'/policy/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
  executeProductionApproval:(o:string,e:string,id:string,body:ProductionApprovalCommand,key:string)=>request<{data:ProductionApprovalReceipt}>(root(o,e)+'/'+encodeURIComponent(id)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
 };
}
