import type {ChecklistTask} from './event-checklist.js';
import type {TimetableWindow,TimetablePlacedTask} from './production-timetable.js';
import type {ProductionDependencyDocument} from './production-dependencies.js';
import type {ProductionCue,CueActualReceipt} from './production-cues.js';
import type {OperationalIssueSource,OperationalIssueSummary} from './operational-issues.js';
export interface HandoverItem {itemId:string;label:string;state:'open'|'addressed';note:string|null}
export type HandoverStage='offered'|'accepted'|'declined'|'withdrawn';
export type HandoverAction='offer'|'accept'|'decline'|'withdraw';
export type HandoverTask=Omit<ChecklistTask,'evidenceNote'>;
export interface HandoverActual extends CueActualReceipt {taskLabel:string|null;currentPublication:boolean;inCurrentCueList:boolean}
export interface HandoverCue extends ProductionCue {publicationVersion:number;taskLabel:string|null;actual:HandoverActual|null;status:'pending'|'started'|'held'|'completed'|'skipped'}
export interface HandoverPlan {headVersion:number;headStage:'draft'|'reviewed'|'published'|null;published:null|{version:number;planningFormat:1|2;sourceFingerprint:string;windows:TimetableWindow[];placedTasks:TimetablePlacedTask[];dependencyDocument:ProductionDependencyDocument;sourceChanged:boolean;currentStructureFingerprint:string;recordedAt:string;recordedByName:string}}
export interface HandoverRunSheet {headVersion:number;headStage:'draft'|'reviewed'|'published'|null;published:null|{version:number;timetableVersion:number;sourceFingerprint:string;sourceChanged:boolean;currentStructureFingerprint:string;recordedAt:string;recordedByName:string}}
export interface HandoverCounts {tasks:number;openTasks:number;cues:number;openCues:number;actuals:number;earlierOpenActuals:number;issues:number;openIssues:number}
export interface HandoverSourceHeader {schemaVersion:1;scope:'internal_handover_v1';event:OperationalIssueSource&{timezone:string};plan:HandoverPlan;runSheet:HandoverRunSheet;counts:HandoverCounts}
export interface HandoverSourceItems {tasks:HandoverTask;cues:HandoverCue;actuals:HandoverActual;issues:OperationalIssueSummary}
export type HandoverSection=keyof HandoverSourceItems;
export type HandoverSourcePage<S extends HandoverSection=HandoverSection>=S extends HandoverSection?HandoverSourceHeader&{sourceFingerprint:string;section:S;items:HandoverSourceItems[S][];total:number;offset:number;nextOffset:number|null}:never;
export interface HandoverDraft {expectedVersion:number;incomingMembershipId:string;items:HandoverItem[]}
export interface HandoverDocument extends HandoverDraft {organizationId:string;eventId:string;outgoingMembershipId:string;outgoingName:string;incomingName:string;sourceFingerprint:string}
export interface HandoverPreview {eventId:string;headVersion:number;document:HandoverDocument;reviewFingerprint:string;source:HandoverSourcePage;openChecklistCount:number;asOf:string}
export interface HandoverReviewed {expectedVersion:number;sourceFingerprint:string;reviewed:true;reason:string}
export interface HandoverInputs {
 offer:HandoverDraft&HandoverReviewed&{reviewFingerprint:string;acknowledgedOutstanding:true};
 accept:HandoverReviewed&{reviewFingerprint:string;acknowledgedOutstanding:true};
 decline:HandoverReviewed;withdraw:HandoverReviewed;
}
export type HandoverCommand<A extends HandoverAction=HandoverAction>=A extends HandoverAction?{commandId:string;action:A;input:HandoverInputs[A]}:never;
export interface HandoverReceipt {commandId:string;eventId:string;handoverId:string;version:number;offerVersion:number;stage:HandoverStage;outgoingMembershipId:string;incomingMembershipId:string;sourceFingerprint:string;recordedAt:string;recordedByName:string}
export type HandoverSummary=Omit<HandoverReceipt,'commandId'|'eventId'>&{outgoingName:string;incomingName:string};
export interface HandoverHistory extends HandoverSummary {action:HandoverAction;reason:string}
export interface HandoverDetail extends HandoverSummary {items:HandoverItem[];openChecklistCount:number;source:HandoverSourcePage;sourceChanged:boolean;currentSourceFingerprint:string|null;currentSourceUnavailable:'source_limit'|null;participantsQualified:boolean;canAccept:boolean;canDecline:boolean;canWithdraw:boolean;acceptFingerprint:string|null;history:HandoverHistory[];asOf:string}
export interface HandoverWorkspace {eventId:string;title:string;timezone:string;eventStatus:string;headVersion:number;readOnly:boolean;canOffer:boolean;openOffer:HandoverSummary|null;handovers:HandoverSummary[];nextOffset:number|null;asOf:string}
export interface HandoverMemberPage {members:{membershipId:string;displayName:string}[];nextOffset:number|null;asOf:string}
export interface HandoverEvents {events:{eventId:string;title:string;status:string}[];nextOffset:number|null}
