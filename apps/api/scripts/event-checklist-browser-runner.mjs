import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {checklistFixture} from './event-checklist-fixture.mjs';

export async function verifyChecklistBrowsers(base,owner,env){
 const fixtures=[];for(let i=0;i<2;i++)fixtures.push(await checklistFixture(owner));
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child,buffer='',failure;const seen=new Set(),pending=[];const cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{
   child=spawn('bash',['scripts/dev/run-browser-smoke.sh','event-checklist'],{env:{...env,EVENTOR_CHECKLIST_BROWSER_FIXTURES:JSON.stringify(fixtures),EVENTOR_CHECKLIST_BROWSER_BASE_URL:'http://localhost:4173'},stdio:['ignore','pipe','inherit']});
   child.stdout.on('data',chunk=>{process.stdout.write(chunk);buffer+=chunk.toString();const lines=buffer.split(/\r?\n/);buffer=lines.pop();
    for(const line of lines){const match=/^CHECKLIST_FIXTURE_REVOKE ([01])$/.exec(line);if(!match)continue;const index=Number(match[1]);
     if(seen.has(index)){failure=Error('Repeated checklist fixture marker');cancel();continue;}seen.add(index);const f=fixtures[index];
     pending.push(owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[f.org,f.actors.coordinator.member,f.actors.coordinator.role])
      .then(result=>assert.equal(result.rowCount,1,'Synthetic coordinator grant was not revoked')).catch(error=>{failure=error;cancel();}));
    }
   });
   child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Checklist browsers failed '+code)));
  });
  await Promise.all(pending);if(failure)throw failure;assert.equal(seen.size,2,'Both real browser authority-loss scenarios must run');
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await Promise.allSettled(pending);await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
}
