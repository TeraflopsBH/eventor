import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_AMENDMENT_BROWSER_BASE_URL??'http://localhost:4173',fixture=JSON.parse(process.env.EVENTOR_AMENDMENT_BROWSER_FIXTURE??'null');
assert.ok(fixture);assert.match(fixture.email,/@example\.invalid$/);
for(const [index,engine] of [chromium,firefox].entries()){
 const browser=await engine.launch();try{
  const context=await browser.newContext();const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:fixture.email,password:'CI-only-password-2026'}});assert.equal(login.status(),200,await login.text());
  const csrf=(await login.json()).data.csrfToken,headers={origin:base,'x-csrf-token':csrf};
  const locale=async value=>{const result=await context.request.patch(base+'/api/me/preferences',{headers,data:{locale:value}});assert.equal(result.status(),200,await result.text());};await locale('en');
  const path=`/bookings/${fixture.bookingId}/date-change-requests`,target=new Date(Date.now()+(80+index*10)*86400000).toISOString();
  const preview=await context.request.post(base+'/api'+path+'/preview',{headers,data:{proposedReferenceStartsAt:target}});assert.equal(preview.status(),200,await preview.text());
  const intake=await context.request.post(base+'/api'+path,{headers:{...headers,'idempotency-key':randomUUID()},data:{proposedReferenceStartsAt:target,reviewFingerprint:(await preview.json()).data.reviewFingerprint,reason:'Synthetic browser proposal intake'}});assert.equal(intake.status(),201,await intake.text());
  const requestId=(await intake.json()).data.requestId,url=path+'/'+requestId+'/amendment-draft';
  const get=async()=>{const result=await context.request.get(base+'/api'+url+'-context');assert.equal(result.status(),200,await result.text());return(await result.json()).data;};
  const original=await context.request.get(base+`/api/bookings/${fixture.bookingId}/commercial-source`);assert.equal(original.status(),200,await original.text());const originalSource=(await original.json()).data;
  const page=await context.newPage();page.on('dialog',dialog=>dialog.accept());page.setDefaultTimeout(15000);await page.goto(base);await page.getByRole('button',{name:'Booking changes',exact:true}).click();
  const panel=page.locator('section[aria-labelledby="booking-disruption-heading"]');await panel.getByLabel('Booking reference search',{exact:true}).fill(fixture.bookingCode);await panel.getByRole('button',{name:'Search',exact:true}).click();await panel.getByLabel('Booking',{exact:true}).selectOption(fixture.bookingId);
  const date=panel.locator('.booking-date-change');await date.getByRole('button',{name:'Open date-change review',exact:true}).click();
  const capability=await context.request.get(base+'/api'+path);assert.equal(capability.status(),200);assert.equal((await capability.json()).data.canPrepareAmendment,true,'preview server is not serving the226 capability');
  const requestRow=date.locator('ol.booking-date-history > li').first();await requestRow.getByRole('button',{name:'Review an amendment proposal',exact:true}).click();
  const section=requestRow.locator('.amendment-preparation');await section.getByRole('heading',{name:'Review separate proposal preparation',exact:true}).waitFor();assert.equal(await section.locator('h6').first().evaluate(node=>node===document.activeElement),true);
  assert.equal((await get()).existingDraft,null,'review created a draft');assert.ok(!(await section.innerText()).includes('Keep this original answer'));assert.ok(!(await section.innerText()).includes('ciphertextBase64'));
  await section.getByLabel('Reason for preparing this proposal',{exact:true}).fill('Synthetic reviewed proposal preparation');
  const attempts=[];let lost=false;await page.route('**/api'+url,async route=>{if(route.request().method()!=='POST')return route.continue();attempts.push({key:route.request().headers()['idempotency-key'],body:route.request().postData()});if(!lost){lost=true;const result=await route.fetch();assert.equal(result.status(),201,await result.text());return route.abort('failed');}return route.continue();});
  await section.getByRole('button',{name:'Prepare separate proposal draft',exact:true}).click();await section.getByText('The result is unconfirmed. Retry the same preparation before starting another.',{exact:true}).waitFor();assert.ok((await get()).existingDraft);assert.equal(await section.getByLabel('Reason for preparing this proposal',{exact:true}).isDisabled(),true);
  await section.getByRole('button',{name:'Retry the same preparation',exact:true}).click();await section.getByRole('heading',{name:'Separate proposal draft prepared',exact:true}).waitFor();assert.equal(attempts.length,2);assert.deepEqual(attempts[1],attempts[0]);await page.unroute('**/api'+url);
  await section.getByRole('button',{name:'Open proposal draft',exact:true}).click();const editor=section.locator('.booking-draft-editor');await editor.waitFor();assert.ok((await editor.locator('textarea').evaluateAll(nodes=>nodes.map(node=>node.value))).some(value=>value.includes('Keep this original answer')));
  assert.equal(await section.locator('.booking-offer-workspace').count(),0);
  const proposalDraftId=(await get()).existingDraft.draftId;
  const readDraft=async()=>{const response=await context.request.get(base+'/api/booking-drafts/'+proposalDraftId);assert.equal(response.status(),200,await response.text());return(await response.json()).data;};
  const allocationFacts=revision=>revision.resourceLines.map(line=>({resourceTypeId:line.resourceTypeId,requestedQuantity:line.requestedQuantity,values:line.values})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const originalAllocations=allocationFacts((await readDraft()).currentRevision);assert.equal(originalAllocations.length,2);assert.equal(originalAllocations[0].resourceTypeId,originalAllocations[1].resourceTypeId);

  await editor.getByLabel('Change reason',{exact:true}).fill('Synthetic amendment draft refinement');await editor.getByRole('button',{name:'Save as revision 2',exact:true}).click();
  assert.deepEqual(await editor.locator(':invalid').evaluateAll(nodes=>nodes.map(node=>({name:node.name,value:node.value,message:node.validationMessage}))),[]);
  assert.deepEqual(await section.getByRole('alert').allTextContents(),[]);
  await editor.getByRole('button',{name:'Save as revision 3',exact:true}).waitFor().catch(async error=>{throw new Error(JSON.stringify({alerts:await section.getByRole('alert').allTextContents(),text:await editor.innerText()}),{cause:error});});assert.equal((await get()).existingDraft.currentRevisionNumber,2);assert.deepEqual(allocationFacts((await readDraft()).currentRevision),originalAllocations);
  await editor.getByRole('button',{name:'Close',exact:true}).click();await editor.waitFor({state:'detached'});await section.getByRole('button',{name:'Open proposal draft',exact:true}).click();await editor.waitFor();await editor.getByRole('button',{name:'Save as revision 3',exact:true}).waitFor();
  const retained=await context.request.get(base+`/api/bookings/${fixture.bookingId}/commercial-source`);assert.equal(retained.status(),200);assert.deepEqual((await retained.json()).data,originalSource);
  await locale('bs-BA');await page.setViewportSize({width:390,height:844});await page.reload();await page.getByRole('button',{name:'Promjene rezervacija',exact:true}).click();
  await panel.getByLabel('Pretraga oznake rezervacije',{exact:true}).fill(fixture.bookingCode);await panel.getByRole('button',{name:'Pretraži',exact:true}).click();await panel.getByLabel('Rezervacija',{exact:true}).selectOption(fixture.bookingId);await date.getByRole('button',{name:'Otvori pregled promjene termina',exact:true}).click();
  await date.locator('ol.booking-date-history > li').first().getByRole('button',{name:'Pregledaj prijedlog izmjene',exact:true}).click();await date.getByText('Za ovaj zahtjev već postoji prijedlog. Trenutna revizija: 2.',{exact:true}).waitFor();assert.match(await date.innerText(),/\d{2}\.\d{2}\.\d{4}/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await date.getByRole('button',{name:'Otvori nacrt prijedloga',exact:true}).click();await editor.waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await editor.getByRole('button',{name:'Zatvori',exact:true}).click();await editor.waitFor({state:'detached'});
  // A denied proof clears the canonical editor and all protected booking state.
  await page.route('**/api'+url+'-context',route=>route.fulfill({status:403,contentType:'application/problem+json',body:JSON.stringify({status:403,code:'FORBIDDEN',title:'Denied',message:'Access denied'})}));
  await date.getByRole('button',{name:'Otvori nacrt prijedloga',exact:true}).click();await date.waitFor({state:'detached'});assert.equal(await page.getByText('Keep this original answer',{exact:false}).count(),0);
  await page.unroute('**/api'+url+'-context');await page.reload();await page.getByRole('button',{name:'Promjene rezervacija',exact:true}).click();
  await panel.getByLabel('Pretraga oznake rezervacije',{exact:true}).fill(fixture.bookingCode);await panel.getByRole('button',{name:'Pretraži',exact:true}).click();await panel.getByLabel('Rezervacija',{exact:true}).selectOption(fixture.bookingId);await date.getByRole('button',{name:'Otvori pregled promjene termina',exact:true}).click();
  let release,received,delivered;const gate=new Promise(resolve=>release=resolve),ready=new Promise(resolve=>received=resolve),done=new Promise(resolve=>delivered=resolve);
  await page.route('**/api'+url+'-context',async route=>{const result=await route.fetch();received();await gate;try{await route.fulfill({response:result});}finally{delivered();}});
  await date.locator('ol.booking-date-history > li').first().getByRole('button',{name:'Pregledaj prijedlog izmjene',exact:true}).click();await ready;
  try{await page.getByRole('button',{name:'Postavke',exact:true}).click();assert.equal(await date.count(),0);}finally{release();}
  await done;assert.equal(await date.count(),0);await page.unroute('**/api'+url+'-context');
  await page.route('**/api'+path+'?*',async route=>{const result=await route.fetch();const body=await result.json();await route.fulfill({response:result,json:{...body,data:{...body.data,canPrepareAmendment:false}}});});
  await page.getByRole('button',{name:'Promjene rezervacija',exact:true}).click();await panel.getByLabel('Pretraga oznake rezervacije',{exact:true}).fill(fixture.bookingCode);await panel.getByRole('button',{name:'Pretraži',exact:true}).click();await panel.getByLabel('Rezervacija',{exact:true}).selectOption(fixture.bookingId);await date.getByRole('button',{name:'Otvori pregled promjene termina',exact:true}).click();
  await date.getByRole('heading',{name:'Evidentirani zahtjevi za promjenu termina',exact:true}).waitFor();assert.equal(await date.getByRole('button',{name:'Pregledaj prijedlog izmjene',exact:true}).count(),0);assert.ok(await date.getByRole('button',{name:'Pročitaj zahtjev i privatno obrazloženje',exact:true}).count()>0);
  await context.close();console.log(`PASS ${engine.name()} amendment staff: review without write, exact lost-reply retry, canonical revision/reopen, original source retained, no ordinary offer controls, Bosnian mobile dates, denied-proof cleanup, late-reply fencing and booking-only affordances`);
 }finally{await browser.close();}
}
