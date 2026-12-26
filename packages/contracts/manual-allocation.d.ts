import type {EventPlanProjection} from './event-plan-projection.js';

/** Staff-only manual allocation. Publication grants no guest-map or admission authority. */
export interface ManualPlacement { participationId: string; targetId: string }
export interface ManualGuest {
  participationId: string; participationCode: string; displayName: string; status: string;
  groupIds: string[]; revision: number;
}
export interface ManualTarget {
  targetId: string; snapshotObjectId: string | null;
  kind: 'room' | 'region' | 'row' | 'row_segment' | 'table' | 'seat' | 'floor_position' | 'capacity_pool';
  label: string; number: string; capacity: number; countingLimitIds: string[];
  scopes: {room: string; zone: string | null; table: string | null};
  blockedReason: 'capacity_ancestry' | null;
}
export interface ManualAllocationIssue {
  severity: 'error' | 'warning'; code: string;
  participationId?: string; targetId?: string; ruleId?: string; limitId?: string; groupId?: string;
}
export interface ManualAllocationAnalysis {
  valid: boolean; assignments: ManualPlacement[]; issues: ManualAllocationIssue[];
  unassigned: ManualGuest[];
  usage: {overall: {count: number; capacity: number}; limits: {objectId: string; count: number; capacity: number}[]};
}
export interface ManualAllocationLock {
  lockId: string; participationId: string; targetId: string; reason: string;
  lockedAt: string; lockedByName: string;
}
export interface ManualAllocationRule {
  ruleId: string; firstGroupId: string; secondGroupId: string;
  scope: 'table' | 'zone' | 'room'; condition: 'together' | 'apart'; priority: 'required' | 'preferred';
}
export interface ManualAllocationGroup {
  groupId: string; code: string; label: string; revision: number; parentGroupId: string | null;
  placementPreference: 'same_table' | 'same_zone' | 'nearby' | 'separate' | null; expectedSize: number | null;
}
export interface ManualAllocationModel {
  eventId: string; eventTitle: string; eventStatus: string;
  sessionId: string; sessionTitle: string; sessionStatus: string;
  startsAt: string | null; endsAt: string | null; timezoneName: string;
  seatingEnabled: boolean; guestRegistryEnabled: boolean;
  source: {approvalId: string; snapshotId: string; sourceRevisionId: string; spaceId: string; spaceName: string;
    allocationMode: 'zone' | 'precise_position' | 'capacity_pool'; projection: EventPlanProjection};
  targets: ManualTarget[]; roster: ManualGuest[]; rules: ManualAllocationRule[]; groups: ManualAllocationGroup[]; locks: ManualAllocationLock[];
  contextHash: string; sourceCurrent: boolean; operationalBlock: string | null;
  overlappingRoom: boolean; blockedGuestIds: string[];
}
export interface ManualAllocationHead {
  expectedHeadRevisionId: string | null; expectedPublishedRevisionId: string | null;
}
export interface ManualAllocationSaveBody extends ManualAllocationHead {
  commandId: string; expectedContextHash: string; assignments: ManualPlacement[]; reason: string;
}
export interface ManualAllocationReviewBody extends ManualAllocationHead { expectedContextHash: string }
export interface ManualAllocationPublishBody extends ManualAllocationReviewBody {
  commandId: string; reviewId: string; fingerprint: string; acknowledgedUnassignedIds: string[]; confirmed: true;
}
export interface ManualAllocationStateBody extends ManualAllocationHead {commandId: string; reason: string; confirmed: true}
export interface ManualAllocationLockBody extends ManualAllocationStateBody {participationId: string; targetId: string; expectedLockId: string | null}
export interface ManualAllocationRevisionReceipt {
  commandId: string; eventId: string; sessionId: string;
  action: 'draft.save' | 'plan.publish'; revisionId: string; revisionNumber: number;
  sourceApprovalId: string; assignedCount: number; unassignedCount: number; recordedAt: string; recordedByName: string;
}
export interface ManualAllocationStateReceipt {
  commandId: string; eventId: string; sessionId: string; action: 'draft.discard' | 'plan.withdraw';
  revisionId: string; recordedAt: string; recordedByName: string;
}
export interface ManualAllocationLockReceipt {
  commandId: string; eventId: string; sessionId: string; action: 'placement.lock' | 'placement.unlock';
  lockId: string; participationId: string; targetId: string; recordedAt: string; recordedByName: string;
  lockedByName: string;
}
export interface EventSeatingState {eventId: string; enabled: boolean; canEnable: boolean}
export interface EventSeatingEnableBody {commandId: string; confirmed: true}
export interface EventSeatingReceipt {commandId: string; eventId: string; action: 'seating.enable'; enabled: true; changed: boolean; recordedAt: string; recordedByName: string}
export interface ManualAllocationRevisionSummary {
  revisionId: string; revisionNumber: number; kind: 'draft' | 'published'; state: 'draft' | 'published' | 'superseded' | 'withdrawn';
  recordedAt: string; recordedByName: string;
}
export interface ManualAllocationChange {
  commandId: string; action: string; recordedAt: string; recordedByName: string; reason: string | null;
  revisionId: string | null; participationId: string | null; targetId: string | null; lockId: string | null;
}
export interface ManualAllocationRevision extends ManualAllocationRevisionSummary {
  modelSnapshot: ManualAllocationModel; changes: ManualAllocationChange[];
  analysis: ManualAllocationAnalysis; acknowledgedUnassignedIds: string[];
}
export interface ManualAllocationReview {
  reviewId: string; fingerprint: string; draftRevisionId: string; expectedPublishedRevisionId: string | null;
  contextHash: string; analysis: ManualAllocationAnalysis; before: ManualPlacement[]; after: ManualPlacement[];
  reviewedAt: string;
}
export interface ManualAllocationWorkspace extends ManualAllocationHead {
  model: ManualAllocationModel | null; blockedReason: string | null;
  draft: ManualAllocationRevision | null; published: ManualAllocationRevision | null;
  history: ManualAllocationRevisionSummary[];
  nextOffset: number | null;
}
export interface ManualAllocationEvent {eventId: string; eventCode: string; title: string; status: string}
export interface ManualAllocationSession {sessionId: string; title: string; status: string; startsAt: string | null; endsAt: string | null; timezoneName: string}
