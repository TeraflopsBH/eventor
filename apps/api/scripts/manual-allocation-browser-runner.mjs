import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {manualFixture} from './manual-allocation-fixture.mjs';
export async function verifyManualBrowsers(base,owner,env){
 const fixtures=[];for(let i=0;i<2;i++)fixtures.push(await manualFixture(owner,{seating:false}));
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child;const cancel=()=>child?.kill('SIGTERM');process.once('SIGTERM',cancel);process.once('SIGINT',cancel);
 try{await new Promise((resolve,reject)=>{
  child=spawn('bash',['scripts/dev/run-browser-smoke.sh','manual-allocation'],{env:{...env,EVENTOR_MANUAL_BROWSER_FIXTURES:JSON.stringify(fixtures),EVENTOR_MANUAL_BROWSER_BASE_URL:'http://localhost:4173'},stdio:'inherit'});
  child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Manual allocation browsers failed '+code)));
 });}finally{process.removeListener('SIGTERM',cancel);process.removeListener('SIGINT',cancel);await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
}
