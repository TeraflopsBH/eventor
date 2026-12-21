import assert from 'node:assert/strict';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_AMENDMENT_BROWSER_BASE_URL??'http://localhost:4174',fixtures=JSON.parse(process.env.EVENTOR_AMENDMENT_PUBLIC_FIXTURE??'null');
assert.equal(fixtures?.length,4);
for(const [index,engine] of [chromium,firefox].entries()){
 const browser=await engine.launch();try{
  const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),fixture=fixtures[index],errors=[],decisions=[];
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(15000);
  await context.addCookies([{name:'eventor_session',value:'synthetic-staff-cookie',url:base}]);
  const viewRequests=[];page.on('request',request=>{if(request.url().includes('/api/public/booking-offers/'))viewRequests.push(request);});
  await page.goto(`${base}/offers/${fixture.offerId}#token=${fixture.token}`);
  await page.getByRole('heading',{name:'Review a proposed booking change',exact:true}).waitFor();
  assert.equal(new URL(page.url()).hash,'');assert.ok(viewRequests.length);assert.equal(viewRequests[0].headers()['x-eventor-offer-context'],'amendment-v1');assert.equal(viewRequests[0].headers().cookie,undefined);
  await page.getByRole('heading',{name:'Original confirmed terms',exact:true}).waitFor();await page.getByRole('heading',{name:'Proposed terms',exact:true}).waitFor();
  const checkbox=page.getByRole('checkbox');assert.equal(await checkbox.isChecked(),false);
  const accept=page.locator('form').first().getByRole('button');assert.equal(await accept.isDisabled(),true);
  await checkbox.check();assert.equal(await accept.isDisabled(),false);
  await page.getByRole('combobox').selectOption('bs-BA');assert.equal(await checkbox.isChecked(),false);
  assert.match(await page.locator('main').innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.getByRole('combobox').selectOption('en');await checkbox.check();
  await page.locator('form').first().getByRole('textbox').first().fill('Synthetic amendment customer');
  let lost=false;
  await page.route(`**/api/booking-offers/${fixture.offerId}/accept`,async route=>{
   const request=route.request();decisions.push({body:request.postData(),key:request.headers()['idempotency-key'],cookie:request.headers().cookie});
   if(!lost){lost=true;const response=await route.fetch();assert.equal(response.status(),201);await route.abort('failed');}else await route.continue();
  });
  await accept.click();await page.getByRole('button',{name:'Retry the same decision',exact:true}).waitFor();
  assert.equal(await page.getByRole('combobox').isDisabled(),true);assert.equal(await page.getByRole('checkbox').count(),0);
  await page.getByRole('button',{name:'Retry the same decision',exact:true}).click();
  await page.getByText('Your agreement is recorded. Your confirmed booking has not changed yet.',{exact:true}).waitFor();
  assert.equal(decisions.length,2);assert.deepEqual(decisions[0],decisions[1]);assert.equal(decisions[0].cookie,undefined);
  const submitted=JSON.parse(decisions[0].body);assert.equal(submitted.amendmentContext.locale,'en');assert.equal(submitted.amendmentContext.reviewedOriginalAndProposed,true);
  assert.equal(await page.getByRole('button',{name:'Retry the same decision',exact:true}).count(),0);assert.deepEqual(errors,[]);
  await context.close();console.log(`PASS ${engine.name()} customer amendment: original/proposed, unchecked review, locale reset, Bosnian mobile dates, fragment cleanup, omitted cookies and exact lost-reply retry without effective booking claim`);
 }finally{await browser.close();}
}
for(const [index,engine] of [chromium,firefox].entries()){
 const browser=await engine.launch();try{
  const fixture=fixtures[index+2],context=await browser.newContext(),page=await context.newPage(),errors=[];
  const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:fixture.email,password:'CI-only-password-2026'}});assert.equal(login.status(),200);
  const csrf=(await login.json()).data.csrfToken;assert.equal((await context.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf},data:{locale:'en'}})).status(),200);
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(15000);
  const publicationReads=[];
  page.on('response',response=>{
   if(new URL(response.url()).pathname!==`/api/booking-offers/${fixture.offerId}/amendment-issue-review`)return;
   const observation={status:response.status()};publicationReads.push(observation);
   void response.json().then(body=>Object.assign(observation,{
    expectedRecipient:body.data?.recipient?.displayName==='Synthetic recorded publication recipient',
    expectedOffer:body.data?.reviewContext?.offerId===fixture.offerId,
    code:body.code??body.error?.code??null,
   })).catch(()=>{});
  });
  const open=async()=>{
   await page.goto(base);await page.getByRole('button',{name:'Booking changes',exact:true}).click();
   const panel=page.locator('section[aria-labelledby="booking-disruption-heading"]');await panel.getByLabel('Booking reference search',{exact:true}).fill(fixture.bookingCode);await panel.getByRole('button',{name:'Search',exact:true}).click();await panel.getByLabel('Booking',{exact:true}).selectOption(fixture.bookingId);
   const date=panel.locator('.booking-date-change');await date.getByRole('button',{name:'Open date-change review',exact:true}).click();
   await date.locator('ol.booking-date-history > li').first().getByRole('button',{name:'Review an amendment proposal',exact:true}).click();await date.getByRole('button',{name:'Open proposal draft',exact:true}).click();
   return date.locator('.amendment-agreement');
  };
  // Deliver a real source response only after a staff member has focused an
  // already-visible control. Initial reads must not steal that focus or expose
  // an actionable publication control while the editor is still settling.
  const sourcePath=`**/api/bookings/${fixture.bookingId}/commercial-source`;
  let releaseSource;const sourceGate=new Promise(resolve=>releaseSource=resolve);
  await page.route(sourcePath,async route=>{
   const response=await route.fetch();assert.equal(response.status(),200);
   await page.evaluate(()=>{window.__eventorAmendmentSourceHeld=true;});
   await sourceGate;await route.fulfill({response});
  });
  let panel;
  try{
   panel=await open();await page.waitForFunction(()=>window.__eventorAmendmentSourceHeld===true);
   const reviewButton=panel.getByRole('button',{name:'Review customer publication',exact:true});await reviewButton.waitFor();
   const disabledDuringInitialSource=await reviewButton.isDisabled();
   const focused=page.locator('.booking-draft-editor').getByRole('button',{name:'Close',exact:true});await focused.focus();
   releaseSource();await page.locator('.booking-date-change .amendment-commercial-review[aria-busy="false"]').waitFor();
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const preservedStaffFocus=await focused.evaluate(element=>element===document.activeElement);
   assert.deepEqual({disabledDuringInitialSource,preservedStaffFocus},{disabledDuringInitialSource:true,preservedStaffFocus:true},'initial source delivery exposed premature publication or stole staff focus');
  }finally{releaseSource();await page.unroute(sourcePath);}
  const reviewStarted=Date.now();
  try{
   const [response]=await Promise.all([
    page.waitForResponse(value=>new URL(value.url()).pathname===`/api/booking-offers/${fixture.offerId}/amendment-issue-review`&&value.request().method()==='GET'),
    panel.getByRole('button',{name:'Review customer publication',exact:true}).click(),
   ]);
   assert.equal(response.status(),200,'publication review did not return its current authorized context');
   const data=(await response.json()).data;
   assert.equal(data?.recipient?.displayName,'Synthetic recorded publication recipient');
   assert.equal(data?.reviewContext?.offerId,fixture.offerId);
   await panel.getByText('Synthetic recorded publication recipient',{exact:false}).waitFor({timeout:Math.max(1,15000-(Date.now()-reviewStarted))});
  }
  catch(failure){
   const attached=await panel.count();
   console.error(JSON.stringify({engine:engine.name(),stage:'staff publication recipient',publicationReads,
    alerts:await page.locator('section[aria-labelledby="booking-disruption-heading"]').getByRole('alert').allTextContents(),busy:attached?await panel.getAttribute('aria-busy'):null,
    publicationButtons:await panel.getByRole('button',{name:'Publish customer link',exact:true}).count(),
    pageErrors:errors}));
   throw failure;
  }
  const publish=panel.getByRole('button',{name:'Publish customer link',exact:true});assert.equal(await publish.isDisabled(),true);assert.equal(await panel.getByRole('checkbox').isChecked(),false);await panel.getByRole('checkbox').check();
  const attempts=[];let lost=false;await page.route(`**/api/booking-offers/${fixture.offerId}/amendment-issue`,async route=>{
   const request=route.request();attempts.push({body:request.postData(),key:request.headers()['idempotency-key']});
   if(!lost){lost=true;const result=await route.fetch();assert.equal(result.status(),201);await route.abort('failed');}else await route.continue();
  });
  await publish.click();await panel.getByRole('button',{name:'Retry publication',exact:true}).waitFor();await panel.getByRole('button',{name:'Retry publication',exact:true}).click();
  const input=panel.getByLabel('Customer link',{exact:true});await input.waitFor();const link=await input.inputValue();assert.match(link,/#token=[a-zA-Z0-9_-]{43}$/);assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);
  await page.unroute(`**/api/booking-offers/${fixture.offerId}/amendment-issue`);
  panel=await open();assert.equal(await panel.getByLabel('Customer link',{exact:true}).count(),0);
  await panel.getByRole('button',{name:'Read issue history',exact:true}).click();await panel.getByRole('button',{name:'Retrieve my active link',exact:true}).click();
  await panel.getByLabel('Customer link',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Customer link',{exact:true}).inputValue(),link);
  const linkPath=`**/api/booking-offers/${fixture.offerId}/amendment-issues/*/link`;
  await page.route(linkPath,async route=>{const response=await route.fetch(),body=await response.json();body.data.offerId='99999999-9999-4999-8999-999999999999';await route.fulfill({response,json:body});});
  await panel.getByRole('button',{name:'Retrieve my active link',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(await panel.getByLabel('Customer link',{exact:true}).count(),0);await page.unroute(linkPath);
  await panel.getByRole('button',{name:'Read issue history',exact:true}).click();await panel.getByRole('button',{name:'Retrieve my active link',exact:true}).click();await panel.getByLabel('Customer link',{exact:true}).waitFor();
  let received,release,delivered;const gate=new Promise(resolve=>release=resolve),responseReceived=new Promise(resolve=>received=resolve),responseDelivered=new Promise(resolve=>delivered=resolve),historyPath=`**/api/booking-offers/${fixture.offerId}/amendment-issues`;
  await page.route(historyPath,async route=>{const response=await route.fetch();received();await gate;try{await route.fulfill({response});}finally{delivered();}});
  await panel.getByRole('button',{name:'Read issue history',exact:true}).click();await responseReceived;
  await page.locator('.booking-draft-editor').getByRole('button',{name:'Close',exact:true}).click();await panel.waitFor({state:'detached'});release();await responseDelivered;await page.unroute(historyPath);assert.equal(await page.getByLabel('Customer link',{exact:true}).count(),0);
  panel=await open();await panel.getByRole('button',{name:'Read issue history',exact:true}).click();await panel.getByRole('button',{name:'Retrieve my active link',exact:true}).click();await panel.getByLabel('Customer link',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Customer link',{exact:true}).inputValue(),link);
  const managerContext=await browser.newContext(),managerLogin=await managerContext.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:fixture.managerEmail,password:'CI-only-password-2026'}});assert.equal(managerLogin.status(),200);
  const managerCsrf=(await managerLogin.json()).data.csrfToken;assert.equal((await managerContext.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':managerCsrf},data:{locale:'en'}})).status(),200);
  const managerPage=await managerContext.newPage(),draftRequests=[];managerPage.setDefaultTimeout(15000);managerPage.on('request',request=>{if(request.url().includes('/api/booking-drafts/'))draftRequests.push(request.url());});
  await managerPage.goto(base);await managerPage.getByRole('button',{name:'Booking changes',exact:true}).click();const managedBookings=managerPage.locator('section[aria-labelledby="booking-disruption-heading"]');
  await managedBookings.getByLabel('Booking reference search',{exact:true}).fill(fixture.bookingCode);await managedBookings.getByRole('button',{name:'Search',exact:true}).click();await managedBookings.getByLabel('Booking',{exact:true}).selectOption(fixture.bookingId);const managedDates=managedBookings.locator('.booking-date-change');await managedDates.getByRole('button',{name:'Open date-change review',exact:true}).click();
  assert.equal(await managedDates.getByRole('button',{name:'Review an amendment proposal',exact:true}).count(),0);
  const retainedPanel=managedDates.locator('.amendment-retained-issues');await retainedPanel.getByRole('button',{name:'Manage existing amendment links',exact:true}).click();await retainedPanel.getByRole('button',{name:'Read issue history',exact:true}).click();await retainedPanel.getByRole('button',{name:'Revoke link',exact:true}).waitFor();
  assert.equal(await retainedPanel.getByRole('button',{name:'Retrieve my active link',exact:true}).count(),0);assert.equal(await retainedPanel.getByRole('button',{name:'Review customer publication',exact:true}).count(),0);
  await retainedPanel.getByRole('button',{name:'Revoke link',exact:true}).click();await retainedPanel.getByText('Customer link revoked. Recorded agreement history is preserved.',{exact:true}).waitFor();assert.deepEqual(draftRequests,[]);await managerContext.close();
  await panel.getByRole('button',{name:'Revoke link',exact:true}).click();await panel.getByText('Customer link revoked. Recorded agreement history is preserved.',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Customer link',{exact:true}).count(),0);await panel.getByText('Link closed',{exact:false}).waitFor();assert.equal(await panel.getByRole('button',{name:'Retrieve my active link',exact:true}).count(),0);
  const bs=await context.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf},data:{locale:'bs-BA'}});assert.equal(bs.status(),200);await page.setViewportSize({width:390,height:844});await page.goto(base);await page.getByRole('button',{name:'Promjene rezervacija',exact:true}).click();
  const bookings=page.locator('section[aria-labelledby="booking-disruption-heading"]');await bookings.getByLabel('Pretraga oznake rezervacije',{exact:true}).fill(fixture.bookingCode);await bookings.getByRole('button',{name:'Pretraži',exact:true}).click();await bookings.getByLabel('Rezervacija',{exact:true}).selectOption(fixture.bookingId);
  const dates=bookings.locator('.booking-date-change');await dates.getByRole('button',{name:'Otvori pregled promjene termina',exact:true}).click();await dates.locator('ol.booking-date-history > li').first().getByRole('button',{name:'Pregledaj prijedlog izmjene',exact:true}).click();await dates.getByRole('button',{name:'Otvori nacrt prijedloga',exact:true}).click();
  panel=dates.locator('.amendment-agreement');await panel.getByRole('button',{name:'Učitaj historiju objava',exact:true}).click();await panel.getByText('Poveznica zatvorena',{exact:false}).waitFor();assert.match(await panel.innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);await context.close();console.log(`PASS ${engine.name()} staff amendment: explicit recipient/original-proposed review, unchecked publication, exact lost-reply issue retry, in-memory link, original-issuer retrieval after refresh and retained revocation`);
 }finally{await browser.close();}
}
