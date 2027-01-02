import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { emailStudioFixture, studioDocument, studioPrivateTables } from './email-studio-fixture.mjs';
import { renderSyntheticEmailDocument } from '../dist/src/email-document.js';

export async function verifyEmailStudioDomain(owner) {
  const f = await emailStudioFixture(owner), id = randomUUID(), source = studioDocument();
  assert.equal((await f.studioContext()).policy,null,'Migration activated a publication policy');
  const originalInput = { expectedVersion: 0, title: 'Synthetic reviewed email', source, reason: 'Synthetic manually saved declaration' }, commandId = randomUUID();
  const saved = await f.studioCommand(id,'save',originalInput,'preparer',commandId);
  assert.equal(saved.receipt.version,1); assert.equal(saved.receipt.stage,'draft'); assert.deepEqual((await f.studioRead(id)).source,source);
  let before = await f.studioEffects();
  await assert.rejects(f.studioAction(id,'publish'),{code:'P2871'}); assert.deepEqual(await f.studioEffects(),before);
  for (const mutation of [
    value => { value.schemaVersion='1'; }, value => { value.purpose='invitation'; }, value => { value.mode='raw_html'; },
    value => { value.catalogueVersion='undeclared'; }, value => { value.locale=null; }, value => { value.actualGuest={}; },
    value => { value.subject=[{type:'hardBreak'}]; }, value => { value.subject=[{type:'text',text:'Synthetic\r\nBcc: other@example.invalid',marks:[]}]; },
    value => { value.body=[{type:'image',id:randomUUID(),src:'https://example.invalid/never-fetch'}]; },
    value => { value.body[0].content[1].key='guest.private_notes'; }, value => { value.body[0].content[1].id=value.body[0].id; },
    value => { value.body[0].content[0].marks=[{type:'link',href:'javascript:unapproved'}]; },
    value => { value.body[0].content[0].marks=[{type:'link',href:'https://example.invalid/\\path'}]; },
    value => { value.body[0].content[0].marks=[{type:'link',href:'mailto:group:team@example.invalid'}]; },
    value => { value.body[0].content[0].marks=[{type:'link',href:'https://example.invalid/?token=unapproved'}]; },
    value => { value.body[0].content[0].marks=[{type:'bold'},{type:'bold'}]; },
    value => { value.body[0].content[0].text='S'.repeat(2001); },
    value => { value.plainText={mode:'authored',content:[{type:'text',text:'Synthetic',marks:[{type:'bold'}]}]}; },
  ]) {
    const invalid=structuredClone(source);mutation(invalid);before=await f.studioEffects();
    await assert.rejects(f.studioCommand(randomUUID(),'save',{...originalInput,source:invalid}),{code:'22023'});
    assert.deepEqual(await f.studioEffects(),before,'Invalid SQL source left partial effects');
  }
  for (const key of ['outsider','coordinator']) {
    await assert.rejects(f.studioRead(id,key),{code:'42501'});
    await assert.rejects(f.studioCommand(randomUUID(),'save',originalInput,key),{code:'42501'});
  }
  await assert.rejects(f.call('replacement','SELECT eogp.read_email_studio_context($1,$2,$3) result',f.studioArgs()),{code:'42501'});
  for(const href of ['HTTPS://EXAMPLE.invalid/info','MAILTO:team@example.invalid']){const linked=structuredClone(source);linked.body[0].content[0].marks=[{type:'link',href}];await f.studioCommand(randomUUID(),'save',{...originalInput,source:linked});}
  await f.studioConfigure('single_operator');
  const manifest=renderSyntheticEmailDocument(source), stale=await f.studioReview(id,1,manifest);
  await f.studioConfigure('independent_review');before=await f.studioEffects();
  await assert.rejects(f.studioCommand(id,'publish',{expectedVersion:1,reviewFingerprint:stale.reviewFingerprint,reviewed:true,reason:'Synthetic stale policy'},'preparer',randomUUID(),manifest),{code:'P2871'});
  assert.deepEqual(await f.studioEffects(),before);
  await f.studioAction(id,'submit');before=await f.studioEffects();
  await assert.rejects(f.studioAction(id,'approve'),{code:'42501'});assert.deepEqual(await f.studioEffects(),before);
  await f.studioAction(id,'approve','replacement');
  await f.studioAction(id,'publish');let current=await f.studioRead(id);
  assert.equal(current.stage,'published');assert.equal(current.headVersion,4);assert.equal(current.reviewerMembershipId,f.actors.replacement.member);
  await f.owner(async()=>{
    const row=(await owner.query('SELECT v.source_author_user_id,v.reviewer_user_id,s.user_id author_user,r.user_id reviewer_user FROM eogp.email_studio_versions v JOIN eogp.user_sessions s ON s.organization_id=v.organization_id AND s.membership_id=v.source_author_membership_id JOIN eogp.user_sessions r ON r.id=v.reviewer_staff_session_id WHERE v.organization_id=$1 AND v.template_id=$2 AND v.version=4',[f.org,id])).rows[0];
    assert.equal(row.source_author_user_id,row.author_user);assert.equal(row.reviewer_user_id,row.reviewer_user);assert.notEqual(row.author_user,row.reviewer_user);
  });
  await assert.rejects(f.call('preparer',"UPDATE eogp.notification_templates SET code='escaped-legacy' WHERE organization_id=$1 AND id=$2 RETURNING id result",[f.org,id]),{code:'42501'});
  await assert.rejects(f.call('preparer',"UPDATE eogp.notification_template_revisions SET body_template='escaped' WHERE organization_id=$1 AND template_id=$2 RETURNING id result",[f.org,id]),{code:'42501'});
  const legacy=randomUUID();await f.call('preparer',"INSERT INTO eogp.notification_templates(id,organization_id,code,purpose,status) VALUES($1,$2,$3,'booking_notice','active') RETURNING id result",[legacy,f.org,'studio_email_legacy-similar-prefix']);
  await f.call('preparer',"UPDATE eogp.notification_templates SET status='retired' WHERE organization_id=$1 AND id=$2 RETURNING id result",[f.org,legacy]);
  for(const table of studioPrivateTables)await assert.rejects(f.call('preparer','SELECT to_jsonb(t) result FROM eogp.'+table+' t'),{code:'42501'});
  await assert.rejects(f.call('preparer','SELECT eogp.email_studio_document($1::jsonb) result',[JSON.stringify(source)]),{code:'42501'});
  before=await f.studioEffects();await assert.rejects(f.studioCommand(id,'save',{...originalInput,expectedVersion:3}),{code:'P2871'});assert.deepEqual(await f.studioEffects(),before);
  assert.deepEqual(await f.studioCommand(id,'save',originalInput,'preparer',commandId),{createdNow:false,receipt:saved.receipt});
  await assert.rejects(f.studioCommand(id,'save',{...originalInput,title:'Changed original command'},'preparer',commandId),{code:'P2871'});
  // Current reviewer qualification is checked anew; the approval is historical,
  // not an indefinite authority grant. Returning and renewed review retain it.
  await f.studioCommand(id,'save',{...originalInput,expectedVersion:4});await f.studioAction(id,'submit');await f.studioAction(id,'approve','replacement');
  await f.owner(()=>owner.query('UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1',[f.actors.replacement.session]));
  before=await f.studioEffects();await assert.rejects(f.studioAction(id,'publish'),{code:'42501'});assert.deepEqual(await f.studioEffects(),before);
  // A separate fresh reviewer session must explicitly refresh its approval.
  const reviewerUser=await f.owner(async()=>(await owner.query('SELECT user_id FROM eogp.organization_memberships WHERE organization_id=$1 AND id=$2',[f.org,f.actors.replacement.member])).rows[0].user_id);
  f.actors.replacement.session=randomUUID();await f.owner(()=>owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour')",[f.actors.replacement.session,reviewerUser,f.org,f.actors.replacement.member,randomUUID().replaceAll('-','').repeat(2),randomUUID().replaceAll('-','').repeat(2)]));
  await f.studioAction(id,'approve','replacement');await f.studioAction(id,'publish');current=await f.studioRead(id);assert.equal(current.headVersion,9);
  await f.studioAction(id,'retire');current=await f.studioRead(id);assert.equal(current.retired,true);assert.equal(current.publication.version,9);assert.equal(current.historyTotal,10);
  assert.deepEqual(await f.studioCommand(id,'save',originalInput,'preparer',commandId),{createdNow:false,receipt:saved.receipt});
  await assert.rejects(f.studioTestReview(id,9),{code:'P2871'});
  console.log('PASS Studio SQL closed source, actual actor/scope, explicit policy, other-account/session snapshots and refreshed approval, immutable canonical lineage, legacy compatibility, original receipts, retirement and rollback');

  const paged=await emailStudioFixture(owner,{delivery:false}),pagedId=randomUUID();
  for(let version=0;version<54;version++)await paged.studioCommand(pagedId,'save',{expectedVersion:version,title:'Synthetic paged history',source:studioDocument(),reason:'Synthetic independently saved version '+version});
  assert.equal((await paged.studioRead(pagedId)).history.length,50);assert.equal((await paged.studioRead(pagedId,'preparer',50)).history.length,4);
  assert.equal((await paged.studioRead(pagedId,'preparer',0,1)).version,1);
  for(let number=0;number<53;number++)await paged.studioCommand(randomUUID(),'save',{expectedVersion:0,title:'Synthetic library '+number,source:studioDocument(),reason:'Synthetic explicit independent draft'});
  assert.equal((await paged.studioList()).items.length,50);assert.equal((await paged.studioList('preparer',50)).items.length,4);assert.equal((await paged.studioList()).total,54);
  await assert.rejects(paged.studioList('preparer',100001),{code:'22023'});
  console.log('PASS actual54-version source history and54-template canonical library pagination; no source or historical record silently dropped');
}
