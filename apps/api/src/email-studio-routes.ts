import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import type { ApiDependencies } from './server.js';
import type { StaffPrincipal } from './session-auth.js';
import type { EmailStudioCommand, EmailStudioPolicyCommand, EmailStudioSelfTestCommand } from '../../../packages/contracts/email-studio.js';
import { bookingEmailCatalogue, EmailDocumentError, generateEmailPlainTextAlternative, renderSyntheticEmailDocument, validateEmailDocument } from './email-document.js';
import { EmailStudioDeliveryError, studioSelfAddress } from './email-studio-delivery.js';
import { encryptContactValue } from './contact-crypto.js';

type Operation = (client: PoolClient) => Promise<Record<string, unknown>>;
type Runner = (request: FastifyRequest, reply: FastifyReply, operationId: string, body: unknown, operation: Operation,
  authorizeReplay: (client: PoolClient) => Promise<void>, status?: number, authorizeCommit?: (client: PoolClient) => Promise<void>) => Promise<unknown>;
type Fail = (status: number, code: string, title: string) => Error;
type Schema = Record<string, unknown>;
type Scope = { organizationId: string; templateId: string; testId: string };
const uuid = { type: 'string', pattern: '^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$' };
const object = (properties: Record<string, Schema>) => ({ type: 'object', required: Object.keys(properties), properties, additionalProperties: false });
const integer = (minimum = 0) => ({ type: 'integer', minimum, maximum: 999999999 });
const text = (minimum: number, maximum: number) => ({ type: 'string', minLength: minimum, maxLength: maximum, pattern: '^[^\\u0000-\\u001f\\u007f]*$' });
const fingerprint = { type: 'string', pattern: '^[a-f0-9]{64}$' }, yes = { type: 'boolean', const: true }, reason = text(2, 2000);
const sourceSchema = { type: 'object', additionalProperties: true };
const reviewedInput = object({ expectedVersion: integer(), reviewFingerprint: fingerprint, reviewed: yes, reason });
const saveInput = object({ expectedVersion: integer(), title: text(2, 250), source: sourceSchema, reason });
const commandSchemas = Object.fromEntries(['save','submit','approve','return','publish','retire'].map(action => [action,
  object({ commandId: uuid, action: { type: 'string', const: action }, input: action === 'save' ? saveInput : reviewedInput })]));
const policyCommand = object({ commandId: uuid, input: object({ expectedVersion: integer(), mode: { type: 'string', enum: ['single_operator','independent_review'] },
  reviewFingerprint: fingerprint, reviewed: yes, acknowledgedPolicy: yes, reason }) });
const testCommand = object({ commandId: uuid, input: object({ publicationVersion: integer(1),
  reviewExpiresAt: { type: 'string', minLength: 20, maxLength: 40, pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,6})?(?:Z|[+-]\\d{2}:\\d{2})$' },
  reviewFingerprint: fingerprint, reviewed: yes, acknowledgedSyntheticSelfOnly: yes,
  acknowledgedUncertainTestIds: { type: 'array', maxItems: 50, uniqueItems: true, items: uuid }, reason }) });
