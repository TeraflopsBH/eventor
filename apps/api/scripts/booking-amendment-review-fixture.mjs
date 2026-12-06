// Shared canonical synthetic fixture; no caller-supplied booking or live tenant.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
async function initialFixtureSql(owner,{org,key,sourceSeconds=null,confirmed=true,multiInventory=false}){
 assert.equal(org,'11111111-1111-4111-8111-111111111111');
 await owner.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 assert.match((await owner.query('SELECT slug FROM eogp.organizations WHERE id=$1',[org])).rows[0]?.slug??'',/^ci[-_]/);
 const values={fixture:'synthetic bound commercial review',requested:{},answer:'Synthetic retained answer'};
 const envelope={schemaVersion:1,encryption:'ECP1',contactKind:'other',ciphertextBase64:encryptContactValue(JSON.stringify(values),key,{organizationId:org,contactKind:'other'}).toString('base64')};
 let sql=await readFile(new URL('../../../tests/database/booking_commercial_end_to_end_snapshot_smoke.sql',import.meta.url),'utf8');
 const end=confirmed?"  v_booking_id:=(v_confirmation->>'bookingId')::uuid;":"  v_confirmation:=eogp.confirm_booking_from_offer(";assert.equal(sql.split(end).length,2);sql=sql.slice(0,sql.indexOf(end)+(confirmed?end.length:0));
 if(multiInventory){
  assert.equal(sql.split('  v_resource_unit_id uuid := gen_random_uuid();').length,2);
  sql=sql.replace('  v_resource_unit_id uuid := gen_random_uuid();','  v_resource_unit_id uuid := gen_random_uuid();\n  v_additional_resource_unit_id uuid := gen_random_uuid();');
  const unit="  VALUES(v_resource_unit_id,v_org,v_resource_pool_id,'CI-CHAIR-UNIT-01','available');";assert.equal(sql.split(unit).length,2);
  sql=sql.replace(unit,unit+`
  INSERT INTO eogp.resource_pools(id,organization_id,venue_id,resource_type_id,code,name,capacity,status)
  VALUES(v_second_resource_pool_id,v_org,v_venue_id,v_resource_type_id,'CI-SECOND-POOL','Synthetic second chairs pool',10,'active');
  INSERT INTO eogp.resource_units(id,organization_id,resource_pool_id,unit_code,status)
  VALUES(v_additional_resource_unit_id,v_org,v_second_resource_pool_id,'CI-SECOND-UNIT','available');`);
  const quantity=`'Tracked chair',1,'{"fixture":"discrete-resource"}'::jsonb`;
  assert.equal(sql.split(quantity).length,2);sql=sql.replace(quantity,quantity.replace(",1,",",2,"));
  const part2=`  PERFORM eogp.reserve_pooled_resource(
    v_org,v_resource_pool_id,v_draft_revision_id,NULL,v_pooled_line_id,
    v_space_starts_at,v_space_ends_at,1,clock_timestamp()+interval '1 day',
    'ci-e2e-pooled-hold-part-2'
  );`;
  assert.equal(sql.split(part2).length,2);sql=sql.replace(part2,part2.replace('v_org,v_resource_pool_id,','v_org,v_second_resource_pool_id,'));
  const confirmation='  v_confirmation:=eogp.confirm_booking_from_offer(';assert.equal(sql.split(confirmation).length,2);
  sql=sql.replace(confirmation,`  PERFORM eogp.reserve_resource_unit(v_org,v_additional_resource_unit_id,v_draft_revision_id,NULL,NULL,v_discrete_line_id,
    v_space_starts_at,v_space_ends_at,clock_timestamp()+interval '1 day','ci-e2e-second-unit-hold');
`+confirmation);
 }
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])sql=sql.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8);sql=sql.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 const columns='id,organization_id,draft_id,revision_number,values_snapshot,timezone_name,';assert.equal(sql.split(columns).length,2);sql=sql.replace(columns,'id,organization_id,draft_id,revision_number,values_snapshot,requested_start,requested_end,timezone_name,');
 const original="v_draft_revision_id,v_org,v_draft_id,1,'{\"fixture\":\"commercial-snapshot\"}',";assert.equal(sql.split(original).length,2);sql=sql.replace(original,`v_draft_revision_id,v_org,v_draft_id,1,'${JSON.stringify(envelope).replaceAll("'","''")}',v_space_starts_at,v_space_ends_at,`);
 if(sourceSeconds!==null){sql=sql.replace("v_space_starts_at timestamptz := clock_timestamp()+interval '10 days';",`v_space_starts_at timestamptz := clock_timestamp()+interval '${sourceSeconds} seconds';`).replace("v_space_ends_at timestamptz := clock_timestamp()+interval '10 days 8 hours';",`v_space_ends_at timestamptz := clock_timestamp()+interval '${sourceSeconds} seconds 8 hours';`);}
 sql+="\n PERFORM set_config('app.ci_bound_review',jsonb_build_object('booking',v_booking_id,'creator',v_creator,'originalDraft',v_draft_id,'originalRevision',v_draft_revision_id,'price',v_price_revision_2,'policy',v_cancellation_revision_2,'approval',v_approval_revision_2)::text,false);END;$test$;";
 return{sql,values};
}

