// Disposable database/API verification. The principal adapter is synthetic;
// production-cookie/CSRF and staff navigation are verified by the browser flow.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit synthetic-only opt-in required');
assert.ok(process.env.MIGRATOR_URL&&(process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL),'Isolated owner/runtime URLs required');
const a='10000000-0000-0000-0000-00000000000a',b='10000000-0000-0000-0000-00000000000b',booking='f0000000-0000-0000-0000-00000000000a';
const user=randomUUID(),otherUser=randomUUID(),actorA=randomUUID(),actorB=randomUUID(),otherB=randomUUID(),roleA=randomUUID(),roleB=randomUUID(),bookRole=randomUUID(),event=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});let api,rotated,pool;
try{
 await owner.connect();assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_partner247_/);await owner.query('SET ROLE eventor_owner');
 const tx=async(org,actor,operation)=>{await owner.query('BEGIN');try{await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}};
 await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic introduction operator','active'),($3,$4,'Synthetic other introduction manager','active')",[user,`partner-api-${user}@example.invalid`,otherUser,`partner-api-other-${otherUser}@example.invalid`]);
 for(const [org,actor,role] of [[a,actorA,roleA],[b,actorB,roleB]])await tx(org,actor,async()=>{
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic introduction manager','organization')",[role,org,`CI-PARTNER-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'collaboration.manage')",[org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
 });
 await tx(b,actorB,async()=>{
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[otherB,b,otherUser]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$4)",[b,otherB,roleB,actorB]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'event.manage')",[b,roleB]);
  await owner.query("INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES($1,$2,$3,'Synthetic introduced partner event',$4)",[event,b,`CI-PARTNER-${event}`,actorB]);
 });
 const before=await tx(a,actorA,async()=>(await owner.query('SELECT to_jsonb(record) data FROM eogp.booking_records record WHERE organization_id=$1 AND id=$2',[a,booking])).rows[0].data);
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
 const apiPids=new Set();pool.on("connect",client=>apiPids.add(client.processID));
 await assert.rejects(pool.query('SELECT * FROM eogp.collaboration_partner_introduction_lookup'),error=>error.code==='42501');
 await assert.rejects(pool.query('SELECT * FROM eogp.collaboration_partner_introductions'),error=>error.code==='42501');
 let principal={organizationId:b,membershipId:actorB,userId:user};
 const key=randomBytes(32),privateKey=randomBytes(32),dependencies={pool,bookingCapabilityKey:key,privateFieldEncryptionKey:privateKey,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true};
 api=buildApi(dependencies);
 const call=async(request,status,label)=>{const response=await api.inject(request);assert.equal(response.statusCode,status,`${label}: unexpected status (safe code ${response.json().code??'none'})`);return response;};
 const read=async(url,status=200)=>call({method:'GET',url},status,'private read');
 const post=async(url,payload,status=200,requestKey)=>call({method:'POST',url,payload,...(requestKey?{headers:{'idempotency-key':requestKey}}:{})},status,'private command');
 const expiresAt=new Date(Date.now()+3600000).toISOString(),issuePath=`/organizations/${b}/partner-introductions`,issueKey=randomUUID(),issueBody={expiresAt,identitySharingConfirmed:true};
 await post(issuePath,{...issueBody,identitySharingConfirmed:'true'},400,randomUUID());
 await post(issuePath,{...issueBody,actorMembershipId:actorA},400,randomUUID());
 const [first,second]=await Promise.all([post(issuePath,issueBody,201,issueKey),post(issuePath,issueBody,201,issueKey)]);
 const issued=first.json().data;assert.match(issued.introductionToken,/^evpi1_[A-Za-z0-9_-]{43}$/);
 assert.ok(JSON.stringify(first.json().data)===JSON.stringify(second.json().data),'concurrent issuance did not recover the same safe link');
 assert.equal(first.headers['cache-control'],'no-store, private');assert.equal(first.headers['referrer-policy'],'no-referrer');
 const token=issued.introductionToken,id=issued.introductionId;
 const recovered=(await post(`/partner-introductions/${id}/link`,{})).json().data;
 assert.ok(recovered.introductionToken===token,'explicit link recovery changed the credential');
 rotated=buildApi({...dependencies,bookingCapabilityKey:randomBytes(32)});
 const wrongKey=await rotated.inject({method:'POST',url:`/partner-introductions/${id}/link`,payload:{}});
 assert.equal(wrongKey.statusCode,500,'changed key returned a different link for the retained introduction');
 assert.equal(wrongKey.json().data,undefined);
 assert.ok((await post(`/partner-introductions/${id}/link`,{})).json().data.introductionToken===token,'failed key recovery altered the original credential');
 await tx(b,actorB,()=>owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2 AND operation_id='collaboration.partner_introduction.issue'",[b,actorB]));
 const rotatedIssuance=await rotated.inject({method:'POST',url:issuePath,payload:issueBody,headers:{'idempotency-key':issueKey}});
 assert.equal(rotatedIssuance.statusCode,409,'same retained issuance with a rotated key must fail closed after cache expiry');assert.equal(rotatedIssuance.json().data,undefined);
 await post(issuePath,{...issueBody,expiresAt:new Date(Date.parse(issueBody.expiresAt)+60000).toISOString()},409,issueKey);
 const exactReissue=(await post(issuePath,issueBody,201,issueKey)).json().data;
 assert.ok(exactReissue.introductionId===id&&exactReissue.introductionToken===token,'cache-independent original issuance recovery changed its link');
 const listed=(await read(issuePath)).json().data;
 assert.equal(listed.introductions.filter(item=>item.introductionId===id).length,1);
 assert.ok(!JSON.stringify(listed).includes(token)&&!JSON.stringify(listed).includes('derivationNonce')&&!JSON.stringify(listed).includes('token_sha256'),'history leaked private credential material');
 principal={organizationId:b,membershipId:otherB,userId:otherUser};await post(`/partner-introductions/${id}/link`,{},403);
 principal={organizationId:a,membershipId:actorA,userId:user};await read(issuePath,403);await post(`/partner-introductions/${id}/link`,{},404);
 const intent={introductionToken:token,proposalKind:'booking_link',purpose:'Synthetic introduced booking link',validFrom:new Date(Date.now()-60000).toISOString(),validUntil:null};
 const previewPath=`/bookings/${booking}/partner-introduction-review`,proposalPath=`/bookings/${booking}/introduced-collaboration-grants`;
 await post(previewPath,intent,403);
 await tx(a,actorA,async()=>{
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic exact source booking manager','booking')",[bookRole,a,`CI-PARTNER-BOOK-${bookRole}`]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[a,bookRole]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,'booking',$4,$2)",[a,actorA,bookRole,booking]);
 });
 await post(previewPath,{...intent,granteeOrganizationId:b},400);
 await post(previewPath,{...intent,purpose:token},400);
 await post(`/bookings/${randomUUID()}/partner-introduction-review`,intent,403);
 const review=(await post(previewPath,intent)).json().data;
 assert.equal(review.recipientOrganizationId,b);assert.equal(review.recipientDisplayName,issued.capturedName);assert.deepEqual(review.allowedActions,['booking.event.link']);
 const payload={...intent,reviewFingerprint:review.reviewFingerprint,proposalConfirmed:true};
 await post(proposalPath,{...payload,proposalConfirmed:'true'},400,randomUUID());
 await post(proposalPath,{...payload,reviewFingerprint:'0'.repeat(64)},412,randomUUID());
 // Deliberately reuse the credential as the caller's key: no raw credential may
 // be persisted even in the canonical idempotency/provenance key columns.
 const [created,retried]=await Promise.all([post(proposalPath,payload,201,token),post(proposalPath,payload,201,token)]);
 const proposal=created.json().data;assert.deepEqual(retried.json().data,proposal);
 assert.equal(proposal.status,'proposed');assert.equal(proposal.granteeDisplayName,null);assert.equal(proposal.granteeIntroduction.displayName,issued.capturedName);
 assert.ok(!JSON.stringify(proposal).includes(token)&&!('_freshEffect' in proposal),'private effect marker or credential entered the public receipt');
 const noticeIntent={...intent,proposalKind:'disruption_notice',purpose:'Synthetic introduced notice sharing'};
 const noticeReview=(await post(previewPath,noticeIntent)).json().data;assert.deepEqual(noticeReview.allowedActions,['booking.disruption.read']);
 const notice=(await post(proposalPath,{...noticeIntent,reviewFingerprint:noticeReview.reviewFingerprint,proposalConfirmed:true},201,randomUUID())).json().data;
 assert.equal(notice.status,'proposed');assert.deepEqual(notice.allowedActions,['booking.disruption.read']);
 principal={organizationId:b,membershipId:actorB,userId:user};
 const linkRequest={bookingOwnerOrganizationId:a,bookingId:booking,collaborationGrantId:proposal.grantId,relationshipKind:'venue_for_event'},linkKey=randomUUID();
 await post(`/events/${event}/booking-links`,linkRequest,403,linkKey);
 const grantReview=(await read(`/collaboration-grants/${proposal.grantId}`)).json().data;
 await post(`/collaboration-grants/${proposal.grantId}/accept`,{expectedReviewFingerprint:grantReview.reviewFingerprint},200,randomUUID());
 await post(`/events/${event}/booking-links`,linkRequest,201,linkKey);
 // The introduced notice grant is usable only after its own exact
 // acceptance, independently of the event-link grant and introduction itself.
 principal={organizationId:a,membershipId:actorA,userId:user};
 const sourceNotice=(await post(`/bookings/${booking}/disruption-notices`,{reasonCategory:'availability',publicSummary:'Synthetic introduced partner notice'},201,randomUUID())).json().data;
 const publicationBody={sourceNoticeId:sourceNotice.noticeId,grantId:notice.grantId};
 await post(`/bookings/${booking}/disruption-publications`,publicationBody,403,randomUUID());
 principal={organizationId:b,membershipId:actorB,userId:user};
 const exactNoticeReview=(await read(`/collaboration-grants/${notice.grantId}`)).json().data;
 await post(`/collaboration-grants/${notice.grantId}/accept`,{expectedReviewFingerprint:exactNoticeReview.reviewFingerprint},200,randomUUID());
 principal={organizationId:a,membershipId:actorA,userId:user};
 await post(`/bookings/${booking}/disruption-publications`,{...publicationBody,grantId:proposal.grantId},403,randomUUID());
 const publication=(await post(`/bookings/${booking}/disruption-publications`,publicationBody,201,randomUUID())).json().data;
 principal={organizationId:b,membershipId:actorB,userId:user};
 const available=(await read(`/events/${event}/partner-disruption-publications`)).json().data;
 assert.ok(available.options.some(item=>item.publicationId===publication.publicationId),'accepted introduced notice was not available to the linked event');
 const receipt=(await post(`/events/${event}/partner-disruption-receipts`,{publicationId:publication.publicationId},201,randomUUID())).json().data;
 assert.equal(receipt.status,'received');assert.equal(receipt.resolutionKind,'unresolved');
 await read(`/bookings/${booking}/disruption-notices`,403);
 await post(`/partner-introductions/${id}/revoke`,{revocationConfirmed:true},200,token);
 const revoked=(await read(issuePath)).json().data.introductions.find(item=>item.introductionId===id);assert.ok(revoked.revokedAt);assert.equal(revoked.canRecover,false);
 await post(`/partner-introductions/${id}/link`,{},409);
 principal={organizationId:a,membershipId:actorA,userId:user};
 await post(previewPath,intent,404);
 const cached=(await post(proposalPath,payload,201,token)).json().data;assert.deepEqual(cached,proposal,'retained creation receipt changed after introduction revocation/recipient acceptance');
 await post(proposalPath,payload,404,randomUUID());
 await tx(a,actorA,async()=>{
  const rows=(await owner.query("SELECT idempotency_key,response_body FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2 AND operation_id='booking.collaboration.introduced.propose'",[a,actorA])).rows;
  const proof=(await owner.query('SELECT command_nonce FROM eogp.booking_collaboration_introduction_proposals WHERE organization_id=$1 AND proposed_by_membership_id=$2',[a,actorA])).rows;
  assert.ok(!JSON.stringify(rows).includes(token)&&!JSON.stringify(proof).includes(token),'raw credential persisted in provider cache/provenance');
  assert.equal((await owner.query("SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='collaboration.grant.proposed'",[a,proposal.grantId])).rows[0].n,1);
  const after=(await owner.query('SELECT to_jsonb(record) data FROM eogp.booking_records record WHERE organization_id=$1 AND id=$2',[a,booking])).rows[0].data;
  assert.ok(JSON.stringify(after)===JSON.stringify(before),'identity/grant/link flow changed provider booking facts');
 });
 await tx(b,actorB,async()=>{
  const rows=(await owner.query("SELECT idempotency_key,response_body FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2 AND operation_id LIKE 'collaboration.partner_introduction.%'",[b,actorB])).rows;
  const audit=(await owner.query('SELECT safe_metadata FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2',[b,id])).rows;
  assert.ok(!JSON.stringify(rows).includes(token)&&!JSON.stringify(audit).includes(token),'raw credential persisted in issuer cache/audit');
 });
 // Real database waits and immediate/deferred response-storage failures. Only
 // this invocation's synthetic principal is affected; all hooks are removed.
 const snapshot=()=>tx(a,actorA,async()=>{
  const result={};
  for(const [table,column] of [['collaboration_grants','proposed_by_membership_id'],['booking_collaboration_introduction_proposals','proposed_by_membership_id'],['audit_events','actor_membership_id'],['idempotency_records','principal_id']])
   result[table]=(await owner.query(`SELECT to_jsonb(r) data FROM eogp.${table} r WHERE organization_id=$1 AND ${column}=$2 ORDER BY to_jsonb(r)::text`,[a,actorA])).rows;
  result.booking=(await owner.query('SELECT to_jsonb(r) data FROM eogp.booking_records r WHERE organization_id=$1 AND id=$2',[a,booking])).rows;
  return result;
 });
 const newIntroduction=async(seconds=3600)=>{
  principal={organizationId:b,membershipId:actorB,userId:user};
  const value=(await post(issuePath,{expiresAt:new Date(Date.now()+seconds*1000).toISOString(),identitySharingConfirmed:true},201,randomUUID())).json().data;
  principal={organizationId:a,membershipId:actorA,userId:user};return value;
 };
 await post(previewPath,{...intent,introductionToken:'evpi1_'+randomBytes(32).toString('base64url')},404);
 await post(previewPath,{...intent,introductionToken:'evbi1_'+randomBytes(32).toString('base64url')},400);
 const own=(await post(`/organizations/${a}/partner-introductions`,{expiresAt,identitySharingConfirmed:true},201,randomUUID())).json().data;
 await post(previewPath,{...intent,introductionToken:own.introductionToken},422);
 for(const scenario of ['immediate_failure','deferred_failure','introduction_expiry','authority_expiry','proposal_before_revoke']){
  const fresh=await newIntroduction(scenario==='introduction_expiry'?6:3600);
  const meaning={...intent,introductionToken:fresh.introductionToken,purpose:'Synthetic transactional introduction '+scenario};
  const ready=(await post(previewPath,meaning)).json().data,body={...meaning,reviewFingerprint:ready.reviewFingerprint,proposalConfirmed:true},commandKey=randomUUID();
  if(scenario==='authority_expiry')await tx(a,actorA,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '6 seconds' WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL",[a,actorA,bookRole]));
  const beforeFailure=await snapshot(),hook='ci_partner247_'+randomBytes(8).toString('hex'),lock=Math.floor(Math.random()*2147483647);
  const failing=scenario.endsWith('_failure'),deferred=scenario==='deferred_failure';
  let pending,revokePending;const observer=new pg.Client({connectionString:process.env.MIGRATOR_URL});await observer.connect();
  try{
   const action=failing?"RAISE EXCEPTION 'synthetic partner response failure' USING ERRCODE='23514';":`PERFORM pg_advisory_xact_lock(24764,${lock});`;
   await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $hook$ BEGIN ${action} RETURN NEW;END;$hook$`);
   await owner.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
   await owner.query(`CREATE ${deferred?'CONSTRAINT ':''}TRIGGER ${hook} ${deferred?'AFTER':'BEFORE'} UPDATE OF response_body ON eogp.idempotency_records ${deferred?'DEFERRABLE INITIALLY DEFERRED ':''}FOR EACH ROW WHEN(NEW.operation_id='booking.collaboration.introduced.propose' AND NEW.principal_id='${actorA}'::uuid) EXECUTE FUNCTION eogp.${hook}()`);
   if(!failing){await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(24764,$1)',[lock]);}
   const expected=failing?422:scenario==='authority_expiry'?403:scenario==='introduction_expiry'?409:201;
   pending=post(proposalPath,body,expected,commandKey);
   if(!failing){
    let observed=false;
    for(let n=0;n<200;n++){
     for(const pid of apiPids)if((await observer.query('SELECT pg_blocking_pids($1) blockers',[pid])).rows[0].blockers.includes(owner.processID)){observed=true;break;}
     if(observed)break;await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.ok(observed,'expected an actual proposal response-storage wait');
    if(scenario==='proposal_before_revoke'){
     principal={organizationId:b,membershipId:actorB,userId:user};revokePending=post(`/partner-introductions/${fresh.introductionId}/revoke`,{revocationConfirmed:true},200,randomUUID());
     let serialized=false;
     for(let n=0;n<200;n++){
      for(const pid of apiPids)if((await observer.query('SELECT pg_blocking_pids($1) blockers',[pid])).rows[0].blockers.some(blocker=>apiPids.has(blocker))){serialized=true;break;}
      if(serialized)break;await new Promise(resolve=>setTimeout(resolve,20));
     }
     assert.ok(serialized,'revocation did not serialize behind the in-flight proposal');
    }else{
     let until=Date.parse(fresh.expiresAt);
     if(scenario==='authority_expiry'){
      await owner.query("SELECT set_config('app.organization_id',$1,true)",[a]);
      until=(await owner.query('SELECT extract(epoch FROM expires_at)*1000 deadline FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[a,actorA,bookRole])).rows[0].deadline;
     }
     await new Promise(resolve=>setTimeout(resolve,Math.max(0,Number(until)-Date.now())+80));
    }
    await owner.query('ROLLBACK');
   }
   const response=await pending;if(revokePending)await revokePending;
   principal={organizationId:a,membershipId:actorA,userId:user};
   if(scenario==='proposal_before_revoke'){
    const retained=(await post(proposalPath,body,201,commandKey)).json().data;assert.equal(retained.grantId,response.json().data.grantId);
    await post(previewPath,meaning,404);await post(proposalPath,body,404,randomUUID());
   }else assert.deepEqual(await snapshot(),beforeFailure,'failed proposal committed partial grant/provenance/audit/cache/source changes');
   if(scenario==='introduction_expiry'){
    principal={organizationId:b,membershipId:actorB,userId:user};await post(`/partner-introductions/${fresh.introductionId}/link`,{},409);
    principal={organizationId:a,membershipId:actorA,userId:user};await post(previewPath,meaning,404);
   }
   console.log('PASS actual private introduction transaction: '+scenario);
  }finally{
   await owner.query('ROLLBACK');if(pending)await pending;if(revokePending)await revokePending;await observer.end();
   await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.idempotency_records`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);
   if(scenario==='authority_expiry')await tx(a,actorA,()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[a,actorA,bookRole]));
   principal={organizationId:a,membershipId:actorA,userId:user};
  }
 }
 // Issuer authority is also rechecked after final receipt storage, before
 // any raw link can leave the transaction.
 const issuerSnapshot=()=>tx(b,actorB,async()=>{
  const result={};
  for(const [table,column] of [['collaboration_partner_introductions','issued_by_membership_id'],['audit_events','actor_membership_id'],['idempotency_records','principal_id']])
   result[table]=(await owner.query(`SELECT to_jsonb(r) data FROM eogp.${table} r WHERE organization_id=$1 AND ${column}=$2 ORDER BY to_jsonb(r)::text`,[b,actorB])).rows;
  result.lookup=(await owner.query('SELECT to_jsonb(r) data FROM eogp.collaboration_partner_introduction_lookup r WHERE organization_id=$1 ORDER BY introduction_id',[b])).rows;return result;
 });
 await tx(b,actorB,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '6 seconds' WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL",[b,actorB,roleB]));
 const issuerBefore=await issuerSnapshot(),issuerHook='ci_partner247_issuer_'+randomBytes(8).toString('hex'),issuerLock=Math.floor(Math.random()*2147483647);
 const issuerObserver=new pg.Client({connectionString:process.env.MIGRATOR_URL});await issuerObserver.connect();let issuerPending;
 try{
  await owner.query(`CREATE FUNCTION eogp.${issuerHook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $hook$ BEGIN PERFORM pg_advisory_xact_lock(24765,${issuerLock});RETURN NEW;END;$hook$`);
  await owner.query(`REVOKE ALL ON FUNCTION eogp.${issuerHook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
  await owner.query(`CREATE TRIGGER ${issuerHook} BEFORE UPDATE OF response_body ON eogp.idempotency_records FOR EACH ROW WHEN(NEW.operation_id='collaboration.partner_introduction.issue' AND NEW.principal_id='${actorB}'::uuid) EXECUTE FUNCTION eogp.${issuerHook}()`);
  await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(24765,$1)',[issuerLock]);
  principal={organizationId:b,membershipId:actorB,userId:user};issuerPending=post(issuePath,{expiresAt:new Date(Date.now()+3600000).toISOString(),identitySharingConfirmed:true},403,randomUUID());
  let observed=false;
  for(let n=0;n<200;n++){for(const pid of apiPids)if((await issuerObserver.query('SELECT pg_blocking_pids($1) blockers',[pid])).rows[0].blockers.includes(owner.processID)){observed=true;break;}if(observed)break;await new Promise(resolve=>setTimeout(resolve,20));}
  assert.ok(observed,'expected an actual issuer response-storage wait');
  await owner.query("SELECT set_config('app.organization_id',$1,true)",[b]);
  const until=(await owner.query('SELECT extract(epoch FROM expires_at)*1000 deadline FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[b,actorB,roleB])).rows[0].deadline;
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,Number(until)-Date.now())+80));await owner.query('ROLLBACK');
  const denied=await issuerPending;assert.equal(denied.json().data,undefined);assert.deepEqual(await issuerSnapshot(),issuerBefore,'expired issuer committed credential/index/audit/cache facts');
  console.log('PASS actual private introduction issuer authority expiry at final response storage');
 }finally{
  await owner.query('ROLLBACK');if(issuerPending)await issuerPending;await issuerObserver.end();
  await owner.query(`DROP TRIGGER IF EXISTS ${issuerHook} ON eogp.idempotency_records`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${issuerHook}()`);
  await tx(b,actorB,()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[b,actorB,roleB]));
  principal={organizationId:a,membershipId:actorA,userId:user};
 }
 // Expiration of the ordinary response cache must still recover one canonical
 // proposal using retained provenance, even after introduction revocation.
 await tx(a,actorA,()=>owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2 AND operation_id='booking.collaboration.introduced.propose'",[a,actorA]));
 const retainedAfterCache=(await post(proposalPath,payload,201,token)).json().data;
 assert.equal(retainedAfterCache.grantId,proposal.grantId);assert.equal(retainedAfterCache.status,'active');
 await tx(a,actorA,()=>owner.query("UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL",[a,actorA,bookRole]));
 await post(proposalPath,payload,403,token);
 await tx(a,actorA,async()=>{
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,'booking',$4,$2)",[a,actorA,bookRole,booking]);
  await owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='collaboration.manage'",[a,roleA]);
 });
 await post(proposalPath,payload,403,token);
 principal=null;await read(issuePath,401);
 console.log('PASS native runtime-role API: private issuer/recovery, exact link/notice proposals, independent acceptance/event link/public notice/event receipt, preserved source/receipts, raw-key privacy and revoked scope denial; synthetic principal adapter, browser session proof separate');
}finally{if(api)await api.close();if(rotated)await rotated.close();if(pool)await pool.end();await owner.end();}
