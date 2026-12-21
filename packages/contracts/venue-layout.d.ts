/** ADR0082: native geometry only; no approved capacity, allocation or public projection. */
export interface LayoutPoint { x: number; y: number }
export type LayoutGeometry =
  | { type: "rectangle"; x: number; y: number; width: number; height: number }
  | { type: "ellipse"; x: number; y: number; width: number; height: number }
  | { type: "polygon"; points: LayoutPoint[] }
  | { type: "polyline"; points: LayoutPoint[] }
  | { type: "point"; x: number; y: number };
export type LayoutObjectKind = "space_boundary" | "region" | "feature" | "row" | "row_segment"
  | "table" | "seat" | "floor_position" | "capacity_pool" | "label" | "path";
export type LayoutFeatureKind = "wall" | "column" | "entrance" | "exit" | "passage" | "stage" | "service" | "other";
export interface LayoutLayer { id: string; label: string; visible: boolean; locked: boolean }
export interface LayoutObject {
  id: string;
  layerId: string;
  parentId: string | null;
  kind: LayoutObjectKind;
  featureKind: LayoutFeatureKind | null;
  label: string;
  number: string;
  color: string;
  rotation: number;
  locked: boolean;
  geometry: LayoutGeometry;
}
export interface VenueLayoutDocument {
  schemaVersion: 1;
  viewBox: { width: number; height: number };
  calibration: { from: LayoutPoint; to: LayoutPoint; distanceMillimetres: number } | null;
  layers: LayoutLayer[];
  objects: LayoutObject[];
}
export interface VenueSummary {
  venueId: string; code: string; name: string; timezoneName: string; canCreateSpace: boolean;
}
export interface VenueSpaceSummary {
  spaceId: string; venueId: string; code: string; name: string; canManage: boolean;
}
export interface VenueLayoutSummary {
  revisionId: string; revisionNumber: number; version: number | null; publishedAt: string | null;
  supported: boolean; baseRevisionId: string | null;
}
export interface VenueLayoutPage {
  space: VenueSpaceSummary; layouts: VenueLayoutSummary[]; nextOffset: number | null;
}
export interface VenueEditorWorkspace {
  canCreateVenue: boolean; defaultTimezone: string; venues: VenueSummary[]; nextOffset: number | null;
}
export interface VenueEditorSpacePage {
  venue: VenueSummary; spaces: VenueSpaceSummary[]; nextOffset: number | null;
}
export interface VenueLayoutDraft extends VenueLayoutSummary {
  version: number; supported: true;
  spaceId: string; venueId: string; venueName: string; spaceName: string;
  canManage: boolean; document: VenueLayoutDocument;
}
export interface VenueCreateBody { commandId: string; name: string; timezoneName: string }
export interface VenueCreateReceipt { venueId: string; code: string; name: string; timezoneName: string }
export interface VenueSpaceCreateBody { commandId: string; name: string }
export interface VenueSpaceCreateReceipt { spaceId: string; venueId: string; code: string; name: string }
export interface VenueLayoutStartBody {
  commandId: string; sourceRevisionId: string | null; expectedSourceVersion: number | null;
}
export interface VenueLayoutSaveBody {
  commandId: string; expectedVersion: number; document: VenueLayoutDocument;
}
export interface VenueLayoutSaveReceipt {
  revisionId: string; revisionNumber: number; version: number;
}
export interface VenueLayoutReview {
  revisionId: string; version: number; reviewId: string; fingerprint: string;
  venueName: string; spaceName: string; document: VenueLayoutDocument; warnings: string[];
}
export interface VenueLayoutPublishBody {
  commandId: string; expectedVersion: number; reviewId: string; fingerprint: string; confirmed: true;
}
export interface VenueLayoutPublishReceipt {
  revisionId: string; revisionNumber: number; publishedAt: string; contentHash: string;
}
