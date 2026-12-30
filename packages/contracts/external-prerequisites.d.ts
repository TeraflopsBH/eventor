/** ADR0096: staff-recorded coordination, never external clearance. */
export interface ExternalReviewed {expectedVersion:number;reviewed:true;reason:string}
export interface ExternalConfiguration {title:string;authorityLabel:string;dueAt:string|null;required:boolean}
export interface ExternalCurrent extends ExternalReviewed {expectedModuleVersion:number;sourceFingerprint:string}
export interface ExternalInputs {
 create:ExternalReviewed&ExternalConfiguration&{expectedModuleVersion:number};
 edit:ExternalCurrent&ExternalConfiguration;
 request:ExternalCurrent&{requestedAt:string;note:string;reference:string|null};
 schedule:ExternalCurrent&{scheduledAt:string;note:string;reference:string|null};
 complete:ExternalCurrent&{confirmedAt:string;confirmationNote:string;reference:string|null};
 block:ExternalCurrent;not_required:ExternalCurrent;cancel:ExternalCurrent;retire:ExternalCurrent;
}
export type ExternalAction=keyof ExternalInputs;
export type ExternalCommand<A extends ExternalAction=ExternalAction>=A extends ExternalAction?{commandId:string;action:A;input:ExternalInputs[A]}:never;
export interface ExternalModuleCommand {commandId:string;input:ExternalReviewed&{sourceFingerprint:string;enabled:boolean}}
export type ExternalStatus='not_started'|'submitted'|'scheduled'|'completed'|'not_required'|'blocked'|'cancelled';
export interface ExternalModule {eventId:string;title:string;eventStatus:string;timezoneName:string;version:number;enabled:boolean;reviewed:boolean;sourceChanged:boolean;sourceFingerprint:string;canEnable:boolean;history:{version:number;enabled:boolean;reason:string;recordedAt:string;recordedByName:string}[];nextOffset:number|null;asOf:string}
export interface ExternalFacts {schemaVersion:1;kind:'external_coordination';epoch:number;required:boolean;requestedAt:string|null;scheduledAt:string|null;confirmedAt:string|null;note:string|null;reference:string|null}
export interface ExternalSummary {prerequisiteId:string;legacy:false;version:number;moduleVersion:number;title:string;authorityLabel:string;dueAt:string|null;required:boolean;status:ExternalStatus;retired:boolean;sourceChanged:boolean;sourceFingerprint:string;recordedAt:string;recordedByName:string}
export interface ExternalLegacy {prerequisiteId:string;legacy:true;title:string;authorityLabel:string|null;dueAt:string|null;status:ExternalStatus}
export interface ExternalHistory {version:number;action:ExternalAction;reason:string;recordedAt:string;recordedByName:string;title:string;authorityLabel:string;dueAt:string|null;status:ExternalStatus;retired:boolean;facts:ExternalFacts}
export type ExternalDetail=(ExternalSummary&{facts:ExternalFacts;reason:string;history:ExternalHistory[];nextOffset:number|null;asOf:string})|(ExternalLegacy&{attribution:'legacy_current_names_only';referencesWithheld:true;history:{status:ExternalStatus;previousStatus:ExternalStatus|null;recordedAt:string;currentRecorderName:string|null}[];nextOffset:number|null;asOf:string});
export interface ExternalWorkspace {module:ExternalModule;records:ExternalSummary[];legacyRecords:ExternalLegacy[];nextOffset:number|null;legacyNextOffset:number|null;summary:{activeCount:number;requiredCount:number;recordedStatusCounts:Partial<Record<ExternalStatus,number>>};asOf:string}
export interface ExternalReceipt {commandId:string;kind:'module'|'prerequisite';eventId:string;prerequisiteId?:string;version:number;enabled?:boolean;status?:ExternalStatus;retired?:boolean;recordedAt:string;recordedByName:string}
export interface ExternalEvents {events:{eventId:string;title:string;status:string}[];nextOffset:number|null}
