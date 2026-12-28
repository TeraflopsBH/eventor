export type ChecklistAction='create'|'update'|'cancel'|'acknowledge'|'start'|'block'|'resume'|'complete';
export type ChecklistStatus='not_started'|'in_progress'|'blocked'|'completed'|'cancelled';
export interface ChecklistEdit {label:string;dueAt:string|null;assigneeMembershipId:string|null;reason:string}
export interface ChecklistVersion {expectedRevision:number;reason:string}
export interface ChecklistDetails {
 create:ChecklistEdit;
 update:ChecklistEdit&ChecklistVersion&{acknowledgedReassignment:boolean};
 cancel:ChecklistVersion;
 acknowledge:ChecklistVersion;
 start:ChecklistVersion&{evidenceNote:string|null};
 block:ChecklistVersion&{evidenceNote:string|null};
 resume:ChecklistVersion&{evidenceNote:string|null};
 complete:ChecklistVersion&{evidenceNote:string|null};
}
export type ChecklistCommand<A extends ChecklistAction=ChecklistAction> = A extends ChecklistAction
 ? {commandId:string;action:A;taskId:A extends 'create'?null:string;details:ChecklistDetails[A]}:never;
export interface ChecklistTask {
 taskId:string;eventId:string;taskCode:string;label:string;dueAt:string|null;status:ChecklistStatus;
 assigneeMembershipId:string|null;assigneeName:string|null;revision:number;assignmentEpoch:string;
 acknowledgedByMembershipId:string|null;acknowledgedAt:string|null;startedAt:string|null;completedAt:string|null;evidenceNote:string|null;
}
export interface ChecklistReceipt {
 commandId:string;action:ChecklistAction;eventId:string;taskId:string;revision:number;status:ChecklistStatus;
 recordedAt:string;recordedByName:string;assignmentChanged:boolean;
}
export interface ChecklistHistory {revision:number;action:ChecklistAction;reason:string;snapshot:ChecklistTask;recordedAt:string;recordedByName:string}
export interface ChecklistWorkspace {
 eventId:string;title:string;timezoneName:string;eventStatus:string;canAssign:boolean;readOnly:boolean;asOf:string;
 tasks:ChecklistTask[];nextOffset:number|null;hasOtherResponsibilities:boolean;
}
export interface ChecklistTaskDetails {task:ChecklistTask;history:ChecklistHistory[];nextOffset:number|null;canAssign:boolean;canPerform:boolean}
export interface ChecklistEvent {eventId:string;title:string;status:string}
export interface ChecklistMember {membershipId:string;displayName:string}
