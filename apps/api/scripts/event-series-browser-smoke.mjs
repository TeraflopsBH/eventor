import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
import {signOutAndWaitForCommit} from './browser-sign-out.mjs';
const fixtures=JSON.parse(process.env.EVENTOR_EVENT_SERIES_BROWSER_FIXTURES);
const base=process.env.EVENTOR_EVENT_SERIES_BROWSER_BASE_URL??'http://localhost:4173';
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const settled=panel=>panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
async function bounded(promise){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Held real series response absent')),15000);})]);}finally{clearTimeout(timer);}}
for(const[index,engine]of[chromium,firefox].entries()){
 const f=fixtures[index],browser=await engine.launch(),contexts=[],errors=[],root=`/api/organizations/${f.org}/event-series`;let observed,seriesId;
 try{
  async function login(){
   const context=await browser.newContext({viewport:{width:1280,height:900},timezoneId:'Europe/Sarajevo'});contexts.push(context);
   const response=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:f.actors.preparer.email,password:f.password,organizationId:f.org}});
   assert.equal(response.status(),200);context.csrf=(await response.json()).data.csrfToken;
   assert.equal((await context.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':context.csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);
   const page=await context.newPage();observed=page;page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
   await page.goto(base);await button(page,'Events').click();await button(page,'Recurring drafts').click();
   const panel=page.getByTestId('event-series-workspace');await settled(panel);return{context,page,panel};
  }
  async function write(view,control,suffix,keyboard=false){
   await control.click({trial:true});const pending=view.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.startsWith(root+'/')&&new URL(response.url()).pathname.endsWith(suffix));
   if(keyboard){await control.focus();await view.page.keyboard.press('Enter');}else await control.click();const response=await pending;assert.equal(response.status(),200,await response.text());await settled(view.panel);return(await response.json()).data;
  }
  async function configure(view,start,count){
   await view.panel.getByLabel('Event title',{exact:true}).fill('Synthetic finite browser series');
   await view.panel.getByLabel('Named timezone',{exact:true}).fill('Europe/Sarajevo');
   await view.panel.getByLabel('First local start',{exact:true}).fill(start);
   await view.panel.getByLabel('Occurrences (1–100, including exclusions)',{exact:true}).fill(String(count));
   return write(view,button(view.panel,'Generate occurrence preview'),'/preview');
  }
  async function review(view,keyboard=false){
   const result=await write(view,button(view.panel,'Review selected drafts'),'/preview',keyboard);
   await view.panel.getByLabel('I reviewed every selected time and overlap; create only these independent drafts.',{exact:true}).check();
   await view.panel.getByLabel('Reason',{exact:true}).fill('Synthetic explicit independent occurrence creation');return result;
  }
  const view=await login();const first=await configure(view,'2027-10-24T02:30',3);seriesId=first.seriesId;
  assert.equal(first.calendar[1].options.length,2);
  assert.equal(await view.panel.getByLabel('Select draft 1',{exact:true}).inputValue(),'');
  await view.panel.getByLabel('Select draft 1',{exact:true}).selectOption(first.calendar[0].options[0].startsAt);
  await view.panel.getByLabel('Select draft 2',{exact:true}).selectOption(first.calendar[1].options[1].startsAt);
  await review(view);const commandPath=root+'/'+seriesId+'/commands';let originalBody,originalKey,lost;
  let resolveLost;const lostReply=new Promise(resolve=>{resolveLost=resolve;});
  await view.page.route('**'+commandPath,async route=>{
   originalBody=route.request().postData();originalKey=route.request().headers()['idempotency-key'];
   const response=await route.fetch();assert.equal(response.status(),200,await response.text());lost=(await response.json()).data;
   await route.abort('failed');resolveLost();
  },{times:1});
  await button(view.panel,'Create selected independent drafts').click();await bounded(lostReply);await settled(view.panel);
  assert.equal(lost.created.length,2);await button(view.page,'Settings').click();await view.panel.waitFor();
  const retryRequest=view.page.waitForRequest(request=>new URL(request.url()).pathname===commandPath&&request.method()==='POST');
  const recovered=await write(view,button(view.panel,'Retry identical creation'),'/commands');const retry=await retryRequest;
  assert.equal(retry.postData(),originalBody);assert.equal(retry.headers()['idempotency-key'],originalKey);assert.deepEqual(recovered,lost);
  const calendar=await write(view,button(view.panel,'Generate occurrence preview'),'/preview');
  await view.panel.getByLabel('Select draft 3',{exact:true}).focus();await view.page.keyboard.press('End');await view.page.keyboard.press('Enter');assert.equal(await view.panel.getByLabel('Select draft 3',{exact:true}).inputValue(),calendar.calendar[2].options[0].startsAt);await review(view,true);
  const added=await write(view,button(view.panel,'Create selected independent drafts'),'/commands',true);assert.equal(added.created.length,1);assert.equal(added.version,2);
  const eventId=lost.created[0].receipt.eventId;
  const edited=await view.context.request.patch(base+`/api/organizations/${f.org}/events/${eventId}`,{headers:{origin:base,'x-csrf-token':view.context.csrf,'idempotency-key':randomUUID()},data:{expectedDetailsRevision:1,title:'Synthetic separately edited event',descriptionInternal:null}});assert.equal(edited.status(),200,await edited.text());
  await button(view.panel,'Reload this series').click();await settled(view.panel);assert.match(await view.panel.innerText(),/Synthetic finite browser series/);
  await button(view.panel,'Open independent event').first().click();await settled(view.panel);
  await button(view.panel,'New series').click();let gap=await configure(view,'2027-03-21T02:30',2);assert.equal(gap.calendar[1].kind,'gap');
  await view.panel.getByLabel('Exclude occurrence 2',{exact:true}).check();gap=await write(view,button(view.panel,'Generate occurrence preview'),'/preview');assert.equal(gap.calendar[1].excluded,true);
  await view.panel.getByLabel('Exclude occurrence 2',{exact:true}).uncheck();await button(view.panel,'Edit occurrence 2').click();
  await view.panel.getByLabel('Local start',{exact:true}).fill('2027-03-28T03:30');await button(view.panel,'Use explicit override').click();
  const corrected=await write(view,button(view.panel,'Generate occurrence preview'),'/preview');assert.equal(corrected.calendar[1].kind,'unique');
  await view.panel.getByLabel('Select draft 2',{exact:true}).selectOption(corrected.calendar[1].options[0].startsAt);await review(view);
  await view.page.setViewportSize({width:390,height:844});assert.ok(await view.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Series overflow390px');
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await view.page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/event-series-'+engine.name()+'-review.png',fullPage:true});
  await write(view,button(view.panel,'Create selected independent drafts'),'/commands');
  const preference=view.page.waitForResponse(response=>response.url().endsWith('/api/me/preferences')&&response.request().method()==='PATCH'&&response.status()===200);
  await view.page.locator('.locale-picker select').selectOption('bs-BA');await preference;await view.page.reload();assert.equal(await view.page.locator('.locale-picker select').inputValue(),'bs-BA');
  await button(view.page,'Događaji').click();await button(view.page,'Ponavljajući nacrti').click();await settled(view.panel);
  await view.panel.getByRole('button',{name:/Synthetic finite browser series/}).first().click();await settled(view.panel);
  assert.match(await view.panel.innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await view.page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/event-series-'+engine.name()+'-bs.png',fullPage:true});
  for(const mode of ['list','detail','preview']){
   const late=await login();if(mode!=='list'){await late.panel.getByRole('button',{name:/Synthetic finite browser series/}).first().click();await settled(late.panel);}
   let resolveHeld,release;const held=new Promise(resolve=>{resolveHeld=resolve;}),gate=new Promise(resolve=>{release=resolve;});let path;
   await late.page.route('**/api/organizations/*/event-series**',async route=>{
    const request=route.request(),url=new URL(request.url());
    const match=mode==='list'?request.method()==='GET'&&url.pathname===root:mode==='detail'?request.method()==='GET'&&url.pathname.startsWith(root+'/'):request.method()==='POST'&&url.pathname.endsWith('/preview');
    if(!match){await route.continue();return;}
    path=url.pathname;const response=await route.fetch();assert.equal(response.status(),200,await response.text());resolveHeld();await gate;await route.fulfill({response});
   });
   const control=mode==='list'?button(late.panel,'Refresh series list'):mode==='detail'?late.panel.getByRole('button',{name:/Synthetic finite browser series/}).first():button(late.panel,'Generate occurrence preview');
   await control.click();await bounded(held);await signOutAndWaitForCommit(late.page,async()=>assert.equal(await late.page.getByTestId('event-series-workspace').count(),0));
   release();await late.page.unrouteAll({behavior:'wait'});assert.equal(await late.page.getByTestId('event-series-workspace').count(),0);
   const fresh=mode==='preview'?await late.context.request.post(base+path,{headers:{origin:base},data:{configuration:{},choices:[]}}):await late.context.request.get(base+path);
   assert.equal(fresh.status(),401,'Fresh read after committed logout must be unauthenticated');
  }
  assert.deepEqual(errors,[]);console.log('PASS '+engine.name()+' finite drafts: ENBS DST ambiguity/gap/explicit override and exclusion, partial and remaining creation, identical lost-reply recovery/leave guard, independent canonical edit/original history, keyboard selection/review/create,390px and held real list/detail/preview200 erased after committed logout');
 }catch(error){if(observed&&process.env.EVENTOR_REVIEW_CAPTURE_DIR)await observed.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/event-series-'+engine.name()+'-failed.png'}).catch(()=>{});throw error;}
 finally{for(const context of contexts)await context.close();await browser.close();}
}
