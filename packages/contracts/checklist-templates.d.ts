export interface ChecklistTemplateItem {itemId:string;label:string;dueOffsetSeconds:number|null}
export interface ChecklistTemplateDocument {title:string;items:ChecklistTemplateItem[]}
export type ChecklistTemplateStage='draft'|'published'|'retired';
export type ChecklistTemplateAction='save'|'publish'|'retire';
export interface ChecklistTemplateInputs {
 save:{expectedVersion:number;document:ChecklistTemplateDocument;reason:string};
 publish:{expectedVersion:number;reviewFingerprint:string;reviewed:true;reason:string};
 retire:{expectedVersion:number;reviewed:true;reason:string};
}
export type ChecklistTemplateCommand<A extends ChecklistTemplateAction=ChecklistTemplateAction>=A extends ChecklistTemplateAction?{commandId:string;action:A;input:ChecklistTemplateInputs[A]}:never;
export interface ChecklistTemplateReceipt {commandId:string;templateId:string;version:number;stage:ChecklistTemplateStage;recordedAt:string;recordedByName:string}
export interface ChecklistTemplateHistory extends ChecklistTemplateReceipt {action:ChecklistTemplateAction;reason:string;document:ChecklistTemplateDocument}
export interface ChecklistTemplateDetail {templateId:string;headVersion:number;stage:ChecklistTemplateStage;document:ChecklistTemplateDocument;publishedVersion:number|null;publishedDocument:ChecklistTemplateDocument|null;history:ChecklistTemplateHistory[];nextOffset:number|null;reviewFingerprint:string|null;canPublish:boolean;canEdit:boolean;canRetire:boolean;asOf:string}
export interface ChecklistTemplateList {templates:(ChecklistTemplateReceipt&{title:string;itemCount:number})[];nextOffset:number|null;asOf:string}
export interface EventChecklistTemplate {templateId:string;templateHeadVersion:number;publicationVersion:number;title:string;itemCount:number;recordedAt:string;recordedByName:string}
export interface EventChecklistTemplateList {templates:EventChecklistTemplate[];nextOffset:number|null;asOf:string}
export interface ChecklistTemplateTarget {eventId:string;currentRevision:number;detailsRevision:number;title:string;status:string;timezone:string;schedule:{id:string;startsAt:string;endsAt:string}}
export interface ResolvedChecklistTemplateItem extends ChecklistTemplateItem {dueAt:string|null}
export interface ChecklistTemplateApplicationPreview {eventId:string;templateId:string;templateHeadVersion:number;publicationVersion:number;document:ChecklistTemplateDocument;source:ChecklistTemplateTarget;sourceFingerprint:string;existingTaskCount:number;items:ResolvedChecklistTemplateItem[];previousApplicationCount:number;alreadyApplied:boolean;reviewFingerprint:string;asOf:string}
export interface ChecklistTemplateApplicationInput {expectedTemplateVersion:number;publicationVersion:number;sourceFingerprint:string;reviewFingerprint:string;reviewed:true;acknowledgedNewTasks:true;reason:string}
export interface ChecklistTemplateApplicationCommand {commandId:string;input:ChecklistTemplateApplicationInput}
export interface ChecklistTemplateApplicationReceipt {commandId:string;applicationId:string;eventId:string;templateId:string;publicationVersion:number;recordedAt:string;recordedByName:string;tasks:{itemId:string;taskId:string;commandId:string}[]}
export interface ChecklistTemplateApplicationList {applications:ChecklistTemplateApplicationReceipt[];nextOffset:number|null;asOf:string}
export interface ChecklistTemplateApplicationDetail {receipt:ChecklistTemplateApplicationReceipt;document:ChecklistTemplateDocument;source:ChecklistTemplateTarget;items:ResolvedChecklistTemplateItem[];reason:string;asOf:string}
