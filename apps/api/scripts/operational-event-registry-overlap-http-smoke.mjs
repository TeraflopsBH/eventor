import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {categoryWorkbook} from './guest-import-category-fixture.mjs';
import {verifyClosedOverlapContention,verifyStatusRestoreDrift} from './closed-event-registry-overlap-contention.mjs';

// Extend the existing owned overlap harness rather than duplicating its TLS,
// worker, authentication, four-transfer and historical-preservation fixtures.
export async function verifyOperationalOverlapWorkflow({api,manager,eventStaff,query,createScenario,choice,org,actor,eventRole,messages,drain,jar,preserved,owner,user,role,colleague,colleagueRole}) {
 async function createOperationalScenario(label='operational',order,destinationAlias=false,includeClosedHistory=true,matchingContact=false) {
  const scenario=await createScenario(label,order,false,includeClosedHistory,matchingContact),startsAt=new Date(Date.now()+35*86400000).toISOString(),endsAt=new Date(Date.now()+35*86400000+7200000).toISOString();
  const event=await api(manager,`/organizations/${org}/events`,'POST',{eventCode:'CI-'+scenario.tag+'-OP',title:'Synthetic operational duplicate '+scenario.tag,startsAt,endsAt,timezoneName:'Europe/Sarajevo'});
  await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2)",[org,actor,eventRole,event.eventId]);
  await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5)",[org,colleague,colleagueRole,event.eventId,actor]);
  await api(manager,`/events/${event.eventId}/guest-registry/enable`,'POST',{});
  await api(manager,`/organizations/${org}/events/${event.eventId}/transition`,'POST',{action:'plan',expectedDetailsRevision:event.detailsRevision,expectedScheduleRevision:event.currentRevision});
  const session=await api(manager,`/organizations/${org}/events/${event.eventId}/sessions`,'POST',{code:'CI_OPERATIONAL',title:'Synthetic operational attendance boundary',startsAt,endsAt});
  const settings=await api(manager,`/events/${event.eventId}/rsvp-settings`);
  const published=await api(manager,`/events/${event.eventId}/rsvp-settings`,'POST',{expectedTimezoneName:'Europe/Sarajevo',expectedRevisionId:settings.policy?.revisionId??null,allowedResponses:['accepted','declined','tentative'],responseDeadline:null,responseChangeAllowed:true});
  const schedule=(await query('SELECT eogp.current_event_schedule_revision_id($1,$2) id',[org,event.eventId]))[0].id;
  const destinationContacts=await api(manager,`/persons/${scenario.destination.personId}/contacts`),destinationContact=destinationContacts.contacts[0];
  await api(manager,`/persons/${scenario.destination.personId}/contacts/${destinationContact.contactId}`,'PATCH',{expectedRevision:destinationContact.revision,consent:destinationContact.consent,primary:true});
  const records=[];
  for(const [index,person] of [scenario.source,scenario.destination].entries()) {
   const participation=await api(manager,`/events/${event.eventId}/participations`,'POST',{personId:person.personId,status:'eligible'});
   const issueBody={scheduleRevisionId:schedule,rsvpPolicyRevisionId:published.policy.revisionId,locale:'en',expiresAt:new Date(Date.now()+60*86400000).toISOString(),presentationSnapshot:{greeting:'Synthetic original operational guest'}};
   const issued=await api(manager,`/events/${event.eventId}/participations/${participation.participationId}/invitation`,'POST',issueBody);
   const contacts=await api(manager,`/persons/${person.personId}/contacts`);await drain();
   const token=messages.filter(message=>message.recipient===contacts.contacts[0].value).at(-1)?.token;assert.ok(token);
   const guest=jar(),headers={'x-guest-invitation-token':token};
   const rsvp=await guest.request('/guest/invitation/me/rsvp','POST',{response:index===0?'accepted':'declined'},randomUUID(),headers);assert.ok([200,201].includes(rsvp.status),rsvp.text);
   records.push({...participation,personId:person.personId,invitationId:issued.invitationId,token,issueBody});
  }
  const current=(await api(manager,`/persons/${scenario.destination.personId}/contacts`)).contacts.find(contact=>contact.contactId===destinationContact.contactId);
  await api(manager,`/persons/${scenario.destination.personId}/contacts/${current.contactId}`,'PATCH',{expectedRevision:current.revision,consent:current.consent,primary:false});
  if(destinationAlias){
   const keeper=await api(manager,`/organizations/${org}/persons`,'POST',{firstName:'Synthetic',lastName:scenario.tag+'-keeper',displayName:'Synthetic alias keeper '+scenario.tag});
   const compared=await api(manager,`/persons/${scenario.destination.personId}/ongoing-merge-preview`,'POST',{destinationPersonId:keeper.personId});assert.equal(compared.blocker,null);
   const merged=await api(manager,`/persons/${scenario.destination.personId}/ongoing-merge`,'POST',{
    destinationPersonId:keeper.personId,sourceRevision:compared.source.revision,destinationRevision:compared.destination.revision,
    reviewId:compared.reviewId,reason:'duplicate_profile',contactResolution:'move_to_destination',ongoingResolution:'preserve_ongoing_event_records'});
   scenario.priorAliasMergeId=merged.mergeId;scenario.originalDestination=scenario.destination;scenario.destination=await api(manager,`/persons/${keeper.personId}`);
  }
  return {...scenario,operationalEvent:{...event,sessionId:session.sessionId,status:'planned',records}};
 }
 async function review(s,operationalChoices=[]) {
  return api(manager,`/persons/${s.source.personId}/operational-overlap-merge-preview`,'POST',{destinationPersonId:s.destination.personId,operationalChoices});
 }
 function body(reviewed) {
  const result={...choice(reviewed),operationalChoices:reviewed.operationalChoices,operationalResolution:'preserve_reviewed_operational_record',ongoingResolution:'preserve_ongoing_event_records'};
  if(reviewed.matchingContactsPresent)result.contactResolution='retain_matching_contacts';
  if(!reviewed.closedOverlapEventCount)delete result.closedOverlapResolution;return result;
 }
 for(const [index,order] of ['asc','desc'].entries()) {
  const scenario=await createOperationalScenario('http-'+order,order,false,index===0,index===0),event=scenario.operationalEvent,winner=event.records[index],loser=event.records[1-index];
  const choices=[{eventId:event.eventId,participationId:winner.participationId}],path=`/persons/${scenario.source.personId}/operational-overlap-merge`;
  let compared=await review(scenario);assert.equal(compared.blocker,'operational_selection_required');assert.equal(compared.operationalOverlapEventCount,1);
  const premature=await manager.request(`/events/${event.eventId}/participations/${loser.participationId}`,'PATCH',{expectedRevision:1,status:'withdrawn'},randomUUID());assert.equal(premature.status,409);
  await api(manager,`/invitations/${loser.invitationId}/revoke`,'POST',{reasonCode:'duplicate_guest_correction'});
  await api(manager,`/events/${event.eventId}/participations/${loser.participationId}`,'PATCH',{expectedRevision:1,status:'withdrawn'});
  compared=await review(scenario,choices);assert.equal(compared.blocker,null);assert.equal(compared.closedOverlapEventCount,index===0?3:0);
  assert.equal(compared.matchingContactsPresent,index===0);
  const originalContacts=[...(await api(manager,`/persons/${scenario.source.personId}/contacts`)).contacts,...(await api(manager,`/persons/${scenario.destination.personId}/contacts`)).contacts];
  const requestBody=body(compared),before=await preserved(),key=randomUUID();
  assert.equal((await eventStaff.request(`/persons/${scenario.source.personId}/operational-overlap-merge-preview`,'POST',{destinationPersonId:scenario.destination.personId,operationalChoices:choices})).status,403);
  const changedChoices={...requestBody,operationalChoices:[{eventId:event.eventId,participationId:randomUUID()}]};
  assert.equal((await manager.request(path,'POST',changedChoices,randomUUID())).status,412);
  await query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND scope_event_id=$4',[org,actor,eventRole,event.eventId]);
  try {
   assert.equal((await manager.request(`/persons/${scenario.source.personId}/operational-overlap-merge-preview`,'POST',{destinationPersonId:scenario.destination.personId,operationalChoices:choices})).status,403);
   assert.equal((await manager.request(path,'POST',requestBody,randomUUID())).status,403);
  } finally {await query('UPDATE eogp.user_role_grants SET revoked_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND scope_event_id=$4',[org,actor,eventRole,event.eventId]);}
  const missingClosed={...requestBody};delete missingClosed.closedOverlapResolution;
  if(compared.closedOverlapEventCount)assert.equal((await manager.request(path,'POST',missingClosed,randomUUID())).status,422);
  else assert.equal(requestBody.closedOverlapResolution,undefined);
  // Revocation was separately completed above. Merging performs no invitation
  // action and must not acquire invitation.manage implicitly.
  await query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='invitation.manage'",[org,eventRole]);
  let merged;
  try {merged=await api(manager,path,'POST',requestBody,key);}finally{await query("INSERT INTO eogp.role_permissions VALUES($1,$2,'invitation.manage') ON CONFLICT DO NOTHING",[org,eventRole]);}
  assert.equal(merged.operationalRecordsPreserved,true);assert.deepEqual(await preserved(),before);
  const retainedContacts=(await api(manager,`/persons/${scenario.destination.personId}/contacts`)).contacts;assert.equal(retainedContacts.length,originalContacts.length);
  for(const original of originalContacts){const retained=retainedContacts.find(contact=>contact.contactId===original.contactId);assert.ok(retained);for(const field of ['value','consent','primary','verified','verification'])assert.deepEqual(retained[field],original[field]);}
  if(compared.matchingContactsPresent)assert.ok(retainedContacts.every(contact=>contact.matchingCount===2));
  const roster=await api(manager,`/events/${event.eventId}/participations?offset=0`);assert.equal(roster.people.length,2);
  assert.equal(roster.people.find(record=>record.participationId===loser.participationId).status,'withdrawn');
  const history=await api(manager,`/organizations/${org}/persons/merges?offset=0`),entry=history.merges.find(record=>record.mergeId===merged.mergeId);
  assert.equal(entry.operationalSelections[0].participationId,winner.participationId);
  assert.equal((await manager.request(`/events/${event.eventId}/participations`,'POST',{personId:scenario.destination.personId,status:'eligible'},randomUUID())).status,409);
  const linkable=await api(manager,`/persons/${scenario.destination.personId}/linkable-events`);assert.equal(linkable.some(candidate=>candidate.eventId===event.eventId),false);
  for(const format of ['csv','xlsx']) {
   const cells=[['Given','Surname','Preferred'],[scenario.source.firstName,scenario.source.lastName,'Synthetic operational '+format]],mapping={firstName:1,lastName:2,preferredName:3};
   const payload=format==='csv'?{csv:cells.map(row=>row.join(',')).join('\n'),mapping}:{xlsx:categoryWorkbook(cells).toString('base64'),sheetIndex:1,headerRow:1,mapping};
   const imports=`/events/${event.eventId}/guest-imports`,staged=await api(manager,imports+(format==='xlsx'?'/xlsx':''),'POST',payload);
   const reviewed=await api(manager,imports+'/'+staged.batchId),match=reviewed.rows[0].updateMatches.find(person=>person.personId===scenario.destination.personId);assert.ok(match);assert.equal(match.onEvent,true);
   const applied=await api(manager,imports+'/'+staged.batchId+'/commit','POST',{updates:[{rowNumber:2,personId:match.personId,expectedRevision:match.revision}]});assert.equal(applied.importedCount,1);
   const linked=(await query('SELECT committed_participation_id id FROM eogp.guest_import_rows WHERE organization_id=$1 AND batch_id=$2 AND row_number=2',[org,staged.batchId]))[0];assert.equal(linked.id,winner.participationId);
  }
  assert.deepEqual(await preserved(),before,'CSV/XLSX reuse changed original event facts or added another record');
  assert.equal((await manager.request(`/events/${event.eventId}/participations/${loser.participationId}`,'PATCH',{expectedRevision:2,status:'ineligible'},randomUUID())).status,409);
  assert.equal((await manager.request(`/events/${event.eventId}/participations/${loser.participationId}/invitation`,'POST',loser.issueBody,randomUUID())).status,404);
  const guest=jar(),winnerHeaders={'x-guest-invitation-token':winner.token};
  const projection=await guest.request('/guest/invitation/me','GET',undefined,undefined,winnerHeaders);assert.equal(projection.status,200,projection.text);
  const revoked=await jar().request('/guest/invitation/me','GET',undefined,undefined,{'x-guest-invitation-token':loser.token});
  assert.equal(revoked.status,409);assert.equal(revoked.json.code,'STATE_CONFLICT');assert.equal(revoked.json.data,undefined);
  const changed=await guest.request('/guest/invitation/me/rsvp','POST',{response:'tentative'},randomUUID(),winnerHeaders);assert.ok([200,201].includes(changed.status),changed.text);
  // A fresh explicitly authorized issue uses the selected original record and
  // the current recipient; this is separate from the merge and its receipt.
  const issued=await api(manager,`/events/${event.eventId}/participations/${winner.participationId}/invitation`,'POST',{...winner.issueBody,invitationId:winner.invitationId});assert.equal(issued.invitationId,winner.invitationId);
  await drain();
  const later=await preserved();await api(manager,`/organizations/${org}/persons/merges/${merged.mergeId}/restore`,'POST',{});assert.deepEqual(await preserved(),later);
  await query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='guest.registry.operational_overlap_merge'",[org]);
  assert.deepEqual(await api(manager,path,'POST',requestBody,key),merged);
  assert.equal((await api(manager,`/persons/${scenario.source.personId}`)).status,'active');
 }
 for(const kind of ['attendance','revoked_credential']) {
  const scenario=await createOperationalScenario('blocked-'+kind),event=scenario.operationalEvent,record=event.records[0];
  if(kind==='attendance')await query("INSERT INTO eogp.attendance_records(organization_id,event_id,session_id,participation_id,attendance_action,attendance_state,actor_membership_id,reason) VALUES($1,$2,$3,$4,'correction','not_present',$5,'Synthetic overlap refusal fixture')",[org,event.eventId,event.sessionId,record.participationId,actor]);
  else await query("INSERT INTO eogp.admission_credentials(organization_id,event_id,participation_id,token_sha256,status,revoked_at) VALUES($1,$2,$3,$4,'revoked',clock_timestamp())",[org,event.eventId,record.participationId,randomBytes(32).toString('hex')]);
  const before=await preserved(),compared=await review(scenario,[{eventId:event.eventId,participationId:record.participationId}]);
  assert.equal(compared.blocker,'operational_attendance_correction_required');
  assert.equal((await manager.request(`/persons/${scenario.source.personId}/operational-overlap-merge`,'POST',body(compared),randomUUID())).status,412);
  assert.deepEqual(await preserved(),before);assert.equal((await api(manager,`/persons/${scenario.source.personId}`)).status,'active');
 }
 const alias=await createOperationalScenario('destination-alias',undefined,true),aliasEvent=alias.operationalEvent,aliasWinner=aliasEvent.records[1],aliasLoser=aliasEvent.records[0];
 await api(manager,`/invitations/${aliasLoser.invitationId}/revoke`,'POST',{reasonCode:'duplicate_guest_correction'});
 await api(manager,`/events/${aliasEvent.eventId}/participations/${aliasLoser.participationId}`,'PATCH',{expectedRevision:1,status:'withdrawn'});
 const aliasChoices=[{eventId:aliasEvent.eventId,participationId:aliasWinner.participationId}],aliasReview=await review(alias,aliasChoices);assert.equal(aliasReview.blocker,null);
 const aliasBefore=await preserved(),aliasBody=body(aliasReview),aliasPath=`/persons/${alias.source.personId}/operational-overlap-merge`,aliasMerged=await api(manager,aliasPath,'POST',aliasBody);
 assert.deepEqual(await preserved(),aliasBefore);
 const dependent=await manager.request(`/organizations/${org}/persons/merges/${alias.priorAliasMergeId}/restore`,'POST',{},randomUUID());
 assert.equal(dependent.status,409);assert.equal(dependent.json.code,'MERGE_OPERATIONAL_DEPENDENCY');
 assert.equal((await api(manager,`/persons/${alias.originalDestination.personId}`)).status,'merged');
 await api(manager,`/organizations/${org}/persons/merges/${aliasMerged.mergeId}/restore`,'POST',{});
 await api(manager,`/organizations/${org}/persons/merges/${alias.priorAliasMergeId}/restore`,'POST',{});
 assert.deepEqual(await preserved(),aliasBefore);
 await query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='guest.registry.operational_overlap_merge'",[org]);
 assert.deepEqual(await api(manager,aliasPath,'POST',aliasBody),aliasMerged);
 console.log('PASS actual HTTP operational correction: separate revocation/withdrawal, both original winners and profile orders, four transfers, mixed closed facts, chosen roster and public RSVP, fresh explicit invitation, history, restoration and cache-deleted recovery');
 async function readyScenario(label,order) {
  const scenario=await createOperationalScenario(label,order),event=scenario.operationalEvent,winner=event.records[order==='asc'?0:1],loser=event.records[order==='asc'?1:0];
  await api(manager,`/invitations/${loser.invitationId}/revoke`,'POST',{reasonCode:'duplicate_guest_correction'});
  await api(manager,`/events/${event.eventId}/participations/${loser.participationId}`,'PATCH',{expectedRevision:1,status:'withdrawn'});
  return {...scenario,operationalChoices:[{eventId:event.eventId,participationId:winner.participationId}]};
 }
 await verifyClosedOverlapContention({owner,query,manager,api,createScenario:readyScenario,
  review:scenario=>review(scenario,scenario.operationalChoices),choice:body,org,actor,user,role,mode:'operational'});
 const drift=await readyScenario('status-drift','asc'),live=drift.operationalEvent,liveGuest=live.records[0];
 await api(manager,`/invitations/${liveGuest.invitationId}/revoke`,'POST',{reasonCode:'synthetic_status_correction'});
 const revised=await api(eventStaff,`/events/${live.eventId}/participations/${liveGuest.participationId}`,'PATCH',{expectedRevision:1,status:'waitlisted'});
 const driftReview=await review(drift,drift.operationalChoices),driftMerge=await api(manager,`/persons/${drift.source.personId}/operational-overlap-merge`,'POST',body(driftReview));
 await verifyStatusRestoreDrift({owner,query,manager,eventStaff,api,org,mixed:drift,merged:driftMerge,live,liveGuest,revision:revised.revision});
 return {createOperationalScenario,readyScenario,review,body};
}
