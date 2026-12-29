import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {productionDependencyFixture} from './production-dependencies-fixture.mjs';
export async function verifyStaffingBrowsers(base,owner,env){
 const fixtures=[];for(let i=0;i<2;i++)fixtures.push(await productionDependencyFixture(owner,{precise:true}));
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child,buffer='',failure;const seen=new Set(),pending=[],cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{await new Promise((resolve,reject)=>{
  child=spawn('bash',['scripts/dev/run-browser-smoke.sh','internal-staffing'],{env:{...env,EVENTOR_STAFFING_BROWSER_FIXTURES:JSON.stringify(fixtures),EVENTOR_STAFFING_BROWSER_BASE_URL:'http://localhost:4173'},stdio:['ignore','pipe','inherit']});
  child.stdout.on('data',chunk=>{process.stdout.write(chunk);buffer+=chunk.toString();const lines=buffer.split(/\r?\n/);buffer=lines.pop();for(const line of lines){const match=/^STAFFING_FIXTURE_REVOKE_(MANAGER|STAFF) ([01])$/.exec(line);if(!match)continue;const kind=match[1],index=Number(match[2]),key=kind+index,f=fixtures[index];if(seen.has(key)){failure=Error('Repeated synthetic staff revocation');cancel();continue;}seen.add(key);
   const values=kind==='MANAGER'?[f.org,f.actors.coordinator.member,f.plannerGrant]:[f.org,f.actors.replacement.member,f.actors.replacement.role];
   pending.push(owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp(),expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND '+(kind==='MANAGER'?'id':'role_id')+'=$3 AND revoked_at IS NULL',values).then(r=>assert.equal(r.rowCount,1,'Synthetic source was not revoked')).catch(e=>{failure=e;cancel();}));
  }});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Staffing browsers failed '+code)));
 });await Promise.all(pending);if(failure)throw failure;assert.equal(seen.size,4,'Both independent actor losses in both engines must run');
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await Promise.allSettled(pending);await new Promise((resolve,reject)=>server.httpServer.close(e=>e?reject(e):resolve()));}
}
