import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {chromium,firefox} from 'playwright';
const f=JSON.parse(process.env.EVENTOR_EVENT_PLAN_FIXTURE),base=process.env.EVENTOR_EVENT_PLAN_BROWSER_BASE_URL??'http://localhost:4173';
const path=`/api/organizations/${f.org}/events/${f.event}/sessions/${f.eventSession}/plan`;
for(const engine of [chromium,firefox]){
  const browser=await engine.launch();const contexts=[];
  try{
    async function login(email=f.email){
      const context=await browser.newContext({viewport:{width:1280,height:900}});contexts.push(context);
      const r=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email,password:f.password,organizationId:f.org}});assert.equal(r.status(),200,await r.text());const csrf=(await context.cookies()).find(cookie=>cookie.name==='__Host-eventor_csrf')?.value;assert.ok(csrf);assert.equal((await context.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);return context;
    }
    const context=await login(),page=await context.newPage();page.setDefaultTimeout(12000);
    const failures=[];page.on('pageerror',error=>failures.push(error.message));
    async function openEvent(p){
      await p.goto(base);await p.getByRole('button',{name:'Events',exact:true}).click();
      await p.getByRole('row').filter({hasText:'Synthetic plan target A'}).getByRole('button',{name:'Sessions',exact:true}).click();
      await p.getByRole('button',{name:'Event floor plan',exact:true}).click();
    }
    await openEvent(page);const panel=page.getByRole('region',{name:'Event floor plan',exact:true});
    await panel.getByRole('button',{name:'Prepare replacement',exact:true}).click();
    await panel.getByLabel('Venue',{exact:true}).selectOption({label:'Synthetic internal source'});
    await panel.getByLabel('Room',{exact:true}).selectOption({label:'Synthetic source room'});
    await panel.getByLabel('Published plan',{exact:true}).selectOption({index:1});
    await panel.getByLabel('Allocation approach',{exact:true}).selectOption('zone');
    await panel.getByRole('group',{name:'Layers to copy',exact:true}).getByLabel('Synthetic shared zone',{exact:true}).check();
    page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('button',{name:'Settings',exact:true}).click();assert.ok(await panel.isVisible(),'Cancelled tab navigation lost planning choices');
    await panel.getByRole('button',{name:'Review selected plan',exact:true}).click();
    const review=page.getByRole('region',{name:'Review this exact planning copy',exact:true});await review.waitFor();
    assert.ok(!(await review.innerText()).includes('PRIVATE'));assert.ok(!(await review.innerText()).includes('HIDDEN_PROVIDER'));
    assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Review this exact planning copy');
    assert.equal(await review.locator('.measurement,.inspector,.canvas-help').count(),0,'Read-only review exposed editor controls');
    await review.getByLabel('I reviewed the target session, selected layers and recorded capacity.',{exact:true}).check();
    let lost=false;
    await page.route('**/plan/adopt',async route=>{if(lost){await route.continue();return;}lost=true;const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');});
    page.once('dialog',dialog=>dialog.accept());await review.getByRole('button',{name:'Record planning copy',exact:true}).focus();await page.keyboard.press('Space');
    await panel.getByRole('button',{name:'Retry original submission',exact:true}).click();await panel.getByText('Planning copy recorded.',{exact:true}).waitFor();assert.equal(lost,true);await page.unroute('**/plan/adopt');
    const recorded=(await(await context.request.get(base+path)).json()).data;
    assert.equal(recorded.selected.objectBindings.length,1);assert.equal(recorded.selected.proposal.layerIds.length,1);
    const independent=await login(),resume=await independent.newPage();resume.setDefaultTimeout(12000);await openEvent(resume);
    await resume.getByText(`Planning copy ${recorded.selected.receipt.planVersion}`,{exact:true}).first().waitFor();
    assert.ok(!(await resume.locator('body').innerText()).includes('PRIVATE'));
    const venue=await login(f.sourceEmail),venuePage=await venue.newPage();venuePage.setDefaultTimeout(12000);await venuePage.goto(base);await venuePage.getByRole('button',{name:'Venues & floor plans',exact:true}).click();
    const venueWorkspace=venuePage.getByRole('region',{name:'Venues & floor plans',exact:true});
    await venueWorkspace.getByLabel('Choose venue',{exact:true}).selectOption({label:'Synthetic internal source'});await venueWorkspace.getByLabel('Choose room',{exact:true}).selectOption({label:'Synthetic source room'});await venueWorkspace.getByRole('button',{name:'Revision 1 · Published',exact:true}).click();
    const source=venuePage.getByRole('region',{name:'Source approvals for event plans',exact:true});await source.getByText('Event details are not available with your current access.',{exact:true}).first().waitFor();
    assert.ok(!(await source.innerText()).includes('Synthetic plan target A'));
    const article=source.locator('article').filter({hasText:recorded.currentApprovalId});await article.getByRole('button',{name:'Withdraw source approval',exact:true}).click();
    await article.getByLabel('Reason for source withdrawal',{exact:true}).fill('Synthetic browser source withdrawal');await article.getByRole('checkbox').check();venuePage.once('dialog',dialog=>dialog.accept());await article.getByRole('button',{name:'Withdraw source approval',exact:true}).last().click();
    await source.getByText('Source approval withdrawn.',{exact:true}).waitFor();
    await panel.getByRole('button',{name:'Refresh',exact:true}).click();await panel.getByText('Source approval was withdrawn. This copy remains in history.',{exact:true}).waitFor();
    await page.setViewportSize({width:390,height:844});await page.locator('.locale-picker select').selectOption('bs-BA');
    const bs=page.getByRole('region',{name:'Tlocrt događaja',exact:true});await bs.getByRole('button',{name:'Osvježi',exact:true}).waitFor();
    const text=await bs.innerText();assert.match(text,/\d{2}\.\d{2}\.\d{4}.*\d{2}:\d{2}/s);assert.ok(!/\b(?:AM|PM)\b/.test(text));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Bosnian mobile overflow');
    if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/event-plan-${engine.name()}.png`,fullPage:true});
    await page.route('**/plan?offset=0',route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({status:403,code:'PERMISSION_DENIED',title:'Synthetic revoked access'})}));
    await bs.getByRole('button',{name:'Osvježi',exact:true}).click();await bs.waitFor({state:'detached'});assert.ok(!(await page.locator('body').innerText()).includes('Synthetic plan target A'));
    const lateContext=await login(),late=await lateContext.newPage();late.setDefaultTimeout(12000);
    let release,arrived,delivered;const ready=new Promise(resolve=>{arrived=resolve;}),held=new Promise(resolve=>{release=resolve;}),done=new Promise(resolve=>{delivered=resolve;});
    await late.route('**/plan?offset=0',async route=>{const response=await route.fetch();arrived();await held;await route.fulfill({response});delivered();});
    await openEvent(late);await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Actual plan read did not arrive')),12000))]);
    await late.getByRole('button',{name:'Sign out',exact:true}).click();await late.locator('form.login-panel').waitFor();release();await done;
    await late.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.ok(!(await late.locator('body').innerText()).includes('Synthetic plan target A'),'Delivered late read restored private event data after logout');
    assert.deepEqual(failures,[]);console.log('PASS '+engine.name()+' complete staff adoption: explicit source/layers/review, keyboard confirmation, committed lost reply/original retry, independent resume, venue-only withdrawal/privacy, retained history, Bosnian mobile/date and denied-response cleanup');
  }catch(error){for(const context of contexts){for(const page of context.pages()){if(!page.isClosed()){console.error('Synthetic control diagnostics',JSON.stringify(await page.locator('select').evaluateAll(nodes=>nodes.map(node=>({label:node.getAttribute('aria-label'),disabled:node.disabled,options:[...node.options].map(option=>option.label)})))));if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/failure-${engine.name()}.png`,fullPage:true}).catch(()=>{});}}}throw error;}finally{await Promise.all(contexts.map(context=>context.close()));await browser.close();}
}
