import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identifier=name=>'"'+name.replaceAll('"','""')+'"';
export async function capture(client){
  await client.query('RESET ROLE');
  try{
    const tables=new Map();
    for(const row of (await client.query(`SELECT c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relacl::text acl,pg_get_userbyid(c.relowner) owner
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p') ORDER BY c.relname`)).rows){
      const projection=row.relname==='venue_snapshot_shares'?"to_jsonb(t)-'native_approval_id'":'to_jsonb(t)';
      const data=(await client.query(`SELECT coalesce(jsonb_agg(${projection} ORDER BY (${projection})::text),'[]'::jsonb) data FROM eogp.${identifier(row.relname)} t`)).rows[0].data;
      const columns=(await client.query(`SELECT a.attname,a.atttypid::regtype::text type,a.attnotnull,a.attidentity,a.attgenerated,a.attacl::text acl,pg_get_expr(d.adbin,d.adrelid) default_expression
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=$1 AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`,[row.oid])).rows;
      const constraints=(await client.query('SELECT conname,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE conrelid=$1 ORDER BY conname',[row.oid])).rows;
      const triggers=(await client.query('SELECT tgname,pg_get_triggerdef(oid) definition FROM pg_trigger WHERE tgrelid=$1 AND NOT tgisinternal ORDER BY tgname',[row.oid])).rows;
      const policies=(await client.query('SELECT policyname,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname=\'eogp\' AND tablename=$1 ORDER BY policyname',[row.relname])).rows;
      const indexes=(await client.query('SELECT indexname,indexdef FROM pg_indexes WHERE schemaname=\'eogp\' AND tablename=$1 ORDER BY indexname',[row.relname])).rows;
      tables.set(row.relname,{row,columns,constraints,triggers,policies,indexes,digest:hash(data),count:data.length});
    }
    const functions=new Map((await client.query(`SELECT p.oid::regprocedure::text signature,p.oid,pg_get_functiondef(p.oid) definition,pg_get_userbyid(p.proowner) owner,p.proacl::text acl
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.prokind='f' ORDER BY p.oid::regprocedure::text`)).rows.map(row=>[row.signature,row]));
    return {tables,functions,ledger:(await client.query('SELECT * FROM eogp.schema_migrations ORDER BY version')).rows};
  }finally{await client.query('SET ROLE eventor_owner');}
}
export function verify(before,after,patched){
  const added=[...after.tables.keys()].filter(name=>!before.tables.has(name)).sort();
  assert.deepEqual(added,['event_native_plan_approvals','event_native_plan_reviews']);
  for(const name of added)assert.equal(after.tables.get(name).count,0);
  const newTriggers=new Set(['aa_native_plan_layer_guard','aa_native_plan_object_guard','aa_native_plan_resource_guard','aa_native_plan_binding_guard']);
  const observedTriggers=[];
  for(const [name,old] of before.tables){
    const current=after.tables.get(name);assert.ok(current,'Missing old table '+name);
    for(const key of (name==='schema_migrations'?['row','policies','indexes']:['row','policies','indexes','digest','count']))assert.deepEqual(current[key],old[key],name+' '+key);
    for(const trigger of old.triggers)assert.deepEqual(current.triggers.find(t=>t.tgname===trigger.tgname),trigger,name+' original trigger');
    for(const trigger of current.triggers.filter(t=>!old.triggers.some(x=>x.tgname===t.tgname))){assert.ok(newTriggers.has(trigger.tgname),'Unexpected new trigger '+trigger.tgname);observedTriggers.push(trigger.tgname);}
    if(name!=='venue_snapshot_shares'){
      assert.deepEqual(current.columns,old.columns,name+' columns');assert.deepEqual(current.constraints,old.constraints,name+' constraints');
    }else{
      assert.deepEqual(current.columns.filter(x=>x.attname!=='native_approval_id').map(x=>x.attname==='collaboration_grant_id'?{...x,attnotnull:true}:x),old.columns);
      const addedColumn=current.columns.find(x=>x.attname==='native_approval_id');assert.ok(addedColumn&&addedColumn.type==='uuid'&&!addedColumn.attnotnull&&!addedColumn.default_expression);
      const removed=old.constraints.filter(x=>!current.constraints.some(y=>y.conname===x.conname));
      assert.equal(removed.length,2,JSON.stringify(removed));
      assert.ok(removed.some(x=>x.definition==='CHECK ((organization_id <> event_owner_organization_id))'),JSON.stringify(removed));
      assert.ok(removed.some(x=>/^NOT NULL \"?collaboration_grant_id\"?$/.test(x.definition)),JSON.stringify(removed));
      for(const constraint of old.constraints.filter(x=>!removed.includes(x)))assert.deepEqual(current.constraints.find(x=>x.conname===constraint.conname),constraint);
      assert.deepEqual(current.constraints.filter(x=>!old.constraints.some(y=>y.conname===x.conname)).map(x=>x.conname).sort(),['venue_share_exclusive_authority','venue_share_native_approval_fk']);
    }
  }
  assert.deepEqual(observedTriggers.sort(),[...newTriggers].sort());
  for(const [signature,old] of before.functions){
    const current=after.functions.get(signature);assert.ok(current,'Missing old routine '+signature);
    if(patched.has(signature)){assert.deepEqual({...current,definition:old.definition},old,'Patched routine attributes '+signature);assert.notEqual(current.definition,old.definition);}
    else assert.deepEqual(current,old,'Original routine '+signature);
  }
  assert.deepEqual(after.ledger.filter(row=>row.version!=='000267'),before.ledger,'Old migration ledger changed');
  assert.equal(after.ledger.length,before.ledger.length+1);
  assert.equal(patched.size,4);
  console.log(`PASS populated prototype preservation: ${before.tables.size} old tables retain all business rows/owner/ACL/RLS/policies/indexes (ledger adds only267); only documented share column/constraint and four additive guards; ${before.functions.size} original routines unchanged except four assertion-guarded bodies; two empty private tables`);
}
