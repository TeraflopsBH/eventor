import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_TENANT_ACCESS_BASE_URL??'http://localhost:4173',fixture=JSON.parse(process.env.EVENTOR_TENANT_ACCESS_FIXTURE??'null');
assert.ok(fixture?.viewer.email.startsWith('ci-tenant-access-'));const {org,viewer}=fixture,op=`/organizations/${org}/operational-roles`;
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const target=fixture.targets[engine.name()],context=await browser.newContext({locale:'en',timezoneId:'UTC'}),recipient=await browser.newContext({locale:'en',timezoneId:'UTC'});
  async function login(c,person){const r=await c.request.post(base+'/api/auth/session',{headers:{origin:base},data:{email:person.email,password:'CI-only-password-2026',organizationId:org}});assert.equal(r.status(),200);return{origin:base,'x-csrf-token':(await r.json()).data.csrfToken};}
  const headers=await login(context,viewer),recipientHeaders=await login(recipient,target);
  async function write(path,data,method='post',c=context,h=headers){const r=await c.request[method](base+'/api'+path,{headers:{...h,'idempotency-key':randomUUID()},data});assert.ok(r.ok(),`${path} ${r.status()} ${await r.text()}`);return(await r.json()).data;}
  async function get(path,c=context){const r=await c.request.get(base+'/api'+path);assert.equal(r.status(),200,await r.text());return(await r.json()).data;}
  await write('/me/preferences',{locale:'en'},'patch');await write('/me/preferences',{locale:'en'},'patch',recipient,recipientHeaders);
  const roleName='Synthetic access '+engine.name()+' '+('x'.repeat(45))+' '+randomUUID();
  const role=await write(op+'/commands',{action:'create',choices:{name:roleName,description:null,permissionCodes:['event.manage','guest.registry.read','guest.registry.manage'],reviewed:true,resolution:'create_ordinary_operational_role'}});
  const page=await context.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  async function open(){await page.goto(base);await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Organization access',exact:true}).click();const access=page.getByRole('region',{name:'Organization access',exact:true});await access.locator('#organization-member-search').fill(target.displayName);await access.locator('#organization-member-search').press('Enter');await access.getByRole('row').filter({hasText:target.displayName}).getByRole('button',{name:'Inspect current access',exact:true}).click();const panel=page.locator('.access-inspection');await panel.getByText(target.displayName,{exact:true}).waitFor();return panel;}
  let panel=await open();await panel.getByText('No role assignments recorded.',{exact:true}).waitFor();
  await panel.getByRole('button',{name:'Manage operational assignments',exact:true}).click();
  const operations=page.locator('.operational-roles');await operations.locator('select').selectOption({label:roleName});
  await operations.getByLabel('End access automatically',{exact:true}).uncheck();
  await operations.getByRole('button',{name:'Review assignment',exact:true}).click();
  await operations.getByLabel('I authorize these exact permissions for this member across the organization until the displayed end time.',{exact:true}).check();
  const assign=operations.getByRole('button',{name:'Assign organization access',exact:true});assert.equal(await assign.isEnabled(),true);
  const [assigned]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api'+op+'/commands'),assign.click()]);assert.equal(assigned.status(),201,await assigned.text());const grant=(await assigned.json()).data;
  await panel.locator(`[data-grant-id="${grant.grantId}"]`).waitFor();
  assert.equal((await get(`/organizations/${org}/memberships/${target.actor}/access-inspection`)).organizationPermissions.find(p=>p.code==='event.manage').sourceCount,1);
  const employee=await recipient.newPage();employee.setDefaultTimeout(15000);await employee.goto(base);await employee.getByRole('button',{name:'Events',exact:true}).click();await employee.getByRole('button',{name:'Create event',exact:true}).click();
  const form=employee.locator('form').filter({has:employee.getByLabel('Event title',{exact:true})}),title='Synthetic inspected colleague '+engine.name()+' '+randomUUID();
  await form.getByLabel('Event title',{exact:true}).fill(title);await form.getByLabel('Starts',{exact:true}).fill('2031-02-18T10:00');await form.getByLabel('Ends',{exact:true}).fill('2031-02-18T12:00');
  const create=form.getByRole('button',{name:'Create draft',exact:true});
  const [created]=await Promise.all([employee.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===`/api/organizations/${org}/events`),create.click()]);assert.equal(created.status(),201,await created.text());const event=(await created.json()).data;await employee.getByRole('row').filter({hasText:title}).waitFor();
  const profile=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:'Inspected '+engine.name()},'post',recipient,recipientHeaders);
  assert.equal((await recipient.request.get(base+`/api/persons/${profile.personId}/contacts`)).status(),403);
  const eventRole=await write(`/organizations/${org}/roles`,{code:'CI-INSPECT-'+randomUUID().slice(0,8).toUpperCase(),name:'Synthetic independent event '+randomUUID(),permissionCodes:['event.manage']});
  // A different administrator could add this source after the parent directory loaded.
  const independent=await write(`/organizations/${org}/memberships/${target.actor}/event-role-grants`,{roleId:eventRole.roleId,eventId:event.eventId});
  await panel.getByRole('button',{name:'Reload access inspection',exact:true}).click();await panel.getByText(target.displayName,{exact:true}).waitFor();
  await panel.locator(`[data-grant-id="${independent.grantId}"]`).getByRole('button',{name:'Inspect this event scope',exact:true}).click();await panel.getByRole('heading',{name:'Current role permissions for the selected event · '+title,exact:true}).waitFor();
  await panel.getByRole('combobox',{name:'Scope to inspect',exact:true}).selectOption('');await page.waitForFunction(()=>document.querySelector('.access-inspection select')?.value==='');
  const scope=panel.getByRole('combobox',{name:'Scope to inspect',exact:true});await scope.focus();await scope.selectOption(event.eventId);await panel.getByRole('heading',{name:'Current role permissions for the selected event · '+title,exact:true}).waitFor();
  await page.waitForFunction(()=>document.activeElement?.tagName==='SELECT'&&!!document.activeElement.closest('.access-inspection'));
  const info=await get(`/organizations/${org}/memberships/${target.actor}/access-inspection?eventId=${event.eventId}`);assert.equal(info.eventPermissions.find(p=>p.code==='event.manage').sourceCount,2);
  await page.locator('.locale-picker select').selectOption('bs-BA');await page.setViewportSize({width:390,height:844});
  await panel.getByRole('heading',{name:'Pregled pristupa člana',exact:true}).waitFor();assert.match(await panel.innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
  await page.locator('.locale-picker select').selectOption('en');await page.setViewportSize({width:1280,height:900});
  await panel.getByRole('button',{name:'Manage operational assignments',exact:true}).click();
  page.once('dialog',d=>d.accept());const revoke=operations.getByRole('button',{name:'Revoke operational assignment',exact:true});
  const [revoked]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api'+op+'/commands'),revoke.click()]);assert.equal(revoked.status(),200,await revoked.text());
  await panel.locator(`[data-grant-id="${grant.grantId}"]`).getByText('Revoked assignment · Ordinary assignment',{exact:true}).waitFor();
  assert.equal((await recipient.request.get(base+`/api/organizations/${org}/persons`)).status(),403);
  const edited=await write(`/organizations/${org}/events/${event.eventId}`,{expectedDetailsRevision:event.detailsRevision,title:title+' revised'},'patch',recipient,recipientHeaders);
  const source=panel.locator(`[data-grant-id="${independent.grantId}"]`),revokeEvent=source.getByRole('button',{name:'Revoke grant',exact:true});
  page.once('dialog',d=>d.dismiss());await revokeEvent.click();assert.equal((await recipient.request.patch(base+`/api/organizations/${org}/events/${event.eventId}`,{headers:{...recipientHeaders,'idempotency-key':randomUUID()},data:{expectedDetailsRevision:edited.detailsRevision,title:title+' retained'}})).status(),200);
  let lost=false;await page.route(`**/api/organizations/${org}/memberships/${target.actor}/event-role-grants/${independent.grantId}/revoke`,async route=>{const response=await route.fetch();assert.equal(response.status(),200,await response.text());lost=true;await route.abort('failed');},{times:1});
  page.once('dialog',d=>d.accept());await revokeEvent.click();await page.locator('.organization-access > [role=alert]').waitFor();assert.equal(lost,true);
  await panel.getByRole('button',{name:'Reload access inspection',exact:true}).click();await panel.locator(`[data-grant-id="${independent.grantId}"]`).getByText('Revoked assignment · Ordinary assignment',{exact:true}).waitFor();
  assert.equal((await recipient.request.patch(base+`/api/organizations/${org}/events/${event.eventId}`,{headers:{...recipientHeaders,'idempotency-key':randomUUID()},data:{expectedDetailsRevision:edited.detailsRevision+1,title}})).status(),403);
  const latest=(await get(`/organizations/${org}/events`)).find(row=>row.eventId===event.eventId);assert.ok(latest);
  await write(`/organizations/${org}/events/${event.eventId}/archive`,{expectedDetailsRevision:latest.detailsRevision});
  await panel.getByRole('button',{name:'Reload access inspection',exact:true}).click();await panel.locator(`[data-grant-id="${independent.grantId}"]`).getByRole('button',{name:'Inspect this event scope',exact:true}).click();
  await panel.getByRole('heading',{name:'Current role permissions for the selected event · '+latest.title,exact:true}).waitFor();assert.equal(await panel.getByRole('combobox',{name:'Scope to inspect',exact:true}).inputValue(),event.eventId);
  const url=`/api/organizations/${org}/memberships/${target.actor}/access-inspection`;
  await page.route('**'+url+'*',route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({type:'about:blank',title:'Denied',status:403,code:'FORBIDDEN'})}),{times:1});
  await panel.getByRole('button',{name:'Reload access inspection',exact:true}).click();await panel.waitFor({state:'detached'});assert.equal(await page.getByText(target.displayName,{exact:true}).count(),0);
  panel=await open();let captured,release,delivered;const received=new Promise(r=>captured=r),gate=new Promise(r=>release=r),done=new Promise(r=>delivered=r);
  await page.route('**'+url+'*',async route=>{const response=await route.fetch();assert.equal(response.status(),200);captured();await gate;try{await route.fulfill({response});}finally{delivered();}},{times:1});
  const responseEvent=page.waitForResponse(r=>new URL(r.url()).pathname===url);
  await panel.getByRole('button',{name:'Reload access inspection',exact:true}).click();await received;await panel.getByRole('button',{name:'Close',exact:true}).click();await panel.waitFor({state:'detached'});release();await done;await(await responseEvent).finished();assert.equal(await page.locator('.access-inspection').count(),0);
  panel=await open();let capturedSearch,releaseSearch,deliveredSearch;const receivedSearch=new Promise(r=>capturedSearch=r),searchGate=new Promise(r=>releaseSearch=r),searchDone=new Promise(r=>deliveredSearch=r);
  await page.route('**'+url+'*',async route=>{const response=await route.fetch();assert.equal(response.status(),200);capturedSearch();await searchGate;try{await route.fulfill({response});}finally{deliveredSearch();}},{times:1});
  const searchResponse=page.waitForResponse(r=>new URL(r.url()).pathname===url);
  await panel.getByRole('button',{name:'Reload access inspection',exact:true}).click();await receivedSearch;
  const nextMember=fixture.targets[engine.name()==='chromium'?'firefox':'chromium'];await page.locator('#organization-member-search').fill(nextMember.displayName);await page.locator('#organization-member-search').press('Enter');await panel.waitFor({state:'detached'});await page.getByRole('row').filter({hasText:nextMember.displayName}).waitFor();
  releaseSearch();await searchDone;await(await searchResponse).finished();assert.equal(await page.locator('.access-inspection').count(),0);assert.equal(await page.getByText(target.displayName,{exact:true}).count(),0);
  assert.deepEqual(errors,[]);console.log(`PASS ${engine.name()} access inspection -> existing reviewed operational grant -> actual colleague event/Registry use -> independent event source -> explicit cancelled/revoked corrections/history and lost-reply read recovery; Bosnian390px, keyboard scope, denial and delivered late-response cleanup after close and member search`);
  await recipient.close();await context.close();
 }finally{await browser.close();}
}
