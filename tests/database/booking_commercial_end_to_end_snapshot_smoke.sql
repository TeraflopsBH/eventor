-- End-to-end transactional verification of the commercial offer -> customer
-- acceptance -> approval -> booking confirmation path.
-- Runs as the migrator/owner, creates isolated synthetic actors/configuration
-- and venue inventory, invokes the production command functions, and rolls back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','11111111-1111-4111-8111-111111111111',true);

DO $test$
DECLARE
  v_org uuid := '11111111-1111-4111-8111-111111111111';
  v_creator uuid := 'dddddddd-4444-4444-8444-dddddddddddd';
  v_creator_user uuid := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  v_approver uuid := 'cccccccc-3333-4333-8333-cccccccccccc';
  v_approver_user uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  v_creator_role uuid := gen_random_uuid();
  v_approver_role uuid := gen_random_uuid();
  v_draft_id uuid := gen_random_uuid();
  v_draft_revision_id uuid := gen_random_uuid();
  v_venue_id uuid := gen_random_uuid();
  v_space_id uuid := gen_random_uuid();
  v_confirmation_space_id uuid := gen_random_uuid();
  v_alternative_space_id uuid := gen_random_uuid();
  v_held_alternative_space_id uuid := gen_random_uuid();
  v_expired_alternative_space_id uuid := gen_random_uuid();
  v_small_alternative_space_id uuid := gen_random_uuid();
  v_proposed_alternative_space_id uuid := gen_random_uuid();
  v_second_resource_pool_id uuid := gen_random_uuid();
  v_preview jsonb;
  v_before_reservation_count integer;
  v_after_reservation_count integer;
  v_tenant_denied boolean := false;
  v_resource_type_id uuid := gen_random_uuid();
  v_resource_pool_id uuid := gen_random_uuid();
  v_resource_unit_id uuid := gen_random_uuid();
  v_pooled_line_id uuid := gen_random_uuid();
  v_discrete_line_id uuid := gen_random_uuid();
  v_space_starts_at timestamptz := clock_timestamp()+interval '10 days';
  v_space_ends_at timestamptz := clock_timestamp()+interval '10 days 8 hours';
  v_tax_profile_id uuid;
  v_tax_revision_1 uuid;
  v_tax_revision_2 uuid;
  v_price_list_id uuid;
  v_price_revision_1 uuid;
  v_price_revision_2 uuid;
  v_cancellation_policy_id uuid;
  v_cancellation_revision_1 uuid;
  v_cancellation_revision_2 uuid;
  v_approval_policy_id uuid;
  v_approval_revision_1 uuid;
  v_approval_revision_2 uuid;
  v_offer_id uuid;
  v_offer_revision_id uuid;
  v_booking_id uuid;
  v_initial_source jsonb;
  v_recheck_source jsonb;
  v_booking_contact_id uuid := gen_random_uuid();
  v_request_capability_hash text := encode(eogp.digest(convert_to(gen_random_uuid()::text,'UTF8'),'sha256'),'hex');
  v_status_capability_hash text := encode(eogp.digest(convert_to(gen_random_uuid()::text,'UTF8'),'sha256'),'hex');
  v_external_idempotency_hash text := encode(eogp.digest(convert_to(gen_random_uuid()::text,'UTF8'),'sha256'),'hex');
  v_external_request_hash text := encode(eogp.digest(convert_to(gen_random_uuid()::text,'UTF8'),'sha256'),'hex');
  v_request_capability jsonb;
  v_status_capability jsonb;
  v_external_context jsonb;
  v_external_request jsonb;
  v_external_replay jsonb;
  v_external_status jsonb;
  v_cancellation_preview jsonb;
  v_cancellation_decision jsonb;
  v_cancellation_execution jsonb;
  v_external_request_id uuid;
  v_draft_hold_resource_id uuid;
  v_draft_hold_space_id uuid;
  v_invalid_draft_hold_id uuid;
  v_draft_hold_release jsonb;
  v_draft_hold_audit_count integer;
  v_token_sha256 text := encode(eogp.digest(convert_to(gen_random_uuid()::text,'UTF8'),'sha256'),'hex');
  v_idempotency_key_sha256 text := encode(eogp.digest(convert_to(gen_random_uuid()::text,'UTF8'),'sha256'),'hex');
  v_request_sha256 text := encode(eogp.digest(convert_to(gen_random_uuid()::text,'UTF8'),'sha256'),'hex');
  v_prepared jsonb;
  v_result jsonb;
  v_public_offer jsonb;
  v_confirmation jsonb;
  v_snapshot eogp.booking_confirmed_snapshots%ROWTYPE;
  v_expected_snapshot_sha256 text;
  v_approval_error_message text;
  v_hold_error_message text;
  v_tax_codes_v1 jsonb := '[{"taxCode":"STANDARD","label":"Standard rate","treatment":"percentage","rate":20}]'::jsonb;
  v_tax_codes_v2 jsonb := '[{"taxCode":"STANDARD","label":"Standard rate","treatment":"percentage","rate":30}]'::jsonb;
  v_approval_rules_v1 jsonb := '[{"code":"commercial-review","condition":{"kind":"always"},"requiredApprovals":1,"permission":"booking.approve","separationOfDuties":true}]'::jsonb;
  v_approval_rules_v2 jsonb := '[{"code":"commercial-review","condition":{"kind":"always"},"requiredApprovals":2,"permission":"booking.approve","separationOfDuties":true}]'::jsonb;
  v_cancellation_approval_rules jsonb := '{}'::jsonb;
  v_cancellation_commercial_rules jsonb := '{}'::jsonb;
  v_cancellation_notice_rules jsonb := '{}'::jsonb;
  v_line_items jsonb := '[{"itemCode":"ROOM","quantity":1}]'::jsonb;
  v_adjustments jsonb := '[
    {"code":"facility-fee","label":"Facility fee","kind":"fee","amount":10.00,"allocationMethod":"tax_code","taxCode":"STANDARD"},
    {"code":"partner-discount","label":"Partner discount","kind":"discount","amount":10.00,"allocationMethod":"proportional_to_lines"}
  ]'::jsonb;
  v_ciphertext bytea := convert_to('ECP1'||repeat('synthetic-customer-name-',3),'UTF8');
