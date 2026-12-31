/** Ordinary internal coordination. No action executes a referenced domain command. */
export type OperationalIssueStage = 'reported' | 'triaged' | 'assigned' | 'proposed' | 'reviewed' | 'resolved' | 'closed';
export type OperationalIssueAction = 'report' | 'edit' | 'triage' | 'assign' | 'propose' | 'review' | 'resolve' | 'close' | 'reopen' | 'refresh_source';
export interface OperationalIssueSeverity {
  readonly optionId: string;
  readonly version: number;
  readonly label: string;
  readonly retired: boolean;
}
export interface OperationalIssueSource {
  readonly kind: 'event' | 'task';
  readonly eventId: string;
  readonly currentRevision: number;
  readonly detailsRevision: number;
  readonly eventStatus: string;
  readonly eventTitle: string;
  readonly task: null | {
    readonly taskId: string;
    readonly revision: number;
    readonly assignmentEpoch: string;
    readonly label: string;
    readonly status: string;
    readonly dueAt: string | null;
    readonly assigneeMembershipId: string | null;
    readonly assigneeName: string | null;
  };
}
export interface OperationalIssueProposal {
  readonly summary: string;
  readonly membershipId: string;
  readonly recordedAt: string;
  readonly version: number;
}
export interface OperationalIssueReview {
  readonly decision: 'approve' | 'return';
  readonly membershipId: string;
  readonly recordedAt: string;
  readonly proposalVersion: number;
}
export interface OperationalIssueResolution {
  readonly summary: string;
  readonly membershipId: string;
  readonly recordedAt: string;
  readonly reviewVersion: number;
}
export interface OperationalIssueSummary {
  readonly issueId: string;
  readonly version: number;
  readonly cycle: number;
  readonly stage: OperationalIssueStage;
  readonly title: string;
  readonly summary: string;
  readonly severity: OperationalIssueSeverity | null;
  readonly ownerMembershipId: string | null;
  readonly ownerName: string | null;
  readonly taskId: string | null;
  readonly updatedAt: string;
}
export interface OperationalIssueHistory extends OperationalIssueSummary {
  readonly action: OperationalIssueAction;
  readonly commandId: string;
  readonly recordedByMembershipId: string;
  readonly recordedByName: string;
  readonly reason: string;
  readonly source: OperationalIssueSource;
  readonly sourceFingerprint: string;
  readonly proposal: OperationalIssueProposal | null;
  readonly review: OperationalIssueReview | null;
  readonly resolution: OperationalIssueResolution | null;
}
export interface OperationalIssueDetail extends OperationalIssueHistory {
  readonly currentSource: OperationalIssueSource;
  readonly currentSourceFingerprint: string;
  readonly sourceChanged: boolean;
  readonly canManage: boolean;
  readonly canPropose: boolean;
  readonly canReadPrivateContext: boolean;
  readonly readOnly: boolean;
  readonly history: readonly OperationalIssueHistory[];
  readonly nextOffset: number | null;
}
export interface OperationalIssueWorkspace {
  readonly eventId: string;
  readonly title: string;
  readonly timezoneName: string;
  readonly eventStatus: string;
  readonly canManage: boolean;
  readonly readOnly: boolean;
  readonly issues: readonly OperationalIssueSummary[];
  readonly severities: readonly OperationalIssueSeverity[];
  readonly nextOffset: number | null;
  readonly asOf: string;
}
export interface OperationalIssueEventPage {
  readonly events: readonly {readonly eventId: string; readonly title: string; readonly status: string}[];
  readonly nextOffset: number | null;
}
export interface OperationalIssueReceipt {
  readonly issueId: string;
  readonly version: number;
  readonly cycle: number;
  readonly stage: OperationalIssueStage;
}
export type OperationalIssueInput =
  | {readonly action: 'report'; readonly input: {readonly expectedVersion: 0; readonly title: string; readonly summary: string; readonly taskId: string | null; readonly sourceFingerprint: string; readonly privateContext: string | null; readonly reviewed: true; readonly reason: string}}
  | {readonly action: 'edit'; readonly input: {readonly expectedVersion: number; readonly title: string; readonly summary: string; readonly reviewed: true; readonly reason: string}}
  | {readonly action: 'triage'; readonly input: {readonly expectedVersion: number; readonly severityOptionId: string | null; readonly expectedSeverityVersion: number | null; readonly acknowledgedUnclassified: boolean; readonly reviewed: true; readonly reason: string}}
  | {readonly action: 'assign'; readonly input: {readonly expectedVersion: number; readonly ownerMembershipId: string; readonly sourceFingerprint: string; readonly reviewed: true; readonly reason: string}}
  | {readonly action: 'propose'; readonly input: {readonly expectedVersion: number; readonly sourceFingerprint: string; readonly summary: string; readonly reviewed: true; readonly reason: string}}
  | {readonly action: 'review'; readonly input: {readonly expectedVersion: number; readonly sourceFingerprint: string; readonly decision: 'approve' | 'return'; readonly reviewed: true; readonly reason: string}}
  | {readonly action: 'resolve'; readonly input: {readonly expectedVersion: number; readonly sourceFingerprint: string; readonly summary: string; readonly reviewed: true; readonly reason: string}}
  | {readonly action: 'refresh_source'; readonly input: {readonly expectedVersion: number; readonly sourceFingerprint: string; readonly reviewed: true; readonly reason: string}}
  | {readonly action: 'close' | 'reopen'; readonly input: {readonly expectedVersion: number; readonly reviewed: true; readonly reason: string}};
export type OperationalIssueCommand = OperationalIssueInput & {readonly commandId: string};
export interface OperationalIssueCommandResult {
  readonly receipt: OperationalIssueReceipt;
}
export interface OperationalIssueSeverityCommand {
  readonly commandId: string;
  readonly expectedVersion: number;
  readonly label: string;
  readonly retired: boolean;
  readonly reviewed: true;
  readonly reason: string;
}
export interface OperationalIssuePrivateContext {
  readonly issueId: string;
  readonly context: string | null;
}
export interface OperationalIssueOwnerChoice {
  readonly membershipId: string;
  readonly displayName: string;
  readonly qualification: 'coordinator' | 'assigned_task_performer';
}
