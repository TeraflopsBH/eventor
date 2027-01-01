import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productionApprovalFixture} from './production-approval-fixture.mjs';
import {operationalIssueEffects} from './operational-issue-fixture.mjs';
export async function checklistTemplateFixture(owner,temporal=null){
 assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]{16}$/);
 const f=await productionApprovalFixture(owner);
 let eventId=f.eventId;
 if(temporal){await f.owner(async()=>{
  const created=(await owner.query("SELECT eogp.create_organizer_event($1,$2,$3,'Synthetic exact elapsed-time template target',NULL,$4::timestamptz,$5::timestamptz,'Europe/Sarajevo','{}','{}') result",[f.org,f.actors.preparer.member,'SYN-TEMPLATE-'+randomUUID(),temporal.startsAt,temporal.endsAt])).rows[0].result;
  eventId=created.eventId;
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) SELECT organization_id,membership_id,role_id,'event',$3,granted_by_membership_id FROM eogp.user_role_grants WHERE organization_id=$1 AND scope_kind='event' AND scope_event_id=$2 AND revoked_at IS NULL",[f.org,f.eventId,eventId]);
  for(const code of ['guest_registry','invitations_rsvp','seating','guest_portal','checkin','prerequisites','operations_cockpit'])await owner.query("INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,changed_by_membership_id) VALUES($1,$2,$3,false,$4) ON CONFLICT(organization_id,event_id,capability_code) DO UPDATE SET enabled=false",[f.org,eventId,code,f.actors.preparer.member]);
 });}
 const args=key=>[f.org,f.actors[key].member,f.actors[key].session,eventId];
 const authorArgs=key=>[f.org,f.actors[key].member,f.actors[key].session];
 const author=(id,action,input,key='preparer',commandId=randomUUID())=>f.call(key,'SELECT eogp.execute_checklist_template($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...authorArgs(key),id,commandId,action,JSON.stringify(input)]);
 const read=(id,key='preparer',offset=0)=>f.call(key,'SELECT eogp.read_checklist_template($1,$2,$3,$4,$5) result',[...authorArgs(key),id,offset]);
 const published=(key='coordinator',offset=0)=>f.call(key,'SELECT eogp.list_event_checklist_templates($1,$2,$3,$4,$5) result',[...args(key),offset]);
 const preview=(id,publication,key='coordinator')=>f.call(key,'SELECT eogp.preview_checklist_template_application($1,$2,$3,$4,$5,$6) result',[...args(key),id,publication]);
 const apply=(id,input,key='coordinator',commandId=randomUUID())=>f.call(key,'SELECT eogp.execute_checklist_template_application($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args(key),id,commandId,JSON.stringify(input)]);
 const applications=(key='coordinator',offset=0)=>f.call(key,'SELECT eogp.list_checklist_template_applications($1,$2,$3,$4,$5) result',[...args(key),offset]);
 const application=(id,key='coordinator')=>f.call(key,'SELECT eogp.read_checklist_template_application($1,$2,$3,$4,$5) result',[...args(key),id]);
 const document=()=>({title:'Synthetic reusable ordinary preparation',items:[{itemId:randomUUID(),label:'Synthetic generic room preparation',dueOffsetSeconds:-3600},{itemId:randomUUID(),label:'Synthetic generic follow-up',dueOffsetSeconds:null}]});
 const input=p=>({expectedTemplateVersion:p.templateHeadVersion,publicationVersion:p.publicationVersion,sourceFingerprint:p.sourceFingerprint,reviewFingerprint:p.reviewFingerprint,reviewed:true,acknowledgedNewTasks:true,reason:'Synthetic explicit reviewed independent task creation'});
 // Test-only setup uses the existing reviewed event-change command.
 async function postpone(replacement){
  return f.owner(async()=>{
   await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'event.postponement.manage') ON CONFLICT DO NOTHING",[f.org,f.actors.preparer.role]);
   const revision=(await owner.query('SELECT current_revision FROM eogp.events WHERE organization_id=$1 AND id=$2',[f.org,eventId])).rows[0].current_revision;
   const request=(await owner.query("SELECT eogp.submit_event_change_request($1,$2,$3,'postpone',$4,'synthetic_template_calendar',NULL,NULL,$5::jsonb) result",[f.org,eventId,f.actors.preparer.member,revision,replacement===null?null:JSON.stringify(replacement)])).rows[0].result.changeRequestId;
   await owner.query("SELECT eogp.decide_event_change_request($1,$2,$3,'approved','Synthetic explicit reviewed date decision')",[f.org,request,f.actors.preparer.member]);
   const review=(await owner.query("SELECT eogp.read_event_change_execution_review($1,$2,$3,$4,'postpone') result",[f.org,eventId,f.actors.preparer.member,request])).rows[0].result;
   await owner.query("SELECT eogp.execute_reviewed_event_change($1,$2,$3,$4,'postpone',$5,$6,false)",[f.org,eventId,f.actors.preparer.member,request,revision,review.reviewFingerprint]);
  });
 }
 async function publish(doc=document(),id=randomUUID(),expected=0){const saved=await author(id,'save',{expectedVersion:expected,document:doc,reason:'Synthetic manually authored generic declarations'});const current=await read(id);const published=await author(id,'publish',{expectedVersion:current.headVersion,reviewFingerprint:current.reviewFingerprint,reviewed:true,reason:'Synthetic explicit exact configuration publication'});return{id,document:doc,saved,published,version:published.receipt.version};}
 return{...f,eventId,args,tasks:temporal?[]:f.tasks,authorArgs,author,read,published,preview,apply,applications,application,document,input,publish,postpone};
}
export const checklistTemplateEffects=(owner,org)=>operationalIssueEffects(owner,org);