BEGIN
  -- The second actor is an isolated approver in the same tenant. The creator
  -- cannot approve because the pinned policy requires separation of duties.
  INSERT INTO eogp.users(id,email,display_name,status)
  VALUES
    (v_creator_user,'ci-commercial-creator@example.invalid','CI Commercial Creator','active'),
    (v_approver_user,'ci-commercial-approver@example.invalid','CI Commercial Approver','active');
  INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status,joined_at)
  VALUES
    (v_creator,v_org,v_creator_user,'active',clock_timestamp()),
    (v_approver,v_org,v_approver_user,'active',clock_timestamp());

  INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind)
  VALUES
    (v_creator_role,v_org,'ci-commercial-creator-'||replace(gen_random_uuid()::text,'-',''),'CI commercial creator','organization'),
    (v_approver_role,v_org,'ci-commercial-approver-'||replace(gen_random_uuid()::text,'-',''),'CI commercial approver','organization');
  INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code)
  VALUES
    (v_org,v_creator_role,'booking.manage'),
    (v_org,v_creator_role,'booking.draft.manage'),
    (v_org,v_creator_role,'booking.approve'),
    (v_org,v_creator_role,'booking.confirm'),
    (v_org,v_approver_role,'booking.approve'),
    (v_org,v_approver_role,'booking.cancellation.review'),
    (v_org,v_approver_role,'booking.cancellation.approve'),
    (v_org,v_approver_role,'booking.cancellation.execute');
  INSERT INTO eogp.user_role_grants(
    organization_id,membership_id,role_id,scope_kind,granted_by_membership_id
  ) VALUES
    (v_org,v_creator,v_creator_role,'organization',v_creator),
    (v_org,v_approver,v_approver_role,'organization',v_creator);
  PERFORM set_config('app.actor_membership_id',v_creator::text,true);
  PERFORM set_config('app.actor_membership_id',v_approver::text,true);
  BEGIN
    PERFORM eogp.get_booking_approval_policies(v_org,v_creator);
    RAISE EXCEPTION 'commercial permission helper accepted a caller-supplied membership different from the actor context';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  PERFORM set_config('app.actor_membership_id',v_creator::text,true);

  -- Isolated venue space and an exact requested interval for this commercial
  -- booking. The hold lifecycle is exercised below against this real inventory.
  INSERT INTO eogp.venues(id,organization_id,code,name,timezone_name)
  VALUES(v_venue_id,v_org,'CI-E2E-'||substr(gen_random_uuid()::text,1,8),'CI E2E Venue','Europe/Sarajevo');
  INSERT INTO eogp.venue_spaces(id,organization_id,venue_id,code,name,space_kind,capacity,status)
  VALUES
    (v_space_id,v_org,v_venue_id,'CI-ROOM','CI E2E Room','room',50,'active'),
    (v_confirmation_space_id,v_org,v_venue_id,'CI-ROOM-2','CI E2E Room 2','room',30,'active');

  INSERT INTO eogp.booking_drafts(
    id,organization_id,created_by_membership_id,status,current_revision_number
  ) VALUES(v_draft_id,v_org,v_creator,'draft',1);
  -- Draft projections cannot be requested using a different membership argument.
  PERFORM set_config('app.actor_membership_id',v_approver::text,true);
  BEGIN
    PERFORM eogp.get_booking_draft(v_org,v_draft_id,v_creator);
    RAISE EXCEPTION 'booking draft projection accepted an actor/context mismatch';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  PERFORM set_config('app.actor_membership_id',v_creator::text,true);

  INSERT INTO eogp.booking_draft_revisions(
    id,organization_id,draft_id,revision_number,values_snapshot,timezone_name,
    change_reason,created_by_membership_id
  ) VALUES(v_draft_revision_id,v_org,v_draft_id,1,'{"fixture":"commercial-snapshot"}',
    'Europe/Sarajevo','End-to-end commercial snapshot fixture',v_creator);
  INSERT INTO eogp.booking_draft_space_lines(
    organization_id,draft_revision_id,venue_space_id,block_kind,starts_at,ends_at,requested_capacity
  ) VALUES
    (v_org,v_draft_revision_id,v_space_id,'event_use',v_space_starts_at,v_space_ends_at,20),
    (v_org,v_draft_revision_id,v_confirmation_space_id,'event_use',v_space_starts_at,v_space_ends_at,10);

  -- One resource type is represented by both pooled inventory and a tracked
  -- discrete unit. The requested pooled quantity is intentionally split over
  -- two reservations to exercise partial-quantity aggregation.
  INSERT INTO eogp.resource_types(id,organization_id,code,name,unit_label,reservable)
  VALUES(v_resource_type_id,v_org,'CI-CHAIR','CI E2E Chair','chair',true);
  INSERT INTO eogp.resource_pools(
    id,organization_id,venue_id,resource_type_id,code,name,capacity,status
  ) VALUES(v_resource_pool_id,v_org,v_venue_id,v_resource_type_id,
           'CI-CHAIR-POOL','CI E2E Chairs',10,'active');
  INSERT INTO eogp.resource_units(id,organization_id,resource_pool_id,unit_code,status)
  VALUES(v_resource_unit_id,v_org,v_resource_pool_id,'CI-CHAIR-UNIT-01','available');
  INSERT INTO eogp.booking_resource_lines(
    id,organization_id,draft_revision_id,resource_type_id,line_code,label_snapshot,
    requested_quantity,value_snapshot
  ) VALUES
    (v_pooled_line_id,v_org,v_draft_revision_id,v_resource_type_id,'CHAIRS-POOL',
     'Pooled chairs',3,'{"fixture":"pooled-resource"}'::jsonb),
    (v_discrete_line_id,v_org,v_draft_revision_id,v_resource_type_id,'CHAIR-UNIT',
     'Tracked chair',1,'{"fixture":"discrete-resource"}'::jsonb);

  -- Unassigned holds remain permissible during draft allocation; they
  -- are rejected only if confirmation would convert them to booking stock.
  INSERT INTO eogp.resource_reservations(
    organization_id,resource_pool_id,booking_draft_revision_id,
    quantity,starts_at,ends_at,status,expires_at,idempotency_key
  ) VALUES(
    v_org,v_resource_pool_id,v_draft_revision_id,1,
    v_space_starts_at,v_space_ends_at,'held',
    clock_timestamp()+interval '1 day','ci-e2e-unlinked-draft-hold'
  ) RETURNING id INTO v_draft_hold_resource_id;

  INSERT INTO eogp.venue_space_time_blocks(
    organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,
    starts_at,ends_at,expires_at,idempotency_key,actor_membership_id
  ) VALUES(
    v_org,v_space_id,v_draft_revision_id,'draft_hold','held',
    v_space_starts_at,v_space_ends_at,clock_timestamp()+interval '1 day',
    'ci-e2e-amendment-space-hold',v_creator
  ) RETURNING id INTO v_draft_hold_space_id;

  -- The release command must bind its actor argument to the transaction
  -- context before inspecting or changing any reservation.
  PERFORM set_config('app.actor_membership_id',v_approver::text,true);
  BEGIN
    PERFORM eogp.release_booking_draft_reservations(
      v_org,v_draft_revision_id,ARRAY[v_draft_hold_resource_id],
      v_creator,'ci_actor_context_mismatch'
    );
    RAISE EXCEPTION 'draft release accepted an actor different from transaction context';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  PERFORM set_config('app.actor_membership_id',v_creator::text,true);
  IF (SELECT status FROM eogp.resource_reservations
       WHERE organization_id=v_org AND id=v_draft_hold_resource_id)<>'held' THEN
    RAISE EXCEPTION 'actor-context mismatch changed a draft resource hold';
  END IF;

  -- Duplicate IDs must be rejected before any partial release.
  BEGIN
    PERFORM eogp.release_booking_draft_reservations(
      v_org,v_draft_revision_id,
      ARRAY[v_draft_hold_resource_id,v_draft_hold_resource_id],
      v_creator,'ci_duplicate_draft_release'
    );
    RAISE EXCEPTION 'draft release accepted duplicate reservation IDs';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  IF (SELECT status FROM eogp.resource_reservations
       WHERE organization_id=v_org AND id=v_draft_hold_resource_id)<>'held' THEN
    RAISE EXCEPTION 'duplicate-ID rejection changed a draft resource hold';
  END IF;

  -- A draft amendment/reallocation may explicitly release selected active
  -- resource and space holds without cancelling the draft or affecting other
  -- reservations. The command records the actor, reason and exact changed IDs.
  v_draft_hold_release:=eogp.release_booking_draft_reservations(
    v_org,v_draft_revision_id,
    ARRAY[v_draft_hold_resource_id,v_draft_hold_space_id],
    v_creator,'ci_draft_reallocation'
  );
  IF (v_draft_hold_release->>'resourceReservationsReleased')::integer<>1
     OR (v_draft_hold_release->>'spaceReservationsReleased')::integer<>1
     OR (v_draft_hold_release->>'changed')::boolean IS DISTINCT FROM true
     OR v_draft_hold_release->'resourceReservationIdsReleased'<>jsonb_build_array(v_draft_hold_resource_id::text)
     OR v_draft_hold_release->'spaceReservationIdsReleased'<>jsonb_build_array(v_draft_hold_space_id::text) THEN
    RAISE EXCEPTION 'draft hold release did not return the exact selected resource/space rows: %',v_draft_hold_release;
  END IF;
  IF (SELECT status FROM eogp.resource_reservations WHERE organization_id=v_org AND id=v_draft_hold_resource_id)<>'released'
     OR (SELECT status FROM eogp.venue_space_time_blocks WHERE organization_id=v_org AND id=v_draft_hold_space_id)<>'released' THEN
    RAISE EXCEPTION 'draft hold release did not transition both selected rows to released';
  END IF;

  -- Repeating the exact request is a no-op and must not create another audit.
  v_draft_hold_release:=eogp.release_booking_draft_reservations(
    v_org,v_draft_revision_id,
    ARRAY[v_draft_hold_resource_id,v_draft_hold_space_id],
    v_creator,'ci_draft_reallocation'
  );
  IF (v_draft_hold_release->>'resourceReservationsReleased')::integer<>0
     OR (v_draft_hold_release->>'spaceReservationsReleased')::integer<>0
     OR (v_draft_hold_release->>'changed')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'repeated draft hold release was not idempotent: %',v_draft_hold_release;
  END IF;

  -- A mixed valid/unknown ID request must be rejected before changing the
  -- valid row. Clean up the surviving hold through the same command.
  INSERT INTO eogp.resource_reservations(
    organization_id,resource_pool_id,booking_draft_revision_id,
    quantity,starts_at,ends_at,status,expires_at,idempotency_key
  ) VALUES(
    v_org,v_resource_pool_id,v_draft_revision_id,1,
    v_space_starts_at,v_space_ends_at,'held',
    clock_timestamp()+interval '1 day','ci-e2e-invalid-draft-release'
  ) RETURNING id INTO v_invalid_draft_hold_id;
  BEGIN
    PERFORM eogp.release_booking_draft_reservations(
      v_org,v_draft_revision_id,
      ARRAY[v_invalid_draft_hold_id,'99999999-9999-4999-8999-999999999999'::uuid],
      v_creator,'ci_invalid_draft_reallocation'
    );
    RAISE EXCEPTION 'draft hold release accepted a mixed valid/unknown ID request';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  IF (SELECT status FROM eogp.resource_reservations
       WHERE organization_id=v_org AND id=v_invalid_draft_hold_id)<>'held' THEN
    RAISE EXCEPTION 'invalid mixed draft release partially changed a valid hold';
  END IF;
  PERFORM eogp.release_booking_draft_reservations(
    v_org,v_draft_revision_id,ARRAY[v_invalid_draft_hold_id],
    v_creator,'ci_draft_reallocation_cleanup'
  );

  SELECT count(*) INTO v_draft_hold_audit_count
    FROM eogp.audit_events
   WHERE organization_id=v_org
     AND action='booking.draft.reservations.released'
     AND aggregate_type='booking_draft'
     AND aggregate_id=v_draft_id
     AND actor_membership_id=v_creator
     AND reason_code='ci_draft_reallocation'
     AND safe_metadata->>'draftRevisionId'=v_draft_revision_id::text;
  IF v_draft_hold_audit_count<>1 THEN
    RAISE EXCEPTION 'draft hold release must emit exactly one actor-attributed audit event, got %',v_draft_hold_audit_count;
  END IF;

  -- Publish tax profile revision 1 at 20%.
  v_result:=eogp.create_booking_tax_profile(v_org,v_creator,
    'CI-E2E-TAX-'||substr(gen_random_uuid()::text,1,8),'CI E2E tax profile',
    'CI','CI-REG','USD','exclusive');
  v_tax_profile_id:=(v_result->>'taxProfileId')::uuid;
  v_tax_revision_1:=(v_result->>'revisionId')::uuid;
  PERFORM eogp.update_booking_tax_profile_draft_revision(
    v_org,v_tax_profile_id,v_tax_revision_1,v_creator,'CI','CI-REG','USD',
    'exclusive','invoice_total',2,NULL,NULL,v_tax_codes_v1
  );
  PERFORM eogp.publish_booking_tax_profile_revision(
    v_org,v_tax_profile_id,v_tax_revision_1,v_creator
  );

  -- Publish price-list revision 1 with one $100 line and the pinned 20% profile.
  v_result:=eogp.create_booking_price_list(v_org,v_creator,
    'CI-E2E-PRICE-'||substr(gen_random_uuid()::text,1,8),'CI E2E price list',
    'organization',NULL,NULL,'USD','exclusive');
  v_price_list_id:=(v_result->>'priceListId')::uuid;
  v_price_revision_1:=(v_result->>'revisionId')::uuid;
  PERFORM eogp.replace_booking_price_list_draft_items(
    v_org,v_price_list_id,v_price_revision_1,v_creator,'USD','exclusive',NULL,NULL,
    '[{"itemCode":"ROOM","label":"Meeting room","unit":"day","unitAmount":100.00,"quantityMin":1,"taxCode":"STANDARD"}]'::jsonb
  );
  PERFORM eogp.set_booking_price_list_tax_profile_revision(
    v_org,v_price_list_id,v_price_revision_1,v_tax_revision_1,v_creator
  );
  PERFORM eogp.publish_booking_price_list_revision(
    v_org,v_price_list_id,v_price_revision_1,v_creator
  );

  -- Publish cancellation terms and a one-approval policy with separation of duties.
  v_result:=eogp.create_booking_cancellation_policy(v_org,v_creator,
    'CI-E2E-CANCEL-'||substr(gen_random_uuid()::text,1,8),'CI E2E cancellation policy');
  v_cancellation_policy_id:=(v_result->>'policyId')::uuid;
  v_result:=eogp.create_booking_cancellation_policy_revision(
    v_org,v_cancellation_policy_id,v_creator,'request_only','Cancellation terms version 1',
    v_cancellation_approval_rules,v_cancellation_commercial_rules,v_cancellation_notice_rules
  );
  v_cancellation_revision_1:=(v_result->>'revisionId')::uuid;
  PERFORM eogp.publish_booking_cancellation_policy_revision(
    v_org,v_cancellation_policy_id,v_cancellation_revision_1,v_creator
  );

  v_result:=eogp.create_booking_approval_policy(v_org,v_creator,
    'CI-E2E-APPROVAL-'||substr(gen_random_uuid()::text,1,8),'CI E2E approval policy');
  v_approval_policy_id:=(v_result->>'policyId')::uuid;
  v_result:=eogp.create_booking_approval_policy_revision(
    v_org,v_approval_policy_id,v_creator,v_approval_rules_v1
  );
  v_approval_revision_1:=(v_result->>'revisionId')::uuid;
  PERFORM eogp.publish_booking_approval_policy_revision(
    v_org,v_approval_policy_id,v_approval_revision_1,v_creator
  );

  -- The offer-creator trigger captures the authenticated actor for separation-of-duties checks.
  PERFORM set_config('app.actor_membership_id',v_creator::text,true);

  -- Prepare the offer through the real command. The $10 fee and $10 discount
  -- both affect the taxable base; the 20% result is therefore $20 tax.
  v_prepared:=eogp.save_booking_offer_revision(
    v_org,v_draft_revision_id,v_creator,NULL,v_price_revision_1,
    v_cancellation_revision_1,v_approval_revision_1,'USD','exclusive',
    clock_timestamp()+interval '2 days',v_line_items,v_adjustments,0,
    'End-to-end snapshot test adjustments',false
  );
  v_offer_id:=(v_prepared->>'offerId')::uuid;
  v_offer_revision_id:=(v_prepared->>'offerRevisionId')::uuid;

  IF (v_prepared->>'subtotal')::numeric<>100.00
     OR (v_prepared->>'taxAmount')::numeric<>20.00
     OR (v_prepared->>'totalAmount')::numeric<>120.00 THEN
    RAISE EXCEPTION 'offer preparation calculated unexpected totals: %',v_prepared;
  END IF;

  -- Issue the exact revision and verify the real customer projection before
  -- the configuration catalogue advances.
  PERFORM eogp.issue_booking_offer(v_org,v_offer_id,v_creator,v_token_sha256);
  v_public_offer:=eogp.get_public_booking_offer_with_capability(v_offer_id,v_token_sha256);
  IF (v_public_offer->>'subtotal')::numeric<>100.00
     OR (v_public_offer->>'taxAmount')::numeric<>20.00
     OR (v_public_offer->>'totalAmount')::numeric<>120.00
     OR v_public_offer->'terms'->>'cancellationTerms'<>'Cancellation terms version 1'
     OR v_public_offer->'terms' ? 'taxCalculation'
     OR v_public_offer->'terms' ? 'taxAllocations'
     OR v_public_offer->'terms' ? 'profileRevisionId' THEN
    RAISE EXCEPTION 'customer projection does not expose the agreed amounts safely: %',v_public_offer;
  END IF;

  -- Publish tax-profile and price-list revision 2 with materially different
  -- values. Neither may rewrite the issued offer revision.
  v_result:=eogp.create_booking_tax_profile_revision(
    v_org,v_tax_profile_id,v_creator,'CI','CI-REG','USD','exclusive',
    'invoice_total',2,NULL,NULL
  );
  v_tax_revision_2:=(v_result->>'revisionId')::uuid;
  PERFORM eogp.update_booking_tax_profile_draft_revision(
    v_org,v_tax_profile_id,v_tax_revision_2,v_creator,'CI','CI-REG','USD',
    'exclusive','invoice_total',2,NULL,NULL,v_tax_codes_v2
  );
  PERFORM eogp.publish_booking_tax_profile_revision(
    v_org,v_tax_profile_id,v_tax_revision_2,v_creator
  );

  v_result:=eogp.create_booking_price_list_revision(
    v_org,v_price_list_id,v_creator,'USD','exclusive',NULL,NULL
  );
  v_price_revision_2:=(v_result->>'revisionId')::uuid;
  PERFORM eogp.replace_booking_price_list_draft_items(
    v_org,v_price_list_id,v_price_revision_2,v_creator,'USD','exclusive',NULL,NULL,
    '[{"itemCode":"ROOM","label":"Meeting room revised","unit":"day","unitAmount":250.00,"quantityMin":1,"taxCode":"STANDARD"}]'::jsonb
  );
  PERFORM eogp.set_booking_price_list_tax_profile_revision(
    v_org,v_price_list_id,v_price_revision_2,v_tax_revision_2,v_creator
  );
  PERFORM eogp.publish_booking_price_list_revision(
    v_org,v_price_list_id,v_price_revision_2,v_creator
  );

  -- Advance both other policy catalogues too. Confirmation must use the
  -- requirements and cancellation terms pinned in offer revision 1.
  v_result:=eogp.create_booking_cancellation_policy_revision(
    v_org,v_cancellation_policy_id,v_creator,'request_only','Cancellation terms version 2',
    v_cancellation_approval_rules,v_cancellation_commercial_rules,v_cancellation_notice_rules
  );
  v_cancellation_revision_2:=(v_result->>'revisionId')::uuid;
  PERFORM eogp.publish_booking_cancellation_policy_revision(
    v_org,v_cancellation_policy_id,v_cancellation_revision_2,v_creator
  );

  v_result:=eogp.create_booking_approval_policy_revision(
    v_org,v_approval_policy_id,v_creator,v_approval_rules_v2
  );
  v_approval_revision_2:=(v_result->>'revisionId')::uuid;
  PERFORM eogp.publish_booking_approval_policy_revision(
    v_org,v_approval_policy_id,v_approval_revision_2,v_creator
  );

  -- The customer still sees revision 1 terms and totals after all four
  -- catalogues have advanced. The offer has not been silently repriced.
  v_public_offer:=eogp.get_public_booking_offer_with_capability(v_offer_id,v_token_sha256);
  IF (v_public_offer->>'subtotal')::numeric<>100.00
     OR (v_public_offer->>'taxAmount')::numeric<>20.00
     OR (v_public_offer->>'totalAmount')::numeric<>120.00
     OR v_public_offer->'terms'->>'cancellationTerms'<>'Cancellation terms version 1' THEN
    RAISE EXCEPTION 'published successor configuration changed the issued customer offer: %',v_public_offer;
  END IF;

  -- Customer acceptance is recorded through the single-use capability command.
  v_result:=eogp.decide_booking_offer_with_capability(
    v_offer_id,v_token_sha256,'accepted',v_idempotency_key_sha256,v_request_sha256,
    v_ciphertext,NULL,NULL,NULL
  );
  IF v_result->>'decision'<>'accepted' OR coalesce((v_result->>'replayed')::boolean,true) THEN
    RAISE EXCEPTION 'customer acceptance did not create a new accepted decision: %',v_result;
  END IF;

  -- The offer creator must be rejected by the separation-of-duties gate.
  BEGIN
    PERFORM eogp.decide_booking_offer_approval(
      v_org,v_offer_id,v_offer_revision_id,v_creator,
      'commercial-review','approved','Creator must not self-approve'
    );
    RAISE EXCEPTION 'offer creator unexpectedly approved their own offer';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_approval_error_message = MESSAGE_TEXT;
    IF v_approval_error_message IS DISTINCT FROM
       'offer creator cannot approve this offer under its separation-of-duties rule' THEN
      RAISE;
    END IF;
  END;

  -- Only the independent approver may satisfy the pinned one-approval rule.
  PERFORM set_config('app.actor_membership_id',v_approver::text,true);
  v_result:=eogp.decide_booking_offer_approval(
    v_org,v_offer_id,v_offer_revision_id,v_approver,
    'commercial-review','approved','CI independent approval'
  );
  IF v_result->>'satisfied'<>'true' THEN
    RAISE EXCEPTION 'pinned approval requirement was not satisfied: %',v_result;
  END IF;
  PERFORM set_config('app.actor_membership_id',v_creator::text,true);

  -- Once the customer has accepted this exact offer revision, draft amendment
  -- must not release its holds out from under the confirmation workflow.
  INSERT INTO eogp.resource_reservations(
    organization_id,resource_pool_id,booking_draft_revision_id,
    quantity,starts_at,ends_at,status,expires_at,idempotency_key
  ) VALUES(
    v_org,v_resource_pool_id,v_draft_revision_id,1,
    v_space_starts_at,v_space_ends_at,'held',
    clock_timestamp()+interval '1 day','ci-e2e-accepted-offer-hold-release-guard'
  ) RETURNING id INTO v_draft_hold_resource_id;
  BEGIN
    PERFORM eogp.release_booking_draft_reservations(
      v_org,v_draft_revision_id,ARRAY[v_draft_hold_resource_id],
      v_creator,'ci_accepted_offer_release_rejected'
    );
    RAISE EXCEPTION 'draft release unexpectedly changed holds for an accepted offer revision';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    NULL;
  END;
  IF (SELECT status FROM eogp.resource_reservations
       WHERE organization_id=v_org AND id=v_draft_hold_resource_id)<>'held' THEN
    RAISE EXCEPTION 'accepted offer hold was changed by a rejected draft release';
  END IF;
  DELETE FROM eogp.resource_reservations
   WHERE organization_id=v_org AND id=v_draft_hold_resource_id;

  -- A missing hold must block commercial confirmation without partially
  -- creating a booking or changing the accepted offer.
  BEGIN
    PERFORM eogp.confirm_booking_from_offer(
      v_org,v_draft_revision_id,v_creator,'Expected missing space hold rejection'
    );
    RAISE EXCEPTION 'commercial confirmation unexpectedly succeeded without a space hold';
  EXCEPTION WHEN SQLSTATE '23P01' THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM eogp.booking_records WHERE organization_id=v_org AND source_offer_revision_id=v_offer_revision_id) THEN
    RAISE EXCEPTION 'failed missing-hold confirmation left a partial booking';
  END IF;

  -- An already-expired hold is not a substitute for the exact live hold.
  INSERT INTO eogp.venue_space_time_blocks(
    organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,
    starts_at,ends_at,expires_at,idempotency_key,actor_membership_id
  ) VALUES(
    v_org,v_space_id,v_draft_revision_id,'draft_hold','expired',
    v_space_starts_at,v_space_ends_at,clock_timestamp()-interval '1 minute',
    'ci-e2e-expired-space-hold',v_creator
  );
  BEGIN
    PERFORM eogp.confirm_booking_from_offer(
      v_org,v_draft_revision_id,v_creator,'Expected expired space hold rejection'
    );
    RAISE EXCEPTION 'commercial confirmation unexpectedly succeeded with an expired space hold';
  EXCEPTION WHEN SQLSTATE '23P01' THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM eogp.booking_records WHERE organization_id=v_org AND source_offer_revision_id=v_offer_revision_id) THEN
    RAISE EXCEPTION 'failed expired-hold confirmation left a partial booking';
  END IF;

  -- Supply the exact active hold. Confirmation must atomically convert it to
  -- booking occupancy while preserving the accepted commercial snapshot.
  INSERT INTO eogp.venue_space_time_blocks(
    organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,
    starts_at,ends_at,expires_at,idempotency_key,actor_membership_id
  ) VALUES(
    v_org,v_space_id,v_draft_revision_id,'draft_hold','held',
    v_space_starts_at,v_space_ends_at,clock_timestamp()+interval '1 day',
    'ci-e2e-live-space-hold',v_creator
  );

  -- One live hold is not enough for a two-space draft. The first hold must
  -- remain held and no booking may be created when the second is missing.
  BEGIN
    PERFORM eogp.confirm_booking_from_offer(
      v_org,v_draft_revision_id,v_creator,'Expected incomplete multi-space hold rejection'
    );
    RAISE EXCEPTION 'commercial confirmation unexpectedly succeeded with only one of two space holds';
  EXCEPTION WHEN SQLSTATE '23P01' THEN
    NULL;
  END;
  IF EXISTS (
    SELECT 1 FROM eogp.booking_records
     WHERE organization_id=v_org AND source_offer_revision_id=v_offer_revision_id
  ) OR (
    SELECT count(*) FROM eogp.venue_space_time_blocks
     WHERE organization_id=v_org AND booking_draft_revision_id=v_draft_revision_id
       AND reservation_kind='draft_hold' AND status='held'
  ) <> 1 THEN
    RAISE EXCEPTION 'incomplete multi-space confirmation left a partial booking or changed the valid hold';
  END IF;

  INSERT INTO eogp.venue_space_time_blocks(
    organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,
    starts_at,ends_at,expires_at,idempotency_key,actor_membership_id
  ) VALUES(
    v_org,v_confirmation_space_id,v_draft_revision_id,'draft_hold','held',
    v_space_starts_at,v_space_ends_at,clock_timestamp()+interval '1 day',
    'ci-e2e-live-alternative-space-hold',v_creator
  );

  -- With both space holds now valid, missing resource holds must independently
  -- block confirmation and must not leave a partially created booking.
  BEGIN
    PERFORM eogp.confirm_booking_from_offer(
      v_org,v_draft_revision_id,v_creator,'Expected missing resource hold rejection'
    );
    RAISE EXCEPTION 'commercial confirmation unexpectedly succeeded without resource holds';
  EXCEPTION WHEN SQLSTATE '23P01' THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM eogp.booking_records WHERE organization_id=v_org AND source_offer_revision_id=v_offer_revision_id) THEN
    RAISE EXCEPTION 'failed missing-resource-hold confirmation left a partial booking';
  END IF;

  -- Stale pooled and discrete holds must not satisfy the requested quantities.
  INSERT INTO eogp.resource_reservations(
    organization_id,resource_pool_id,booking_draft_revision_id,booking_resource_line_id,
    quantity,starts_at,ends_at,status,expires_at,idempotency_key
  ) VALUES(
    v_org,v_resource_pool_id,v_draft_revision_id,v_pooled_line_id,3,
    v_space_starts_at,v_space_ends_at,'expired',clock_timestamp()-interval '1 minute',
    'ci-e2e-expired-pooled-hold'
  );
  INSERT INTO eogp.resource_reservations(
    organization_id,resource_unit_id,booking_draft_revision_id,booking_resource_line_id,
    quantity,starts_at,ends_at,status,expires_at,idempotency_key
  ) VALUES(
    v_org,v_resource_unit_id,v_draft_revision_id,v_discrete_line_id,1,
    v_space_starts_at,v_space_ends_at,'expired',clock_timestamp()-interval '1 minute',
    'ci-e2e-expired-unit-hold'
  );
  BEGIN
    PERFORM eogp.confirm_booking_from_offer(
      v_org,v_draft_revision_id,v_creator,'Expected expired resource hold rejection'
    );
    RAISE EXCEPTION 'commercial confirmation unexpectedly succeeded with expired resource holds';
  EXCEPTION WHEN SQLSTATE '23P01' THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM eogp.booking_records WHERE organization_id=v_org AND source_offer_revision_id=v_offer_revision_id) THEN
    RAISE EXCEPTION 'failed expired-resource-hold confirmation left a partial booking';
  END IF;

  -- A live partial pooled quantity is still insufficient (2 of 3 chairs).
  PERFORM eogp.reserve_pooled_resource(
    v_org,v_resource_pool_id,v_draft_revision_id,NULL,v_pooled_line_id,
    v_space_starts_at,v_space_ends_at,2,clock_timestamp()+interval '1 day',
    'ci-e2e-pooled-hold-part-1'
  );
  BEGIN
    PERFORM eogp.confirm_booking_from_offer(
      v_org,v_draft_revision_id,v_creator,'Expected partial resource quantity rejection'
    );
    RAISE EXCEPTION 'commercial confirmation unexpectedly succeeded with only part of the pooled quantity';
  EXCEPTION WHEN SQLSTATE '23P01' THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM eogp.booking_records WHERE organization_id=v_org AND source_offer_revision_id=v_offer_revision_id) THEN
    RAISE EXCEPTION 'failed partial-resource confirmation left a partial booking';
  END IF;

  -- The reservation write boundary now rejects aggregate over-allocation
  -- before an invalid second hold can be persisted. Assert the exact guard
  -- diagnostic; the later confirmation preflight remains defence in depth
  -- for rows created by privileged maintenance or legacy paths.
  BEGIN
    PERFORM eogp.reserve_pooled_resource(
      v_org,v_resource_pool_id,v_draft_revision_id,NULL,v_pooled_line_id,
      v_space_starts_at,v_space_ends_at,2,clock_timestamp()+interval '1 day',
      'ci-e2e-pooled-hold-over-allocation'
    );
    RAISE EXCEPTION 'resource reservation unexpectedly accepted aggregate over-allocation';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hold_error_message = MESSAGE_TEXT;
    IF v_hold_error_message IS DISTINCT FROM 'booking resource line quantity exceeded' THEN
      RAISE;
    END IF;
  END;
  IF EXISTS (
    SELECT 1 FROM eogp.resource_reservations
     WHERE organization_id=v_org
       AND booking_draft_revision_id=v_draft_revision_id
       AND idempotency_key='ci-e2e-pooled-hold-over-allocation'
  ) THEN
    RAISE EXCEPTION 'rejected over-allocation unexpectedly persisted a resource hold';
  END IF;
  IF EXISTS (SELECT 1 FROM eogp.booking_records WHERE organization_id=v_org AND source_offer_revision_id=v_offer_revision_id) THEN
    RAISE EXCEPTION 'rejected over-allocation unexpectedly created a booking';
  END IF;

  -- Complete the pooled quantity with a second hold and reserve the discrete
  -- unit separately. Both must convert against their matching booking lines.
  PERFORM eogp.reserve_pooled_resource(
    v_org,v_resource_pool_id,v_draft_revision_id,NULL,v_pooled_line_id,
    v_space_starts_at,v_space_ends_at,1,clock_timestamp()+interval '1 day',
    'ci-e2e-pooled-hold-part-2'
  );
  PERFORM eogp.reserve_resource_unit(
    v_org,v_resource_unit_id,v_draft_revision_id,NULL,NULL,v_discrete_line_id,
    v_space_starts_at,v_space_ends_at,clock_timestamp()+interval '1 day',
    'ci-e2e-discrete-unit-hold'
  );

  -- A privileged/internal writer can create an unassigned draft hold.
  -- It must not be converted into confirmed occupancy by the commercial path.
  INSERT INTO eogp.resource_reservations(
    organization_id,resource_pool_id,booking_draft_revision_id,
    quantity,starts_at,ends_at,status,expires_at,idempotency_key
  ) VALUES(
    v_org,v_resource_pool_id,v_draft_revision_id,1,
    v_space_starts_at,v_space_ends_at,'held',
    clock_timestamp()+interval '1 day','ci-e2e-unlinked-confirmation-guard'
  );
  BEGIN
    PERFORM eogp.confirm_booking_from_offer(
      v_org,v_draft_revision_id,v_creator,'Expected unlinked resource hold rejection'
    );
    RAISE EXCEPTION 'commercial confirmation unexpectedly converted an unlinked resource hold';
  EXCEPTION WHEN SQLSTATE '23P01' THEN
    IF SQLERRM <> 'an active resource hold is not represented by a booking resource line' THEN
      RAISE EXCEPTION 'confirmation failed for an unexpected reason instead of the unlinked-hold guard: %',SQLERRM;
    END IF;
  END;
  IF EXISTS (
    SELECT 1 FROM eogp.booking_records
     WHERE organization_id=v_org AND source_offer_revision_id=v_offer_revision_id
  ) THEN
    RAISE EXCEPTION 'failed unlinked-hold confirmation left a partial booking';
  END IF;
  DELETE FROM eogp.resource_reservations
   WHERE organization_id=v_org
     AND idempotency_key='ci-e2e-unlinked-confirmation-guard';

  -- Confirmation uses the accepted revision and pinned one-approval rule,
  -- even though policy revision 2 now asks for two approvals.
  v_confirmation:=eogp.confirm_booking_from_offer(
    v_org,v_draft_revision_id,v_creator,'CI accepted offer confirmation'
  );
  v_booking_id:=(v_confirmation->>'bookingId')::uuid;
  IF v_confirmation->>'status'<>'confirmed'
     OR coalesce((v_confirmation->>'replayed')::boolean,true)
     OR (v_confirmation->>'spaceReservationsConfirmed')::integer<>2
     OR (v_confirmation->>'resourceReservationsConfirmed')::integer<>3 THEN
    RAISE EXCEPTION 'accepted offer did not produce a new confirmed booking: %',v_confirmation;
  END IF;

  IF (
    SELECT count(*) FROM eogp.venue_space_time_blocks block
     WHERE block.organization_id=v_org
       AND block.venue_space_id IN (v_space_id,v_confirmation_space_id)
       AND block.booking_id=v_booking_id AND block.booking_draft_revision_id IS NULL
       AND block.reservation_kind='booking' AND block.status='confirmed'
       AND block.starts_at=v_space_starts_at AND block.ends_at=v_space_ends_at
       AND block.expires_at IS NULL
  ) <> 2 THEN
    RAISE EXCEPTION 'both exact live space holds were not converted to confirmed booking occupancy';
  END IF;
  IF (SELECT count(*) FROM eogp.venue_space_time_blocks block
       WHERE block.organization_id=v_org AND block.booking_draft_revision_id=v_draft_revision_id
         AND block.status='held')<>0 THEN
    RAISE EXCEPTION 'draft space hold remained active after booking confirmation';
  END IF;

  -- The exclusion boundary is shared across reservation origins: a new
  -- temporary hold cannot overlap an already-confirmed booking reservation.
  BEGIN
    INSERT INTO eogp.venue_space_time_blocks(
      organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,
      starts_at,ends_at,expires_at,idempotency_key,actor_membership_id
    ) VALUES(
      v_org,v_space_id,v_draft_revision_id,'draft_hold','held',
      v_space_starts_at,v_space_ends_at,clock_timestamp()+interval '1 day',
      'ci-e2e-draft-hold-vs-confirmed-booking',v_creator
    );
    RAISE EXCEPTION 'overlapping draft hold unexpectedly coexisted with confirmed booking';
  EXCEPTION WHEN SQLSTATE '23P01' THEN
    NULL;
  END;
  IF EXISTS (
    SELECT 1 FROM eogp.venue_space_time_blocks
     WHERE organization_id=v_org
       AND idempotency_key='ci-e2e-draft-hold-vs-confirmed-booking'
  ) THEN
    RAISE EXCEPTION 'cross-origin overlapping draft hold was persisted';
  END IF;

  IF (SELECT count(*) FROM eogp.resource_reservations reservation
       WHERE reservation.organization_id=v_org AND reservation.booking_id=v_booking_id
         AND reservation.booking_draft_revision_id IS NULL
         AND reservation.status='confirmed' AND reservation.expires_at IS NULL
         AND reservation.starts_at=v_space_starts_at AND reservation.ends_at=v_space_ends_at)<>3 THEN
    RAISE EXCEPTION 'pooled and discrete resource holds were not all converted to confirmed reservations';
  END IF;
  IF (SELECT count(*) FROM eogp.resource_reservations reservation
       WHERE reservation.organization_id=v_org AND reservation.booking_draft_revision_id=v_draft_revision_id
         AND reservation.status='held')<>0 THEN
    RAISE EXCEPTION 'draft resource holds remained active after booking confirmation';
  END IF;

  -- Once confirmation has made the draft non-editable, even a newly-created
  -- residual hold cannot be released through the draft-amendment command.
  INSERT INTO eogp.resource_reservations(
    organization_id,resource_pool_id,booking_draft_revision_id,
    quantity,starts_at,ends_at,status,expires_at,idempotency_key
  ) VALUES(
    v_org,v_resource_pool_id,v_draft_revision_id,1,
    v_space_starts_at,v_space_ends_at,'held',
    clock_timestamp()+interval '1 day','ci-e2e-noneditable-draft-release'
  ) RETURNING id INTO v_invalid_draft_hold_id;
  BEGIN
    PERFORM eogp.release_booking_draft_reservations(
      v_org,v_draft_revision_id,ARRAY[v_invalid_draft_hold_id],
      v_creator,'ci_noneditable_draft_release'
    );
    RAISE EXCEPTION 'draft release accepted a non-editable confirmed draft';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  IF (SELECT status FROM eogp.resource_reservations
       WHERE organization_id=v_org AND id=v_invalid_draft_hold_id)<>'held' THEN
    RAISE EXCEPTION 'non-editable draft rejection changed a reservation';
  END IF;
  DELETE FROM eogp.resource_reservations
   WHERE organization_id=v_org AND id=v_invalid_draft_hold_id;
  IF (SELECT count(*) FROM eogp.resource_reservations reservation
       JOIN eogp.booking_resource_lines line
         ON line.organization_id=reservation.organization_id
        AND line.id=reservation.booking_resource_line_id
       WHERE reservation.organization_id=v_org AND reservation.booking_id=v_booking_id
         AND reservation.status='confirmed'
         AND ((reservation.resource_pool_id IS NOT NULL AND line.line_code='CHAIRS-POOL')
           OR (reservation.resource_unit_id IS NOT NULL AND line.line_code='CHAIR-UNIT')))<>3 THEN
    RAISE EXCEPTION 'confirmed resource reservations were not mapped to the correct booking resource lines';
  END IF;

  SELECT * INTO v_snapshot
    FROM eogp.booking_confirmed_snapshots
   WHERE organization_id=v_org AND booking_id=v_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'confirmed booking snapshot was not persisted';
  END IF;

  IF v_snapshot.offer_revision_id IS DISTINCT FROM v_offer_revision_id
     OR v_snapshot.cancellation_policy_revision_id IS DISTINCT FROM v_cancellation_revision_1
     OR v_snapshot.price_snapshot->>'currency'<>'USD'
     OR (v_snapshot.price_snapshot->>'subtotal')::numeric<>100.00
     OR (v_snapshot.price_snapshot->>'taxAmount')::numeric<>20.00
     OR (v_snapshot.price_snapshot->>'totalAmount')::numeric<>120.00
     OR v_snapshot.price_snapshot->'terms'->'taxConfiguration'->>'taxProfileRevisionId'<>v_tax_revision_1::text
     OR v_snapshot.price_snapshot->'terms'->>'cancellationTerms'<>'Cancellation terms version 1'
     OR (v_snapshot.price_snapshot->'terms'->'taxCalculation'->>'taxAmount')::numeric<>20.00
     OR v_snapshot.price_snapshot->'terms'->'adjustments'->0->'taxAllocations'->0->>'taxCode'<>'STANDARD'
     OR v_snapshot.price_snapshot->'terms'->'adjustments'->1->>'allocationMethod'<>'proportional_to_lines' THEN
    RAISE EXCEPTION 'confirmed price snapshot does not preserve the exact accepted financial terms: %',v_snapshot.price_snapshot;
  END IF;

  v_expected_snapshot_sha256:=encode(eogp.digest(convert_to(jsonb_build_object(
    'customerTerms',v_snapshot.customer_terms_snapshot,
    'price',v_snapshot.price_snapshot,
    'cancellationPolicyRevisionId',v_snapshot.cancellation_policy_revision_id
  )::text,'UTF8'),'sha256'),'hex');
  IF v_snapshot.snapshot_sha256<>v_expected_snapshot_sha256 THEN
    RAISE EXCEPTION 'confirmed snapshot hash does not match its immutable content';
  END IF;

  -- Later source indexing preserves the original commercial fixture on older
  -- schemas; its dedicated current-schema test requires the new tables.
  IF to_regclass('eogp.booking_commercial_source_versions') IS NOT NULL THEN
    v_initial_source:=eogp.read_booking_commercial_source(v_org,v_booking_id,v_creator);
    IF v_initial_source#>>'{currentSource,sourceKind}' IS DISTINCT FROM 'initial_snapshot'
       OR v_initial_source#>>'{currentSource,versionNumber}' IS DISTINCT FROM '1'
       OR v_initial_source#>>'{currentSource,initialSnapshotId}' IS DISTINCT FROM v_snapshot.id::text
       OR v_initial_source#>>'{currentSource,offerRevisionId}' IS DISTINCT FROM v_offer_revision_id::text
       OR v_initial_source#>>'{currentSource,cancellationPolicyRevisionId}' IS DISTINCT FROM v_cancellation_revision_1::text
       OR v_initial_source#>>'{currentSource,priceSummary,totalAmount}' IS DISTINCT FROM v_snapshot.price_snapshot->>'totalAmount'
       OR (v_initial_source#>>'{currentSource,confirmationRecordedAt}')::timestamptz IS DISTINCT FROM v_snapshot.created_at
       OR (SELECT count(*) FROM eogp.booking_commercial_source_versions WHERE organization_id=v_org AND booking_id=v_booking_id)<>1
       OR (SELECT count(*) FROM eogp.booking_commercial_source_heads WHERE organization_id=v_org AND booking_id=v_booking_id)<>1 THEN
      RAISE EXCEPTION 'initial confirmation did not index its exact immutable original source';
    END IF;
    IF eogp.initialize_booking_commercial_source(v_org,v_booking_id,v_snapshot.id) IS DISTINCT FROM (v_initial_source#>>'{currentSource,versionId}')::uuid THEN
      RAISE EXCEPTION 'repeated initialization changed the original commercial source identity';
    END IF;
    v_recheck_source:=eogp.read_booking_commercial_source(v_org,v_booking_id,v_creator);
    IF v_recheck_source IS DISTINCT FROM v_initial_source THEN RAISE EXCEPTION 'repeated source initialization changed recorded evidence';END IF;
  END IF;

  -- The original published price and tax revisions remain unchanged while
  -- successor revisions hold the new values.
  IF (SELECT unit_amount FROM eogp.booking_price_items
       WHERE organization_id=v_org AND price_list_revision_id=v_price_revision_1 AND item_code='ROOM')<>100.00
     OR (SELECT unit_amount FROM eogp.booking_price_items
       WHERE organization_id=v_org AND price_list_revision_id=v_price_revision_2 AND item_code='ROOM')<>250.00
     OR (SELECT (tax_codes->0->>'rate')::numeric FROM eogp.booking_tax_profile_revisions
       WHERE organization_id=v_org AND id=v_tax_revision_1)<>20
     OR (SELECT (tax_codes->0->>'rate')::numeric FROM eogp.booking_tax_profile_revisions
       WHERE organization_id=v_org AND id=v_tax_revision_2)<>30 THEN
    RAISE EXCEPTION 'publishing successor revisions mutated a prior price or tax revision';
  END IF;

  -- Issued offer terms and published tax configuration are protected from
  -- direct mutation, even when the test runs with the migration owner role.
  BEGIN
    UPDATE eogp.booking_offer_revisions
       SET terms_snapshot=terms_snapshot||'{"tampered":true}'::jsonb
     WHERE organization_id=v_org AND id=v_offer_revision_id;
    RAISE EXCEPTION 'issued offer terms unexpectedly accepted mutation';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    NULL;
  END;
  BEGIN
    UPDATE eogp.booking_tax_profile_revisions
       SET tax_codes=v_tax_codes_v2
     WHERE organization_id=v_org AND id=v_tax_revision_1;
    RAISE EXCEPTION 'published tax profile revision unexpectedly accepted mutation';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    NULL;
  END;
  BEGIN
    UPDATE eogp.booking_price_items
       SET unit_amount=999.00
     WHERE organization_id=v_org
       AND price_list_revision_id=v_price_revision_1
       AND item_code='ROOM';
    RAISE EXCEPTION 'published price-list item unexpectedly accepted mutation';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    NULL;
  END;

  -- Re-read after the rejected mutation attempts to ensure no financial drift.
  IF (SELECT total_amount FROM eogp.booking_offer_revisions
       WHERE organization_id=v_org AND id=v_offer_revision_id)<>120.00
     OR (SELECT (price_snapshot->>'totalAmount')::numeric FROM eogp.booking_confirmed_snapshots
       WHERE organization_id=v_org AND booking_id=v_booking_id)<>120.00 THEN
    RAISE EXCEPTION 'offer or confirmed snapshot changed after attempted mutation';
  END IF;

  -- The advisory allocation preview must identify usable same-venue space
  -- alternatives without treating active holds as free or expired holds as
  -- occupancy. A smaller-capacity space is not a valid alternative.
  INSERT INTO eogp.venue_spaces(
    id,organization_id,venue_id,code,name,space_kind,capacity,status
  ) VALUES
    (v_alternative_space_id,v_org,v_venue_id,'CI-ALT-FREE','CI Alternative Free','room',40,'active'),
    (v_held_alternative_space_id,v_org,v_venue_id,'CI-ALT-HELD','CI Alternative Held','room',40,'active'),
    (v_expired_alternative_space_id,v_org,v_venue_id,'CI-ALT-EXPIRED','CI Alternative Expired Hold','room',40,'active'),
    (v_small_alternative_space_id,v_org,v_venue_id,'CI-ALT-SMALL','CI Alternative Too Small','room',10,'active'),
    (v_proposed_alternative_space_id,v_org,v_venue_id,'CI-ALT-PROPOSED','CI Alternative Already Proposed','room',40,'active');

  INSERT INTO eogp.venue_space_time_blocks(
    organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,
    starts_at,ends_at,expires_at,idempotency_key,actor_membership_id
  ) VALUES
    (v_org,v_held_alternative_space_id,v_draft_revision_id,'draft_hold','held',
     v_space_starts_at,v_space_ends_at,v_space_ends_at+interval '1 day',
     'ci-preview-active-alternative-hold',v_creator),
    (v_org,v_expired_alternative_space_id,v_draft_revision_id,'draft_hold','expired',
     v_space_starts_at,v_space_ends_at,clock_timestamp()-interval '1 minute',
     'ci-preview-expired-alternative-hold',v_creator);

  -- The first pool already has four confirmed units in use. The expired hold
  -- must not reduce its six remaining units; the second pool is fully held.
  INSERT INTO eogp.resource_pools(
    id,organization_id,venue_id,resource_type_id,code,name,capacity,status
  ) VALUES(v_second_resource_pool_id,v_org,v_venue_id,v_resource_type_id,
           'CI-CHAIR-POOL-2','CI E2E Chairs Pool 2',2,'active');

  INSERT INTO eogp.resource_reservations(
    organization_id,resource_pool_id,booking_draft_revision_id,quantity,
    starts_at,ends_at,status,expires_at,idempotency_key
  ) VALUES
    (v_org,v_resource_pool_id,v_draft_revision_id,2,
     v_space_starts_at,v_space_ends_at,'expired',clock_timestamp()-interval '1 minute',
     'ci-preview-expired-resource-hold'),
    (v_org,v_second_resource_pool_id,v_draft_revision_id,2,
     v_space_starts_at,v_space_ends_at,'held',v_space_ends_at+interval '1 day',
     'ci-preview-active-resource-hold');

  SELECT count(*) INTO v_before_reservation_count
    FROM eogp.resource_reservations
   WHERE organization_id=v_org;

  v_preview:=eogp.preview_booking_draft_allocation_availability(
    v_org,v_draft_id,v_creator,
    jsonb_build_array(jsonb_build_object(
      'venueSpaceId',v_space_id,
      'startsAt',v_space_starts_at,
      'endsAt',v_space_ends_at,
      'requestedCapacity',20
    ),jsonb_build_object(
      'venueSpaceId',v_proposed_alternative_space_id,
      'startsAt',v_space_starts_at,
      'endsAt',v_space_ends_at,
      'requestedCapacity',20
    )),
    jsonb_build_array(jsonb_build_object(
      'resourceTypeId',v_resource_type_id,
      'requestedQuantity',7
    )),
    v_space_starts_at,v_space_ends_at
  );

  IF coalesce((v_preview->>'advisoryOnly')::boolean,false) IS NOT TRUE
     OR coalesce((v_preview->'spaces'->0->>'available')::boolean,true) IS NOT FALSE
     OR v_preview->'spaces'->0->>'reason'<>'space_conflict' THEN
    RAISE EXCEPTION 'preview did not report the occupied requested space as unavailable: %',v_preview;
  END IF;

  IF NOT EXISTS (
       SELECT 1
         FROM jsonb_array_elements(v_preview->'spaceAlternatives'->0->'alternatives') alternative
        WHERE alternative->>'venueSpaceId'=v_alternative_space_id::text
     )
     OR NOT EXISTS (
       SELECT 1
         FROM jsonb_array_elements(v_preview->'spaceAlternatives'->0->'alternatives') alternative
        WHERE alternative->>'venueSpaceId'=v_expired_alternative_space_id::text
     )
     OR EXISTS (
       SELECT 1
         FROM jsonb_array_elements(v_preview->'spaceAlternatives'->0->'alternatives') alternative
        WHERE alternative->>'venueSpaceId' IN (
          v_held_alternative_space_id::text,v_small_alternative_space_id::text,
          v_proposed_alternative_space_id::text
        )
     ) THEN
    RAISE EXCEPTION 'space alternatives did not respect live holds, expired holds and requested capacity: %',v_preview->'spaceAlternatives';
  END IF;

  IF coalesce((v_preview->'resources'->0->>'availableQuantity')::numeric,-1)<>6
     OR coalesce((v_preview->'resources'->0->>'available')::boolean,true) IS NOT FALSE THEN
    RAISE EXCEPTION 'resource capacity preview did not exclude expired holds or aggregate active pool usage: %',v_preview->'resources';
  END IF;

  IF coalesce((v_preview->'resourcePools'->0->'pools'->0->>'availableQuantity')::numeric,-1)<>6
     OR NOT EXISTS (
       SELECT 1
         FROM jsonb_array_elements(v_preview->'resourcePools'->0->'pools') pool
        WHERE pool->>'resourcePoolId'=v_second_resource_pool_id::text
          AND (pool->>'availableQuantity')::numeric=0
     ) THEN
    RAISE EXCEPTION 'per-pool breakdown did not report remaining capacity accurately: %',v_preview->'resourcePools';
  END IF;

  -- An invalid resource interval must be reported as unchecked, not as
  -- available. Space alternatives remain advisory and independently useful.
  v_preview:=eogp.preview_booking_draft_allocation_availability(
    v_org,v_draft_id,v_creator,
    jsonb_build_array(jsonb_build_object(
      'venueSpaceId',v_space_id,
      'startsAt',v_space_starts_at,
      'endsAt',v_space_ends_at,
      'requestedCapacity',20
    )),
    jsonb_build_array(jsonb_build_object(
      'resourceTypeId',v_resource_type_id,
      'requestedQuantity',1
    )),
    NULL,NULL
  );
  IF coalesce((v_preview->>'resourceIntervalChecked')::boolean,true) IS NOT FALSE
     OR coalesce((v_preview->'resources'->0->>'checked')::boolean,true) IS NOT FALSE
     OR v_preview->'resourcePools'<>'[]'::jsonb THEN
    RAISE EXCEPTION 'invalid resource interval was not reported as unchecked: %',v_preview;
  END IF;

  SELECT count(*) INTO v_after_reservation_count
    FROM eogp.resource_reservations
   WHERE organization_id=v_org;
  IF v_after_reservation_count<>v_before_reservation_count THEN
    RAISE EXCEPTION 'read-only allocation preview mutated resource reservations';
  END IF;

  -- A caller cannot use a valid membership from this tenant while naming a
  -- different organization, even when the draft and actor IDs are known.
  BEGIN
    PERFORM eogp.preview_booking_draft_allocation_availability(
      '22222222-2222-4222-8222-222222222222',v_draft_id,v_creator,
      '[]'::jsonb,'[]'::jsonb,v_space_starts_at,v_space_ends_at
    );
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_tenant_denied:=true;
  END;
  IF NOT v_tenant_denied THEN
    RAISE EXCEPTION 'allocation preview unexpectedly accepted a cross-tenant organization context';
  END IF;

  -- Exercise the public cancellation capability lifecycle against this real
  -- confirmed booking and its immutable cancellation-policy snapshot.
  INSERT INTO eogp.booking_party_contacts(
    id,organization_id,booking_id,party_role,display_name_ciphertext,
    email_hash,email_ciphertext,authorized_actions,is_primary
  ) VALUES(
    v_booking_contact_id,v_org,v_booking_id,'authorized_booking_contact',
    convert_to('EV1synthetic-contact-name','UTF8'),
    encode(eogp.digest(convert_to('customer@example.invalid','UTF8'),'sha256'),'hex'),
    convert_to('EV1synthetic-contact-email','UTF8'),
    ARRAY['booking_cancellation_request','booking_cancellation_status']::text[],
    true
  );

  v_request_capability:=eogp.issue_external_booking_action_capability(
    v_org,v_booking_id,v_booking_contact_id,v_creator,
    'booking_cancellation_request',v_request_capability_hash,
    clock_timestamp()+interval '7 days',1
  );
  IF v_request_capability->>'action'<>'booking_cancellation_request'
     OR v_request_capability->>'state'<>'active'
     OR (SELECT count(*) FROM eogp.external_booking_action_capability_lookup
          WHERE token_sha256=v_request_capability_hash)<>1 THEN
    RAISE EXCEPTION 'external cancellation request capability was not issued and indexed';
  END IF;

  v_external_context:=eogp.resolve_external_booking_action_capability(
    v_request_capability_hash,'booking_cancellation_request'
  );
  IF v_external_context->>'bookingCode' IS NULL
     OR v_external_context->>'cancellationTerms'<>'Cancellation terms version 1'
     OR v_external_context->'latestCancellationRequest'<>'null'::jsonb THEN
    RAISE EXCEPTION 'external cancellation capability did not return the limited, pinned public booking context: %',v_external_context;
  END IF;

  v_external_request:=eogp.submit_external_booking_cancellation_request(
    v_request_capability_hash,v_external_idempotency_hash,v_external_request_hash,
    'schedule_change',convert_to('EV1synthetic-encrypted-explanation','UTF8'),v_status_capability_hash
  );
  v_external_request_id:=(v_external_request->>'requestId')::uuid;
  IF v_external_request->>'status'<>'submitted'
     OR coalesce((v_external_request->>'replayed')::boolean,true) IS NOT FALSE
     OR v_external_request_id IS NULL THEN
    RAISE EXCEPTION 'external cancellation request was not submitted: %',v_external_request;
  END IF;

  v_external_replay:=eogp.submit_external_booking_cancellation_request(
    v_request_capability_hash,v_external_idempotency_hash,v_external_request_hash,
    'schedule_change',convert_to('EV1synthetic-encrypted-explanation','UTF8'),v_status_capability_hash
  );
  IF (v_external_replay->>'requestId')::uuid<>v_external_request_id
     OR (v_external_replay->>'statusCapabilityId')::uuid<>(v_external_request->>'statusCapabilityId')::uuid
     OR coalesce((v_external_replay->>'replayed')::boolean,false) IS NOT TRUE
     OR (SELECT count(*) FROM eogp.external_action_capabilities
          WHERE organization_id=v_org AND token_sha256=v_status_capability_hash)<>1
     OR (SELECT count(*) FROM eogp.booking_cancellation_requests
          WHERE organization_id=v_org AND booking_id=v_booking_id)<>1
     OR NOT EXISTS (
       SELECT 1 FROM eogp.external_action_capabilities
        WHERE organization_id=v_org
          AND token_sha256=v_request_capability_hash
          AND use_count=1 AND revoked_at IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'external cancellation idempotency replay duplicated the request or failed to consume the single-use capability';
  END IF;

  BEGIN
    PERFORM eogp.submit_external_booking_cancellation_request(
      v_request_capability_hash,v_external_idempotency_hash,
      encode(eogp.digest(convert_to('different payload','UTF8'),'sha256'),'hex'),
      'schedule_change',convert_to('EV1different-explanation','UTF8'),v_status_capability_hash
    );
    RAISE EXCEPTION 'external cancellation idempotency key accepted a different request payload';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;

  v_status_capability:=jsonb_build_object(
    'capabilityId',v_external_request->>'statusCapabilityId',
    'action','booking_cancellation_status','state','active'
  );
  IF v_status_capability->>'capabilityId' IS NULL
     OR (SELECT count(*) FROM eogp.external_action_capabilities
          WHERE organization_id=v_org
            AND id=(v_status_capability->>'capabilityId')::uuid
            AND token_sha256=v_status_capability_hash
            AND action_code='booking_cancellation_status')<>1 THEN
    RAISE EXCEPTION 'external cancellation submission did not issue exactly one status capability';
  END IF;
  v_external_context:=eogp.resolve_external_booking_action_capability(
    v_status_capability_hash,'booking_cancellation_status'
  );
  IF v_external_context->'latestCancellationRequest'->>'requestId'<>v_external_request_id::text THEN
    RAISE EXCEPTION 'status capability did not return the contact-scoped cancellation request';
  END IF;

  v_external_status:=eogp.get_external_booking_cancellation_request_status(
    v_status_capability_hash,v_external_request_id
  );
  IF v_external_status->>'status'<>'submitted'
     OR v_external_status->>'bookingCode' IS NULL THEN
    RAISE EXCEPTION 'external status capability did not return the cancellation request projection: %',v_external_status;
  END IF;

  BEGIN
    PERFORM eogp.get_external_booking_cancellation_request_status(
      v_status_capability_hash,gen_random_uuid()
    );
    RAISE EXCEPTION 'external status capability exposed a request outside its contact scope';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;
  END;

  -- The approved staff workflow previews the exact pinned policy and
  -- reservation set, then commits status, release, effect and follow-up in
  -- one transaction. No refund or payment action is performed.
  PERFORM set_config('app.actor_membership_id',v_approver::text,true);
  v_cancellation_preview:=eogp.preview_booking_cancellation(
    v_org,v_booking_id,v_approver,1,v_external_request_id
  );
  IF v_cancellation_preview->>'customerMode'<>'request_only'
     OR v_cancellation_preview->>'policyRevisionId'<>v_cancellation_revision_1::text
     OR coalesce((v_cancellation_preview->'reservationRelease'->>'totalReservationCount')::integer,0)<1
     OR v_cancellation_preview->'commercialEvaluation'->>'state'<>'manual_review_required'
     OR coalesce((v_cancellation_preview->'commercialEvaluation'->>'moneyMovementExecuted')::boolean,true) IS NOT FALSE THEN
    RAISE EXCEPTION 'cancellation preview did not preserve pinned policy and reservation consequences: %',v_cancellation_preview;
  END IF;

  v_cancellation_decision:=eogp.decide_booking_cancellation_request(
    v_org,v_booking_id,v_external_request_id,v_approver,
    'approved','The authorized venue approver approved the cancellation request.'
  );
  IF v_cancellation_decision->>'status'<>'approved' THEN
    RAISE EXCEPTION 'cancellation approval decision was not recorded: %',v_cancellation_decision;
  END IF;

  v_cancellation_execution:=eogp.execute_booking_cancellation(
    v_org,v_booking_id,v_external_request_id,v_approver,1,
    'booking_cancellation_effective'
  );
  IF v_cancellation_execution->>'status'<>'cancelled'
     OR coalesce((v_cancellation_execution->>'reservationsReleased')::bigint,0)<1
     OR coalesce((v_cancellation_execution->>'moneyMovementExecuted')::boolean,true) IS NOT FALSE
     OR (SELECT status FROM eogp.booking_records
          WHERE organization_id=v_org AND id=v_booking_id)<>'cancelled'
     OR (SELECT status FROM eogp.booking_cancellation_requests
          WHERE organization_id=v_org AND id=v_external_request_id)<>'effective'
     OR (SELECT count(*) FROM eogp.booking_cancellation_effects
          WHERE organization_id=v_org AND booking_id=v_booking_id)<>1
     OR (SELECT count(*) FROM eogp.booking_cancellation_followups followup
          JOIN eogp.booking_cancellation_effects effect
            ON effect.organization_id=followup.organization_id
           AND effect.id=followup.cancellation_effect_id
          WHERE effect.organization_id=v_org AND effect.booking_id=v_booking_id)<>1
     OR (SELECT count(*) FROM eogp.resource_reservations
          WHERE organization_id=v_org AND booking_id=v_booking_id
            AND status='confirmed' AND ends_at>clock_timestamp())<>0
     OR (SELECT count(*) FROM eogp.venue_space_time_blocks
          WHERE organization_id=v_org AND booking_id=v_booking_id
            AND status='confirmed' AND ends_at>clock_timestamp())<>0 THEN
    RAISE EXCEPTION 'effective cancellation did not atomically release reservations and create one effect/follow-up: %',v_cancellation_execution;
  END IF;

  v_external_status:=eogp.get_external_booking_cancellation_request_status(
    v_status_capability_hash,v_external_request_id
  );
  IF v_external_status->>'status'<>'effective' THEN
    RAISE EXCEPTION 'external customer status did not reflect the effective cancellation: %',v_external_status;
  END IF;

  PERFORM set_config('app.actor_membership_id',v_creator::text,true);
  PERFORM eogp.revoke_external_booking_action_capability(
    v_org,v_booking_id,(v_status_capability->>'capabilityId')::uuid,
    v_creator,'Customer status link was replaced.'
  );
  BEGIN
    PERFORM eogp.get_external_booking_cancellation_request_status(
      v_status_capability_hash,v_external_request_id
    );
    RAISE EXCEPTION 'revoked external status capability remained usable';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;


  IF v_initial_source IS NOT NULL THEN
    v_recheck_source:=eogp.read_booking_commercial_source(v_org,v_booking_id,v_creator);
    IF v_recheck_source->>'bookingStatus'<>'cancelled' OR v_recheck_source->'currentSource' IS DISTINCT FROM v_initial_source->'currentSource' THEN
      RAISE EXCEPTION 'cancellation rewrote the original commercial source evidence';
    END IF;
  END IF;

END;
$test$;

ROLLBACK;
