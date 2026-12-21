import test from 'node:test';
import assert from 'node:assert/strict';
import {validateVenueCapacity,assertVenueCapacityObjects,InvalidVenueCapacity} from '../src/venue-capacity.js';
import type {VenueLayoutDocument,LayoutObjectKind} from '../../../packages/contracts/venue-layout.js';
const zone='10000000-0000-4000-8000-000000000001',seat='10000000-0000-4000-8000-000000000002';
const document=()=>({schemaVersion:1,overallCapacity:5,sourceReference:'Synthetic venue confirmation',overlapTreatment:'Individual places consume the enclosing zone limit.',limits:[{objectId:zone,capacity:10,includedInObjectId:null},{objectId:seat,capacity:1,includedInObjectId:zone}]});
function layout(kind:LayoutObjectKind='seat'):VenueLayoutDocument{
 return {schemaVersion:1,viewBox:{width:100,height:100},calibration:null,layers:[],objects:[
  {id:zone,layerId:zone,parentId:null,kind:'region',featureKind:null,label:'Synthetic zone',number:'900',color:'#000000',rotation:0,locked:false,geometry:{type:'rectangle',x:0,y:0,width:100,height:100}},
  {id:seat,layerId:zone,parentId:zone,kind,featureKind:null,label:'Synthetic object',number:'200',color:'#000000',rotation:0,locked:false,geometry:{type:'point',x:10,y:10}},
 ]};
}
test('capacity records explicit ceilings without counting labels or summing overlapping limits',()=>{
 const input=document(),result=validateVenueCapacity(input);assert.deepEqual(result,input);assert.equal(result.overallCapacity,5);assertVenueCapacityObjects(result,layout());
 assert.equal(validateVenueCapacity({...input,overallCapacity:0,limits:[]}).overallCapacity,0);
});
test('capacity rejects unsupported fields, noninteger counts and invalid evidence',()=>{
 const input=document();
 for(const value of [{...input,safeByGeometry:true},{...input,overallCapacity:1.5},{...input,overallCapacity:-1},{...input,overallCapacity:Infinity},{...input,sourceReference:' '},{...input,overlapTreatment:'bad\u0000text'},{...input,sourceReference:'bad\ud800text'},{...input,limits:[{...input.limits[0],guessed:true}]}])assert.throws(()=>validateVenueCapacity(value),InvalidVenueCapacity);
});
test('capacity inclusion rejects duplicate identities, absent parents and cycles',()=>{
 const input=document();
 for(const limits of [[input.limits[0],input.limits[0]],[input.limits[1]],[{...input.limits[0],includedInObjectId:seat},input.limits[1]],[{...input.limits[0],includedInObjectId:zone}]])assert.throws(()=>validateVenueCapacity({...input,limits}),InvalidVenueCapacity);
});
test('capacity cannot turn labels, boundaries or features into assignable objects',()=>{
 const capacity=validateVenueCapacity(document());
 for(const kind of ['label','path','feature','space_boundary'] as const)assert.throws(()=>assertVenueCapacityObjects(capacity,layout(kind)),InvalidVenueCapacity);
 assert.throws(()=>assertVenueCapacityObjects(capacity,{...layout(),objects:[]}),InvalidVenueCapacity);
});
test('explicit individual seat and floor-position approval remains one and plan-specific',()=>{
 for(const kind of ['seat','floor_position'] as const){
  assertVenueCapacityObjects(validateVenueCapacity(document()),layout(kind));
  assert.throws(()=>assertVenueCapacityObjects(validateVenueCapacity({...document(),limits:[{objectId:seat,capacity:2,includedInObjectId:null}]}),layout(kind)),InvalidVenueCapacity);
 }
 const next=layout();next.objects[1]={...next.objects[1]!,id:'10000000-0000-4000-8000-000000000003'};
 assert.throws(()=>assertVenueCapacityObjects(validateVenueCapacity(document()),next),InvalidVenueCapacity);
});
