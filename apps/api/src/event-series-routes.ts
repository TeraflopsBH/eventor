import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import type { ApiDependencies } from './server.js';
import type { StaffPrincipal } from './session-auth.js';
import type { EventSeriesCommand } from '../../../packages/contracts/event-series.js';
import { eventSeriesCalendar, eventSeriesSelection } from './event-series-calendar.js';
import type { components } from './generated/openapi.js';
type Mutable<T> = T extends readonly (infer Item)[] ? Mutable<Item>[] : T extends object ? { -readonly [Key in keyof T]: Mutable<T[Key]> } : T;
type Assert<T extends true> = T;
type _CommandContract = Assert<Mutable<EventSeriesCommand> extends components['schemas']['EventSeriesCommand']
  ? components['schemas']['EventSeriesCommand'] extends Mutable<EventSeriesCommand> ? true : false : false>;

type Operation = (client: PoolClient) => Promise<Record<string, unknown>>;
type Runner = (request: FastifyRequest, reply: FastifyReply, operationId: string, body: unknown,
  operation: Operation, authorizeReplay: (client: PoolClient) => Promise<void>, status?: number,
  authorizeCommit?: (client: PoolClient) => Promise<void>) => Promise<unknown>;
type Fail = (status: number, code: string, title: string) => Error;
type Schema = Record<string, unknown>;
type Scope = { organizationId: string; seriesId: string };
const uuid = { type: 'string', pattern: '^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$' };
const object = (properties: Record<string, Schema>) => ({ type: 'object', required: Object.keys(properties), properties, additionalProperties: false });
const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum });
const text = (minLength: number, maxLength: number) => ({ type: 'string', minLength, maxLength, pattern: '^[^\\u0000-\\u001f\\u007f]*$' });
const local = { ...text(16, 16), pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' };
const instant = { ...text(20, 20), pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$' };
const array = (items: Schema) => ({ type: 'array', maxItems: 100, items });
const configuration = object({ title: text(2, 250), timezoneName: text(2, 80), startsAtLocal: local,
  frequency: { type: 'string', enum: ['daily', 'weekly'] }, interval: integer(1, 52), count: integer(1, 100),
  durationSeconds: integer(1, 604800), exclusions: array(integer(1, 100)),
  overrides: array(object({ ordinal: integer(1, 100), startsAtLocal: local, title: text(2, 250), durationSeconds: integer(1, 604800) })) });
const choices = array(object({ ordinal: integer(1, 100), startsAt: instant }));
const previewBody = object({ configuration, choices });
const fingerprint = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const commandBody = object({ commandId: uuid, input: object({ configuration, choices, expectedVersion: integer(0, 99),
  sourceFingerprint: fingerprint, reviewFingerprint: fingerprint, reviewed: { type: 'boolean', const: true },
  acknowledgedIndependentDrafts: { type: 'boolean', const: true }, reason: text(2, 2000) }) });
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

// Validate original JSON types before Fastify/AJV may coerce them.
function strict(value: unknown, schema: Schema): boolean {
  if (schema.type === 'object') {
    if (!isObject(value)) return false;
    const properties = schema.properties as Record<string, Schema>;
    return Object.keys(value).length === Object.keys(properties).length
      && Object.entries(properties).every(([key, child]) => Object.hasOwn(value, key) && strict(value[key], child));
  }
  if (schema.type === 'array') return Array.isArray(value) && value.length <= 100 && value.every(item => strict(item, schema.items as Schema));
  if (schema.type === 'integer') return typeof value === 'number' && Number.isSafeInteger(value);
  if (schema.type === 'boolean') return typeof value === 'boolean';
  return typeof value === 'string' && !/[\p{Cc}\p{Cs}]/u.test(value);
}

export function registerEventSeriesRoutes(server: FastifyInstance, deps: ApiDependencies, fail: Fail, command: Runner, translate: (error: unknown) => Error): void {
  const root = '/organizations/:organizationId/event-series';
  const scope = object({ organizationId: uuid, seriesId: uuid });
  const emptyQuery = { type: 'object', additionalProperties: false };
  const actor = (request: FastifyRequest, organizationId: string): StaffPrincipal => {
    const principal = request.staffPrincipal;
    if (!principal?.sessionId) throw fail(401, 'UNAUTHENTICATED', 'Sign in again.');
    if (principal.organizationId.toLowerCase() !== organizationId.toLowerCase()) throw fail(403, 'ORGANIZATION_SCOPE_MISMATCH', 'Event series are unavailable.');
    return principal;
  };
  const args = (principal: StaffPrincipal) => [principal.organizationId, principal.membershipId, principal.sessionId];
  const noStore = (reply: FastifyReply) => reply.header('Cache-Control', 'no-store, private');
  function boundary(body?: Schema, paged = false) {
    return async (request: FastifyRequest): Promise<void> => {
      if (!isObject(request.query) || Object.keys(request.query).some(key => !paged || key !== 'offset')
        || (request.query.offset !== undefined && (typeof request.query.offset !== 'string' || !/^(0|[1-9]\d{0,5})$/.test(request.query.offset)))) {
        throw fail(400, 'VALIDATION_FAILED', 'Use only the documented series query fields.');
      }
      if (body ? !strict(request.body, body) : request.body !== undefined || request.headers['transfer-encoding'] !== undefined
        || (request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0')) {
        throw fail(400, 'VALIDATION_FAILED', 'Use the exact documented series JSON fields and types.');
      }
      if (request.raw.rawHeaders.filter((value, index) => index % 2 === 0 && value.toLowerCase() === 'idempotency-key').length > 1) {
        throw fail(400, 'VALIDATION_FAILED', 'Use one idempotency key.');
      }
    };
  }
  async function sql(client: PoolClient, statement: string, values: unknown[]): Promise<Record<string, unknown>> {
    const result = (await client.query<{ result: Record<string, unknown> }>(statement, values)).rows[0]?.result;
    if (!isObject(result)) throw fail(500, 'EVENT_SERIES_FAILED', 'Retry the original submission.');
    return result;
  }
  async function read(principal: StaffPrincipal, operation: Operation): Promise<Record<string, unknown>> {
    const client = await deps.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)", [principal.organizationId, principal.membershipId]);
      await client.query("SET LOCAL statement_timeout='15s'");
      const result = await operation(client); await client.query('COMMIT'); return result;
    } catch (error) { await client.query('ROLLBACK'); throw translate(error); }
    finally { client.release(); }
  }
  server.get<{ Params: { organizationId: string }; Querystring: { offset?: number } }>(root, {
    preValidation: boundary(undefined, true), schema: { params: object({ organizationId: uuid }),
      querystring: { type: 'object', additionalProperties: false, properties: { offset: integer(0, 100000) } } },
  }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId);
    return { data: await read(principal, client => sql(client, 'SELECT eogp.list_event_series($1,$2,$3,$4) result', [...args(principal), request.query.offset ?? 0])) };
  });
  server.get<{ Params: Scope }>(root + '/:seriesId', { preValidation: boundary(), schema: { params: scope, querystring: emptyQuery } }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId);
    return { data: await read(principal, client => sql(client, 'SELECT eogp.read_event_series($1,$2,$3,$4) result', [...args(principal), request.params.seriesId.toLowerCase()])) };
  });
  server.post<{ Params: Scope; Body: { configuration: unknown; choices: unknown } }>(root + '/:seriesId/preview', {
    bodyLimit: 128 * 1024, preValidation: boundary(previewBody), schema: { params: scope, querystring: emptyQuery, body: previewBody },
  }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId);
    let calendar, selected;
    try { calendar = eventSeriesCalendar(request.body.configuration); selected = eventSeriesSelection(calendar, request.body.choices); }
    catch { throw fail(400, 'EVENT_SERIES_CALENDAR_INVALID', 'Review the finite recurrence, local calendar times and exact occurrence choices.'); }
    const prepared = await read(principal, client => sql(client, 'SELECT eogp.preview_event_series($1,$2,$3,$4,$5::jsonb,$6::jsonb) result',
      [...args(principal), request.params.seriesId.toLowerCase(), JSON.stringify(calendar.configuration), JSON.stringify(selected)]));
    return { data: { ...prepared, calendar: calendar.occurrences, choices: selected } };
  });
  server.post<{ Params: Scope; Body: EventSeriesCommand }>(root + '/:seriesId/commands', {
    bodyLimit: 128 * 1024, preValidation: boundary(commandBody), schema: { params: scope, querystring: emptyQuery, body: commandBody },
  }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId), seriesId = request.params.seriesId.toLowerCase();
    const body = { ...request.body, commandId: request.body.commandId.toLowerCase() };
    const values = [...args(principal), seriesId, body.commandId, JSON.stringify(body.input)];
    let fresh = false;
    const key = typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : '';
    const verify = async (client: PoolClient, current: boolean): Promise<void> => {
      await client.query('SET CONSTRAINTS ALL IMMEDIATE'); await client.query("SET LOCAL statement_timeout='15s'");
      const receipt = await sql(client, 'SELECT eogp.recover_event_series($1,$2,$3,$4,$5,$6::jsonb,$7) result', [...values, current]);
      const matches = (await client.query<{ matches: boolean }>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4",
        [principal.organizationId, principal.membershipId, 'event.series.apply', key, JSON.stringify(receipt)])).rows[0]?.matches;
      if (matches !== true) throw fail(409, 'EVENT_SERIES_RECOVERY_CONFLICT', 'The cached response differs from the original series creation.');
    };
    return command(request, reply, 'event.series.apply', { seriesId, ...body }, async client => {
      await client.query("SET LOCAL statement_timeout='15s'");
      const result = await sql(client, 'SELECT eogp.execute_event_series($1,$2,$3,$4,$5,$6::jsonb) result', values);
      if (typeof result.createdNow !== 'boolean' || !isObject(result.receipt)) throw fail(500, 'EVENT_SERIES_FAILED', 'Retry the original submission.');
      fresh = result.createdNow; return result.receipt;
    }, client => verify(client, false), 200, client => verify(client, fresh));
  });
}
