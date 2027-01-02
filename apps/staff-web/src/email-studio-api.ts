import type { EmailDocument, EmailInline, EmailRender } from '../../../packages/contracts/email-document.js';
import type { EmailStudioCommand, EmailStudioContext, EmailStudioDetail, EmailStudioList, EmailStudioPolicyCommand, EmailStudioPolicyReceipt, EmailStudioReview,
  EmailStudioSelfTestCommand, EmailStudioSelfTestHistory, EmailStudioSelfTestReceipt, EmailStudioSelfTestReview, EmailStudioVersionReceipt } from '../../../packages/contracts/email-studio.js';
type Request = <T>(path: string, options?: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; idempotent?: boolean; idempotencyKey?: string }) => Promise<T>;
export function createEmailStudioApi(request: Request) {
  const root = (org: string) => '/organizations/'+encodeURIComponent(org)+'/email-studio';
  const template = (org: string, id: string) => root(org)+'/templates/'+encodeURIComponent(id);
  const command = <T>(path: string, body: unknown, key: string) => request<{ data: T }>(path, { method: 'POST', body, idempotent: true, idempotencyKey: key });
  return {
    getEmailStudioContext: (org: string) => request<{ data: EmailStudioContext }>(root(org)+'/context'),
    listEmailStudioTemplates: (org: string, offset = 0) => request<{ data: EmailStudioList }>(root(org)+'/templates?offset='+offset),
    getEmailStudioTemplate: (org: string, id: string, offset = 0, version?: number) => request<{ data: EmailStudioDetail }>(template(org,id)+'?offset='+offset+(version === undefined ? '' : '&version='+version)),
    previewEmailStudioSource: (org: string, source: EmailDocument, profile: 'normal' | 'long' | 'missing') => request<{ data: { render: EmailRender } }>(root(org)+'/preview', { method: 'POST', body: { source, profile } }),
    regenerateEmailStudioPlainText: (org: string, source: EmailDocument) => request<{ data: { content: readonly EmailInline[] } }>(root(org)+'/plain-text', { method: 'POST', body: { source } }),
    reviewEmailStudioTemplate: (org: string, id: string, expectedVersion: number, kind: 'content' | 'retirement' = 'content') => request<{ data: EmailStudioReview }>(template(org,id)+'/review', { method: 'POST', body: { expectedVersion, kind } }),
    executeEmailStudioPolicy: (org: string, body: EmailStudioPolicyCommand, key: string) => command<EmailStudioPolicyReceipt>(root(org)+'/policy/commands',body,key),
    executeEmailStudioTemplate: (org: string, id: string, body: EmailStudioCommand, key: string) => command<EmailStudioVersionReceipt>(template(org,id)+'/commands',body,key),
    reviewEmailStudioSelfTest: (org: string, id: string, publicationVersion: number) => request<{ data: EmailStudioSelfTestReview }>(template(org,id)+'/self-test-review', { method: 'POST', body: { publicationVersion } }),
    queueEmailStudioSelfTest: (org: string, templateId: string, testId: string, body: EmailStudioSelfTestCommand, key: string) => command<EmailStudioSelfTestReceipt>(template(org,templateId)+'/self-tests/'+encodeURIComponent(testId)+'/commands',body,key),
    listEmailStudioSelfTests: (org: string, offset = 0) => request<{ data: EmailStudioSelfTestHistory }>(root(org)+'/self-tests?offset='+offset),
    cancelEmailStudioSelfTest: (org: string, id: string, body: { commandId: string; input: { reviewed: true; reason: string } }, key: string) => command<{ testId: string; status: 'cancelled'; commandId: string; recordedAt: string }>(root(org)+'/self-tests/'+encodeURIComponent(id)+'/cancel',body,key),
  };
}
