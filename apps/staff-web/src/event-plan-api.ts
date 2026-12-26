import type {EventPlanWorkspace,EventPlanReview,EventPlanChoices,EventPlanAdoptBody,EventPlanReceipt,EventPlanWithdrawBody,EventPlanWithdrawal,EventPlanSourceUses} from '../../../packages/contracts/event-plan.js';
type Envelope<T>={data:T};
type Request=<T>(path:string,options?:{method?:"GET"|"POST"|"PUT"|"PATCH"|"DELETE";body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
const part=encodeURIComponent;
export function createEventPlanApi(request:Request){
  const root=(org:string,event:string,session:string)=>`/organizations/${part(org)}/events/${part(event)}/sessions/${part(session)}/plan`;
  return {
    getEventPlan:(org:string,event:string,session:string,approval?:string,offset=0)=>request<Envelope<EventPlanWorkspace>>(root(org,event,session)+`?offset=${offset}${approval?'&approvalId='+part(approval):''}`),
    reviewEventPlan:(org:string,event:string,session:string,body:EventPlanChoices)=>request<Envelope<EventPlanReview>>(root(org,event,session)+'/review',{method:'POST',body}),
    adoptEventPlan:(org:string,event:string,session:string,body:EventPlanAdoptBody,key:string)=>request<Envelope<EventPlanReceipt>>(root(org,event,session)+'/adopt',{method:'POST',body,idempotent:true,idempotencyKey:key}),
    getEventPlanSourceUses:(org:string,revision:string,offset=0)=>request<Envelope<EventPlanSourceUses>>(`/organizations/${part(org)}/layouts/${part(revision)}/plan-approvals?offset=${offset}`),
    withdrawEventPlan:(org:string,approval:string,body:EventPlanWithdrawBody,key:string)=>request<Envelope<EventPlanWithdrawal>>(`/organizations/${part(org)}/plan-approvals/${part(approval)}/withdraw`,{method:'POST',body,idempotent:true,idempotencyKey:key}),
  };
}
export type EventPlanApi=ReturnType<typeof createEventPlanApi>;
