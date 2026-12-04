// Presentation regression only; native/upgrade suites own actual database evidence.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {chromium,firefox} from 'playwright';
const base=process.env.EVENTOR_OFFER_LABEL_BROWSER_BASE_URL??'http://localhost:4173';
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const context=await browser.newContext(),page=await context.newPage(),id=randomUUID(),token=randomBytes(32).toString('base64url');
  const errors=[],requests=[];page.on('pageerror',error=>errors.push(error.message));
  let historical=false;
  const data=()=>({offerId:id,customerLocale:'en',status:'issued',revisionNumber:1,currency:'EUR',subtotal:100,taxAmount:20,totalAmount:120,validUntil:'2030-07-01T00:00:00Z',terms:{requestedStart:'2030-08-01T08:00:00Z',requestedEnd:'2030-08-01T16:00:00Z',timezone:'Europe/Sarajevo',taxBasis:'exclusive',lineItems:[{label:'Synthetic room hire',unit:'day',quantity:1,unitAmount:100,lineTotal:100}],adjustments:[],spaces:[{code:historical?null:'SAVED-ROOM',name:historical?null:'Synthetic recorded room name',blockKind:'event',startsAt:'2030-08-01T08:00:00Z',endsAt:'2030-08-01T16:00:00Z',requestedCapacity:20}],resources:[],cancellationTerms:'Synthetic recorded cancellation terms'}});
  await page.route('**/api/**',async route=>{
   requests.push(new URL(route.request().url()).pathname);
   assert.equal(new URL(route.request().url()).pathname,'/api/public/booking-offers/'+id,'public page called unrelated staff/catalogue endpoint');
   assert.equal(route.request().headers()['x-external-booking-token'],token);
   await route.fulfill({status:200,contentType:'application/json',headers:{'cache-control':'no-store, private'},body:JSON.stringify({data:data()})});
  });
  await page.goto(base+'/offers/'+id+'#token='+token);await page.getByText('Synthetic recorded room name',{exact:true}).waitFor();assert.equal(new URL(page.url()).hash,'');
  historical=true;await page.goto('about:blank');await page.goto(base+'/offers/'+id+'#token='+token);await page.getByText('Recorded space name unavailable',{exact:true}).waitFor();assert.equal(await page.getByText('Synthetic recorded room name',{exact:true}).count(),0);
  await page.locator('.public-language-choice select').selectOption('bs-BA');await page.getByText('Evidentirani naziv prostora nije dostupan',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});assert.match(await page.locator('.public-offer-list').first().innerText(),/01\.08\.2030/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.equal(requests.length,2);assert.deepEqual(errors,[]);await context.close();console.log(`PASS ${engine.name()} public offer labels: saved display, explicit unknown historical label, Bosnian mobile dates, fragment cleanup and no staff/catalogue requests`);
 }finally{await browser.close();}
}
