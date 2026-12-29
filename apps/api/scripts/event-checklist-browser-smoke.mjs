import {waitForBrowserResponse} from './browser-response-wait.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const fixtures=JSON.parse(process.env.EVENTOR_CHECKLIST_BROWSER_FIXTURES),base=process.env.EVENTOR_CHECKLIST_BROWSER_BASE_URL??'http://localhost:4173';
for(const [index,engine]of [chromium,firefox].entries()){
 const f=fixtures[index],browser=await engine.launch(),contexts=[];let observedPage;
 const label='Synthetic complete checklist work '+index,oldNote='Prior synthetic assignee evidence '+index,newNote='Replacement synthetic evidence '+index;
 try{
  async function login(key){const context=await browser.newContext({viewport:{width:1280,height:900},timezoneId:'Europe/Sarajevo'});contexts.push(context);
   const response=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:f.actors[key].email,password:f.password,organizationId:f.org}});assert.equal(response.status(),200,'Actual synthetic checklist browser login failed');
   const csrf=(await context.cookies()).find(c=>c.name==='__Host-eventor_csrf')?.value;assert.ok(csrf);
   assert.equal((await context.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);
   return context;
  }
  async function open(context){const page=await context.newPage();observedPage=page;page.setDefaultTimeout(15000);await page.goto(base);await page.getByRole('button',{name:'Tasks',exact:true}).click();const panel=page.getByTestId('checklist-workspace');await panel.getByLabel('Event',{exact:true}).selectOption(f.eventId);await panel.getByRole('heading',{name:/Synthetic simple meeting/}).waitFor();return{page,panel};}
  const settled=panel=>panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
  const managerContext=await login('coordinator'),{page,panel}=await open(managerContext);observedPage=page;const errors=[];page.on('pageerror',e=>errors.push(e.message));
  assert.equal(await page.getByRole('button',{name:'Events',exact:true}).count(),0,'TaskAssign coordinator gained EventManage navigation');
  assert.equal(await page.getByRole('button',{name:'Guests',exact:true}).count(),0,'Checklist required a guest module');
  await panel.getByRole('button',{name:'Create task',exact:true}).focus();await page.keyboard.press('Enter');
  const editor=panel.locator('.task-editor');await editor.getByLabel('Task',{exact:true}).fill(label);await editor.getByLabel('Due time (optional)',{exact:true}).fill('2032-01-01T09:30');
  await editor.getByLabel('Assigned member',{exact:true}).selectOption(f.actors.performer.member);await editor.getByLabel('Reason',{exact:true}).fill('Synthetic reviewed meeting preparation');await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile task editor horizontal overflow');await page.setViewportSize({width:1280,height:900});
  let lost=false,lostDone,lostFailed;const lostReply=new Promise((resolve,reject)=>{lostDone=resolve;lostFailed=reject;});await page.route('**/checklist/commands',async route=>{try{const response=await route.fetch();if(!lost){assert.equal(response.status(),200);lost=true;await route.abort('failed');lostDone();}else await route.fulfill({response});}catch{lostFailed(Error('Synthetic lost-reply request did not complete'));await route.abort().catch(()=>{});}});
  await editor.getByRole('button',{name:'Create task',exact:true}).click();await Promise.race([lostReply,new Promise((_,reject)=>setTimeout(()=>reject(Error('Actual committed lost-reply interception was not observed')),15000))]);await panel.getByRole('button',{name:'Retry original submission',exact:true}).waitFor();assert.ok(lost);
  let data=(await(await managerContext.request.get(base+`/api/organizations/${f.org}/events/${f.eventId}/checklist`)).json()).data;
  assert.equal(data.tasks.filter(t=>t.label===label).length,1,'Aborted reply did not contain a real committed creation');
  await panel.getByRole('button',{name:'Retry original submission',exact:true}).click();await panel.locator('[data-checklist-detail]').getByRole('heading',{name:label,exact:true}).waitFor();await page.unroute('**/checklist/commands');
  assert.equal(await panel.locator('.history li').count(),1,'Retry duplicated task history');
  assert.equal(await panel.locator('.progress').count(),0,'Coordinator acquired performer authority');
  const performerContext=await login('performer'),performerView=await open(performerContext),performer=performerView.page,work=performerView.panel;
  await work.getByRole('button',{name:label,exact:true}).click();assert.equal(await work.getByRole('button',{name:'Create task',exact:true}).count(),0);
  async function progress(p,button,note){const form=p.locator('.progress');await form.getByLabel('Reason',{exact:true}).fill('Synthetic explicit '+button);await form.getByLabel('Evidence note (optional plain text)',{exact:true}).fill(note??'');await form.getByRole('button',{name:button,exact:true}).click();await p.getByRole('status').filter({hasText:'Task action recorded.'}).waitFor();await settled(p);}
  await progress(work,'Acknowledge assignment');await progress(work,'Start work',oldNote);await progress(work,'Record a blocker',oldNote);await progress(work,'Resume work',oldNote);
  await panel.getByRole('button',{name:'Refresh',exact:true}).click();await panel.getByRole('button',{name:'Edit active task',exact:true}).click();
  await editor.getByLabel('Assigned member',{exact:true}).selectOption(f.actors.replacement.member);await editor.getByRole('checkbox').check();await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile reassignment acknowledgement horizontal overflow');await page.setViewportSize({width:1280,height:900});await editor.getByLabel('Reason',{exact:true}).fill('Synthetic explicitly reviewed replacement');await editor.getByRole('button',{name:'Save changes',exact:true}).click();
  await panel.locator('[data-checklist-detail]').getByText('Synthetic checklist replacement',{exact:true}).waitFor();
  await work.getByRole('button',{name:'Refresh',exact:true}).click();await work.getByRole('alert').filter({hasText:'Access changed.'}).waitFor();assert.ok(!(await work.innerText()).includes(label),'Former assignee retained private task');
  const replacementContext=await login('replacement'),replacementView=await open(replacementContext),replacement=replacementView.panel;
  await replacement.getByRole('button',{name:label,exact:true}).click();await settled(replacement);await replacement.locator('[data-checklist-detail]').getByRole('heading',{name:label,exact:true}).waitFor();assert.equal(await replacement.locator('.history li').count(),1);assert.ok(!(await replacement.innerText()).includes(oldNote),'Earlier assignment evidence leaked to replacement');
  await progress(replacement,'Acknowledge assignment');await progress(replacement,'Start work',newNote);await progress(replacement,'Complete task',newNote);
  assert.equal(await replacement.locator('.history li').count(),4);assert.ok(!(await replacement.innerText()).includes(oldNote));
  await panel.getByRole('button',{name:'Refresh',exact:true}).click();await panel.getByText(oldNote,{exact:true}).first().waitFor();assert.equal(await panel.locator('.history li').count(),9,'Coordinator lost earlier attributed history');
  await page.reload();await panel.getByRole('button',{name:label,exact:true}).click();await settled(panel);await panel.locator('[data-checklist-detail]').getByRole('heading',{name:label,exact:true}).waitFor();assert.equal(await panel.locator('.history li').count(),9,'Independent refresh lost recorded task history');
  const cancelLabel='Synthetic cancelled reminder '+index;await panel.getByRole('button',{name:'Create task',exact:true}).click();await editor.getByLabel('Task',{exact:true}).fill(cancelLabel);await editor.getByLabel('Reason',{exact:true}).fill('Synthetic unassigned reminder');await editor.getByRole('button',{name:'Create task',exact:true}).click();
  const detail=panel.locator('[data-checklist-detail]');await detail.getByLabel('Cancellation reason',{exact:true}).fill('Synthetic reminder no longer needed');page.once('dialog',d=>d.accept());await detail.getByRole('button',{name:'Cancel active task',exact:true}).click();await detail.getByText('Task cancelled',{exact:false}).first().waitFor();
  data=(await(await managerContext.request.get(base+`/api/organizations/${f.org}/events/${f.eventId}/checklist`)).json()).data;assert.equal(data.tasks.length,2);assert.equal(data.eventStatus,'draft','Completing work changed event lifecycle');assert.equal(data.tasks.find(t=>t.label===label).status,'completed');assert.equal(data.tasks.find(t=>t.label===cancelLabel).status,'cancelled');
  // Deliver a real successful private snapshot after actual logout, rather
  // than assuming an aborted client request proves late-reply cleanup.
  const lateContext=await login('coordinator'),late=await lateContext.newPage();late.setDefaultTimeout(15000);let release,arrived,delivered;
  const ready=new Promise(r=>{arrived=r;}),held=new Promise(r=>{release=r;}),done=new Promise(r=>{delivered=r;});
  await late.route('**/checklist?offset=0',async route=>{const response=await route.fetch();assert.equal(response.status(),200);assert.ok((await response.text()).includes(label));arrived();await held;await route.fulfill({response});delivered();});
  await late.goto(base);await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Actual held checklist snapshot never arrived')),15000))]);
  await late.getByRole('button',{name:'Sign out',exact:true}).click();await late.locator('form.login-panel').waitFor();release();await done;await late.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.ok(!(await late.locator('body').innerText()).includes(label),'Late200 restored private task after logout');
  await page.setViewportSize({width:390,height:844});const localeSaved=page.waitForResponse(r=>r.url().endsWith('/api/me/preferences')&&r.request().method()==='PATCH'&&r.status()===200);await page.locator('.locale-picker select').selectOption('bs-BA');await localeSaved;
  await page.reload();assert.equal(await page.locator('.locale-picker select').inputValue(),'bs-BA');await page.getByRole('button',{name:'Zadaci',exact:true}).click();await panel.getByRole('button',{name:label,exact:true}).click();await settled(panel);await panel.locator('[data-checklist-detail]').getByRole('heading',{name:label,exact:true}).waitFor();observedPage=page;await panel.getByText('01.01.2032 09:30',{exact:true}).first().waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Bosnian390 checklist horizontal overflow');
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR){await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/checklist-${engine.name()}.png`,fullPage:true});await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/checklist-${engine.name()}-viewport.png`});}
  // Finish the actual selected-task read before deliberately revoking.
  // A date in the task list alone does not prove the detail read completed.
  // Fixed synthetic control marker; no application endpoint grants/revokes.
  console.log('CHECKLIST_FIXTURE_REVOKE '+index);
  await waitForBrowserResponse(page,`/api/organizations/${f.org}/events/${f.eventId}/checklist`,response=>response.status()===403);
  await panel.getByRole('button',{name:'Osvježi',exact:true}).click();await panel.getByRole('alert').filter({hasText:'Pristup je promijenjen.'}).waitFor();assert.ok(!(await panel.innerText()).includes(label),'Revoked coordinator retained private tasks');
  assert.deepEqual(errors,[]);
  console.log('PASS '+engine.name()+' complete built ordinary checklist: no guest setup, separate coordinator/performer, actual lost-response retry, acknowledgement/progress/block/resume/reassignment-reset/replacement completion, private epoch history, reasoned cancellation, independent resume, unchanged event lifecycle, Bosnian390/date/refresh, actual authority erasure and delivered late200 after logout');
 }catch(e){if(observedPage)console.error('Synthetic checklist browser failure state:',(await observedPage.locator('body').innerText()).slice(0,12000));throw e;}
 finally{for(const context of contexts)await context.close();await browser.close();}
}
