import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const fixture=JSON.parse(process.env.EVENTOR_VENUE_LAYOUT_FIXTURE??'null');assert.equal(fixture?.kind,'eventor-native-layout-owned-v1');assert.ok(fixture.capacityRevisionId);
const base=process.env.EVENTOR_VENUE_CAPACITY_BROWSER_BASE_URL??'http://localhost:4173',root=`/api/organizations/${fixture.org}`;
const layoutPath=root+'/layouts/'+fixture.capacityRevisionId,capacityPath=layoutPath+'/capacity';
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();let context;
 try{
  async function login(email=fixture.emailA){
   const c=await browser.newContext({viewport:{width:1280,height:900}});const r=await c.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email,password:'CI-only-password-2026',organizationId:fixture.org}});assert.equal(r.status(),200,await r.text());
   const csrf=(await c.cookies()).find(cookie=>cookie.name==='__Host-eventor_csrf').value;
   assert.equal((await c.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);return c;
  }
  context=await login();let page=await context.newPage();page.setDefaultTimeout(12000);
  const region=()=>page.getByRole('region',{name:'Venues & floor plans',exact:true}),panel=()=>page.getByRole('region',{name:'Capacity confirmations',exact:true});
  const source=(await(await context.request.get(base+layoutPath)).json()).data;
  const before=(await(await context.request.get(base+capacityPath)).json()).data;
  async function open(number=source.revisionNumber,waitForData=true){
   await region().getByLabel('Choose venue',{exact:true}).selectOption(fixture.readableVenueId);
   await region().getByLabel('Choose room',{exact:true}).selectOption(fixture.readableSpaceId);
   await region().getByRole('button',{name:`Revision ${number} · Published`,exact:true}).click();if(waitForData)await panel().getByRole('button',{name:'Refresh',exact:true}).waitFor();else await panel().waitFor();
  }
  async function clickResponse(button,method,path,keyboard=false){
   await button.click({trial:true});if(keyboard)await button.focus();
   const [r]=await Promise.all([page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname===path),keyboard?page.keyboard.press('Enter'):button.click()]);return r;
  }
  await page.goto(base);await open();await panel().getByRole('button',{name:'Prepare capacity confirmation',exact:true}).click();
  await panel().getByLabel('Confirmed overall capacity',{exact:true}).fill('9');
  const evidence=`Synthetic browser capacity ${engine.name()} ${randomUUID().slice(0,8)}`;
  await panel().getByLabel('Source evidence or reference',{exact:true}).fill(evidence);
  await panel().getByLabel('How overlapping areas are counted',{exact:true}).fill('Synthetic position consumes its selected zone and the overall ceiling.');
  const place=source.document.objects.find(o=>o.id===fixture.capacityPositionId);assert.ok(place);
  // Fieldset accessible name is its native object label; no generated IDs are typed by staff.
  const group=()=>panel().locator('fieldset').filter({has:page.locator('legend').filter({hasText:place.label})});
  await group().getByRole('button',{name:'Remove this limit',exact:true}).click();
  await panel().getByLabel('Choose an object to confirm',{exact:true}).selectOption(fixture.capacityPositionId);
  await panel().getByRole('button',{name:'Add explicit object limit',exact:true}).click();
  assert.equal(await group().getByRole('spinbutton').inputValue(),'','drawn position received automatic capacity');await group().getByRole('spinbutton').fill('1');
  await group().getByRole('combobox').selectOption(fixture.capacityZoneId);
  assert.equal(await panel().getByLabel('Choose an object to confirm',{exact:true}).locator(`option[value="${source.document.objects.find(o=>o.kind==='feature').id}"]`).count(),0,'feature became an allocatable option');
  page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('button',{name:'Settings',exact:true}).click();await panel().getByLabel('Confirmed overall capacity',{exact:true}).waitFor();assert.equal(await panel().getByLabel('Source evidence or reference',{exact:true}).inputValue(),evidence,'cancelled navigation discarded capacity inputs');
  let reviewed=await clickResponse(panel().getByRole('button',{name:'Review capacity and evidence',exact:true}),'POST',capacityPath+'/review',true);assert.equal(reviewed.status(),200,await reviewed.text());
  const reviewHeading=()=>panel().getByRole('heading',{name:'Review exact capacity confirmation',exact:true});await reviewHeading().waitFor();assert.equal(await reviewHeading().evaluate(n=>n===document.activeElement),true);
  await panel().getByLabel('Confirmed overall capacity',{exact:true}).fill('8');assert.equal(await reviewHeading().count(),0,'edited count retained a review');
  await panel().getByLabel('Confirmed overall capacity',{exact:true}).fill('9');reviewed=await clickResponse(panel().getByRole('button',{name:'Review capacity and evidence',exact:true}),'POST',capacityPath+'/review',true);assert.equal(reviewed.status(),200);
  const acknowledgement=panel().getByLabel('I have reviewed these explicit limits, their source evidence and overlap treatment for this published plan.',{exact:true});await acknowledgement.focus();await page.keyboard.press('Space');assert.equal(await acknowledgement.isChecked(),true);
  let requests=0;page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname===capacityPath+'/confirm')requests++;});
  page.once('dialog',dialog=>dialog.dismiss());await panel().getByRole('button',{name:'Record capacity confirmation',exact:true}).click();assert.equal(requests,0,'cancelled confirmation sent a command');
  let lost,key,body,resolve,reject;const boundary=new Promise((yes,no)=>{resolve=yes;reject=no;});
  const lose=async route=>{try{const response=await route.fetch();assert.equal(response.status(),200,await response.text());lost=await response.json();key=(await route.request().allHeaders())['idempotency-key'];body=route.request().postDataJSON();await route.abort();resolve();}catch(error){reject(error);}};
  await page.route('**'+capacityPath+'/confirm',lose);page.once('dialog',dialog=>dialog.accept());await Promise.all([boundary,panel().getByRole('button',{name:'Record capacity confirmation',exact:true}).click()]);
  await panel().getByRole('button',{name:'Retry same action',exact:true}).waitFor();await page.unroute('**'+capacityPath+'/confirm',lose);
  const recovered=await clickResponse(panel().getByRole('button',{name:'Retry same action',exact:true}),'POST',capacityPath+'/confirm');assert.equal(recovered.status(),200);assert.deepEqual(await recovered.json(),lost);assert.equal((await recovered.request().allHeaders())['idempotency-key'],key);assert.deepEqual(recovered.request().postDataJSON(),body);
  await panel().getByText('Capacity confirmation recorded.',{exact:true}).waitFor();
  const currentRecord=(await(await context.request.get(base+capacityPath)).json()).data;assert.equal(currentRecord.selected.document.overallCapacity,9);assert.equal(currentRecord.selected.document.sourceReference,evidence);assert.equal(currentRecord.selected.capacityVersion,before.selected.capacityVersion+1);
  const historical=await clickResponse(panel().getByRole('button',{name:new RegExp('^Capacity confirmation '+before.selected.capacityVersion+' ·')}),'GET',capacityPath);assert.equal(historical.status(),200);assert.deepEqual((await historical.json()).data.selected.document,before.selected.document);await panel().getByText('This is a historical confirmation. Preparing a new confirmation preserves it and reviews against the latest record.',{exact:true}).waitFor();
  await context.close();context=await login();page=await context.newPage();page.setDefaultTimeout(12000);await page.goto(base);await open();await panel().getByText(evidence,{exact:true}).waitFor();
  const start=await clickResponse(region().getByRole('button',{name:'New draft from this revision',exact:true}),'POST',root+`/spaces/${fixture.readableSpaceId}/layouts`);assert.equal(start.status(),201);const next=(await start.json()).data,nextPath=root+'/layouts/'+next.revisionId;
  await region().getByRole('button',{name:'Review saved layout',exact:true}).waitFor();const geometryReview=await clickResponse(region().getByRole('button',{name:'Review saved layout',exact:true}),'POST',nextPath+'/review');assert.equal(geometryReview.status(),200);
  await region().getByLabel('I reviewed this geometry and the listed limitations.',{exact:true}).check();page.once('dialog',dialog=>dialog.accept());const publication=await clickResponse(region().getByRole('button',{name:'Publish reviewed geometry',exact:true}),'POST',nextPath+'/publish');assert.equal(publication.status(),200);
  await panel().getByText('No capacity has been confirmed for this published plan.',{exact:true}).waitFor();assert.equal((await(await context.request.get(base+nextPath+'/capacity')).json()).data.selected,null,'copied geometry inherited capacity confirmation');
  await open();await page.locator('.locale-picker select').selectOption('bs-BA');await page.setViewportSize({width:390,height:844});const bosnian=page.getByRole('region',{name:'Potvrde kapaciteta',exact:true});await bosnian.getByRole('button',{name:'Pripremi potvrdu kapaciteta',exact:true}).waitFor();assert.match(await bosnian.locator('.recorded-capacity').innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);assert.doesNotMatch(await bosnian.locator('.recorded-capacity').innerText(),/\b(?:AM|PM)\b/);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Bosnian capacity view overflows390px');if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/capacity-'+engine.name()+'.png',fullPage:true});
  await page.locator('.locale-picker select').selectOption('en');await page.setViewportSize({width:1280,height:900});
  const capMatch=url=>url.pathname===capacityPath;
  const deny=route=>route.fulfill({status:403,contentType:'application/problem+json',body:JSON.stringify({status:403,code:'FORBIDDEN',title:'Synthetic capacity denial'})});await page.route(capMatch,deny);
  await panel().getByRole('button',{name:'Refresh',exact:true}).click();await region().getByRole('alert').waitFor();assert.equal(await panel().count(),0,'denied capacity remained visible');assert.equal(await region().getByText(evidence,{exact:true}).count(),0);await page.unroute(capMatch,deny);
  await region().getByRole('button',{name:'Refresh',exact:true}).click();
  let release,arrived,delivered;const gate=new Promise(resolve=>{release=resolve;}),arriving=new Promise(resolve=>{arrived=resolve;}),delivery=new Promise(resolve=>{delivered=resolve;});
  const hold=async route=>{const response=await route.fetch();arrived();await gate;await route.fulfill({response});delivered();};await page.route(capMatch,hold);await open(source.revisionNumber,false);await arriving;
  await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Venues & floor plans',exact:true}).click();await open(next.revisionNumber);await panel().getByText('No capacity has been confirmed for this published plan.',{exact:true}).waitFor();release();await delivery;await page.unroute(capMatch,hold);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await panel().getByText('No capacity has been confirmed for this published plan.',{exact:true}).waitFor();assert.equal(await panel().getByText(evidence,{exact:true}).count(),0,'late capacity reply replaced a reopened plan');
  const readOnly=await login(fixture.emailB);try{const p=await readOnly.newPage();await p.goto(base);const r=p.getByRole('region',{name:'Venues & floor plans',exact:true});await r.getByLabel('Choose venue',{exact:true}).selectOption(fixture.readableVenueId);await r.getByLabel('Choose room',{exact:true}).selectOption(fixture.readableSpaceId);await r.getByRole('button',{name:`Revision ${source.revisionNumber} · Published`,exact:true}).click();const cap=p.getByRole('region',{name:'Capacity confirmations',exact:true});await cap.getByText(evidence,{exact:true}).waitFor();assert.equal(await cap.getByRole('button',{name:'Prepare capacity confirmation',exact:true}).count(),0);assert.equal(await cap.getByRole('spinbutton').count(),0);}finally{await readOnly.close();}
  console.log(`PASS ${engine.name()} explicit counts/evidence/overlap, numeric and keyboard controls, stale-review invalidation, cancelled confirmation, exact lost-reply recovery, immutable history, independent-session resume, fresh approval after copied geometry, read-only view, Bosnian390px/24h and denial/held-late-reply cleanup`);
 }finally{await context?.close();await browser.close();}
}
