import type { BookingEmailField, EmailDocument, EmailRender } from './email-document.js';
export type EmailPublicationMode = 'single_operator' | 'independent_review';
export type EmailStudioStage = 'draft' | 'in_review' | 'approved' | 'published' | 'retired';
export type EmailStudioAction = 'save' | 'submit' | 'approve' | 'return' | 'publish' | 'retire';
export interface EmailStudioContext {
  readonly actorMembershipId: string;
  readonly policy: { readonly version: number; readonly mode: EmailPublicationMode; readonly recordedAt: string } | null;
  readonly policyChoices: readonly { readonly mode: EmailPublicationMode; readonly reviewFingerprint: string }[];
  readonly verifiedSelfEmail: string | null; readonly canManageDelivery: boolean; readonly canTestSend: boolean; readonly smtpConfigured: boolean; readonly legacyTemplateCount: number;
  readonly catalogue: readonly { readonly key: BookingEmailField; readonly type: 'text' | 'instant' | 'timeZone'; readonly maximum: number; readonly nullable: false;
    readonly purpose: 'booking_notice'; readonly channel: 'email'; readonly sample: string; readonly liveProjectionSupported: false }[];
}
export interface EmailStudioVersionReceipt {
  readonly templateId: string; readonly version: number; readonly action: EmailStudioAction; readonly stage: EmailStudioStage;
  readonly notificationRevisionId: string; readonly sourceFingerprint: string; readonly policyVersion: number | null;
  readonly actorMembershipId: string; readonly commandId: string; readonly recordedAt: string;
}
export interface EmailStudioSummary {
  readonly templateId: string; readonly version: number; readonly title: string; readonly locale: 'en' | 'bs-BA'; readonly stage: EmailStudioStage; readonly recordedAt: string;
}
export interface EmailStudioList { readonly items: readonly EmailStudioSummary[]; readonly total: number; readonly offset: number }
export interface EmailStudioDetail {
  readonly templateId: string; readonly version: number; readonly headVersion: number; readonly stage: EmailStudioStage; readonly title: string;
  readonly source: EmailDocument; readonly sourceFingerprint: string; readonly sourceAuthorMembershipId: string; readonly reviewerMembershipId: string | null;
  readonly notificationRevisionId: string; readonly policyVersion: number | null; readonly publication: EmailStudioVersionReceipt | null; readonly retired: boolean;
  readonly history: readonly (EmailStudioVersionReceipt & { readonly reason: string; readonly title: string })[];
  readonly historyOffset: number; readonly historyTotal: number;
}
export interface EmailStudioReview {
  readonly version: number; readonly sourceFingerprint: string; readonly policyVersion: number | null; readonly policyMode: EmailPublicationMode | null;
  readonly reviewFingerprint: string; readonly render: EmailRender | null;
}
export interface EmailStudioReviewInput { readonly expectedVersion: number; readonly reviewFingerprint: string; readonly reviewed: true; readonly reason: string }
export type EmailStudioCommand = { readonly commandId: string; readonly action: 'save'; readonly input: {
  readonly expectedVersion: number; readonly title: string; readonly source: EmailDocument; readonly reason: string;
} } | { readonly commandId: string; readonly action: Exclude<EmailStudioAction, 'save'>; readonly input: EmailStudioReviewInput };
export interface EmailStudioPolicyCommand {
  readonly commandId: string; readonly input: { readonly expectedVersion: number; readonly mode: EmailPublicationMode;
    readonly reviewFingerprint: string; readonly reviewed: true; readonly acknowledgedPolicy: true; readonly reason: string };
}
export interface EmailStudioPolicyReceipt {
  readonly policyVersion: number; readonly mode: EmailPublicationMode; readonly actorMembershipId: string; readonly commandId: string; readonly recordedAt: string;
}
export interface EmailStudioSelfTestReview {
  readonly templateId: string; readonly publicationVersion: number; readonly notificationRevisionId: string; readonly sourceFingerprint: string;
  readonly outputDigest: string; readonly verifiedSelfEmail: string; readonly configRevisionId: string; readonly reviewExpiresAt: string;
  readonly unacknowledgedUncertainTestIds: readonly string[]; readonly reviewFingerprint: string; readonly render: EmailRender;
}
export interface EmailStudioSelfTestCommand {
  readonly commandId: string; readonly input: { readonly publicationVersion: number; readonly reviewExpiresAt: string;
    readonly reviewFingerprint: string; readonly reviewed: true; readonly acknowledgedSyntheticSelfOnly: true;
    readonly acknowledgedUncertainTestIds: readonly string[]; readonly reason: string };
}
export interface EmailStudioSelfTestReceipt {
  readonly testId: string; readonly templateId: string; readonly publicationVersion: number; readonly attemptId: string;
  readonly status: 'queued'; readonly commandId: string; readonly recordedAt: string; readonly acknowledgedUncertainTestIds: readonly string[];
}
export type EmailStudioTestStatus = 'queued' | 'claimed' | 'submitting' | 'submitted' | 'failed' | 'uncertain' | 'cancelled';
export interface EmailStudioSelfTestEvent {
  readonly testId: string; readonly attemptId: string; readonly sequence: number;
  readonly kind: 'queued' | 'claimed' | 'submission_started' | 'submitted' | 'failed' | 'uncertain' | 'cancelled' | 'uncertainty_acknowledged' | 'late_completion';
  readonly status: EmailStudioTestStatus; readonly observedOutcome: 'submitted' | 'failed' | 'uncertain' | null; readonly failureCode: string | null; readonly recordedAt: string;
}
export interface EmailStudioSelfTestHistory {
  readonly items: readonly { readonly testId: string; readonly templateId: string; readonly publicationVersion: number; readonly attemptId: string;
    readonly status: EmailStudioTestStatus; readonly createdAt: string; readonly expiresAt: string; readonly submissionBoundaryAt: string | null;
    readonly failureCode: string | null; readonly uncertaintyAcknowledgedAt: string | null; readonly history: readonly EmailStudioSelfTestEvent[] }[];
  readonly total: number; readonly offset: number;
}
