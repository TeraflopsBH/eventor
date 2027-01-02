import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {verifyStudioConflict} from './email-studio-browser-conflict.mjs';
import {verifyStudioLateReplies} from './email-studio-browser-privacy.mjs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {chromium,firefox} from 'playwright';
import {processPendingEmailStudioTests} from '../dist/src/email-studio-email-worker.js';
const fixtures=JSON.parse(process.env.EVENTOR_EMAIL_STUDIO_BROWSER_FIXTURES),origin=process.env.EVENTOR_EMAIL_STUDIO_BROWSER_BASE_URL;
const contactKey=Buffer.from(process.env.EVENTOR_EMAIL_STUDIO_CONTACT_KEY??'','base64'),deliveryKey=Buffer.from(process.env.EVENTOR_EMAIL_STUDIO_DELIVERY_KEY??'','base64');
assert.equal(contactKey.length,32);assert.equal(deliveryKey.length,32);assert.equal(fixtures.length,4);
const workerPool=new pg.Pool({connectionString:process.env.EVENTOR_EMAIL_STUDIO_WORKER_URL});
try{
assert.match(process.env.EVENTOR_EMAIL_STUDIO_OWNED_DATABASE??'',/^eventor_manual_[a-f0-9]{16}$/);
assert.equal((await workerPool.query('SELECT current_database() name')).rows[0].name,process.env.EVENTOR_EMAIL_STUDIO_OWNED_DATABASE);
  for(const [index,[engine,language,independent]]of[[chromium,'en',false],[chromium,'bs-BA',true],[firefox,'en',false],[firefox,'bs-BA',true]].entries()){
   const f=fixtures[index];
   const browser=await engine.launch(),contexts=[],errors=[];
   const t=(en,bs)=>language==='bs-BA'?bs:en,button=(scope,name)=>scope.getByRole('button',{name,exact:true}),settled=panel=>panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
   try{
    async function login(key){const context=await browser.newContext({viewport:{width:1280,height:900},timezoneId:'Europe/Sarajevo'});contexts.push(context);const response=await context.request.post(origin+'/api/auth/session',{headers:{origin},data:{email:f.actors[key].email,password:f.password,organizationId:f.org}});assert.equal(response.status(),200,await response.text());const csrf=(await response.json()).data.csrfToken;assert.equal((await context.request.patch(origin+'/api/me/preferences',{headers:{origin,'x-csrf-token':csrf,'idempotency-key':randomUUID()},data:{locale:language}})).status(),200);return context;}
    async function open(context){const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await page.goto(origin);await button(page,t('Settings','Postavke')).click();await button(page,t('Templates & Branding — email','Predlošci i vizuelni identitet — email')).click();const panel=page.getByTestId('email-studio-workspace');await panel.getByLabel(t('Template name','Naziv predloška'),{exact:true}).waitFor();await settled(panel);return{page,panel};}
    async function write(view,name,predicate){const response=view.page.waitForResponse(r=>r.request().method()==='POST'&&predicate(new URL(r.url()).pathname));await button(view.panel,name).click();const actual=await response;assert.equal(actual.status(),200,await actual.text());await settled(view.panel);return(await actual.json()).data;}
    async function lostReply(view,name,predicate){
     let original,attempts=0;const receipts=[];
     const handler=async route=>{
      const request=route.request();if(request.method()!=='POST'||!predicate(new URL(request.url()).pathname))return route.continue();
      const envelope={body:request.postData(),key:request.headers()['idempotency-key']};
      if(original)assert.deepEqual(envelope,original,'Retry changed exact original body or idempotency key');else original=envelope;
      const response=await route.fetch();assert.equal(response.status(),200,await response.text());receipts.push(await response.json());attempts++;
      if(attempts===1)await route.abort('failed');else await route.fulfill({response});
     };
     await view.page.route('**/api/organizations/**/email-studio/**',handler);
     try{
      await button(view.panel,name).click();await button(view.panel,t('Retry original action','Ponovi izvornu radnju')).waitFor();await settled(view.panel);
      const recovered=await write(view,t('Retry original action','Ponovi izvornu radnju'),predicate);assert.equal(attempts,2);assert.deepEqual(receipts[1],receipts[0]);return recovered;
     }finally{await view.page.unroute('**/api/organizations/**/email-studio/**',handler);}
    }
    const context=await login('preparer'),view=await open(context);const {page,panel}=view;
    const autosaveReply=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/commands')&&response.request().postDataJSON()?.action==='save'&&JSON.stringify(response.request().postDataJSON()).includes('Autosaved tail'));
    await panel.getByLabel(t('Template name','Naziv predloška'),{exact:true}).fill('Synthetic '+engine.name()+' '+language+' Ž');
    const automaticBody=panel.getByRole('region',{name:t('Rich email body','Bogati sadržaj emaila'),exact:true});await automaticBody.getByRole('textbox').fill('Synthetic automatic draft');await automaticBody.getByRole('textbox').click();await page.keyboard.press('Control+End');await page.keyboard.press('Enter');await page.keyboard.type('Autosaved tail');
    const autoResponse=await autosaveReply;assert.equal(autoResponse.status(),200,await autoResponse.text());await settled(panel);const idsBefore=await automaticBody.locator('[data-email-node]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-email-node')));
    await button(automaticBody,t('Undo','Poništi')).click();await button(automaticBody,t('Redo','Ponovi')).click();assert.deepEqual(await automaticBody.locator('[data-email-node]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-email-node'))),idsBefore,'Autosave lost undo/redo identities');assert.match(await automaticBody.innerText(),/Autosaved tail/);
    await panel.getByLabel(t('Autosave valid draft edits after a short pause','Automatski čuvaj valjane izmjene nacrta nakon kratke pauze'),{exact:true}).uncheck();
    await panel.getByLabel(t('Template name','Naziv predloška'),{exact:true}).fill('Synthetic '+engine.name()+' '+language+' Ž');
    await panel.getByLabel(t('Authored email language','Jezik sadržaja emaila'),{exact:true}).selectOption('bs-BA');
    await panel.getByRole('textbox',{name:t('Subject','Predmet'),exact:true}).fill('Synthetic subject Ž');
    const body=panel.getByRole('region',{name:t('Rich email body','Bogati sadržaj emaila'),exact:true});await body.getByRole('textbox').fill('Synthetic Željeni susret ');await body.getByRole('textbox').click();await page.keyboard.press('Control+End');await body.getByRole('combobox').selectOption('booking.startsAt');await button(body,t('Insert selected field','Umetni odabrano polje')).click();
    await write(view,t('Regenerate editable plain text','Ponovo generiši obični tekst za uređivanje'),path=>path.endsWith('/plain-text'));
    const plain=panel.getByRole('textbox',{name:t('Authored plain text','Uređeni obični tekst'),exact:true});await plain.click();await page.keyboard.press('Control+End');await page.keyboard.type(' — appended Ž');
    await panel.getByLabel(t('Reason for manual save or reviewed action','Razlog ručnog čuvanja ili pregledane radnje'),{exact:true}).fill('Synthetic complete browser draft');
    const saved=await lostReply(view,t('Save draft now','Sačuvaj nacrt sada'),path=>path.endsWith('/commands'));const id=saved.templateId;
    await panel.locator('summary').filter({hasText:t('Publication policy','Pravila objave')}).click();
    await panel.getByLabel(t('Reviewed policy','Pregledana pravila'),{exact:true}).selectOption(independent?'independent_review':'single_operator');
    await panel.getByLabel(t('I explicitly reviewed this publication policy.','Izričito sam pregledao/la ova pravila objave.'),{exact:true}).check();await panel.getByLabel(t('Policy reason','Razlog pravila'),{exact:true}).fill('Synthetic explicit browser policy');
    await write(view,t('Record publication policy','Zabilježi pravila objave'),path=>path.endsWith('/policy/commands'));
    const ack=t('I reviewed this exact source, policy and HTML/plain-text alternatives.','Pregledao/la sam ovaj tačan sadržaj, pravila i HTML/tekstualnu alternativu.');
    async function reviewedAction(target,name){await write(target,t('Review saved source and policy','Pregledaj sačuvani sadržaj i pravila'),path=>path.endsWith('/review'));await target.panel.getByLabel(ack,{exact:true}).check();await target.panel.getByLabel(t('Reason for manual save or reviewed action','Razlog ručnog čuvanja ili pregledane radnje'),{exact:true}).fill('Synthetic browser exact reviewed action');return write(target,name,path=>path.endsWith('/commands'));}
    if(independent){
     await reviewedAction(view,t('Submit exact source for independent review','Predaj tačan sadržaj na nezavisni pregled'));
     const reviewer=await open(await login('replacement'));await button(reviewer.panel,'Synthetic '+engine.name()+' '+language+' Ž · '+t('In review','Na pregledu')+' · bs-BA').click();await settled(reviewer.panel);await reviewedAction(reviewer,t('Record independent approval','Zabilježi nezavisno odobrenje'));
     await button(panel,t('Load current saved version','Učitaj trenutnu sačuvanu verziju')).click();await settled(panel);
    }
    const publication=await reviewedAction(view,t('Explicitly publish reviewed email','Izričito objavi pregledani email'));assert.equal(publication.stage,'published');
    const prepared=await write(view,t('Review published self-test','Pregledaj test objavljenog sadržaja'),path=>path.endsWith('/self-test-review'));assert.equal(prepared.verifiedSelfEmail,f.actors.preparer.email.toLowerCase());assert.match(prepared.render.text,/15\.06\.2031 18:00/);assert.match(prepared.render.text,/appended Ž/);assert.equal(prepared.render.plainTextDiffers,true);
    await panel.getByLabel(t('I reviewed this exact synthetic output and intentionally request one email to my verified address.','Pregledao/la sam ovaj tačan sintetički sadržaj i namjerno tražim jedan email na vlastitu potvrđenu adresu.'),{exact:true}).check();await panel.getByLabel(t('Reason for self-test or cancellation','Razlog testa ili otkazivanja'),{exact:true}).fill('Synthetic intentional verified-self browser MIME test');
    const queued=await lostReply(view,t('Request this one self-test','Zatraži ovaj jedan test'),path=>path.includes('/self-tests/')&&path.endsWith('/commands'));
    const totals=await processPendingEmailStudioTests(workerPool,contactKey,deliveryKey);assert.equal(totals.submitted,1,JSON.stringify(totals));
    await button(panel,t('Refresh library and test history','Osvježi biblioteku i historiju testova')).click();await settled(panel);assert.ok((await panel.innerText()).includes(t('Accepted by SMTP; delivery unconfirmed','SMTP prihvatio; isporuka nije potvrđena')));
    if(process.env.EVENTOR_REVIEW_CAPTURE_DIR){await mkdir(process.env.EVENTOR_REVIEW_CAPTURE_DIR,{recursive:true});await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/'+engine.name()+'-'+language+'-desktop.png',fullPage:true});}
    await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Studio mobile overflow');
    if(process.env.EVENTOR_REVIEW_CAPTURE_DIR){await mkdir(process.env.EVENTOR_REVIEW_CAPTURE_DIR,{recursive:true});await page.screenshot({path:process.env.EVENTOR_REVIEW_CAPTURE_DIR+'/'+engine.name()+'-'+language+'-mobile.png',fullPage:true});}
    await verifyStudioConflict({login,open,t,write});
    await verifyStudioLateReplies({login,open,contexts,title:'Synthetic '+engine.name()+' '+language+' Ž',templateId:id,organizationId:f.org,t,origin});
    assert.deepEqual(errors,[]);console.log('PASS '+engine.name()+' '+language+' real login/CSRF Settings author/typed fields/regenerated editable plain source/exact '+(independent?'independent':'single-operator')+' review/publication/self-test → real worker SMTP submission and history/mobile; host receiver verifies boundary and MIME independently');
   }finally{for(const context of contexts)await context.close();await browser.close();}
  }
}finally{await workerPool.end();}
