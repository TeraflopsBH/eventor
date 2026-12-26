import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const fixtures=JSON.parse(process.env.EVENTOR_MANUAL_BROWSER_FIXTURES),base=process.env.EVENTOR_MANUAL_BROWSER_BASE_URL??'http://localhost:4173';
for(const [index,engine] of [chromium,firefox].entries()){
 const f=fixtures[index],browser=await engine.launch(),contexts=[];let observedPage;
 try{
  async function login(email=f.email){
   const c=await browser.newContext({viewport:{width:1280,height:900}});contexts.push(c);
   const response=await c.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email,password:f.password,organizationId:f.org}});assert.equal(response.status(),200,await response.text());
   const csrf=(await c.cookies()).find(cookie=>cookie.name==='__Host-eventor_csrf')?.value;assert.ok(csrf);
   assert.equal((await c.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);
   return c;
  }
  const prep=await login(f.prepEmail),preparer=await prep.newPage();preparer.setDefaultTimeout(15000);await preparer.goto(base);
  await preparer.getByRole('button',{name:'Events',exact:true}).click();
  await preparer.getByRole('row').filter({hasText:'Synthetic allocation event'}).getByRole('button',{name:'Sessions',exact:true}).click();
  const seating=preparer.getByRole('region',{name:'Seating capability',exact:true});
  await seating.getByLabel('I explicitly request seating for this event.',{exact:true}).check();
  await seating.getByRole('button',{name:'Enable seating',exact:true}).click();await seating.getByText('Seating is enabled.',{exact:true}).waitFor();
  assert.equal(await preparer.getByRole('button',{name:'Manual allocation',exact:true}).count(),0,'EventManage-only staff received allocation navigation');
  const context=await login(),page=await context.newPage();observedPage=page;page.setDefaultTimeout(15000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  async function open(p){
   await p.goto(base);await p.getByRole('button',{name:'Manual allocation',exact:true}).click();
   const panel=p.getByRole('region',{name:'Manual allocation',exact:true});
   await panel.getByLabel('Event',{exact:true}).selectOption(f.eventId);
   await panel.getByLabel('Session',{exact:true}).selectOption(f.sessionId);
   await panel.getByText('Synthetic allocation room',{exact:false}).first().waitFor();
   return panel;
  }
  const panel=await open(page),root=`/api/organizations/${f.org}/events/${f.eventId}/sessions/${f.sessionId}/manual-allocation`;
  assert.equal(await page.getByRole('button',{name:'Events',exact:true}).count(),0,'Coordinator acquired EventManage navigation');
  assert.equal(await page.getByRole('button',{name:'Venues & floor plans',exact:true}).count(),0,'Coordinator acquired venue access');
  assert.ok(!(await panel.innerText()).includes('PRIVATE_SYNTHETIC'));
  const guest=i=>panel.locator('article').filter({hasText:f.guests[i].displayName});
  const reason=panel.getByLabel('Reason for the saved change or explicit action',{exact:true});
  await guest(0).getByLabel('Placement',{exact:true}).selectOption(f.seats[0]);
  await guest(1).getByLabel('Placement',{exact:true}).selectOption(f.seats[1]);
  await reason.fill('Synthetic browser initial placement');
  page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'Settings',exact:true}).click();assert.ok(await panel.isVisible(),'Cancelled navigation lost the allocation editor');
  await panel.getByRole('button',{name:'Check working placements',exact:true}).click();await panel.getByText('All required placement checks passed.',{exact:true}).waitFor();
  let droppedSave=false;
  await page.route('**/manual-allocation/draft',async route=>{if(droppedSave){await route.continue();return;}droppedSave=true;const r=await route.fetch();assert.equal(r.status(),200,await r.text());await route.abort('failed');});
  await panel.getByRole('button',{name:'Save new draft revision',exact:true}).click();
  await panel.getByRole('button',{name:'Retry original submission',exact:true}).click();await panel.getByText('Action recorded.',{exact:true}).waitFor();await page.unroute('**/manual-allocation/draft');assert.equal(droppedSave,true);
  async function reviewAndPublish(unassigned){
   await panel.getByRole('button',{name:'Review saved draft',exact:true}).click();
   const review=panel.getByRole('region',{name:'Review saved draft',exact:true});await review.waitFor();
   assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Review saved draft','Review heading was not focused');
   await review.getByText('Unassigned eligible guests: '+unassigned,{exact:true}).waitFor();
   await review.getByRole('checkbox').check();page.once('dialog',d=>d.accept());await review.getByRole('button',{name:'Publish reviewed manual plan',exact:true}).focus();await page.keyboard.press('Space');
  }
  let droppedPublish=false;
  await page.route('**/manual-allocation/publish',async route=>{if(droppedPublish){await route.continue();return;}droppedPublish=true;const r=await route.fetch();assert.equal(r.status(),200,await r.text());await route.abort('failed');});
  await reviewAndPublish(1);await panel.getByRole('button',{name:'Retry original submission',exact:true}).click();await panel.getByText('Action recorded.',{exact:true}).waitFor();await page.unroute('**/manual-allocation/publish');assert.equal(droppedPublish,true);
  let current=(await(await context.request.get(base+root)).json()).data;const firstPublished=current.expectedPublishedRevisionId;assert.ok(firstPublished);assert.equal(current.published.analysis.unassigned.length,1);
  const independent=await login(),resume=await independent.newPage();resume.setDefaultTimeout(15000);const resumed=await open(resume);
  await resumed.getByText('Saved draft: —. Published revision: 2.',{exact:true}).waitFor();assert.equal(await resumed.locator('article').filter({hasText:f.guests[0].displayName}).getByLabel('Placement',{exact:true}).inputValue(),f.seats[0]);
  await reason.fill('Synthetic browser placement protection');page.once('dialog',d=>d.accept());await guest(0).getByRole('button',{name:'Protect published placement',exact:true}).click();
  await guest(0).getByRole('button',{name:'Release placement protection',exact:true}).waitFor();assert.equal(await guest(0).getByLabel('Placement',{exact:true}).isDisabled(),true);
  await reason.fill('Synthetic browser explicit release');page.once('dialog',d=>d.accept());await guest(0).getByRole('button',{name:'Release placement protection',exact:true}).click();await guest(0).getByRole('button',{name:'Protect published placement',exact:true}).waitFor();
  await guest(0).getByRole('button',{name:'Select guest for map',exact:true}).click();
  await panel.locator(`svg g[data-object-id="${f.seats[2]}"]`).click();assert.equal(await guest(0).getByLabel('Placement',{exact:true}).inputValue(),f.seats[2]);
  await reason.fill('Synthetic browser reviewed move');await panel.getByRole('button',{name:'Save new draft revision',exact:true}).click();await panel.getByText('Action recorded.',{exact:true}).waitFor();
  await reviewAndPublish(1);await panel.getByText('Action recorded.',{exact:true}).waitFor();
  await guest(1).getByLabel('Placement',{exact:true}).selectOption('');await reason.fill('Synthetic browser explicit unassignment');await panel.getByRole('button',{name:'Save new draft revision',exact:true}).click();await panel.getByText('Action recorded.',{exact:true}).waitFor();
  await reviewAndPublish(2);await panel.getByText('Action recorded.',{exact:true}).waitFor();
  current=(await(await context.request.get(base+root)).json()).data;assert.equal(current.published.analysis.unassigned.length,2);assert.equal(current.published.analysis.assignments.length,1);
  const prepCsrf=(await prep.cookies()).find(cookie=>cookie.name==='__Host-eventor_csrf')?.value;assert.ok(prepCsrf);
  const withdrawn=await prep.request.patch(base+'/api/events/'+f.eventId+'/participations/'+f.guests[0].participationId,{headers:{origin:base,'x-csrf-token':prepCsrf,'idempotency-key':randomUUID()},data:{status:'withdrawn',expectedRevision:current.model.roster.find(g=>g.participationId===f.guests[0].participationId).revision}});assert.equal(withdrawn.status(),200,await withdrawn.text());
  await panel.getByRole('button',{name:'Refresh recorded state',exact:true}).click();await guest(0).getByText('Withdrawn',{exact:true}).waitFor();
  await panel.getByRole('button',{name:'Check working placements',exact:true}).click();await panel.getByText('A placed guest is no longer eligible.',{exact:false}).waitFor();
  await guest(0).getByLabel('Placement',{exact:true}).selectOption('');await reason.fill('Synthetic browser remove newly withdrawn guest');await panel.getByRole('button',{name:'Save new draft revision',exact:true}).click();await panel.getByText('Action recorded.',{exact:true}).waitFor();
  await reviewAndPublish(2);await panel.getByText('Action recorded.',{exact:true}).waitFor();current=(await(await context.request.get(base+root)).json()).data;assert.equal(current.published.analysis.assignments.length,0);
  await panel.getByRole('button',{name:/^Revision 2 ·/}).click();await panel.getByText('Historical labels, placements and capacity belong to this revision. They do not certify current operational readiness. Later actions remain in the timeline.',{exact:true}).waitFor();
  const original=(await(await context.request.get(base+root+'/revisions/'+firstPublished)).json()).data;assert.equal(original.analysis.assignments.length,2);assert.ok(original.changes.some(c=>c.action==='placement.unlock'));
  await reason.fill('Synthetic browser disposable working draft');await panel.getByRole('button',{name:'Save new draft revision',exact:true}).click();await panel.getByRole('button',{name:'Discard saved draft',exact:true}).waitFor();
  await reason.fill('Synthetic browser explicit discard');page.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'Discard saved draft',exact:true}).click();await panel.getByRole('button',{name:'Discard saved draft',exact:true}).waitFor({state:'detached'});
  let cleaned=(await(await context.request.get(base+root)).json()).data;assert.equal(cleaned.expectedPublishedRevisionId,current.expectedPublishedRevisionId,'Draft discard changed publication');
  await reason.fill('Synthetic browser explicit publication withdrawal');page.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'Withdraw published plan',exact:true}).click();await panel.getByRole('button',{name:'Withdraw published plan',exact:true}).waitFor({state:'detached'});
  cleaned=(await(await context.request.get(base+root)).json()).data;assert.equal(cleaned.published,null);assert.ok(cleaned.history.some(h=>h.revisionId===current.expectedPublishedRevisionId&&h.state==='withdrawn'));
  assert.equal((await(await context.request.get(base+root+'/revisions/'+firstPublished)).json()).data.analysis.assignments.length,2);
  await page.setViewportSize({width:390,height:844});await page.locator('.locale-picker select').selectOption('bs-BA');
  const bs=page.getByRole('region',{name:'Ručni raspored',exact:true});await bs.getByRole('button',{name:'Osvježi sačuvano stanje',exact:true}).waitFor();const text=await bs.innerText();assert.match(text,/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);assert.ok(!/\b(?:AM|PM)\b/.test(text));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Bosnian mobile horizontal overflow');
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/manual-allocation-${engine.name()}.png`,fullPage:true});
  await page.route('**/manual-allocation?offset=0',route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({status:403,code:'PERMISSION_DENIED',title:'Synthetic denied allocation'})}));
  await bs.getByRole('button',{name:'Osvježi sačuvano stanje',exact:true}).click();await bs.locator('article').filter({hasText:f.guests[0].displayName}).waitFor({state:'detached'});assert.ok(!(await page.locator('body').innerText()).includes('Synthetic allocation room'));
  const lateContext=await login(),late=await lateContext.newPage();late.setDefaultTimeout(15000);
  let release,arrived,delivered;const ready=new Promise(r=>{arrived=r;}),held=new Promise(r=>{release=r;}),done=new Promise(r=>{delivered=r;});
  await late.route('**/manual-allocation?offset=0',async route=>{const r=await route.fetch();arrived();await held;await route.fulfill({response:r});delivered();});
  await late.goto(base);await late.getByRole('button',{name:'Manual allocation',exact:true}).click();const latePanel=late.getByRole('region',{name:'Manual allocation',exact:true});await latePanel.getByLabel('Event',{exact:true}).selectOption(f.eventId);await latePanel.getByLabel('Session',{exact:true}).selectOption(f.sessionId);
  await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Actual held allocation read never arrived')),15000))]);
  await late.getByRole('button',{name:'Sign out',exact:true}).click();await late.locator('form.login-panel').waitFor();release();await done;
  await late.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.ok(!(await late.locator('body').innerText()).includes('Synthetic allocation guest'),'Late response restored private roster after logout');
  assert.deepEqual(errors,[]);
  console.log('PASS '+engine.name()+' actual built workflow: separate seating authority, narrow navigation, working map/keyboard selectors, capacity check, reasoned save/lost reply recovery, exact unassigned publication/lost reply recovery, independent resume, lock/release/move/unassign/history/discard/withdrawal, Bosnian390/date, denied cleanup and delivered late read after logout');
 }catch(error){if(observedPage)console.error('Synthetic browser failure state:',(await observedPage.locator('body').innerText()).slice(0,12000));throw error;}finally{for(const c of contexts)await c.close();await browser.close();}
}
