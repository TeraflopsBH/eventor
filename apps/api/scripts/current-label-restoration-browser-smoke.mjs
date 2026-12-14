import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_CURRENT_LABEL_BASE_URL??'http://localhost:4173',fixture=JSON.parse(process.env.EVENTOR_CURRENT_LABEL_FIXTURE??'null');
assert.ok(fixture?.email?.startsWith('ci-current-label-'));const {org,email}=fixture;
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const context=await browser.newContext(),login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email,password:'CI-only-password-2026',organizationId:org}});assert.equal(login.status(),200,await login.text());
  const csrf=(await login.json()).data.csrfToken,headers={origin:base,'x-csrf-token':csrf};
  async function write(path,data,method='post',key=randomUUID()){const r=await context.request[method](base+'/api'+path,{headers:{...headers,'idempotency-key':key},data});assert.ok(r.ok(),`${path} ${r.status()} ${await r.text()}`);return(await r.json()).data;}
  async function get(path){const r=await context.request.get(base+'/api'+path);assert.equal(r.status(),200,await r.text());return(await r.json()).data;}
  await write('/me/preferences',{locale:'en'},'patch');
  const setLabels=async(person,ids)=>{const profile=await get(`/persons/${person}`);return write(`/persons/${person}/labels`,{expectedRevision:profile.revision,labelIds:ids},'patch');};
  async function makeCase(){
  const tag='SyntheticLabelCorrection'+randomUUID(),source=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:tag,displayName:'Source '+tag}),destination=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:tag,displayName:'Destination '+tag});
  const labels=[];for(const name of ['Return','Keep','Removed','Other'])labels.push(await write(`/organizations/${org}/persons/labels`,{label:name+' '+tag}));
  const [returned,kept,removed,other]=labels;
  await setLabels(source.personId,[returned.labelId,kept.labelId,removed.labelId]);await setLabels(destination.personId,[other.labelId]);
  const comparison=await write(`/persons/${source.personId}/merge-preview`,{destinationPersonId:destination.personId});
  const merged=await write(`/persons/${source.personId}/merge`,{destinationPersonId:destination.personId,sourceRevision:comparison.source.revision,destinationRevision:comparison.destination.revision,reason:'duplicate_profile',reviewId:comparison.reviewId,labelResolution:'move_to_destination'});
  await setLabels(destination.personId,[kept.labelId,other.labelId]);await setLabels(destination.personId,[returned.labelId,kept.labelId,other.labelId]);await write(`/organizations/${org}/persons/labels/${returned.labelId}/retire`);
  const path=`/organizations/${org}/persons/merges/${merged.mergeId}`,strict=await context.request.post(base+'/api'+path+'/restore-preview',{headers});assert.equal(strict.status(),409);assert.equal((await strict.json()).code,'MERGE_LABELS_CHANGED');
  return {tag,source,destination,returned,kept,removed,other,path,merged};
  }
  const {tag,source,destination,returned,kept,removed,other,path,merged}=await makeCase();
  const preview=await write(path+'/restore-labels-preview',{});assert.equal(preview.currentLabelReview,true);assert.equal(preview.missingLabelCount,1);assert.ok(preview.labels.find(l=>l.labelId===returned.labelId).changed);const assignedAt=preview.labels.find(l=>l.labelId===returned.labelId).assignedAt;
  const page=await context.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  async function open(targetTag=tag){await page.goto(base);await page.getByRole('button',{name:'Guest Registry',exact:true}).click();await page.getByRole('button',{name:'Merge history',exact:true}).click();const row=page.getByRole('row').filter({hasText:targetTag});await row.getByRole('button',{name:'Review current labels and records',exact:true}).click();const panel=page.locator('.registry-restoration');await panel.getByRole('heading',{name:'Current transferred labels',exact:true}).waitFor();return panel;}
  let panel=await open();
  await page.locator('.locale-picker select').selectOption('bs-BA');await page.setViewportSize({width:390,height:844});
  await panel.getByRole('heading',{name:'Trenutne prenesene oznake',exact:true}).waitFor();
  assert.match(await panel.innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);
  await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
  await page.locator('.locale-picker select').selectOption('en');await page.setViewportSize({width:1280,height:900});
  const apply=panel.getByRole('button',{name:'Apply reviewed restoration',exact:true});assert.equal(await apply.isDisabled(),true);
  const returnChoice=panel.getByRole('checkbox',{name:'Return label '+returned.label+' to source',exact:true});await returnChoice.focus();await page.keyboard.press('Space');assert.equal(await returnChoice.isChecked(),true);await panel.getByRole('checkbox',{name:'I reviewed these choices and where the current records will remain.',exact:true}).check();assert.equal(await apply.isDisabled(),true);
  await panel.getByRole('checkbox',{name:'Keep removed label assignments removed',exact:true}).check();await panel.getByRole('checkbox',{name:'I reviewed these choices and where the current records will remain.',exact:true}).check();assert.equal(await apply.isDisabled(),false);
  page.once('dialog',d=>d.dismiss());await apply.click();assert.equal((await get(`/persons/${source.personId}`)).status,'merged');
  const attempts=[];let lost=false;await page.route('**/api'+path+'/restore-current-labels',async route=>{attempts.push({key:route.request().headers()['idempotency-key'],body:route.request().postData()});if(!lost){lost=true;const response=await route.fetch();assert.equal(response.status(),200,await response.text());await route.abort('failed');}else await route.continue();});
  page.once('dialog',d=>d.accept());await apply.click();await panel.getByRole('alert').waitFor();assert.equal((await get(`/persons/${source.personId}`)).status,'active');
  page.once('dialog',d=>d.accept());await apply.click();await panel.waitFor({state:'detached'});assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);
  const sourceLabels=await get(`/persons/${source.personId}/labels`),destinationLabels=await get(`/persons/${destination.personId}/labels`);assert.deepEqual(sourceLabels.assignedLabelIds,[returned.labelId]);assert.deepEqual(new Set(destinationLabels.assignedLabelIds),new Set([kept.labelId,other.labelId]));
  const history=await get(`/organizations/${org}/persons/merges`),entry=history.merges.find(m=>m.mergeId===merged.mergeId);assert.deepEqual(entry.labelRestoration,{returnedLabelIds:[returned.labelId],keptLabelIds:[kept.labelId],removedLabelIds:[removed.labelId]});
  await page.getByRole('row').filter({hasText:tag}).getByText('Labels: 1 returned, 1 kept, 1 remain removed.',{exact:true}).waitFor();
  // Retained receipt recovery is independent of the ordinary command cache and current labels.
  await setLabels(source.personId,[]);const replay=await write(path+'/restore-current-labels',JSON.parse(attempts[0].body),'post',attempts[0].key);assert.deepEqual(replay.labelRestoration,entry.labelRestoration);assert.deepEqual((await get(`/persons/${source.personId}/labels`)).assignedLabelIds,[]);
  const later=await makeCase();panel=await open(later.tag);
  const previewPath='**/api'+later.path+'/restore-labels-preview';
  await page.route(previewPath,route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({type:'about:blank',title:'Denied',status:403,code:'FORBIDDEN'})}),{times:1});
  await panel.getByRole('button',{name:'Reload restoration review',exact:true}).click();await panel.getByRole('alert').waitFor();
  assert.equal(await panel.getByRole('checkbox').count(),0);assert.equal(await panel.getByText(later.returned.label,{exact:false}).count(),0);
  await panel.getByRole('button',{name:'Reload restoration review',exact:true}).click();await panel.getByRole('heading',{name:'Current transferred labels',exact:true}).waitFor();
  let received,release,delivered;const capture=new Promise(r=>received=r),gate=new Promise(r=>release=r),done=new Promise(r=>delivered=r);
  await page.route(previewPath,async route=>{const response=await route.fetch();assert.equal(response.status(),200);received();await gate;try{await route.fulfill({response});}finally{delivered();}},{times:1});
  const responseEvent=page.waitForResponse(r=>r.url().endsWith(later.path+'/restore-labels-preview'));
  await panel.getByRole('button',{name:'Reload restoration review',exact:true}).click();await capture;
  await page.getByRole('button',{name:'Merge history',exact:true}).click();await panel.waitFor({state:'detached'});release();await done;await (await responseEvent).finished();
  assert.equal(await page.locator('.registry-restoration').count(),0);
  await page.getByRole('button',{name:'Merge history',exact:true}).click();assert.equal(await page.locator('.registry-restoration').count(),0);
  assert.ok(assignedAt);assert.deepEqual(errors,[]);console.log(`PASS ${engine.name()} current label review, explicit return/keep/removed choices, retired readded assignment, dismissed confirmation, lost-reply exact recovery, retained history and no reapplication`);
  await context.close();
 }finally{await browser.close();}
}
