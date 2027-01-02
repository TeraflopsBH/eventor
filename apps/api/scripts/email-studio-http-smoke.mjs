import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { buildApi } from '../dist/src/server.js';
import { PostgresStaffSessionAuth } from '../dist/src/session-auth.js';
import { emailStudioFixture, studioDocument } from './email-studio-fixture.mjs';

export async function verifyEmailStudioHttp({owner,env}) {
  const f=await emailStudioFixture(owner),pool=new pg.Pool({connectionString:env.RUNTIME_URL}),authPool=new pg.Pool({connectionString:env.AUTH_URL});
  const origin='http://localhost:4175',auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
  const app=buildApi({pool,privateFieldEncryptionKey:randomBytes(32),contactEncryptionKey:f.contactKey,deliveryCredentialsEncryptionKey:f.deliveryKey,
    authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),
    createStaffSession:(r,b)=>auth.createStaffSession(r,b),getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l)});
  try {
    const base=await app.listen({host:'127.0.0.1',port:0}),clients={},root='/organizations/'+f.org+'/email-studio';
    async function login(key){const response=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:f.actors[key].email,password:f.password,organizationId:f.org})});assert.equal(response.status,200);clients[key]={cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; '),csrf:(await response.json()).data.csrfToken};}
    for(const key of ['preparer','replacement','outsider'])await login(key);
    async function send(key,path,{method='GET',body,raw,idempotency=randomUUID(),expected=200,csrf=true}={}){
      const client=clients[key],response=await fetch(base+path,{method,headers:{origin,...(client?{cookie:client.cookie}:{}),...(method==='GET'?{}:{...(body!==undefined||raw!==undefined?{'content-type':'application/json'}:{}),...(csrf&&client?{'x-csrf-token':client.csrf}:{}),'idempotency-key':idempotency})},body:raw??(body===undefined?undefined:JSON.stringify(body))});
      const text=await response.text(),result=text?JSON.parse(text):null;assert.equal(response.status,expected,JSON.stringify(result));
      if(path.includes('/email-studio'))assert.match(response.headers.get('cache-control')??'',/no-store/);
      return result;
    }
    await send('outsider',root+'/context',{expected:403});await send('anonymous',root+'/context',{expected:401});
    await send('preparer',root.replace(f.org,randomUUID())+'/context',{expected:403});
    for(const query of ['offset=01','offset=0&offset=1','offset=100001','actor='+f.actors.preparer.member])await send('preparer',root+'/templates?'+query,{expected:400});
    const source=studioDocument(),id=randomUUID(),path=root+'/templates/'+id;
    await send('preparer',root+'/preview',{method:'POST',body:{source,profile:'normal'},csrf:false,expected:403});
    await send('preparer',root+'/preview',{method:'POST',raw:'{broken',expected:400});
    await send('preparer',root+'/preview',{method:'POST',body:{source:{value:'S'.repeat(310*1024)},profile:'normal'},expected:413});
    for(const patch of [{schemaVersion:'1'},{purpose:'invitation'},{rawHtml:'<script>not-supported</script>'}])await send('preparer',root+'/preview',{method:'POST',body:{source:{...source,...patch},profile:'normal'},expected:400});
    const initial={commandId:randomUUID(),action:'save',input:{expectedVersion:0,title:'Synthetic actual HTTP Studio source',source,reason:'Synthetic cookie and CSRF save'}},key=randomUUID();
    const original=await send('preparer',path+'/commands',{method:'POST',body:initial,idempotency:key});assert.equal(original.data.version,1);
    await send('outsider',path,{expected:403});
    const context=(await send('preparer',root+'/context')).data,mode='independent_review';
    await send('preparer',root+'/policy/commands',{method:'POST',body:{commandId:randomUUID(),input:{expectedVersion:0,mode,reviewFingerprint:context.policyChoices.find(choice=>choice.mode===mode).reviewFingerprint,reviewed:true,acknowledgedPolicy:true,reason:'Synthetic HTTP explicit independent policy'}}});
    async function action(kind,version,actor='preparer'){
      const review=(await send(actor,path+'/review',{method:'POST',body:{expectedVersion:version,kind:kind==='retire'?'retirement':'content'}})).data;
      return send(actor,path+'/commands',{method:'POST',body:{commandId:randomUUID(),action:kind,input:{expectedVersion:version,reviewFingerprint:review.reviewFingerprint,reviewed:true,reason:'Synthetic HTTP exact '+kind}}});
    }
    await action('submit',1);await action('approve',2,'replacement');const publication=await action('publish',3);assert.equal(publication.data.stage,'published');
    assert.deepEqual(await send('preparer',path+'/commands',{method:'POST',body:initial,idempotency:key}),original);
    await f.owner(()=>owner.query("UPDATE eogp.idempotency_records SET response_body=jsonb_build_object('data',jsonb_build_object('forged',true)) WHERE organization_id=$1 AND principal_id=$2 AND operation_id='email.studio.revision' AND idempotency_key=$3",[f.org,f.actors.preparer.member,key]));
    await send('preparer',path+'/commands',{method:'POST',body:initial,idempotency:key,expected:409});
    assert.deepEqual(await send('preparer',path+'/commands',{method:'POST',body:initial}),original,'A fresh envelope failed to recover the original saved source');
    const review=(await send('preparer',path+'/self-test-review',{method:'POST',body:{publicationVersion:4}})).data,testId=randomUUID(),testKey=randomUUID();
    assert.equal(review.verifiedSelfEmail,f.actors.preparer.email.toLowerCase());
    const testBody={commandId:randomUUID(),input:{publicationVersion:4,reviewExpiresAt:review.reviewExpiresAt,reviewFingerprint:review.reviewFingerprint,reviewed:true,acknowledgedSyntheticSelfOnly:true,acknowledgedUncertainTestIds:review.unacknowledgedUncertainTestIds,reason:'Synthetic HTTP separately reviewed self-test'}};
    for(const patch of [{recipient:'other@example.invalid'},{smtp:{host:'unapproved.example.invalid'}},{status:'submitted'},{reviewed:'true'}])await send('preparer',path+'/self-tests/'+testId+'/commands',{method:'POST',body:{...testBody,input:{...testBody.input,...patch}},expected:400});
    const queued=await send('preparer',path+'/self-tests/'+testId+'/commands',{method:'POST',body:testBody,idempotency:testKey});assert.equal(queued.data.status,'queued');
    const history=(await send('preparer',root+'/self-tests')).data;assert.equal(history.items.length,1);assert.ok(!JSON.stringify(history).includes(f.actors.preparer.email));assert.ok(!JSON.stringify(history).includes('ciphertext'));
    await send('replacement',root+'/self-tests',{expected:403});
    await send('preparer',root+'/self-tests/'+testId+'/cancel',{method:'POST',body:{commandId:randomUUID(),input:{reviewed:true,reason:'Synthetic HTTP cancellation before bytes'}}});
    assert.deepEqual(await send('preparer',path+'/self-tests/'+testId+'/commands',{method:'POST',body:testBody,idempotency:testKey}),queued);
    assert.deepEqual(await send('preparer',path+'/self-tests/'+testId+'/commands',{method:'POST',body:testBody}),queued);
    assert.equal((await send('preparer',root+'/self-tests')).data.items[0].status,'cancelled');
    // Every current read/replay is reauthorized; a valid old receipt grants no access.
    await f.owner(()=>owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='organization.manage'",[f.org,f.actors.preparer.role]));
    await send('preparer',path+'/commands',{method:'POST',body:initial,expected:403});await send('preparer',path,{expected:403});
    await f.owner(()=>owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.manage')",[f.org,f.actors.preparer.role]));
    assert.equal((await send('preparer',path)).data.headVersion,4);
    await send('preparer','/auth/session',{method:'DELETE',expected:204});await send('preparer',root+'/context',{expected:401});
    const {verifyStudioHttpCommit}=await import('./email-studio-http-commit.mjs');await verifyStudioHttpCommit({owner,env,f,login,send,root});
    console.log('PASS actual HTTP/cookie/CSRF Studio author→independent review/publication→reviewed self-test/cancellation; private framing/recipient boundaries, original cache recovery after later state, forged-cache denial, current grant and committed logout checks');
  } finally { await app.close();await pool.end();await authPool.end(); }
}
