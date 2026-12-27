import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {admissionFixture} from './admission-fixture.mjs';

export async function verifyAdmissionPurposes(owner,env){
 const f=await admissionFixture(owner),{org,eventId,sessionId,members}=f;
 const supervisor=members.supervisor;
 async function tx(actor,fn){
  await owner.query('BEGIN');
  try{
   await owner.query('SET LOCAL ROLE eventor_owner');
   await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor.member]);
   const result=await fn();await owner.query('COMMIT');return result;
  }catch(error){await owner.query('ROLLBACK');throw error;}
 }
 const expires=new Date(Date.now()+20*60_000).toISOString(); // Synthetic test fixture, not a runtime default.
 const assign=(command=randomUUID(),member=members.gate,purpose='gate_operator',actions=['validate','arrive'],expiry=expires,actor=supervisor,session=sessionId)=>
  tx(actor,async()=>(await owner.query('SELECT eogp.assign_admission_purpose($1,$2,$3,$4,$5,$6,$7,$8,$9::text[],$10) result',
   [org,actor.member,actor.session,eventId,session,command,member.member,purpose,actions,expiry])).rows[0].result);
 const revoke=(id,command=randomUUID(),reason='Synthetic removal')=>tx(supervisor,async()=>(await owner.query('SELECT eogp.revoke_admission_purpose($1,$2,$3,$4,$5,$6,$7) result',
  [org,supervisor.member,supervisor.session,eventId,command,id,reason])).rows[0].result);
 const ceiling=(member,action,id,session=sessionId)=>tx(member,async()=>(await owner.query('SELECT eogp.admission_purpose_ceiling($1,$2,$3,$4,$5,$6) ceiling',[org,member.member,eventId,session,action,id])).rows[0].ceiling);
 const denied=(fn,code='42501')=>assert.rejects(fn,error=>error.code===code);
 const command=randomUUID(),gate=await assign(command);
 assert.equal(gate.createdNow,true);assert.deepEqual((await assign(command)).receipt,gate.receipt);
 const gateId=gate.receipt.purposeId;
 assert.ok(await ceiling(members.gate,'validate',gateId));assert.ok(await ceiling(members.gate,'arrive',gateId));
 assert.equal(await ceiling(members.gate,'issue',gateId),null);assert.equal(await ceiling(members.issuer,'validate',gateId),null);
 assert.equal(await ceiling(members.gate,'validate',gateId,randomUUID()),null);
 await denied(()=>assign(command,members.issuer),'23505');
 await denied(()=>assign(randomUUID(),members.gate,'pass_issuer',['issue']));
 await denied(()=>assign(randomUUID(),members.unqualified));
 await denied(()=>assign(randomUUID(),supervisor),'22023');
 await denied(()=>assign(randomUUID(),members.issuer,'pass_issuer',['issue','issue']),'22023');
 await denied(()=>assign(randomUUID(),members.gate,'gate_operator',['validate',null]),'22023');
 await denied(()=>assign(randomUUID(),members.gate,'gate_operator',['validate']),'22023');
 await denied(()=>assign(randomUUID(),members.gate,'gate_operator',['validate','arrive'],new Date(Date.now()+60*60_000).toISOString()));
 await denied(()=>assign(randomUUID(),members.gate,'gate_operator',['validate','arrive'],expires,members.issuer));
 const issuer=await assign(randomUUID(),members.issuer,'pass_issuer',['issue']);
 assert.ok(await ceiling(members.issuer,'issue',issuer.receipt.purposeId));
 assert.equal(await ceiling(members.issuer,'replace',issuer.receipt.purposeId),null);
 assert.equal(await ceiling(members.issuer,'validate',issuer.receipt.purposeId),null);
 // Base permission withdrawal takes effect without silently deleting the duty.
 await tx(supervisor,()=>owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='checkin.manage'",[org,members.gate.role]));
 assert.equal(await ceiling(members.gate,'arrive',gateId),null);
 await tx(supervisor,()=>owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'checkin.manage')",[org,members.gate.role]));
 const revoked=await revoke(gateId);assert.equal(revoked.createdNow,true);
 assert.equal((await revoke(gateId,revoked.receipt.commandId)).createdNow,false);
 assert.equal(await ceiling(members.gate,'arrive',gateId),null);
 // Original assignment replay remains a historical receipt, never renewed authority.
 assert.deepEqual((await assign(command)).receipt,gate.receipt);
 await denied(()=>revoke(gateId),'55000');
 await denied(()=>tx(supervisor,()=>owner.query('UPDATE eogp.event_admission_purposes SET expires_at=expires_at+interval \'1 minute\' WHERE organization_id=$1 AND id=$2',[org,gateId])),'55000');
 await denied(()=>tx(supervisor,()=>owner.query('DELETE FROM eogp.event_admission_commands WHERE organization_id=$1',[org])),'55000');
 // Revoking issuer purpose removes access; it does not require guest-directory access.
 await tx(supervisor,()=>owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='guest.read'",[org,supervisor.role]));
 assert.equal(await ceiling(members.issuer,'issue',issuer.receipt.purposeId),null);
 assert.equal((await revoke(issuer.receipt.purposeId)).createdNow,true);
 // Existing runtime cannot invoke the unfinished private foundation or read its rows.
 const runtime=new pg.Client({connectionString:env.RUNTIME_URL});await runtime.connect();
 try{
  for(const sql of ['SELECT * FROM eogp.event_admission_purposes','SELECT * FROM eogp.event_admission_commands',
   'SELECT eogp.admission_permission_ceiling(NULL,NULL,NULL,NULL)'])await assert.rejects(runtime.query(sql),error=>error.code==='42501');
 }finally{await runtime.end();}
 console.log('PASS admission purpose qualification, action separation, scope/expiry ceiling, metadata-only replay, revocation and private unfinished boundary');
 return f;
}
