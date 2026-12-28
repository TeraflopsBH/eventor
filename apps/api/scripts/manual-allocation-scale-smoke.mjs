import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {manualFixture} from './manual-allocation-fixture.mjs';
/** Exercise actual model/command/HTTP boundaries at the supported roster limit. */
export async function verifyManualScale(owner,login){
 const f=await manualFixture(owner,{mode:'zone',roomOnly:true,overall:5000});await owner.query('RESET ROLE');
 await owner.query("SELECT set_config('app.organization_id',$1,false),set_config('app.actor_membership_id',$2,false)",[f.org,f.prep]);
 await owner.query(`WITH added AS (
  INSERT INTO eogp.persons(organization_id,first_name,last_name,display_name,created_by_membership_id)
  SELECT $1,'Synthetic','Scale '||n,'Synthetic scale guest '||n,$3 FROM generate_series(5,5000) n RETURNING id,display_name
 ) INSERT INTO eogp.event_participations(organization_id,event_id,person_id,participation_code,status,added_by_membership_id,person_identity_snapshot)
 SELECT $1,$2,id,'SYN-SCALE-'||id::text,'eligible',$3,jsonb_build_object('firstName','Synthetic','lastName',display_name,'displayName',display_name) FROM added`,[f.org,f.eventId,f.prep]);
 // This owned database has just grown from four to 5000 participation rows.
 // Do not race autovacuum's first statistics collection: without statistics,
 // PostgreSQL can estimate one row for the organization/event prefix and
 // scan that entire prefix for EACH placement's scoped foreign-key check.
 // Collect ordinary planner statistics during fixture preparation, before
 // measuring the unchanged real HTTP commands and their 15-second limit.
 // This is not a cold-statistics or arbitrary loaded-host latency guarantee.
 await owner.query('ANALYZE eogp.event_participations');
 await owner.query('SET ROLE eventor_owner');
 const staff=await login(f.email,f.actor,f),path=`/organizations/${f.org}/events/${f.eventId}/sessions/${f.sessionId}/manual-allocation`;
 let started=performance.now(),r=await staff(path);assert.equal(r.status,200,JSON.stringify(r));const readMs=performance.now()-started,workspace=r.body.data;
 assert.equal(workspace.model.roster.length,5000);assert.equal(workspace.model.targets.length,1);assert.equal(workspace.model.targets[0].targetId,'room');
 const assignments=workspace.model.roster.filter(g=>g.status==='eligible').map(g=>({participationId:g.participationId,targetId:'room'}));assert.equal(assignments.length,4999);
 const fields={expectedHeadRevisionId:null,expectedPublishedRevisionId:null,expectedContextHash:workspace.model.contextHash,assignments};
 assert.ok(Buffer.byteLength(JSON.stringify(fields))>65536,'Scale request did not cross the normal global body limit');
 started=performance.now();r=await staff(path+'/preview','POST',fields);assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.data.valid,true);const previewMs=performance.now()-started;
 started=performance.now();r=await staff(path+'/draft','POST',{...fields,commandId:randomUUID(),reason:'Synthetic full supported roster scale review'});assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.data.assignedCount,4999);const saveMs=performance.now()-started;
 const reviewFields={expectedHeadRevisionId:r.body.data.revisionId,expectedPublishedRevisionId:null,expectedContextHash:workspace.model.contextHash};
 started=performance.now();r=await staff(path+'/review','POST',reviewFields);assert.equal(r.status,200,JSON.stringify(r));const checked=r.body.data,reviewMs=performance.now()-started;
 started=performance.now();r=await staff(path+'/publish','POST',{...reviewFields,commandId:randomUUID(),reviewId:checked.reviewId,fingerprint:checked.fingerprint,acknowledgedUnassignedIds:[],confirmed:true});assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.data.assignedCount,4999);const publishMs=performance.now()-started;
 const current=(await staff(path)).body.data;assert.equal(current.published.analysis.assignments.length,4999);assert.equal(current.published.analysis.unassigned.length,0);assert.equal(current.model.roster.length,5000);
 console.log('PASS actual5000-record room-only HTTP model/preview/save/review/publication with4999 placements, route payload above64KiB and no invented geometry; observed milliseconds '+JSON.stringify(Object.fromEntries(Object.entries({readMs,previewMs,saveMs,reviewMs,publishMs}).map(([k,v])=>[k,Math.round(v)])))+'; no general UI/deep-group performance claim');
}
