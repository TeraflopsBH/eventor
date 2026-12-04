-- Acquire resource catalog parents before any held-reservation conversion/cleanup row.
-- Existing migration bodies are frozen; preserve all other commands and ACLs.
CREATE FUNCTION eogp.assert_booking_reservation_confirmation_current(
 p_organization_id uuid,p_booking_id uuid,p_actor_membership_id uuid
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE v_member_status text;
BEGIN
  IF nullif(current_setting('app.organization_id', true), '')::uuid
     IS DISTINCT FROM p_organization_id
     OR nullif(current_setting('app.actor_membership_id', true), '')::uuid
          IS DISTINCT FROM p_actor_membership_id THEN
    RAISE EXCEPTION 'organization or staff actor context mismatch' USING ERRCODE = '42501';
  END IF;
  SELECT status INTO v_member_status
    FROM eogp.organization_memberships
   WHERE organization_id = p_organization_id AND id = p_actor_membership_id
   FOR SHARE;
  IF NOT FOUND OR v_member_status <> 'active' THEN
    RAISE EXCEPTION 'active booking-owner membership is required'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
    FROM eogp.user_role_grants AS user_grant
    JOIN eogp.role_permissions AS role_permission
      ON role_permission.organization_id = user_grant.organization_id
     AND role_permission.role_id = user_grant.role_id
   WHERE user_grant.organization_id = p_organization_id
     AND user_grant.membership_id = p_actor_membership_id
     AND user_grant.revoked_at IS NULL
     AND (user_grant.expires_at IS NULL OR user_grant.expires_at > clock_timestamp())
     AND role_permission.permission_code = 'booking.confirm'
     AND (user_grant.scope_kind = 'organization'
       OR (user_grant.scope_kind = 'booking' AND user_grant.scope_booking_id = p_booking_id))
   FOR SHARE OF user_grant, role_permission;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking.confirm permission is required for this booking'
      USING ERRCODE = '42501';
  END IF;

END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_reservation_confirmation_current(uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

DO $patch$
DECLARE definition text;before_text text:=$before$  v_booking_status text;$before$;
after_text text:=$after$  v_catalog_id uuid;
  v_booking_status text;$after$;
BEGIN
 definition:=pg_get_functiondef('eogp.confirm_booking_reservations(uuid,uuid,uuid,uuid,text)'::regprocedure);
 IF (length(definition)-length(replace(definition,before_text,'')))/length(before_text)<>1 THEN
  RAISE EXCEPTION 'expected unique reservation ordering patch marker';
 END IF;
 EXECUTE replace(definition,before_text,after_text);
END;
$patch$;

DO $patch$
DECLARE definition text;before_text text:=$before$  UPDATE eogp.resource_reservations
     SET status = 'expired'$before$;
after_text text:=$after$  -- Unit parents in stable order, then all pool parents in stable order.
  -- Include overdue held rows: the pool primitive can clean them after expiry.
  -- These selects lock catalog rows only, never the reservation subquery rows.
  FOR v_catalog_id IN
    SELECT u.id FROM eogp.resource_units u
     WHERE u.organization_id=p_organization_id AND u.id IN (
       SELECT r.resource_unit_id FROM eogp.resource_reservations r
        WHERE r.organization_id=p_organization_id
          AND r.booking_draft_revision_id=p_booking_draft_revision_id
          AND r.status='held'
     ) ORDER BY u.id FOR UPDATE OF u
  LOOP
    PERFORM eogp.assert_booking_reservation_confirmation_current(
      p_organization_id,p_booking_id,p_actor_membership_id);
  END LOOP;
  FOR v_catalog_id IN
    SELECT p.id FROM eogp.resource_pools p
     WHERE p.organization_id=p_organization_id AND p.id IN (
       SELECT coalesce(r.resource_pool_id,u.resource_pool_id)
         FROM eogp.resource_reservations r
         LEFT JOIN eogp.resource_units u
           ON u.organization_id=r.organization_id AND u.id=r.resource_unit_id
        WHERE r.organization_id=p_organization_id
          AND r.booking_draft_revision_id=p_booking_draft_revision_id
          AND r.status='held'
     ) ORDER BY p.id FOR UPDATE OF p
  LOOP
    PERFORM eogp.assert_booking_reservation_confirmation_current(
      p_organization_id,p_booking_id,p_actor_membership_id);
  END LOOP;
  PERFORM eogp.assert_booking_reservation_confirmation_current(
    p_organization_id,p_booking_id,p_actor_membership_id);

  UPDATE eogp.resource_reservations
     SET status = 'expired'$after$;
BEGIN
 definition:=pg_get_functiondef('eogp.confirm_booking_reservations(uuid,uuid,uuid,uuid,text)'::regprocedure);
 IF (length(definition)-length(replace(definition,before_text,'')))/length(before_text)<>1 THEN
  RAISE EXCEPTION 'expected unique reservation ordering patch marker';
 END IF;
 EXECUTE replace(definition,before_text,after_text);
END;
$patch$;

DO $patch$
DECLARE definition text;before_text text:=$before$    SELECT u.resource_pool_id, u.status, p.status
      INTO v_pool_id, v_unit_status, v_pool_status
      FROM eogp.resource_units u
      JOIN eogp.resource_pools p
        ON p.organization_id = u.organization_id
       AND p.id = u.resource_pool_id
     WHERE u.organization_id = p_organization_id
       AND u.id = p_resource_unit_id
     FOR UPDATE OF u, p;

    IF NOT FOUND OR v_unit_status <> 'available' OR v_pool_status <> 'active' THEN
      RAISE EXCEPTION 'resource unit not found or unavailable' USING ERRCODE = 'P0002';
    END IF;
$before$;
after_text text:=$after$    SELECT u.resource_pool_id, u.status
      INTO v_pool_id, v_unit_status
      FROM eogp.resource_units u
     WHERE u.organization_id = p_organization_id
       AND u.id = p_resource_unit_id
     FOR UPDATE OF u;
    IF NOT FOUND OR v_unit_status <> 'available' THEN
      RAISE EXCEPTION 'resource unit not found or unavailable' USING ERRCODE = 'P0002';
    END IF;

    SELECT p.status INTO v_pool_status
      FROM eogp.resource_pools p
     WHERE p.organization_id = p_organization_id AND p.id = v_pool_id
     FOR UPDATE OF p;
    IF NOT FOUND OR v_pool_status <> 'active' THEN
      RAISE EXCEPTION 'resource unit not found or unavailable' USING ERRCODE = 'P0002';
    END IF;
$after$;
BEGIN
 definition:=pg_get_functiondef('eogp.reserve_resource_unit(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text)'::regprocedure);
 IF (length(definition)-length(replace(definition,before_text,'')))/length(before_text)<>1 THEN
  RAISE EXCEPTION 'expected unique reservation ordering patch marker';
 END IF;
 EXECUTE replace(definition,before_text,after_text);
END;
$patch$;

