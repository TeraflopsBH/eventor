import assert from 'node:assert/strict';
import pg from 'pg';
import {manualFixture} from './manual-allocation-fixture.mjs';
import {verifyManualModel} from './manual-allocation-model-smoke.mjs';
import {verifyManualCommands} from './manual-allocation-command-smoke.mjs';
import {verifyManualModes} from './manual-allocation-mode-smoke.mjs';

assert.equal(process.env.EVENTOR_MANUAL_ALLOCATION_SYNTHETIC,'1','Owned synthetic database opt-in required');
const client=new pg.Client({connectionString:process.env.MIGRATOR_URL});await client.connect();
const id=n=>'60000000-0000-4000-8000-'+n.toString(16).padStart(12,'0');
const [region,table,seat1,seat2,room,group1,group2,guest1,guest2,guest3]=Array.from({length:10},(_,i)=>id(i+1));
const clone=value=>structuredClone(value);
const object=(objectId,kind,parentId)=>({id:objectId,kind,parentId,layerId:id(40),featureKind:null,
 label:'Synthetic '+kind,number:'',color:'#334455',rotation:0,locked:true,
 geometry:kind==='seat'?{type:'point',x:1,y:1}:{type:'rectangle',x:0,y:0,width:20,height:20}});
const projection={schemaVersion:1,document:{schemaVersion:1,viewBox:{width:100,height:100},calibration:null,
 layers:[{id:id(40),label:'Synthetic layer',visible:true,locked:true}],objects:[object(region,'region',null),
 object(table,'table',region),object(seat1,'seat',table),object(seat2,'seat',table)]},capacity:{overallCapacity:2,
 limits:[{objectId:region,capacity:2,includedInObjectId:null},{objectId:table,capacity:2,includedInObjectId:region},
 {objectId:seat1,capacity:1,includedInObjectId:table},{objectId:seat2,capacity:1,includedInObjectId:table}]}};
const bindings=projection.document.objects.map((o,i)=>({nativeObjectId:o.id,snapshotObjectId:id(100+i)}));
async function targets(value=projection,mode='precise_position',links=bindings){return(await client.query(
 'SELECT eogp.manual_allocation_targets($1::jsonb,$2::jsonb,$3,$4,$5) result',[JSON.stringify(value),JSON.stringify(links),mode,room,'Synthetic room'])).rows[0].result;}
async function analyze(model,placements){return(await client.query('SELECT eogp.analyze_manual_allocation($1::jsonb,$2::jsonb) result',
 [JSON.stringify(model),JSON.stringify(placements)])).rows[0].result;}
