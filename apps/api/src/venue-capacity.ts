import type {VenueCapacityDocument,VenueCapacityLimit} from '../../../packages/contracts/venue-capacity.js';
import type {VenueLayoutDocument} from '../../../packages/contracts/venue-layout.js';
import {isUuid} from './uuid.js';

export class InvalidVenueCapacity extends Error {}
function fail(message:string):never {throw new InvalidVenueCapacity(message);}
function record(value:unknown,keys:string[]):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))return fail('Expected a capacity object.');
 const row=value as Record<string,unknown>;
 if(Object.keys(row).length!==keys.length||keys.some(key=>!Object.hasOwn(row,key)))return fail('Only documented capacity fields are accepted.');
 return row;
}
function count(value:unknown):number{
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>1_000_000)return fail('Capacity must be an explicit whole number within the supported range.');
 return value;
}
function text(value:unknown):string{
 if(typeof value!=='string'||value.trim().length<2||value.length>2000||/[\p{Cc}\p{Cs}]/u.test(value))return fail('Record a source reference and overlap treatment without control characters.');
 return value;
}
function id(value:unknown):string{
 return typeof value==='string'&&isUuid(value)?value.toLowerCase():fail('Expected a stable native object identifier.');
}
/** This validates explicit ceilings, never adds object labels or sums drawn positions. */
export function validateVenueCapacity(value:unknown):VenueCapacityDocument{
 const input=record(value,['schemaVersion','overallCapacity','sourceReference','overlapTreatment','limits']);
 if(input.schemaVersion!==1)return fail('Unsupported capacity format.');
 if(!Array.isArray(input.limits)||input.limits.length>1000)return fail('At most 1000 explicit object limits are supported.');
 const limits:VenueCapacityLimit[]=input.limits.map(value=>{
  const row=record(value,['objectId','capacity','includedInObjectId']);
  return {objectId:id(row.objectId),capacity:count(row.capacity),includedInObjectId:row.includedInObjectId===null?null:id(row.includedInObjectId)};
 });
 const byId=new Map(limits.map(limit=>[limit.objectId,limit]));
 if(byId.size!==limits.length)return fail('Each capacity object must occur once.');
 for(const limit of limits){
  const seen=new Set([limit.objectId]);let parent=limit.includedInObjectId;
  while(parent!==null){
   if(seen.has(parent))return fail('Capacity inclusion must not contain a cycle.');
   seen.add(parent);const ancestor=byId.get(parent);
   if(!ancestor)return fail('Every included capacity must reference an explicit limit in this confirmation.');
   parent=ancestor.includedInObjectId;
  }
 }
 return {schemaVersion:1,overallCapacity:count(input.overallCapacity),sourceReference:text(input.sourceReference),overlapTreatment:text(input.overlapTreatment),limits};
}
/** Call with the server-validated exact published layout; client geometry is not authority. */
export function assertVenueCapacityObjects(capacity:VenueCapacityDocument,layout:VenueLayoutDocument):void{
 const objects=new Map(layout.objects.map(object=>[object.id,object]));
 const allowed=new Set(['region','row','row_segment','table','seat','floor_position','capacity_pool']);
 for(const limit of capacity.limits){
  const object=objects.get(limit.objectId);
  if(!object||!allowed.has(object.kind))fail('Capacity must refer to an eligible object in the exact published layout.');
  if((object.kind==='seat'||object.kind==='floor_position')&&limit.capacity!==1)fail('An explicitly approved individual position has capacity one.');
 }
}
