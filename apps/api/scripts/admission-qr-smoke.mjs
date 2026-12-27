import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {chromium,firefox} from 'playwright';
let moduleUrl=null;
if(process.env.EVENTOR_ADMISSION_QR_BUILT_DIR)for(const file of await readdir(process.env.EVENTOR_ADMISSION_QR_BUILT_DIR))if(file.endsWith('.js')){const code=await readFile(process.env.EVENTOR_ADMISSION_QR_BUILT_DIR+'/'+file,'utf8');if(code.includes(' as BrowserQRCodeSvgWriter'))moduleUrl='data:text/javascript;base64,'+Buffer.from(code).toString('base64');}
assert.ok(moduleUrl,'The actual built admission encoder must be included in QR acceptance');
const suffixes=Array.from({length:32},(_,i)=>createHash('sha256').update('Non-live admission QR fixture '+i).digest('base64url'));
for(const engine of [chromium,firefox]){
 const browser=await engine.launch();try{
  const page=await browser.newPage();await page.setContent('<main></main>');await page.addScriptTag({path:'/work/zxing-browser/umd/zxing-browser.min.js'});await page.addScriptTag({path:'/work/jsqr/dist/jsQR.js'});
  const report=await page.evaluate(async({moduleUrl,suffixes})=>{
   const built=moduleUrl?await import(moduleUrl):null,failures=[];let vectors=0;
   for(const [kind,writer] of [['published encoder',window.ZXingBrowser.BrowserQRCodeSvgWriter],...(built?[['actual built encoder',built.BrowserQRCodeSvgWriter]]:[])])for(const size of [256,320,410])for(const [index,suffix] of suffixes.entries()){
    const text='eventor:admission:v1:'+suffix,svg=new writer().write(text,size,size),image=new Image();image.src='data:image/svg+xml;base64,'+btoa(new XMLSerializer().serializeToString(svg));await image.decode();
    const canvas=document.createElement('canvas');canvas.width=size+64;canvas.height=size+64;const c=canvas.getContext('2d');c.fillStyle='white';c.fillRect(0,0,canvas.width,canvas.height);c.drawImage(image,32,32,size,size);
    const frame=c.getImageData(0,0,canvas.width,canvas.height),decoded=window.jsQR(frame.data,frame.width,frame.height);vectors++;if(decoded?.data!==text)failures.push({kind,size,index});
   }return{vectors,failures};
  },{moduleUrl,suffixes});console.log(engine.name(),JSON.stringify(report));assert.equal(report.failures.length,0,'Non-live rendered QR vectors failed');
 }finally{await browser.close();}
}
