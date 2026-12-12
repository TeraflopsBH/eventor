import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_COLLABORATION_BROWSER_BASE_URL??'http://localhost:4173',a='10000000-0000-0000-0000-00000000000a',b='10000000-0000-0000-0000-00000000000b';
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const session=async email=>{const context=await browser.newContext();const response=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email,password:'CI-only-password-2026'}});assert.equal(response.status(),200,await response.text());const csrf=(await response.json()).data.csrfToken;
   const write=async(path,data,method='post')=>{const result=await context.request[method](base+'/api'+path,{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data});assert.ok(result.ok(),`${path}: ${result.status()} ${await result.text()}`);return(await result.json()).data;};
   const get=async path=>{const result=await context.request.get(base+'/api'+path);assert.equal(result.status(),200,await result.text());return(await result.json()).data;};
   await write('/me/preferences',{locale:'en'},'patch');return{context,write,get};};
  const recipient=await session('ci-collaboration-b@example.invalid');assert.equal((await recipient.get('/me/workspaces')).capabilities.manageCollaboration,true);
  const purpose=`CI partner access ${engine.name()}`,unacceptedPurpose=`CI unaccepted partner ${engine.name()}`;
  const grants=(await recipient.get(`/organizations/${b}/collaboration-grants`)).grants;const target=grants.find(grant=>grant.purpose===purpose && grant.status==='proposed'),unaccepted=grants.find(grant=>grant.purpose===unacceptedPurpose && grant.status==='proposed');assert.ok(target&&unaccepted,'synthetic proposed partner grants missing');assert.equal(target.grantorDisplayName,'CI Tenant A');
  const page=await recipient.context.newPage();page.setDefaultTimeout(12000);await page.goto(base);await page.getByRole('button',{name:'Partner access',exact:true}).click();const panel=page.locator('.collaboration-grants');await panel.locator('.booking-proposal').getByRole('button',{name:'Prepare booking-link proposal',exact:true}).click();await panel.getByText('No bookings you can manage match this search. Incoming partner access can still be reviewed here.',{exact:true}).waitFor();assert.equal(await panel.getByRole('alert').count(),0);await panel.locator('.booking-proposal').getByRole('button',{name:'Cancel',exact:true}).click();await panel.locator(`[data-grant-id="${target.grantId}"]`).getByRole('button').click();const review=panel.locator('.grant-review');await review.getByRole('heading',{name:`Grant review: ${purpose}`,exact:true}).waitFor();assert.equal(await review.locator('h4').evaluate(element=>element===document.activeElement),true);assert.equal(await review.locator('pre b').count(),0);assert.ok((await review.locator('pre').textContent()).includes('<b>Synthetic shared scope</b>'));
  page.once('dialog',dialog=>dialog.dismiss());await review.getByRole('button',{name:'Accept grant',exact:true}).click();assert.equal((await recipient.get(`/collaboration-grants/${target.grantId}`)).status,'proposed');
  await page.route(`**/api/collaboration-grants/${target.grantId}/accept`,route=>route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({code:'CONFLICT',message:'Synthetic changed review'})}),{times:1});page.once('dialog',dialog=>dialog.accept());await review.getByRole('button',{name:'Accept grant',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(await panel.locator('.grant-review').count(),0);
  await panel.locator(`[data-grant-id="${target.grantId}"]`).getByRole('button').click();await review.getByRole('button',{name:'Accept grant',exact:true}).waitFor();const detailed=await recipient.get(`/collaboration-grants/${target.grantId}`);const accepting=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/accept'));page.once('dialog',dialog=>dialog.accept());await review.getByRole('button',{name:'Accept grant',exact:true}).click();const accepted=await accepting;assert.equal(accepted.status(),200);assert.equal(accepted.request().postDataJSON().expectedReviewFingerprint,detailed.reviewFingerprint);await review.getByRole('definition').filter({hasText:/^Active$/}).waitFor();assert.equal(await review.getByRole('button',{name:'Accept grant',exact:true}).count(),0);
  const active=await recipient.get(`/collaboration-grants/${target.grantId}`);assert.equal(active.granteeDisplayName,'CI Tenant B');assert.equal((await recipient.context.request.get(base+`/api/organizations/${a}/collaboration-grants`)).status(),403);assert.equal((await recipient.context.request.get(base+'/api/bookings/f0000000-0000-0000-0000-00000000000a/disruption-notices')).status(),403);
  const sender=await session('ci-collaboration-a@example.invalid');const senderPage=await sender.context.newPage();senderPage.setDefaultTimeout(12000);await senderPage.goto(base);await senderPage.getByRole('button',{name:'Settings',exact:true}).click();await senderPage.getByRole('button',{name:'Partner access',exact:true}).click();const senderPanel=senderPage.locator('.collaboration-grants'),senderReview=senderPanel.locator('.grant-review');
  assert.equal(await senderPanel.getByLabel('Your organization’s partner reference',{exact:true}).count(),0);
  // The recipient deliberately shares a private introduction through the real staff UI.
  const introductions=panel.locator('.partner-introductions');
  await introductions.getByLabel('Introduction expires (UTC)',{exact:true}).fill(new Date(Date.now()+86400000).toISOString().slice(0,16));
  await introductions.getByLabel('I confirm sharing this organization’s name with the partner who receives this private link.',{exact:true}).check();
  const issueRequests=[];
  await page.route(`**/api/organizations/${b}/partner-introductions`,async route=>{
   if(route.request().method()!=='POST'){await route.continue();return;}
   issueRequests.push({key:route.request().headers()['idempotency-key'],body:route.request().postDataJSON()});
   if(issueRequests.length===1){const response=await route.fetch();assert.equal(response.status(),201);await route.abort('failed');}else await route.continue();
  });
  await introductions.getByRole('button',{name:'Create private introduction',exact:true}).click();await introductions.getByRole('alert').waitFor();
  await introductions.getByRole('button',{name:'Retry the same introduction',exact:true}).click();
  const privateInput=introductions.getByRole('textbox',{name:'Private introduction link',exact:true});await privateInput.waitFor();
  const partnerLink=await privateInput.inputValue(),partnerToken=new URLSearchParams(new URL(partnerLink).hash.slice(1)).get('partner');
  assert.match(partnerToken,/^evpi1_[A-Za-z0-9_-]{43}$/);assert.deepEqual(issueRequests[0],issueRequests[1]);assert.equal(issueRequests.length,2);
  const introRows=(await recipient.get(`/organizations/${b}/partner-introductions`)).introductions;
  const issued=introRows.find(item=>item.canRecover);assert.ok(issued);
  await introductions.locator(`[data-introduction-id="${issued.introductionId}"]`).getByRole('button',{name:'Recover my private link',exact:true}).click();
  await introductions.getByText('Your original private link has been recovered.',{exact:true}).waitFor();assert.equal(await privateInput.inputValue(),partnerLink);
  // Opening a fragment link uses the normal staff login and clears the URL
  // before any session restoration. No anonymous introduction resolver exists.
  const privateContext=await browser.newContext(),privatePage=await privateContext.newPage();privatePage.setDefaultTimeout(12000);
  const privateRequests=[];privatePage.on('request',request=>privateRequests.push({url:request.url(),referer:request.headers().referer??''}));
  await privatePage.goto(partnerLink);await privatePage.getByLabel('Email address',{exact:true}).waitFor();
  assert.equal(new URL(privatePage.url()).hash,'');
  await privatePage.getByLabel('Email address',{exact:true}).fill('ci-introduction-provider@example.invalid');
  await privatePage.getByLabel('Password',{exact:true}).fill('CI-only-password-2026');
  await privatePage.getByRole('button',{name:'Sign in securely',exact:true}).click();
  await privatePage.getByLabel('Choose your workspace',{exact:true}).selectOption(b);
  await privatePage.getByRole('button',{name:'Sign in securely',exact:true}).click();
  await privatePage.getByRole('combobox',{name:'Workspace',exact:true}).waitFor();
  const switched=privatePage.waitForEvent('domcontentloaded'),switchResponse=privatePage.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/auth/session/organization'));
  await privatePage.getByRole('combobox',{name:'Workspace',exact:true}).selectOption(a);assert.equal((await switchResponse).status(),200);await switched;
  const privateProposal=privatePage.locator('.introduction-page .booking-proposal');
  await privatePage.getByRole('combobox',{name:'Workspace',exact:true}).waitFor();assert.equal(await privatePage.getByRole('combobox',{name:'Workspace',exact:true}).inputValue(),a);
  await privateProposal.getByRole('button',{name:'Prepare booking-link proposal',exact:true}).click();
  await privateProposal.getByLabel('Booking',{exact:true}).selectOption('f0000000-0000-0000-0000-00000000000a');
  assert.equal(await privateProposal.locator('input[type="url"]').count(),0,'opened private link requested manual identity entry');
  const focusedPurpose='CI opened private introduction '+randomUUID();
  await privateProposal.getByLabel('Purpose of collaboration',{exact:true}).fill(focusedPurpose);
  await privateProposal.getByLabel('Valid from (UTC)',{exact:true}).fill(new Date(Date.now()-3600000).toISOString().slice(0,16));
  await privateProposal.getByLabel('Explicitly allow no expiry',{exact:true}).check();
  await privateProposal.getByRole('button',{name:'Review booking-link proposal',exact:true}).click();
  await privateProposal.locator('.proposal-review').waitFor();await privateProposal.getByText('CI Tenant B',{exact:true}).waitFor();
  assert.equal((await sender.get(`/organizations/${a}/collaboration-grants`)).grants.filter(g=>g.purpose===focusedPurpose).length,0);
  const privateSaving=privatePage.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/introduced-collaboration-grants'));
  await privateProposal.getByRole('button',{name:'Record proposal for partner review',exact:true}).click();
  const privateSaved=await privateSaving;assert.equal(privateSaved.status(),201);assert.ok(privateSaved.request().headers()['x-csrf-token']);
  const privateGrant=(await privateSaved.json()).data;
  assert.equal(privateGrant.status,'proposed');assert.equal(privateGrant.granteeDisplayName,null);
  const exactPrivateReview=await recipient.get(`/collaboration-grants/${privateGrant.grantId}`);
  await recipient.write(`/collaboration-grants/${privateGrant.grantId}/accept`,{expectedReviewFingerprint:exactPrivateReview.reviewFingerprint});
  assert.equal((await recipient.get(`/collaboration-grants/${privateGrant.grantId}`)).status,'active');
  assert.equal((await privateContext.request.post(base+'/api/bookings/f0000000-0000-0000-0000-00000000000a/partner-introduction-review',{headers:{origin:base},data:{introductionToken:partnerToken,proposalKind:'booking_link',purpose:'Synthetic missing CSRF',validFrom:new Date(Date.now()-3600000).toISOString(),validUntil:null}})).status(),403,'private introduction bypassed normal staff CSRF');
  assert.ok(privateRequests.every(request=>!request.url.includes(partnerToken)&&!request.referer.includes(partnerToken)),'private credential escaped a request URL/referrer');
  assert.equal(await privatePage.evaluate(token=>[localStorage,sessionStorage].some(storage=>Object.values(storage).some(value=>value.includes(token))),partnerToken),false);
  // A real completed preview held across navigation cannot restore the old
  // partner review or launch a proposal in the destination workspace.
  await privatePage.goto(partnerLink);
  await privateProposal.getByRole('button',{name:'Prepare booking-link proposal',exact:true}).click();
  await privateProposal.getByLabel('Booking',{exact:true}).selectOption('f0000000-0000-0000-0000-00000000000a');
  await privateProposal.getByLabel('Purpose of collaboration',{exact:true}).fill('Synthetic held private preview');
  await privateProposal.getByLabel('Valid from (UTC)',{exact:true}).fill(new Date(Date.now()-3600000).toISOString().slice(0,16));
  await privateProposal.getByLabel('Explicitly allow no expiry',{exact:true}).check();
  let releasePreview,previewEntered,previewFinished;
  const previewGate=new Promise(resolve=>{releasePreview=resolve;}),enteredPreview=new Promise(resolve=>{previewEntered=resolve;}),finishedPreview=new Promise(resolve=>{previewFinished=resolve;});
  await privatePage.route('**/api/bookings/*/partner-introduction-review',async route=>{const response=await route.fetch();assert.equal(response.status(),200);previewEntered();await previewGate;try{await route.fulfill({response});}catch{}finally{previewFinished();}},{times:1});
  const proposalsBeforeLeave=privateRequests.filter(request=>request.url.endsWith('/introduced-collaboration-grants')).length;
  await privateProposal.getByRole('button',{name:'Review booking-link proposal',exact:true}).click();await enteredPreview;
  await privatePage.goto(base);releasePreview();await finishedPreview;
  assert.equal(await privatePage.locator('.introduction-page').count(),0);
  assert.equal(privateRequests.filter(request=>request.url.endsWith('/introduced-collaboration-grants')).length,proposalsBeforeLeave);
  await privatePage.goto(partnerLink);
  // Hold a genuinely completed logout response. Cleared private state may show
  // the login form immediately, but credentials must remain locked until the
  // original operation finishes its login-selection cleanup.
  let logoutEntered,releaseLogout,logoutFinished;
  const enteredLogout=new Promise(resolve=>{logoutEntered=resolve;}),logoutGate=new Promise(resolve=>{releaseLogout=resolve;}),finishedLogout=new Promise(resolve=>{logoutFinished=resolve;});
  await privatePage.route('**/api/auth/session',async route=>{assert.equal(route.request().method(),'DELETE');const response=await route.fetch();assert.equal(response.status(),204);logoutEntered();await logoutGate;try{await route.fulfill({response});}finally{logoutFinished();}},{times:1});
  try{
   await privatePage.getByRole('button',{name:'Sign out',exact:true}).click();await enteredLogout;
   await privatePage.getByLabel('Email address',{exact:true}).waitFor();
   assert.equal(await privatePage.getByLabel('Email address',{exact:true}).isDisabled(),true,'email became editable before logout cleanup finished');
   assert.equal(await privatePage.getByLabel('Password',{exact:true}).isDisabled(),true,'password became editable before logout cleanup finished');
   assert.equal(await privatePage.locator('form.login-panel').getByRole('button').isDisabled(),true);
  }finally{releaseLogout();}
  await finishedLogout;
  await privatePage.getByLabel('Email address',{exact:true}).fill('ci-introduction-provider@example.invalid');await privatePage.getByLabel('Password',{exact:true}).fill('CI-only-password-2026');await privatePage.getByRole('button',{name:'Sign in securely',exact:true}).click();
  await privatePage.getByLabel('Choose your workspace',{exact:true}).selectOption(a);await privatePage.getByRole('button',{name:'Sign in securely',exact:true}).click();
  await privatePage.getByText('No private introduction is available in this page. Reopen the link shared by your partner.',{exact:true}).waitFor();
  assert.equal(await privatePage.locator('.booking-proposal').count(),0,'logout retained private continuation');
  await privateContext.close();
  const ownIntro=await sender.write(`/organizations/${a}/partner-introductions`,{expiresAt:new Date(Date.now()+86400000).toISOString(),identitySharingConfirmed:true});
  const ownLink=base+'/staff/partner-introduction#partner='+ownIntro.introductionToken;
  const proposal=senderPanel.locator('.booking-proposal');
  const noticeProposal=engine===firefox,proposalPath='introduced-collaboration-grants';
  if(noticeProposal)await proposal.getByLabel('Permission to offer',{exact:true}).selectOption('notice');
  const prepareLabel=noticeProposal?'Prepare public-notice sharing proposal':'Prepare booking-link proposal',reviewLabel=noticeProposal?'Review public-notice sharing proposal':'Review booking-link proposal';
  await proposal.getByRole('button',{name:prepareLabel,exact:true}).click();
  await proposal.getByLabel('Booking',{exact:true}).selectOption('f0000000-0000-0000-0000-00000000000a');
  await proposal.getByLabel('Partner’s private introduction link',{exact:true}).fill(ownLink);
  const newPurpose=`CI booking proposal UI ${engine.name()} ${randomUUID()} <b>literal</b>`;
  await proposal.getByLabel('Purpose of collaboration',{exact:true}).fill(newPurpose);
  await proposal.getByLabel('Valid from (UTC)',{exact:true}).fill(new Date(Date.now()-3600000).toISOString().slice(0,16));
  if(engine===chromium)await proposal.getByLabel('Explicitly allow no expiry',{exact:true}).check();
  else await proposal.getByLabel('Valid until (UTC)',{exact:true}).fill(new Date(Date.now()+86400000).toISOString().slice(0,16));
  await proposal.getByRole('button',{name:reviewLabel,exact:true}).click();
  await proposal.getByRole('alert').waitFor();assert.equal(await proposal.locator('.proposal-review').count(),0,'self-recipient accepted');
  await proposal.getByLabel('Partner’s private introduction link',{exact:true}).fill(partnerLink);
  await proposal.getByRole('button',{name:reviewLabel,exact:true}).click();
  await proposal.locator('.proposal-review').waitFor();assert.equal(await proposal.locator('.proposal-review h5').evaluate(e=>e===document.activeElement),true);
  assert.equal(await proposal.locator('b').count(),0,'purpose was interpreted as HTML');
  assert.equal((await sender.get(`/organizations/${a}/collaboration-grants`)).grants.filter(g=>g.purpose===newPurpose).length,0,'review created a grant');
  const requests=[];let committed;
  await senderPage.route(`**/api/bookings/f0000000-0000-0000-0000-00000000000a/${proposalPath}`,async route=>{
   requests.push({key:route.request().headers()['idempotency-key'],body:route.request().postDataJSON()});
   if(requests.length===1){const response=await route.fetch();assert.equal(response.status(),201,await response.text());committed=(await response.json()).data;await route.abort('failed');}
   else await route.continue();
  });
  await proposal.getByRole('button',{name:'Record proposal for partner review',exact:true}).click();await proposal.getByRole('alert').waitFor();
  assert.equal(await proposal.getByRole('button',{name:'Edit',exact:true}).count(),0,'uncertain request allowed changed retry');
  const retrying=senderPage.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/'+proposalPath));
  await proposal.getByRole('button',{name:'Retry the same proposal',exact:true}).click();const retried=await retrying;assert.equal(retried.status(),201);assert.equal((await retried.json()).data.grantId,committed.grantId);
  assert.deepEqual(committed.allowedActions,[noticeProposal?'booking.disruption.read':'booking.event.link']);
  assert.equal(requests.length,2);assert.ok(requests[0].key);assert.deepEqual(requests[0],requests[1]);assert.equal(requests[0].body.introductionToken,partnerToken);assert.equal(requests[0].body.validUntil===null,engine===chromium);
  assert.equal((await sender.get(`/organizations/${a}/collaboration-grants`)).grants.filter(g=>g.purpose===newPurpose).length,1,'lost response duplicated proposal');
  await proposal.getByRole('status').waitFor();await senderReview.getByRole('heading',{name:`Grant review: ${newPurpose}`,exact:true}).waitFor();
  assert.equal((await recipient.get(`/collaboration-grants/${committed.grantId}`)).status,'proposed');
  await page.reload();await page.getByRole('button',{name:'Partner access',exact:true}).click();
  await panel.locator(`[data-grant-id="${committed.grantId}"]`).getByRole('button').click();
  page.once('dialog',dialog=>dialog.accept());await review.getByRole('button',{name:'Accept grant',exact:true}).click();await review.getByRole('definition').filter({hasText:/^Active$/}).waitFor();
  await proposal.getByRole('button',{name:'Prepare booking-link proposal',exact:true}).waitFor();
  await senderPanel.locator(`[data-grant-id="${target.grantId}"]`).getByRole('button').click();await senderReview.getByText('CI Tenant B',{exact:true}).first().waitFor();await senderReview.getByLabel('Reason for revocation',{exact:true}).fill('Synthetic partner access no longer needed');senderPage.once('dialog',dialog=>dialog.dismiss());await senderReview.getByRole('button',{name:'Revoke grant',exact:true}).click();assert.equal((await sender.get(`/collaboration-grants/${target.grantId}`)).status,'active');
  const revoking=senderPage.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/revoke'));senderPage.once('dialog',dialog=>dialog.accept());await senderReview.getByRole('button',{name:'Revoke grant',exact:true}).click();assert.equal((await revoking).status(),200);await senderReview.getByRole('definition').filter({hasText:/^Revoked$/}).waitFor();assert.equal((await sender.get(`/collaboration-grants/${target.grantId}`)).acceptedAt,active.acceptedAt);
  await senderPanel.locator(`[data-grant-id="${unaccepted.grantId}"]`).getByRole('button').click();await senderReview.getByLabel('Reason for revocation',{exact:true}).fill('Synthetic proposal withdrawn before acceptance');const withdrawing=senderPage.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/revoke'));senderPage.once('dialog',dialog=>dialog.accept());await senderReview.getByRole('button',{name:'Revoke grant',exact:true}).click();assert.equal((await withdrawing).status(),200);const withdrawn=await sender.get(`/collaboration-grants/${unaccepted.grantId}`);assert.equal(withdrawn.status,'revoked');assert.equal(withdrawn.acceptedAt,null);assert.equal(withdrawn.granteeDisplayName,null);
  await proposal.getByRole('button',{name:'Prepare booking-link proposal',exact:true}).click();
  await proposal.getByLabel('Booking',{exact:true}).selectOption('f0000000-0000-0000-0000-00000000000a');
  await proposal.getByLabel('Partner’s private introduction link',{exact:true}).fill(partnerLink);
  await proposal.getByLabel('Purpose of collaboration',{exact:true}).fill('Synthetic denied proposal');
  await proposal.getByLabel('Valid from (UTC)',{exact:true}).fill(new Date(Date.now()-3600000).toISOString().slice(0,16));
  await proposal.getByLabel('Explicitly allow no expiry',{exact:true}).check();
  await proposal.getByRole('button',{name:'Review booking-link proposal',exact:true}).click();
  await senderPage.route('**/api/bookings/f0000000-0000-0000-0000-00000000000a/introduced-collaboration-grants',route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'FORBIDDEN',title:'Synthetic source authority revoked'})}),{times:1});
  await proposal.getByRole('button',{name:'Record proposal for partner review',exact:true}).click();await senderPanel.getByRole('alert').waitFor();
  assert.equal(await senderPanel.locator('.grant-card,.grant-review,.booking-proposal').count(),0,'proposal denial retained private review');
  await recipient.write('/me/preferences',{locale:'bs-BA'},'patch');await page.reload();await page.getByRole('button',{name:'Pristup partnera',exact:true}).click();await panel.locator(`[data-grant-id="${target.grantId}"]`).getByRole('button').click();await review.getByRole('definition').filter({hasText:/^Opozvano$/}).waitFor();assert.ok(await review.locator('dd').filter({hasText:/^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/}).count()>0);
  await page.setViewportSize({width:375,height:812});const box=await panel.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=375);assert.equal(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth),true,'partner grant panel overflowed mobile width');
  const introductionHistory=panel.locator('.partner-introductions'),introductionRow=introductionHistory.locator(`[data-introduction-id="${issued.introductionId}"]`);
  page.once('dialog',dialog=>dialog.dismiss());await introductionRow.getByRole('button',{name:'Opozovi predstavljanje',exact:true}).click();
  assert.equal((await recipient.get(`/organizations/${b}/partner-introductions`)).introductions.find(item=>item.introductionId===issued.introductionId).revokedAt,null);
  const revokingIntroduction=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(`/partner-introductions/${issued.introductionId}/revoke`));
  page.once('dialog',dialog=>dialog.accept());await introductionRow.getByRole('button',{name:'Opozovi predstavljanje',exact:true}).click();assert.equal((await revokingIntroduction).status(),200);
  await introductionHistory.getByText('Predstavljanje je opozvano. Postojeći prijedlozi i dodjele pristupa zadržavaju vlastiti tok.',{exact:true}).waitFor();
  await introductionRow.getByRole('button',{name:'Opozovi predstavljanje',exact:true}).waitFor({state:'hidden'});
  assert.equal(await introductionRow.getByRole('button').count(),0);assert.equal((await recipient.get(`/collaboration-grants/${committed.grantId}`)).status,'active','introduction revocation changed accepted grant');
  const unprivileged=await session('ci-event-inbox@example.invalid');assert.equal((await unprivileged.get('/me/workspaces')).capabilities.manageCollaboration,false);const restrictedPage=await unprivileged.context.newPage();restrictedPage.setDefaultTimeout(12000);await restrictedPage.goto(base);await restrictedPage.getByRole('button',{name:'Settings',exact:true}).click();assert.equal(await restrictedPage.getByRole('button',{name:'Partner access',exact:true}).count(),0);assert.equal((await unprivileged.context.request.get(base+`/api/organizations/${a}/collaboration-grants`)).status(),403);assert.equal(await restrictedPage.getByRole('alert').count(),0);
  await page.route(`**/api/organizations/${b}/collaboration-grants*`,route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'FORBIDDEN',message:'Synthetic revoked collaboration scope'})}));await panel.getByRole('button',{name:'Ponovo učitaj pristup partnera',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(await panel.locator('.grant-card,.grant-review').count(),0);
  // The issuer's genuine recovery response may contain a credential. Holding
  // it across logout must never repopulate the old UI or start follow-up reads.
  const lateIntroduction=await recipient.write(`/organizations/${b}/partner-introductions`,{expiresAt:new Date(Date.now()+3600000).toISOString(),identitySharingConfirmed:true});
  await page.unroute(`**/api/organizations/${b}/collaboration-grants*`);
  await panel.getByRole('button',{name:'Ponovo učitaj pristup partnera',exact:true}).click();
  const lateRow=panel.locator(`[data-introduction-id="${lateIntroduction.introductionId}"]`);await lateRow.waitFor();
  let recoverEntered,releaseRecovery,recoveryFinished;
  const enteredRecovery=new Promise(resolve=>{recoverEntered=resolve;}),recoveryGate=new Promise(resolve=>{releaseRecovery=resolve;}),finishedRecovery=new Promise(resolve=>{recoveryFinished=resolve;});
  await page.route(`**/api/partner-introductions/${lateIntroduction.introductionId}/link`,async route=>{const response=await route.fetch();assert.equal(response.status(),200);recoverEntered();await recoveryGate;try{await route.fulfill({response});}catch{}finally{recoveryFinished();}},{times:1});
  await lateRow.getByRole('button',{name:'Prikaži moj privatni link',exact:true}).click();await enteredRecovery;
  await page.getByRole('button',{name:'Odjava',exact:true}).click();await page.locator('.login-panel').waitFor();releaseRecovery();await finishedRecovery;
  assert.equal(await page.locator('.partner-introductions,.shared-link,.collaboration-grants').count(),0,'late private recovery restored signed-out UI');
  await recipient.context.close();await sender.context.close();await unprivileged.context.close();console.log(`PASS ${engine.name()} private introduction issuance/recovery, cookie login, workspace continuation, fragment/logout/late cleanup, reviewed link/public-notice proposal, explicit expiry, committed lost-response retry, recipient acceptance, named partner review, escaped configuration, cancelled/stale/refreshed acceptance, grantor revocation, never-accepted revocation, no source access, Bosnian dates, mobile and permission cleanup`);
 }finally{await browser.close();}
}
