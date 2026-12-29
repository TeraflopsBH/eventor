import {setTimeout as pause} from 'node:timers/promises';

// Await real authenticated responses in Node. An async waitForFunction predicate
// is a truthy Promise in the pinned browsers, even when it resolves to false.
export async function waitForBrowserResponse(page,path,predicate,{timeout=15000}={}){
 const deadline=performance.now()+timeout,url=new URL(path,page.url()).href;
 while(performance.now()<deadline){
  const response=await page.request.get(url,{timeout:Math.max(1,Math.ceil(deadline-performance.now()))});
  try{if(await predicate(response)&&performance.now()<=deadline)return;}
  finally{await response.dispose();}
  await pause(Math.min(25,Math.max(0,deadline-performance.now())));
 }
 throw Error('The expected browser response condition was not observed within its wait budget.');
}
