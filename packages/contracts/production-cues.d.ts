import type {TimetableSource,TimetableWindow} from './production-timetable.js';
export type CueKind='rehearsal'|'briefing'|'transition'|'break'|'technical_setup'|'teardown';
export interface ProductionCue {taskId:string;sessionId:string|null;kind:CueKind;instruction:string}
export interface RunSheetSource {timetableVersion:number;timetableFingerprint:string;source:TimetableSource;windows:TimetableWindow[]}
export type RunSheetAction='save'|'review'|'publish'|'start'|'hold'|'complete'|'skip';
export interface RunSheetInputs {
 save:{expectedVersion:number;timetableVersion:number;cues:ProductionCue[];reason:string};
 review:{expectedVersion:number;sourceFingerprint:string;reason:string};publish:{expectedVersion:number;sourceFingerprint:string;reason:string};
 start:CueActualInput;hold:CueActualInput;complete:CueActualInput;skip:CueActualInput;
}
export interface CueActualInput {publicationVersion:number;taskId:string;expectedActualRevision:number;reason:string}
export type RunSheetCommand<A extends RunSheetAction=RunSheetAction>=A extends RunSheetAction?{commandId:string;action:A;input:RunSheetInputs[A]}:never;
export interface RunSheetReceipt {commandId:string;eventId:string;version:number;stage:'draft'|'reviewed'|'published';recordedAt:string;recordedByName:string;sourceFingerprint:string}
export interface CueActualReceipt {commandId:string;eventId:string;taskId:string;revision:number;publicationVersion:number;status:'started'|'held'|'completed'|'skipped';startedAt:string|null;recordedAt:string;recordedByName:string}
export type ProductionCueReceipt=RunSheetReceipt|CueActualReceipt;
export interface RunSheetRevision {version:number;stage:RunSheetReceipt['stage'];timetableVersion:number;cues:ProductionCue[];source:RunSheetSource;sourceFingerprint:string;recordedAt:string;recordedByName:string;reason:string}
export interface RunSheetHistory {version:number;stage:RunSheetReceipt['stage'];recordedAt:string;recordedByName:string;reason:string;superseded:boolean}
export type RunSheetContext={canManage:false}|{canManage:true;headVersion:number;publishedVersion:number|null;eventStatus:string;currentTimetable:RunSheetSource|null;currentSourceValid:boolean;
 revision:RunSheetRevision|null;sourceChanged:boolean;actuals:CueActualReceipt[];history:RunSheetHistory[];historyNextOffset:number|null;asOf:string};
export interface CueActualHistory {taskId:string;history:{receipt:CueActualReceipt;action:'start'|'hold'|'complete'|'skip';reason:string}[];nextOffset:number|null}
