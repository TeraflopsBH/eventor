import type {ChecklistTask} from './event-checklist.js';
export type ReadinessSource=Omit<ChecklistTask,'evidenceNote'>;
export type ReadinessStage='configured'|'submitted'|'verified'|'rejected'|'withdrawn'|'retired';
export type ReadinessStatus=ReadinessStage|'ready'|'expired'|'source_changed';
export interface ReadinessConfiguration {title:string;taskId:string;verifierMembershipId:string;required:boolean;independent:boolean;evidenceRequired:boolean}
export interface ReadinessSubmission {version:number;submittedAt:string;submittedByMembershipId:string;submittedByName:string;evidenceNote:string|null}
export interface ReadinessVerification {submissionVersion:number;verifiedAt:string;verifiedByMembershipId:string;verifiedByName:string;validUntil:string}
export interface ReadinessInputs {
 configure:ReadinessConfiguration&{expectedVersion:number;expectedTaskRevision:number;reason:string};
 submit:{expectedVersion:number;expectedTaskRevision:number;evidenceNote:string|null;reason:string};
 verify:{expectedVersion:number;validUntil:string;reason:string};
 reject:{expectedVersion:number;reason:string};withdraw:{expectedVersion:number;reason:string};retire:{expectedVersion:number;reason:string};
}
export type ReadinessAction=keyof ReadinessInputs;
export type ReadinessCommand<A extends ReadinessAction=ReadinessAction>=A extends ReadinessAction?{commandId:string;action:A;input:ReadinessInputs[A]}:never;
export interface ReadinessReceipt {commandId:string;eventId:string;requirementId:string;version:number;stage:ReadinessStage;recordedAt:string;recordedByName:string}
export interface ReadinessSummaryItem {requirementId:string;version:number;stage:ReadinessStage;status:ReadinessStatus;configuration:ReadinessConfiguration;verifierName:string;taskId:string;taskLabel:string;dueAt:string|null;validUntil:string|null;identityChanged:boolean;sourceChanged:boolean;recordedAt:string;recordedByName:string|null}
export interface ReadinessHistory {version:number;action:ReadinessAction;stage:ReadinessStage;reason:string;recordedAt:string;recordedByName:string;submission:ReadinessSubmission|null;verification:ReadinessVerification|null}
export interface ReadinessDetails {requirementId:string;version:number;stage:ReadinessStage;status:ReadinessStatus;configuration:ReadinessConfiguration;verifierName:string;epoch:number;source:ReadinessSource|null;currentSource:ReadinessSource;identityChanged:boolean;sourceChanged:boolean;submission:ReadinessSubmission|null;verification:ReadinessVerification|null;reason:string|null;recordedAt:string;recordedByName:string|null;canManage:boolean;canSubmit:boolean;canReview:boolean;canWithdraw:boolean;history:ReadinessHistory[];nextOffset:number|null;asOf:string}
export interface ReadinessWorkspace {eventId:string;title:string;timezoneName:string;eventStatus:string;canManage:boolean;readOnly:boolean;checks:ReadinessSummaryItem[];nextOffset:number|null;summary:{requiredCount:number;readyCount:number;status:'not_configured'|'declared_checks_ready'|'attention_required'}|null;asOf:string}
export interface ReadinessEvents {events:{eventId:string;title:string;status:string}[];nextOffset:number|null}
