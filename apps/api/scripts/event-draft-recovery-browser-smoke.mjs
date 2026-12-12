import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_EVENT_DRAFT_BROWSER_BASE_URL??'http://localhost:4173';
const org='22222222-2222-4222-8222-222222222222';
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const context=await browser.newContext();
  const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:'ci-b@example.invalid',password:'CI-only-password-2026',organizationId:org}});assert.equal(login.status(),200,await login.text());
  const csrf=(await context.cookies()).find(c=>c.name==='__Host-eventor_csrf').value;
  const headers={origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()};
  assert.equal((await context.request.patch(base+'/api/me/preferences',{headers,data:{locale:'en'}})).status(),200);
  const page=await context.newPage();page.setDefaultTimeout(12000);
  await page.goto(base);await page.getByRole('button',{name:'Events',exact:true}).click();
  await page.getByRole('button',{name:'Create event',exact:true}).click();
  const form=page.locator('form.event-form');const title=`Draft recovery ${engine.name()} ${randomUUID()}`;
  await form.getByLabel('Event title',{exact:true}).fill(title);
  await form.getByLabel('Starts',{exact:true}).fill('2031-01-18T11:00');await form.getByLabel('Ends',{exact:true}).fill('2031-01-18T12:00');
  await form.getByLabel('Time zone',{exact:true}).fill('Europe/Sarajevo');
  let firstEvent,firstKey;let firstDone;const committed=new Promise(r=>firstDone=r);
  const eventPath=`/api/organizations/${org}/events`;
  await page.route('**'+eventPath,async route=>{
   if(route.request().method()!=='POST')return route.continue();
   const response=await route.fetch();assert.ok([200,201].includes(response.status()),await response.text());
   firstEvent=(await response.json()).data;firstKey=route.request().headers()['idempotency-key'];await route.abort('failed');firstDone();
  });
  await form.getByRole('button',{name:'Create draft',exact:true}).click();await committed;
  await page.getByRole('alert').last().waitFor();assert.equal(await form.getByLabel('Event title',{exact:true}).inputValue(),title);
  await page.unroute('**'+eventPath);
  const saved=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===eventPath);
  await form.getByRole('button',{name:'Create draft',exact:true}).click();const recovered=await saved;
  assert.ok([200,201].includes(recovered.status()),await recovered.text());assert.equal(recovered.request().headers()['idempotency-key'],firstKey);
  assert.equal((await recovered.json()).data.eventId,firstEvent.eventId);
  const row=page.getByRole('row').filter({hasText:title});await row.waitFor();assert.equal(await page.getByRole('row').filter({hasText:title}).count(),1);
  const list=await context.request.get(base+eventPath);assert.equal(list.status(),200);
  const matches=(await list.json()).data.filter(e=>e.title===title);assert.equal(matches.length,1);assert.equal(matches[0].status,'draft');assert.equal(matches[0].eventId,firstEvent.eventId);
  assert.equal(new Date(matches[0].startsAt).toISOString(),'2031-01-18T10:00:00.000Z');
  await row.getByRole('button',{name:'Sessions',exact:true}).click();
  const sessionForm=page.locator('form').filter({has:page.getByLabel('Session title',{exact:true})});
  const sessionTitle=`Synthetic session ${engine.name()}`;await sessionForm.getByLabel('Session title',{exact:true}).fill(sessionTitle);
  const sessionPath=eventPath+'/'+firstEvent.eventId+'/sessions';let firstSession,sessionKey,sessionDone;const sessionCommitted=new Promise(r=>sessionDone=r);
  await page.route('**'+sessionPath,async route=>{
   if(route.request().method()!=='POST')return route.continue();
   const response=await route.fetch();assert.ok([200,201].includes(response.status()),await response.text());
   firstSession=(await response.json()).data;sessionKey=route.request().headers()['idempotency-key'];await route.abort('failed');sessionDone();
  });
  await sessionForm.getByRole('button',{name:'Add session',exact:true}).click();await sessionCommitted;await page.getByRole('alert').last().waitFor();
  await page.unroute('**'+sessionPath);
  const sessionSaved=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===sessionPath);
  await sessionForm.getByRole('button',{name:'Add session',exact:true}).click();const sessionRecovered=await sessionSaved;
  assert.ok([200,201].includes(sessionRecovered.status()),await sessionRecovered.text());assert.equal(sessionRecovered.request().headers()['idempotency-key'],sessionKey);assert.equal((await sessionRecovered.json()).data.sessionId,firstSession.sessionId);
  await page.getByRole('cell',{name:sessionTitle,exact:true}).waitFor();
  const sessions=await context.request.get(base+sessionPath);assert.equal(sessions.status(),200);assert.equal((await sessions.json()).data.filter(s=>s.title===sessionTitle).length,1);
  // A current denial clears the loaded list and the in-memory private creation form.
  await page.getByRole('button',{name:'Create event',exact:true}).click();await form.getByLabel('Event title',{exact:true}).fill('Synthetic discarded private draft');
  await page.route('**'+eventPath,route=>route.request().method()==='GET'?route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({error:{status:403,code:'PERMISSION_DENIED',title:'Synthetic denial'}})}):route.continue());
  await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByRole('alert').last().waitFor();await form.waitFor({state:'hidden'});assert.equal(await page.getByRole('cell',{name:sessionTitle,exact:true}).count(),0);assert.equal(await row.count(),0);
  await page.unroute('**'+eventPath);
  await page.getByRole('button',{name:'Refresh',exact:true}).click();await row.waitFor();
  await page.getByRole('button',{name:'Create event',exact:true}).click();
  const savedLocale=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname.endsWith('/me/preferences')&&r.request().postDataJSON()?.locale==='bs-BA');
  await page.locator('.locale-picker select').selectOption('bs-BA');assert.equal((await savedLocale).status(),200);await page.waitForFunction(()=>document.documentElement.lang==='bs-BA');
  await page.setViewportSize({width:390,height:844});await form.getByText(/Ako se izgubi odgovor/).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await form.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/event-draft-${engine.name()}-bs390.png`});
  console.log(`PASS ${engine.name()} real event/session uncertain-reply recovery, one saved draft/session, current denial cleanup`);
 }finally{await browser.close();}
}
