import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const fixture=JSON.parse(process.env.EVENTOR_VENUE_LAYOUT_FIXTURE??'null');assert.equal(fixture?.kind,'eventor-native-layout-owned-v1');
const base=process.env.EVENTOR_VENUE_LAYOUT_BROWSER_BASE_URL??'http://localhost:4173',root=`/api/organizations/${fixture.org}`;
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();let context;
 try{
  async function login(email=fixture.emailA){
   const c=await browser.newContext({viewport:{width:1280,height:900}});
   const response=await c.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email,password:'CI-only-password-2026',organizationId:fixture.org}});assert.equal(response.status(),200,await response.text());
   const csrf=(await c.cookies()).find(cookie=>cookie.name==='__Host-eventor_csrf').value;
   assert.equal((await c.request.patch(base+'/api/me/preferences',{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{locale:'en'}})).status(),200);
   return c;
  }
  context=await login();let page=await context.newPage();page.setDefaultTimeout(12000);await page.goto(base);
  const region=()=>page.getByRole('region',{name:'Venues & floor plans',exact:true});
  const editor=()=>page.getByRole('region',{name:'Native floor-plan editor',exact:true});
  const inspector=()=>editor().getByRole('complementary',{name:'Object properties',exact:true});
  async function clickResponse(button,method,path,keyboard=false){
   await button.click({trial:true});
   if(keyboard)await button.focus();
   const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname===path),keyboard?page.keyboard.press('Enter'):button.click()]);
   return response;
  }
  async function field(label,value,container=inspector()){
   const input=container.getByLabel(label,{exact:true});await input.fill(String(value));await input.press('Tab');
  }
  async function add(kind,label,{x=1000,y=1000,width=1000,height=1000,shape='rectangle'}={}){
   await editor().getByLabel('New object type',{exact:true}).selectOption(kind);
   if(shape!=='rectangle')await editor().getByLabel('Drawing tool',{exact:true}).selectOption(shape);
   await editor().getByRole('button',{name:'Add object with numeric controls',exact:true}).click();
   await field('Object label',label);if(kind!=='label'){
    await field('X position',x);await field('Y position',y);await field('Width',width);await field('Height',height);
   }
   return await inspector().getByLabel('Selected object',{exact:true}).inputValue();
  }
  const tag=engine.name()+' '+randomUUID().slice(0,8),venueName='Synthetic native browser '+tag,roomName='Synthetic browser room '+tag;
  await region().getByRole('button',{name:'New venue',exact:true}).click();await region().getByLabel('Venue name',{exact:true}).fill(venueName);
  const venueReply=await clickResponse(region().getByRole('button',{name:'Create venue',exact:true}),'POST',root+'/venues');assert.equal(venueReply.status(),201,await venueReply.text());const venueId=(await venueReply.json()).data.venueId;
  await region().getByRole('button',{name:'New room',exact:true}).click();await region().getByLabel('Room name',{exact:true}).fill(roomName);
  const roomReply=await clickResponse(region().getByRole('button',{name:'Create room',exact:true}),'POST',root+`/venues/${venueId}/spaces`);assert.equal(roomReply.status(),201,await roomReply.text());const spaceId=(await roomReply.json()).data.spaceId;
  const startReply=await clickResponse(region().getByRole('button',{name:'Start blank layout draft',exact:true}),'POST',root+`/spaces/${spaceId}/layouts`);assert.equal(startReply.status(),201,await startReply.text());const revisionId=(await startReply.json()).data.revisionId,path=root+'/layouts/'+revisionId;
  await editor().waitFor();
  const boundary=await add('space_boundary','Synthetic room outline',{x:500,y:500,width:9000,height:9000});
  const zone=await add('region','Synthetic browser zone',{x:1000,y:1000,width:4000,height:3000});await inspector().getByLabel('Parent object and numbering scope',{exact:true}).selectOption(boundary);
  await add('floor_position','Synthetic floor place',{x:2000,y:2000,width:100,height:100,shape:'ellipse'});await inspector().getByLabel('Parent object and numbering scope',{exact:true}).selectOption(zone);await field('Display number within parent (optional)','1');
  await add('seat','Synthetic explicit seat',{x:2500,y:2000,width:100,height:100});await inspector().getByLabel('Parent object and numbering scope',{exact:true}).selectOption(zone);await field('Display number within parent (optional)','2');
  await add('table','Synthetic browser table',{x:6000,y:2000,width:1000,height:600});await field('Rotation in degrees',30);
  await add('feature','Synthetic entrance',{x:1000,y:7000,width:300,height:300});await inspector().getByLabel('Feature type',{exact:true}).selectOption('entrance');
  // Pointer-native polygon creation coexists with the numeric/keyboard path.
  await editor().getByLabel('New object type',{exact:true}).selectOption('feature');await editor().getByLabel('Drawing tool',{exact:true}).selectOption('polygon');
  const canvas=editor().getByRole('img',{name:'Staff floor-plan drawing',exact:true});await canvas.scrollIntoViewIfNeeded();
  for(const point of [{x:6500,y:5000},{x:8000,y:5000},{x:8000,y:6500},{x:6500,y:6500}]){
   const target=await canvas.evaluate((node,point)=>{const p=new DOMPoint(point.x,point.y).matrixTransform(node.getScreenCTM());return {x:p.x,y:p.y};},point);await page.mouse.click(target.x,target.y);
  }
  await editor().getByRole('button',{name:'Finish shape',exact:true}).click();await field('Object label','Synthetic stage');await inspector().getByLabel('Feature type',{exact:true}).selectOption('stage');
  await editor().getByLabel('Drawing tool',{exact:true}).selectOption('select');await canvas.focus();await page.keyboard.press('ArrowRight');
  await editor().getByRole('button',{name:'Undo unsaved change',exact:true}).click();await editor().getByRole('button',{name:'Redo unsaved change',exact:true}).click();
  await editor().getByLabel('Record a measured segment',{exact:true}).check();
  for(const [label,value] of [['Measurement start X',500],['Measurement start Y',500],['Measurement end X',9500],['Measurement end Y',500],['Known length in millimetres',18000]])await field(label,value,editor());
  let lostSave,keySave,bodySave,saveResolve,saveReject;const saveBoundary=new Promise((resolve,reject)=>{saveResolve=resolve;saveReject=reject;});
  const loseSave=async route=>{if(route.request().method()!=='PUT'){await route.continue();return;}try{const response=await route.fetch();assert.equal(response.status(),200,await response.text());lostSave=await response.json();keySave=(await route.request().allHeaders())['idempotency-key'];bodySave=route.request().postDataJSON();await route.abort();saveResolve();}catch(error){saveReject(error);}};
  await page.route('**'+path,loseSave);await Promise.all([saveBoundary,region().getByRole('button',{name:'Save layout draft',exact:true}).click()]);
  await region().getByRole('button',{name:'Retry same action',exact:true}).waitFor();assert.equal(await inspector().getByLabel('Object label',{exact:true}).isDisabled(),true);await page.unroute('**'+path,loseSave);
  const retried=await clickResponse(region().getByRole('button',{name:'Retry same action',exact:true}),'PUT',path);assert.equal(retried.status(),200);assert.deepEqual(await retried.json(),lostSave);assert.equal((await retried.request().allHeaders())['idempotency-key'],keySave);assert.deepEqual(retried.request().postDataJSON(),bodySave);
  await region().getByText('Layout draft saved.',{exact:true}).waitFor();const savedDocument=(await(await context.request.get(base+path)).json()).data.document;
  assert.ok(savedDocument.objects.some(o=>o.kind==='floor_position'));assert.ok(savedDocument.objects.some(o=>o.kind==='seat'));assert.equal(savedDocument.objects.find(o=>o.featureKind==='stage').geometry.type,'polygon');assert.equal(savedDocument.calibration.distanceMillimetres,18000);
  await context.close();context=await login();page=await context.newPage();page.setDefaultTimeout(12000);await page.goto(base);
  await region().getByLabel('Choose venue',{exact:true}).selectOption(venueId);await region().getByLabel('Choose room',{exact:true}).selectOption(spaceId);await region().getByRole('button',{name:'Revision 1 · Draft',exact:true}).click();await editor().waitFor();
  assert.deepEqual((await(await context.request.get(base+path)).json()).data.document,savedDocument);
  let reviewed=await clickResponse(region().getByRole('button',{name:'Review saved layout',exact:true}),'POST',path+'/review',true);assert.equal(reviewed.status(),200,await reviewed.text());
  await region().getByRole('heading',{name:'Review geometry publication',exact:true}).waitFor();assert.equal(await region().getByRole('heading',{name:'Review geometry publication',exact:true}).evaluate(node=>node===document.activeElement),true);
  await field('Layer name','Synthetic reviewed layer',inspector());assert.equal(await region().getByRole('heading',{name:'Review geometry publication',exact:true}).count(),0,'changed geometry retained review');
  const savedAgain=await clickResponse(region().getByRole('button',{name:'Save layout draft',exact:true}),'PUT',path);assert.equal(savedAgain.status(),200);await region().getByText('Layout draft saved.',{exact:true}).waitFor();
  reviewed=await clickResponse(region().getByRole('button',{name:'Review saved layout',exact:true}),'POST',path+'/review',true);assert.equal(reviewed.status(),200);
  const acknowledgement=region().getByLabel('I reviewed this geometry and the listed limitations.',{exact:true});await acknowledgement.focus();await page.keyboard.press('Space');assert.equal(await acknowledgement.isChecked(),true);
  let publicationRequests=0;const countPublication=request=>{if(request.method()==='POST'&&new URL(request.url()).pathname===path+'/publish')publicationRequests++;};page.on('request',countPublication);
  page.once('dialog',dialog=>dialog.dismiss());await region().getByRole('button',{name:'Publish reviewed geometry',exact:true}).click();assert.equal(publicationRequests,0,'cancelled publication sent a command');
  let lostPublish,keyPublish,bodyPublish,publishResolve,publishReject;const publicationBoundary=new Promise((resolve,reject)=>{publishResolve=resolve;publishReject=reject;});
  const losePublish=async route=>{try{const response=await route.fetch();assert.equal(response.status(),200,await response.text());lostPublish=await response.json();keyPublish=(await route.request().allHeaders())['idempotency-key'];bodyPublish=route.request().postDataJSON();await route.abort();publishResolve();}catch(error){publishReject(error);}};
  await page.route('**'+path+'/publish',losePublish);page.once('dialog',dialog=>dialog.accept());await Promise.all([publicationBoundary,region().getByRole('button',{name:'Publish reviewed geometry',exact:true}).click()]);
  await region().getByRole('button',{name:'Retry same action',exact:true}).waitFor();await page.unroute('**'+path+'/publish',losePublish);
  const recovered=await clickResponse(region().getByRole('button',{name:'Retry same action',exact:true}),'POST',path+'/publish');assert.equal(recovered.status(),200);assert.deepEqual(await recovered.json(),lostPublish);assert.equal((await recovered.request().allHeaders())['idempotency-key'],keyPublish);assert.deepEqual(recovered.request().postDataJSON(),bodyPublish);
  await region().getByText('Reviewed geometry published.',{exact:true}).waitFor();assert.equal(await region().getByRole('button',{name:'Save layout draft',exact:true}).count(),0);
  const publishedDocument=(await(await context.request.get(base+path)).json()).data.document;
  const newDraft=await clickResponse(region().getByRole('button',{name:'New draft from this revision',exact:true}),'POST',root+`/spaces/${spaceId}/layouts`);assert.equal(newDraft.status(),201);const nextId=(await newDraft.json()).data.revisionId,nextPath=root+'/layouts/'+nextId;
  await region().getByRole('button',{name:'Save layout draft',exact:true}).waitFor();await inspector().getByLabel('Selected object',{exact:true}).selectOption({label:'Synthetic browser zone'});await field('Object label','Synthetic later draft');
  const nextSave=await clickResponse(region().getByRole('button',{name:'Save layout draft',exact:true}),'PUT',nextPath);assert.equal(nextSave.status(),200);await region().getByText('Layout draft saved.',{exact:true}).waitFor();assert.deepEqual((await(await context.request.get(base+path)).json()).data.document,publishedDocument,'editing next revision changed published geometry');
  await page.locator('.locale-picker select').selectOption('bs-BA');await page.setViewportSize({width:390,height:844});const bosnian=page.getByRole('region',{name:'Prostori i tlocrti',exact:true});await bosnian.getByRole('button',{name:'Spremi nacrt tlocrta',exact:true}).waitFor();await bosnian.getByText('Nacrt tlocrta je spremljen.',{exact:true}).waitFor();
  assert.match(await bosnian.locator('.revision-list small').innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);assert.doesNotMatch(await bosnian.locator('.revision-list small').innerText(),/\b(?:AM|PM)\b/);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Bosnian native editor overflows390px');
  if(process.env.EVENTOR_REVIEW_CAPTURE_DIR)await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+`/native-layout-${engine.name()}.png`,fullPage:true});
  await page.locator('.locale-picker select').selectOption('en');await page.setViewportSize({width:1280,height:900});
  await inspector().getByLabel('Selected object',{exact:true}).selectOption({label:'Synthetic later draft'});await field('Object label','Synthetic denied change');
  const deny=async route=>{if(route.request().method()==='PUT')await route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'FORBIDDEN',message:'Synthetic current denial'})});else await route.continue();};
  await page.route('**'+nextPath,deny);await region().getByRole('button',{name:'Save layout draft',exact:true}).click();await region().getByRole('alert').waitFor();assert.equal(await editor().count(),0);assert.ok(!(await region().innerText()).includes(venueName));await page.unroute('**'+nextPath,deny);
  await region().getByRole('button',{name:'Refresh',exact:true}).click();await region().getByLabel('Choose venue',{exact:true}).selectOption(venueId);await region().getByLabel('Choose room',{exact:true}).selectOption(spaceId);
  let release,arrived,delivered;const gate=new Promise(resolve=>{release=resolve;}),boundaryReply=new Promise(resolve=>{arrived=resolve;}),delivery=new Promise(resolve=>{delivered=resolve;});
  const hold=async route=>{const response=await route.fetch();arrived();await gate;await route.fulfill({response});delivered();};
  await page.route('**'+nextPath,hold);await region().getByRole('button',{name:'Revision 2 · Draft',exact:true}).click();await boundaryReply;
  await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Venues & floor plans',exact:true}).click();await region().getByLabel('Choose venue',{exact:true}).selectOption(venueId);await region().getByLabel('Choose room',{exact:true}).selectOption(spaceId);await region().getByRole('button',{name:'Revision 1 · Published',exact:true}).click();await editor().waitFor();
  release();await delivery;await page.unroute('**'+nextPath,hold);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(await region().getByRole('button',{name:'Save layout draft',exact:true}).count(),0,'late old draft replaced reopened publication');
  const reader=await login(fixture.emailB);try{
   const p=await reader.newPage();await p.goto(base);const r=p.getByRole('region',{name:'Venues & floor plans',exact:true});await r.getByLabel('Choose venue',{exact:true}).selectOption(fixture.readableVenueId);await r.getByLabel('Choose room',{exact:true}).selectOption(fixture.readableSpaceId);await r.getByRole('button',{name:'Revision 1 · Published',exact:true}).click();await r.getByRole('region',{name:'Native floor-plan editor',exact:true}).waitFor();
   assert.equal(await r.getByRole('button',{name:'Save layout draft',exact:true}).count(),0);assert.equal(await r.getByRole('button',{name:'Review saved layout',exact:true}).count(),0);assert.equal(await r.getByRole('button',{name:'Add object with numeric controls',exact:true}).isDisabled(),true);
   assert.ok(!(await r.getByLabel('Choose venue',{exact:true}).innerText()).includes(venueName));const before=(await(await reader.request.get(base+root+'/layouts/'+fixture.readableRevisionId)).json()).data.document;
   await r.getByLabel('Show layer',{exact:true}).uncheck();assert.deepEqual((await(await reader.request.get(base+root+'/layouts/'+fixture.readableRevisionId)).json()).data.document,before,'read-only layer viewing changed stored geometry');
  }finally{await reader.close();}
  const eventOnly=await login(fixture.emailC);try{const p=await eventOnly.newPage();await p.goto(base);await p.getByRole('button',{name:'Events',exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'Venues & floor plans',exact:true}).count(),0);}finally{await eventOnly.close();}
  page.off('request',countPublication);console.log(`PASS ${engine.name()} venue/room creation, pointer and numeric native geometry, keyboard/undo, measured scale, save/independent resume, fresh review, cancelled publication, exact lost-save/publication replies, immutable next revision, read-only view, Bosnian390/24h and denial/late cleanup`);
 }finally{await context?.close();await browser.close();}
}
