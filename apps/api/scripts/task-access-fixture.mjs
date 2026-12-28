import {randomUUID} from 'node:crypto';
import {checklistFixture} from './event-checklist-fixture.mjs';
export async function taskAccessFixture(c){
 const f=await checklistFixture(c),issuerRole=randomUUID(),issuerGrant=randomUUID(),a=f.actors.coordinator;
 await c.query('BEGIN');try{
  await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true)",[f.org]);
  await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic task access administrator','organization')",[issuerRole,f.org,'CI-TASK-ACCESS-'+issuerRole]);
  await c.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'organization.manage'),($1,$2,'task.perform')",[f.org,issuerRole]);
  await c.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$5)",[issuerGrant,f.org,a.member,issuerRole,f.actors.preparer.member]);
  await c.query("UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp(),expires_at=NULL WHERE organization_id=$1 AND membership_id=$2",[f.org,f.actors.performer.member]);
  const assignmentGrant=(await c.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,a.member,a.role])).rows[0].id;
  await c.query('COMMIT');return{...f,issuerRole,issuerGrant,assignmentGrant};
 }catch(e){await c.query('ROLLBACK');throw e;}
}
