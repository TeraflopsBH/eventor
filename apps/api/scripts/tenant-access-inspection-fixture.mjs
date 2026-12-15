import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import argon2 from 'argon2';
import pg from 'pg';
assert.equal(process.env.EVENTOR_TENANT_ACCESS_SYNTHETIC,'1','Synthetic opt-in required');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();
try{
 await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');
 if(process.argv.includes('--cleanup')){
  const f=JSON.parse(process.env.EVENTOR_TENANT_ACCESS_FIXTURE??'null');assert.equal(f?.org,'10000000-0000-0000-0000-00000000000a');
  const accounts=[f.viewer,...Object.values(f.targets),f.foreign];
  for(const person of accounts){assert.ok(person.email.startsWith('ci-tenant-access-'));await owner.query("SELECT set_config('app.organization_id',$1,true)",[person.org]);
   assert.equal((await owner.query('SELECT m.id FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.id=$2 AND u.id=$3 AND u.email=$4',[person.org,person.actor,person.user,person.email])).rowCount,1);
   await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[person.org,person.actor]);
   await owner.query('UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[person.org,person.actor]);
  }
  await owner.query('COMMIT');console.log('PASS exact synthetic tenant-access fixture grant/session cleanup');
 }else{
  const org='10000000-0000-0000-0000-00000000000a',foreignOrg='22222222-2222-4222-8222-222222222222';
  const password=await argon2.hash('CI-only-password-2026',{type:argon2.argon2id});
  async function account(label,organizationId=org){
   await owner.query("SELECT set_config('app.organization_id',$1,true)",[organizationId]);
   assert.equal((await owner.query("SELECT id FROM eogp.organizations WHERE id=$1 AND status='active'",[organizationId])).rowCount,1);
   const user=randomUUID(),actor=randomUUID(),email='ci-tenant-access-'+user+'@example.invalid',displayName='Synthetic Access '+label+' '+randomBytes(5).toString('hex');
   await owner.query("INSERT INTO eogp.users(id,email,display_name,password_hash,status) VALUES($1,$2,$3,$4,'active')",[user,email,displayName,password]);
   await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,organizationId,user]);
   return{org:organizationId,user,actor,email,displayName};
  }
  const viewer=await account('Administrator'),targets={};for(const key of ['http','chromium','firefox'])targets[key]=await account(key);
  const foreign=await account('Foreign',foreignOrg),role=randomUUID();await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic access inspection administrator','organization')",[role,org,'CI-ACCESS-'+randomBytes(6).toString('hex')]);
  await owner.query("INSERT INTO eogp.role_permissions SELECT $1,$2,c FROM unnest(ARRAY['organization.manage','event.manage','guest.registry.read','guest.registry.manage']) c",[org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,viewer.actor,role]);
  await owner.query('COMMIT');await writeFile(process.env.EVENTOR_TENANT_ACCESS_FIXTURE_FILE,JSON.stringify({org,viewer:{...viewer,role},targets,foreign}),{mode:0o600});
  console.log('PASS synthetic tenant access administrator and ordinary unassigned colleagues');
 }
}finally{await owner.query('ROLLBACK');await owner.end();}
