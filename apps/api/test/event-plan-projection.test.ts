import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEventPlanProjection,validateEventPlanLayerIds,InvalidEventPlanProjection} from '../src/event-plan-projection.js';
import type {VenueLayoutDocument} from '../../../packages/contracts/venue-layout.js';
import type {VenueCapacityDocument} from '../../../packages/contracts/venue-capacity.js';
const a='a1000000-0000-4000-8000-000000000001',b='b1000000-0000-4000-8000-000000000002',zone='c1000000-0000-4000-8000-000000000003',place='d1000000-0000-4000-8000-000000000004';
function fixture(){
 const layout:VenueLayoutDocument={schemaVersion:1,viewBox:{width:1000,height:1000},calibration:{from:{x:0,y:0},to:{x:100,y:0},distanceMillimetres:2000},layers:[{id:a,label:'Synthetic selected layer',visible:true,locked:false},{id:b,label:'PRIVATE unselected source',visible:false,locked:true}],objects:[
  {id:zone,layerId:a,parentId:null,kind:'region',featureKind:null,label:'Synthetic zone',number:'900',color:'#336699',rotation:0,locked:false,geometry:{type:'rectangle',x:0,y:0,width:1000,height:1000}},
  {id:place,layerId:b,parentId:null,kind:'floor_position',featureKind:null,label:'PRIVATE unselected place',number:'500',color:'#336699',rotation:0,locked:false,geometry:{type:'rectangle',x:100,y:100,width:20,height:20}},
 ]};
 const capacity:VenueCapacityDocument={schemaVersion:1,overallCapacity:5,sourceReference:'PRIVATE provider evidence reference',overlapTreatment:'PRIVATE descriptive provenance',limits:[{objectId:zone,capacity:10,includedInObjectId:null},{objectId:place,capacity:1,includedInObjectId:zone}]};
 return {layout,capacity};
}
test('event projection copies only explicit layers and approved limits without provider evidence or inferred totals',()=>{
 const {layout,capacity}=fixture(),before=JSON.stringify({layout,capacity}),result=buildEventPlanProjection(layout,capacity,[a.toUpperCase()]);
 assert.equal(result.document?.layers.length,1);assert.equal(result.document?.objects.length,1);assert.equal(result.capacity.overallCapacity,5);assert.deepEqual(result.capacity.limits,[capacity.limits[0]]);assert.ok(!JSON.stringify(result).includes('PRIVATE'));
 result.document!.objects[0]!.label='Synthetic local preview edit';assert.equal(JSON.stringify({layout,capacity}),before,'preview mutated authoritative source input');
});
test('room-only projection contains explicit overall capacity and no source geometry or private evidence',()=>{
 const {layout,capacity}=fixture();assert.deepEqual(buildEventPlanProjection(layout,capacity,[]),{schemaVersion:1,document:null,capacity:{overallCapacity:5,limits:[]}});
});
test('projection rejects unknown and repeated layer identities rather than copying extra source data',()=>{
 const {layout,capacity}=fixture();for(const selected of [[a,a.toUpperCase()],['not-an-id'],Array(17).fill(a),[zone]])assert.throws(()=>buildEventPlanProjection(layout,capacity,selected),InvalidEventPlanProjection);
 assert.throws(()=>validateEventPlanLayerIds({layerIds:[a]}),InvalidEventPlanProjection);
});
test('projection cannot silently drop an enclosing approved capacity constraint',()=>{
 const {layout,capacity}=fixture();assert.throws(()=>buildEventPlanProjection(layout,capacity,[b]),InvalidEventPlanProjection);
 const result=buildEventPlanProjection(layout,capacity,[b,a]);assert.deepEqual(result.document?.layers.map(layer=>layer.id),[a,b]);assert.deepEqual(result.capacity.limits,capacity.limits);assert.equal(result.capacity.overallCapacity,5);
});
test('projection requires complete native parent context and never repairs it by disclosing an unselected layer',()=>{
 const {layout,capacity}=fixture();layout.objects[1]!.parentId=zone;
 assert.throws(()=>buildEventPlanProjection(layout,capacity,[b]),InvalidEventPlanProjection);
 assert.equal(buildEventPlanProjection(layout,capacity,[a,b]).document?.objects[1]?.parentId,zone);
});
