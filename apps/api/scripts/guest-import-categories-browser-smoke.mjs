import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium,firefox} from 'playwright';
import {categoryWorkbook} from './guest-import-category-fixture.mjs';
const base=process.env.EVENTOR_CATEGORY_IMPORT_BASE_URL??'http://localhost:4173',org='22222222-2222-4222-8222-222222222222';
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const context=await browser.newContext({locale:'en',timezoneId:'UTC'});
  const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:'ci-b@example.invalid',password:'CI-only-password-2026',organizationId:org}});assert.equal(login.status(),200,await login.text());
  const csrf=(await context.cookies()).find(c=>c.name==='__Host-eventor_csrf').value,headers={origin:base,'x-csrf-token':csrf};
  async function write(path,data,method='post'){const r=await context.request[method](base+'/api'+path,{headers:{...headers,'idempotency-key':randomUUID()},data});assert.ok([200,201].includes(r.status()),await r.text());return(await r.json()).data;}
  async function read(path){const r=await context.request.get(base+'/api'+path);assert.equal(r.status(),200,await r.text());return(await r.json()).data;}
  await write('/me/preferences',{locale:'en'},'patch');const suffix=randomUUID().slice(0,8),firstEvent=await write(`/organizations/${org}/events`,{eventCode:'CAT-BROWSER-'+suffix,title:'Synthetic category import '+engine.name(),startsAt:'2031-01-18T10:00:00Z',endsAt:'2031-01-18T12:00:00Z',timezoneName:'UTC'}),event=firstEvent.eventId;
  await write(`/events/${event}/guest-registry/enable`,{});const vip=await write(`/events/${event}/guest-categories`,{code:'VIP',label:'Synthetic VIP '+('W'.repeat(70))}),other=await write(`/events/${event}/guest-categories`,{code:'OTHER',label:'Synthetic alternate'});
  const existing=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:'Existing-'+suffix,displayName:'Synthetic reusable category profile'});
  const page=await context.newPage();page.setDefaultTimeout(15000);await page.goto(base);await page.getByRole('button',{name:'Event guests',exact:true}).click();await page.getByLabel('Event',{exact:true}).selectOption(event);
  await page.getByRole('button',{name:'Import guests',exact:true}).click();
  const view=page.locator('.guest-import'),csv=`Given,Surname,Class\nSynthetic,New-${suffix},VIP\nSynthetic,Existing-${suffix},VIP\nSynthetic,Blank-${suffix},\nSynthetic,Unknown-${suffix},MISSING`;
  async function mapColumns(){
   await view.getByRole('button',{name:'Map columns',exact:true}).click();
   await view.getByLabel('First name',{exact:true}).selectOption('1');await view.getByLabel('Last name',{exact:true}).selectOption('2');await view.getByLabel('Existing category code',{exact:true}).selectOption('3');
  }
  await view.getByLabel('Guest import file',{exact:true}).setInputFiles({name:'synthetic-categories.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});await mapColumns();
  await view.getByRole('button',{name:'Preview import',exact:true}).click();await view.getByText('No category with this code exists in this event',{exact:true}).waitFor();
  await view.getByLabel('Resolve duplicate for row 3',{exact:true}).selectOption(existing.personId);
  const commitPath=`/api/events/${event}/guest-imports/`;let firstReceipt,firstBatch,dropped=false,done;const committed=new Promise(r=>done=r);
  await page.route('**'+commitPath+'*/commit',async route=>{
   if(dropped)return route.continue();dropped=true;const response=await route.fetch();assert.equal(response.status(),200,await response.text());firstReceipt=(await response.json()).data;firstBatch=firstReceipt.batchId;await route.abort('failed');done();
  });
  page.once('dialog',dialog=>{assert.match(dialog.message(),/reviewed categories/);return dialog.accept();});await view.getByRole('button',{name:'Import 3 rows',exact:true}).click();await committed;await view.getByRole('alert').waitFor();
  assert.equal(firstReceipt.categorizedRows,2);let people=(await read(`/events/${event}/participations`)).people;assert.equal(people.length,3);assert.equal(people.filter(p=>p.categoryId===vip.categoryId).length,2);
  const changed=people.find(p=>p.displayName.includes('New-'+suffix));assert.ok(changed);await write(`/events/${event}/participations/${changed.participationId}/category`,{categoryId:other.categoryId,expectedRevision:changed.revision},'patch');
  await page.unroute('**'+commitPath+'*/commit');page.once('dialog',dialog=>dialog.accept());const retry=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===commitPath+firstBatch+'/commit');
  await view.getByRole('button',{name:'Import 3 rows',exact:true}).click();const recovered=await retry;assert.equal(recovered.status(),200,await recovered.text());assert.deepEqual((await recovered.json()).data,firstReceipt);
  people=(await read(`/events/${event}/participations`)).people;assert.equal(people.length,3);assert.equal(people.find(p=>p.participationId===changed.participationId).categoryId,other.categoryId);
  const downloaded=page.waitForEvent('download');await page.getByRole('button',{name:'Export guest list as CSV',exact:true}).click();const csvDownload=await downloaded,exported=await readFile(await csvDownload.path(),'utf8');assert.match(exported,/category_code/);assert.match(exported,/OTHER/);assert.match(exported,/VIP/);
  // Reuse the same Registry identity in a second independent event through XLSX.
  const second=await write(`/organizations/${org}/events`,{eventCode:'CAT-SECOND-'+suffix,title:'Synthetic second category event '+engine.name(),startsAt:'2032-01-18T10:00:00Z',endsAt:'2032-01-18T12:00:00Z',timezoneName:'UTC'});await write(`/events/${second.eventId}/guest-registry/enable`,{});const secondCategory=await write(`/events/${second.eventId}/guest-categories`,{code:'VIP',label:'Synthetic second-event VIP'});
  await page.getByRole('button',{name:'Events',exact:true}).click();await page.getByRole('button',{name:'Event guests',exact:true}).click();await page.getByLabel('Event',{exact:true}).selectOption(second.eventId);await page.getByRole('button',{name:'Import guests',exact:true}).click();
  const workbook=categoryWorkbook([['Given','Surname','Class'],['Synthetic','Existing-'+suffix,'VIP'],['Synthetic','WorkbookBlank-'+suffix,''],['Synthetic','ForeignCategory-'+suffix,'OTHER']]);
  await view.getByLabel('Guest import file',{exact:true}).setInputFiles({name:'synthetic-categories.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:workbook});
  await view.getByRole('button',{name:'Choose worksheet',exact:true}).click();await view.getByLabel('Worksheet',{exact:true}).selectOption('1');await mapColumns();await view.getByRole('button',{name:'Preview import',exact:true}).click();
  await view.getByRole('cell',{name:'Synthetic second-event VIP (VIP)',exact:true}).waitFor();await view.getByText('No category with this code exists in this event',{exact:true}).waitFor();await view.getByLabel('Resolve duplicate for row 2',{exact:true}).selectOption(existing.personId);
  await page.setViewportSize({width:390,height:844});await page.locator('.locale-picker select').selectOption('bs-BA');await view.getByRole('columnheader',{name:'Šifra postojeće kategorije',exact:true}).waitFor();
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const scroll=view.locator('.table-scroll');await scroll.focus();
  assert.ok(await scroll.evaluate(el=>document.activeElement===el&&el.scrollWidth>el.clientWidth),'Mobile preview must focus an overflowing keyboard-scroll region');
  await scroll.press('ArrowRight');
  // Native keyboard scrolling may start after two animation frames in Firefox.
  // Observe the user-visible result within the existing browser timeout instead.
  await page.waitForFunction(el=>document.activeElement===el&&el.scrollLeft>0,await scroll.elementHandle(),{timeout:15000});
  await page.locator('.locale-picker select').selectOption('en');await view.getByRole('columnheader',{name:'Existing category code',exact:true}).waitFor();page.once('dialog',dialog=>dialog.accept());const secondCommit=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/commit'));
  await view.getByRole('button',{name:'Import 2 rows',exact:true}).click();const secondResult=await secondCommit;assert.equal(secondResult.status(),200,await secondResult.text());assert.equal((await secondResult.json()).data.categorizedRows,1);
  const secondPeople=(await read(`/events/${second.eventId}/participations`)).people;assert.equal(secondPeople.length,2);assert.equal(secondPeople.filter(p=>p.categoryId===secondCategory.categoryId).length,1);
  const history=await read(`/persons/${existing.personId}/history`);assert.ok(history.participations.some(p=>p.eventId===event));assert.ok(history.participations.some(p=>p.eventId===second.eventId));
  assert.equal((await read(`/events/${event}/participations`)).people.find(p=>p.participationId===changed.participationId).categoryId,other.categoryId);
  // A backend that does not confirm category support cannot produce a silently
  // uncategorized commit through this mapped-category form.
  const unsupportedName='Unsupported-'+suffix;
  await view.getByLabel('Guest import file',{exact:true}).setInputFiles({name:'synthetic-unsupported.csv',mimeType:'text/csv',buffer:Buffer.from(`Given,Surname,Class\nSynthetic,${unsupportedName},VIP`)});await mapColumns();
  await page.route('**/api/events/'+second.eventId+'/guest-imports/*',async route=>{if(route.request().method()!=='GET')return route.continue();const response=await route.fetch();assert.equal(response.status(),200);const body=await response.json();delete body.data.categoryMapping;await route.fulfill({response,json:body});},{times:1});
  await view.getByRole('button',{name:'Preview import',exact:true}).click();await view.getByRole('alert').filter({hasText:'Category review is unavailable here.'}).waitFor();assert.equal(await view.locator('.table-scroll').count(),0);assert.equal(await view.getByRole('button',{name:'Import 1 rows',exact:true}).count(),0);
  // Current denial discards the preview, mapped headers and selected private file.
  const deniedName='Denied-'+suffix;
  await view.getByLabel('Guest import file',{exact:true}).setInputFiles({name:'synthetic-denied.csv',mimeType:'text/csv',buffer:Buffer.from(`Given,Surname,Class\nSynthetic,${deniedName},VIP`)});await mapColumns();await view.getByRole('button',{name:'Preview import',exact:true}).click();await view.getByRole('cell',{name:deniedName,exact:true}).waitFor();
  const secondPath=`/api/events/${second.eventId}/guest-imports/`;
  await page.route('**'+secondPath+'*/commit',route=>route.fulfill({status:403,contentType:'application/problem+json',body:JSON.stringify({status:403,code:'FORBIDDEN',title:'Synthetic current authority refusal'})}),{times:1});
  page.once('dialog',dialog=>dialog.accept());await view.getByRole('button',{name:'Import 1 rows',exact:true}).click();await view.getByRole('alert').waitFor();
  assert.equal(await view.getByLabel('Guest import file',{exact:true}).inputValue(),'');assert.equal(await view.locator('.table-scroll').count(),0);assert.equal(await view.getByLabel('Existing category code',{exact:true}).count(),0);assert.equal(await view.getByText(deniedName,{exact:true}).count(),0);
  // A delayed preview cannot repopulate a later workspace or a fresh import form.
  const lateName='Late-'+suffix;await view.getByLabel('Guest import file',{exact:true}).setInputFiles({name:'synthetic-late.csv',mimeType:'text/csv',buffer:Buffer.from(`Given,Surname,Class\nSynthetic,${lateName},VIP`)});await mapColumns();
  let release,ready,delivered;const held=new Promise(r=>release=r),captured=new Promise(r=>ready=r),finished=new Promise(r=>delivered=r);
  await page.route('**'+secondPath+'*',async route=>{if(route.request().method()!=='GET')return route.continue();const response=await route.fetch();assert.equal(response.status(),200,await response.text());ready();await held;await route.fulfill({response});delivered();},{times:1});
  const received=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.startsWith(secondPath));
  await view.getByRole('button',{name:'Preview import',exact:true}).click();await captured;await page.getByRole('button',{name:'Events',exact:true}).click();await page.getByRole('heading',{level:1,name:'Events workspace',exact:true}).waitFor();release();await finished;await (await received).finished();
  await page.getByRole('button',{name:'Event guests',exact:true}).click();await page.getByLabel('Event',{exact:true}).selectOption(second.eventId);await page.getByRole('button',{name:'Import guests',exact:true}).click();
  assert.equal(await view.getByLabel('Guest import file',{exact:true}).inputValue(),'');assert.equal(await view.locator('.table-scroll').count(),0);assert.equal(await view.getByText(lateName,{exact:true}).count(),0);
  console.log(`PASS ${engine.name()} CSV/XLSX category preview, duplicate reuse across events, lost-reply recovery without recategorization, scope diagnostics, CSV export, Bosnian mobile keyboard scroll and denial/late-response cleanup`);
 }finally{await browser.close();}
}
