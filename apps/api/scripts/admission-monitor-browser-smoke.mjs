import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const fixtures=JSON.parse(process.env.EVENTOR_MONITOR_BROWSER_FIXTURES),base=process.env.EVENTOR_MONITOR_BROWSER_BASE_URL??'http://localhost:4173';
for(const [index,engine]of [chromium,firefox].entries()){
 const f=fixtures[index],browser=await engine.launch(),manager=await browser.newContext({viewport:{width:1280,height:950}}),gate=await browser.newContext(),issuer=await browser.newContext(),raws=[],errors=[];let page;
 try{
  async function login(context,member){const r=await context.request.post(base+'/api/auth/session',{headers:{Origin:base},data:{email:member.email,password:f.password,organizationId:f.org}});assert.equal(r.status(),200);}
  async function call(context,path,method='GET',body){const csrf=(await context.cookies()).find(c=>c.name==='__Host-eventor_csrf')?.value;const r=await context.request.fetch(base+'/api'+path,{method,headers:{Origin:base,'X-CSRF-Token':csrf??'','Idempotency-Key':randomUUID()},...(body===undefined?{}:{data:body})});assert.equal(r.status(),method==='DELETE'?204:200,'Synthetic monitor API operation failed: '+method+' '+path);return method==='DELETE'?null:r.json();}
  const root=`/organizations/${f.org}/events/${f.eventId}/sessions/${f.sessionId}/admission`,command=(context,action,details)=>call(context,root+'/'+action,'POST',{commandId:randomUUID(),details});
  await login(gate,f.members.supervisor);const expiry=new Date(Date.now()+20*60_000).toISOString();
  let r=await command(gate,'purpose.assign',{membershipId:f.members.gate.member,purpose:'gate_operator',actions:['validate','arrive'],expiresAt:expiry});const purpose=r.data.purposeId;
  r=await command(gate,'purpose.assign',{membershipId:f.members.issuer.member,purpose:'pass_issuer',actions:['issue','revoke','replace'],expiresAt:expiry});const issuerPurpose=r.data.purposeId;
  r=await command(gate,'station.configure',{stationId:null,expectedRevision:0,name:'Synthetic live gate',opensAt:f.startsAt,closesAt:f.endsAt,operatorPurposeIds:[purpose],acknowledgedLeaseIds:[],validationLimitPerMinute:120,reason:'Synthetic reviewed live monitor gate',enabled:true,confirmed:true});const station=r.data;
  r=await command(gate,'device.enroll',{stationId:station.stationId,expectedRevision:1,label:'Synthetic live device',expiresAt:f.endsAt,confirmed:true});const device=r.data;
  await call(gate,'/auth/session','DELETE');await login(gate,f.members.gate);
  r=await command(gate,'lease.open',{stationId:station.stationId,deviceId:device.deviceId,purposeId:purpose,expectedPreviousLeaseId:null,durationSeconds:900});const lease=r.data;
  await login(issuer,f.members.issuer);
  async function issue(guest){const r=await command(issuer,'pass.issue',{purposeId:issuerPurpose,participationId:guest.participationId,expectedCredentialId:null,validFrom:f.startsAt,expiresAt:f.endsAt,reason:'Synthetic monitored arrival',confirmed:true});assert.equal(typeof r.oneShotCredential,'string');raws.push(r.oneShotCredential);return r.oneShotCredential;}
  async function validate(raw){return(await call(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:raw})).data;}
  async function arrive(review){return(await command(gate,'gate.arrive',{leaseId:lease.leaseId,reviewId:review.reviewId,confirmed:true})).data;}
  const raw=await issue(f.guests[0]);await login(manager,f.members.supervisor);await call(manager,'/me/preferences','PATCH',{locale:'en'});
  page=await manager.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{const fetch=window.fetch.bind(window);window.__monitorIgnoreAbort=false;window.fetch=(input,options)=>{if(window.__monitorIgnoreAbort&&/\/admission\/monitor$/.test(typeof input==='string'?input:input.url)){const copy={...options};delete copy.signal;return fetch(input,copy);}return fetch(input,options);};const add=EventSource.prototype.addEventListener,seen=new WeakSet();window.__monitorInvalidations=0;EventSource.prototype.addEventListener=function(type,listener,options){if(type==='invalidate'&&!seen.has(this)){seen.add(this);add.call(this,'invalidate',()=>window.__monitorInvalidations++);}return add.call(this,type,listener,options);};});
  async function open(){await page.goto(base);await page.getByRole('button',{name:'Admission',exact:true}).click();const panel=page.getByRole('region',{name:'Online admission',exact:true});await panel.getByLabel('Event',{exact:true}).selectOption(f.eventId);await panel.getByLabel('Session',{exact:true}).selectOption(f.sessionId);await page.waitForFunction(()=>document.querySelector('.admission')?.getAttribute('aria-busy')==='false');await panel.getByRole('button',{name:'Live supervisor monitor',exact:true}).focus();await page.keyboard.press('Space');return page.getByRole('region',{name:'Live admission monitor',exact:true});}
  let monitor=await open();
  const metric=(key)=>page.locator(`.admission-monitor [data-metric="${key}"]`);
  async function count(key,value,timeout=15000){await page.waitForFunction(({key,value})=>document.querySelector(`.admission-monitor [data-metric="${key}"]`)?.textContent===String(value),{key,value},{timeout});}
  await count('everArrived',0);await monitor.getByText('Connected; arrivals invalidate this snapshot. Attempt counts refresh every 10 seconds.',{exact:true}).waitFor();
  for(const guest of f.guests)assert.ok(!(await monitor.innerText()).includes(guest.name));
  let review=await validate(raw);assert.equal(review.outcome,'ready');assert.equal(await metric('everArrived').textContent(),'0');
  const signals=await page.evaluate(()=>window.__monitorInvalidations);assert.equal((await arrive(review)).disposition,'accepted');await count('everArrived',1,6000);assert.ok(await page.evaluate(n=>window.__monitorInvalidations>n,signals),'Arrival was not observed through native SSE');
  review=await validate(raw);assert.equal(review.outcome,'duplicate');assert.equal((await arrive(review)).disposition,'duplicate');await count('duplicateValidations',1);await count('duplicateAttempts',1);assert.equal(await metric('everArrived').textContent(),'1');
  assert.equal((await validate('not an admission credential')).outcome,'invalid');await count('invalidAttempts',1);assert.equal(await metric('everArrived').textContent(),'1');
  // Force only the realtime transport to fail; the normal authorized snapshot
  // path must remain useful and visibly labelled as polling fallback.
  await page.route('**/admission/monitor/stream?*',route=>route.abort('failed'));await monitor.getByRole('button',{name:'Reload and reconnect',exact:true}).click();
  await monitor.getByText('Live stream unavailable. Verified snapshots refresh every 10 seconds.',{exact:true}).waitFor({timeout:18000});
  const raw2=await issue(f.guests[1]);review=await validate(raw2);assert.equal((await arrive(review)).disposition,'accepted');await count('everArrived',2,15000);
  await page.unroute('**/admission/monitor/stream?*');await monitor.getByRole('button',{name:'Reload and reconnect',exact:true}).click();await count('everArrived',2);await monitor.getByText('Connected; arrivals invalidate this snapshot. Attempt counts refresh every 10 seconds.',{exact:true}).waitFor();
  // A hung snapshot is actually aborted and its displayed data is erased.
  // Start just after a fresh reconnect so the independent60-second stream
  // renewal cannot be mistaken for this15-second request timeout.
  let releaseTimeout,timeoutFetched;const timeoutHeld=new Promise(resolve=>releaseTimeout=resolve),timeoutDelivered=new Promise(resolve=>timeoutFetched=resolve);
  await page.route('**/admission/monitor',async route=>{const response=await route.fetch();assert.equal(response.status(),200);timeoutFetched();await timeoutHeld;await route.fulfill({response}).catch(()=>{});});
  const requestAborted=page.waitForEvent('requestfailed',{predicate:r=>r.url().endsWith('/admission/monitor'),timeout:30000});
  await timeoutDelivered;await requestAborted;assert.equal(await metric('everArrived').count(),0,'Hung snapshot retained protected counts');releaseTimeout();await page.waitForTimeout(100);await page.unroute('**/admission/monitor');
  await monitor.getByRole('button',{name:'Reload and reconnect',exact:true}).click();await count('everArrived',2);await monitor.getByText('Connected; arrivals invalidate this snapshot. Attempt counts refresh every 10 seconds.',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/me/preferences')&&r.request().method()==='PATCH'&&r.status()===200),page.locator('.locale-picker select').selectOption('bs-BA')]);
  monitor=page.getByRole('region',{name:'Praćenje dolazaka uživo',exact:true});await monitor.waitFor();assert.match(await monitor.innerText(),/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'Monitor overflow at390px');
  await page.reload();await page.getByRole('button',{name:'Ulaz i dolasci',exact:true}).waitFor();assert.equal(await page.locator('.locale-picker select').inputValue(),'bs-BA');
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/me/preferences')&&r.request().method()==='PATCH'&&r.status()===200),page.locator('.locale-picker select').selectOption('en')]);monitor=await open();await count('everArrived',2);
  // Hold an actual successful snapshot after it was produced, then sign out.
  // Releasing it must not restore counts in the departed staff context.
  await page.evaluate(()=>window.__monitorIgnoreAbort=true);
  const browserDelivered=page.waitForResponse(r=>r.url().endsWith('/admission/monitor')&&r.status()===200);
  let release,fetched;const held=new Promise(resolve=>release=resolve),delivered=new Promise(resolve=>fetched=resolve);
  await page.route('**/admission/monitor',async route=>{const response=await route.fetch();assert.equal(response.status(),200);fetched();await held;await route.fulfill({response});});
  await monitor.getByRole('button',{name:'Reload and reconnect',exact:true}).click();await delivered;await page.getByRole('button',{name:'Sign out',exact:true}).click();await page.getByRole('button',{name:'Sign in securely',exact:true}).waitFor();release();await browserDelivered;await page.waitForTimeout(150);await page.evaluate(()=>window.__monitorIgnoreAbort=false);assert.equal(await metric('everArrived').count(),0);await page.unroute('**/admission/monitor');
  await login(manager,f.members.supervisor);monitor=await open();await count('everArrived',2);await monitor.getByText('Connected; arrivals invalidate this snapshot. Attempt counts refresh every 10 seconds.',{exact:true}).waitFor();
  // The owned parent runner expires exactly this synthetic manager's grant.
  // No production fixture endpoint or request-selected staff actor exists.
  console.log('MONITOR_FIXTURE_CORRECTION '+index);await count('everArrived','Unavailable',15000);
  await monitor.getByText('This session contains historical corrections. An effective arrival total is withheld until their meaning is supported; the original history is preserved.',{exact:true}).waitFor();
  console.log('MONITOR_FIXTURE_REVOKE '+index);
  await monitor.getByText('This monitor is unavailable in the current context. Check current supervision authority and event modules.',{exact:true}).waitFor({timeout:10000});assert.equal(await metric('everArrived').count(),0,'Current authority loss retained protected counts');
  assert.deepEqual(errors,[]);console.log('PASS '+engine.name()+' built manager/gate monitor: native committed SSE, exact arrivals/validation/duplicates, useful polling fallback, reconnect, actual snapshot abort, BS390/date/refresh, delivered-late logout reply and unsupported correction-history warning and actual current-authority erasure');
 }catch(e){let message=String(e?.message??e);if(page)message+='\nSynthetic page diagnostics: '+(await page.locator('body').innerText().catch(()=>'' )).slice(0,4500);for(const raw of raws)message=message.split(raw).join('[redacted synthetic pass]');throw Error(message.replace(/eventor:admission:v1:[A-Za-z0-9_-]{43}/g,'[redacted synthetic pass]'));}
 finally{await manager.close();await gate.close();await issuer.close();await browser.close();}
}
