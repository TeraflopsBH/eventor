import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';

/** Temporary built staff workspace against the owned acceptance API, never owner preview. */
export async function browser(base,fixture,actors,password){
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child;
 const cancel=()=>child?.kill('SIGTERM');process.once('SIGTERM',cancel);process.once('SIGINT',cancel);
 try{
  const value={...fixture,email:actors.find(actor=>actor.id===fixture.actor).email,sourceEmail:actors.find(actor=>actor.id===fixture.sourceManager).email,password};
  assert.ok(value.email&&value.sourceEmail);
  await new Promise((resolve,reject)=>{
   child=spawn('bash',['scripts/dev/run-browser-smoke.sh','event-plan'],{env:{...process.env,EVENTOR_EVENT_PLAN_FIXTURE:JSON.stringify(value),EVENTOR_EVENT_PLAN_BROWSER_BASE_URL:'http://localhost:4173'},stdio:'inherit'});
   child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Owned staff adoption browser exit '+code)));
  });
 }finally{
  process.removeListener('SIGTERM',cancel);process.removeListener('SIGINT',cancel);
  await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));
 }
}
