import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import argon2 from 'argon2';
import pg from 'pg';
assert.equal(process.env.EVENTOR_CURRENT_RELATIONSHIP_SYNTHETIC,'1','Synthetic opt-in required');
if(process.argv.includes('--cleanup')){
 const f=JSON.parse(process.env.EVENTOR_CURRENT_RELATIONSHIP_FIXTURE??'null');assert.equal(f?.org,'10000000-0000-0000-0000-00000000000a');assert.ok(f.email?.startsWith('ci-current-relationship-'));
 const client=new pg.Client({connectionString:process.env.MIGRATOR_URL});await client.connect();
 try{await client.query('BEGIN');await client.query('SET LOCAL ROLE eventor_owner');await client.query("SELECT set_config('app.organization_id',$1,true)",[f.org]);
  const found=await client.query("SELECT m.id FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id JOIN eogp.roles r ON r.organization_id=m.organization_id WHERE m.organization_id=$1 AND m.id=$2 AND u.id=$3 AND u.email=$4 AND r.id=$5 AND r.code LIKE 'CI-RELATIONSHIP-%'",[f.org,f.actor,f.user,f.email,f.role]);assert.equal(found.rowCount,1);
  await client.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[f.org,f.actor,f.role]);
  await client.query('UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[f.org,f.actor]);await client.query('COMMIT');console.log('PASS exact synthetic current-relationship fixture grant/session cleanup');
 }finally{await client.query('ROLLBACK');await client.end();}
 process.exit(0);
}
const org='10000000-0000-0000-0000-00000000000a',user=randomUUID(),actor=randomUUID(),role=randomUUID(),email=`ci-current-relationship-${user}@example.invalid`;
const client=new pg.Client({connectionString:process.env.MIGRATOR_URL});await client.connect();
try{
 await client.query('BEGIN');await client.query('SET LOCAL ROLE eventor_owner');await client.query("SELECT set_config('app.organization_id',$1,true)",[org]);
 assert.equal((await client.query('SELECT id FROM eogp.organizations WHERE id=$1 AND status=\'active\'',[org])).rowCount,1);
 const password=await argon2.hash('CI-only-password-2026',{type:argon2.argon2id});
 await client.query("INSERT INTO eogp.users(id,email,display_name,password_hash,status) VALUES($1,$2,'Synthetic current-relationship operator',$3,'active')",[user,email,password]);
 await client.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
 await client.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic current-relationship role','organization')",[role,org,'CI-RELATIONSHIP-'+randomBytes(6).toString('hex')]);
 await client.query("INSERT INTO eogp.role_permissions SELECT $1,$2,c FROM unnest(ARRAY['guest.registry.read','guest.registry.manage','guest.registry.merge','guest.registry.relationships.manage','guest.registry.contacts.read','guest.registry.contacts.manage','guest.registry.references.read','guest.registry.references.manage']) c",[org,role]);
 await client.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
 await client.query('COMMIT');
 await writeFile(process.env.EVENTOR_CURRENT_RELATIONSHIP_FIXTURE_FILE,JSON.stringify({org,user,actor,role,email}),{mode:0o600});
 console.log('PASS synthetic current-relationship operator with eight independent ordinary Registry permissions');
}finally{await client.query('ROLLBACK');await client.end();}