const placement=(participationId,targetId)=>({participationId,targetId});
const both=[placement(guest1,seat1),placement(guest2,seat2)];
const issue=(result,code,severity='error')=>result.issues.some(i=>i.code===code&&i.severity===severity);
try{
 assert.match((await client.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]+$/,'Never run against donor or preview');
 await client.query('SET ROLE eventor_owner');await client.query("SET statement_timeout='20s'");
 const choices=await targets();assert.equal(choices.length,2);assert.ok(choices.every(t=>t.blockedReason===null));
 assert.deepEqual(choices[0].countingLimitIds,[seat1,table,region]);
 assert.deepEqual(choices[0].scopes,{room,zone:region,table});
 const model={source:{projection},targets:choices,roster:[
  {participationId:guest1,participationCode:'SYN-1',displayName:'Synthetic First',status:'eligible',groupIds:[group1],rootPersonId:id(80)},
  {participationId:guest2,participationCode:'SYN-2',displayName:'Synthetic Second',status:'eligible',groupIds:[group2],rootPersonId:id(81)},
  {participationId:guest3,participationCode:'SYN-3',displayName:'Synthetic Withdrawn',status:'withdrawn',groupIds:[],rootPersonId:id(82)}],
  rules:[],locks:[],blockedGuestIds:[],overlappingRoom:false};
 let result=await analyze(model,[both[0]]);assert.equal(result.valid,true);assert.deepEqual(result.unassigned.map(g=>g.participationId),[guest2]);
 assert.equal(Object.hasOwn(result.unassigned[0],'rootPersonId'),false);
 assert.equal(result.usage.overall.count,1);assert.equal(result.usage.limits.find(l=>l.objectId===table).count,1);
 result=await analyze(model,[]);assert.equal(result.valid,true);assert.equal(result.unassigned.length,2);
 result=await analyze(model,both);assert.equal(result.valid,true);assert.equal(result.unassigned.length,0);
 assert.equal(result.usage.limits.find(l=>l.objectId===region).count,2);
 const limited=clone(model);limited.source.projection.capacity.limits.find(l=>l.objectId===table).capacity=1;
 result=await analyze(limited,both);assert.ok(issue(result,'target_capacity'));assert.equal(result.valid,false);
 const shared=clone(model);shared.source.projection.capacity.limits.find(l=>l.objectId===region).capacity=1;
 assert.ok(issue(await analyze(shared,both),'target_capacity'));
 const overall=clone(model);overall.source.projection.capacity.overallCapacity=1;assert.ok(issue(await analyze(overall,both),'overall_capacity'));
 result=await analyze(model,[placement(guest1,seat1),placement(guest2,seat1)]);assert.ok(issue(result,'target_capacity'));
 assert.ok(issue(await analyze(model,[placement(guest3,seat1)]),'guest_ineligible'));
 assert.ok(issue(await analyze(model,[placement(id(999),seat1)]),'guest_ineligible'));
 assert.ok(issue(await analyze(model,[placement(guest1,id(999))]),'target_unavailable'));
 const ambiguous=clone(projection);ambiguous.capacity.limits.find(l=>l.objectId===seat2).includedInObjectId=region;
 const ambiguousTargets=await targets(ambiguous);assert.equal(ambiguousTargets.find(t=>t.targetId===seat2).blockedReason,'capacity_ancestry');
 assert.ok(issue(await analyze({...model,targets:ambiguousTargets},[both[1]]),'capacity_ancestry'));
 const cyclic=clone(projection);cyclic.capacity.limits[0].includedInObjectId=seat1;
 await assert.rejects(()=>targets(cyclic),error=>error.code==='22023');
 const rule={ruleId:id(50),firstGroupId:group1,secondGroupId:group2,scope:'zone',condition:'together',priority:'required'};
 assert.equal((await analyze({...model,rules:[rule]},both)).valid,true);
 assert.ok(issue(await analyze({...model,rules:[{...rule,condition:'apart'}]},both),'placement_rule'));
 result=await analyze({...model,rules:[{...rule,condition:'apart',priority:'preferred'}]},both);
 assert.equal(result.valid,true);assert.ok(issue(result,'placement_rule','warning'));
 assert.equal((await analyze({...model,rules:[{...rule,condition:'apart'}]},[both[0]])).valid,true,'Unassigned counterpart has no inferred placement');
 const noScope=clone(model);noScope.targets[1].scopes.zone=null;
 assert.ok(issue(await analyze({...noScope,rules:[rule]},both),'rule_scope_unavailable'));
 const locked={...model,locks:[{lockId:id(60),participationId:guest1,targetId:seat1}]};
 assert.equal((await analyze(locked,[both[0]])).valid,true);
 assert.ok(issue(await analyze(locked,[placement(guest1,seat2)]),'locked_placement'));
 assert.ok(issue(await analyze(locked,[]),'locked_placement'));
 assert.ok(issue(await analyze({...model,blockedGuestIds:[guest1]},[both[0]]),'overlapping_guest'));
 assert.ok(issue(await analyze({...model,overlappingRoom:true},[both[0]]),'overlapping_room'));
 assert.equal((await analyze({...model,overlappingRoom:true},[])).valid,true,'An empty plan claims no occupied position');
 await assert.rejects(()=>analyze(model,[both[0],both[0]]),error=>error.code==='22023');
 await assert.rejects(()=>analyze(model,[{...both[0],capacity:999}]),error=>error.code==='22023');
 const roomOnly={schemaVersion:1,document:null,capacity:{overallCapacity:2,limits:[]}};
 const roomTargets=await targets(roomOnly,'zone',[]);assert.equal(roomTargets.length,1);assert.equal(roomTargets[0].targetId,'room');
 assert.equal((await targets(roomOnly,'precise_position',[])).length,0,'No geometry means no invented precise seat');
 assert.equal((await analyze({...model,source:{projection:roomOnly},targets:roomTargets},[placement(guest1,'room')])).valid,true);
 const volume=5000,largeTarget={...choices[0],targetId:id(70),kind:'capacity_pool',capacity:volume,countingLimitIds:[id(70)]};
 const largeModel={...model,targets:[largeTarget],roster:Array.from({length:volume},(_,i)=>({participationId:id(1000+i),
  participationCode:'SYN-'+i,displayName:'Synthetic Guest '+i,status:'eligible',groupIds:[i%2?group1:group2]})),
  source:{projection:{schemaVersion:1,document:null,capacity:{overallCapacity:volume,limits:[{objectId:id(70),capacity:volume,includedInObjectId:null}]}}},
  rules:[{...rule,scope:'room'}]};
 const start=performance.now();result=await analyze(largeModel,largeModel.roster.map(g=>placement(g.participationId,id(70))));
 assert.equal(result.valid,true);assert.equal(result.unassigned.length,0);assert.equal(result.usage.overall.count,volume);
 console.log('PASS full-set capacity/rule analysis for5000 guests in '+Math.round(performance.now()-start)+'ms');
 for(const signature of ['eogp.manual_allocation_targets(jsonb,jsonb,text,uuid,text)','eogp.analyze_manual_allocation(jsonb,jsonb)']){
  const grants=(await client.query("SELECT has_function_privilege('eventor_runtime',$1,'EXECUTE') runtime,has_function_privilege('eventor_auth',$1,'EXECUTE') auth,has_function_privilege('eventor_worker',$1,'EXECUTE') worker",[signature])).rows[0];
  assert.deepEqual(grants,{runtime:false,auth:false,worker:false});
 }
 console.log('PASS confirmed explicit capacity chains, ambiguous containment, eligibility, hard/preferred group scopes, locks, exact unassigned list and private helpers');
 const fixture=await manualFixture(client);await verifyManualModel(client,fixture);
 await verifyManualCommands(client,fixture);
 await verifyManualModes(client);
}finally{await client.end();}
