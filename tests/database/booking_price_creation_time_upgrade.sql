\set ON_ERROR_STOP on
SET ROLE eventor_owner;
SET app.organization_id='11111111-1111-4111-8111-111111111111';
INSERT INTO eogp.booking_price_lists(id,organization_id,code,name,scope_kind,status)
VALUES('22700000-0000-4000-8000-000000000001',eogp.current_organization_id(),'CI-UPGRADE-TIME-227-OLD','Synthetic historical catalogue','organization','active');
SELECT md5(to_jsonb(p)::text) AS before_digest FROM eogp.booking_price_lists p
 WHERE organization_id=eogp.current_organization_id() AND id='22700000-0000-4000-8000-000000000001' \gset
\! bash scripts/db/migrate.sh
\if :SHELL_ERROR
 \quit 1
\endif
SELECT md5((to_jsonb(p)-'created_at')::text)=:'before_digest' AS unchanged,
 created_at IS NULL AS historical_unknown FROM eogp.booking_price_lists p
 WHERE organization_id=eogp.current_organization_id() AND id='22700000-0000-4000-8000-000000000001' \gset
\if :unchanged
\else
 \echo 'Catalogue upgrade changed existing recorded fields'
 \quit 1
\endif
\if :historical_unknown
\else
 \echo 'Catalogue upgrade invented historical creation time'
 \quit 1
\endif
SELECT clock_timestamp()::text AS creation_before \gset
INSERT INTO eogp.booking_price_lists(id,organization_id,code,name,scope_kind,status)
VALUES('22700000-0000-4000-8000-000000000002',eogp.current_organization_id(),'CI-UPGRADE-TIME-227-NEW','Synthetic new catalogue','organization','active');
SELECT created_at IS NOT NULL AND created_at>=:'creation_before'::timestamptz AND created_at<=clock_timestamp() AS recorded_now
 FROM eogp.booking_price_lists WHERE organization_id=eogp.current_organization_id() AND id='22700000-0000-4000-8000-000000000002' \gset
\if :recorded_now
\else
 \echo 'New catalogue insertion did not record its actual creation time'
 \quit 1
\endif
