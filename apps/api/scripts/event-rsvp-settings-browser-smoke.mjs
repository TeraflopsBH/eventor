import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_RSVP_SETTINGS_BROWSER_BASE_URL??'http://localhost:4173';
const org='22222222-2222-4222-8222-222222222222';
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const context=await browser.newContext();
  const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:'ci-b@example.invalid',password:'CI-only-password-2026',organizationId:org}});assert.equal(login.status(),200,await login.text());
  const csrf=(await context.cookies()).find(cookie=>cookie.name==='__Host-eventor_csrf').value;
  const headers={origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()};
  assert.equal((await context.request.patch(base+'/api/me/preferences',{headers,data:{locale:'en'}})).status(),200);
  const title=`RSVP settings ${engine.name()} ${randomUUID()}`;
  const created=await context.request.post(`${base}/api/organizations/${org}/events`,{headers,data:{eventCode:'RSVP-'+randomUUID(),title,startsAt:'2031-01-18T10:00:00Z',endsAt:'2031-01-18T12:00:00Z',timezoneName:'Europe/Sarajevo'}});assert.equal(created.status(),201,await created.text());
  const eventId=(await created.json()).data.eventId;
  const page=await context.newPage();page.setDefaultTimeout(12000);await page.goto(base);await page.getByRole('button',{name:'Events',exact:true}).click();
  await page.getByRole('row').filter({hasText:title}).getByRole('button',{name:'RSVP settings',exact:true}).click();
  const region=page.getByRole('region',{name:'RSVP settings',exact:true});await region.getByText('No RSVP policy has been published.',{exact:true}).waitFor();
  await region.getByLabel('Tentative',{exact:true}).uncheck();
  await region.getByLabel('Response deadline (Europe/Sarajevo, optional)',{exact:true}).fill('2031-01-17T18:00');
  const firstSave=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/rsvp-settings'));
  page.once('dialog',dialog=>dialog.accept());await region.getByRole('button',{name:'Publish RSVP settings',exact:true}).click();
  const saved=await firstSave;assert.equal(saved.status(),200,await saved.text());const first=(await saved.json()).data.policy;
  assert.equal(new Date(first.responseDeadline).toISOString(),'2031-01-17T17:00:00.000Z');assert.deepEqual(first.allowedResponses,['accepted','declined']);
  const replayHeaders=await saved.request().allHeaders();
  const replay=await context.request.post(saved.url(),{headers:replayHeaders,data:saved.request().postDataJSON()});assert.equal(replay.status(),200,await replay.text());assert.deepEqual((await replay.json()).data.policy,first);
  const preciseDeadline='2031-01-17T17:00:23.456Z';
  const precise=await context.request.post(`${base}/api/events/${eventId}/rsvp-settings`,{headers:{...headers,'idempotency-key':randomUUID()},data:{expectedTimezoneName:'Europe/Sarajevo',expectedRevisionId:first.revisionId,allowedResponses:first.allowedResponses,responseDeadline:preciseDeadline,responseChangeAllowed:true}});assert.equal(precise.status(),200,await precise.text());
  const stale=await context.request.post(`${base}/api/events/${eventId}/rsvp-settings`,{headers:{...headers,'idempotency-key':randomUUID()},data:{expectedTimezoneName:'Europe/Sarajevo',expectedRevisionId:null,allowedResponses:['accepted'],responseDeadline:null,responseChangeAllowed:true}});assert.equal(stale.status(),412,await stale.text());
  const noCsrf=await context.request.post(`${base}/api/events/${eventId}/rsvp-settings`,{headers:{origin:base,'idempotency-key':randomUUID()},data:{expectedTimezoneName:'Europe/Sarajevo',expectedRevisionId:first.revisionId,allowedResponses:['accepted'],responseDeadline:null,responseChangeAllowed:true}});assert.equal(noCsrf.status(),403);
  const forbidden=await browser.newContext();assert.equal((await forbidden.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:'organizer@demo.eventor.invalid',password:'CI-only-password-2026',organizationId:org}})).status(),200);
  assert.equal((await forbidden.request.get(`${base}/api/events/${eventId}/rsvp-settings`)).status(),403);
  const forbiddenCsrf=(await forbidden.cookies()).find(cookie=>cookie.name==='__Host-eventor_csrf').value;
  assert.equal((await forbidden.request.post(`${base}/api/events/${eventId}/rsvp-settings`,{headers:{origin:base,'x-csrf-token':forbiddenCsrf,'idempotency-key':randomUUID()},data:{expectedTimezoneName:'Europe/Sarajevo',expectedRevisionId:first.revisionId,allowedResponses:['accepted'],responseDeadline:null,responseChangeAllowed:true}})).status(),403);await forbidden.close();
  await page.reload();await page.getByRole('button',{name:'Events',exact:true}).click();await page.getByRole('row').filter({hasText:title}).getByRole('button',{name:'RSVP settings',exact:true}).click();
  await region.getByText('Published revision 2',{exact:true}).waitFor();assert.equal(await region.getByLabel('Response deadline (Europe/Sarajevo, optional)',{exact:true}).inputValue(),'2031-01-17T18:00');
  await region.getByLabel('Tentative',{exact:true}).check();await region.getByLabel('Allow guests to change their answer before the deadline',{exact:true}).uncheck();
  const secondSave=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/rsvp-settings'));
  page.once('dialog',dialog=>dialog.accept());await region.getByRole('button',{name:'Publish RSVP settings',exact:true}).click();const second=await secondSave;assert.equal(second.status(),200,await second.text());const finalPolicy=(await second.json()).data.policy;assert.equal(finalPolicy.revisionNumber,3);assert.equal(new Date(finalPolicy.responseDeadline).toISOString(),preciseDeadline);
  await region.getByText('Published revision 3',{exact:true}).waitFor();
  // A new repeated deadline needs an explicit occurrence; skipped local times stay invalid.
  const deadlineLabel='Response deadline (Europe/Sarajevo, optional)';
  await region.getByLabel(deadlineLabel,{exact:true}).fill('2031-03-30T02:30');
  assert.equal(await region.getByLabel(deadlineLabel,{exact:true}).evaluate(node=>node.checkValidity()),false);
  await region.getByLabel(deadlineLabel,{exact:true}).fill('2031-10-26T02:30');
  const occurrence=region.getByLabel('Occurrence for '+deadlineLabel,{exact:true});await occurrence.waitFor();assert.equal(await occurrence.inputValue(),'');
  await occurrence.selectOption('2031-10-26T01:30:00.000Z');
  page.once('dialog',dialog=>dialog.dismiss());await region.getByRole('button',{name:'Publish RSVP settings',exact:true}).focus();await page.keyboard.press('Enter');
  assert.equal((await(await context.request.get(base+`/api/events/${eventId}/rsvp-settings`)).json()).data.policy.revisionId,finalPolicy.revisionId);
  let originalReply,originalKey,originalBody,committed;
  const committedReply=new Promise(resolve=>{committed=resolve;});
  const policyPath=`/api/events/${eventId}/rsvp-settings`,pattern='**'+policyPath;
  const lose=async route=>{if(route.request().method()!=='POST'){await route.continue();return;}const response=await route.fetch();assert.equal(response.status(),200,await response.text());originalReply=await response.json();originalKey=(await route.request().allHeaders())['idempotency-key'];originalBody=route.request().postDataJSON();await route.abort();committed();};
  await page.route(pattern,lose);page.once('dialog',dialog=>dialog.accept());await region.getByRole('button',{name:'Publish RSVP settings',exact:true}).click();await committedReply;await region.getByRole('alert').waitFor();await page.unroute(pattern,lose);
  assert.equal(originalReply.data.policy.revisionNumber,4);assert.equal(new Date(originalReply.data.policy.responseDeadline).toISOString(),'2031-10-26T01:30:00.000Z');
  // A later independently authorized policy stays current when the original lost reply is recovered.
  const newer=await context.request.post(base+policyPath,{headers:{...headers,'idempotency-key':randomUUID()},data:{...originalBody,expectedRevisionId:originalReply.data.policy.revisionId,responseDeadline:null}});assert.equal(newer.status(),200,await newer.text());const newerPolicy=(await newer.json()).data.policy;
  const retryReply=page.waitForResponse(r=>new URL(r.url()).pathname===policyPath&&r.request().method()==='POST');page.once('dialog',dialog=>dialog.accept());await region.getByRole('button',{name:'Publish RSVP settings',exact:true}).click();const recovered=await retryReply;assert.equal(recovered.status(),200);assert.equal((await recovered.request().allHeaders())['idempotency-key'],originalKey);assert.deepEqual(recovered.request().postDataJSON(),originalBody);assert.deepEqual(await recovered.json(),originalReply);
  assert.equal((await(await context.request.get(base+policyPath)).json()).data.policy.revisionId,newerPolicy.revisionId);
  await region.getByText('RSVP policy revision published.',{exact:true}).waitFor();
  await region.getByLabel('Tentative',{exact:true}).uncheck();const conflict=page.waitForResponse(r=>new URL(r.url()).pathname===policyPath&&r.request().method()==='POST');page.once('dialog',dialog=>dialog.accept());await region.getByRole('button',{name:'Publish RSVP settings',exact:true}).click();assert.equal((await conflict).status(),412);await region.getByRole('alert').waitFor();
  await region.getByRole('button',{name:'Refresh',exact:true}).click();await region.getByText('Published revision 5',{exact:true}).waitFor();assert.equal(await region.getByLabel(deadlineLabel,{exact:true}).inputValue(),'');
  await page.locator('.locale-picker select').selectOption('bs-BA');await page.setViewportSize({width:390,height:844});
  const bosnian=page.getByRole('region',{name:'RSVP postavke',exact:true});
  await bosnian.getByLabel('Rok za odgovor (Europe/Sarajevo, neobavezno)',{exact:true}).fill('2031-10-26T02:30');
  await bosnian.getByRole('combobox').selectOption('2031-10-26T00:30:00.000Z');
  await bosnian.locator('.time-help p.muted').filter({hasText:/26\.10\.2031 02:30/}).waitFor();assert.doesNotMatch(await bosnian.locator('.time-help').innerText(),/\b(?:AM|PM)\b/);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Bosnian RSVP editor overflows390px');
  await page.locator('.locale-picker select').selectOption('en');await page.setViewportSize({width:1280,height:900});
  // An already delivered old read cannot overwrite a new open form.
  let release,arrived,delivered;const gate=new Promise(resolve=>{release=resolve;}),boundary=new Promise(resolve=>{arrived=resolve;}),delivery=new Promise(resolve=>{delivered=resolve;});let held=false;
  const hold=async route=>{if(held||route.request().method()!=='GET'){await route.continue();return;}held=true;const response=await route.fetch();arrived();await gate;await route.fulfill({response});delivered();};
  await page.route(pattern,hold);await region.getByRole('button',{name:'Refresh',exact:true}).click();await boundary;
  const toggle=page.getByRole('row').filter({hasText:title}).getByRole('button',{name:'RSVP settings',exact:true});await toggle.click();assert.equal(await region.count(),0);await toggle.click();await region.getByText('Published revision 5',{exact:true}).waitFor();await region.getByLabel(deadlineLabel,{exact:true}).fill('2032-01-17T18:00');release();await delivery;await page.unroute(pattern,hold);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(await region.getByLabel(deadlineLabel,{exact:true}).inputValue(),'2032-01-17T18:00');
  await page.route(pattern,async route=>{if(route.request().method()==='POST')await route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'FORBIDDEN',message:'Synthetic current denial'})});else await route.continue();});page.once('dialog',dialog=>dialog.accept());await region.getByRole('button',{name:'Publish RSVP settings',exact:true}).click();await region.getByRole('alert').waitFor();assert.equal(await region.getByLabel(deadlineLabel,{exact:true}).count(),0);await page.unroute(pattern);assert.equal((await(await context.request.get(base+policyPath)).json()).data.policy.revisionId,newerPolicy.revisionId);
  await context.close();console.log(`PASS ${engine.name()} RSVP policy publication, exact local/UTC occurrence, precision, skipped time refusal, confirmation, lost-reply recovery after newer policy, stale refresh, denial/late cleanup, Bosnian390px, CSRF and permission boundaries`);
 }finally{await browser.close();}
}
