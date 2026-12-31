import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
import {signOutAndWaitForCommit} from './browser-sign-out.mjs';

const fixtures=JSON.parse(process.env.EVENTOR_CONDITIONAL_APPROVAL_BROWSER_FIXTURES),base=process.env.EVENTOR_CONDITIONAL_APPROVAL_BROWSER_BASE_URL??'http://localhost:4173';
const actionAck='I reviewed this exact plan, policy, current stage progress and the selected action.';
async function bounded(promise){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Held ordered review response did not arrive')),15000);})]);}finally{clearTimeout(timer);}}
for(const [index,engine]of[chromium,firefox].entries()){
 const fixture=fixtures[index],browser=await engine.launch(),contexts=[],path=`/api/organizations/${fixture.org}/events/${fixture.eventId}/production-approvals`,names=['Synthetic planning review','Synthetic final review'],errors=[];
 let observed,id;
 try{
  const button=(root,name)=>root.getByRole('button',{name,exact:true});
  const settled=panel=>panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
  async function login(key){
   const context=await browser.newContext({viewport:{width:1280,height:900},timezoneId:'Europe/Sarajevo'});contexts.push(context);
   const actor=fixture.actors[key],response=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:actor.email,password:fixture.password,organizationId:fixture.org}});assert.equal(response.status(),200);context.csrf=(await response.json()).data.csrfToken;
   assert.equal((await context.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':context.csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);return context;
  }
  async function open(context,select=false){
   const page=await context.newPage();observed=page;page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
   await page.goto(base);await button(page,'Tasks').click();await button(page,'Plan approvals').click();const panel=page.getByTestId('production-approvals-workspace');await panel.getByLabel('Event',{exact:true}).selectOption(fixture.eventId);await settled(panel);
   if(select){const active=button(panel,'Review active request');if(await active.count())await active.click();else await panel.getByRole('button',{name:/^Review request/}).first().click();await panel.locator('[data-approval-detail]').waitFor();await settled(panel);}return{page,panel};
  }
  async function write(view,control,expectedPath){
   await control.click({trial:true});
   const waiting=view.page.waitForResponse(response=>(typeof expectedPath==='string'?new URL(response.url()).pathname===expectedPath:expectedPath.test(new URL(response.url()).pathname))&&response.request().method()==='POST').then(response=>({response}),error=>({error}));
   await control.click();const result=await waiting;if(result.error)throw result.error;assert.equal(result.response.status(),200,await result.response.text());await settled(view.panel);return(await result.response.json()).data;
  }
  async function refresh(view){await button(view.panel,'Refresh').click();await settled(view.panel);}
  const administrator=await login('preparer'),admin=await open(administrator),config=admin.panel.locator('[data-approval-policy-form]');
  await button(admin.panel,'Configure policy').click();await config.getByRole('checkbox',{name:'Require independent approval',exact:true}).check();await config.getByLabel('Review structure',{exact:true}).selectOption('conditional');
  for(const [position,key]of['replacement','performer'].entries()){
   await button(config,'Add review stage').click();await config.getByLabel('Review stage name '+(position+1),{exact:true}).fill(names[position]);
   await config.getByLabel('Find qualified reviewers',{exact:true}).fill(fixture.actors[key].name);await button(config,'Search').click();await settled(admin.panel);await button(config,fixture.actors[key].name).click();
   assert.equal(await config.getByLabel('Required independent approvals '+(position+1),{exact:true}).inputValue(),'1');
  }
  for(const [position,fact]of['windowCount','unplannedTaskCount'].entries()){
   await button(config,'Add condition').focus();await admin.page.keyboard.press('Enter');
   assert.equal(await config.getByLabel('Threshold '+(position+1),{exact:true}).evaluate(element=>element===document.activeElement),true);
   await config.getByLabel('Planning fact '+(position+1),{exact:true}).selectOption(fact);await config.getByLabel('Comparison '+(position+1),{exact:true}).selectOption(position?'at_most':'at_least');await config.getByLabel('Threshold '+(position+1),{exact:true}).fill(String(fixture.conditionFacts[fact]));
  }
  await config.getByLabel('Synthetic production windows',{exact:true}).fill('0');await config.getByLabel('Synthetic unplanned tasks',{exact:true}).fill(String(fixture.conditionFacts.unplannedTaskCount));
  const negative=await write(admin,button(config,'Review policy'),path+'/policy/conditions/preview');assert.equal(negative.synthetic,true);assert.equal(negative.evaluation.allSatisfied,false);
  await config.getByLabel('Synthetic production windows',{exact:true}).fill(String(fixture.conditionFacts.windowCount));assert.equal(await config.getByRole('checkbox',{name:'I reviewed the reviewer names, quorum and separation requirements above.',exact:true}).count(),0);
  await write(admin,button(config,'Review policy'),path+'/policy/conditions/preview');
  const policyAck=config.getByRole('checkbox',{name:'I reviewed the reviewer names, quorum and separation requirements above.',exact:true});await policyAck.check();
  await config.getByRole('button',{name:'Move stage earlier 2',exact:true}).focus();await admin.page.keyboard.press('Enter');
  assert.equal(await config.getByLabel('Review stage name 1',{exact:true}).inputValue(),names[1]);assert.equal(await config.getByLabel('Review stage name 1',{exact:true}).evaluate(element=>element===document.activeElement),true);assert.equal(await policyAck.count(),0,'Reordering retained the old review acknowledgement');
  await config.getByRole('button',{name:'Move stage later 1',exact:true}).focus();await admin.page.keyboard.press('Enter');assert.equal(await config.getByLabel('Review stage name 1',{exact:true}).inputValue(),names[0]);
  await write(admin,button(config,'Review policy'),path+'/policy/conditions/preview');await policyAck.check();await config.getByLabel('Reason',{exact:true}).fill('Synthetic administrator reviewed exact stage order and named quorums');
  let original,originalKey;await admin.page.route('**'+path+'/policy/commands',async route=>{original=route.request().postDataJSON();originalKey=route.request().headers()['idempotency-key'];const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');},{times:1});
  await button(config,'Publish reviewed policy').click();await button(admin.panel,'Retry the identical submission').waitFor();assert.equal(await admin.panel.getByLabel('Event',{exact:true}).isDisabled(),true);
  const retry=admin.page.waitForResponse(response=>new URL(response.url()).pathname===path+'/policy/commands'&&response.request().method()==='POST').then(response=>({response}),error=>({error}));await button(admin.panel,'Retry the identical submission').click();const recovered=await retry;if(recovered.error)throw recovered.error;assert.equal(recovered.response.status(),200);assert.deepEqual(recovered.response.request().postDataJSON(),original);assert.equal((await recovered.response.request().allHeaders())['idempotency-key'],originalKey);await settled(admin.panel);
  const coordinator=await login('coordinator'),work=await open(coordinator),submit=work.panel.locator('[data-approval-action-form]');assert.equal(await button(work.panel,'Configure policy').count(),0);
  assert.equal(await button(work.panel,'Submit reviewed plan').count(),0,'Synthetic preview authorized a failing actual source');await work.panel.getByText('One or more conditions fail. Correct and review the owning plan or explicitly replace the policy.',{exact:true}).waitFor();
  // Repair the owning plan through its actual existing UI, then review anew.
  await button(work.page,'Task checklist').click();const tasks=work.page.getByTestId('checklist-workspace');await tasks.getByLabel('Event',{exact:true}).selectOption(fixture.eventId);const plan=tasks.locator('[data-timetable]');await button(plan,'Timeline').click();await plan.getByLabel('Task',{exact:true}).selectOption(fixture.missingTaskId);await button(plan,'Add a window').click();const added=plan.locator('.window-editor').last();await added.getByLabel('Planned start',{exact:true}).fill('2032-01-01T10:00');await added.getByLabel('Planned end',{exact:true}).fill('2032-01-01T10:30');await plan.getByLabel('Reason for this revision',{exact:true}).fill('Synthetic explicit owning correction of failed plan conditions');await write({page:work.page,panel:plan},button(plan,'Save new draft'),path.replace('/production-approvals','/production-plan/commands'));await plan.getByLabel('Reason for this revision',{exact:true}).fill('Synthetic reviewed corrected canonical conditions');await plan.getByLabel('I reviewed the tasks left without windows.',{exact:true}).check();await plan.getByLabel('I reviewed these exact windows, sources and unplanned work.',{exact:true}).check();await write({page:work.page,panel:plan},button(plan,'Record reviewed revision'),path.replace('/production-approvals','/production-plan/commands'));await button(work.page,'Plan approvals').click();await work.panel.getByLabel('Event',{exact:true}).selectOption(fixture.eventId);await settled(work.panel);await work.panel.getByText('Every configured condition passes.',{exact:true}).waitFor();

  await submit.getByLabel('Decision and publication deadline',{exact:true}).fill('2032-01-01T13:00');await submit.getByLabel('Reason',{exact:true}).fill('Synthetic coordinator reviewed canonical graph, policy and finite deadline');await submit.getByRole('checkbox',{name:'I reviewed this exact plan, sources, dependency links, policy and deadline.',exact:true}).check();
  const request=await write(work,button(submit,'Submit reviewed plan'),new RegExp('^'+path+'/[a-f0-9-]+/commands$'));
  id=request.approvalId;
  const read=async(context=coordinator)=>{const response=await context.request.get(base+path+'/'+id);assert.equal(response.status(),200);return(await response.json()).data;};
  const secondContext=await login('performer'),second=await open(secondContext,true);assert.equal(await second.panel.getByLabel('Decision',{exact:true}).count(),0,'Later reviewer can act before the first quorum');
  const firstContext=await login('replacement'),first=await open(firstContext,true);
  async function decision(view,value='approve'){
   const form=view.panel.locator('[data-approval-action-form]');await form.getByLabel('Decision',{exact:true}).selectOption(value);await form.getByLabel('Reason',{exact:true}).fill('Synthetic selected-stage review of current preceding decisions');await form.getByRole('checkbox',{name:actionAck,exact:true}).check();return write(view,button(form,'Record decision'),path+'/'+id+'/commands');
  }
  assert.equal(await first.panel.getByLabel('Stage for this decision',{exact:true}).locator('option:checked').innerText(),names[0]);await decision(first);
  await refresh(second);assert.equal(await second.panel.getByLabel('Stage for this decision',{exact:true}).locator('option:checked').innerText(),names[1]);await decision(second);assert.equal(await button(second.panel,'Publish approved plan').count(),0,'A reviewer can publish using their own required approval');
  await refresh(first);await decision(first,'withdraw');await decision(first,'approve');await refresh(second);await second.panel.getByText('Earlier decisions changed. Record a fresh review of this stage.',{exact:true}).waitFor();await decision(second);
  await refresh(work);const publication=work.panel.locator('[data-approval-action-form]');await publication.getByLabel('Reason',{exact:true}).fill('Synthetic explicit publication after every independent stage');await publication.getByRole('checkbox',{name:actionAck,exact:true}).check();const published=await write(work,button(publication,'Publish approved plan'),path+'/'+id+'/commands');assert.equal(published.nativeReceipt.stage,'published');assert.equal((await read()).history.length,7);
  // Successful responses authenticated before logout cannot restore stage data.
  for(const kind of ['list','detail','preview']){
   const context=await login(kind==='preview'?'preparer':'coordinator'),late=await open(context,kind==='detail');let arrive,release,deliver;const ready=new Promise(resolve=>{arrive=resolve;}),hold=new Promise(resolve=>{release=resolve;}),done=new Promise(resolve=>{deliver=resolve;});
   if(kind==='preview'){await button(late.panel,'Configure policy').click();const form=late.panel.locator('[data-approval-policy-form]');await form.getByLabel('Synthetic production windows',{exact:true}).fill(String(fixture.conditionFacts.windowCount));await form.getByLabel('Synthetic unplanned tasks',{exact:true}).fill(String(fixture.conditionFacts.unplannedTaskCount));}
   const suffix=kind==='list'?'?*':kind==='detail'?'/'+id+'?*':'/policy/conditions/preview';
   await late.page.route('**'+path+suffix,async route=>{const response=await route.fetch();assert.equal(response.status(),200);arrive();await hold;await route.fulfill({response});deliver();},{times:1});
   if(kind==='preview')await button(late.panel.locator('[data-approval-policy-form]'),'Review policy').click();else await button(late.panel,'Refresh').click();
   await bounded(ready);await signOutAndWaitForCommit(late.page,async()=>assert.equal(await late.page.getByTestId('production-approvals-workspace').count(),0));assert.equal((await context.request.get(base+path+'/'+id)).status(),401);release();await bounded(done);assert.equal(await late.page.getByTestId('production-approvals-workspace').count(),0);assert.ok(!(await late.page.locator('body').innerText()).includes(names[0]));
  }
  observed=work.page;await work.page.setViewportSize({width:390,height:844});const language=work.page.waitForResponse(response=>response.url().endsWith('/api/me/preferences')&&response.request().method()==='PATCH'&&response.status()===200);await work.page.locator('.locale-picker select').selectOption('bs-BA');await language;await work.page.reload();assert.equal(await work.page.locator('.locale-picker select').inputValue(),'bs-BA');await button(work.page,'Zadaci').click();await button(work.page,'Odobrenja plana').click();await work.panel.getByLabel('Događaj',{exact:true}).selectOption(fixture.eventId);await settled(work.panel);await work.panel.getByRole('button',{name:/^Pregledaj zahtjev/}).click();await settled(work.panel);assert.match(await work.panel.innerText(),/01\.01\.2032 13:00/);assert.ok(await work.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Ordered approval view overflows390px');
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await work.page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/conditional-approvals-'+engine.name()+'.png'});
  assert.deepEqual(errors,[]);console.log('PASS '+engine.name()+' complete typed condition configure/synthetic negative preview/actual failure/owning UI correction, keyboard stage/condition editing, original retry, independent stages/publication/history, late successful list/detail/synthetic200 erasure and BS390px');
 }catch(error){if(observed)console.error((await observed.locator('body').innerText()).slice(-5000));throw error;}
 finally{for(const context of contexts)await context.close();await browser.close();}
}
