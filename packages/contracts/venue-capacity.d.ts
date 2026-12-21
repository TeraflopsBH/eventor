/** ADR0083. Explicit recorded venue judgment, independent of geometry publication. */
export interface VenueCapacityLimit {
  objectId: string;
  capacity: number;
  includedInObjectId: string | null;
}
export interface VenueCapacityDocument {
  schemaVersion: 1;
  overallCapacity: number;
  sourceReference: string;
  overlapTreatment: string;
  limits: VenueCapacityLimit[];
}
export interface VenueCapacityReceipt {
  confirmationId: string;
  revisionId: string;
  capacityVersion: number;
  confirmedAt: string;
  confirmedByMembershipId: string;
  confirmedByName: string;
  sourceHash: string;
  capacityHash: string;
}
export interface VenueCapacityConfirmation extends VenueCapacityReceipt {
  document: VenueCapacityDocument;
  previousConfirmationId: string | null;
}
export interface VenueCapacityWorkspace {
  revisionId: string;
  sourceHash: string;
  currentConfirmationId: string | null;
  selected: VenueCapacityConfirmation | null;
  history: VenueCapacityReceipt[];
  nextOffset: number | null;
  canManage: boolean;
}
export interface VenueCapacityReviewBody {
  expectedConfirmationId: string | null;
  document: VenueCapacityDocument;
}
export interface VenueCapacityReview extends VenueCapacityReviewBody {
  reviewId: string;
  fingerprint: string;
  revisionId: string;
  sourceHash: string;
  venueName: string;
  spaceName: string;
}
export interface VenueCapacityConfirmBody extends VenueCapacityReviewBody {
  commandId: string;
  reviewId: string;
  fingerprint: string;
  confirmed: true;
}
