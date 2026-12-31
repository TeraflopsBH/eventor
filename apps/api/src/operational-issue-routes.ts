import type {FastifyInstance, FastifyReply, FastifyRequest} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {OperationalIssueAction, OperationalIssueCommand, OperationalIssueSeverityCommand} from '../../../packages/contracts/operational-issues.js';

type Operation = (client: PoolClient) => Promise<Record<string, unknown>>;
type Runner = (request: FastifyRequest, reply: FastifyReply, operationId: string, body: unknown, operation: Operation,
  authorizeReplay: (client: PoolClient) => Promise<void>, status?: number, authorizeCommit?: (client: PoolClient) => Promise<void>) => Promise<unknown>;
type Fail = (status: number, code: string, title: string) => Error;
type PrivateText = {configured: () => boolean; encrypt: (value: string) => Buffer; decrypt: (value: Buffer) => string; fingerprint: (value: unknown) => string};
type Scope = {organizationId: string; eventId: string; issueId: string};
const uuid = {type: 'string', pattern: '^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const version = {type: 'integer', minimum: 0, maximum: 999999998};
const offset = {type: 'integer', minimum: 0, maximum: 100000};
const fingerprint = {type: 'string', pattern: '^[a-f0-9]{64}$'};
const text = (minLength: number, maxLength: number, multiline = true) => ({type: 'string', minLength, maxLength, pattern: multiline ? '^[^\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f]*$' : '^[^\\u0000-\\u001f\\u007f-\\u009f]*$'});
const reason = text(2, 2000);
const object = (properties: Record<string, unknown>) => ({type: 'object', required: Object.keys(properties), properties, additionalProperties: false});
const query = (properties: Record<string, unknown>) => ({type: 'object', properties, additionalProperties: false});
const nullable = (value: Record<string, unknown>) => ({anyOf: [value, {type: 'null'}]});
const reviewed = {expectedVersion: version, reviewed: {type: 'boolean', const: true}, reason};
const fields: Record<OperationalIssueAction, Record<string, unknown>> = {
  report: {...reviewed, expectedVersion: {type: 'integer', const: 0}, title: text(2, 160, false), summary: reason, taskId: nullable(uuid), sourceFingerprint: fingerprint, privateContext: nullable(reason)},
  edit: {...reviewed, title: text(2, 160, false), summary: reason},
  triage: {...reviewed, severityOptionId: nullable(uuid), expectedSeverityVersion: nullable({type: 'integer', minimum: 1, maximum: 999999999}), acknowledgedUnclassified: {type: 'boolean'}},
  assign: {...reviewed, ownerMembershipId: uuid, sourceFingerprint: fingerprint},
  propose: {...reviewed, sourceFingerprint: fingerprint, summary: reason},
  review: {...reviewed, sourceFingerprint: fingerprint, decision: {type: 'string', enum: ['approve', 'return']}},
  resolve: {...reviewed, sourceFingerprint: fingerprint, summary: reason},
  close: reviewed, reopen: reviewed, refresh_source: {...reviewed, sourceFingerprint: fingerprint},
};
const commandSchema = {...object({commandId: uuid, action: {type: 'string', enum: Object.keys(fields)}, input: {type: 'object'}}),
  allOf: Object.entries(fields).map(([action, properties]) => ({if: {properties: {action: {const: action}}}, then: {properties: {input: object(properties)}}}))};
const idempotencyHeaders = {type: 'object', required: ['idempotency-key'], properties: {'idempotency-key': {type: 'string', minLength: 8, maxLength: 128}}};

export function registerOperationalIssueRoutes(server: FastifyInstance, deps: ApiDependencies, fail: Fail, command: Runner,
  translate: (error: unknown) => Error, privateText: PrivateText): void {
  const root = '/organizations/:organizationId/events/:eventId/issues';
  const actor = (request: FastifyRequest, organizationId: string): StaffPrincipal => {
    const principal = request.staffPrincipal;
    if (!principal?.sessionId) throw fail(401, 'UNAUTHENTICATED', 'Sign in again.');
    if (principal.organizationId.toLowerCase() !== organizationId.toLowerCase()) throw fail(403, 'ORGANIZATION_SCOPE_MISMATCH', 'Ordinary issues are unavailable.');
    return principal;
  };
  const args = (principal: StaffPrincipal, scope: {eventId: string}) => [principal.organizationId, principal.membershipId, principal.sessionId, scope.eventId.toLowerCase()];
  const normalize = (value: object): Record<string, unknown> => {
    const result: Record<string, unknown> = {...value};
    for (const name of ['title', 'summary', 'reason', 'privateContext', 'label']) {
      const entry = result[name];
      if (typeof entry === 'string') {
        const normalized = entry.trim();
        if ((/[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(normalized) || (['title', 'label'].includes(name) && /[\n\r\t]/.test(normalized)))) throw fail(422, 'OPERATIONAL_ISSUE_INVALID', 'Enter valid ordinary coordination text.');
        result[name] = normalized;
      }
    }
    for (const name of ['taskId', 'ownerMembershipId', 'severityOptionId']) if (typeof result[name] === 'string') result[name] = (result[name] as string).toLowerCase();
    return result;
  };
  async function sql(client: PoolClient, statement: string, values: unknown[]): Promise<Record<string, unknown>> {
    const result = (await client.query<{result: Record<string, unknown>}>(statement, values)).rows[0]?.result;
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw fail(500, 'OPERATIONAL_ISSUE_UNAVAILABLE', 'Ordinary issues are temporarily unavailable.');
    return result;
  }
  async function read(principal: StaffPrincipal, reply: FastifyReply, operation: Operation): Promise<unknown> {
    reply.header('cache-control', 'no-store, private');
    const client = await deps.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)", [principal.organizationId, principal.membershipId]);
      await client.query("SET LOCAL statement_timeout='15s'");
      const data = await operation(client);
      await client.query('COMMIT');
      return {data};
    } catch (error) {
      await client.query('ROLLBACK');
      throw translate(error);
    } finally { client.release(); }
  }
  const strictType = (value: unknown, schema: Record<string, unknown>): boolean => {
    if (Array.isArray(schema.anyOf)) return schema.anyOf.some(branch => strictType(value, branch as Record<string, unknown>));
    if (schema.type === 'null') return value === null;
    if (schema.type === 'integer') return typeof value === 'number' && Number.isInteger(value);
    return typeof value === schema.type;
  };
  const boundary = (allowed: string[], write: 'issue' | 'severity' | null = null) => async (request: FastifyRequest) => {
    const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
    if (!record(request.query) || Object.keys(request.query).some(name => !allowed.includes(name)) || Object.values(request.query).some(value => typeof value !== 'string')) throw fail(400, 'VALIDATION_FAILED', 'Use documented issue query fields once.');
    for (const [name, value] of Object.entries(request.query)) {
      if (name === 'offset' && !/^(0|[1-9][0-9]{0,5})$/.test(String(value))) throw fail(400, 'VALIDATION_FAILED', 'Use a whole bounded page offset.');
      if (name === 'includeClosed' && !['true', 'false'].includes(String(value))) throw fail(400, 'VALIDATION_FAILED', 'Use a documented issue filter.');
    }
    if (write === null) {
      // Fastify does not parse GET payloads; reject their framing as well.
      const length = request.headers['content-length'];
      if (request.body !== undefined || request.headers['transfer-encoding'] !== undefined || (length !== undefined && length !== '0')) throw fail(400, 'VALIDATION_FAILED', 'This read has no body.');
      return;
    }
    const body = request.body;
    if (!record(body)) throw fail(400, 'VALIDATION_FAILED', 'Use an explicit issue command.');
    let input: Record<string, unknown>, properties: Record<string, unknown>;
    if (write === 'issue') {
      if (Object.keys(body).some(name => !['commandId', 'action', 'input'].includes(name)) || typeof body.commandId !== 'string' || typeof body.action !== 'string' || !Object.hasOwn(fields, body.action) || !record(body.input)) throw fail(400, 'VALIDATION_FAILED', 'Use an explicit issue action.');
      input = body.input; properties = fields[body.action as OperationalIssueAction];
    } else {
      input = body; properties = {commandId: uuid, expectedVersion: version, label: text(1, 80, false), retired: {type: 'boolean'}, reviewed: {type: 'boolean'}, reason};
    }
    if (Object.keys(input).some(name => !Object.hasOwn(properties, name)) || Object.entries(properties).some(([name, schema]) => !Object.hasOwn(input, name) || !strictType(input[name], schema as Record<string, unknown>))) throw fail(400, 'VALIDATION_FAILED', 'Use documented issue fields and exact JSON types.');
    const count = request.raw.rawHeaders.filter((_, index) => index % 2 === 0 && request.raw.rawHeaders[index]?.toLowerCase() === 'idempotency-key').length;
    if (count > 1) throw fail(400, 'VALIDATION_FAILED', 'Use one idempotency key.');
  };
  server.get<{Params: {organizationId: string}; Querystring: {offset?: number}}>('/organizations/:organizationId/issue-events', {
    preValidation: boundary(['offset']), schema: {params: object({organizationId: uuid}), querystring: query({offset})},
  }, (request, reply) => {
    const principal = actor(request, request.params.organizationId);
    return read(principal, reply, client => sql(client, 'SELECT eogp.list_operational_issue_events($1,$2,$3,$4) result', [principal.organizationId, principal.membershipId, principal.sessionId, request.query.offset ?? 0]));
  });
  server.get<{Params: Scope; Querystring: {offset?: number; includeClosed?: boolean}}>(root, {
    preValidation: boundary(['offset', 'includeClosed']), schema: {params: object({organizationId: uuid, eventId: uuid}), querystring: query({offset, includeClosed: {type: 'boolean'}})},
  }, (request, reply) => {
    const principal = actor(request, request.params.organizationId);
    return read(principal, reply, client => sql(client, 'SELECT eogp.read_operational_issues($1,$2,$3,$4,$5,$6) result', [...args(principal, request.params), request.query.includeClosed ?? false, request.query.offset ?? 0]));
  });
  server.get<{Params: Scope; Querystring: {taskId?: string}}>(`${root}/source`, {
    preValidation: boundary(['taskId']), schema: {params: object({organizationId: uuid, eventId: uuid}), querystring: query({taskId: uuid})},
  }, (request, reply) => {
    const principal = actor(request, request.params.organizationId);
    return read(principal, reply, client => sql(client, 'SELECT eogp.read_operational_issue_source($1,$2,$3,$4,$5) result', [...args(principal, request.params), request.query.taskId?.toLowerCase() ?? null]));
  });
  server.get<{Params: Scope; Querystring: {offset?: number}}>(`${root}/:issueId`, {
    preValidation: boundary(['offset']), schema: {params: object({organizationId: uuid, eventId: uuid, issueId: uuid}), querystring: query({offset})},
  }, (request, reply) => {
    const principal = actor(request, request.params.organizationId);
    return read(principal, reply, client => sql(client, 'SELECT eogp.read_operational_issue($1,$2,$3,$4,$5,$6) result', [...args(principal, request.params), request.params.issueId.toLowerCase(), request.query.offset ?? 0]));
  });
  server.get<{Params: Scope; Querystring: {offset?: number}}>(`${root}/:issueId/owners`, {
    preValidation: boundary(['offset']), schema: {params: object({organizationId: uuid, eventId: uuid, issueId: uuid}), querystring: query({offset})},
  }, (request, reply) => {
    const principal = actor(request, request.params.organizationId);
    return read(principal, reply, client => sql(client, 'SELECT eogp.list_operational_issue_owners($1,$2,$3,$4,$5,$6) result', [...args(principal, request.params), request.params.issueId.toLowerCase(), request.query.offset ?? 0]));
  });
  server.get<{Params: Scope}>(`${root}/:issueId/private-context`, {
    preValidation: boundary([]), schema: {params: object({organizationId: uuid, eventId: uuid, issueId: uuid}), querystring: query({})},
  }, (request, reply) => {
    const principal = actor(request, request.params.organizationId);
    return read(principal, reply, async client => {
      const data = await sql(client, 'SELECT eogp.read_operational_issue_private_context($1,$2,$3,$4,$5) result', [...args(principal, request.params), request.params.issueId.toLowerCase()]);
      const ciphertext = data.contextCiphertext;
      if (ciphertext !== null && (typeof ciphertext !== 'string' || !/^[a-f0-9]+$/.test(ciphertext) || ciphertext.length % 2 !== 0)) throw fail(500, 'OPERATIONAL_ISSUE_CONTEXT_UNAVAILABLE', 'Protected context could not be read.');
      return {issueId: data.issueId, context: ciphertext === null ? null : privateText.decrypt(Buffer.from(ciphertext as string, 'hex'))};
    });
  });
  server.post<{Params: Scope; Body: OperationalIssueCommand}>(`${root}/:issueId/commands`, {
    bodyLimit: 32 * 1024, preValidation: boundary([], 'issue'), schema: {querystring: query({}), params: object({organizationId: uuid, eventId: uuid, issueId: uuid}), headers: idempotencyHeaders, body: commandSchema},
  }, (request, reply) => {
    const principal = actor(request, request.params.organizationId), input = normalize(request.body.input);
    const scope = [...args(principal, request.params), request.params.issueId.toLowerCase(), request.body.commandId.toLowerCase(), request.body.action];
    const intent = {eventId: request.params.eventId.toLowerCase(), issueId: request.params.issueId.toLowerCase(), ...request.body, commandId: request.body.commandId.toLowerCase(), input};
    const dbInput = {...input};
    let protectedContext: string | null = null;
    if (request.body.action === 'report') {
      protectedContext = input.privateContext as string | null;
      if (protectedContext !== null && protectedContext.length < 2) throw fail(422, 'OPERATIONAL_ISSUE_INVALID', 'Enter valid protected context.');
      if (protectedContext !== null && !privateText.configured()) throw fail(503, 'PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE', 'Protected context is not configured.');
      delete dbInput.privateContext;
      dbInput.privateContextCiphertext = null;
      dbInput.privateContextFingerprint = protectedContext === null ? null : privateText.fingerprint({purpose: 'ordinary-issue-context-v1', organizationId: principal.organizationId, membershipId: principal.membershipId, eventId: request.params.eventId.toLowerCase(), issueId: request.params.issueId.toLowerCase(), commandId: request.body.commandId.toLowerCase(), context: protectedContext});
    }
    const key = request.headers['idempotency-key'];
    let newExecution = false;
    const authorize = async (client: PoolClient, current: boolean) => {
      await client.query("SET LOCAL statement_timeout='15s'");
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      const original = (await client.query<{result: Record<string, unknown>}>('SELECT eogp.recover_operational_issue($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) result', [...scope, JSON.stringify(dbInput), current])).rows[0]?.result;
      if (!original || typeof original !== 'object' || Array.isArray(original)) throw fail(409, 'OPERATIONAL_ISSUE_RECOVERY_CONFLICT', 'The original issue receipt is unavailable.');
      const matches = (await client.query<{matches: boolean}>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4", [principal.organizationId, principal.membershipId, 'event.issue.command', key, JSON.stringify(original)])).rows[0]?.matches;
      if (matches !== true) throw fail(409, 'OPERATIONAL_ISSUE_RECOVERY_CONFLICT', 'The cached reply differs from the original issue command.');
    };
    return command(request, reply.header('cache-control', 'no-store, private'), 'event.issue.command', intent, async client => {
      await client.query("SET LOCAL statement_timeout='15s'");
      const payload = {...dbInput};
      if (protectedContext !== null) payload.privateContextCiphertext = privateText.encrypt(protectedContext).toString('hex');
      const result = await sql(client, 'SELECT eogp.execute_operational_issue($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result', [...scope, JSON.stringify(payload)]);
      if (typeof result._newExecution !== 'boolean' || !result.receipt || typeof result.receipt !== 'object' || Array.isArray(result.receipt)) throw fail(500, 'OPERATIONAL_ISSUE_UNAVAILABLE', 'Retry the original issue command.');
      newExecution = result._newExecution;
      return {receipt: result.receipt};
    }, client => authorize(client, false), 200, client => authorize(client, newExecution));
  });
  server.post<{Params: {organizationId: string; eventId: string; optionId: string}; Body: OperationalIssueSeverityCommand}>(`${root}/severities/:optionId/commands`, {
    bodyLimit: 12 * 1024, preValidation: boundary([], 'severity'), schema: {querystring: query({}), params: object({organizationId: uuid, eventId: uuid, optionId: uuid}), headers: idempotencyHeaders,
      body: object({commandId: uuid, expectedVersion: version, label: text(1, 80, false), retired: {type: 'boolean'}, reviewed: {type: 'boolean', const: true}, reason})},
  }, (request, reply) => {
    const principal = actor(request, request.params.organizationId), input = normalize(request.body);
    delete input.commandId;
    const scope = [...args(principal, request.params), request.params.optionId.toLowerCase(), request.body.commandId.toLowerCase()];
    const intent = {eventId: request.params.eventId.toLowerCase(), optionId: request.params.optionId.toLowerCase(), commandId: request.body.commandId.toLowerCase(), input};
    const key = request.headers['idempotency-key'];
    let newExecution = false;
    const authorize = async (client: PoolClient, current: boolean) => {
      await client.query("SET LOCAL statement_timeout='15s'");
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      const original = (await client.query<{result: Record<string, unknown>}>('SELECT eogp.recover_operational_issue_severity($1,$2,$3,$4,$5,$6,$7::jsonb,$8) result', [...scope, JSON.stringify(input), current])).rows[0]?.result;
      if (!original || typeof original !== 'object' || Array.isArray(original)) throw fail(409, 'OPERATIONAL_ISSUE_RECOVERY_CONFLICT', 'The original severity receipt is unavailable.');
      const matches = (await client.query<{matches: boolean}>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4", [principal.organizationId, principal.membershipId, 'event.issue.severity', key, JSON.stringify(original)])).rows[0]?.matches;
      if (matches !== true) throw fail(409, 'OPERATIONAL_ISSUE_RECOVERY_CONFLICT', 'The cached reply differs from the original severity command.');
    };
    return command(request, reply.header('cache-control', 'no-store, private'), 'event.issue.severity', intent, async client => {
      await client.query("SET LOCAL statement_timeout='15s'");
      const result = await sql(client, 'SELECT eogp.execute_operational_issue_severity($1,$2,$3,$4,$5,$6,$7::jsonb) result', [...scope, JSON.stringify(input)]);
      if (typeof result._newExecution !== 'boolean' || !result.receipt || typeof result.receipt !== 'object' || Array.isArray(result.receipt)) throw fail(500, 'OPERATIONAL_ISSUE_UNAVAILABLE', 'Retry the original issue command.');
      newExecution = result._newExecution;
      return {receipt: result.receipt};
    }, client => authorize(client, false), 200, client => authorize(client, newExecution));
  });
}
