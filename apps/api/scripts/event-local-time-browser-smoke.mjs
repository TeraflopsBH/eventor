import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_EVENT_TIME_BROWSER_BASE_URL??'http://localhost:4173';
const org='22222222-2222-4222-8222-222222222222',eventPath=`/api/organizations/${org}/events`;
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const context=await browser.newContext({timezoneId:'America/New_York'});
  const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:'ci-b@example.invalid',password:'CI-only-password-2026',organizationId:org}});assert.equal(login.status(),200,await login.text());
  const csrf=(await context.cookies()).find(c=>c.name==='__Host-eventor_csrf').value;
  const headers={origin:base,'x-csrf-token':csrf};
  assert.equal((await context.request.patch(base+'/api/me/preferences',{headers,data:{locale:'en'}})).status(),200);
  const page=await context.newPage();page.setDefaultTimeout(12000);let writes=0;
  page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname===eventPath)writes++;});
  await page.goto(base);await page.getByRole('button',{name:'Events',exact:true}).click();await page.getByRole('button',{name:'Create event',exact:true}).click();
  const form=page.locator('form.event-form'),title=`Exact event time ${engine.name()} ${"W".repeat(60)} ${randomUUID()}`;
  await form.getByLabel('Event title',{exact:true}).fill(title);await form.getByLabel('Time zone',{exact:true}).fill('Europe/Sarajevo');
  await form.getByLabel('Starts',{exact:true}).fill('2031-03-30T02:30');await form.getByLabel('Ends',{exact:true}).fill('2031-03-30T03:30');
  await form.getByRole('alert').waitFor();assert.equal(await form.getByLabel('Starts',{exact:true}).evaluate(e=>e.validity.customError),true);
  await form.getByRole('button',{name:'Create draft',exact:true}).click();assert.equal(writes,0);
  await form.getByLabel('Starts',{exact:true}).fill('2031-10-26T02:30');await form.getByLabel('Ends',{exact:true}).fill('2031-10-26T02:45');
  const startChoice=form.getByLabel('Occurrence for Starts',{exact:true}),endChoice=form.getByLabel('Occurrence for Ends',{exact:true});
  await startChoice.waitFor();assert.equal(await startChoice.inputValue(),'');assert.equal(await endChoice.inputValue(),'');
  await form.getByRole('button',{name:'Create draft',exact:true}).click();assert.equal(writes,0);assert.equal(await startChoice.evaluate(e=>e.validity.valueMissing),true);
  await startChoice.selectOption('2031-10-26T00:30:00.000Z');await form.getByLabel('Starts',{exact:true}).fill('2031-10-26T02:31');assert.equal(await startChoice.inputValue(),'');
  await form.getByLabel('Starts',{exact:true}).fill('2031-10-26T02:30');await startChoice.selectOption('2031-10-26T00:30:00.000Z');
  await form.getByLabel('Time zone',{exact:true}).fill('UTC');await startChoice.waitFor({state:'hidden'});
  await form.getByLabel('Time zone',{exact:true}).fill('Europe/Sarajevo');await startChoice.waitFor();assert.equal(await startChoice.inputValue(),'');
  await startChoice.selectOption('2031-10-26T00:30:00.000Z');await endChoice.selectOption('2031-10-26T01:45:00.000Z');
  const created=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===eventPath);
  await form.getByRole('button',{name:'Create draft',exact:true}).click();const response=await created;assert.equal(response.status(),201,await response.text());const event=(await response.json()).data;
  const list=await context.request.get(base+eventPath);assert.equal(list.status(),200);const saved=(await list.json()).data.find(e=>e.eventId===event.eventId);
  assert.equal(new Date(saved.startsAt).toISOString(),'2031-10-26T00:30:00.000Z');assert.equal(new Date(saved.endsAt).toISOString(),'2031-10-26T01:45:00.000Z');assert.equal(saved.status,'draft');
  const row=page.getByRole('row').filter({hasText:title});await row.getByRole('button',{name:'Sessions',exact:true}).click();
  const sessionForm=page.locator('form').filter({has:page.getByLabel('Session title',{exact:true})});
  await sessionForm.getByLabel('Session title',{exact:true}).fill('Synthetic precise session');
  await sessionForm.getByLabel('Starts (Europe/Sarajevo)',{exact:true}).fill('2031-10-26T02:40');await sessionForm.getByLabel('Ends (Europe/Sarajevo)',{exact:true}).fill('2031-10-26T02:44');
  await sessionForm.getByLabel('Occurrence for Starts (Europe/Sarajevo)',{exact:true}).selectOption('2031-10-26T01:40:00.000Z');await sessionForm.getByLabel('Occurrence for Ends (Europe/Sarajevo)',{exact:true}).selectOption('2031-10-26T01:44:00.000Z');
  const sessionPath=eventPath+'/'+event.eventId+'/sessions';const sessionSaved=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===sessionPath);
  await sessionForm.getByRole('button',{name:'Add session',exact:true}).click();const sessionResponse=await sessionSaved;assert.equal(sessionResponse.status(),201,await sessionResponse.text());const sessionId=(await sessionResponse.json()).data.sessionId;
  // Existing timestamps may have seconds: title-only editing must keep them exactly.
  const sessions=await context.request.get(base+sessionPath);assert.equal(sessions.status(),200);const session=(await sessions.json()).data.find(s=>s.sessionId===sessionId);
  const preciseStart='2031-10-26T01:40:23.456Z',preciseEnd='2031-10-26T01:44:45.678Z';
  const precise=await context.request.patch(base+sessionPath+'/'+sessionId,{headers:{...headers,'idempotency-key':randomUUID()},data:{title:session.title,startsAt:preciseStart,endsAt:preciseEnd,expectedDetailsRevision:session.detailsRevision}});assert.equal(precise.status(),200,await precise.text());
  const preciseRead=await context.request.get(base+sessionPath);assert.equal(preciseRead.status(),200);const recorded=(await preciseRead.json()).data.find(s=>s.sessionId===sessionId);
  assert.equal(new Date(recorded.startsAt).toISOString(),preciseStart);assert.equal(new Date(recorded.endsAt).toISOString(),preciseEnd);
  await page.getByRole('button',{name:'Refresh',exact:true}).click();const sessionRow=page.getByRole('row').filter({hasText:'Synthetic precise session'});await sessionRow.getByRole('button',{name:'Edit',exact:true}).click();
  assert.equal(await sessionForm.getByLabel('Occurrence for Starts (Europe/Sarajevo)',{exact:true}).inputValue(),recorded.startsAt);
  await sessionForm.getByLabel('Session title',{exact:true}).fill('Synthetic renamed precise session');
  const edited=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname===sessionPath+'/'+sessionId);
  await sessionForm.getByRole('button',{name:'Save',exact:true}).click();const editing=await edited;assert.equal(editing.status(),200,await editing.text());assert.equal(editing.request().postDataJSON().startsAt,recorded.startsAt);assert.equal(editing.request().postDataJSON().endsAt,recorded.endsAt);
  await page.getByRole('cell',{name:'Synthetic renamed precise session',exact:true}).waitFor();
  await page.getByRole('row').filter({hasText:'Synthetic renamed precise session'}).getByRole('button',{name:'Edit',exact:true}).click();
  await sessionForm.getByLabel('Occurrence for Starts (Europe/Sarajevo)',{exact:true}).selectOption('2031-10-26T00:40:00.000Z');
  const moved=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname===sessionPath+'/'+sessionId);
  await sessionForm.getByRole('button',{name:'Save',exact:true}).click();const movedResponse=await moved;assert.equal(movedResponse.status(),200,await movedResponse.text());assert.equal(movedResponse.request().postDataJSON().startsAt,'2031-10-26T00:40:00.000Z');assert.equal(movedResponse.request().postDataJSON().endsAt,recorded.endsAt);

  await page.getByRole('button',{name:'Create event',exact:true}).click();await form.getByLabel('Event title',{exact:true}).fill(title+' later');await form.getByLabel('Starts',{exact:true}).fill('2031-10-26T02:30');await form.getByLabel('Ends',{exact:true}).fill('2031-10-26T02:45');
  await startChoice.selectOption('2031-10-26T01:30:00.000Z');await endChoice.selectOption('2031-10-26T00:45:00.000Z');
  await form.getByRole('button',{name:'Create draft',exact:true}).click();await form.locator('.form-error').waitFor();assert.equal(writes,1);
  const localeSaved=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname.endsWith('/me/preferences')&&r.request().postDataJSON()?.locale==='bs-BA');
  await page.locator('.locale-picker select').selectOption('bs-BA');assert.equal((await localeSaved).status(),200);await page.waitForFunction(()=>document.documentElement.lang==='bs-BA');
  assert.equal(await startChoice.count(),0);const bsEnd=form.locator('select').last();await bsEnd.selectOption('2031-10-26T01:45:00.000Z');
  await form.locator('p').filter({hasText:/26\.10\.2031 01:30 UTC/}).waitFor();await page.setViewportSize({width:390,height:844});
  // Resize and locale acknowledgement precede Firefox's responsive paint.
  // Observe the same rendered frame whether captures are enabled or not.
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await form.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/event-time-${engine.name()}-bs390.png`});
  const layout=await page.evaluate(()=>({width:innerWidth,documentWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,scrollX,visibleOverflow:[...document.querySelectorAll('body *')].filter(e=>e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).overflowX==='visible').slice(-16).map(e=>({tag:e.tagName,class:e.className,client:e.clientWidth,scroll:e.scrollWidth,right:e.getBoundingClientRect().right})),overflow:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,12).map(e=>({tag:e.tagName,class:e.className,width:e.getBoundingClientRect().width}))}));if(layout.documentWidth>layout.width+1){
   const frames=[];for(let frame=0;frame<4;frame++){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));frames.push(await page.evaluate(()=>({width:innerWidth,clientWidth:document.documentElement.clientWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,scrollX})));}
   assert.fail(JSON.stringify({layout,frames}));
  }
  const table=page.locator('.event-management .table-scroll').first();await table.focus();await page.keyboard.press('ArrowRight');await page.waitForFunction(element=>element.scrollLeft>0,await table.elementHandle());
  const later=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===eventPath);await form.locator('button[type=submit]').click();const lateResponse=await later;assert.equal(lateResponse.status(),201,await lateResponse.text());assert.equal(lateResponse.request().postDataJSON().startsAt,'2031-10-26T01:30:00.000Z');assert.equal(lateResponse.request().postDataJSON().endsAt,'2031-10-26T01:45:00.000Z');assert.equal(writes,2);
  console.log(`PASS ${engine.name()} explicit repeated event/session times, skipped time refusal, changed-choice invalidation, chronological validation, recorded precision and Bosnian mobile preview in a different browser zone`);
 }finally{await browser.close();}
}
