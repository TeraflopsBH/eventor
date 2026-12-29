import {waitForBrowserResponse} from './browser-response-wait.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const fixtures=JSON.parse(process.env.EVENTOR_TIMETABLE_BROWSER_FIXTURES),base=process.env.EVENTOR_TIMETABLE_BROWSER_BASE_URL??'http://localhost:4173';
for(const [index,engine]of [chromium,firefox].entries()){
 const f=fixtures[index],browser=await engine.launch(),contexts=[];let observedPage;
 try{
  async function login(key){const c=await browser.newContext({viewport:{width:1280,height:900},timezoneId:'Europe/Sarajevo'});contexts.push(c);
   const r=await c.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:f.actors[key].email,password:f.password,organizationId:f.org}});assert.equal(r.status(),200);
   const csrf=(await c.cookies()).find(c=>c.name==='__Host-eventor_csrf')?.value;assert.ok(csrf);
   assert.equal((await c.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);return c;
  }
  async function open(c){const page=await c.newPage();observedPage=page;page.setDefaultTimeout(15000);await page.goto(base);await page.getByRole('button',{name:'Tasks',exact:true}).click();
   const panel=page.getByTestId('checklist-workspace');await panel.getByLabel('Event',{exact:true}).selectOption(f.eventId);await panel.getByRole('heading',{name:/Synthetic simple meeting/}).waitFor();return{page,panel};
  }
  const settled=panel=>panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
  const manager=await login('coordinator'),{page,panel}=await open(manager),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const timetable=panel.locator('[data-timetable]'),root='/api/organizations/'+f.org+'/events/'+f.eventId;
  await settled(panel);await settled(timetable);await timetable.getByRole('button',{name:'Timeline',exact:true}).focus();await page.keyboard.press('Enter');
  assert.equal((await(await manager.request.get(base+root+'/timetable')).json()).data.headVersion,0,'Opening timeline saved a revision');
  await timetable.getByLabel('Task',{exact:true}).selectOption(f.tasks[0]);await timetable.getByRole('button',{name:'Add a window',exact:true}).click();
  await timetable.getByLabel('Planned start',{exact:true}).fill('2032-01-01T09:00');await timetable.getByLabel('Planned end',{exact:true}).fill('2032-01-01T09:00');
  await timetable.getByLabel('Reason for this revision',{exact:true}).fill('Synthetic saved zero-duration briefing');
  let lost=false,firstBody,firstKey,done,fail;const lostReply=new Promise((r,j)=>{done=r;fail=j;});
  await page.route('**/production-plan/commands',async route=>{try{const response=await route.fetch();assert.equal(response.status(),200);
   if(!lost){firstBody=route.request().postData();firstKey=route.request().headers()['idempotency-key'];lost=true;await route.abort('failed');done();}
   else{assert.equal(route.request().postData(),firstBody);assert.equal(route.request().headers()['idempotency-key'],firstKey);await route.fulfill({response});}
  }catch(e){fail(e);await route.abort().catch(()=>{});}});
  await timetable.getByRole('button',{name:'Save new draft',exact:true}).click();await Promise.race([lostReply,new Promise((_,reject)=>setTimeout(()=>reject(Error('Actual committed lost timetable reply not observed')),15000))]);
  assert.equal(await panel.getByRole('button',{name:'Create task',exact:true}).isEnabled(),false,'Uncertain timetable writes must retain the parent interaction boundary');
  await timetable.getByRole('button',{name:'Retry original timetable submission',exact:true}).click();await timetable.locator('[data-timetable-receipt]').waitFor();await settled(timetable);await page.unroute('**/production-plan/commands');
  let ctx=(await(await manager.request.get(base+root+'/timetable')).json()).data;assert.equal(ctx.headVersion,1);assert.equal(Date.parse(ctx.revision.windows[0].startsAt),Date.parse('2032-01-01T08:00:00Z'));
  assert.equal(await timetable.getByRole('button',{name:'Record reviewed revision',exact:true}).isEnabled(),false);
  await timetable.getByLabel('Reason for this revision',{exact:true}).fill('Synthetic explicit review including unplanned cleanup');
  await timetable.getByLabel('I reviewed the tasks left without windows.',{exact:true}).check();await timetable.getByLabel('I reviewed these exact windows, sources and unplanned work.',{exact:true}).check();
  await timetable.getByRole('button',{name:'Record reviewed revision',exact:true}).click();await settled(timetable);await timetable.getByLabel('I authorize publication of this exact reviewed timetable.',{exact:true}).waitFor();
  await timetable.getByLabel('Reason for this revision',{exact:true}).fill('Synthetic explicitly authorized publication');await timetable.getByLabel('I authorize publication of this exact reviewed timetable.',{exact:true}).check();
  await timetable.getByRole('button',{name:'Publish reviewed timetable',exact:true}).click();await settled(timetable);await timetable.getByRole('heading',{name:'Revision 3 · Published',exact:true}).waitFor();
  const worker=await login('performer'),workerView=await open(worker);observedPage=page;
  await workerView.panel.getByRole('button',{name:'Synthetic briefing',exact:true}).click();const own=workerView.panel.locator('[data-task-timetable]');await own.getByText(/01\/01\/2032|Jan 1, 2032|1 Jan 2032/).waitFor();
  assert.equal(await workerView.panel.locator('[data-timetable]').count(),0,'Performer saw private timetable');
  const projection=(await(await worker.request.get(base+root+'/checklist/tasks/'+f.tasks[0]+'/timetable')).json()).data;
  assert.deepEqual(Object.keys(projection).sort(),['label','publishedWindow','taskId']);assert.equal(projection.publishedWindow.version,3);
  const progress=workerView.panel.locator('form.progress');await progress.getByLabel('Reason',{exact:true}).fill('Synthetic current performer acknowledgement');await progress.getByRole('button',{name:'Acknowledge assignment',exact:true}).click();await settled(workerView.panel);
  await progress.getByLabel('Reason',{exact:true}).fill('Synthetic actual work independent of timetable');await progress.getByRole('button',{name:'Start work',exact:true}).click();await settled(workerView.panel);
  await timetable.getByRole('button',{name:'Refresh timetable',exact:true}).click();await settled(timetable);ctx=(await(await manager.request.get(base+root+'/timetable')).json()).data;assert.equal(ctx.sourceChanged,false);
  await timetable.getByLabel('Planned end',{exact:true}).fill('2032-01-01T09:20');await timetable.getByLabel('Reason for this revision',{exact:true}).fill('Synthetic new working duration');await timetable.getByRole('button',{name:'Save new draft',exact:true}).click();await settled(timetable);
  await own.getByRole('button',{name:'Refresh timetable',exact:true}).click();assert.equal((await(await worker.request.get(base+root+'/checklist/tasks/'+f.tasks[0]+'/timetable')).json()).data.publishedWindow.version,3);
  await timetable.getByLabel('Reason for this revision',{exact:true}).fill('Synthetic new revision current-source review');await timetable.getByLabel('I reviewed the tasks left without windows.',{exact:true}).check();await timetable.getByLabel('I reviewed these exact windows, sources and unplanned work.',{exact:true}).check();await timetable.getByRole('button',{name:'Record reviewed revision',exact:true}).click();await settled(timetable);
  await timetable.getByLabel('Reason for this revision',{exact:true}).fill('Synthetic superseding published baseline');await timetable.getByLabel('I authorize publication of this exact reviewed timetable.',{exact:true}).check();await timetable.getByRole('button',{name:'Publish reviewed timetable',exact:true}).click();await settled(timetable);await timetable.getByRole('heading',{name:'Revision 6 · Published',exact:true}).waitFor();
  assert.equal((await(await worker.request.get(base+root+'/checklist/tasks/'+f.tasks[0]+'/timetable')).json()).data.publishedWindow.version,6);
  assert.equal((await(await manager.request.get(base+root+'/timetable?version=3')).json()).data.revision.superseded,true);
  await timetable.getByRole('button',{name:'Revision 3 · Published (Superseded)',exact:true}).click();await settled(timetable);await timetable.getByRole('heading',{name:'Revision 3 · Published (Superseded)',exact:true}).waitFor();
  assert.equal(await timetable.getByRole('button',{name:'Save new draft',exact:true}).count(),0);await timetable.getByRole('button',{name:'Latest working revision',exact:true}).click();await settled(timetable);
  // Keep the native beforeunload test on a separate page: pinned Playwright's
  // close(runBeforeUnload) marks that client Page as closed for future routing.
  const guard=await open(manager),guardPlan=guard.panel.locator('[data-timetable]');await settled(guard.panel);await settled(guardPlan);await guardPlan.getByRole('button',{name:'Timeline',exact:true}).click();await guardPlan.getByLabel('Reason for this revision',{exact:true}).fill('Synthetic unsaved private timetable preparation');
  let shown;const native=new Promise(r=>{shown=r;});guard.page.once('dialog',async d=>{assert.equal(d.type(),'beforeunload');await d.dismiss();shown();});await guard.page.close({runBeforeUnload:true});await Promise.race([native,new Promise((_,reject)=>setTimeout(()=>reject(Error('Native timetable leave guard not observed')),5000))]);assert.equal(guard.page.isClosed(),false);
  const lateContext=await login('coordinator'),late=await lateContext.newPage();late.setDefaultTimeout(15000);let release,arrive,deliver;
  const held=new Promise(r=>{release=r;}),arrived=new Promise(r=>{arrive=r;}),delivered=new Promise(r=>{deliver=r;});
  await late.route('**/production-plan?**',async route=>{const r=await route.fetch();assert.equal(r.status(),200);assert.ok((await r.text()).includes('Synthetic briefing'));arrive();await held;await route.fulfill({response:r});deliver();});
  await late.goto(base);await late.getByRole('button',{name:'Tasks',exact:true}).click();await Promise.race([arrived,new Promise((_,reject)=>setTimeout(()=>reject(Error('Real held timetable projection never arrived')),15000))]);
  await late.getByRole('button',{name:'Sign out',exact:true}).click();await late.locator('form.login-panel').waitFor();release();await delivered;await late.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.equal(await late.locator('[data-timetable]').count(),0);assert.ok(!(await late.locator('body').innerText()).includes('Synthetic briefing'));
  observedPage=page;await page.setViewportSize({width:390,height:844});const localeSaved=page.waitForResponse(r=>r.url().endsWith('/api/me/preferences')&&r.request().method()==='PATCH'&&r.status()===200);await page.locator('.locale-picker select').selectOption('bs-BA');await localeSaved;await page.reload();assert.equal(await page.locator('.locale-picker select').inputValue(),'bs-BA');
  await page.getByRole('button',{name:'Zadaci',exact:true}).click();await panel.getByLabel('Događaj',{exact:true}).selectOption(f.eventId);await settled(panel);await settled(timetable);await timetable.getByRole('button',{name:'Vremenski prikaz',exact:true}).click();await timetable.locator('[data-timetable-timeline]').getByText('01.01.2032 09:00 — 01.01.2032 09:20',{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Bosnian390 timetable overflow');if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/timetable-'+engine.name()+'.png',fullPage:true});
  console.log('TIMETABLE_FIXTURE_REVOKE '+index);await waitForBrowserResponse(page,root+'/timetable',async r=>r.ok()&&(await r.json()).data.canManage===false);await timetable.getByRole('button',{name:'Osvježi satnicu',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-timetable]'));
  assert.deepEqual(errors,[]);console.log('PASS '+engine.name()+' built timetable draft/review/publication, lost committed reply/exact retry, minimal assigned staff windows and actual work, new supersession/history, native guard, real late200 after logout, Bosnian390/date/refresh and current source revocation erasure');
 }catch(e){if(observedPage&&!observedPage.isClosed()){if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await observedPage.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/timetable-failure-'+engine.name()+'.png',fullPage:true});console.error('Synthetic timetable browser failure state:',(await observedPage.locator('body').innerText()).slice(0,10000));}throw e;}
 finally{for(const c of contexts)await c.close();await browser.close();}
}
