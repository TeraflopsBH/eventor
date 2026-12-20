import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function runEventSetupHttpScenario({base,fixture,owner}) {
 const root=`/organizations/${fixture.org}/event-setup`,password='CI-only-password-2026';
 async function login(email){
  const response=await fetch(base+'/auth/session',{method:'POST',headers:{origin:fixture.origin,'content-type':'application/json'},body:JSON.stringify({email,password,organizationId:fixture.org})});
  assert.equal(response.status,200,await response.clone().text());
  const csrf=(await response.json()).data.csrfToken,cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  return async(path,method='GET',body,key=randomUUID(),csrfEnabled=true)=>{
   const headers={origin:fixture.origin,cookie,'idempotency-key':key};if(body!==undefined)headers['content-type']='application/json';if(csrfEnabled)headers['x-csrf-token']=csrf;
   const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
   const data=await response.json();return {status:response.status,data,cache:response.headers.get('cache-control')};
  };
 }
 const a=await login(fixture.emailA),otherDevice=await login(fixture.emailA),b=await login(fixture.emailB);
 const draft=randomUUID(),path=root+'/drafts/'+draft;
 const input={title:'Synthetic HTTP setup '+randomUUID().slice(0,8),eventCode:'',timezoneName:'Europe/Sarajevo',startsAtLocal:'',endsAtLocal:'',startsAt:null,endsAt:null,guestRegistryEnabled:false};
 const body={expectedRevision:0,input,mode:'quick',step:'basics'};
 assert.equal((await fetch(base+root)).status,401);
 assert.equal((await a(path,'PUT',body,randomUUID(),false)).status,403);
 for(const invalid of [{...body,sessionId:randomUUID()},{...body,input:{...input,guestNames:['Synthetic']}},{...body,expectedRevision:2**40},{...body,input:{...input,title:'\ud800'}}])assert.equal((await a(path,'PUT',invalid)).status,400);
 const firstKey=randomUUID(),saved=await a(path,'PUT',body,firstKey);assert.equal(saved.status,200,JSON.stringify(saved));assert.match(saved.cache??'',/no-store/);
 const original=await otherDevice(path);assert.equal(original.status,200);assert.equal(original.data.data.input.title,input.title);
 assert.equal((await a(path,'PUT',body,firstKey)).data.data.revision,1);
 await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='event.setup.save'",[fixture.org]);
 const retainedSave=await otherDevice(path,'PUT',body,firstKey);assert.equal(retainedSave.status,200);assert.deepEqual(retainedSave.data,saved.data,'initial save cache expiry changed its original receipt');
 assert.equal((await b(path)).status,404);
 assert.equal((await b(path,'PUT',body)).status,404);
 assert.equal((await b(root)).data.data.drafts.length,0);
 assert.equal((await a(path.replace(fixture.org,randomUUID()))).status,403);
 const preferences=await a(root);assert.equal(preferences.status,200);
 assert.equal((await a(root+'/preference','PUT',{expectedRevision:preferences.data.data.preferenceRevision,mode:'guided'})).status,200);
 assert.equal((await otherDevice(path)).data.data.expiresAt,original.data.data.expiresAt,'presentation/read extended expiry');
 const full={...input,startsAtLocal:'2031-10-26T02:30',endsAtLocal:'2031-10-26T02:45',startsAt:'2031-10-26T00:30:00.000Z',endsAt:'2031-10-26T01:45:00.000Z',guestRegistryEnabled:true};
 assert.equal((await otherDevice(path,'PUT',{expectedRevision:1,input:full,mode:'guided',step:'review'})).status,200);
 assert.equal((await a(path,'PUT',{expectedRevision:1,input:{...full,title:'Synthetic stale device'},mode:'quick',step:'basics'})).status,409);
 let reviewed=await otherDevice(path+'/review','POST',{expectedRevision:2});assert.equal(reviewed.status,200,JSON.stringify(reviewed));
 const staleBody={expectedRevision:2,reviewId:reviewed.data.data.reviewId,reviewFingerprint:reviewed.data.data.reviewFingerprint,confirmed:true};
 assert.equal((await a(path+'/apply','POST',staleBody)).status,409,'new session reused another session review');
 assert.equal((await otherDevice(path,'PUT',{expectedRevision:2,input:{...full,title:full.title+' updated'},mode:'guided',step:'review'})).status,200);
 assert.equal((await otherDevice(path+'/apply','POST',staleBody)).status,409,'changed saved inputs reused old review');
 assert.equal(Number((await owner.query('SELECT count(*) n FROM eogp.events WHERE organization_id=$1',[fixture.org])).rows[0].n),0);
 reviewed=await otherDevice(path+'/review','POST',{expectedRevision:3});assert.equal(reviewed.status,200);
 const applyBody={expectedRevision:3,reviewId:reviewed.data.data.reviewId,reviewFingerprint:reviewed.data.data.reviewFingerprint,confirmed:true};
 const results=await Promise.all(Array.from({length:20},()=>otherDevice(path+'/apply','POST',applyBody)));
 for(const result of results)assert.equal(result.status,201,JSON.stringify(result));
 const receipt=results[0].data.data,eventId=receipt.eventId;
 assert.ok(results.every(result=>JSON.stringify(result.data.data)===JSON.stringify(receipt)),'concurrent apply receipts differ');
 assert.equal(Number((await owner.query('SELECT count(*) n FROM eogp.events WHERE organization_id=$1',[fixture.org])).rows[0].n),1);
 assert.equal((await owner.query("SELECT count(*)::integer n FROM eogp.event_setup_drafts WHERE organization_id=$1 AND id=$2 AND state='applied' AND input='{}'::jsonb",[fixture.org,draft])).rows[0].n,1);
 assert.equal((await a(root)).data.data.drafts.find(row=>row.draftId===draft).state,'applied','completed setup disappeared after an uncertain outcome');
 const person=await a(`/organizations/${fixture.org}/persons`,'POST',{firstName:'Synthetic',lastName:'Setup guest',displayName:'Synthetic setup guest',preferredName:null});assert.equal(person.status,201,JSON.stringify(person));
 const linked=await a(`/events/${eventId}/participations`,'POST',{personId:person.data.data.personId,status:'eligible'});assert.equal(linked.status,201,JSON.stringify(linked));
 const session=await a(`/organizations/${fixture.org}/events/${eventId}/sessions`,'POST',{code:'SYNTHETIC-SETUP-SESSION',title:'Synthetic setup session',startsAt:'2031-10-26T00:35:00.000Z',endsAt:'2031-10-26T01:40:00.000Z'});assert.equal(session.status,201,JSON.stringify(session));
 const laterTitle='Synthetic later event '+randomUUID().slice(0,8);
 const edited=await a(`/organizations/${fixture.org}/events/${eventId}`,'PATCH',{expectedDetailsRevision:1,title:laterTitle,descriptionInternal:null});assert.equal(edited.status,200,JSON.stringify(edited));
 await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='event.setup.apply'",[fixture.org]);
 const recovered=await a(path+'/apply','POST',applyBody);assert.equal(recovered.status,201,JSON.stringify(recovered));assert.deepEqual(recovered.data.data,receipt);
 await owner.query("UPDATE eogp.event_setup_drafts SET saved_at=clock_timestamp()-interval '721 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE organization_id=$1 AND id=$2",[fixture.org,draft]);
 await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='event.setup.apply'",[fixture.org]);
 const afterDeadline=await a(path+'/apply','POST',applyBody);assert.equal(afterDeadline.status,201,JSON.stringify(afterDeadline));assert.deepEqual(afterDeadline.data.data,receipt,'terminal receipt was treated as expired editable input');
 assert.equal((await owner.query('SELECT title FROM eogp.events WHERE organization_id=$1 AND id=$2',[fixture.org,eventId])).rows[0].title,laterTitle);
 assert.equal((await a(path+'/discard','POST',{expectedRevision:3})).status,409);
 const expiredId=randomUUID(),expired=root+'/drafts/'+expiredId;
 assert.equal((await a(expired,'PUT',{...body,input:{...input,title:'Synthetic expired setup'}})).status,200);
 await owner.query("UPDATE eogp.event_setup_drafts SET saved_at=clock_timestamp()-interval '721 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE organization_id=$1 AND id=$2",[fixture.org,expiredId]);
 assert.equal((await a(expired)).status,410);assert.equal((await b(expired)).status,404);
 assert.equal((await a(expired,'PUT',{expectedRevision:1,input,mode:'advanced',step:'basics'})).status,410);
 const grant=(await owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='event.manage' RETURNING permission_code",[fixture.org,fixture.roleA])).rows;
 assert.equal(grant.length,1);
 try{
  const denied=await a(path+'/apply','POST',applyBody);assert.equal(denied.status,403);assert.ok(!JSON.stringify(denied.data).includes(receipt.title));
  assert.equal((await a(path)).status,403);
 }finally{await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'event.manage')",[fixture.org,fixture.roleA]);}
 assert.equal(Number((await owner.query('SELECT count(*) n FROM eogp.events WHERE organization_id=$1',[fixture.org])).rows[0].n),1);
 console.log('PASS real setup HTTP/CSRF, creator isolation, cross-device resume, read/save/mode clocks, stale CAS,20 applies/one event, ordinary guest/session use and cache-expired recovery after later edits');
}