const cancelCommand = object({ commandId: uuid, input: object({ reviewed: yes, reason }) });
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
function strict(value: unknown, schema: Schema): boolean {
  if (schema.type === 'object') {
    if (!isObject(value)) return false;
    const properties = schema.properties as Record<string, Schema> | undefined;
    return !properties || Object.keys(value).length === Object.keys(properties).length && Object.entries(properties).every(([key, child]) => Object.hasOwn(value, key) && strict(value[key], child));
  }
  if (schema.type === 'array') return Array.isArray(value) && value.length <= Number(schema.maxItems) && value.every(item => strict(item, schema.items as Schema));
  if (schema.type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  return typeof value === schema.type && (!Object.hasOwn(schema, 'const') || value === schema.const);
}

export function registerEmailStudioRoutes(server: FastifyInstance, deps: ApiDependencies, fail: Fail, command: Runner, translate: (error: unknown) => Error): void {
  const root = '/organizations/:organizationId/email-studio', templates = root + '/templates/:templateId';
  const organizationScope = object({ organizationId: uuid }), templateScope = object({ organizationId: uuid, templateId: uuid });
  const testScope = object({ organizationId: uuid, templateId: uuid, testId: uuid });
  const emptyQuery = { type: 'object', additionalProperties: false };
  const noStore = (reply: FastifyReply) => reply.header('Cache-Control', 'no-store, private');
  const privateResponse = { onSend: async (_request: FastifyRequest, reply: FastifyReply, payload: unknown) => { noStore(reply); return payload; } };
  function mapped(error: unknown): Error {
    if (error instanceof EmailDocumentError) return fail(400, 'EMAIL_'+error.code, error.message);
    if (error instanceof EmailStudioDeliveryError) return fail(400, 'EMAIL_'+error.code, 'Use the verified email of the signed-in account.');
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
    if (code === 'P2871') return fail(409, 'EMAIL_STUDIO_CHANGED', 'The source, review, authority window or delivery state changed. Reload and review again.');
    if (code === '22023' || code === '22007' || code === '22008') return fail(400, 'VALIDATION_FAILED', 'Use the documented email fields and current review.');
    return translate(error);
  }
  const actor = (request: FastifyRequest, organizationId: string): StaffPrincipal => {
    const principal = request.staffPrincipal;
    if (!principal?.sessionId) throw fail(401, 'UNAUTHENTICATED', 'Sign in again.');
    if (principal.organizationId.toLowerCase() !== organizationId.toLowerCase()) throw fail(403, 'ORGANIZATION_SCOPE_MISMATCH', 'Email authoring is unavailable.');
    return principal;
  };
  const args = (principal: StaffPrincipal) => [principal.organizationId, principal.membershipId, principal.sessionId];
  function boundary(body?: Schema | 'command', queries: readonly string[] = []) {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      noStore(reply);
      if (!isObject(request.query) || Object.entries(request.query).some(([key, value]) => !queries.includes(key) || typeof value !== 'string' || !/^(0|[1-9]\d{0,8})$/.test(value))) {
        throw fail(400, 'VALIDATION_FAILED', 'Use only documented email query fields.');
      }
      const selected = body === 'command' ? isObject(request.body) && typeof request.body.action === 'string' ? commandSchemas[request.body.action] : undefined : body;
      if (body ? !selected || !strict(request.body, selected) : request.body !== undefined || request.headers['transfer-encoding'] !== undefined || request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0') {
        throw fail(400, 'VALIDATION_FAILED', 'Use the exact documented email JSON fields and types.');
      }
      if (request.raw.rawHeaders.filter((value, index) => index % 2 === 0 && value.toLowerCase() === 'idempotency-key').length > 1) throw fail(400, 'VALIDATION_FAILED', 'Use one idempotency key.');
      try {
        const candidate = isObject(request.body) ? request.body : null;
        if (candidate && Object.hasOwn(candidate, 'source')) validateEmailDocument(candidate.source);
        if (candidate?.action === 'save' && isObject(candidate.input)) validateEmailDocument(candidate.input.source);
      } catch (error) { throw mapped(error); }
    };
  }
  async function sql(client: PoolClient, statement: string, values: unknown[]): Promise<Record<string, unknown>> {
    const result = (await client.query<{ result: unknown }>(statement, values)).rows[0]?.result;
    if (!isObject(result)) throw fail(500, 'EMAIL_STUDIO_FAILED', 'Retry the original submission.');
    return result;
  }
  async function read(principal: StaffPrincipal, operation: Operation): Promise<Record<string, unknown>> {
    const client = await deps.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)", [principal.organizationId, principal.membershipId]);
      await client.query("SET LOCAL statement_timeout='15s'");
      const result = await operation(client); await client.query('COMMIT'); return result;
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw mapped(error); }
    finally { client.release(); }
  }
  async function mutate(request: FastifyRequest, reply: FastifyReply, principal: StaffPrincipal, operationId: string, target: string,
    commandId: string, action: string, input: unknown, body: unknown, operation: Operation): Promise<unknown> {
    let fresh = false;
    const values = [...args(principal), target, commandId.toLowerCase(), action, JSON.stringify(input)];
    const recover = async (client: PoolClient, current: boolean) => (await client.query<{ result: unknown }>(
      'SELECT eogp.recover_email_studio_command($1,$2,$3,$4,$5,$6,$7::jsonb,$8) result', [...values, current],
    )).rows[0]?.result;
    const verify = async (client: PoolClient, current: boolean): Promise<void> => {
      try {
        // Preserve the original deferred completion event for actual COMMIT.
        // Flushing every constraint here would consume its final authority check.
        const receipt = await recover(client, current);
        if (!isObject(receipt)) throw fail(409, 'EMAIL_STUDIO_RECOVERY_CONFLICT', 'Original email command evidence is unavailable.');
        const key = typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : '';
        const matches = (await client.query<{ matches: boolean }>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4",
          [principal.organizationId, principal.membershipId, operationId, key, JSON.stringify(receipt)])).rows[0]?.matches;
        if (matches !== true) throw fail(409, 'EMAIL_STUDIO_RECOVERY_CONFLICT', 'The cached response differs from the original email command.');
        await recover(client, current);
      } catch (error) { throw mapped(error); }
    };
    return command(request, reply, operationId, body, async client => {
      try {
        await client.query("SET LOCAL statement_timeout='15s'");
        const original = await recover(client, false);
        if (isObject(original)) return original;
        const result = await operation(client);
        if (typeof result.createdNow !== 'boolean' || !isObject(result.receipt)) throw fail(500, 'EMAIL_STUDIO_FAILED', 'Retry the original submission.');
        fresh = result.createdNow; return result.receipt;
      } catch (error) { throw mapped(error); }
    }, client => verify(client, false), 200, client => verify(client, fresh));
  }
  const paging = { type: 'object', additionalProperties: false, properties: { offset: { ...integer(), maximum: 100000 } } };
  server.get<{ Params: { organizationId: string } }>(root+'/context', { ...privateResponse, preValidation: boundary(), schema: { params: organizationScope, querystring: emptyQuery } }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId);
    const context = await read(principal, client => sql(client, 'SELECT eogp.read_email_studio_context($1,$2,$3) result', args(principal)));
    return { data: { ...context, canTestSend: context.canTestSend === true && Buffer.isBuffer(deps.contactEncryptionKey) && deps.contactEncryptionKey.length === 32,
      catalogue: bookingEmailCatalogue } };
  });
  server.get<{ Params: { organizationId: string }; Querystring: { offset?: number } }>(root+'/templates', {
    ...privateResponse, preValidation: boundary(undefined, ['offset']), schema: { params: organizationScope, querystring: paging },
  }, async (request, reply) => { noStore(reply); const principal = actor(request, request.params.organizationId); return { data: await read(principal, client => sql(client, 'SELECT eogp.list_email_studio_templates($1,$2,$3,$4) result', [...args(principal), request.query.offset ?? 0])) }; });
  server.get<{ Params: Scope; Querystring: { offset?: number; version?: number } }>(templates, {
    ...privateResponse, preValidation: boundary(undefined, ['offset','version']), schema: { params: templateScope, querystring: { ...paging, properties: { ...paging.properties, version: integer(1) } } },
  }, async (request, reply) => { noStore(reply); const principal = actor(request, request.params.organizationId); return { data: await read(principal, client => sql(client, 'SELECT eogp.read_email_studio_template($1,$2,$3,$4,$5,$6) result', [...args(principal), request.params.templateId.toLowerCase(), request.query.offset ?? 0, request.query.version ?? null])) }; });
  server.post<{ Params: Scope; Body: { source: unknown; profile: 'normal' | 'long' | 'missing' } }>(root+'/preview', {
    bodyLimit: 300 * 1024, ...privateResponse, preValidation: boundary(object({ source: sourceSchema, profile: { type: 'string', enum: ['normal','long','missing'] } })),
    schema: { params: organizationScope, querystring: emptyQuery, body: object({ source: sourceSchema, profile: { type: 'string', enum: ['normal','long','missing'] } }) },
  }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId);
    return { data: await read(principal, async client => { await sql(client, 'SELECT eogp.read_email_studio_context($1,$2,$3) result', args(principal)); return { render: renderSyntheticEmailDocument(request.body.source, request.body.profile) }; }) };
  });
  server.post<{ Params: Scope; Body: { expectedVersion: number; kind: 'content' | 'retirement' } }>(templates+'/review', {
    ...privateResponse, preValidation: boundary(object({ expectedVersion: integer(1), kind: { type: 'string', enum: ['content','retirement'] } })),
    schema: { params: templateScope, querystring: emptyQuery, body: object({ expectedVersion: integer(1), kind: { type: 'string', enum: ['content','retirement'] } }) },
  }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId);
    return { data: await read(principal, async client => {
      const detail = await sql(client, 'SELECT eogp.read_email_studio_template($1,$2,$3,$4) result', [...args(principal), request.params.templateId.toLowerCase()]);
      const render = request.body.kind === 'retirement' ? null : renderSyntheticEmailDocument(detail.source);
      const review = await sql(client, 'SELECT eogp.prepare_email_studio_review($1,$2,$3,$4,$5,$6::jsonb) result', [...args(principal), request.params.templateId.toLowerCase(), request.body.expectedVersion, render && JSON.stringify(render)]);
      return { ...review, render };
    }) };
  });
  server.post<{ Params: Scope; Body: { source: unknown } }>(root+'/plain-text', {
    bodyLimit: 300 * 1024, ...privateResponse, preValidation: boundary(object({ source: sourceSchema })), schema: { params: organizationScope, querystring: emptyQuery, body: object({ source: sourceSchema }) },
  }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId);
    return { data: await read(principal, async client => { await sql(client, 'SELECT eogp.read_email_studio_context($1,$2,$3) result', args(principal)); return { content: generateEmailPlainTextAlternative(request.body.source) }; }) };
  });
  server.post<{ Params: Scope; Body: EmailStudioPolicyCommand }>(root+'/policy/commands', { ...privateResponse, preValidation: boundary(policyCommand), schema: { params: organizationScope, querystring: emptyQuery, body: policyCommand } }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId), body = request.body;
    return mutate(request, reply, principal, 'email.studio.policy', principal.organizationId, body.commandId, 'policy', body.input, body,
      client => sql(client, 'SELECT eogp.configure_email_studio_policy($1,$2,$3,$4,$5::jsonb) result', [...args(principal), body.commandId.toLowerCase(), JSON.stringify(body.input)]));
  });
  server.post<{ Params: Scope; Body: EmailStudioCommand }>(templates+'/commands', { bodyLimit: 300 * 1024, ...privateResponse, preValidation: boundary('command'), schema: { params: templateScope, querystring: emptyQuery, body: { oneOf: Object.values(commandSchemas) } } }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId), body = request.body, templateId = request.params.templateId.toLowerCase();
    return mutate(request, reply, principal, 'email.studio.revision', templateId, body.commandId, body.action, body.input, { templateId, ...body }, async client => {
      let manifest = null;
      if (body.action !== 'save' && body.action !== 'retire') {
        const detail = await sql(client, 'SELECT eogp.read_email_studio_template($1,$2,$3,$4) result', [...args(principal), templateId]);
        manifest = renderSyntheticEmailDocument(detail.source);
      }
      return sql(client, 'SELECT eogp.execute_email_studio_revision($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) result', [...args(principal), templateId, body.commandId.toLowerCase(), body.action, JSON.stringify(body.input), manifest && JSON.stringify(manifest)]);
    });
  });
  server.post<{ Params: Scope; Body: { publicationVersion: number } }>(templates+'/self-test-review', { ...privateResponse, preValidation: boundary(object({ publicationVersion: integer(1) })), schema: { params: templateScope, querystring: emptyQuery, body: object({ publicationVersion: integer(1) }) } }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId), templateId = request.params.templateId.toLowerCase();
    return { data: await read(principal, async client => {
      const prepared = await sql(client, 'SELECT eogp.prepare_email_studio_self_test($1,$2,$3,$4,$5) result', [...args(principal), templateId, request.body.publicationVersion]);
      if (!Buffer.isBuffer(deps.contactEncryptionKey) || deps.contactEncryptionKey.length !== 32) throw fail(503, 'CONTACT_ENCRYPTION_UNAVAILABLE', 'Content-test delivery is not configured.');
      const detail = await sql(client, 'SELECT eogp.read_email_studio_template($1,$2,$3,$4,0,$5) result', [...args(principal), templateId, request.body.publicationVersion]);
      const render = renderSyntheticEmailDocument(detail.source);
      if (render.outputDigest !== prepared.outputDigest) throw fail(409, 'EMAIL_STUDIO_RENDERER_CHANGED', 'The published renderer manifest cannot be reproduced.');
      return { ...prepared, render };
    }) };
  });
  server.post<{ Params: Scope; Body: EmailStudioSelfTestCommand }>(templates+'/self-tests/:testId/commands', { ...privateResponse, preValidation: boundary(testCommand), schema: { params: testScope, querystring: emptyQuery, body: testCommand } }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId), body = request.body, templateId = request.params.templateId.toLowerCase(), testId = request.params.testId.toLowerCase();
    return mutate(request, reply, principal, 'email.studio.test.queue', testId, body.commandId, 'test.queue', { ...body.input, templateId }, { templateId, testId, ...body }, async client => {
      const key = deps.contactEncryptionKey;
      if (!Buffer.isBuffer(key) || key.length !== 32) throw fail(503, 'CONTACT_ENCRYPTION_UNAVAILABLE', 'Content-test delivery is not configured.');
      const context = await sql(client, 'SELECT eogp.read_email_studio_context($1,$2,$3) result', args(principal));
      const destination = studioSelfAddress(context.verifiedSelfEmail);
      const detail = await sql(client, 'SELECT eogp.read_email_studio_template($1,$2,$3,$4,0,$5) result', [...args(principal), templateId, body.input.publicationVersion]);
      const manifest = renderSyntheticEmailDocument(detail.source), ciphertext = encryptContactValue(destination, key, { organizationId: principal.organizationId, contactKind: 'email' });
      return sql(client, 'SELECT eogp.queue_email_studio_self_test($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb) result', [...args(principal), templateId, testId, body.commandId.toLowerCase(), JSON.stringify(body.input), ciphertext, createHash('sha256').update(destination).digest('hex'), JSON.stringify(manifest)]);
    });
  });
  server.get<{ Params: Scope; Querystring: { offset?: number } }>(root+'/self-tests', { ...privateResponse, preValidation: boundary(undefined, ['offset']), schema: { params: organizationScope, querystring: paging } }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId);
    return { data: await read(principal, client => sql(client, 'SELECT eogp.read_email_studio_self_tests($1,$2,$3,$4) result', [...args(principal), request.query.offset ?? 0])) };
  });
  server.post<{ Params: Scope; Body: { commandId: string; input: { reviewed: true; reason: string } } }>(root+'/self-tests/:testId/cancel', { ...privateResponse, preValidation: boundary(cancelCommand), schema: { params: object({ organizationId: uuid, testId: uuid }), querystring: emptyQuery, body: cancelCommand } }, async (request, reply) => {
    noStore(reply); const principal = actor(request, request.params.organizationId), body = request.body, testId = request.params.testId.toLowerCase();
    return mutate(request, reply, principal, 'email.studio.test.cancel', testId, body.commandId, 'test.cancel', body.input, { testId, ...body },
      client => sql(client, 'SELECT eogp.cancel_email_studio_self_test($1,$2,$3,$4,$5,$6::jsonb) result', [...args(principal), testId, body.commandId.toLowerCase(), JSON.stringify(body.input)]));
  });
}
