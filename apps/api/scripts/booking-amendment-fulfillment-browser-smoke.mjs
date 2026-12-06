import assert from 'node:assert/strict';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_AMENDMENT_BROWSER_BASE_URL??'http://localhost:4174',fixtures=JSON.parse(process.env.EVENTOR_FULFILLMENT_FIXTURE??'null');assert.equal(fixtures?.length,2);
for(const [index,engine] of [chromium,firefox].entries()){
 const browser=await engine.launch();try{
  const f=fixtures[index],errors=[];
  async function login(context,email,locale='en'){
   const result=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email,password:'CI-only-password-2026',organizationId:f.organizationId}});assert.equal(result.status(),200);const csrf=(await result.json()).data.csrfToken;
   assert.equal((await context.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf},data:{locale}})).status(),200);return csrf;
  }
  const customer=await browser.newContext({viewport:{width:390,height:844}}),publicPage=await customer.newPage();publicPage.setDefaultTimeout(15000);
  await publicPage.goto(`${base}/offers/${f.offerId}#token=${f.token}`);await publicPage.getByRole('heading',{name:'Review a proposed booking change',exact:true}).waitFor();assert.equal(new URL(publicPage.url()).hash,'');
  await publicPage.locator('form').first().getByRole('textbox').first().fill('Synthetic amendment customer');await publicPage.getByRole('checkbox').check();const accepted=publicPage.waitForResponse(r=>r.url().endsWith(`/booking-offers/${f.offerId}/accept`)&&r.request().method()==='POST');await publicPage.locator('form').first().getByRole('button').click();assert.equal((await accepted).status(),201);await customer.close();
  // Each independent reviewer decides only their eligible canonical rules.
  for(const email of f.approverEmails){
   const ctx=await browser.newContext();await login(ctx,email);const page=await ctx.newPage();page.setDefaultTimeout(15000);await page.goto(`${base}/staff/booking-offers/${f.offerId}/approval?issueId=${f.issueId}`);const panel=page.locator('.amendment-approval-page');await panel.getByRole('heading',{name:'Review amendment approvals',exact:true}).waitFor();
   const read=await ctx.request.get(`${base}/api/booking-offers/${f.offerId}/amendment-approval-review?issueId=${f.issueId}`);assert.equal(read.status(),200);const rules=(await read.json()).data.requirements.filter(r=>r.canDecide);
   for(const item of rules){await panel.locator('form.approval-form select').selectOption(item.requirement.code);await panel.getByLabel('Decision reason',{exact:true}).fill('Synthetic independent full workflow approval');await panel.getByRole('button',{name:'Approve',exact:true}).click();await panel.getByText('The approval decision is recorded. The confirmed booking remains unchanged.',{exact:true}).waitFor();}
   await ctx.close();
  }
  const ctx=await browser.newContext({viewport:{width:390,height:844}}),csrf=await login(ctx,f.confirmerEmail),page=await ctx.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`${base}/staff/booking-offers/${f.offerId}/approval?issueId=${f.issueId}`);await page.getByRole('link',{name:'Review and apply the agreed change',exact:true}).click();const panel=page.locator('.amendment-fulfillment-page');await panel.getByRole('heading',{name:'Apply the agreed booking change',exact:true}).waitFor();await panel.getByRole('checkbox').waitFor();
  assert.equal(await panel.getByRole('button',{name:'Apply the agreed change',exact:true}).isDisabled(),true);assert.equal(await page.locator('nav.tabs').count(),0);
  const membershipSelector=page.locator('select').filter({has:page.locator('option[value="'+f.otherOrganizationId+'"]')});await membershipSelector.waitFor();
  let switchRelease,switchReceived,switchDelivered,held=false;const switchGate=new Promise(resolve=>switchRelease=resolve),switchReady=new Promise(resolve=>switchReceived=resolve),switchDone=new Promise(resolve=>switchDelivered=resolve),switchPath=`**/api/booking-offers/${f.offerId}/amendment-fulfillment?*`;
  await page.route(switchPath,async route=>{if(held)return route.continue();held=true;const response=await route.fetch();switchReceived();await switchGate;try{await route.fulfill({response});}catch(error){if(!/closed|handled|intercept|Invalid|cancel/i.test(String(error)))throw error;}finally{switchDelivered();}});
  await panel.getByRole('button',{name:'Refresh',exact:true}).click();await switchReady;await membershipSelector.selectOption(f.otherOrganizationId);await panel.getByRole('alert').waitFor();switchRelease();await switchDone;assert.equal(await panel.locator('.customer-preview-card').count(),0);assert.equal(new URL(page.url()).pathname,`/staff/booking-offers/${f.offerId}/fulfillment`);await page.unroute(switchPath);
  await membershipSelector.selectOption(f.organizationId);await panel.getByRole('checkbox').waitFor();assert.equal(await panel.getByRole('checkbox').isChecked(),false);const activeCsrf=decodeURIComponent((await ctx.cookies(base)).find(cookie=>cookie.name==='__Host-eventor_csrf')?.value??'');assert.ok(activeCsrf);
  const attempts=[];let lost=false;const endpoint=`**/api/booking-offers/${f.offerId}/amendment-fulfillment`;
  await page.route(endpoint,async route=>{if(route.request().method()!=='POST')return route.continue();attempts.push({body:route.request().postData(),key:route.request().headers()['idempotency-key']});if(!lost){lost=true;const result=await route.fetch();assert.equal(result.status(),201);return route.abort('failed');}return route.continue();});
  await panel.getByRole('checkbox').check();await panel.getByRole('button',{name:'Apply the agreed change',exact:true}).click();await panel.getByRole('button',{name:'Retry the same apply request',exact:true}).waitFor();assert.equal(await panel.getByRole('checkbox').count(),0);await panel.getByRole('button',{name:'Retry the same apply request',exact:true}).click();await panel.getByRole('heading',{name:'Booking change applied',exact:true}).waitFor();assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);await page.unroute(endpoint);
  await page.reload();await panel.getByRole('heading',{name:'Booking change applied',exact:true}).waitFor();assert.equal(await panel.getByRole('checkbox').count(),0);
  const current=await ctx.request.get(`${base}/api/bookings/${f.bookingId}/commercial-source`);assert.equal(current.status(),200);assert.equal((await current.json()).data.currentSource.sourceKind,'amendment_offer');
  assert.equal((await ctx.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':activeCsrf},data:{locale:'bs-BA'}})).status(),200);await page.reload();await panel.getByRole('heading',{name:'Izmjena rezervacije je primijenjena',exact:true}).waitFor();assert.match(await panel.innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const reviewPath=`**/api/booking-offers/${f.offerId}/amendment-fulfillment?*`;
  await page.route(reviewPath,route=>route.fulfill({status:403,contentType:'application/problem+json',body:JSON.stringify({type:'about:blank',title:'Permission denied',status:403,code:'FORBIDDEN'})}));
  await panel.locator('button').first().click();await panel.getByRole('alert').waitFor();assert.equal(await panel.locator('.customer-preview-card').count(),0);await page.unroute(reviewPath);
  await panel.locator('button').first().click();await panel.getByRole('heading',{name:'Izmjena rezervacije je primijenjena',exact:true}).waitFor();
  let release,received,delivered;const gate=new Promise(resolve=>release=resolve),ready=new Promise(resolve=>received=resolve),done=new Promise(resolve=>delivered=resolve);
  await page.route(reviewPath,async route=>{const response=await route.fetch();received();await gate;try{await route.fulfill({response});}finally{delivered();}});
  await panel.locator('button').first().click();await ready;
  await page.getByRole('button',{name:'Odjava',exact:true}).click();await page.locator('form.login-panel').waitFor();release();await done;assert.equal(await page.locator('.amendment-fulfillment-page').count(),0);await page.unroute(reviewPath);
  assert.deepEqual(errors,[]);await ctx.close();console.log(`PASS ${engine.name()} customer agreement, independent approvals, explicit ${f.overlap?'self-overlap':'non-overlap'} apply, exact lost-response recovery, retained reload, Bosnian mobile terms organization-switch isolation and denied/late logout cleanup`);
 }finally{await browser.close();}
}
