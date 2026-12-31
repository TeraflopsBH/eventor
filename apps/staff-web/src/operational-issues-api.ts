import type {OperationalIssueWorkspace, OperationalIssueDetail, OperationalIssueEventPage, OperationalIssueSource, OperationalIssueCommand, OperationalIssueCommandResult, OperationalIssueOwnerChoice, OperationalIssuePrivateContext, OperationalIssueSeverityCommand, OperationalIssueSeverity} from '../../../packages/contracts/operational-issues.js';
type Request = <T>(path: string, options?: {method?: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE'; body?: unknown; idempotent?: boolean; idempotencyKey?: string}) => Promise<T>;
export function createOperationalIssuesApi(request: Request) {
  const part = encodeURIComponent;
  const root = (org: string, event: string) => `/organizations/${part(org)}/events/${part(event)}/issues`;
  return {
    getIssueEvents: (org: string, offset = 0) => request<{data: OperationalIssueEventPage}>(`/organizations/${part(org)}/issue-events?offset=${offset}`),
    getIssues: (org: string, event: string, includeClosed = false, offset = 0) => request<{data: OperationalIssueWorkspace}>(`${root(org,event)}?includeClosed=${includeClosed}&offset=${offset}`),
    getIssue: (org: string, event: string, id: string, offset = 0) => request<{data: OperationalIssueDetail}>(`${root(org,event)}/${part(id)}?offset=${offset}`),
    getIssueSource: (org: string, event: string, taskId: string | null) => request<{data: {source: OperationalIssueSource; sourceFingerprint: string}}>(root(org,event)+'/source'+(taskId?'?taskId='+part(taskId):'')),
    getIssueOwners: (org: string, event: string, id: string, offset = 0) => request<{data: {owners: OperationalIssueOwnerChoice[]; nextOffset: number|null}}>(`${root(org,event)}/${part(id)}/owners?offset=${offset}`),
    getIssuePrivateContext: (org: string, event: string, id: string) => request<{data: OperationalIssuePrivateContext}>(`${root(org,event)}/${part(id)}/private-context`),
    executeIssue: (org: string, event: string, id: string, body: OperationalIssueCommand, key: string) => request<{data: OperationalIssueCommandResult}>(`${root(org,event)}/${part(id)}/commands`, {method:'POST',body,idempotent:true,idempotencyKey:key}),
    executeIssueSeverity: (org: string, event: string, id: string, body: OperationalIssueSeverityCommand, key: string) => request<{data: {receipt: OperationalIssueSeverity}}>(`${root(org,event)}/severities/${part(id)}/commands`, {method:'POST',body,idempotent:true,idempotencyKey:key}),
  };
}
