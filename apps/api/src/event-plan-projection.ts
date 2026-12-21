import type {VenueLayoutDocument} from '../../../packages/contracts/venue-layout.js';
import type {VenueCapacityDocument} from '../../../packages/contracts/venue-capacity.js';
import type {EventPlanProjection} from '../../../packages/contracts/event-plan-projection.js';
import {validateVenueLayout} from './venue-layout.js';
import {validateVenueCapacity,assertVenueCapacityObjects} from './venue-capacity.js';
import {isUuid} from './uuid.js';

export class InvalidEventPlanProjection extends Error {}
export function validateEventPlanLayerIds(value:unknown):string[]{
 if(!Array.isArray(value)||value.length>16)throw new InvalidEventPlanProjection('Select at most sixteen explicit source layers.');
 const ids=value.map(id=>{
  if(typeof id!=='string'||!isUuid(id))throw new InvalidEventPlanProjection('Expected an explicit source layer identifier.');return id.toLowerCase();
 });
 if(new Set(ids).size!==ids.length)throw new InvalidEventPlanProjection('Select each source layer once.');return ids;
}
/** Pure projection construction, never an authorization or approval decision. */
export function buildEventPlanProjection(source:VenueLayoutDocument,approved:VenueCapacityDocument,selection:unknown):EventPlanProjection{
 const layout=validateVenueLayout(source),capacity=validateVenueCapacity(approved);assertVenueCapacityObjects(capacity,layout);
 const ids=validateEventPlanLayerIds(selection),chosen=new Set(ids);
 if(ids.some(id=>!layout.layers.some(layer=>layer.id===id)))throw new InvalidEventPlanProjection('A selected layer is not in the exact source plan.');
 if(!ids.length)return {schemaVersion:1,document:null,capacity:{overallCapacity:capacity.overallCapacity,limits:[]}};
 const objects=layout.objects.filter(object=>chosen.has(object.layerId)),objectIds=new Set(objects.map(object=>object.id));
 if(objects.some(object=>object.parentId!==null&&!objectIds.has(object.parentId)))throw new InvalidEventPlanProjection('Selected layers omit a parent object. Review the complete parent layer explicitly.');
 const limits=capacity.limits.filter(limit=>objectIds.has(limit.objectId)),limitIds=new Set(limits.map(limit=>limit.objectId));
 if(limits.some(limit=>limit.includedInObjectId!==null&&!limitIds.has(limit.includedInObjectId)))throw new InvalidEventPlanProjection('Selected layers omit an enclosing capacity constraint. Review its layer explicitly.');
 // Keep authoritative source order and values. Never infer totals or automatically
 // copy another layer to repair a selection. Private evidence is deliberately omitted.
 const projection:EventPlanProjection={schemaVersion:1,
  document:{...layout,layers:layout.layers.filter(layer=>chosen.has(layer.id)),objects},
  capacity:{overallCapacity:capacity.overallCapacity,limits}};
 return JSON.parse(JSON.stringify(projection)) as EventPlanProjection;
}
