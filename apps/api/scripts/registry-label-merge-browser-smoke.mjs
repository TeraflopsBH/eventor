import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_LABEL_MERGE_BROWSER_BASE_URL??'http://localhost:4173';const org='10000000-0000-0000-0000-00000000000a';
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const context=await browser.newContext();const login=await context.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:'ci-extended-a@example.invalid',organizationSlug:'ci-tenant-a',password:'CI-only-password-2026'}});assert.equal(login.status(),200);const csrf=(await login.json()).data.csrfToken;
  const write=async(path,data,method='post')=>{const response=await context.request[method](base+'/api'+path,{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data});assert.ok(response.ok(),`${path}: ${response.status()} ${await response.text()}`);return(await response.json()).data;};
  const get=async path=>{const response=await context.request.get(base+'/api'+path);assert.equal(response.status(),200,await response.text());return(await response.json()).data;};
  await write('/me/preferences',{locale:'en'},'patch');const tag=`LabelMerge${randomUUID()}`;
  const source=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:tag,displayName:`Source ${tag}`});
  const destination=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:tag,displayName:`Destination ${tag}`});
  const vip=await write(`/organizations/${org}/persons/labels`,{label:`VIP ${tag}`});const retired=await write(`/organizations/${org}/persons/labels`,{label:`Retired ${tag}`});const keep=await write(`/organizations/${org}/persons/labels`,{label:`Destination ${tag}`});
  await write(`/persons/${source.personId}/labels`,{expectedRevision:1,labelIds:[vip.labelId,retired.labelId]},'patch');
  await write(`/persons/${destination.personId}/labels`,{expectedRevision:1,labelIds:[keep.labelId]},'patch');await write(`/organizations/${org}/persons/labels/${retired.labelId}/retire`);
  const page=await context.newPage();page.setDefaultTimeout(12000);await page.goto(base);await page.getByRole('button',{name:'Guest Registry',exact:true}).click();
  await page.getByLabel('Search by name',{exact:true}).fill(tag);await page.locator('form.registry-toolbar').getByRole('button',{name:'Search',exact:true}).click();
  await page.getByRole('row').filter({hasText:`Source ${tag}`}).getByRole('button',{name:'View profile',exact:true}).click();await page.getByRole('button',{name:'Review duplicate profile',exact:true}).click();
  await page.getByRole('button',{name:`Compare with Destination ${tag}`,exact:true}).click();const review=page.locator('.registry-merge');
  await review.getByRole('listitem').filter({hasText:vip.label}).waitFor();await review.getByRole('listitem').filter({hasText:retired.label}).locator('span').waitFor();
  const commit=review.getByRole('button',{name:'Merge as duplicate',exact:true});assert.equal(await commit.isDisabled(),true);
  await review.getByRole('checkbox',{name:'I reviewed these labels and agree to transfer the source assignments unchanged.',exact:true}).check();
  page.once('dialog',dialog=>dialog.dismiss());await commit.click();assert.equal((await get(`/persons/${source.personId}/labels`)).assignedLabelIds.length,2);
  const saved=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`/persons/${source.personId}/merge`));page.once('dialog',dialog=>dialog.accept());await commit.click();const response=await saved;assert.equal(response.status(),201,await response.text());const merge=(await response.json()).data;assert.equal(response.request().postDataJSON().labelResolution,'move_to_destination');
  const target=await get(`/persons/${destination.personId}/labels`);assert.deepEqual([...target.assignedLabelIds].sort(),[vip.labelId,retired.labelId,keep.labelId].sort());assert.equal((await get(`/persons/${source.personId}/labels`)).assignedLabelIds.length,0);
  const replay=await context.request.post(response.url(),{headers:await response.request().allHeaders(),data:response.request().postDataJSON()});assert.equal(replay.status(),201);assert.deepEqual((await replay.json()).data,merge);
  const history=page.getByRole('row').filter({hasText:tag}).filter({has:page.getByRole('button',{name:'Restore source profile',exact:true})});await history.getByRole('button',{name:'Review current records',exact:true}).click();const correction=page.locator('.registry-restoration');await correction.getByRole('listitem').filter({hasText:vip.label}).waitFor();await correction.getByRole('button',{name:'Close',exact:true}).click();const restored=page.waitForResponse(item=>item.request().method()==='POST'&&item.url().endsWith(`/merges/${merge.mergeId}/restore`));page.once('dialog',dialog=>dialog.accept());await history.getByRole('button',{name:'Restore source profile',exact:true}).click();assert.equal((await restored).status(),200);
  assert.deepEqual((await get(`/persons/${source.personId}/labels`)).assignedLabelIds.sort(),[vip.labelId,retired.labelId].sort());assert.deepEqual((await get(`/persons/${destination.personId}/labels`)).assignedLabelIds,[keep.labelId]);
  // Initial overlapping assignments are corrected through the ordinary
  // revision-checked labels command. No merge or definition retirement is implicit.
  const sorted=ids=>[...ids].sort();
  const labels=person=>get(`/persons/${person.personId}/labels`);
  async function pair(retire=false){
   const token=`LC-${engine.name()}-${randomUUID().slice(0,8)}`;
   const from=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:token,displayName:`Source ${token}`});
   const to=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:token,displayName:`Destination ${token}`});
   const shared=await write(`/organizations/${org}/persons/labels`,{label:`VIP ${token} <b>literal</b>`});
   const left=await write(`/organizations/${org}/persons/labels`,{label:`Source only ${token}`});
   const right=await write(`/organizations/${org}/persons/labels`,{label:`Destination only ${token}`});
   await write(`/persons/${from.personId}/labels`,{expectedRevision:from.revision,labelIds:[shared.labelId,left.labelId]},'patch');
   await write(`/persons/${to.personId}/labels`,{expectedRevision:to.revision,labelIds:[shared.labelId,right.labelId]},'patch');
   if(retire)await write(`/organizations/${org}/persons/labels/${shared.labelId}/retire`);
   return{token,from:{...from,displayName:`Source ${token}`},to:{...to,displayName:`Destination ${token}`},shared,left,right};
  }
  async function openPair(item){
   await page.goto(base);await page.getByRole('button',{name:'Guest Registry',exact:true}).click();
   await page.getByLabel('Search by name',{exact:true}).fill(item.token);
   await page.locator('form.registry-toolbar').getByRole('button',{name:'Search',exact:true}).click();
   await page.getByRole('row').filter({hasText:item.from.displayName}).getByRole('button',{name:'View profile',exact:true}).click();
   await page.getByRole('button',{name:'Review duplicate profile',exact:true}).click();
   const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(`/persons/${item.from.personId}/merge-preview`));
   await page.getByRole('button',{name:`Compare with ${item.to.displayName}`,exact:true}).click();
   const prior=(await(await response).json()).data;
   const panel=page.locator('.registry-merge');await panel.getByRole('heading',{name:'Resolve overlapping labels',exact:true}).waitFor();
   assert.equal(prior.blocker,'label_conflict');assert.equal(await panel.locator('.label-conflict-list li').count(),2);
   assert.equal(await panel.locator('.label-conflict-list b').count(),0,'label text was interpreted as markup');
   return{panel,prior};
  }
  const row=(panel,item,side)=>panel.locator(`.label-conflict-list [data-label-profile="${side}"][data-label-id="${item.shared.labelId}"]`);
  for(const side of ['source','destination']){
   const item=await pair(side==='destination');const {panel,prior}=await openPair(item);
   const selected=side==='source'?item.from:item.to;
   const before=await labels(selected);
   page.once('dialog',dialog=>dialog.dismiss());await row(panel,item,side).getByRole('button').click();
   assert.deepEqual(await labels(selected),before,'cancelled correction changed assignments');
   const extra=[];
   if(side==='source'){
    const added=await write(`/organizations/${org}/persons/labels`,{label:`Concurrent ${item.token}`});extra.push(added.labelId);
    await write(`/persons/${item.from.personId}/labels`,{expectedRevision:before.revision,labelIds:[...before.assignedLabelIds,added.labelId]},'patch');
    const stale=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().endsWith(`/persons/${selected.personId}/labels`));
    page.once('dialog',dialog=>dialog.accept());await row(panel,item,side).getByRole('button').click();assert.equal((await stale).status(),412);
    await panel.getByRole('alert').waitFor();assert.equal(await panel.locator('.label-conflict-list').count(),0);
    assert.deepEqual(sorted((await labels(selected)).assignedLabelIds),sorted([...before.assignedLabelIds,added.labelId]),'stale correction overwrote a concurrent edit');
    await panel.getByRole('button',{name:`Compare with ${item.to.displayName}`,exact:true}).click();
    await panel.getByRole('heading',{name:'Resolve overlapping labels',exact:true}).waitFor();
   }
   const current=await labels(selected),writes=[];
   const observe=request=>{if(request.method()==='POST'&&request.url().endsWith(`/persons/${item.from.personId}/merge`))writes.push(request);};page.on('request',observe);
   const saving=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().endsWith(`/persons/${selected.personId}/labels`));
   const fresh=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(`/persons/${item.from.personId}/merge-preview`));
   page.once('dialog',dialog=>{assert.ok(dialog.message().includes('saves immediately'));return dialog.accept();});
   await row(panel,item,side).getByRole('button').click();const saved=await saving;assert.equal(saved.status(),200);
   assert.equal(saved.request().postDataJSON().expectedRevision,current.revision);
   assert.deepEqual(sorted(saved.request().postDataJSON().labelIds),sorted(current.assignedLabelIds.filter(id=>id!==item.shared.labelId)));
   const refreshed=(await(await fresh).json()).data;assert.equal(refreshed.blocker,null);assert.notEqual(refreshed.reviewId,prior.reviewId);
   const acknowledgement=panel.getByRole('checkbox',{name:'I reviewed these labels and agree to transfer the source assignments unchanged.',exact:true});await acknowledgement.waitFor();assert.equal(await acknowledgement.isChecked(),false);
   assert.equal(writes.length,0,'independent correction submitted a merge');
   assert.equal(await panel.locator('#registry-merge-heading').evaluate(element=>element===document.activeElement),true);
   const sourceIds=side==='source'?[item.left.labelId,...extra]:[item.shared.labelId,item.left.labelId];
   const destinationIds=side==='destination'?[item.right.labelId]:[item.shared.labelId,item.right.labelId];
   assert.deepEqual(sorted((await labels(item.from)).assignedLabelIds),sorted(sourceIds));
   assert.deepEqual(sorted((await labels(item.to)).assignedLabelIds),sorted(destinationIds));
   if(side==='destination')assert.equal((await labels(item.from)).labels.find(label=>label.labelId===item.shared.labelId).retired,true,'correction changed the retired definition');
   await acknowledgement.check();const merging=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(`/persons/${item.from.personId}/merge`));
   page.once('dialog',dialog=>dialog.accept());await panel.getByRole('button',{name:'Merge as duplicate',exact:true}).click();const mergedResponse=await merging;assert.equal(mergedResponse.status(),201);const merged=(await mergedResponse.json()).data;
   assert.deepEqual(sorted((await labels(item.to)).assignedLabelIds),sorted([...sourceIds,...destinationIds]));assert.equal(writes.length,1);
   const entry=page.getByRole('row').filter({hasText:item.token}).filter({has:page.getByRole('button',{name:'Restore source profile',exact:true})});
   const restoring=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(`/merges/${merged.mergeId}/restore`));
   page.once('dialog',dialog=>dialog.accept());await entry.getByRole('button',{name:'Restore source profile',exact:true}).click();assert.equal((await restoring).status(),200);
   assert.deepEqual(sorted((await labels(item.from)).assignedLabelIds),sorted(sourceIds),'restoration recreated a separately removed source assignment');
   assert.deepEqual(sorted((await labels(item.to)).assignedLabelIds),sorted(destinationIds),'restoration recreated a separately removed destination assignment');
   page.off('request',observe);
  }
  const denied=await pair();let {panel}=await openPair(denied);
  const deniedUrl=`**/api/persons/${denied.from.personId}/labels`;
  await page.route(deniedUrl,route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'FORBIDDEN',message:'Synthetic label management revoked'})}),{times:1});
  page.once('dialog',dialog=>dialog.accept());await row(panel,denied,'source').getByRole('button').click();await panel.getByRole('alert').waitFor();
  assert.equal(await panel.locator('.label-conflict-list,.table-scroll').count(),0,'denial retained private correction choices');assert.ok(!(await panel.innerText()).includes(denied.shared.label));
  assert.deepEqual(sorted((await labels(denied.from)).assignedLabelIds),sorted([denied.shared.labelId,denied.left.labelId]));
  const late=await pair();({panel}=await openPair(late));let release,entered,finished;
  const gate=new Promise(resolve=>{release=resolve;}),observed=new Promise(resolve=>{entered=resolve;}),completed=new Promise(resolve=>{finished=resolve;});
  const lateUrl=`**/api/persons/${late.from.personId}/labels`,reads=[];
  const observePreview=request=>{if(request.method()==='POST'&&request.url().endsWith(`/persons/${late.from.personId}/merge-preview`))reads.push(request);};page.on('request',observePreview);
  await page.route(lateUrl,async route=>{const response=await route.fetch();assert.equal(response.status(),200);entered();await gate;try{await route.fulfill({response});}finally{finished();}},{times:1});
  page.once('dialog',dialog=>dialog.accept());await row(panel,late,'source').getByRole('button').click();await observed;
  assert.deepEqual((await labels(late.from)).assignedLabelIds,[late.left.labelId],'held correction did not actually commit');
  const returned=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().endsWith(`/persons/${late.from.personId}/labels`));
  await page.getByRole('button',{name:'Events',exact:true}).click();release();await finished;await(await returned).finished();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(reads.length,0,'late correction started an old comparison after navigation');assert.equal(await page.locator('.registry-merge').count(),0);page.off('request',observePreview);
  const bosnian=await pair(true);({panel}=await openPair(bosnian));await page.locator('.locale-picker select').selectOption('bs-BA');await page.setViewportSize({width:390,height:844});
  await panel.getByRole('heading',{name:'Razriješite preklapanje oznaka',exact:true}).waitFor();
  const box=await panel.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=390);assert.equal(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth),true,'label correction overflowed mobile width');
  const refreshed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(`/persons/${bosnian.from.personId}/merge-preview`));
  page.once('dialog',dialog=>{assert.ok(dialog.message().includes('zasebno'));return dialog.accept();});await row(panel,bosnian,'source').getByRole('button').click();assert.equal((await(await refreshed).json()).data.blocker,null);
  await panel.getByText('Dodjela oznake je uklonjena. Pregledajte osvježeno poređenje i zasebno potvrdite eventualno spajanje.',{exact:true}).waitFor();assert.deepEqual((await labels(bosnian.from)).assignedLabelIds,[bosnian.left.labelId]);
  await context.close();console.log(`PASS ${engine.name()} reviewed label transfer/restoration, explicit source/destination overlap correction, cancellation/stale revision, retired definitions, fresh review/separate merge, preserved correction on restoration, denied/late cleanup and Bosnian mobile`);
 }finally{await browser.close();}
}
