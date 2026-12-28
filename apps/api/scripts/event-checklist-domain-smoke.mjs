import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyChecklistDomain(c,f,partner,legacy){
 const {org,eventId,actors}=f;
 const grantsBefore=(await c.query('SELECT to_jsonb(g) data FROM eogp.user_role_grants g WHERE organization_id=$1 ORDER BY id',[org])).rows;
 async function call(key,sql,values=[],tenant=org,prepare){
  const actor=typeof key==='string'?actors[key]:key;
  await c.query('BEGIN');try{
   await c.query('SET LOCAL ROLE eventor_runtime');
   await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[tenant,actor.member]);
   if(prepare)await prepare();
   const out=await c.query(sql,values);await c.query('COMMIT');return out.rows[0]?.result;
  }catch(e){await c.query('ROLLBACK');throw e;}
 }
 const read=(key,task=null)=>call(key,task?'SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result':'SELECT eogp.read_event_checklist($1,$2,$3,$4,0) result',
  [org,actors[key].member,actors[key].session,eventId,...(task?[task]:[])]);
 const create=(member=actors.performer.member,label='Prepare the synthetic meeting')=>({label,dueAt:'2032-01-01T08:30:00Z',assigneeMembershipId:member,reason:'Synthetic explicitly prepared responsibility'});
 async function command(key,kind,task,details,id=randomUUID()){
  const result=await call(key,'SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[org,actors[key].member,actors[key].session,eventId,task,id,kind,JSON.stringify(details)]);
  return{...result,id,details,kind,task,key};
 }
 const retry=r=>command(r.key,r.kind,r.task,r.details,r.id);
 const reason='Synthetic explicit progress fact',progress=revision=>({expectedRevision:revision,reason,evidenceNote:'Synthetic plain text evidence'});
 async function denied(work,codes){await assert.rejects(work,e=>codes.includes(e.code),'Expected PostgreSQL denial '+codes);}
 assert.deepEqual((await read('coordinator')).tasks,[]);
 const composed=await call('coordinator','SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,\'create\',$6::jsonb) result',
  [org,actors.coordinator.member,actors.coordinator.session,eventId,randomUUID(),JSON.stringify(create(null,'Synthetic read-then-create transaction'))],org,
  ()=>c.query('SELECT eogp.read_event_checklist($1,$2,$3,$4,0)',[org,actors.coordinator.member,actors.coordinator.session,eventId]));
 assert.equal(composed.createdNow,true,'A prior authorized read made pending command checks fire too early');
 await denied(()=>read('preparer'),['42501']);await denied(()=>read('outsider'),['42501']);
 await denied(()=>command('preparer','create',null,create()),['42501']);
 await denied(()=>command('coordinator','create',null,{...create(),unexpected:true}),['22023']);
 await denied(()=>command('coordinator','create',null,{...create(),dueAt:'tomorrow'}),['22023']);
 await denied(()=>command('coordinator','create',null,create(actors.preparer.member)),['42501']);
 await denied(()=>command('coordinator','create',null,create(partner.actors.performer.member)),['42501']);
 await denied(()=>call('coordinator','SELECT eogp.read_event_checklist($1,$2,$3,$4,0) result',[org,actors.coordinator.member,partner.actors.coordinator.session,eventId]),['42501']);
 const first=await command('coordinator','create',null,create()),id=first.receipt.taskId;
 assert.equal(first.createdNow,true);assert.equal(first.receipt.revision,1);assert.equal((await read('coordinator')).hasOtherResponsibilities,true);
 assert.equal((await read('performer',id)).task.status,'not_started');
 await denied(()=>read('outsider',id),['P0002']);await denied(()=>read('outsider',randomUUID()),['P0002']);
 await denied(()=>command('coordinator','start',id,progress(1)),['42501']);
 await denied(()=>command('performer','start',id,progress(1)),['P2713']);
 const ack=await command('performer','acknowledge',id,{expectedRevision:1,reason});assert.equal(ack.receipt.revision,2);
 await command('performer','start',id,progress(2));
 assert.deepEqual((await retry(ack)).receipt,ack.receipt);assert.equal((await retry(ack)).createdNow,false);
 await denied(()=>command('performer','block',id,progress(2)),['P2711']);
 await command('performer','block',id,progress(3));await command('performer','resume',id,progress(4));await command('performer','complete',id,progress(5));
 const completed=await read('performer',id);assert.equal(completed.task.status,'completed');assert.equal(completed.history.length,6);assert.ok(completed.task.completedAt);
 await denied(()=>command('coordinator','cancel',id,{expectedRevision:6,reason}),['55000']);
 assert.deepEqual((await retry(first)).receipt,first.receipt);assert.equal((await read('coordinator',id)).task.revision,6);
 await denied(()=>command('coordinator','create',null,create(null,'Different meaning'),first.id),['P2711']);
 const second=await command('coordinator','create',null,create()),secondId=second.receipt.taskId;
 const originalAck=await command('performer','acknowledge',secondId,{expectedRevision:1,reason});await command('performer','start',secondId,progress(2));
 const before=await read('performer',secondId),reassign={...create(actors.replacement.member),expectedRevision:3,acknowledgedReassignment:false};
 await denied(()=>command('coordinator','update',secondId,reassign),['22023']);
 await command('coordinator','update',secondId,{...reassign,acknowledgedReassignment:true});
 const after=await read('replacement',secondId);assert.equal(after.task.status,'not_started');assert.equal(after.task.acknowledgedAt,null);assert.notEqual(after.task.assignmentEpoch,before.task.assignmentEpoch);
 assert.equal(after.history.length,1);assert.equal(after.history[0].revision,4);assert.equal(after.task.evidenceNote,null);
 assert.equal((await read('coordinator',secondId)).history.length,4,'Coordinator lost original assignment history');
 await denied(()=>read('performer',secondId),['P0002']);await denied(()=>retry(originalAck),['P0002']);
 await command('replacement','acknowledge',secondId,{expectedRevision:4,reason});await command('replacement','start',secondId,progress(5));await command('replacement','complete',secondId,progress(6));
 const unassigned=await command('coordinator','create',null,create(null));await command('coordinator','cancel',unassigned.receipt.taskId,{expectedRevision:1,reason});
 assert.deepEqual((await c.query('SELECT to_jsonb(g) data FROM eogp.user_role_grants g WHERE organization_id=$1 ORDER BY id',[org])).rows,grantsBefore,'Task workflow silently changed permission grants');
 // Trusted fixture provisioning of an EXISTING exact-task permission. The
 // checklist itself cannot create this grant or extend organization roles.
 const specific=await command('coordinator','create',null,create(null,'Synthetic exact-task assignment')),specificId=specific.receipt.taskId,role=randomUUID();
 await c.query("SELECT set_config('app.organization_id',$1,false),set_config('app.actor_membership_id',$2,false)",[org,actors.preparer.member]);
 await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'SYN-EXACT-TASK','Synthetic exact task performer','task')",[role,org]);
 await c.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'task.perform')",[org,role]);
 await c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_task_event_id,scope_task_id,granted_by_membership_id) VALUES($1,$2,$3,'task',$4,$5,$2)",[org,actors.preparer.member,role,eventId,specificId]);
 const exactMembers=await call('coordinator','SELECT eogp.list_event_checklist_members($1,$2,$3,$4,$5,\'\',0) result',[org,actors.coordinator.member,actors.coordinator.session,eventId,specificId]);
 assert.ok(exactMembers.members.some(v=>v.membershipId===actors.preparer.member));
 const newMembers=await call('coordinator','SELECT eogp.list_event_checklist_members($1,$2,$3,$4,NULL,\'\',0) result',[org,actors.coordinator.member,actors.coordinator.session,eventId]);
 assert.ok(!newMembers.members.some(v=>v.membershipId===actors.preparer.member),'An exact-task grant qualified unrelated/new tasks');
 await command('coordinator','update',specificId,{...create(actors.preparer.member),expectedRevision:1,acknowledgedReassignment:true});
 await command('preparer','acknowledge',specificId,{expectedRevision:2,reason});await command('preparer','start',specificId,progress(3));
 await denied(()=>read('preparer',id),['42501']);
 await c.query("SELECT set_config('app.organization_id','',false),set_config('app.actor_membership_id','',false)");
 for(const task of [legacy.approver,legacy.internal,legacy.delegated])await denied(()=>read('coordinator',task),['P0002']);
 // The exact original delegated projection/command remains usable across tenants.
 const projection=await call(partner.actors.performer,'SELECT eogp.get_assigned_task_projection($1,$2) result',[legacy.delegated,partner.actors.performer.member],partner.org);
 assert.equal(projection.taskCode,'SYN-DELEGATED');assert.equal(projection.status,'not_started');
 const delegated=await call(partner.actors.performer,"SELECT eogp.update_assigned_task_status($1,$2,'in_progress','synthetic_existing_start','{}') result",[legacy.delegated,partner.actors.performer.member],partner.org);
 assert.equal(delegated.status,'in_progress');
 assert.equal((await c.query('SELECT count(*)::integer count FROM eogp.persons WHERE organization_id=$1',[org])).rows[0].count,0);
 assert.equal((await c.query('SELECT count(*)::integer count FROM eogp.event_capability_overrides WHERE organization_id=$1 AND enabled',[org])).rows[0].count,0);
 assert.equal((await c.query('SELECT status FROM eogp.events WHERE organization_id=$1 AND id=$2',[org,eventId])).rows[0].status,'draft');
 console.log('PASS ordinary no-guest/module checklist create/explicit acknowledgement/progress/block/resume/complete/reassignment-reset/cancel/history and original receipt recovery; scope/identity/stale/terminal/legacy denials; original accepted delegated command preserved');
}
