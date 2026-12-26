import type {EventPlanProjection} from './event-plan-projection.js';

/** ADR0084 staff-only planning copy; no reservation, allocation or public map. */
export interface EventPlanTarget {
  eventId: string; eventCode: string; eventTitle: string; eventStatus: string;
  eventDetailsRevision: number; scheduleRevision: number; scheduleRevisionId: string | null;
  eventStartsAt: string | null; eventEndsAt: string | null; eventTimezoneName: string;
  sessionId: string; sessionCode: string; sessionTitle: string; sessionStatus: string;
  sessionDetailsRevision: number; sessionStartsAt: string; sessionEndsAt: string;
  sessionTimezoneName: string; guestRegistryEnabled: boolean; capabilitiesHash: string;
}
export interface EventPlanChoices {
  revisionId: string; capacityConfirmationId: string; layerIds: string[];
  allocationMode: 'zone' | 'precise_position' | 'capacity_pool';
  expectedApprovalId: string | null;
}
export interface EventPlanProposal {
  schemaVersion: 1; target: EventPlanTarget; expectedApprovalId: string | null;
  allocationMode: EventPlanChoices['allocationMode']; layerIds: string[];
  source: {
    venueId: string; spaceId: string; revisionId: string; sourceHash: string;
    venueName: string; spaceName: string; capacityConfirmationId: string;
    capacityHash: string; capacityConfirmedAt: string; capacityConfirmedByName: string;
  };
  projection: EventPlanProjection;
}
export interface EventPlanReview { reviewId: string; fingerprint: string; proposal: EventPlanProposal }
export interface EventPlanAdoptBody extends EventPlanChoices {
  commandId: string; reviewId: string; fingerprint: string; confirmed: true;
}
export interface EventPlanReceipt {
  approvalId: string; snapshotId: string; bindingId: string; planVersion: number;
  previousApprovalId: string | null; sourceRevisionId: string; capacityConfirmationId: string;
  approvedAt: string; approvedByMembershipId: string; approvedByName: string; status: 'recorded';
}
export interface EventPlanWithdrawal {
  approvalId: string; withdrawnAt: string; withdrawnByMembershipId: string;
  withdrawnByName: string; status: 'withdrawn';
}
export interface EventPlanWithdrawBody {commandId: string; reason: string; confirmed: true}
export interface EventPlanHistoryItem {receipt: EventPlanReceipt; withdrawal: EventPlanWithdrawal | null}
export interface EventPlanSelection extends EventPlanHistoryItem {
  proposal: EventPlanProposal;
  objectBindings: {nativeObjectId: string; snapshotObjectId: string}[];
  sourceState: 'current' | 'withdrawn' | 'superseded' | 'capacity_changed' | 'source_unavailable';
  isCurrent: boolean; canWithdraw: boolean;
}
export interface EventPlanWorkspace {
  target: EventPlanTarget; currentApprovalId: string | null; selected: EventPlanSelection | null;
  history: EventPlanHistoryItem[]; nextOffset: number | null;
  replacementBlockedReason: 'legacy_bindings' | 'active_allocation' | null; canAdopt: boolean;
}
export interface EventPlanSourceApproval extends EventPlanHistoryItem {
  withdrawalReason: string | null; isCurrent: boolean;
  target: {eventId: string; sessionId: string; eventTitle: string; sessionTitle: string} | null;
}
export interface EventPlanSourceUses {
  revisionId: string; approvals: EventPlanSourceApproval[]; nextOffset: number | null;
}
