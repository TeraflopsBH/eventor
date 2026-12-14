import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_EMAIL_ENROLLMENT_BASE_URL??'http://localhost:4173',fixture=JSON.parse(process.env.EVENTOR_EMAIL_ENROLLMENT_FIXTURE??'null');
assert.ok(fixture?.managerEmail?.startsWith('ci-email-enrollment-manager-'));const {org,managerEmail,tag}=fixture;
async function login(page,email){await page.getByLabel('Email address',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill('CI-only-password-2026');await page.getByRole('button',{name:'Sign in securely',exact:true}).click();await page.locator('.account').waitFor();}
async function access(page){await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Organization access',exact:true}).click();await page.locator('.enrollments').waitFor();return page.locator('.enrollments');}
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const manager=await browser.newContext({locale:'en',timezoneId:'UTC'}),recipient=await browser.newContext({locale:'en',timezoneId:'UTC'}),page=await manager.newPage(),employee=await recipient.newPage();page.setDefaultTimeout(20000);employee.setDefaultTimeout(20000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));employee.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);await login(page,managerEmail);await page.locator('.locale-picker select').selectOption('en');let invitations=await access(page);
  const email=`ci-email-enrollment-${engine.name()}-${tag}@example.invalid`,name=`Synthetic email colleague ${engine.name()}`;
  await invitations.getByLabel('Invited staff account email',{exact:true}).fill(email);await invitations.getByLabel('Link expires (UTC)',{exact:true}).fill(new Date(Date.now()+3600000).toISOString().slice(0,16));
  await invitations.getByLabel('Invitation language',{exact:true}).selectOption('en');await invitations.getByRole('checkbox').check();
  await invitations.getByRole('button',{name:'Email invitation',exact:true}).click();await invitations.getByText(/Invitation queued\./).waitFor();
  assert.equal(await invitations.locator('input[value*="evse1_"]').count(),0);
  const drain=await manager.request.post('http://localhost:18181/drain');assert.equal(drain.status(),200,await drain.text());
  const captured=await manager.request.get('http://localhost:18181/messages');assert.equal(captured.status(),200);const token=(await captured.json()).findLast(m=>m.recipient===email)?.token;assert.match(token,/^evse1_[A-Za-z0-9_-]{43}$/);
  const privateRequests=[];employee.on('request',req=>{if(new URL(req.url()).pathname.startsWith('/api/me'))privateRequests.push(req.url());});
  await employee.goto(base+'/staff-enrollments#token='+token);assert.equal(new URL(employee.url()).hash,'');
  const join=employee.getByRole('region',{name:'Join a workspace',exact:true});await join.getByRole('button',{name:'Review invitation',exact:true}).click();await join.getByText(email,{exact:true}).waitFor();assert.equal(privateRequests.length,0,'Public proof restored unrelated staff session');
  await join.getByLabel('Your display name',{exact:true}).fill(name);await join.getByLabel('Choose your password',{exact:true}).fill('CI-only-password-2026');await join.getByRole('checkbox').check();
  let firstKey,firstReceipt,committed;const commit=new Promise(r=>committed=r);
  await employee.route('**/api/public/staff-enrollments/register',async route=>{firstKey=route.request().headers()['idempotency-key'];const response=await route.fetch();assert.equal(response.status(),200,await response.text());firstReceipt=(await response.json()).data;await route.abort('failed');committed();},{times:1});
  await join.getByRole('button',{name:'Create my account and accept',exact:true}).click();await commit;await join.getByRole('button',{name:'Retry the same submission',exact:true}).waitFor();
  const retry=employee.waitForResponse(r=>new URL(r.url()).pathname==='/api/public/staff-enrollments/register');await join.getByRole('button',{name:'Retry the same submission',exact:true}).click();const recovered=await retry;assert.equal(recovered.status(),200,await recovered.text());assert.equal(recovered.request().headers()['idempotency-key'],firstKey);assert.deepEqual((await recovered.json()).data,firstReceipt);
  await join.getByText(/You joined /).waitFor();assert.equal(await join.locator('input[type=password]').count(),0);
  await join.getByRole('button',{name:'Sign in',exact:true}).click();await login(employee,email);await employee.getByRole('link',{name:'Return to workspace',exact:true}).click();await employee.locator('.account').waitFor();
  const unassigned=await recipient.request.get(base+`/api/organizations/${org}/persons`);assert.equal(unassigned.status(),403);
  await page.getByRole('button',{name:'Events',exact:true}).click();invitations=await access(page);
  const operations=page.locator('.operational-roles'),roleName=`Synthetic email operators ${engine.name()} ${tag}`;
  await operations.getByLabel('Operational role name',{exact:true}).fill(roleName);
  for(const label of ['Manage events and sessions across the organization','Read core Guest Registry profiles','Manage core Guest Registry profiles'])await operations.getByRole('checkbox',{name:new RegExp(label)}).check();
  await operations.getByLabel('I reviewed these exact permissions and the organization-wide scope.',{exact:true}).check();const definition=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===`/api/organizations/${org}/operational-roles/commands`);await operations.getByRole('button',{name:'Save operational preset',exact:true}).click();assert.equal((await definition).status(),201);
  await operations.getByText(/Action recorded\./).waitFor();
  const member=page.getByRole('row').filter({hasText:name});await member.getByRole('button',{name:'Organization-wide roles',exact:true}).click();
  await operations.locator('select').selectOption({label:roleName});await operations.getByLabel('End access automatically',{exact:true}).check();await operations.getByLabel('Access ends (UTC)',{exact:true}).fill(new Date(Date.now()+3600000).toISOString().slice(0,16));
  await operations.getByRole('button',{name:'Review assignment',exact:true}).click();await operations.getByLabel('I authorize these exact permissions for this member across the organization until the displayed end time.',{exact:true}).check();await operations.getByRole('button',{name:'Assign organization access',exact:true}).click();await operations.getByRole('button',{name:'Revoke operational assignment',exact:true}).waitFor();
  await employee.reload();await employee.getByRole('button',{name:'Events',exact:true}).click();await employee.getByRole('button',{name:'Create event',exact:true}).click();
  const form=employee.locator('form').filter({has:employee.getByLabel('Event title',{exact:true})}),title=`Synthetic enrolled event ${engine.name()} ${tag}`;
  await form.getByLabel('Event title',{exact:true}).fill(title);await form.getByLabel('Starts',{exact:true}).fill('2032-01-18T10:00');await form.getByLabel('Ends',{exact:true}).fill('2032-01-18T12:00');await form.getByRole('button',{name:'Create draft',exact:true}).click();await employee.getByRole('row').filter({hasText:title}).waitFor();
  const csrf=(await recipient.cookies()).find(c=>c.name==='__Host-eventor_csrf').value;
  const person=await recipient.request.post(base+`/api/organizations/${org}/persons`,{headers:{origin:base,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{firstName:'Synthetic',lastName:'Email enrollment '+engine.name()}});assert.equal(person.status(),201,await person.text());
  await page.setViewportSize({width:390,height:844});await page.locator('.locale-picker select').selectOption('bs-BA');await invitations.getByRole('heading',{name:'Pošaljite poziv osoblju',exact:true}).waitFor();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);assert.match(await invitations.innerText(),/\d{2}\.\d{2}\.\d{4}/);
  // Deliver an actual authorized review after hash replacement unmounts its owner.
  const managerCsrf=(await manager.cookies()).find(c=>c.name==='__Host-eventor_csrf').value,lateEmail=`ci-email-late-${engine.name()}-${tag}@example.invalid`;
  const lateIssue=await manager.request.post(base+`/api/organizations/${org}/staff-enrollments`,{headers:{origin:base,'x-csrf-token':managerCsrf,'idempotency-key':randomUUID()},data:{recipientEmail:lateEmail,expiresAt:new Date(Date.now()+3600000).toISOString(),locale:'en',deliveryConfigRevisionId:fixture.cfg,emailDeliveryConfirmed:true}});assert.equal(lateIssue.status(),200,await lateIssue.text());
  assert.equal((await manager.request.post('http://localhost:18181/drain')).status(),200);
  const messageResponse=await manager.request.get('http://localhost:18181/messages'),lateToken=(await messageResponse.json()).findLast(m=>m.recipient===lateEmail)?.token;assert.ok(lateToken);
  const other=await browser.newContext(),late=await other.newPage();await late.goto(base+'/staff-enrollments#token='+lateToken);
  let lateCaptured,release,delivered;const capture=new Promise(r=>lateCaptured=r),gate=new Promise(r=>release=r),delivery=new Promise(r=>delivered=r);
  await late.route('**/api/public/staff-enrollments/review',async route=>{const response=await route.fetch();assert.equal(response.status(),200,await response.text());lateCaptured();await gate;try{await route.fulfill({response});}finally{delivered();}},{times:1});
  const responseEvent=late.waitForResponse(r=>new URL(r.url()).pathname==='/api/public/staff-enrollments/review');
  await late.getByRole('button',{name:'Review invitation',exact:true}).click();await capture;
  await late.evaluate(()=>{location.hash='token=invalid';});await late.getByText(/private invitation link/i).waitFor();release();await delivery;await (await responseEvent).finished();
  assert.equal(await late.getByText(lateEmail,{exact:true}).count(),0);assert.equal(await late.locator('input[type=password]').count(),0);assert.equal(new URL(late.url()).hash,'');
  const unavailable=await other.request.post(base+'/api/public/staff-enrollments/review',{headers:{origin:base},data:{enrollmentToken:token}});assert.equal(unavailable.status(),403);
  await late.goto(base);assert.equal(await late.locator('.enrollment').count(),0);
  assert.deepEqual(errors,[]);console.log(`PASS ${engine.name()} explicit email send → actual TLS capture → public proof → own credentials → lost-response recovery → normal sign-in → separately reviewed bounded roles → actual event/Registry work; BS390 and consumed proof`);
 }finally{await browser.close();}
}
