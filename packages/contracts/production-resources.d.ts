import type {RunSheetSource} from './production-cues.js';
export interface ResourceRequirement {lineId:string;taskId:string;reservationId:string;quantity:number;startsAt:string;endsAt:string}
export interface ResourceReservationSource {reservationId:string;poolId:string;unitId:string|null;typeId:string;venueId:string;venueName:string;poolCode:string;poolName:string;poolCapacity:number;typeName:string;unitLabel:string;unitCode:string|null;quantity:number;startsAt:string;endsAt:string;status:string;usable:boolean}
export interface ProductionResourceSource {timetable:RunSheetSource;booking:{bookingId:string;code:string;revision:number;sourceVersionId:string;sourceKind:'initial_snapshot'|'amendment_offer';sourceVersion:number};reservations:ResourceReservationSource[]}
export type ResourceDiagnostic={code:'source_unavailable'|'task_coverage_gap'|'reservation_window_gap';lineId:string}|{code:'quantity_conflict';reservationId:string};
export interface ResourceAnalysis {lines:ResourceRequirement[];feasible:boolean;diagnosticCount:number;diagnosticsTruncated:boolean;diagnostics:ResourceDiagnostic[]}
export interface ResourcePlanInputs {
 save:{expectedVersion:number;bookingId:string;timetableVersion:number;lines:ResourceRequirement[];reason:string};
 review:{expectedVersion:number;sourceFingerprint:string;reason:string};
 publish:{expectedVersion:number;sourceFingerprint:string;reason:string};
 withdraw:{expectedVersion:number;publicationVersion:number;reason:string};
}
export type ResourcePlanAction=keyof ResourcePlanInputs;
export type ResourcePlanCommand<A extends ResourcePlanAction=ResourcePlanAction>=A extends ResourcePlanAction?{commandId:string;action:A;input:ResourcePlanInputs[A]}:never;
export interface ResourcePlanReceipt {commandId:string;eventId:string;version:number;stage:'draft'|'reviewed'|'published'|'withdrawn';bookingId:string;recordedAt:string;recordedByName:string;sourceFingerprint:string;withdrawnPublicationVersion:number|null}
export interface ResourcePlanRevision extends Omit<ResourcePlanReceipt,'commandId'|'eventId'> {timetableVersion:number;lines:ResourceRequirement[];source:ProductionResourceSource;reason:string}
export interface ResourcePlanHistory {version:number;stage:ResourcePlanReceipt['stage'];bookingId:string;recordedAt:string;recordedByName:string;reason:string;superseded:boolean}
export type ResourcePlanContext={canManage:false}|{canManage:true;headVersion:number;activePublishedVersion:number|null;eventStatus:string;currentTimetableVersion:number|null;selectedBookingId:string|null;currentSource:ProductionResourceSource|null;currentSourceValid:boolean;revision:ResourcePlanRevision|null;analysis:ResourceAnalysis|null;sourceChanged:boolean;history:ResourcePlanHistory[];historyNextOffset:number|null;asOf:string};
export interface ResourcePlanBookings {bookings:{bookingId:string;code:string}[];nextOffset:number|null}
export type ResourcePreviewInput=Omit<ResourcePlanInputs['save'],'reason'>;
export interface ResourcePreview {expectedVersion:number;source:ProductionResourceSource;lines:ResourceRequirement[];analysis:ResourceAnalysis;fingerprint:string;advisoryOnly:true;asOf:string}
