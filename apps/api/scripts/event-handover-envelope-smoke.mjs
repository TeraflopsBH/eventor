import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {eventHandoverFixture,handoverEffects} from './event-handover-fixture.mjs';
export async function verifyEventHandoverEnvelope({owner}){
 const f=await eventHandoverFixture(owner,{production:false});
 for(let index=0;index<51;index++)await f.call('coordinator',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...f.args('coordinator'),randomUUID(),JSON.stringify({label:'Synthetic handover paged task '+index,dueAt:null,assigneeMembershipId:null,reason:'Synthetic complete-source pagination fixture'})]);
 const draft={expectedVersion:0,incomingMembershipId:f.actors.replacement.member,items:[]},first=await f.preview(draft,'coordinator','tasks',0),second=await f.preview(draft,'coordinator','tasks',50);
 assert.equal(first.source.total,53);assert.equal(first.source.items.length,50);assert.equal(first.source.nextOffset,50);assert.equal(second.source.items.length,3);assert.equal(second.source.nextOffset,null);assert.equal(new Set([...first.source.items,...second.source.items].map(task=>task.taskId)).size,53);assert.equal(first.reviewFingerprint,second.reviewFingerprint);assert.equal(first.source.sourceFingerprint,second.source.sourceFingerprint);
 const offered=await f.offer({items:[]}),accept=await f.decisionInput(offered.id),changed=second.source.items[0];
 await f.call('coordinator',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,'update',$7::jsonb) result",[...f.args('coordinator'),changed.taskId,randomUUID(),JSON.stringify({expectedRevision:changed.revision,label:changed.label+' corrected',dueAt:changed.dueAt,assigneeMembershipId:changed.assigneeMembershipId,acknowledgedReassignment:false,reason:'Synthetic later-page canonical source correction'})]);
 const before=await handoverEffects(owner,f.org);await assert.rejects(f.command('replacement',offered.id,'accept',accept),{code:'P2841'});assert.deepEqual(await handoverEffects(owner,f.org),before,'An off-screen source change escaped the exact incoming review guard');
 const record=await f.read(offered.id,'replacement','tasks',50);assert.equal(record.sourceChanged,true);assert.equal(record.source.items.length,3);assert.equal(record.source.sourceFingerprint,first.source.sourceFingerprint,'Recorded brief silently refreshed a later page');
 await f.command('replacement',offered.id,'decline',await f.decisionInput(offered.id,'replacement','decline'));
 // Explicit synthetic identities test only scoped lookup, not enrollment.
 await f.owner(async()=>{
  for(let index=0;index<52;index++){
   const user=randomUUID(),member=randomUUID(),grant=randomUUID(),name='Synthetic handover roster '+String(index).padStart(2,'0');
   async function copy(table,key,value,patch){
    const columns=(await owner.query("SELECT attname FROM pg_attribute WHERE attrelid=('eogp.'||$1)::regclass AND attnum>0 AND NOT attisdropped AND attgenerated='' AND attidentity='' ORDER BY attnum",[table])).rows.map(row=>'"'+row.attname.replaceAll('"','""')+'"').join(',');
    await owner.query('INSERT INTO eogp.'+table+'('+columns+') SELECT '+columns+' FROM jsonb_populate_record(NULL::eogp.'+table+', (SELECT to_jsonb(t) FROM eogp.'+table+' t WHERE '+key+'=$1)||$2::jsonb)',[value,JSON.stringify(patch)]);
   }
   await copy('users','id',f.actors.replacement.user,{id:user,email:'ci-handover-'+user+'@example.invalid',display_name:name});
   await copy('organization_memberships','id',f.actors.replacement.member,{id:member,user_id:user});
   await copy('user_role_grants','id',f.peerGrants.replacement,{id:grant,membership_id:member});
  }
 });
 const lookup=(offset=0)=>f.call('coordinator','SELECT eogp.list_event_handover_members($1,$2,$3,$4,$5,$6) result',[...f.args('coordinator'),'Synthetic handover roster ',offset]);
 const page1=await lookup(),page2=await lookup(50);assert.equal(page1.members.length,50);assert.equal(page1.nextOffset,50);assert.equal(page2.members.length,2);assert.equal(page2.nextOffset,null);assert.equal(new Set([...page1.members,...page2.members].map(member=>member.membershipId)).size,52);assert.ok([...page1.members,...page2.members].every(member=>Object.keys(member).sort().join(',')==='displayName,membershipId'));
 const history=await eventHandoverFixture(owner,{production:false});
 for(let index=0;index<52;index++){const item=await history.offer({items:[]});await history.command('replacement',item.id,'decline',await history.decisionInput(item.id,'replacement','decline'));}
 const h1=await history.workspace('coordinator',0),h2=await history.workspace('coordinator',50);assert.equal(h1.handovers.length,50);assert.equal(h1.nextOffset,50);assert.equal(h2.handovers.length,2);assert.equal(h2.nextOffset,null);assert.equal(new Set([...h1.handovers,...h2.handovers].map(record=>record.handoverId)).size,52);assert.equal(h1.headVersion,104);
 // Build the over-limit inventory using the real owning create command, with
 // a bounded setup timeout. Product source operations retain their15s limit.
 const large=await eventHandoverFixture(owner,{production:false}),open=await large.offer({items:[]});
 await large.owner(async()=>{
  await owner.query('SET LOCAL ROLE eventor_runtime');await owner.query("SET LOCAL statement_timeout='180s'");
  const args=[...large.args('coordinator')];
  await owner.query('SELECT set_config(\'app.organization_id\',$1,true),set_config(\'app.actor_membership_id\',$2,true)',[large.org,large.actors.coordinator.member]);
  await owner.query("DO $fixture$ BEGIN FOR index IN 1..4999 LOOP PERFORM eogp.execute_event_checklist("+args.map(value=>"'"+value+"'::uuid").join(',')+",NULL,gen_random_uuid(),'create',jsonb_build_object('label','Synthetic bounded inventory task '||index::text,'dueAt',NULL,'assigneeMembershipId',NULL,'reason','Synthetic complete owning inventory overflow fixture'));END LOOP;END $fixture$");
 });
 const current=await large.workspace(),over={expectedVersion:current.headVersion,incomingMembershipId:large.actors.replacement.member,items:[]};
 assert.equal(current.openOffer.handoverId,open.id);const unavailable=await large.read(open.id,'replacement');assert.equal(unavailable.currentSourceUnavailable,'source_limit');assert.equal(unavailable.canAccept,false);assert.equal(unavailable.canDecline,true);assert.equal(unavailable.source.total,2,'Historical brief lost its original bounded source');
 await large.command('replacement',open.id,'decline',await large.decisionInput(open.id,'replacement','decline'));
 over.expectedVersion=(await large.workspace()).headVersion;await assert.rejects(large.preview(over),{code:'P2843'});assert.equal((await large.workspace()).handovers.length,1);
 console.log('PASS complete handover53-task/52-member/52-history pagination, exact all-page fingerprint and off-screen source invalidation, plus5001 real owning tasks reject new preparation without dropping the original brief or reducing decision');
}
