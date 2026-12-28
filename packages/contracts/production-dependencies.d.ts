import type {TimetableContext,TimetableInputMap,TimetableSource,TimetableWindow} from './production-timetable.js';
export interface ProductionDependencyLink {id:string;predecessorTaskId:string;successorTaskId:string;kind:'finish_start'|'start_start'|'finish_finish';lagSeconds:number}
export interface ProductionDependencyDocument {schemaVersion:1;links:ProductionDependencyLink[]}
export type ProductionDependencyDiagnostic={code:'cycle';blockedTaskIds:string[]}|{code:'temporal_conflict';linkId:string;predecessorTaskId:string;successorTaskId:string;requiredShiftMicroseconds:string}|{code:'range_exceeded'};
export interface ProductionDependencyAnalysis {
 document:ProductionDependencyDocument;acyclic:boolean;feasible:boolean;diagnostics:ProductionDependencyDiagnostic[];
 nodes:{taskId:string;earliestStartsAt:string;earliestEndsAt:string;latestStartsAt:string;slackMicroseconds:string;critical:boolean}[];
 advisoryChanges:{taskId:string;beforeStartsAt:string;beforeEndsAt:string;suggestedStartsAt:string;suggestedEndsAt:string}[];
 horizonEndsAt:string|null;
 assumptions:{releaseInstants:'explicit_window_starts';durations:'explicit_elapsed_windows';lags:'elapsed_absolute_seconds';horizon:'latest_earliest_proposed_end';resourceOrCalendarConstraints:false};
}
export type ProductionPlanContext={canManage:false}|(Extract<TimetableContext,{canManage:true}>&{
 planningFormat:1|2;dependencyDocument:ProductionDependencyDocument;analysis:ProductionDependencyAnalysis|null;analysisUnavailable:'unsupported_legacy_window'|null;
});
export interface ProductionPlanPreviewInput {expectedVersion:number;windows:TimetableWindow[];dependencyDocument:ProductionDependencyDocument}
export interface ProductionPlanPreview extends ProductionPlanPreviewInput {analysis:ProductionDependencyAnalysis;source:TimetableSource;fingerprint:string;asOf:string}
export interface ProductionPlanInputMap {save:TimetableInputMap['save']&{dependencyDocument:ProductionDependencyDocument};review:TimetableInputMap['review'];publish:TimetableInputMap['publish']}
export type ProductionPlanCommand<A extends keyof ProductionPlanInputMap=keyof ProductionPlanInputMap>=A extends keyof ProductionPlanInputMap?{commandId:string;action:A;input:ProductionPlanInputMap[A]}:never;
