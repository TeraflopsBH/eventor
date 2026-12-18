import {computed,onScopeDispose,ref,watch,type Ref} from "vue";
import type {GuestFieldDefinition,GuestFieldSelection,GuestFieldValue,GuestFieldBulkResult} from "../../api.ts";
interface Options {
 eventId:Ref<string>;guests:Ref<GuestFieldSelection[]>;disabled:Ref<boolean>;
 api:{listGuestFieldDefinitions(eventId:string):Promise<{data:GuestFieldDefinition[]}>;
  setEventGuestBulkFieldValue(eventId:string,fieldId:string,body:{guests:GuestFieldSelection[];value:GuestFieldValue},key?:string):Promise<{data:GuestFieldBulkResult}>};
 translate(key:string):string;formatError(error:unknown):string;confirm(count:number,label:string,clear:boolean):boolean;
 busy(value:boolean):void;completed(result:GuestFieldBulkResult):void;denied(error:unknown):void;
}
export function useBulkGuestFields(options:Options){
 const definitions=ref<GuestFieldDefinition[]|null>(null),fieldId=ref(""),draft=ref(""),clearValue=ref(false);
 const busy=ref(false),error=ref(""),pending=ref<{meaning:string;key:string}|null>(null);
 const field=computed(()=>definitions.value?.find(value=>value.fieldId===fieldId.value));
 const selection=computed(()=>options.guests.value.map(guest=>({...guest,participationId:guest.participationId.toLowerCase()})).sort((a,b)=>a.participationId.localeCompare(b.participationId)));
 const scope=computed(()=>JSON.stringify([options.eventId.value,selection.value]));
 let active=true,generation=0;
 const current=(run:number,identity:string)=>active&&run===generation&&identity===scope.value;
 function setBusy(value:boolean){busy.value=value;options.busy(value);}
 function clear(){definitions.value=null;fieldId.value="";draft.value="";clearValue.value=false;pending.value=null;}
 function failure(cause:unknown){
  const status=cause&&typeof cause==='object'&&'status' in cause?cause.status:undefined;
  if(status===401||status===403){clear();error.value=options.formatError(cause);options.denied(cause);}
  else error.value=options.formatError(cause);
 }
 async function load(){
  const run=++generation,identity=scope.value;clear();error.value="";setBusy(true);
  try{const result=await options.api.listGuestFieldDefinitions(options.eventId.value);if(current(run,identity))definitions.value=result.data.filter(value=>['text','integer','boolean'].includes(value.valueType));}
  catch(cause){if(current(run,identity))failure(cause);}finally{if(current(run,identity))setBusy(false);}
 }
 function value():GuestFieldValue{
  if(clearValue.value)return null;
  if(!field.value||field.value.retired)throw Error();
  if(field.value.valueType==='text'&&draft.value.trim()&&[...draft.value].length<=500&&!/[\p{Cc}\p{Cs}]/u.test(draft.value))return draft.value;
  if(field.value.valueType==='integer'&&draft.value.trim()&&Number.isSafeInteger(Number(draft.value)))return Number(draft.value);
  if(field.value.valueType==='boolean'&&['true','false'].includes(draft.value))return draft.value==='true';
  throw Error();
 }
 async function save(){
  if(busy.value||options.disabled.value||!field.value)return;
  error.value="";
  let chosen:GuestFieldValue;
  try{chosen=value();if(selection.value.length<1||selection.value.length>50||new Set(selection.value.map(guest=>guest.participationId)).size!==selection.value.length)throw Error();}
  catch{error.value=options.translate('eventGuests.bulkFields.invalid');return;}
  if(!options.confirm(selection.value.length,field.value.label,clearValue.value))return;
  const run=++generation,identity=scope.value,event=options.eventId.value,selectedField=field.value.fieldId;
  const body={guests:selection.value.map(guest=>({...guest})),value:chosen};
  const meaning=JSON.stringify([event,selectedField,body]);if(pending.value?.meaning!==meaning)pending.value={meaning,key:crypto.randomUUID()};const key=pending.value.key;
  setBusy(true);
  try{const result=await options.api.setEventGuestBulkFieldValue(event,selectedField,body,key);if(!current(run,identity))return;pending.value=null;options.completed(result.data);}
  catch(cause){if(current(run,identity))failure(cause);}finally{if(current(run,identity))setBusy(false);}
 }
 watch(fieldId,()=>{draft.value="";pending.value=null;error.value="";},{flush:'sync'});
 watch([draft,clearValue],()=>{pending.value=null;error.value="";},{flush:'sync'});
 watch(scope,()=>{generation++;clear();error.value="";setBusy(false);},{flush:'sync'});
 onScopeDispose(()=>{active=false;generation++;clear();setBusy(false);});
 return{definitions,fieldId,field,draft,clearValue,busy,error,hasPending:computed(()=>pending.value!==null),load,save};
}
