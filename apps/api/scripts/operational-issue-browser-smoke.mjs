import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
import {signOutAndWaitForCommit} from './browser-sign-out.mjs';

const fixtures=JSON.parse(process.env.EVENTOR_ISSUE_BROWSER_FIXTURES),base=process.env.EVENTOR_ISSUE_BROWSER_BASE_URL??'http://localhost:4173';
const ack='I reviewed this exact source, selected values and coordination-only action.';
async function bounded(promise){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Held issue response did not arrive')),15000);})]);}finally{clearTimeout(timer);}}
for(const [index,engine]of[chromium,firefox].entries()){
 const f=fixtures[index],browser=await engine.launch(),contexts=[],path=`/api/organizations/${f.org}/events/${f.eventId}/issues`,label='Synthetic browser ordinary issue '+engine.name(),secret='Synthetic original author context '+randomUUID();
 let observed,id;
 try{
  async function login(key){
   const c=await browser.newContext({viewport:{width:1280,height:900},timezoneId:'Europe/Sarajevo'});contexts.push(c);
   const actor=f.actors[key],r=await c.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:actor.email,password:f.password,organizationId:f.org}});assert.equal(r.status(),200);c.csrf=(await r.json()).data.csrfToken;
   assert.equal((await c.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':c.csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);return c;
  }
  const button=(panel,name)=>panel.getByRole('button',{name,exact:true});
  const settled=panel=>panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
  async function open(c,select=false){const page=await c.newPage();observed=page;page.setDefaultTimeout(15000);await page.goto(base);await button(page,'Tasks').click();await button(page,'Issues').click();const panel=page.getByTestId('operational-issues-workspace');await panel.getByRole('heading',{name:'Ordinary operational issues',exact:true}).waitFor();await settled(panel);assert.equal(await panel.getByLabel('Event for issues',{exact:true}).inputValue(),f.eventId);if(select){await button(panel,'Review issue').click();await panel.locator('.issue-detail').getByRole('heading',{name:label,exact:true}).waitFor();await settled(panel);}return{page,panel};}
  async function submit(view,{severity=false,drop=false}={}){
   const form=view.panel.locator('form.issue-editor');await form.getByLabel('Safe reason for this action',{exact:true}).fill('Synthetic browser deliberate coordination action');await form.getByRole('checkbox',{name:ack,exact:true}).check();
   const save=button(form,severity?'Record severity label':'Record reviewed action');await save.waitFor({state:'visible'});assert.equal(await save.isEnabled(),true);
   if(drop){await save.click();await button(view.panel,'Retry original submission').waitFor();return;}
   const response=view.page.waitForResponse(r=>new URL(r.url()).pathname.startsWith(path+'/')&&r.request().method()==='POST').then(value=>({value}),error=>({error}));
   await save.click();const result=await response;if(result.error)throw result.error;assert.equal(result.value.status(),200,await result.value.text());await settled(view.panel);return(await result.value.json()).data;
  }
  const manager=await login('coordinator'),view=await open(manager),{page,panel}=view,errors=[];page.on('pageerror',e=>errors.push(e.message));
  await button(panel,'Add severity label').click();await panel.getByLabel('Event-local severity label',{exact:true}).fill('Synthetic ordinary coordination');await submit(view,{severity:true});
  await button(panel,'Report an issue').click();await panel.getByLabel('Related internal task',{exact:true}).selectOption(f.tasks[0]);await settled(panel);
  await panel.getByLabel('Issue title',{exact:true}).fill(label);await panel.getByLabel('Safe coordination summary',{exact:true}).fill('Synthetic safe briefing problem');await panel.getByLabel('Protected context for the original report (optional)',{exact:true}).fill(secret);
  let original,key;await page.route('**'+path+'/*/commands',async route=>{original=route.request().postDataJSON();key=route.request().headers()['idempotency-key'];const r=await route.fetch();assert.equal(r.status(),200);id=new URL(route.request().url()).pathname.split('/').at(-2);await route.abort('failed');},{times:1});
  await submit(view,{drop:true});assert.equal(await panel.getByLabel('Event for issues',{exact:true}).isDisabled(),true);
  page.once('dialog',d=>d.dismiss());await button(page,'Task checklist').click();await button(panel,'Retry original submission').waitFor();
  const retried=page.waitForResponse(r=>new URL(r.url()).pathname===path+'/'+id+'/commands'&&r.request().method()==='POST').then(value=>({value}),error=>({error}));await button(panel,'Retry original submission').click();const retry=await retried;if(retry.error)throw retry.error;assert.equal(retry.value.status(),200);assert.deepEqual(retry.value.request().postDataJSON(),original);assert.equal((await retry.value.request().allHeaders())['idempotency-key'],key);await settled(panel);
  const read=async(c=manager)=>{const r=await c.request.get(base+path+'/'+id);assert.equal(r.status(),200);return(await r.json()).data;};assert.equal((await read()).version,1);
  assert.ok(!(await panel.innerText()).includes(secret));await button(panel,'Read my original protected context').click();await panel.getByText(secret,{exact:true}).waitFor();await button(panel,'Hide protected context').click();assert.ok(!(await panel.innerText()).includes(secret));
  await button(panel,'Read my original protected context').click();await panel.getByText(secret,{exact:true}).waitFor();await panel.getByText('Protected context was hidden. Read it again to recheck current access.',{exact:true}).waitFor({timeout:35000});assert.ok(!(await panel.innerText()).includes(secret));
  await button(panel,'Triage issue').click();await panel.getByLabel('Recorded severity',{exact:true}).selectOption({label:'Synthetic ordinary coordination'});await submit(view);
  await button(panel,'Assign owner').click();await panel.getByLabel('Current eligible issue owner',{exact:true}).selectOption(f.actors.performer.member);await submit(view);
  const performer=await login('performer'),work=await open(performer,true);assert.equal(await button(work.panel,'Read my original protected context').count(),0);assert.equal(await button(work.panel,'Record resolution').count(),0);assert.equal((await performer.request.get(base+path+'/'+id+'/private-context')).status(),403);
  await button(work.panel,'Propose resolution').click();await work.panel.getByLabel('Proposed resolution',{exact:true}).fill('Synthetic assignee proposed an existing alternative');await submit(work);
  await button(panel,'Refresh issues').click();await settled(panel);await button(panel,'Review proposal').click();await panel.getByLabel('Review decision',{exact:true}).selectOption('return');await submit(view);
  await button(work.panel,'Refresh issues').click();await settled(work.panel);await button(work.panel,'Propose resolution').click();await work.panel.getByLabel('Proposed resolution',{exact:true}).fill('Synthetic corrected assignee proposal');await submit(work);
  await button(panel,'Refresh issues').click();await settled(panel);await button(panel,'Review proposal').click();await submit(view);
  await button(panel,'Record resolution').click();await button(panel,'Copy proposed summary').click();await submit(view);
  await button(panel,'Close issue').click();page.once('dialog',d=>d.accept());await submit(view);assert.equal((await read()).stage,'closed');
  await button(panel,'Reopen issue').click();page.once('dialog',d=>d.accept());await submit(view);assert.equal((await read()).cycle,2);assert.equal((await read()).ownerMembershipId,null);
  // Keyboard form focus and explicit unsaved-change refusal retain the entered answer.
  await button(panel,'Correct safe report').click();assert.equal(await panel.getByLabel('Issue title',{exact:true}).evaluate(e=>e===document.activeElement),true);await panel.getByLabel('Safe coordination summary',{exact:true}).fill('Synthetic retained unsaved answer');page.once('dialog',d=>d.dismiss());await button(page,'Task checklist').click();assert.equal(await panel.getByLabel('Safe coordination summary',{exact:true}).inputValue(),'Synthetic retained unsaved answer');page.once('dialog',d=>d.accept());await button(panel,'Discard form').click();
  await button(panel,'View related task').click();const checklist=page.getByTestId('checklist-workspace');await checklist.locator('[data-checklist-detail]').getByRole('heading',{name:'Synthetic briefing',exact:true}).waitFor();await button(page,'Issues').click();await settled(panel);await button(panel,'Review issue').click();await settled(panel);
  const taskRoot=`/api/organizations/${f.org}/events/${f.eventId}/checklist`,taskRead=await manager.request.get(base+taskRoot+'/tasks/'+f.tasks[0]);assert.equal(taskRead.status(),200);const currentTask=(await taskRead.json()).data.task;
  const sourceUpdate=await manager.request.post(base+taskRoot+'/commands',{headers:{origin:base,'x-csrf-token':manager.csrf,'idempotency-key':randomUUID()},data:{commandId:randomUUID(),action:'update',taskId:f.tasks[0],details:{expectedRevision:currentTask.revision,label:'Synthetic corrected browser briefing',dueAt:currentTask.dueAt,assigneeMembershipId:currentTask.assigneeMembershipId,acknowledgedReassignment:false,reason:'Synthetic canonical task correction'}}});assert.equal(sourceUpdate.status(),200,await sourceUpdate.text());
  await button(panel,'Refresh issues').click();await settled(panel);assert.equal((await read()).sourceChanged,true);await button(panel,'Refresh recorded source').click();await submit(view);assert.equal((await read()).sourceChanged,false);assert.equal((await read()).source.task.revision,currentTask.revision+1);
  // A held real successful private read cannot repopulate the signed-out workspace.
  const late=await open(await login('coordinator'),true);let arrive,release,deliver;const ready=new Promise(r=>{arrive=r;}),hold=new Promise(r=>{release=r;}),done=new Promise(r=>{deliver=r;});
  await late.page.route('**'+path+'/'+id+'/private-context',async route=>{const r=await route.fetch();assert.equal(r.status(),200);assert.equal((await r.json()).data.context,secret);arrive();await hold;await route.fulfill({response:r});deliver();},{times:1});
  await button(late.panel,'Read my original protected context').click();await bounded(ready);await signOutAndWaitForCommit(late.page,async()=>assert.equal(await late.page.getByTestId('operational-issues-workspace').count(),0));release();await bounded(done);assert.ok(!(await late.page.locator('body').innerText()).includes(secret));
  for(const kind of ['list','detail']){
   const context=await login('coordinator'),stale=await open(context,true);let arrived,unblock,delivered;const ready=new Promise(r=>{arrived=r;}),hold=new Promise(r=>{unblock=r;}),done=new Promise(r=>{delivered=r;});
   await stale.page.route('**'+path+(kind==='list'?'?*':'/'+id+'?*'),async route=>{const response=await route.fetch();assert.equal(response.status(),200);arrived();await hold;await route.fulfill({response});delivered();},{times:1});
   await button(stale.panel,kind==='list'?'Refresh issues':'Review issue').click();await bounded(ready);await signOutAndWaitForCommit(stale.page,async()=>assert.equal(await stale.page.getByTestId('operational-issues-workspace').count(),0));assert.equal((await context.request.get(base+path+'/'+id)).status(),401);unblock();await bounded(done);assert.equal(await stale.page.getByTestId('operational-issues-workspace').count(),0);assert.ok(!(await stale.page.locator('body').innerText()).includes(label));
  }
  // Persisted Bosnian locale, local calendar format and a narrow viewport.
  await page.setViewportSize({width:390,height:844});const language=page.waitForResponse(r=>r.url().endsWith('/api/me/preferences')&&r.request().method()==='PATCH'&&r.status()===200);await page.locator('.locale-picker select').selectOption('bs-BA');await language;await page.reload();assert.equal(await page.locator('.locale-picker select').inputValue(),'bs-BA');await button(page,'Zadaci').click();await button(page,'Operativni problemi').click();await settled(panel);await button(panel,'Pregledaj problem').click();await settled(panel);assert.match(await panel.innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Issue workspace overflows390px');
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/operational-issues-'+engine.name()+'.png'});
  assert.deepEqual(errors,[]);console.log('PASS '+engine.name()+' real issue report/lost-reply recovery/severity/ownership/proposal return/review/resolution/close/reopen/history, private isolation/late200 logout, keyboard/draft/related-task and BS390px');
 }catch(error){if(observed)console.error((await observed.locator('body').innerText()).slice(-4500));throw error;}
 finally{for(const context of contexts)await context.close();await browser.close();}
}
