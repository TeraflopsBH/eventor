import assert from 'node:assert/strict';
import {chromium,firefox} from 'playwright';
const f=JSON.parse(process.env.EVENTOR_CLOSED_OVERLAP_FIXTURE??'null');
assert.ok(f?.email?.startsWith('ci-closed-overlap-manager-'));assert.ok(f.email.endsWith('@example.invalid'));
const base=f.baseUrl;assert.equal(base,'http://localhost:4173');const control='http://127.0.0.1:18181';
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();
 try{
  const context=await browser.newContext(),errors=[];
  const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:f.email,password:f.password,organizationId:f.org}});assert.equal(login.status(),200);
  const setup=await context.request.post(control+'/scenario');assert.equal(setup.status(),200);const s=await setup.json();
  const read=async(path,client=context.request)=>{const r=await client.get(base+'/api'+path);assert.equal(r.status(),200,`${path}: ${r.status()}`);return(await r.json()).data;};
  const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);await page.getByRole('button',{name:'Guest Registry',exact:true}).click();
  await page.getByLabel('Search by name',{exact:true}).fill(s.tag);
  await page.locator('form.registry-toolbar').getByRole('button',{name:'Search',exact:true}).click();
  await page.getByRole('row').filter({has:page.getByRole('cell').filter({hasText:s.source.displayName})}).getByRole('button',{name:'View profile',exact:true}).click();
  await page.getByRole('button',{name:'Review duplicate profile',exact:true}).click();
  const panel=page.locator('section.registry-merge');
  await panel.getByLabel('Search for the profile to keep').fill(s.tag);
  await panel.getByRole('button',{name:'Search',exact:true}).click();
  await panel.getByRole('button',{name:`Compare with ${s.destination.displayName}`,exact:true}).click();
  await panel.getByText('The profiles have participation records in the same event. Review the event records separately before merging.',{exact:true}).waitFor();
  assert.equal(await panel.getByRole('button',{name:'Merge as duplicate',exact:true}).count(),0,'legacy mode offered an ongoing merge');
  await panel.getByRole('checkbox',{name:'Review overlapping records in closed events',exact:true}).check();
  await panel.getByRole('button',{name:`Compare with ${s.destination.displayName}`,exact:true}).click();
  await panel.getByRole('heading',{name:'Overlapping closed events (3)',exact:true}).waitFor();
  await panel.getByRole('cell',{name:s.sourceEmail,exact:false}).waitFor();
  const commit=panel.getByRole('button',{name:'Merge as duplicate',exact:true});assert.equal(await commit.isEnabled(),false);
  for(const name of [
   'Move every source contact to the profile kept, preserving consent, primary status and verification.',
   'Move every source-system reference to the profile kept, preserving its identifier and value.',
   'I reviewed these relationships and agree to transfer the active source links unchanged.',
   'I reviewed these labels and agree to transfer the source assignments unchanged.',
  ])await panel.getByRole('checkbox',{name,exact:true}).check();
  assert.equal(await commit.isEnabled(),false,'closed preservation needs its own acknowledgement');
  const preserve=panel.getByRole('checkbox',{name:'I reviewed these closed events and want to preserve all original records from both profiles separately.',exact:true});
  await preserve.focus();await page.keyboard.press('Space');assert.equal(await preserve.isChecked(),true);
  page.once('dialog',d=>d.dismiss());await commit.click();assert.equal((await read(`/persons/${s.source.personId}`)).status,'active');
  let merged,firstKey,firstBody,finish;
  const committed=new Promise(resolve=>{finish=resolve;});
  const pattern=`**/persons/${s.source.personId}/closed-overlap-merge`;
  const loseReply=async route=>{const r=await route.fetch();assert.equal(r.status(),201);merged=(await r.json()).data;firstKey=(await route.request().allHeaders())['idempotency-key'];firstBody=route.request().postDataJSON();await route.abort();finish();};
  await page.route(pattern,loseReply);page.once('dialog',d=>d.accept());await commit.click();await committed;
  await panel.getByRole('alert').waitFor();assert.equal((await read(`/persons/${s.source.personId}`)).status,'merged');
  await page.unroute(pattern,loseReply);
  const retried=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/persons/${s.source.personId}/closed-overlap-merge`));
  page.once('dialog',d=>d.accept());await commit.click();const retry=await retried;assert.equal(retry.status(),201);
  assert.equal((await retry.request().allHeaders())['idempotency-key'],firstKey);assert.deepEqual(retry.request().postDataJSON(),firstBody);assert.deepEqual((await retry.json()).data,merged);
  const historyRow=page.locator('section.registry-merge').getByRole('row').filter({hasText:s.tag});
  await historyRow.getByText('Original overlapping records preserved in 3 closed events.',{exact:true}).waitFor();
  await page.locator('.locale-picker select').selectOption('bs-BA');await page.setViewportSize({width:390,height:844});
  await historyRow.getByText('Izvorni preklapajući zapisi sačuvani na 3 završenih događaja.',{exact:true}).waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Bosnian merge history overflows390px');
  const historyText=await page.locator('section.registry-merge').innerText();assert.match(historyText,/\d{2}\.\d{2}\.\d{4}\s+\d{2}:\d{2}/);assert.doesNotMatch(historyText,/\b(?:AM|PM)\b/);
  await page.locator('.locale-picker select').selectOption('en');await page.setViewportSize({width:1280,height:900});
  const rosterPage=await context.newPage();await rosterPage.goto(base);await rosterPage.getByRole('button',{name:'Event guests',exact:true}).click();
  await rosterPage.locator('#roster-event').selectOption(s.events[0].eventId);
  for(const name of [s.source.displayName,s.destination.displayName])await rosterPage.getByRole('cell',{name,exact:true}).waitFor();
  assert.equal((await read(`/events/${s.events[0].eventId}/participations?offset=0`)).people.length,2);await rosterPage.close();
  for(const [index,token] of s.tokens.entries()){
   const guest=await browser.newContext(),guestPage=await guest.newPage();guestPage.on('pageerror',e=>errors.push(e.message));
   await guestPage.goto(base+'/guest/invitation#token='+token);assert.equal(new URL(guestPage.url()).hash,'');
   if(s.guestBefore[index].status===200)await guestPage.getByRole('heading',{name:s.events[0].title,exact:true}).waitFor();else await guestPage.getByRole('alert').waitFor();
   const response=await guest.request.get(base+'/api/guest/invitation/me',{headers:{'x-guest-invitation-token':token}});const payload=await response.json();
   assert.deepEqual({status:response.status(),data:payload.data??null,code:payload.code??null},s.guestBefore[index]);
   assert.equal((await guestPage.locator('body').innerText()).includes('Synthetic closed VIP'),false);await guest.close();
  }
  const restored=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/merges/${merged.mergeId}/restore`));
  page.once('dialog',d=>d.accept());await historyRow.getByRole('button',{name:'Restore source profile',exact:true}).click();assert.equal((await restored).status(),200);
  assert.equal((await read(`/persons/${s.source.personId}`)).status,'active');
  for(const event of s.events){const roster=await read(`/events/${event.eventId}/participations?offset=0`);assert.equal(roster.people.length,2);for(const p of event.participations)assert.ok(roster.people.some(r=>r.participationId===p.participationId));}
  // Deliver an old successful review after closing/reopening the profile and obtaining a newer review.
  const correction=await context.request.post(control+'/scenario');assert.equal(correction.status(),200);const c=await correction.json();
  async function openCorrection(){
   await page.getByLabel('Search by name',{exact:true}).fill(c.tag);
   await page.locator('form.registry-toolbar').getByRole('button',{name:'Search',exact:true}).click();
   await page.getByRole('row').filter({has:page.getByRole('cell').filter({hasText:c.source.displayName})}).getByRole('button',{name:'View profile',exact:true}).click();
   await page.getByRole('button',{name:'Review duplicate profile',exact:true}).click();
   await panel.getByLabel('Search for the profile to keep').fill(c.tag);
   await panel.getByRole('button',{name:'Search',exact:true}).click();
   await panel.getByRole('checkbox',{name:'Review overlapping records in closed events',exact:true}).check();
  }
  await openCorrection();
  const reviewPattern=`**/persons/${c.source.personId}/closed-overlap-merge-preview`;
  let release,arrived,delivered;
  const held=new Promise(resolve=>{release=resolve;}),atBoundary=new Promise(resolve=>{arrived=resolve;}),delivery=new Promise(resolve=>{delivered=resolve;});
  let oldReview;
  const holdReview=async route=>{if(oldReview){await route.continue();return;}const response=await route.fetch();assert.equal(response.status(),200);oldReview=(await response.json()).data.reviewId;arrived();await held;await route.fulfill({response});delivered();};
  await page.route(reviewPattern,holdReview);
  await panel.getByRole('button',{name:`Compare with ${c.destination.displayName}`,exact:true}).click();await atBoundary;
  await page.getByRole('button',{name:'Close',exact:true}).click();assert.equal(await panel.count(),0);
  await openCorrection();
  const freshReview=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/persons/${c.source.personId}/closed-overlap-merge-preview`));
  await panel.getByRole('button',{name:`Compare with ${c.destination.displayName}`,exact:true}).click();
  const fresh=(await(await freshReview).json()).data;assert.notEqual(fresh.reviewId,oldReview);
  await panel.getByRole('heading',{name:'Overlapping closed events (3)',exact:true}).waitFor();
  release();await delivery;await page.unroute(reviewPattern,holdReview);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  for(const box of await panel.locator('.registry-merge-review').getByRole('checkbox').all())if(!(await box.isChecked()))await box.check();
  const denyPattern=`**/persons/${c.source.personId}/closed-overlap-merge`;
  let deniedBody;
  await page.route(denyPattern,async route=>{deniedBody=route.request().postDataJSON();await route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'FORBIDDEN',message:'Synthetic current authority denied'})});});
  page.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'Merge as duplicate',exact:true}).click();
  await panel.getByRole('alert').waitFor();assert.equal(deniedBody.reviewId,fresh.reviewId,'late review replaced the newer review');
  assert.equal(await panel.getByRole('button',{name:'Merge as duplicate',exact:true}).count(),0);
  assert.equal(await panel.getByRole('cell',{name:c.sourceEmail,exact:false}).count(),0,'denial retained private contact review');
  assert.equal((await read(`/persons/${c.source.personId}`)).status,'active');await page.unroute(denyPattern);
  assert.deepEqual(errors,[]);await context.close();
  console.log(`PASS ${engine.name()} closed-overlap review/all acknowledgements/cancelled confirmation/exact lost-reply recovery, preserved dual historical roster/public projections, restoration/history, Bosnian390px/24-hour keyboard acknowledgement, delivered-late review isolation and denied private-state cleanup`);
 }finally{await browser.close();}
}
