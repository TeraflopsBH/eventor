import type {RunSheetSource,RunSheetHistory,RunSheetReceipt} from './production-cues.js';
export interface StaffingBreak {startsAt:string;endsAt:string}
export interface StaffingSlot extends StaffingBreak {taskId:string;breaks:StaffingBreak[]}
export interface StaffingAnalysis {slots:StaffingSlot[];feasible:boolean;diagnosticCount:number;diagnosticsTruncated:boolean;diagnostics:({code:'unqualified_staff'|'coverage_gap';taskId:string}|{code:'member_overlap';taskId:string;otherTaskId:string})[];unplannedTaskIds:string[]}
export type StaffingAction='save'|'review'|'publish'|'acknowledge'|'unavailable';
export interface StaffingResponseInput {publicationVersion:number;taskId:string;expectedResponseRevision:number;reason:string}
export interface StaffingInputs {
 save:{expectedVersion:number;timetableVersion:number;slots:StaffingSlot[];reason:string};
 review:{expectedVersion:number;sourceFingerprint:string;acknowledgedUnplanned:boolean;reason:string};
 publish:{expectedVersion:number;sourceFingerprint:string;reason:string};
 acknowledge:StaffingResponseInput;unavailable:StaffingResponseInput;
}
export type StaffingCommand<A extends StaffingAction=StaffingAction>=A extends StaffingAction?{commandId:string;action:A;input:StaffingInputs[A]}:never;
export type StaffingPlanReceipt=RunSheetReceipt;
export interface StaffingResponseReceipt {commandId:string;eventId:string;taskId:string;revision:number;publicationVersion:number;status:'acknowledged'|'unavailable';recordedAt:string;recordedByName:string}
export interface StaffingResponse {receipt:StaffingResponseReceipt;reason:string}
export type StaffingReceipt=StaffingPlanReceipt|StaffingResponseReceipt;
export interface StaffingRevision {version:number;stage:'draft'|'reviewed'|'published';timetableVersion:number;slots:StaffingSlot[];source:RunSheetSource;sourceFingerprint:string;acknowledgedUnplanned:boolean;recordedAt:string;recordedByName:string;reason:string}
export type StaffingContext={canManage:false}|{canManage:true;headVersion:number;publishedVersion:number|null;eventStatus:string;currentTimetable:RunSheetSource|null;currentSourceValid:boolean;revision:StaffingRevision|null;analysis:StaffingAnalysis|null;sourceChanged:boolean;responses:StaffingResponse[];history:RunSheetHistory[];historyNextOffset:number|null;asOf:string};
export interface StaffingPreviewInput {expectedVersion:number;timetableVersion:number;slots:StaffingSlot[]}
export interface StaffingPreview extends StaffingPreviewInput {source:RunSheetSource;analysis:StaffingAnalysis;fingerprint:string;asOf:string}
export interface TaskStaffing {taskId:string;label:string;publishedShift:{publicationVersion:number;publishedAt:string;timezone:string;startsAt:string;endsAt:string;breaks:StaffingBreak[];response:StaffingResponse|null}|null;canReply:boolean;history:StaffingResponse[];nextOffset:number|null}
