\set ON_ERROR_STOP on
BEGIN;
DO $helper_boundary$
DECLARE helper regprocedure:='eogp.lock_booking_draft_reservation_parent(uuid,uuid)'::regprocedure;
BEGIN
 IF has_function_privilege('eventor_runtime',helper,'EXECUTE')
    OR has_function_privilege('eventor_auth',helper,'EXECUTE')
    OR has_function_privilege('eventor_worker',helper,'EXECUTE')
    OR EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.oid=helper AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN
  RAISE EXCEPTION 'draft reservation parent helper must remain private';
 END IF;
END;
$helper_boundary$;
ROLLBACK;
