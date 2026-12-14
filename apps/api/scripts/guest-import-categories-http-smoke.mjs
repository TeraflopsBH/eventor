import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {categoryWorkbook} from './guest-import-category-fixture.mjs';
assert.equal(process.env.EVENTOR_CATEGORY_IMPORT_SYNTHETIC,'1','Disposable synthetic fixtures required');
const base=process.env.EVENTOR_CATEGORY_IMPORT_BASE_URL??'http://localhost:4173',org='22222222-2222-4222-8222-222222222222',actor='bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();let auditTrigger=false;
try{
 await owner.query('SET ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 const login=await fetch(base+'/api/auth/session',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({email:'ci-b@example.invalid',password:'CI-only-password-2026',organizationId:org})});assert.equal(login.status,200);
 const cookies=login.headers.getSetCookie().map(c=>c.split(';')[0]),csrf=cookies.find(c=>c.startsWith('__Host-eventor_csrf=')).split('=').slice(1).join('=');
 const headers={origin:base,'content-type':'application/json',cookie:cookies.join('; '),'x-csrf-token':csrf};
 async function request(path,method='GET',data,key=randomUUID()){const r=await fetch(base+'/api'+path,{method,headers:{...headers,'idempotency-key':key},...(data?{body:JSON.stringify(data)}:{})});return{status:r.status,body:r.status===204?null:await r.json()};}
 async function write(path,data,method='POST',key=randomUUID()){const r=await request(path,method,data,key);assert.ok([200,201].includes(r.status),JSON.stringify(r));return r.body.data;}
 const suffix=randomUUID(),created=await write(`/organizations/${org}/events`,{eventCode:'CAT-HTTP-'+suffix,title:'Synthetic category import HTTP',startsAt:'2031-01-18T10:00:00Z',endsAt:'2031-01-18T12:00:00Z',timezoneName:'UTC'}),event=created.eventId;
 await write(`/events/${event}/guest-registry/enable`,{});
 const categories=`/events/${event}/guest-categories`,imports=`/events/${event}/guest-imports`;
 const vip=await write(categories,{code:'VIP',label:'Synthetic VIP'}),other=await write(categories,{code:'OTHER',label:'Synthetic other'}),retired=await write(categories,{code:'RETIRED',label:'Synthetic retired'});await write(categories+'/'+retired.categoryId+'/retire',{});
 const existing=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:'Existing-'+suffix,displayName:'Synthetic existing category profile'});
 const mapping={firstName:1,lastName:2,categoryCode:3},csv=`Given,Surname,Class\nSynthetic,New-${suffix},VIP\nSynthetic,Existing-${suffix},VIP\nSynthetic,Blank-${suffix},\nSynthetic,Unknown-${suffix},MISSING\nSynthetic,Retired-${suffix},RETIRED\nSynthetic,Invalid-${suffix},vip`;
 const prepared=await write(imports,{csv,mapping}),read=await request(imports+'/'+prepared.batchId);assert.equal(read.status,200,JSON.stringify(read));const preview=read.body.data;
 assert.equal(preview.categoryMapping,true);assert.equal(preview.rows[0].category.categoryId,vip.categoryId);assert.equal(preview.rows[0].sourceCategoryCode,'VIP');assert.ok(!Object.hasOwn(preview.rows[0].names,'categoryCode'));
 assert.deepEqual(preview.rows.slice(3).map(r=>r.errors),[['category_unknown'],['category_retired'],['category_invalid']]);
 const match=preview.rows[1].matches.find(m=>m.personId===existing.personId);assert.ok(match);
 const choices={reuse:[{rowNumber:3,personId:match.personId,expectedRevision:match.revision}]},nonce=randomUUID();
 const first=await write(imports+'/'+prepared.batchId+'/commit',choices,'POST',nonce);assert.equal(first.importedCount,3);assert.equal(first.categorizedRows,2);
 const rows=(await owner.query('SELECT r.row_number,p.id,p.person_id,p.revision,p.category_id FROM eogp.guest_import_rows r JOIN eogp.event_participations p ON p.organization_id=r.organization_id AND p.id=r.committed_participation_id WHERE r.organization_id=$1 AND r.batch_id=$2 ORDER BY r.row_number',[org,prepared.batchId])).rows;assert.equal(rows.length,3);assert.equal(rows[1].person_id,existing.personId);assert.equal(rows[2].category_id,null);
 await write(`/events/${event}/participations/${rows[0].id}/category`,{categoryId:other.categoryId,expectedRevision:rows[0].revision},'PATCH');await write(categories+'/'+vip.categoryId+'/retire',{});
 await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id='guest.import.commit' AND idempotency_key=$3",[org,actor,nonce]);
 const replay=await write(imports+'/'+prepared.batchId+'/commit',choices,'POST',nonce);assert.deepEqual(replay,first);
 assert.equal((await owner.query('SELECT category_id FROM eogp.event_participations WHERE id=$1',[rows[0].id])).rows[0].category_id,other.categoryId);
 assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.event_participations WHERE organization_id=$1 AND event_id=$2',[org,event])).rows[0].count,3);
 const exported=await request(`/events/${event}/participations/export`);assert.equal(exported.status,200);assert.deepEqual(exported.body.data.people.map(p=>p.categoryCode).sort(),[null,'OTHER','VIP'].sort());
 // XLSX uses the same mapping and independent event-specific category snapshot.
 const workbook=categoryWorkbook([['Given','Surname','Class'],['Synthetic','Workbook-'+suffix,'OTHER']]).toString('base64');
 const x=await write(imports+'/xlsx',{xlsx:workbook,sheetIndex:1,headerRow:1,mapping});const xp=await request(imports+'/'+x.batchId);assert.equal(xp.status,200);assert.equal(xp.body.data.rows[0].category.categoryId,other.categoryId);
 const xc=await write(imports+'/'+x.batchId+'/commit',{});assert.equal(xc.categorizedRows,1);
 // Catalogue retirement between review and commit leaves no person/roster effect.
 const temp=await write(categories,{code:'TEMP',label:'Synthetic temporary'}),driftName='Drift-'+suffix;
 const drift=await write(imports,{csv:`Given,Surname,Class\nSynthetic,${driftName},TEMP`,mapping});await write(categories+'/'+temp.categoryId+'/retire',{});
 const denied=await request(imports+'/'+drift.batchId+'/commit','POST',{});assert.equal(denied.status,409,JSON.stringify(denied));assert.equal(denied.body.code,'GUEST_IMPORT_CATEGORY_CHANGED');
 assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.persons WHERE organization_id=$1 AND last_name=$2',[org,driftName])).rows[0].count,0);
 // A final audit failure must roll back canonical creation and classification.
 const faultName='Fault-'+suffix,fault=await write(imports,{csv:`Given,Surname,Class\nSynthetic,${faultName},OTHER`,mapping});
 assert.match(fault.batchId,/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
 await owner.query(`CREATE FUNCTION eogp.ci_category_import_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='guest.import.categories_applied' AND NEW.aggregate_id='${fault.batchId}'::uuid THEN RAISE EXCEPTION 'synthetic category import final fault' USING ERRCODE='P2599';END IF;RETURN NEW;END;$$`);
 await owner.query('REVOKE ALL ON FUNCTION eogp.ci_category_import_failure() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');
 await owner.query('CREATE TRIGGER ci_category_import_failure BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.ci_category_import_failure()');auditTrigger=true;
 const failed=await request(imports+'/'+fault.batchId+'/commit','POST',{});assert.equal(failed.status,500,JSON.stringify(failed));assert.ok(!JSON.stringify(failed).includes(faultName));
 assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.persons WHERE organization_id=$1 AND last_name=$2',[org,faultName])).rows[0].count,0);
 assert.equal((await owner.query('SELECT state FROM eogp.guest_import_batches WHERE id=$1',[fault.batchId])).rows[0].state,'ready');
 await owner.query('DROP TRIGGER ci_category_import_failure ON eogp.audit_events');await owner.query('DROP FUNCTION eogp.ci_category_import_failure()');auditTrigger=false;
 assert.equal((await write(imports+'/'+fault.batchId+'/commit',{})).categorizedRows,1);
 // Separate field authority remains required with the optional category column.
 const refUser=randomUUID(),refMember=randomUUID(),refRole=randomUUID(),refGrant=randomUUID(),coreGrant=randomUUID(),refEmail='ci-category-ref-'+refUser+'@example.invalid';
 await owner.query("INSERT INTO eogp.users(id,email,display_name,status,password_hash) SELECT $1,$2,'Synthetic reference importer','active',password_hash FROM eogp.users WHERE email='ci-b@example.invalid'",[refUser,refEmail]);
 await owner.query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[refMember,org,refUser]);
 await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'7a700000-0000-4000-8000-000000000001','organization',$4)",[coreGrant,org,refMember,actor]);
 const refLogin=await fetch(base+'/api/auth/session',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({email:refEmail,password:'CI-only-password-2026',organizationId:org})});assert.equal(refLogin.status,200);const refCookies=refLogin.headers.getSetCookie().map(c=>c.split(';')[0]),refHeaders={origin:base,'content-type':'application/json',cookie:refCookies.join('; '),'x-csrf-token':refCookies.find(c=>c.startsWith('__Host-eventor_csrf=')).split('=').slice(1).join('=')};
 async function refRequest(path,data,key=randomUUID()){const r=await fetch(base+'/api'+path,{method:'POST',headers:{...refHeaders,'idempotency-key':key},body:JSON.stringify(data)});return{status:r.status,body:await r.json()};}
 const referenceSource={csv:`Given,Surname,Class,Reference\nSynthetic,Reference-${suffix},OTHER,external-${suffix}`,mapping,referenceMatch:{source:'CI_CATEGORY',column:4}};
 assert.equal((await refRequest(imports,referenceSource)).status,403,'category mapping implied reference permission');
 await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic independent reference authority','organization')",[refRole,org,'CATREF-'+refRole]);
 await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'guest.registry.references.read'),($1,$2,'guest.registry.references.manage')",[org,refRole]);
 await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$5)",[refGrant,org,refMember,refRole,actor]);
 const refPrepared=await refRequest(imports,referenceSource);assert.equal(refPrepared.status,201,JSON.stringify(refPrepared));const refBatch=refPrepared.body.data.batchId;
 const refView=await fetch(base+'/api'+imports+'/'+refBatch,{headers:refHeaders});assert.equal(refView.status,200);const refData=(await refView.json()).data;assert.equal(refData.canCreateReferences,true);assert.equal(refData.rows[0].category.categoryId,other.categoryId);assert.deepEqual(refData.rows[0].errors,['reference_unmatched']);
 const refKey=randomUUID(),refChoices={newReferenceRows:[2]},refApplied=await refRequest(imports+'/'+refBatch+'/commit',refChoices,refKey);assert.equal(refApplied.status,200,JSON.stringify(refApplied));assert.equal(refApplied.body.data.categorizedRows,1);
 await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE id=$1',[refGrant]);
 assert.equal((await refRequest(imports+'/'+refBatch+'/commit',refChoices,refKey)).status,403,'cached categorized reference import ignored current field authority');
 await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE id=$1',[coreGrant]);
 assert.equal((await request('/auth/session','DELETE',{})).status,204);assert.equal((await request(imports+'/'+prepared.batchId)).status,401);
 console.log('PASS real HTTP CSV/XLSX categories, reused identity, row diagnostics, export, cache-deleted recovery without reclassification, catalogue drift, separate reference authority, final-audit rollback and logout');
}finally{
 if(auditTrigger){await owner.query('DROP TRIGGER IF EXISTS ci_category_import_failure ON eogp.audit_events');await owner.query('DROP FUNCTION IF EXISTS eogp.ci_category_import_failure()');}
 await owner.end();
}
