// Isolated synthetic browser fixture. No SMTP transport is opened.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import argon2 from 'argon2';
import pg from 'pg';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
assert.equal(process.env.EVENTOR_NOTICE_EMAIL_BROWSER_FIXTURE,'true','Explicit isolated browser-fixture opt-in required');
const org='10000000-0000-0000-0000-00000000000a',booking='f0000000-0000-0000-0000-00000000000a',user='216b0000-0000-4000-8000-000000000001',actor='216b0000-0000-4000-8000-000000000002',role='216b0000-0000-4000-8000-000000000003',contact='216b0000-0000-4000-8000-000000000004';
const key=Buffer.from(process.env.EVENTOR_CONTACT_ENCRYPTION_KEY??'','base64');assert.equal(key.length,32);
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),worker=new pg.Client({connectionString:process.env.WORKER_URL});
const tx=async(client,fn)=>{await client.query('BEGIN');try{await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const result=await fn();await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');throw error;}};
try{
 await Promise.all([owner.connect(),runtime.connect(),worker.connect()]);await owner.query('SET ROLE eventor_owner');
 const password=await argon2.hash('CI-only-password-2026',{type:argon2.argon2id});
 await tx(owner,async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status,password_hash) VALUES($1,'ci-notice-email@example.invalid','Synthetic email reviewer','active',$2) ON CONFLICT(id) DO UPDATE SET password_hash=EXCLUDED.password_hash",[user,password]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active') ON CONFLICT DO NOTHING",[actor,org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'CI-NOTICE-EMAIL-BROWSER','Synthetic email reviewer','booking') ON CONFLICT DO NOTHING",[role,org]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage') ON CONFLICT DO NOTHING",[org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) SELECT $1,$2,$3,'booking',$4,$2 WHERE NOT EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL)",[org,actor,role,booking]);
  await owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext,email_hash,email_ciphertext) VALUES($1,$2,$3,'organizer',$4,repeat('b',64),$5) ON CONFLICT(id) DO UPDATE SET display_name_ciphertext=EXCLUDED.display_name_ciphertext,email_ciphertext=EXCLUDED.email_ciphertext",[contact,org,booking,encryptContactValue('Synthetic browser contact',key,{organizationId:org,contactKind:'other'}),encryptContactValue('browser-notice@example.invalid',key,{organizationId:org,contactKind:'email'})]);
  const config=randomUUID();await owner.query("INSERT INTO eogp.organization_delivery_config_revisions(id,organization_id,channel,revision,provider,settings,created_by_membership_id) SELECT $1,$2,'email',coalesce(max(revision),0)+1,'smtp',$3,$4 FROM eogp.organization_delivery_config_revisions WHERE organization_id=$2 AND channel='email'",[config,org,JSON.stringify({host:'smtp.example.invalid',port:587,transportSecurity:'starttls',authMode:'none',senderEmail:'synthetic-sender@example.invalid',senderName:'Synthetic provider',connectionTimeoutMs:1000}),actor]);
  await owner.query("INSERT INTO eogp.organization_delivery_config_heads(organization_id,channel,revision_id,delivery_enabled) VALUES($1,'email',$2,true) ON CONFLICT(organization_id,channel) DO UPDATE SET revision_id=EXCLUDED.revision_id,delivery_enabled=true",[org,config]);
  // Only never-attempted work owned by this synthetic fixture may be retired.
  await owner.query("UPDATE eogp.booking_disruption_email_deliveries SET status='failed',last_failure_code='TEST_FIXTURE_CLEANUP_NO_SUBMISSION',updated_at=clock_timestamp() WHERE organization_id=$1 AND requested_by_membership_id=$2 AND status='queued' AND attempt_count=0",[org,actor]);
  assert.equal((await owner.query("SELECT count(*)::integer n FROM eogp.booking_disruption_email_deliveries WHERE organization_id=$1 AND status IN('queued','sending')",[org])).rows[0].n,0,'Use an isolated database without other pending notice work');
 });
 for(const engine of ['chromium','firefox']){
  const notice=randomUUID();await tx(owner,()=>owner.query("INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id,affected_from,affected_until) VALUES($1,$2,$3,$4,'synthetic_browser',$5,'PRIVATE-BROWSER-OPERATIONAL-CANARY',$6,'2031-01-18T09:00Z','2031-01-18T12:00Z')",[notice,org,booking,`CI-MAIL-${notice}`,`Synthetic uncertain browser message ${engine}`,actor]));
  const delivery=await tx(runtime,async()=>{const preview=(await runtime.query("SELECT eogp.preview_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA') AS data",[org,booking,actor,notice,contact])).rows[0].data;return(await runtime.query("SELECT eogp.queue_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA',$6) AS data",[org,booking,actor,notice,contact,preview.reviewFingerprint])).rows[0].data;});
  const job=await tx(worker,async()=>(await worker.query('SELECT * FROM eogp.claim_booking_disruption_email($1)',[org])).rows[0]);assert.equal(job.delivery_id,delivery.deliveryId);
  await tx(worker,()=>worker.query("SELECT eogp.complete_booking_disruption_email($1,$2,$3,'uncertain','SMTP_UNKNOWN',NULL)",[org,job.delivery_id,job.attempt_id]));
 }
 console.log('PASS isolated booking-only email browser account and synthetic uncertain transport evidence; no SMTP opened');
}finally{await Promise.allSettled([owner.end(),runtime.end(),worker.end()]);}