export async function createUnconfirmedCommercialFixture(owner,{org,key}){
 const {sql}=await initialFixtureSql(owner,{org,key,confirmed:false});
 await owner.query(sql);const source=(await owner.query("SELECT current_setting('app.ci_bound_review')::jsonb data")).rows[0].data;await owner.query('COMMIT');return source;
}

export async function createAmendmentCommercialFixture(owner,{org,key,sourceSeconds=null,targetSeconds=null,quoteSeconds=null,multiInventory=false}){
 assert.ok(quoteSeconds===null||(Number.isInteger(quoteSeconds)&&quoteSeconds>=3&&quoteSeconds<=600));
 const {sql,values}=await initialFixtureSql(owner,{org,key,sourceSeconds,multiInventory});
 await owner.query(sql);const s=(await owner.query("SELECT current_setting('app.ci_bound_review')::jsonb data")).rows[0].data;
 await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,s.creator]);
 const target=(await owner.query(`SELECT (clock_timestamp()+interval '${targetSeconds===null?'20 days':targetSeconds+' seconds'}')::text at`)).rows[0].at;
 const preview=(await owner.query('SELECT eogp.preview_booking_date_change($1,$2,$3,$4) result',[org,s.booking,s.creator,target])).rows[0].result;assert.equal(preview.available,true);
 const request=(await owner.query('SELECT eogp.record_booking_date_change($1,$2,$3,$4,$5,$6) result',[org,s.booking,s.creator,target,preview.reviewFingerprint,Buffer.concat([Buffer.from('EV1'),Buffer.alloc(40,8)])])).rows[0].result;
 const preparation=(await owner.query('SELECT eogp.read_booking_date_amendment_preparation($1,$2,$3,$4,true) result',[org,s.booking,request.requestId,s.creator])).rows[0].result;
 const encrypted=encryptContactValue(JSON.stringify({...values,requested:{startAt:preparation.requestedStart,endAt:preparation.requestedEnd,timezone:preparation.timezone}}),key,{organizationId:org,contactKind:'other'});
 const created=(await owner.query("SELECT eogp.create_booking_date_amendment_draft($1,$2,$3,$4,$5,$6,'Synthetic exact commercial context') result",[org,s.booking,request.requestId,s.creator,preparation.reviewFingerprint,encrypted])).rows[0].result;
 const priced=(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,NULL,$4,$5,$6,'USD','exclusive',clock_timestamp()+$7::interval,'[{\"itemCode\":\"ROOM\",\"quantity\":1}]','[]',0,'Synthetic bound review prices',false) result",[org,created.draftRevisionId,s.creator,s.price,s.policy,s.approval,quoteSeconds===null?'2 days':quoteSeconds+' seconds'])).rows[0].result;
 await owner.query('COMMIT');return{...s,request:request.requestId,draft:created.draftId,draftRevision:created.draftRevisionId,offer:priced.offerId,offerRevision:priced.offerRevisionId};
}
