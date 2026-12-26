import type {
  ManualAllocationEvent,ManualAllocationSession,ManualAllocationWorkspace,ManualAllocationRevision,
  ManualAllocationSaveBody,ManualAllocationReviewBody,ManualAllocationPublishBody,ManualAllocationStateBody,ManualAllocationLockBody,
  ManualAllocationAnalysis,ManualAllocationReview,ManualAllocationRevisionReceipt,ManualAllocationStateReceipt,ManualAllocationLockReceipt,
  EventSeatingState,EventSeatingEnableBody,EventSeatingReceipt,
} from '../../../packages/contracts/manual-allocation.js';
type Envelope<T>={data:T};
type Page<T,K extends string>={nextOffset:number|null}&Record<K,T[]>;
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
const part=encodeURIComponent;
export function createManualAllocationApi(request:Request){
  const eventRoot=(org:string,event:string)=>`/organizations/${part(org)}/events/${part(event)}`;
  const root=(org:string,event:string,session:string)=>eventRoot(org,event)+`/sessions/${part(session)}/manual-allocation`;
  const write=<T>(path:string,body:{commandId:string},key:string)=>request<Envelope<T>>(path,{method:'POST',body,idempotent:true,idempotencyKey:key});
  return{
    getManualAllocationEvents:(org:string,offset=0)=>request<Envelope<Page<ManualAllocationEvent,'events'>>>(`/organizations/${part(org)}/allocation/events?offset=${offset}`),
    getManualAllocationSessions:(org:string,event:string,offset=0)=>request<Envelope<Page<ManualAllocationSession,'sessions'>>>(eventRoot(org,event)+`/allocation/sessions?offset=${offset}`),
    getManualAllocationWorkspace:(org:string,event:string,session:string,offset=0)=>request<Envelope<ManualAllocationWorkspace>>(root(org,event,session)+`?offset=${offset}`),
    getManualAllocationRevision:(org:string,event:string,session:string,revision:string)=>request<Envelope<ManualAllocationRevision>>(root(org,event,session)+'/revisions/'+part(revision)),
    previewManualAllocation:(org:string,event:string,session:string,body:Omit<ManualAllocationSaveBody,'commandId'|'reason'>)=>request<Envelope<ManualAllocationAnalysis>>(root(org,event,session)+'/preview',{method:'POST',body}),
    saveManualAllocation:(org:string,event:string,session:string,body:ManualAllocationSaveBody,key:string)=>write<ManualAllocationRevisionReceipt>(root(org,event,session)+'/draft',body,key),
    reviewManualAllocation:(org:string,event:string,session:string,body:ManualAllocationReviewBody)=>request<Envelope<ManualAllocationReview>>(root(org,event,session)+'/review',{method:'POST',body}),
    publishManualAllocation:(org:string,event:string,session:string,body:ManualAllocationPublishBody,key:string)=>write<ManualAllocationRevisionReceipt>(root(org,event,session)+'/publish',body,key),
    discardManualAllocation:(org:string,event:string,session:string,body:ManualAllocationStateBody,key:string)=>write<ManualAllocationStateReceipt>(root(org,event,session)+'/draft/discard',body,key),
    withdrawManualAllocation:(org:string,event:string,session:string,body:ManualAllocationStateBody,key:string)=>write<ManualAllocationStateReceipt>(root(org,event,session)+'/publication/withdraw',body,key),
    lockManualAllocation:(org:string,event:string,session:string,body:ManualAllocationLockBody,key:string)=>write<ManualAllocationLockReceipt>(root(org,event,session)+'/placements/lock',body,key),
    unlockManualAllocation:(org:string,event:string,session:string,body:ManualAllocationLockBody,key:string)=>write<ManualAllocationLockReceipt>(root(org,event,session)+'/placements/unlock',body,key),
    getEventSeatingState:(org:string,event:string)=>request<Envelope<EventSeatingState>>(eventRoot(org,event)+'/seating'),
    enableEventSeating:(org:string,event:string,body:EventSeatingEnableBody,key:string)=>write<EventSeatingReceipt>(eventRoot(org,event)+'/seating/enable',body,key),
  };
}
