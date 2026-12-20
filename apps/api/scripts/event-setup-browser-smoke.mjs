import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const fixture=JSON.parse(process.env.EVENTOR_EVENT_SETUP_FIXTURE??'null');assert.equal(fixture?.kind,'eventor-setup-owned-v1');
const base=process.env.EVENTOR_EVENT_SETUP_BROWSER_BASE_URL??'http://localhost:4173';
const root=`/api/organizations/${fixture.org}/event-setup`;
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();
 try{
  async function signed(email){const context=await browser.newContext({locale:'en',timezoneId:'America/New_York'});
   const response=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email,password:'CI-only-password-2026',organizationId:fixture.org}});assert.equal(response.status(),200,await response.text());
   const csrf=(await response.json()).data.csrfToken;
   const en=await context.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{locale:'en'}});assert.equal(en.status(),200);
   return context;
  }
  async function open(context){const page=await context.newPage();page.setDefaultTimeout(10000);await page.goto(base);
   await page.getByRole('button',{name:'Events',exact:true}).click();await page.getByRole('button',{name:'Event setup',exact:true}).click();
   await page.getByRole('region',{name:'Event setup',exact:true}).waitFor();
   const panel=page.locator('section.event-setup');await panel.getByRole('button',{name:'Start a new setup',exact:true}).waitFor();return {page,panel};
  }
  async function save(page,panel,loseReply=false){let button=panel.getByRole('button',{name:'Save setup for later',exact:true}),firstKey,firstBody,firstReceipt,dropped=false;
   const pattern=`**/api/organizations/${fixture.org}/event-setup/drafts/*`;
   if(loseReply){await page.route(pattern,async route=>{
    if(route.request().method()==='PUT'&&!dropped){dropped=true;firstKey=route.request().headers()['idempotency-key'];firstBody=route.request().postDataJSON();const result=await route.fetch();assert.equal(result.status(),200);firstReceipt=await result.json();await route.abort('failed');}
    else await route.continue();
   });await button.click();await panel.getByRole('alert').waitFor();button=panel.getByRole('button',{name:'Retry unchanged save',exact:true});}
   await button.click({trial:true});const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='PUT'&&/\/event-setup\/drafts\/[0-9a-f-]+$/.test(new URL(r.url()).pathname)),button.click()]);
   assert.equal(response.status(),200,await response.text());const receipt=(await response.json()).data;
   await panel.getByText('Setup saved. No event was created.',{exact:true}).waitFor();
   if(loseReply){assert.equal(response.request().headers()['idempotency-key'],firstKey);assert.deepEqual(response.request().postDataJSON(),firstBody);assert.deepEqual(await response.json(),firstReceipt);await panel.getByRole('button',{name:'Close setup',exact:true}).click({trial:true});await page.unroute(pattern);}return receipt;
  }
  const title='Synthetic browser setup '+engine.name()+' '+randomUUID().slice(0,8);
  const firstContext=await signed(fixture.emailA),first=await open(firstContext);
  await first.panel.getByRole('button',{name:'Start a new setup',exact:true}).click();await first.panel.getByLabel('Event title',{exact:true}).fill(title);
  const partial=await save(first.page,first.panel,true);await first.panel.getByRole('button',{name:'Close setup',exact:true}).click();await firstContext.close();
  const independent=await signed(fixture.emailB),hidden=await open(independent);
  assert.ok(!(await hidden.panel.innerText()).includes(title));assert.equal((await independent.request.get(base+root+'/drafts/'+partial.draftId)).status(),404);await independent.close();
  const context=await signed(fixture.emailA),{page,panel}=await open(context);
  await panel.getByRole('button',{name:title+' · Resume',exact:true}).click();await panel.getByLabel('Event title',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Event title',{exact:true}).inputValue(),title);
  await panel.getByLabel('Setup view',{exact:true}).selectOption('quick');
  await panel.getByLabel('Starts',{exact:true}).fill('2031-03-30T02:30');assert.equal(await panel.getByRole('button',{name:'Review saved setup',exact:true}).isDisabled(),true);
  await panel.getByLabel('Starts',{exact:true}).fill('2031-10-26T02:30');await panel.getByLabel('Ends',{exact:true}).fill('2031-10-26T02:45');
  await panel.locator('.event-local-time').nth(0).getByRole('combobox').selectOption('2031-10-26T00:30:00.000Z');
  await panel.locator('.event-local-time').nth(1).getByRole('combobox').selectOption('2031-10-26T01:45:00.000Z');
  await panel.getByRole('checkbox',{name:'Enable the basic guest list',exact:true}).check();const saved=await save(page,panel);
  for(const mode of ['guided','advanced','quick']){
   await panel.getByLabel('Setup view',{exact:true}).selectOption(mode);
   await panel.getByText('View preference saved; the setup expiry is unchanged.',{exact:true}).waitFor();
   const current=await context.request.get(base+root+'/drafts/'+saved.draftId);assert.equal(current.status(),200);
   const data=(await current.json()).data;assert.equal(data.expiresAt,saved.expiresAt);assert.equal(data.revision,saved.revision);assert.equal(data.input.title,title);
  }
  const reviewButton=panel.getByRole('button',{name:'Review saved setup',exact:true});await reviewButton.click();await panel.getByRole('region',{name:'Review event creation',exact:true}).waitFor();
  await panel.getByLabel('Event title',{exact:true}).fill(title+' changed');assert.equal(await panel.getByRole('region',{name:'Review event creation',exact:true}).count(),0,'changed answers retained a usable review');
  await panel.getByLabel('Event title',{exact:true}).fill(title);await reviewButton.click();
  const review=panel.getByRole('region',{name:'Review event creation',exact:true});await review.waitFor();
  await page.waitForFunction(()=>document.activeElement?.textContent==='Review event creation');
  await page.keyboard.press('Tab');const acknowledgment=review.getByRole('checkbox');assert.equal(await acknowledgment.evaluate(el=>document.activeElement===el),true);await page.keyboard.press('Space');assert.equal(await acknowledgment.isChecked(),true);
  const bs=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname.endsWith('/me/preferences')&&r.request().postDataJSON()?.locale==='bs-BA');
  await page.locator('.locale-picker select').selectOption('bs-BA');assert.equal((await bs).status(),200);await page.waitForFunction(()=>document.documentElement.lang==='bs-BA');
  await panel.getByText(/26\.10\.2031 02:30/).first().waitFor();await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const width=await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));assert.ok(width.width<=width.viewport+2,'Bosnian setup mobile overflow '+JSON.stringify(width));
  const en=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname.endsWith('/me/preferences')&&r.request().postDataJSON()?.locale==='en');
  await page.locator('.locale-picker select').selectOption('en');assert.equal((await en).status(),200);await page.waitForFunction(()=>document.documentElement.lang==='en');await page.setViewportSize({width:1280,height:900});
  let applyRequests=0;page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/event-setup/drafts/'+saved.draftId+'/apply'))applyRequests++;});
  page.once('dialog',dialog=>dialog.dismiss());await panel.getByRole('button',{name:'Create event draft',exact:true}).click();assert.equal(applyRequests,0,'cancelled confirmation submitted setup');
  let originalKey,originalBody,originalReceipt,dropped=false;const applyPath=`**/api/organizations/${fixture.org}/event-setup/drafts/${saved.draftId}/apply`;
  await page.route(applyPath,async route=>{
   if(!dropped){dropped=true;originalKey=route.request().headers()['idempotency-key'];originalBody=route.request().postDataJSON();
    const response=await route.fetch();assert.equal(response.status(),201,await response.text());originalReceipt=await response.json();await route.abort('failed');
   }else await route.continue();
  });
  page.once('dialog',dialog=>dialog.accept());await panel.getByRole('button',{name:'Create event draft',exact:true}).click();await panel.getByRole('alert').waitFor();
  const retry=panel.getByRole('button',{name:'Retry unchanged creation',exact:true});await retry.click({trial:true});page.once('dialog',dialog=>dialog.accept());
  const [recovered]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/event-setup/drafts/'+saved.draftId+'/apply')),retry.click()]);
  assert.equal(recovered.status(),201);assert.equal(recovered.request().headers()['idempotency-key'],originalKey);assert.deepEqual(recovered.request().postDataJSON(),originalBody);assert.deepEqual(await recovered.json(),originalReceipt);
  await panel.getByRole('button',{name:'Open event and sessions',exact:true}).waitFor();await page.unroute(applyPath);assert.equal(applyRequests,2);
  await panel.getByRole('button',{name:'Open event and sessions',exact:true}).click();await page.getByLabel('Session title',{exact:true}).fill('Synthetic setup session '+engine.name());
  const addSession=page.getByRole('button',{name:'Add session',exact:true});await addSession.click({trial:true});
  const [sessionCreated]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/sessions')),addSession.click()]);assert.equal(sessionCreated.status(),201,await sessionCreated.text());
  await page.getByRole('cell',{name:'Synthetic setup session '+engine.name(),exact:true}).waitFor();
  // A fresh private saved draft exercises current denial and an old delivered read.
  await page.getByRole('button',{name:'Event setup',exact:true}).click();const fresh=page.getByRole('region',{name:'Event setup',exact:true});
  await fresh.getByRole('button',{name:'Start a new setup',exact:true}).click();const privateTitle='Synthetic private pending '+randomUUID().slice(0,8);await fresh.getByLabel('Event title',{exact:true}).fill(privateTitle);
  const pending=await save(page,fresh),readPath=`**/api/organizations/${fixture.org}/event-setup/drafts/${pending.draftId}`;
  await page.route(readPath,route=>route.fulfill({status:403,contentType:'application/problem+json',body:JSON.stringify({status:403,code:'FORBIDDEN',title:'Synthetic access removed'})}));
  await fresh.getByRole('button',{name:'Reload saved setup',exact:true}).click();await fresh.getByRole('alert').waitFor();assert.ok(!(await fresh.innerText()).includes(privateTitle));assert.equal(await fresh.locator('form').count(),0);await page.unroute(readPath);
  await fresh.getByRole('button',{name:'Refresh my setups',exact:true}).click();await fresh.getByRole('button',{name:privateTitle+' · Resume',exact:true}).waitFor();
  let release,arrived;const held=new Promise(resolve=>{release=resolve;}),reached=new Promise(resolve=>{arrived=resolve;});
  await page.route(readPath,async route=>{const response=await route.fetch();arrived();await held;await route.fulfill({response});});
  await fresh.getByRole('button',{name:privateTitle+' · Resume',exact:true}).click();await reached;
  await page.getByRole('button',{name:'Guest Registry',exact:true}).click();await page.getByRole('button',{name:'Events',exact:true}).click();await page.getByRole('button',{name:'Event setup',exact:true}).click();
  const newest=page.getByRole('region',{name:'Event setup',exact:true});await newest.getByRole('button',{name:'Start a new setup',exact:true}).click();
  const latest='Synthetic new context '+randomUUID().slice(0,8);await newest.getByLabel('Event title',{exact:true}).fill(latest);
  const late=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/event-setup/drafts/'+pending.draftId));release();assert.equal((await late).status(),200);await page.waitForLoadState('networkidle');
  assert.equal(await newest.getByLabel('Event title',{exact:true}).inputValue(),latest,'old delivered read overwrote new component');await page.unroute(readPath);
  page.once('dialog',dialog=>dialog.accept());await newest.getByRole('button',{name:'Close setup',exact:true}).click();
  console.log(`PASS ${engine.name()} private cross-device setup, all modes, DST/gap, Bosnian390/24h/keyboard, reviewed creation, cancelled confirmation, exact lost-reply recovery, ordinary session use and denial/late cleanup`);
 }catch(error){
  for(const context of browser.contexts())for(const page of context.pages()){
   const state=await page.evaluate(()=>({lang:document.documentElement.lang,path:location.pathname,
    setup:[...document.querySelectorAll('.event-setup')].map(el=>({text:el.innerText.slice(0,1800),labels:[...el.querySelectorAll('label')].map(label=>label.textContent)}))})).catch(()=>({unavailable:true}));
   console.error('Synthetic setup browser state',JSON.stringify({engine:engine.name(),...state}));
  }throw error;
 }finally{await browser.close();}
}
