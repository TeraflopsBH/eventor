import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function runVenueLayoutHttpScenario({base,fixture,owner}){
 const root=`/organizations/${fixture.org}`;
 async function login(email,organizationId=fixture.org){
  const response=await fetch(base+'/auth/session',{method:'POST',headers:{origin:fixture.origin,'content-type':'application/json'},body:JSON.stringify({email,password:'CI-only-password-2026',organizationId})});
  assert.equal(response.status,200,await response.clone().text());
  const csrf=(await response.json()).data.csrfToken,cookie=response.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  return async(path,method='GET',body,key=randomUUID(),csrfEnabled=true)=>{
   const headers={origin:fixture.origin,cookie,'idempotency-key':key};if(body!==undefined)headers['content-type']='application/json';if(csrfEnabled)headers['x-csrf-token']=csrf;
   const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:response.status,data:await response.json(),cache:response.headers.get('cache-control')};
  };
 }
 const a=await login(fixture.emailA),other=await login(fixture.emailA),eventOnly=await login(fixture.emailC),foreign=await login(fixture.emailD,fixture.otherOrg);
 assert.equal((await fetch(base+root+'/venues')).status,401);
 assert.equal((await a(root+'/venues','POST',{commandId:randomUUID(),name:'Synthetic no CSRF',timezoneName:'UTC'},randomUUID(),false)).status,403);
 const empty=await a(root+'/venues');assert.equal(empty.status,200);assert.equal(empty.data.data.canCreateVenue,true);assert.equal(empty.data.data.venues.length,0);assert.match(empty.cache??'',/no-store/);
 assert.equal((await eventOnly(root+'/venues')).status,403);assert.ok(!(await eventOnly('/me/workspaces')).data.data.workspaces.includes('venues'));
 assert.equal((await foreign(root+'/venues')).status,403);assert.equal((await foreign(`/organizations/${fixture.otherOrg}/venues`)).data.data.venues.length,0);
 const venueBody={commandId:randomUUID(),name:'Synthetic HTTP venue '+randomUUID().slice(0,8),timezoneName:'Europe/Sarajevo'},venueKey=randomUUID();
 for(const bad of [{...venueBody,actorMembershipId:fixture.actorA},{...venueBody,sessionId:randomUUID()},{...venueBody,name:'\ud800'}])assert.equal((await a(root+'/venues','POST',bad)).status,400);
 const created=await a(root+'/venues','POST',venueBody,venueKey);assert.equal(created.status,201,JSON.stringify(created));const venueId=created.data.data.venueId;
 assert.match(created.data.data.code,/^VNU-/);assert.deepEqual((await a(root+'/venues','POST',venueBody,venueKey)).data,created.data);
 await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='venue.create'",[fixture.org]);
 assert.deepEqual((await other(root+'/venues','POST',venueBody,venueKey)).data,created.data,'venue cache expiry duplicated or changed creation');
 assert.equal((await a(root+'/venues')).data.data.venues.length,1);
 const roomPath=root+`/venues/${venueId}/spaces`,room=await a(roomPath,'POST',{commandId:randomUUID(),name:'Synthetic native HTTP room'});
 assert.equal(room.status,201,JSON.stringify(room));const spaceId=room.data.data.spaceId;
 assert.equal((await a(roomPath)).data.data.spaces.length,1);
 assert.equal((await owner.query('SELECT capacity,area_square_metres FROM eogp.venue_spaces WHERE organization_id=$1 AND id=$2',[fixture.org,spaceId])).rows[0].capacity,null);
 const startBody={commandId:randomUUID(),sourceRevisionId:null,expectedSourceVersion:null},startPath=root+`/spaces/${spaceId}/layouts`;
 const started=await a(startPath,'POST',startBody);assert.equal(started.status,201,JSON.stringify(started));const revisionId=started.data.data.revisionId,path=root+'/layouts/'+revisionId;
 assert.deepEqual((await other(startPath,'POST',startBody)).data,started.data,'stable start command created another layout');
 const loaded=await a(path);assert.equal(loaded.status,200);const document=loaded.data.data.document,layer=document.layers[0].id,regionId=randomUUID();
 document.objects=[
  {id:regionId,layerId:layer,parentId:null,kind:'region',featureKind:null,label:'Synthetic zone',number:'',color:'#336699',rotation:0,locked:false,geometry:{type:'rectangle',x:1000,y:1000,width:5000,height:5000}},
  {id:randomUUID(),layerId:layer,parentId:regionId,kind:'floor_position',featureKind:null,label:'Synthetic floor place',number:'1',color:'#336699',rotation:0,locked:false,geometry:{type:'ellipse',x:2000,y:2000,width:100,height:100}},
  {id:randomUUID(),layerId:layer,parentId:null,kind:'feature',featureKind:'entrance',label:'Synthetic entrance',number:'',color:'#009966',rotation:0,locked:false,geometry:{type:'rectangle',x:1000,y:5500,width:300,height:300}},
 ];
 const saveBody={commandId:randomUUID(),expectedVersion:1,document},saveKey=randomUUID();
 for(const bad of [{...saveBody,document:{...document,approvedCapacity:74}},{...saveBody,expectedVersion:2**40},
  {...saveBody,document:{...document,objects:[{...document.objects[0],onclick:'synthetic'}]}}])assert.equal((await a(path,'PUT',bad)).status,400);
 const saved=await a(path,'PUT',saveBody,saveKey);assert.equal(saved.status,200,JSON.stringify(saved));assert.equal(saved.data.data.version,2);
 assert.equal((await other(path,'PUT',{...saveBody,commandId:randomUUID()})).status,409,'stale device overwrote geometry');
 let review=await a(path+'/review','POST',{expectedVersion:2});assert.equal(review.status,200);assert.ok(review.data.data.warnings.includes('CAPACITY_NOT_APPROVED_BY_LAYOUT'));
 const oldPublication={commandId:randomUUID(),expectedVersion:2,reviewId:review.data.data.reviewId,fingerprint:review.data.data.fingerprint,confirmed:true};
 assert.equal((await other(path+'/publish','POST',oldPublication)).status,409,'another actual session used the old review');
 const changed=structuredClone(document);changed.objects[0].label='Synthetic later saved zone';
 assert.equal((await a(path,'PUT',{commandId:randomUUID(),expectedVersion:2,document:changed})).status,200);
 assert.equal((await a(path+'/publish','POST',oldPublication)).status,409,'changed geometry used the old review');
 await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='venue.layout.save'",[fixture.org]);
 assert.deepEqual((await other(path,'PUT',saveBody,saveKey)).data,saved.data,'old save recovery changed its receipt');
 assert.equal((await a(path)).data.data.document.objects[0].label,changed.objects[0].label,'old save recovery rewrote later geometry');
 review=await a(path+'/review','POST',{expectedVersion:3});assert.equal(review.status,200);
 const publication={commandId:randomUUID(),expectedVersion:3,reviewId:review.data.data.reviewId,fingerprint:review.data.data.fingerprint,confirmed:true},publicationKey=randomUUID();
 for(const extra of ['approvedCapacity','adoptEventPlans','publishGuestMap'])assert.equal((await a(path+'/publish','POST',{...publication,[extra]:true})).status,400,'unsupported publication authority accepted: '+extra);
 const published=await a(path+'/publish','POST',publication,publicationKey);assert.equal(published.status,200,JSON.stringify(published));
 await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='venue.layout.publish'",[fixture.org]);
 assert.deepEqual((await other(path+'/publish','POST',publication,publicationKey)).data,published.data,'publication cache expiry repeated publication');
 assert.equal((await a(path,'PUT',{commandId:randomUUID(),expectedVersion:3,document})).status,409,'published geometry remained editable');
 const copied=await a(startPath,'POST',{commandId:randomUUID(),sourceRevisionId:revisionId,expectedSourceVersion:3});assert.equal(copied.status,201);
 const copyPath=root+'/layouts/'+copied.data.data.revisionId;
 assert.deepEqual((await a(copyPath)).data.data.document,changed,'copy did not preserve stable native identities');
 assert.equal((await a(copyPath,'PUT',{commandId:randomUUID(),expectedVersion:1,document})).status,200);
 assert.deepEqual((await a(path)).data.data.document,changed,'next draft changed published geometry');
 await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[fixture.org,fixture.actorA]);
 await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_venue_id,granted_by_membership_id) VALUES($1,$2,$3,'venue',$4,$5)",[fixture.org,fixture.actorB,fixture.roleB,venueId,fixture.actorA]);await owner.query('COMMIT');
 const b=await login(fixture.emailB),reader=await b(path);assert.equal(reader.status,200);assert.equal(reader.data.data.canManage,false);assert.deepEqual(reader.data.data.document,changed);
 assert.equal((await b(root+'/venues')).data.data.canCreateVenue,false);
 assert.equal((await b(copyPath,'PUT',{commandId:randomUUID(),expectedVersion:2,document})).status,403);
 assert.equal((await b(copyPath+'/review','POST',{expectedVersion:2})).status,403);
 assert.equal((await a(path+'?sessionId='+randomUUID())).status,400);
 Object.assign(fixture,{readableVenueId:venueId,readableSpaceId:spaceId,readableRevisionId:revisionId,editableRevisionId:copied.data.data.revisionId});
 console.log('PASS real HTTP native venue/room/save/resume/review/publication/copy, exact cache-expired recovery, stale/session review refusal, immutable history, scoped read-only, CSRF and tenant boundaries');
 return {a,other,b,root,venueId,spaceId,revisionId,editableRevisionId:copied.data.data.revisionId};
}
