import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_MATCHING_CONTACT_BROWSER_BASE_URL??'http://localhost:4173';
const org='10000000-0000-0000-0000-00000000000a';
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();
 const contactNetwork=[];
 try{
  const context=await browser.newContext({locale:'en',timezoneId:'Europe/Sarajevo'});
  const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:'ci-extended-a@example.invalid',organizationId:org,password:'CI-only-password-2026'}});assert.equal(login.status(),200);
  const csrf=(await login.json()).data.csrfToken;
  async function request(path,data,method='post',key=randomUUID()){
   return context.request[method](base+'/api'+path,{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':key},data});
  }
  async function write(path,data,method='post'){const r=await request(path,data,method);assert.ok(r.ok(),`Synthetic command ${path}: ${r.status()}`);return (await r.json()).data;}
  async function get(path){const r=await context.request.get(base+'/api'+path);assert.equal(r.status(),200);return (await r.json()).data;}
  const tag='Matching'+randomUUID().slice(0,8),value='matching-'+randomUUID()+'@example.invalid';
  const profiles=[];for(const side of ['Source','Destination','Independent'])profiles.push(await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:tag,displayName:side+' '+tag,preferredName:null}));
  const [source,destination,independent]=profiles,contacts=[];
  for(let i=0;i<3;i++)contacts.push(await write(`/persons/${profiles[i].personId}/contacts`,{kind:'email',value,consent:'permitted',primary:i!==0}));
  for(let i=0;i<2;i++)await write(`/persons/${profiles[i].personId}/contacts/${contacts[i].contactId}/verification`,{expectedRevision:contacts[i].revision,method:'in_person'},'patch');
  const original=(await get(`/persons/${source.personId}/contacts`)).contacts[0];
  const initialReview=await write(`/persons/${source.personId}/merge-preview`,{destinationPersonId:destination.personId});
  const ordinary=await request(`/persons/${source.personId}/merge`,{reviewId:initialReview.reviewId,destinationPersonId:destination.personId,sourceRevision:initialReview.source.revision,destinationRevision:initialReview.destination.revision,reason:'duplicate_profile',contactResolution:'move_to_destination'});
  assert.equal(ordinary.status(),409);assert.equal((await ordinary.json()).code,'MATCHING_CONTACT_RETENTION_REQUIRED');
  assert.equal((await get(`/persons/${source.personId}`)).status,'active');
  const page=await context.newPage();page.setDefaultTimeout(10000);
  page.on('response',response=>{
   const r=response.request(),path=new URL(r.url()).pathname;
   if(!path.startsWith(`/api/persons/${destination.personId}/contacts`))return;
   void response.json().then(body=>contactNetwork.push({method:r.method(),status:response.status(),time:Date.now(),consent:r.method()==='PATCH'?r.postDataJSON()?.consent:undefined,contacts:body.data?.contacts?.map(c=>({id:c.contactId,consent:c.consent,primary:c.primary,revision:c.revision})),revision:body.data?.revision})).catch(()=>{});
  });
  async function openProfile(label){
   await page.goto(base);await page.getByRole('button',{name:'Guest Registry',exact:true}).click();
   await page.getByLabel('Search by name',{exact:true}).fill(tag);await page.locator('form.registry-toolbar').getByRole('button',{name:'Search',exact:true}).click();
   await page.getByRole('row').filter({has:page.getByRole('cell',{name:label+' '+tag,exact:true})}).getByRole('button',{name:'View profile',exact:true}).click();
  }
  async function compare(){await openProfile('Source');await page.getByRole('button',{name:'Review duplicate profile',exact:true}).click();await page.getByRole('button',{name:'Compare with Destination '+tag,exact:true}).click();await page.getByText('These matching contact values will remain as separate original records. Consent and verification are preserved for each record. Withdrawal applies to the matching route on the merged profile.',{exact:true}).waitFor();}
  const transfer='Move every source contact to the profile kept, preserving consent, primary status and verification.';
  const retain='I reviewed the matching contacts and explicitly retain both original records without combining consent or verification.';
  async function commit(loseReply=false){
   const button=page.getByRole('button',{name:'Merge as duplicate',exact:true});assert.equal(await button.isDisabled(),true);
   await page.getByRole('checkbox',{name:transfer,exact:true}).check();assert.equal(await button.isDisabled(),true);
   await page.getByRole('checkbox',{name:retain,exact:true}).check();
   let firstKey,dropped=false;const routePath=`**/api/persons/${source.personId}/merge`;
   if(loseReply){await page.route(routePath,async route=>{if(!dropped){dropped=true;firstKey=route.request().headers()['idempotency-key'];await route.fetch();await route.abort('failed');}else await route.continue();});
    page.once('dialog',d=>d.accept());await button.click();await page.locator('.registry-merge [role="alert"]').waitFor();}
   const saved=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/persons/${source.personId}/merge`));page.once('dialog',d=>d.accept());await button.click();const response=await saved;assert.equal(response.status(),201);assert.equal(response.request().postDataJSON().contactResolution,'retain_matching_contacts');
   if(loseReply){assert.equal((await response.request().allHeaders())['idempotency-key'],firstKey);await page.unroute(routePath);}return (await response.json()).data;
  }
  await compare();const first=await commit(true);
  let current=(await get(`/persons/${destination.personId}/contacts`)).contacts;assert.equal(current.length,2);assert.ok(current.every(c=>c.matchingCount===2&&c.consent==='permitted'));
  const moved=current.find(c=>c.contactId===contacts[0].contactId);assert.equal(moved.value,original.value);assert.deepEqual(moved.verification,original.verification);
  const historyRow=page.getByRole('row').filter({hasText:tag}).filter({has:page.getByRole('button',{name:'Restore source profile',exact:true})});
  // The merge receipt precedes the parent's asynchronous history load. Start
  // the restore-response deadline only once its actual button is actionable.
  // Attach both rejection handlers immediately so action failures reach diagnostics.
  const restoreButton=historyRow.getByRole('button',{name:'Restore source profile',exact:true});
  await restoreButton.click({trial:true});
  page.once('dialog',d=>d.accept());
  const [restored]=await Promise.all([
   page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/merges/${first.mergeId}/restore`)),
   restoreButton.click(),
  ]);
  assert.equal(restored.status(),200);
  assert.equal((await get(`/persons/${source.personId}/contacts`)).contacts[0].matchingCount,1);
  await compare();const second=await commit();
  const originalDetail=await get(`/persons/${destination.personId}`);
  await write(`/persons/${destination.personId}`,{expectedRevision:originalDetail.revision,firstName:'Synthetic'+ 'W'.repeat(120),lastName:originalDetail.lastName,displayName:originalDetail.displayName,preferredName:'Synthetic'+ 'W'.repeat(120)},'patch');
  await openProfile('Destination');await page.getByRole('button',{name:'Contacts',exact:true}).click();
  const panel=page.getByRole('region',{name:'Contacts',exact:true});
  const firstRow=panel.getByRole('row').filter({hasText:value}).first();await firstRow.getByRole('button',{name:'Edit',exact:true}).click();
  await panel.getByText('This route has 2 retained records. You may change primary status or withdraw the whole route. Other consent changes require a separate group review.',{exact:true}).waitFor();
  assert.equal(await panel.getByRole('option',{name:'Restricted',exact:true}).isDisabled(),true);
  await panel.getByLabel('Contact permission',{exact:true}).selectOption('withdrawn');
  // Cancellation is read-only even though the form already shows the proposed preference.
  page.once('dialog',d=>d.dismiss());await panel.getByRole('button',{name:'Save',exact:true}).click();
  assert.ok((await get(`/persons/${destination.personId}/contacts`)).contacts.every(c=>c.consent==='permitted'));
  const beforeWithdrawal=(await get(`/persons/${destination.personId}/contacts`)).contacts;
  let droppedWithdrawal=false,withdrawalKey,firstWithdrawalReceipt;const withdrawalRoute=`**/api/persons/${destination.personId}/contacts/*`;
  await page.route(withdrawalRoute,async route=>{if(route.request().method()==='PATCH'&&!droppedWithdrawal){droppedWithdrawal=true;withdrawalKey=route.request().headers()['idempotency-key'];const committed=await route.fetch();assert.equal(committed.status(),200,await committed.text());firstWithdrawalReceipt=await committed.json();await route.abort('failed');}else await route.continue();});
  page.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'Save',exact:true}).click();await panel.getByRole('alert').waitFor();
  assert.ok(firstWithdrawalReceipt,'The lost reply must follow a committed withdrawal');
  const refreshedContacts=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname===`/api/persons/${destination.personId}/contacts`);
  const withdrawn=page.waitForResponse(r=>r.request().method()==='PATCH'&&/\/contacts\/[0-9a-f-]+$/.test(new URL(r.url()).pathname));
  page.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'Save',exact:true}).click();const recoveredWithdrawal=await withdrawn;
  assert.equal(recoveredWithdrawal.status(),200);assert.equal((await recoveredWithdrawal.request().allHeaders())['idempotency-key'],withdrawalKey);assert.deepEqual(await recoveredWithdrawal.json(),firstWithdrawalReceipt);
  // Keep interception installed until the client has consumed its recovered
  // reply, completed the fresh directory read and rendered the saved state.
  const refreshed=await refreshedContacts;assert.equal(refreshed.status(),200);assert.ok((await refreshed.json()).data.contacts.every(c=>c.consent==='withdrawn'&&!c.primary));
  await panel.locator('form').waitFor({state:'hidden'});await panel.getByRole('cell',{name:'Withdrawn',exact:true}).first().waitFor();
  assert.equal(await panel.getByRole('cell',{name:'Withdrawn',exact:true}).count(),2);await page.unroute(withdrawalRoute);
  current=(await get(`/persons/${destination.personId}/contacts`)).contacts;assert.ok(current.every(c=>c.consent==='withdrawn'&&!c.primary&&c.verified));for(const c of current)assert.equal(c.revision,beforeWithdrawal.find(old=>old.contactId===c.contactId).revision+1,'Retry duplicated a matching withdrawal');assert.equal((await get(`/persons/${independent.personId}/contacts`)).contacts[0].consent,'permitted');
  const optIn=await request(`/persons/${destination.personId}/contacts/${contacts[0].contactId}`,{expectedRevision:current.find(c=>c.contactId===contacts[0].contactId).revision,consent:'permitted',primary:false},'patch');assert.equal(optIn.status(),409);assert.equal((await optIn.json()).code,'MATCHING_CONTACT_CONSENT_REVIEW_REQUIRED');
  await panel.getByRole('cell',{name:'Withdrawn',exact:true}).first().waitFor();
  const bosnianSaved=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname.endsWith('/me/preferences')&&r.request().postDataJSON()?.locale==='bs-BA');
  await page.locator('.locale-picker select').selectOption('bs-BA');assert.equal((await bosnianSaved).status(),200);
  await page.waitForFunction(()=>document.documentElement.lang==='bs-BA');await page.setViewportSize({width:390,height:844});
  await page.locator('section.registry-contacts').getByRole('cell',{name:'Povučeno',exact:true}).first().waitFor();
  // Firefox can acknowledge the viewport change before painting its media-query layout.
  // Wait for two paints, then retain the same actual document-width assertion.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const mobileGeometry=await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth,
   outside:[...document.querySelectorAll('main *')].map(e=>({tag:e.tagName,cls:e.className,left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right,width:e.getBoundingClientRect().width,display:getComputedStyle(e).display,columns:getComputedStyle(e).gridTemplateColumns})).filter(e=>e.right>innerWidth+2).slice(0,16)}));
  assert.ok(mobileGeometry.width<=mobileGeometry.viewport+2,'matching contact mobile overflow '+JSON.stringify(mobileGeometry));
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/registry-matching-contacts-${engine.name()}-bs.png`,fullPage:true});
  const localeRestored=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname.endsWith('/me/preferences')&&r.request().postDataJSON()?.locale==='en');
  await page.locator('.locale-picker select').selectOption('en');assert.equal((await localeRestored).status(),200);await page.setViewportSize({width:1280,height:720});
  const currentDetail=await get(`/persons/${destination.personId}`);
  await write(`/persons/${destination.personId}`,{expectedRevision:currentDetail.revision,firstName:originalDetail.firstName,lastName:originalDetail.lastName,displayName:originalDetail.displayName,preferredName:originalDetail.preferredName},'patch');
  // This is the existing reviewed current-record correction, preserving withdrawal.
  await page.goto(base);await page.getByRole('button',{name:'Guest Registry',exact:true}).click();
  await page.getByRole('button',{name:'Merge history',exact:true}).click();
  const row=page.getByRole('row').filter({hasText:tag}).filter({has:page.getByRole('button',{name:'Review current records',exact:true})});
  await row.getByRole('button',{name:'Review current records',exact:true}).click();
  const correction=page.getByRole('region',{name:'Review current records for restoration',exact:true});
  await correction.getByRole('checkbox',{name:`Return contact ${value} to source`,exact:true}).check();
  await correction.getByRole('checkbox',{name:'I reviewed these choices and where the current records will remain.',exact:true}).check();
  const applied=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/merges/${second.mergeId}/restore-reviewed`));page.once('dialog',d=>d.accept());await correction.getByRole('button',{name:'Apply reviewed restoration',exact:true}).click();assert.equal((await applied).status(),200);
  for(const profile of [source,destination]){const records=(await get(`/persons/${profile.personId}/contacts`)).contacts;assert.equal(records.length,1);assert.equal(records[0].consent,'withdrawn');assert.equal(records[0].matchingCount,1);}
  // A completed server edit whose reply arrives after closing the editor must
  // not refetch protected data or reopen the old component.
  let contactGets=0;page.on('request',r=>{if(r.method()==='GET'&&new URL(r.url()).pathname.endsWith(`/persons/${destination.personId}/contacts`))contactGets++;});
  await openProfile('Destination');await page.getByRole('button',{name:'Contacts',exact:true}).click();
  const currentPanel=page.getByRole('region',{name:'Contacts',exact:true});await currentPanel.getByRole('button',{name:'Edit',exact:true}).click();
  let release,arrived;const held=new Promise(resolve=>{release=resolve;});const reached=new Promise(resolve=>{arrived=resolve;});
  const editUrl=`**/api/persons/${destination.personId}/contacts/${contacts[1].contactId}`;
  await page.route(editUrl,async route=>{const response=await route.fetch();arrived();await held;await route.fulfill({response});});
  const beforeGets=contactGets;const lateReply=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname.endsWith(`/contacts/${contacts[1].contactId}`));
  await currentPanel.getByRole('button',{name:'Save',exact:true}).click();await reached;
  await page.getByRole('button',{name:'Contacts',exact:true}).click();release();assert.equal((await lateReply).status(),200);await page.waitForLoadState('networkidle');
  assert.equal(contactGets,beforeGets,'Late edit triggered a protected refetch');assert.equal(await page.getByRole('region',{name:'Contacts',exact:true}).count(),0);
  await page.unroute(editUrl);
  await page.route(`**/api/persons/${destination.personId}/contacts`,route=>route.fulfill({status:403,contentType:'application/problem+json',body:JSON.stringify({status:403,code:'FORBIDDEN',title:'Synthetic contact authority loss'})}));
  await page.getByRole('button',{name:'Contacts',exact:true}).click();
  const denied=page.getByRole('region',{name:'Contacts',exact:true});await denied.getByRole('alert').waitFor();assert.equal((await denied.innerText()).includes(value),false);assert.equal(await denied.getByRole('table').count(),0);
  console.log(`PASS ${engine.name()} explicit matching merge, exact lost-reply recovery, scoped withdrawal, strict/current restoration and denied/late cleanup`);
 }catch(error){
  for(const context of browser.contexts())for(const page of context.pages()){
   const diagnostic=await page.evaluate(()=>({path:location.pathname,lang:document.documentElement.lang,selected:(document.querySelector('.locale-picker select'))?.value,mergePanels:[...document.querySelectorAll('section.registry-merge')].map(e=>e.innerText.slice(0,2000)),contactForms:document.querySelectorAll('section.registry-contacts form').length,contactDisabledButtons:[...document.querySelectorAll('section.registry-contacts button')].filter(b=>b.disabled).length,contacts:[...document.querySelectorAll('section.registry-contacts')].map(e=>e.innerText.slice(0,2000))})).catch(()=>({unavailable:true}));
   console.error('Synthetic matching-contact browser state',JSON.stringify({engine:engine.name(),...diagnostic,contactNetwork}));
  }
  throw error;
 }finally{await browser.close();}
}
