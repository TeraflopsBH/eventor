import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import argon2 from 'argon2';

/** Owned synthetic fixtures only. Preparers and allocation coordinators have separate authority. */
export async function manualFixture(client,{seating=true,mode='precise_position',roomOnly=false,overall=3}={}){
 assert.match((await client.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]+$/);
 const org=randomUUID(),prep=randomUUID(),actor=randomUUID(),prepUser=randomUUID(),user=randomUUID(),prepSession=randomUUID(),staffSession=randomUUID();
 const prepRole=randomUUID(),role=randomUUID(),password='CI-only-password-2026';
 const prepEmail='ci-manual-preparer-'+prepUser+'@example.invalid',email='ci-manual-coordinator-'+user+'@example.invalid';
 const passwordHash=await argon2.hash(password,{type:argon2.argon2id});
 const query=(sql,args=[])=>client.query(sql,args);
 const result=async(sql,args)=>(await query(sql,args)).rows[0].result;
 await query('BEGIN');
 try{
  await query('SET LOCAL ROLE eventor_owner');
  await query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,prep]);
  await query("INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES($1,$2,'Synthetic manual workspace','event_organizer')",[org,'ci-manual-'+org]);
  for(const [account,member,address,name,session] of [[prepUser,prep,prepEmail,'Synthetic plan preparer',prepSession],[user,actor,email,'Synthetic allocation coordinator',staffSession]]){
   await query("INSERT INTO eogp.users(id,email,display_name,password_hash,status,locale_preference) VALUES($1,$2,$3,$4,'active','en')",[account,address,name,passwordHash]);
   await query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[member,org,account]);
   await query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour')",
    [session,account,org,member,...[0,1].map(()=>createHash('sha256').update(randomBytes(32)).digest('hex'))]);
  }
  await query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'CI-MANUAL-PREP','Synthetic preparer','organization'),($3,$2,'CI-MANUAL-ALLOC','Synthetic allocation coordinator','event')",[prepRole,org,role]);
  for(const permission of ['event.manage','venue.manage','guest.manage','guest.read','guest.registry.read','guest.registry.manage'])
   await query('INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,$3)',[org,prepRole,permission]);
  for(const permission of ['allocation.manage','guest.read'])await query('INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,$3)',[org,role,permission]);
  await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,prep,prepRole]);
  const event=await result("SELECT eogp.create_organizer_event($1,$2,'SYN-MANUAL','Synthetic allocation event',NULL,'2032-01-01 10:00Z','2032-01-01 12:00Z','Europe/Sarajevo','{}','{}') result",[org,prep]);
  const eventId=event.eventId;
  const session=await result("SELECT eogp.create_organizer_event_session($1,$2,$3,'SYN-MANUAL','Synthetic allocation session','2032-01-01 10:00Z','2032-01-01 12:00Z') result",[org,eventId,prep]);
  const sessionId=session.sessionId;
  await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5)",[org,actor,role,eventId,prep]);
  await query("INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,changed_by_membership_id) VALUES($1,$2,'guest_registry',true,$3)",[org,eventId,prep]);
  if(seating)await query("INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,changed_by_membership_id) VALUES($1,$2,'seating',true,$3)",[org,eventId,prep]);
  const venue=await result('SELECT eogp.create_editor_venue($1,$2,$3,$4,$5,$6) result',[org,prep,prepSession,randomUUID(),'Synthetic allocation venue','Europe/Sarajevo']);
  const room=await result('SELECT eogp.create_editor_space($1,$2,$3,$4,$5,$6) result',[org,prep,prepSession,randomUUID(),venue.venueId,'Synthetic allocation room']);
  const draft=await result('SELECT eogp.start_editor_layout($1,$2,$3,$4,$5,NULL,NULL) result',[org,prep,prepSession,randomUUID(),room.spaceId]);
  const layer=(await query("SELECT geometry#>>'{layers,0,id}' id FROM eogp.venue_space_revisions WHERE organization_id=$1 AND id=$2",[org,draft.revisionId])).rows[0].id;
  const region=randomUUID(),tableA=randomUUID(),tableB=randomUUID(),pool=randomUUID(),seats=Array.from({length:4},()=>randomUUID()),label=randomUUID();
  const object=(id,kind,parentId,name,geometry,number='')=>({id,layerId:layer,parentId,kind,featureKind:null,label:name,number,color:'#336699',rotation:0,locked:false,geometry});
  const document={schemaVersion:1,viewBox:{width:1000,height:600},calibration:null,layers:[{id:layer,label:'Synthetic reviewed layer',visible:true,locked:false}],objects:[
   object(region,'region',null,'Synthetic whole region',{type:'rectangle',x:0,y:0,width:1000,height:600}),
   object(tableA,'table',region,'Synthetic table A',{type:'rectangle',x:100,y:100,width:300,height:200}),
   object(tableB,'table',region,'Synthetic table B',{type:'rectangle',x:600,y:100,width:300,height:200}),
   object(pool,'capacity_pool',region,'Synthetic counted area',{type:'rectangle',x:100,y:350,width:300,height:150}),
   ...seats.map((id,i)=>object(id,'seat',i<2?tableA:tableB,'Synthetic position '+(i+1),{type:'rectangle',x:[170,310,670,810][i],y:180,width:30,height:30},String(i+1))),
   object(label,'label',null,'Synthetic annotation',{type:'point',x:20,y:500},'999')]};
  await result('SELECT eogp.save_editor_layout($1,$2,$3,$4,$5,1,$6::jsonb) result',[org,prep,prepSession,randomUUID(),draft.revisionId,JSON.stringify(document)]);
  let review=await result('SELECT eogp.review_editor_layout($1,$2,$3,$4,2) result',[org,prep,prepSession,draft.revisionId]);
  await result('SELECT eogp.publish_editor_layout($1,$2,$3,$4,$5,2,$6,$7,true) result',[org,prep,prepSession,randomUUID(),draft.revisionId,review.reviewId,review.fingerprint]);
  const capacity={schemaVersion:1,overallCapacity:overall,sourceReference:'PRIVATE_SYNTHETIC_CAPACITY_EVIDENCE',overlapTreatment:'PRIVATE_SYNTHETIC_OVERLAP_REVIEW',limits:[
   {objectId:region,capacity:overall,includedInObjectId:null},{objectId:tableA,capacity:2,includedInObjectId:region},{objectId:tableB,capacity:2,includedInObjectId:region},
   {objectId:pool,capacity:2,includedInObjectId:region},
   ...seats.map((objectId,i)=>({objectId,capacity:1,includedInObjectId:i<2?tableA:tableB}))]};
  review=await result('SELECT eogp.review_venue_capacity($1,$2,$3,$4,NULL,$5::jsonb) result',[org,prep,prepSession,draft.revisionId,JSON.stringify(capacity)]);
  const confirmed=(await result('SELECT eogp.confirm_venue_capacity($1,$2,$3,$4,$5,NULL,$6,$7,$8::jsonb,true) result',[org,prep,prepSession,draft.revisionId,randomUUID(),review.reviewId,review.fingerprint,JSON.stringify(capacity)])).receipt;
  const layers=roomOnly?[]:[layer];
  review=await result('SELECT eogp.review_native_event_plan($1,$2,$3,$4,$5,$6,$7,$8::uuid[],$9,NULL) result',[org,prep,prepSession,eventId,sessionId,draft.revisionId,confirmed.confirmationId,layers,mode]);
  const adopted=(await result('SELECT eogp.adopt_native_event_plan($1,$2,$3,$4,$5,$6,$7,$8::uuid[],$9,NULL,$10,$11,$12,true) result',
   [org,prep,prepSession,eventId,sessionId,draft.revisionId,confirmed.confirmationId,layers,mode,review.reviewId,review.fingerprint,randomUUID()])).receipt;
  const guests=[];
  for(let i=0;i<4;i++){
   const personId=randomUUID(),participationId=randomUUID(),displayName='Synthetic allocation guest '+(i+1);
   await query("INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES($1,$2,'Synthetic',$3,$4,$5)",[personId,org,'Allocation '+(i+1),displayName,prep]);
   await query("INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,participation_code,status,added_by_membership_id,person_identity_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)",
    [participationId,org,eventId,personId,'SYN-'+(i+1),i===3?'withdrawn':'eligible',prep,JSON.stringify({firstName:'Synthetic',lastName:'Allocation '+(i+1),displayName})]);
   guests.push({personId,participationId,displayName});
  }
  await query('COMMIT');
  return{org,prep,actor,prepUser,user,prepSession,staffSession,prepRole,role,password,prepEmail,email,eventId,sessionId,
   venueId:venue.venueId,spaceId:room.spaceId,sourceRevisionId:draft.revisionId,capacityConfirmationId:confirmed.confirmationId,approvalId:adopted.approvalId,
   region,tableA,tableB,pool,seats,layer,label,guests,document,capacity};
 }catch(error){await query('ROLLBACK');throw error;}
}
