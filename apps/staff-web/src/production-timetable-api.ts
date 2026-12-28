import type {TimetableCommand,TimetableContext,TimetableReceipt,TaskTimetable} from '../../../packages/contracts/production-timetable.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createProductionTimetableApi(request:Request){
 const root=(org:string,event:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event);
 return{
  getTimetable:(org:string,event:string,version:number|null=null,taskOffset=0,historyOffset=0)=>request<{data:TimetableContext}>(root(org,event)+'/timetable?taskOffset='+taskOffset+'&historyOffset='+historyOffset+(version===null?'':'&version='+version)),
  executeTimetable:(org:string,event:string,body:TimetableCommand,key:string)=>request<{data:TimetableReceipt}>(root(org,event)+'/timetable/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
  getTaskTimetable:(org:string,event:string,task:string)=>request<{data:TaskTimetable}>(root(org,event)+'/checklist/tasks/'+encodeURIComponent(task)+'/timetable'),
 };
}
