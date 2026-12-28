export interface TimetableWindow {taskId:string;startsAt:string;endsAt:string}
export type TimetableAction='save'|'review'|'publish';
export interface TimetableInputMap {
 save:{expectedVersion:number;windows:TimetableWindow[];reason:string};
 review:{expectedVersion:number;reviewFingerprint:string;acknowledgedUnplanned:boolean;reason:string};
 publish:{expectedVersion:number;sourceFingerprint:string;reason:string};
}
export type TimetableCommand<A extends TimetableAction=TimetableAction>=A extends TimetableAction?{commandId:string;action:A;input:TimetableInputMap[A]}:never;
export interface TimetableReceipt {commandId:string;eventId:string;version:number;stage:'draft'|'reviewed'|'published';recordedAt:string;recordedByName:string;sourceFingerprint:string}
export interface TimetablePlacedTask {taskId:string;label:string;dueAt:string|null;assigneeMembershipId:string|null;assignmentEpoch:string;assigneeName:string|null;cancelled:boolean}
export interface TimetableSource {
 context:{eventId:string;title:string;timezone:string;scheduleRevision:number;schedule:{id:string;startsAt:string|null;endsAt:string|null;timezone:string;venueSummaryHash:string}|null;
  sessions:{id:string;title:string;startsAt:string|null;endsAt:string|null;timezone:string;cancelled:boolean}[];
  bookingReferences:{id:string;ownerOrganizationId:string;bookingId:string;kind:string;status:string;grantOwnerOrganizationId:string|null;grantId:string|null}[];
  spatialReferences:{bindingId:string;sessionId:string;snapshotId:string;objectId:string|null;mode:string;sourceOrganizationId:string;sourceRevisionId:string;sourceHash:string}[];
  nativeReferences:{id:string;sessionId:string;version:number;snapshotId:string;bindingId:string;sourceRevisionId:string;capacityConfirmationId:string;sealed:boolean;withdrawn:boolean}[]};
 inventoryCount:number;inventoryLimited:boolean;invalidPlacedCount:number;taskStructureHash:string;placedTasks:TimetablePlacedTask[];
 unplannedCount:number;hasOtherResponsibilities:boolean;
}
export interface TimetableHistory {version:number;stage:'draft'|'reviewed'|'published';superseded:boolean;recordedAt:string;recordedByName:string;reason:string}
export interface TimetableRevision extends TimetableHistory {timezone:string;source:TimetableSource;sourceFingerprint:string;acknowledgedUnplanned:boolean;windows:TimetableWindow[]}
export type TimetableContext={canManage:false}|{canManage:true;eventStatus:string;headVersion:number;publishedVersion:number|null;revision:TimetableRevision|null;
 currentSource:TimetableSource;reviewFingerprint:string;sourceChanged:boolean;tasks:{taskId:string;label:string;status:string;dueAt:string|null;assigneeName:string|null;planned:boolean}[];
 taskNextOffset:number|null;history:TimetableHistory[];historyNextOffset:number|null;asOf:string};
export interface TaskTimetable {taskId:string;label:string;publishedWindow:{version:number;publishedAt:string;timezone:string;startsAt:string;endsAt:string}|null}
