import {waitForBrowserResponse} from './browser-response-wait.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const fixtures=JSON.parse(process.env.EVENTOR_TASK_ACCESS_BROWSER_FIXTURES),base=process.env.EVENTOR_TASK_ACCESS_BROWSER_BASE_URL??'http://localhost:4173';
for(const [index,engine]of [chromium,firefox].entries()){
 const f=fixtures[index],browser=await engine.launch(),contexts=[];let observedPage;
 const label='Synthetic task-only colleague work '+index;
 try{
  async function login(key){const c=await browser.newContext({viewport:{width:1280,height:900},timezoneId:'Europe/Sarajevo'});contexts.push(c);
   const r=await c.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:f.actors[key].email,password:f.password,organizationId:f.org}});assert.equal(r.status(),200);
   const csrf=(await c.cookies()).find(c=>c.name==='__Host-eventor_csrf')?.value;assert.ok(csrf);
   assert.equal((await c.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);return c;}
  async function open(c){const page=await c.newPage();observedPage=page;page.setDefaultTimeout(15000);await page.goto(base);await page.getByRole('button',{name:'Tasks',exact:true}).click();
   const panel=page.getByTestId('checklist-workspace');await panel.getByLabel('Event',{exact:true}).selectOption(f.eventId);await panel.getByRole('heading',{name:/Synthetic simple meeting/}).waitFor();return{page,panel};}
  const settled=panel=>panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
  // A task coordinator without event.manage must be able to use the ordinary
  // checklist while an unrelated read-only timetable capability reply is held.
  // The response is real and cannot finish until AFTER keyboard task creation.
  const readContext=await login('coordinator'),readPage=await readContext.newPage();readPage.setDefaultTimeout(15000);
  let releaseRead,readArrived,readDelivered;
  const readHold=new Promise(r=>{releaseRead=r;}),arrivedRead=new Promise(r=>{readArrived=r;}),deliveredRead=new Promise(r=>{readDelivered=r;});
  await readPage.route('**/production-plan?**',async route=>{const response=await route.fetch();assert.equal(response.status(),200);assert.deepEqual((await response.json()).data,{canManage:false});readArrived();await readHold;await route.fulfill({response});readDelivered();});
  try{
   await readPage.goto(base);await readPage.getByRole('button',{name:'Tasks',exact:true}).click();
   await Promise.race([arrivedRead,new Promise((_,reject)=>setTimeout(()=>reject(Error('Real timetable capability read was not observed')),15000))]);
   const heldPanel=readPage.getByTestId('checklist-workspace'),create=heldPanel.getByRole('button',{name:'Create task',exact:true});
   assert.equal(await create.isEnabled(),true,'An unrelated read-only timetable request disabled ordinary task creation');
   await create.focus();await readPage.keyboard.press('Enter');await heldPanel.locator('.task-editor').getByLabel('Task',{exact:true}).fill('Synthetic task preparation while timetable capability read is held');
   releaseRead();await deliveredRead;assert.equal(await heldPanel.locator('.task-editor').getByLabel('Task',{exact:true}).inputValue(),'Synthetic task preparation while timetable capability read is held');
  }finally{releaseRead();await readContext.close();}
  console.log('PASS '+engine.name()+' actual held read-only timetable capability reply leaves keyboard task preparation available and preserves entered values');
  const manager=await login('coordinator'),{page,panel}=await open(manager),errors=[];page.on('pageerror',e=>errors.push(e.message));
  // Keyboard focus has no Playwright enabled-state auto-wait. Await the
  // canonical control's normal actionable state before sending the key.
  await panel.getByRole('button',{name:'Create task',exact:true}).and(panel.locator('button:enabled')).focus();await page.keyboard.press('Enter');
  const editor=panel.locator('.task-editor');await editor.getByLabel('Task',{exact:true}).fill(label);await editor.getByLabel('Reason',{exact:true}).fill('Synthetic independently created unassigned task');await editor.getByRole('button',{name:'Create task',exact:true}).click();
  const access=panel.locator('[data-task-access]');await access.getByRole('heading',{name:'Task-only access',exact:true}).waitFor();await settled(access);
  let selected=(await(await manager.request.get(base+'/api/organizations/'+f.org+'/events/'+f.eventId+'/checklist')).json()).data.tasks.find(t=>t.label===label);assert.equal(selected.assigneeMembershipId,null);
  const root='/api/organizations/'+f.org+'/events/'+f.eventId+'/checklist',accessUrl=root+'/tasks/'+selected.taskId+'/access';
  const other=await manager.request.post(base+root+'/commands',{headers:{origin:base,'x-csrf-token':(await manager.cookies()).find(c=>c.name==='__Host-eventor_csrf').value,'idempotency-key':randomUUID()},data:{commandId:randomUUID(),action:'create',taskId:null,details:{label:'Synthetic unrelated task '+index,dueAt:null,assigneeMembershipId:null,reason:'Synthetic scope control'}}});assert.equal(other.status(),200);const unrelated=(await other.json()).data.taskId;
  await access.getByLabel('Colleague',{exact:true}).selectOption(f.actors.performer.member);
  await access.getByLabel('Access ends (optional)',{exact:true}).fill('2031-01-01T10:00');
  await access.getByLabel('Reason for access change',{exact:true}).fill('Synthetic explicit task-only access');
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Task access mobile preparation overflow');await page.setViewportSize({width:1280,height:900});
  await access.getByRole('button',{name:'Review task-only access',exact:true}).click();await access.locator('[data-task-access-review]').waitFor();
  assert.equal(await access.getByRole('button',{name:'Grant task-only access',exact:true}).isEnabled(),false,'Review was not explicitly acknowledged');await access.getByRole('checkbox').check();
  let lost=false,done,failed,firstBody,firstKey;const intercepted=new Promise((resolve,reject)=>{done=resolve;failed=reject;});
  await page.route('**/access/commands',async route=>{try{const response=await route.fetch();assert.equal(response.status(),200);
   if(!lost){firstBody=route.request().postData();firstKey=route.request().headers()['idempotency-key'];lost=true;await route.abort('failed');done();}
   else{assert.equal(route.request().postData(),firstBody);assert.equal(route.request().headers()['idempotency-key'],firstKey);await route.fulfill({response});}
  }catch(e){failed(e);await route.abort().catch(()=>{});}});
  await access.getByRole('button',{name:'Grant task-only access',exact:true}).click();await Promise.race([intercepted,new Promise((_,reject)=>setTimeout(()=>reject(Error('Committed lost access reply was not intercepted')),15000))]);
  await access.getByRole('button',{name:'Retry original access submission',exact:true}).waitFor();await access.getByRole('button',{name:'Retry original access submission',exact:true}).waitFor();await access.getByRole('button',{name:'Retry original access submission',exact:true}).click();await access.locator('[data-task-access-receipt]').waitFor();await settled(access);await page.unroute('**/access/commands');
  let sources=(await(await manager.request.get(base+accessUrl)).json()).data.sources;assert.equal(sources.length,1);const firstGrant=sources[0].grantId;assert.equal(Date.parse(sources[0].expiresAt),Date.parse('2031-01-01T09:00:00Z'),'Event-local expiry was not preserved');
  const target=await login('performer');assert.equal((await target.request.get(base+root+'/tasks/'+selected.taskId)).status(),404,'Access grant assigned task');
  selected=(await(await manager.request.get(base+root)).json()).data.tasks.find(t=>t.taskId===selected.taskId);assert.equal(selected.assigneeMembershipId,null);
  async function assign(member){await panel.locator('[data-checklist-detail]').getByRole('button',{name:'Edit active task',exact:true}).click();await editor.getByLabel('Assigned member',{exact:true}).selectOption(member);await editor.getByLabel('Reason',{exact:true}).fill('Synthetic separate assignment after access');await editor.getByRole('checkbox').check();await editor.getByRole('button',{name:'Save changes',exact:true}).click();await settled(panel);await access.getByRole('heading',{name:'Task-only access',exact:true}).waitFor();await settled(access);}
  await assign(f.actors.performer.member);
  const colleague=await open(target);await colleague.panel.getByRole('button',{name:label,exact:true}).click();await settled(colleague.panel);
  async function progress(view,action){const form=view.panel.locator('form.progress');await form.getByLabel('Reason',{exact:true}).fill('Synthetic explicit colleague '+action);await form.getByRole('button',{name:action,exact:true}).click();await settled(view.panel);await view.panel.locator('[data-checklist-detail]').getByRole('heading',{name:label,exact:true}).waitFor();}
  await progress(colleague,'Acknowledge assignment');await progress(colleague,'Start work');
  assert.equal((await target.request.get(base+root+'/tasks/'+unrelated)).status(),403,'Task-only performer received unrelated task');
  await panel.getByRole('button',{name:'Refresh',exact:true}).click();await settled(panel);await access.getByRole('heading',{name:'Task-only access',exact:true}).waitFor();await settled(access);
  async function revoke(id,hasOther){const list=access.locator('li').filter({hasText:id===firstGrant?f.actors.performer.name:f.actors.replacement.name});await list.getByRole('button',{name:'Revoke this access source',exact:true}).click();await access.getByLabel('Reason for access change',{exact:true}).fill('Synthetic source-specific revocation');await access.getByRole('button',{name:'Review task-only access',exact:true}).click();await access.locator('[data-task-access-review]').waitFor();
   if(hasOther)await access.getByText(/another current task-permission source/).waitFor();
   await access.getByRole('checkbox').check();await access.locator('[data-task-access-review]').getByRole('button',{name:'Revoke this access source',exact:true}).click();await access.locator('[data-task-access-receipt]').waitFor();await settled(access);}
  await revoke(firstGrant,false);assert.equal((await target.request.get(base+root+'/tasks/'+selected.taskId)).status(),403);
  await colleague.panel.getByRole('button',{name:'Refresh',exact:true}).click();await colleague.panel.getByRole('alert').filter({hasText:'Access changed.'}).waitFor();assert.ok(!(await colleague.panel.innerText()).includes(label),'Revoked performer retained task details');
  await access.getByLabel('Colleague',{exact:true}).selectOption(f.actors.replacement.member);await access.getByLabel('Reason for access change',{exact:true}).fill('Synthetic additional independent task access');await access.getByRole('button',{name:'Review task-only access',exact:true}).click();await access.getByText(/another current task-permission source/).waitFor();await access.getByRole('checkbox').check();await access.getByRole('button',{name:'Grant task-only access',exact:true}).click();await access.locator('[data-task-access-receipt]').waitFor();await settled(access);
  sources=(await(await manager.request.get(base+accessUrl)).json()).data.sources;assert.equal(sources.length,2);const secondGrant=sources.find(s=>s.membershipId===f.actors.replacement.member).grantId;
  await assign(f.actors.replacement.member);
  const replacement=await open(await login('replacement'));await replacement.panel.getByRole('button',{name:label,exact:true}).click();await settled(replacement.panel);await progress(replacement,'Acknowledge assignment');await progress(replacement,'Start work');
  await panel.getByRole('button',{name:'Refresh',exact:true}).click();await settled(panel);await access.getByRole('heading',{name:'Task-only access',exact:true}).waitFor();await settled(access);await revoke(secondGrant,true);
  await progress(replacement,'Complete task');await panel.getByRole('button',{name:'Refresh',exact:true}).click();await settled(panel);await access.getByRole('heading',{name:'Task-only access',exact:true}).waitFor();await settled(access);
  const final=(await(await manager.request.get(base+root+'/tasks/'+selected.taskId)).json()).data;assert.equal(final.task.status,'completed');assert.equal(final.history.length,8,'Access-source changes rewrote task history');
  assert.equal(await access.getByRole('button',{name:'Grant task-only access',exact:true}).count(),0);assert.equal((await(await manager.request.get(base+root)).json()).data.eventStatus,'draft');
  // Use a separate page for the native close guard. Playwright1.56.1
  // permanently marks closeWasCalled and stalls routed requests on a page
  // even when beforeunload is dismissed; do not reuse it for lost-reply retry.
  const guardView=await open(await login('coordinator'));await guardView.panel.getByRole('button',{name:'Synthetic unrelated task '+index,exact:true}).click();
  const guardAccess=guardView.panel.locator('[data-task-access]');await settled(guardAccess);
  await guardAccess.getByLabel('Colleague',{exact:true}).selectOption(f.actors.performer.member);await guardAccess.getByLabel('Reason for access change',{exact:true}).fill('Synthetic private unsaved access preparation');
  let guardShown;const nativeGuard=new Promise(resolve=>{guardShown=resolve;});guardView.page.once('dialog',async d=>{assert.equal(d.type(),'beforeunload');await d.dismiss();guardShown();});
  await guardView.page.close({runBeforeUnload:true});await Promise.race([nativeGuard,new Promise((_,reject)=>setTimeout(()=>reject(Error('Actual native task-access leave guard was not observed')),5000))]);
  assert.equal(guardView.page.isClosed(),false);assert.equal(await guardAccess.getByLabel('Reason for access change',{exact:true}).inputValue(),'Synthetic private unsaved access preparation');
  const lateContext=await login('coordinator'),late=await lateContext.newPage();late.setDefaultTimeout(15000);let release,arrive,deliver;const held=new Promise(r=>{release=r;}),arrived=new Promise(r=>{arrive=r;}),delivered=new Promise(r=>{deliver=r;});
  await late.route('**/access?**',async route=>{const r=await route.fetch();assert.equal(r.status(),200);assert.ok((await r.text()).includes(f.actors.performer.name));arrive();await held;await route.fulfill({response:r});deliver();});
  await late.goto(base);await late.getByRole('button',{name:'Tasks',exact:true}).click();const lp=late.getByTestId('checklist-workspace');await lp.getByLabel('Event',{exact:true}).selectOption(f.eventId);await lp.getByRole('button',{name:label,exact:true}).click();await Promise.race([arrived,new Promise((_,reject)=>setTimeout(()=>reject(Error('Real held access projection never arrived')),15000))]);
  await late.getByRole('button',{name:'Sign out',exact:true}).click();await late.locator('form.login-panel').waitFor();release();await delivered;await late.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.equal(await late.locator('[data-task-access]').count(),0);assert.ok(!(await late.locator('body').innerText()).includes(label));
  observedPage=page;await page.setViewportSize({width:390,height:844});const localeSaved=page.waitForResponse(r=>r.url().endsWith('/api/me/preferences')&&r.request().method()==='PATCH'&&r.status()===200);await page.locator('.locale-picker select').selectOption('bs-BA');await localeSaved;
  await page.reload();assert.equal(await page.locator('.locale-picker select').inputValue(),'bs-BA');await page.getByRole('button',{name:'Zadaci',exact:true}).click();await panel.getByLabel('Događaj',{exact:true}).selectOption(f.eventId);await panel.getByRole('button',{name:label,exact:true}).click();await access.getByRole('heading',{name:'Pristup samo ovom zadatku',exact:true}).waitFor();await settled(access);await access.locator('li').filter({hasText:f.actors.performer.name}).filter({hasText:'01.01.2031 10:00'}).waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Bosnian390 task-access overflow');
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR){await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/task-access-'+engine.name()+'.png',fullPage:true});await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/task-access-'+engine.name()+'-viewport.png'});}
  // Prove the authenticated response first, within the normal transport budget.
  // The short asynchronous-false control then measures predicate polling only;
  // a transport timeout must never count as its expected rejection.
  const observedResponse=await page.request.get(new URL(accessUrl,page.url()).href,{timeout:15000});
  try{
   assert.equal(observedResponse.status(),200);assert.equal((await observedResponse.json()).data.canManage,true);
   const observedPage={url:()=>page.url(),request:{get:async()=>({status:()=>observedResponse.status(),dispose:async()=>{}})}};
   let falseResponses=0;await assert.rejects(waitForBrowserResponse(observedPage,accessUrl,async response=>{assert.equal(response.status(),200);falseResponses++;return false;},{timeout:300}),error=>error.name!=='TimeoutError'&&error.message.includes('wait budget'));assert.ok(falseResponses>0,'The asynchronous-false predicate was never exercised');
  }finally{await observedResponse.dispose();}
  console.log('TASK_ACCESS_FIXTURE_REVOKE '+index);
  await waitForBrowserResponse(page,accessUrl,async r=>r.ok()&&(await r.json()).data.canManage===false);
  await access.getByRole('button',{name:'Osvježi pristup',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-task-access]'));
  assert.deepEqual(errors,[]);
  console.log('PASS '+engine.name()+' complete built reviewed task-only grant/lost committed reply/exact retry, separate assignment and actual colleague work, revoke erasure, independent replacement source preserved through completion, immutable history, actual native leave guard on separate page, late200 after logout, Bosnian390/date/refresh and actual issuer revocation hides private controls');
 }catch(e){if(observedPage&&!observedPage.isClosed()&&process.env.EVENTOR_REVIEW_CAPTURE_DIR)await observedPage.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/task-access-failure-'+engine.name()+'.png',fullPage:true});if(observedPage&&!observedPage.isClosed())console.error('Synthetic task-access browser failure state:',(await observedPage.locator('body').innerText()).slice(0,10000));throw e;}
 finally{for(const c of contexts)await c.close();await browser.close();}
}
