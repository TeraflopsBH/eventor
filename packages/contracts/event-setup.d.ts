/** ADR0081: shared, type-only staff/API setup contract. No runtime dependency. */
export type EventSetupMode = "quick" | "guided" | "advanced";
export type EventSetupStep = "basics" | "schedule" | "needs" | "review";
export interface EventSetupInput {
  title: string;
  eventCode: string;
  timezoneName: string;
  startsAtLocal: string;
  endsAtLocal: string;
  startsAt: string | null;
  endsAt: string | null;
  guestRegistryEnabled: boolean;
}
export interface EventSetupSaveBody {
  expectedRevision: number;
  input: EventSetupInput;
  mode: EventSetupMode;
  step: EventSetupStep;
}
export interface EventSetupSaveReceipt {
  draftId: string;
  revision: number;
  savedAt: string;
  expiresAt: string;
}
export interface EventSetupApplyBody {
  expectedRevision: number;
  reviewId: string;
  reviewFingerprint: string;
  confirmed: true;
}
export interface EventSetupApplyReceipt {
  draftId: string;
  eventId: string;
  eventCode: string;
  title: string;
  descriptionInternal: null;
  status: "draft";
  startsAt: string;
  endsAt: string;
  timezoneName: string;
  detailsRevision: number;
  currentRevision: number;
  scheduleRevisionId: string;
  guestRegistryEnabled: boolean;
}
export interface EventSetupDiscardReceipt { draftId: string; state: "discarded" }
export interface EventSetupDraft extends EventSetupSaveReceipt {
  schemaVersion: 1;
  state: "editing" | "applied" | "discarded";
  mode: EventSetupMode;
  step: EventSetupStep;
  input: EventSetupInput | null;
  receipt: EventSetupApplyReceipt | EventSetupDiscardReceipt | null;
}
export interface EventSetupSummary extends EventSetupSaveReceipt {
  title: string;
  state: "editing" | "applied";
  eventId: string | null;
  mode: EventSetupMode;
  step: EventSetupStep;
}
export interface EventSetupWorkspace {
  mode: EventSetupMode;
  preferenceRevision: number;
  defaultTimezone: string;
  drafts: EventSetupSummary[];
  nextOffset: number | null;
}
export interface EventSetupReview {
  draftId: string;
  revision: number;
  reviewId: string;
  reviewFingerprint: string;
  input: EventSetupInput;
  expiresAt: string;
}
