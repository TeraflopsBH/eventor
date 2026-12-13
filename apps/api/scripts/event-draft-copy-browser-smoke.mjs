import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_EVENT_COPY_BROWSER_BASE_URL??'http://localhost:4173';
const org='22222222-2222-4222-8222-222222222222',events=`/api/organizations/${org}/events`;
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const context=await browser.newContext();
  const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:'ci-b@example.invalid',password:'CI-only-password-2026',organizationId:org}});assert.equal(login.status(),200,await login.text());
  const csrf=(await context.cookies()).find(c=>c.name==='__Host-eventor_csrf').value,headers={origin:base,'x-csrf-token':csrf};
  async function write(path,data,method='post'){const r=await context.request[method](base+path,{headers:{...headers,'idempotency-key':randomUUID()},data});assert.ok([200,201].includes(r.status()),await r.text());return(await r.json()).data;}
  async function read(path){const r=await context.request.get(base+path);assert.equal(r.status(),200,await r.text());return(await r.json()).data;}
  await write('/api/me/preferences',{locale:'en'},'patch');
  const suffix=randomUUID(),sourceTitle=`Synthetic copy source ${engine.name()} ${"W".repeat(60)} ${suffix}`;
  const source=await write(events,{eventCode:'SRC-'+('W'.repeat(35))+'-'+suffix,title:sourceTitle,descriptionInternal:'Synthetic internal planning description',startsAt:'2031-01-18T10:00:00Z',endsAt:'2031-01-18T12:00:00Z',timezoneName:'Europe/Sarajevo',venueSummary:{fixture:'do not copy'},scheduleSnapshot:{fixture:'do not copy'}});
  const sessionsPath=events+'/'+source.eventId+'/sessions';
  const selected=await write(sessionsPath,{code:'SELECTED',title:'Synthetic selected session',startsAt:'2031-01-18T10:05:23.456Z',endsAt:'2031-01-18T10:35:45.678Z'});
  await write(sessionsPath,{code:'UNSELECTED',title:'Synthetic unselected session'});
  const sourceBefore=(await read(events)).find(e=>e.eventId===source.eventId),sessionsBefore=await read(sessionsPath);
  const page=await context.newPage();page.setDefaultTimeout(15000);
  await page.goto(base);await page.getByRole('button',{name:'Events',exact:true}).click();
  const sourceRow=page.getByRole('row').filter({hasText:sourceTitle});await sourceRow.getByRole('button',{name:'Duplicate as draft',exact:true}).click();
  await page.getByRole('region',{name:'Duplicate into a separate draft',exact:true}).waitFor();
  const copy=page.locator('.event-copy');
  await copy.getByLabel('New event title',{exact:true}).waitFor();
  assert.equal(await copy.locator('input[type=checkbox]:checked').count(),0);
  assert.equal(await copy.getByLabel('Starts',{exact:true}).inputValue(),'');
  assert.equal(await copy.getByRole('button',{name:'Create separate draft',exact:true}).isDisabled(),true);
  const newTitle=`Synthetic copied draft ${engine.name()} ${suffix}`;
  await copy.getByLabel('New event title',{exact:true}).fill(newTitle);
  await copy.getByLabel('Starts',{exact:true}).fill('2032-02-10T11:00');await copy.getByLabel('Ends',{exact:true}).fill('2032-02-10T13:00');
  await copy.getByLabel('Copy the internal description',{exact:true}).check();
  await copy.getByLabel(/SELECTED — Synthetic selected session/).check();
  await copy.getByLabel('I reviewed the new dates, selected copy choices and exclusions.',{exact:true}).check();
  let writes=0;const copyPath=events+'/'+source.eventId+'/draft-copies';page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname===copyPath)writes++;});
  page.once('dialog',dialog=>dialog.dismiss());await copy.getByRole('button',{name:'Create separate draft',exact:true}).click();assert.equal(writes,0);
  let first,firstBody,firstKey,done;const committed=new Promise(r=>done=r);
  await page.route('**'+copyPath,async route=>{if(route.request().method()!=='POST')return route.continue();const r=await route.fetch();assert.equal(r.status(),201,await r.text());first=(await r.json()).data;firstBody=route.request().postDataJSON();firstKey=route.request().headers()['idempotency-key'];await route.abort('failed');done();});
  page.once('dialog',dialog=>dialog.accept());await copy.getByRole('button',{name:'Create separate draft',exact:true}).click();await committed;
  await copy.getByRole('button',{name:'Retry the same copy',exact:true}).waitFor();await copy.getByText(/The result is unconfirmed/).waitFor();await page.unroute('**'+copyPath);
  const recovered=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===copyPath);
  await copy.getByRole('button',{name:'Retry the same copy',exact:true}).click();const response=await recovered;assert.equal(response.status(),201,await response.text());assert.deepEqual((await response.json()).data,first);assert.deepEqual(response.request().postDataJSON(),firstBody);assert.equal(response.request().headers()['idempotency-key'],firstKey);
  await copy.getByRole('button',{name:'Open new event sessions',exact:true}).waitFor();
  const dest=(await read(events)).filter(e=>e.title===newTitle);assert.equal(dest.length,1);assert.equal(dest[0].eventId,first.eventId);assert.equal(dest[0].status,'draft');assert.equal(dest[0].descriptionInternal,'Synthetic internal planning description');assert.equal(new Date(dest[0].startsAt).toISOString(),'2032-02-10T10:00:00.000Z');
  const copied=await read(events+'/'+first.eventId+'/sessions');assert.equal(copied.length,1);assert.equal(copied[0].code,'SELECTED');assert.notEqual(copied[0].sessionId,selected.sessionId);assert.equal(copied[0].startsAt,null);assert.equal(copied[0].endsAt,null);assert.equal(copied[0].status,'planned');
  assert.deepEqual((await read(events)).find(e=>e.eventId===source.eventId),sourceBefore);assert.deepEqual(await read(sessionsPath),sessionsBefore);
  await copy.getByRole('button',{name:'Open new event sessions',exact:true}).click();await copy.waitFor({state:'hidden'});
  const sessionRow=page.getByRole('row').filter({hasText:'Synthetic selected session'});await sessionRow.getByRole('button',{name:'Edit',exact:true}).click();
  const sessionForm=page.locator('form').filter({has:page.getByLabel('Session title',{exact:true})});await sessionForm.getByLabel('Session title',{exact:true}).fill('Synthetic copied session edited');
  await sessionForm.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('cell',{name:'Synthetic copied session edited',exact:true}).waitFor();assert.equal((await read(events+'/'+first.eventId+'/sessions'))[0].title,'Synthetic copied session edited');assert.deepEqual(await read(sessionsPath),sessionsBefore);
  // Default-off choices create a genuinely empty independent draft.
  await sourceRow.getByRole('button',{name:'Duplicate as draft',exact:true}).click();await copy.getByLabel('New event title',{exact:true}).waitFor();
  const emptyTitle='Synthetic empty copy '+suffix;await copy.getByLabel('New event title',{exact:true}).fill(emptyTitle);
  await copy.getByLabel('Starts',{exact:true}).fill('2033-02-10T11:00');await copy.getByLabel('Ends',{exact:true}).fill('2033-02-10T13:00');await copy.getByLabel('I reviewed the new dates, selected copy choices and exclusions.',{exact:true}).check();
  page.once('dialog',dialog=>dialog.accept());const emptySaved=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===copyPath);await copy.getByRole('button',{name:'Create separate draft',exact:true}).click();const emptyResponse=await emptySaved;assert.equal(emptyResponse.status(),201);const empty=(await emptyResponse.json()).data;assert.deepEqual(empty.copiedSessions,[]);assert.equal(empty.descriptionCopied,false);assert.deepEqual(await read(events+'/'+empty.eventId+'/sessions'),[]);assert.equal((await read(events)).find(e=>e.eventId===empty.eventId).descriptionInternal,null);
  await copy.getByRole('button',{name:'Close',exact:true}).click();
  // Current source review must be repeated after a separately committed edit.
  await sourceRow.getByRole('button',{name:'Duplicate as draft',exact:true}).click();await copy.getByLabel('New event title',{exact:true}).waitFor();
  await write(events+'/'+source.eventId,{expectedDetailsRevision:sourceBefore.detailsRevision,title:sourceTitle+' revised',descriptionInternal:sourceBefore.descriptionInternal},'patch');
  await copy.getByLabel('Starts',{exact:true}).fill('2033-02-10T11:00');await copy.getByLabel('Ends',{exact:true}).fill('2033-02-10T13:00');await copy.getByLabel('I reviewed the new dates, selected copy choices and exclusions.',{exact:true}).check();
  page.once('dialog',dialog=>dialog.accept());const stale=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===copyPath);await copy.getByRole('button',{name:'Create separate draft',exact:true}).click();assert.equal((await stale).status(),409);await copy.getByRole('alert').waitFor();assert.equal(await copy.locator('form').count(),0);
  await copy.getByRole('button',{name:'Review current source',exact:true}).click();await copy.getByLabel('New event title',{exact:true}).waitFor();assert.equal(await copy.locator('input[type=checkbox]:checked').count(),0);
  const locale=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname==='/api/me/preferences');await page.locator('.locale-picker select').selectOption('bs-BA');assert.equal((await locale).status(),200);await page.waitForFunction(()=>document.documentElement.lang==='bs-BA');await copy.getByLabel('Naziv novog događaja',{exact:true}).waitFor();await page.setViewportSize({width:390,height:844});await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});const layout=await page.evaluate(()=>({width:innerWidth,document:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('body *')].map(e=>({tag:e.tagName,class:e.className,width:e.getBoundingClientRect().width,right:e.getBoundingClientRect().right,min:getComputedStyle(e).minWidth,overflow:getComputedStyle(e).overflowX})).filter(e=>e.width>innerWidth+1||e.right>innerWidth+1).slice(0,24)}));if(layout.document>layout.width+1)console.log('LAYOUT',JSON.stringify(layout));assert.equal(layout.document<=layout.width+1,true);
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await copy.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/event-copy-${engine.name()}-bs390.png`});
  await page.locator('.locale-picker select').selectOption('en');await copy.getByRole('button',{name:'Close',exact:true}).waitFor();await copy.getByRole('button',{name:'Close',exact:true}).click();
  const revisedRow=page.getByRole('row').filter({hasText:sourceTitle+' revised'});await page.getByRole('button',{name:'Refresh',exact:true}).click();await revisedRow.getByRole('button',{name:'Duplicate as draft',exact:true}).click();await copy.getByLabel('New event title',{exact:true}).waitFor();
  await page.route('**'+events+'/'+source.eventId+'/draft-copy-context',route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({error:{status:403,code:'PERMISSION_DENIED',title:'Synthetic current denial'}})}));await copy.getByRole('button',{name:'Review current source',exact:true}).click();await copy.getByRole('alert').waitFor();assert.equal(await copy.locator('form').count(),0);assert.equal(await copy.getByText('Synthetic internal planning description',{exact:true}).count(),0);
  await page.unroute('**'+events+'/'+source.eventId+'/draft-copy-context');await copy.getByRole('button',{name:'Close',exact:true}).click();
  let release,arrived;const held=new Promise(r=>release=r),started=new Promise(r=>arrived=r);let finished;const doneLate=new Promise(r=>finished=r);
  await page.route('**'+events+'/'+source.eventId+'/draft-copy-context',async route=>{const response=await route.fetch();arrived();await held;await route.fulfill({response});finished();});
  await revisedRow.getByRole('button',{name:'Duplicate as draft',exact:true}).click();await started;await copy.getByRole('button',{name:'Close',exact:true}).click();release();await doneLate;assert.equal(await copy.count(),0);await page.unroute('**'+events+'/'+source.eventId+'/draft-copy-context');
  console.log(`PASS ${engine.name()} complete explicit draft copy, lost-response exact receipt, independent session editing, stale review, current denial and Bosnian mobile`);
 }finally{await browser.close();}
}
