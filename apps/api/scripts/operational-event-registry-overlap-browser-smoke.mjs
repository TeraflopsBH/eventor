import assert from 'node:assert/strict';
import {chromium,firefox} from 'playwright';

const fixture=JSON.parse(process.env.EVENTOR_CLOSED_OVERLAP_FIXTURE??'null');
assert.ok(fixture?.email?.startsWith('ci-closed-overlap-manager-'));
const base=fixture.baseUrl;assert.equal(base,'http://localhost:4173');
for(const [index,engine] of [chromium,firefox].entries()) {
 const browser=await engine.launch();
 try {
  const context=await browser.newContext({locale:'en',timezoneId:'Europe/Sarajevo'}),errors=[];
  const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:fixture.email,password:fixture.password,organizationId:fixture.org}});assert.equal(login.status(),200);
  const setup=await context.request.post('http://127.0.0.1:18181/'+(index===0?'operational-matching-scenario':'operational-pure-scenario'));assert.equal(setup.status(),200);const scenario=await setup.json();
  const event=scenario.operationalEvent,winner=event.records[index],loser=event.records[1-index];
  const loserName=loser.personId===scenario.source.personId?scenario.source.displayName:scenario.destination.displayName;
  async function read(path){const response=await context.request.get(base+'/api'+path);assert.equal(response.status(),200);return(await response.json()).data;}
  const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base);await page.getByRole('button',{name:'Guest invitations',exact:true}).click();
  await page.getByRole('combobox',{name:/^Event/}).selectOption(event.eventId);
  const invitationRow=page.getByRole('row').filter({has:page.getByRole('cell').filter({hasText:loserName})});
  let revokeRequests=0;page.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname.endsWith(`/invitations/${loser.invitationId}/revoke`))revokeRequests+=1;});
  page.once('dialog',dialog=>dialog.dismiss());await invitationRow.getByRole('button',{name:'Revoke',exact:true}).click();assert.equal(revokeRequests,0);
  const revoked=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/invitations/${loser.invitationId}/revoke`));
  page.once('dialog',dialog=>dialog.accept());await invitationRow.getByRole('button',{name:'Revoke',exact:true}).click();assert.equal((await revoked).status(),201);
  await page.getByRole('button',{name:'Event guests',exact:true}).click();await page.locator('#roster-event').selectOption(event.eventId);
  const guestRow=page.getByRole('row').filter({has:page.getByRole('cell',{name:loserName,exact:true})});
  await guestRow.getByRole('button',{name:'Edit participation',exact:true}).click();await page.locator('#roster-next-status').selectOption('withdrawn');
  const withdrawn=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname.endsWith(`/participations/${loser.participationId}`));
  await guestRow.getByRole('button',{name:'Save',exact:true}).click();assert.equal((await withdrawn).status(),200);
  await guestRow.getByRole('cell',{name:'Withdrawn',exact:true}).waitFor();
  await page.getByRole('button',{name:'Guest Registry',exact:true}).click();await page.getByLabel('Search by name',{exact:true}).fill(scenario.tag);
  await page.locator('form.registry-toolbar').getByRole('button',{name:'Search',exact:true}).click();
  await page.getByRole('row').filter({has:page.getByRole('cell').filter({hasText:scenario.source.displayName})}).getByRole('button',{name:'View profile',exact:true}).click();
  await page.getByRole('button',{name:'Review duplicate profile',exact:true}).click();
  const panel=page.locator('section.registry-merge');await panel.getByLabel('Search for the profile to keep').fill(scenario.tag);
  await panel.getByRole('button',{name:'Search',exact:true}).click();await panel.getByRole('checkbox',{name:'Correct overlapping records in ongoing events',exact:true}).check();
  await panel.getByRole('button',{name:`Compare with ${scenario.destination.displayName}`,exact:true}).click();
  const selector=panel.getByRole('combobox',{name:`Operational guest for ${event.title}`,exact:true});await selector.selectOption(winner.participationId);
  await selector.focus();await page.keyboard.press('Tab');assert.equal(await panel.getByRole('button',{name:'Review these operational choices',exact:true}).evaluate(element=>document.activeElement===element),true);
  const reviewed=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/operational-overlap-merge-preview'));
  await panel.getByRole('button',{name:'Review these operational choices',exact:true}).click();assert.equal((await reviewed).status(),200);
  const commit=panel.getByRole('button',{name:'Merge as duplicate',exact:true});assert.equal(await commit.isDisabled(),true);
  for(const checkbox of await panel.locator('.registry-merge-review').getByRole('checkbox').all())if(!(await checkbox.isChecked()))await checkbox.check();
  assert.equal(await commit.isEnabled(),true);
  // Changed selections cannot commit the old actor-bound review, even if a
  // different choice points at another original record from the same event.
  await selector.selectOption(loser.participationId);assert.equal(await commit.isDisabled(),true);
  await selector.selectOption(winner.participationId);
  await panel.getByRole('checkbox',{name:'I reviewed the chosen operational records. Keep every original record and RSVP fact; the duplicates remain withdrawn.',exact:true}).check();
  page.once('dialog',dialog=>dialog.dismiss());await commit.click();assert.equal((await read(`/persons/${scenario.source.personId}`)).status,'active');
  const path=`**/api/persons/${scenario.source.personId}/operational-overlap-merge`;let lost=false,originalKey,originalBody;
  await page.route(path,async route=>{
   if(!lost){lost=true;originalKey=route.request().headers()['idempotency-key'];originalBody=route.request().postDataJSON();const response=await route.fetch();assert.equal(response.status(),201,await response.text());await route.abort('failed');}
   else await route.continue();
  });
  page.once('dialog',dialog=>dialog.accept());await commit.click();await panel.getByRole('alert').waitFor();
  const historyReads=[],historyFailures=[];
  const historyPath=`/api/organizations/${fixture.org}/persons/merges`;
  const observeHistory=response=>{if(response.request().method()==='GET'&&new URL(response.url()).pathname===historyPath)historyReads.push(response);};
  const observeHistoryFailure=request=>{if(new URL(request.url()).pathname===historyPath)historyFailures.push(request.failure()?.errorText??'unknown');};
  page.on('response',observeHistory);page.on('requestfailed',observeHistoryFailure);
  const saved=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/persons/${scenario.source.personId}/operational-overlap-merge`));
  page.once('dialog',dialog=>dialog.accept());await commit.click();const response=await saved;assert.equal(response.status(),201);
  assert.equal((await response.request().allHeaders())['idempotency-key'],originalKey);assert.deepEqual(response.request().postDataJSON(),originalBody);
  const merged=(await response.json()).data;
  const historyRow=page.getByRole('row').filter({hasText:scenario.tag}).filter({has:page.getByRole('button',{name:'Restore source profile',exact:true})});
  // Response headers alone do not prove the client consumed its retry and
  // finished loading/rendering history. Keep interception until that boundary.
  try{
   await historyRow.getByText('Reviewed operational records preserved in 1 ongoing events.',{exact:true}).waitFor();
   assert.ok(historyReads.length>0,'Recovered merge must load fresh browser history');
   const historyResponse=historyReads.at(-1);assert.equal(historyResponse.status(),200);
   const history=(await historyResponse.json()).data;
   const entry=history.merges.find(item=>item.mergeId===merged.mergeId);
   assert.equal(entry?.operationalRecordsPreserved,true);assert.equal(entry.operationalOverlapEventCount,1);
  }catch(failure){
   console.error('Synthetic operational history failure',JSON.stringify({engine:engine.name(),errors,mergeId:merged.mergeId,
    historyStatuses:historyReads.map(reply=>reply.status()),historyFailures,body:await page.locator('body').innerText()}));
   throw failure;
  }
  await page.unroute(path);page.off('response',observeHistory);page.off('requestfailed',observeHistoryFailure);
  const roster=await read(`/events/${event.eventId}/participations?offset=0`);assert.equal(roster.people.length,2);
  assert.equal(roster.people.find(record=>record.participationId===loser.participationId).status,'withdrawn');
  const restored=page.waitForResponse(reply=>reply.request().method()==='POST'&&new URL(reply.url()).pathname.endsWith(`/merges/${merged.mergeId}/restore`));
  page.once('dialog',dialog=>dialog.accept());await historyRow.getByRole('button',{name:'Restore source profile',exact:true}).click();assert.equal((await restored).status(),200);
  assert.equal((await read(`/persons/${scenario.source.personId}`)).status,'active');
  const after=await read(`/events/${event.eventId}/participations?offset=0`);assert.deepEqual(after.people,roster.people);
  const language=page.waitForResponse(reply=>reply.request().method()==='PATCH'&&new URL(reply.url()).pathname.endsWith('/me/preferences'));
  await page.locator('.locale-picker select').selectOption('bs-BA');assert.equal((await language).status(),200);
  await page.waitForFunction(()=>document.documentElement.lang==='bs-BA');await page.setViewportSize({width:390,height:844});
  await page.getByRole('row').filter({hasText:scenario.tag}).getByText('Pregledani operativni zapisi sačuvani na 1 događaja u toku.',{exact:true}).waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Bosnian operational history overflows390px');
  // Both engines use the same synthetic account; its persisted locale survives
  // a new browser context. Restore the baseline after this Bosnian assertion.
  const english=page.waitForResponse(reply=>reply.request().method()==='PATCH'&&new URL(reply.url()).pathname.endsWith('/me/preferences'));
  await page.locator('.locale-picker select').selectOption('en');assert.equal((await english).status(),200);
  await page.waitForFunction(()=>document.documentElement.lang==='en');
  await page.setViewportSize({width:1280,height:900});
  const another=await context.request.post('http://127.0.0.1:18181/operational-ready-scenario');assert.equal(another.status(),200);const correction=await another.json();
  async function openCorrection(){
   await page.getByLabel('Search by name',{exact:true}).fill(correction.tag);
   await page.locator('form.registry-toolbar').getByRole('button',{name:'Search',exact:true}).click();
   await page.getByRole('row').filter({has:page.getByRole('cell').filter({hasText:correction.source.displayName})}).getByRole('button',{name:'View profile',exact:true}).click();
   await page.getByRole('button',{name:'Review duplicate profile',exact:true}).click();
   await panel.getByLabel('Search for the profile to keep').fill(correction.tag);await panel.getByRole('button',{name:'Search',exact:true}).click();
   await panel.getByRole('checkbox',{name:'Correct overlapping records in ongoing events',exact:true}).check();
  }
  await openCorrection();
  const reviewPath=`**/api/persons/${correction.source.personId}/operational-overlap-merge-preview`;
  let release,arrived,delivered,heldReview;
  const hold=new Promise(resolve=>{release=resolve;}),boundary=new Promise(resolve=>{arrived=resolve;}),delivery=new Promise(resolve=>{delivered=resolve;});
  const oldResponse=async route=>{
   if(heldReview){await route.continue();return;}
   const reply=await route.fetch();assert.equal(reply.status(),200);heldReview=(await reply.json()).data.reviewId;arrived();await hold;await route.fulfill({response:reply});delivered();
  };
  await page.route(reviewPath,oldResponse);
  await panel.getByRole('button',{name:`Compare with ${correction.destination.displayName}`,exact:true}).click();await boundary;
  await page.getByRole('button',{name:'Close',exact:true}).click();assert.equal(await panel.count(),0);
  await openCorrection();await panel.getByRole('button',{name:`Compare with ${correction.destination.displayName}`,exact:true}).click();
  const correctionEvent=correction.operationalEvent;
  await panel.getByRole('combobox',{name:`Operational guest for ${correctionEvent.title}`,exact:true}).selectOption(correction.operationalChoices[0].participationId);
  const fresh=page.waitForResponse(reply=>reply.request().method()==='POST'&&new URL(reply.url()).pathname.endsWith(`/persons/${correction.source.personId}/operational-overlap-merge-preview`));
  await panel.getByRole('button',{name:'Review these operational choices',exact:true}).click();const currentReview=(await(await fresh).json()).data;assert.notEqual(currentReview.reviewId,heldReview);assert.equal(currentReview.blocker,null);
  await panel.getByRole('cell',{name:correction.sourceEmail,exact:false}).waitFor();
  release();await delivery;await page.unroute(reviewPath,oldResponse);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await panel.getByRole('button',{name:'Merge as duplicate',exact:true}).count(),1,'delivered old review replaced the current eligible review');
  assert.equal(await panel.getByRole('combobox',{name:`Operational guest for ${correctionEvent.title}`,exact:true}).inputValue(),correction.operationalChoices[0].participationId);
  const bosnianReview=page.waitForResponse(reply=>reply.request().method()==='PATCH'&&new URL(reply.url()).pathname.endsWith('/me/preferences'));
  await page.locator('.locale-picker select').selectOption('bs-BA');assert.equal((await bosnianReview).status(),200);
  await page.waitForFunction(()=>document.documentElement.lang==='bs-BA');await page.setViewportSize({width:390,height:844});
  await panel.getByRole('heading',{name:'Odaberite operativne zapise gostiju',exact:true}).waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Bosnian operational selection overflows390px');
  await page.route(reviewPath,route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'FORBIDDEN',title:'Permission unavailable'})}));
  await panel.getByRole('button',{name:'Pregledaj ove operativne odabire',exact:true}).click();await panel.getByRole('alert').waitFor();
  assert.equal(await panel.locator('.operational-overlap-choices').count(),0);assert.equal(await panel.locator('.registry-merge-review').count(),0);
  assert.equal((await panel.innerText()).includes(correction.sourceEmail),false);await page.unroute(reviewPath);
  const finalEnglish=page.waitForResponse(reply=>reply.request().method()==='PATCH'&&new URL(reply.url()).pathname.endsWith('/me/preferences'));
  await page.locator('.locale-picker select').selectOption('en');assert.equal((await finalEnglish).status(),200);
  await page.waitForFunction(()=>document.documentElement.lang==='en');
  assert.deepEqual(errors,[]);console.log(`PASS ${engine.name()} ordinary revoke/withdraw, explicit operational choice, changed-selection fence, separate acknowledgements, cancel/lost-reply recovery, preserved roster/history/restoration and Bosnian390px`);
 } finally {await browser.close();}
}
