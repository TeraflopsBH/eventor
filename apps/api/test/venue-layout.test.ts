import assert from 'node:assert/strict';
import test from 'node:test';
import {InvalidVenueLayout,layoutGeometryBounds,validateVenueLayout} from '../src/venue-layout.js';
import type {LayoutObject,VenueLayoutDocument} from '../../../packages/contracts/venue-layout.js';

const layer='11111111-1111-4111-8111-111111111111';
const first='22222222-2222-4222-8222-222222222222';
const second='33333333-3333-4333-8333-333333333333';
const object=(id=first):LayoutObject=>({id,layerId:layer,parentId:null,kind:'region',featureKind:null,label:'Synthetic blue zone',number:'',
  color:'#336699',rotation:0,locked:false,geometry:{type:'rectangle',x:10,y:10,width:20,height:10}});
const document=(objects=[object()]):VenueLayoutDocument=>({schemaVersion:1,viewBox:{width:100,height:100},calibration:null,
  layers:[{id:layer,label:'Native staff geometry',visible:true,locked:false}],objects});

test('native layouts retain explicit floor/table/feature meanings without manufacturing capacity',()=>{
  const source=document([object(),{...object(second),kind:'floor_position',number:'1'},
    {...object('44444444-4444-4444-8444-444444444444'),kind:'feature',featureKind:'column'}]);
  const validated=validateVenueLayout(source);assert.deepEqual(validated,source);assert.notEqual(validated,source);
  assert.equal(validated.calibration,null);assert.equal(validated.objects[1]?.kind,'floor_position');
  assert.equal(Object.hasOwn(validated.objects[1]!,'capacity'),false);
  const injected=structuredClone(source) as unknown as Record<string,unknown>;injected.approvedCapacity=74;
  assert.throws(()=>validateVenueLayout(injected),InvalidVenueLayout);
});

test('native geometry bounds include rotation and ellipse extent',()=>{
  const bounds=layoutGeometryBounds({type:'rectangle',x:10,y:20,width:40,height:10},90);
  assert.ok(Math.abs(bounds.left-25)<1e-8);assert.ok(Math.abs(bounds.top-5)<1e-8);
  assert.ok(Math.abs(bounds.right-35)<1e-8);assert.ok(Math.abs(bounds.bottom-45)<1e-8);
  const ellipse=layoutGeometryBounds({type:'ellipse',x:10,y:20,width:40,height:10},90);
  assert.ok(Math.abs(ellipse.left-25)<1e-8);assert.ok(Math.abs(ellipse.bottom-45)<1e-8);
  const outside=document();outside.objects[0]!.geometry={type:'rectangle',x:0,y:0,width:80,height:10};outside.objects[0]!.rotation=45;
  assert.throws(()=>validateVenueLayout(outside),/fit inside/);
});

test('native geometry refuses executable markup, hidden fields, non-finite and excessive coordinates',()=>{
  for(const mutation of [
    (d:VenueLayoutDocument)=>{(d.objects[0] as unknown as Record<string,unknown>).onclick='synthetic';},
    (d:VenueLayoutDocument)=>{d.objects[0]!.color='url(https://example.invalid/image)';},
    (d:VenueLayoutDocument)=>{d.objects[0]!.geometry={type:'point',x:NaN,y:0};},
    (d:VenueLayoutDocument)=>{d.viewBox.width=Infinity;},
    (d:VenueLayoutDocument)=>{d.objects[0]!.label='invalid\u0000label';},
    (d:VenueLayoutDocument)=>{d.objects[0]!.geometry={type:'polygon',points:Array.from({length:129},(_,x)=>({x:x%100,y:10}))};},
    (d:VenueLayoutDocument)=>{d.objects=Array.from({length:1001},()=>object());},
  ]){const d=document();mutation(d);assert.throws(()=>validateVenueLayout(d),InvalidVenueLayout);}
});

test('numbering is parent-scoped and object hierarchy is complete and acyclic',()=>{
  const a=object(),b=object(second);a.number='1';b.number='1';assert.throws(()=>validateVenueLayout(document([a,b])),/parent scope/);
  b.parentId=a.id;assert.equal(validateVenueLayout(document([a,b])).objects.length,2);
  a.parentId=b.id;assert.throws(()=>validateVenueLayout(document([a,b])),/cycles/);
  a.parentId=null;b.parentId='55555555-5555-4555-8555-555555555555';assert.throws(()=>validateVenueLayout(document([a,b])),/must exist/);
  b.parentId=null;b.number='2';b.layerId='55555555-5555-4555-8555-555555555555';assert.throws(()=>validateVenueLayout(document([a,b])),/existing layer/);
});

test('physical calibration requires explicit distinct points and a finite known measurement',()=>{
  const d=document();d.calibration={from:{x:10,y:10},to:{x:50,y:10},distanceMillimetres:4000};
  assert.deepEqual(validateVenueLayout(d).calibration,d.calibration);
  d.calibration.to={x:10,y:10};assert.throws(()=>validateVenueLayout(d),/distinct measured/);
  d.calibration.to={x:50,y:10};d.calibration.distanceMillimetres=0;assert.throws(()=>validateVenueLayout(d),InvalidVenueLayout);
});

test('native polygons reject degenerate boundaries and crossings while retaining concave rooms',()=>{
  const d=document();
  for(const points of [
    [{x:10,y:10},{x:20,y:10},{x:30,y:10}],
    [{x:10,y:10},{x:80,y:80},{x:80,y:10},{x:10,y:80}],
    [{x:10,y:10},{x:80,y:10},{x:50,y:50},{x:80,y:80},{x:10,y:80},{x:50,y:50}],
  ]){d.objects[0]!.geometry={type:'polygon',points};assert.throws(()=>validateVenueLayout(d),InvalidVenueLayout);}
  d.objects[0]!.geometry={type:'polygon',points:[{x:10,y:10},{x:80,y:10},{x:50,y:50},{x:80,y:80},{x:10,y:80}]};
  assert.equal(validateVenueLayout(d).objects.length,1);
});
