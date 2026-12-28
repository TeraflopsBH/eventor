import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {productionDependencyFixture} from './production-dependencies-fixture.mjs';
export async function verifyProductionDependencyBrowsers(base,owner,env){
 const fixtures=[];for(let i=0;i<2;i++)fixtures.push(await productionDependencyFixture(owner,{precise:true}));
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child,buffer='',failure;const seen=new Set(),pending=[],cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{
   child=spawn('bash',['scripts/dev/run-browser-smoke.sh','production-dependencies'],{env:{...env,EVENTOR_DEPENDENCY_BROWSER_FIXTURES:JSON.stringify(fixtures),EVENTOR_DEPENDENCY_BROWSER_BASE_URL:'http://localhost:4173'},stdio:['ignore','pipe','inherit']});
   child.stdout.on('data',chunk=>{process.stdout.write(chunk);buffer+=chunk.toString();const lines=buffer.split(/\r?\n/);buffer=lines.pop();
    for(const line of lines){const match=/^PRODUCTION_DEPENDENCY_FIXTURE_REVOKE ([01])$/.exec(line);if(!match)continue;const index=Number(match[1]);
     if(seen.has(index)){failure=Error('Repeated synthetic timetable control marker');cancel();continue;}seen.add(index);const f=fixtures[index];
     pending.push(owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp(),expires_at=NULL WHERE organization_id=$1 AND id=$2 AND membership_id=$3 AND revoked_at IS NULL',[f.org,f.plannerGrant,f.actors.coordinator.member])
      .then(r=>assert.equal(r.rowCount,1,'Synthetic issuer source was not revoked')).catch(e=>{failure=e;cancel();}));
    }
   });child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Production dependency browsers failed '+code)));
  });await Promise.all(pending);if(failure)throw failure;assert.equal(seen.size,2,'Both actual browser authority-loss cases must run');
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await Promise.allSettled(pending);await new Promise((resolve,reject)=>server.httpServer.close(e=>e?reject(e):resolve()));}
}
