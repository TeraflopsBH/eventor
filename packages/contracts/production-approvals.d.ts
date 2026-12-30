import type {ProductionPlanContext,ProductionDependencyDocument,ProductionDependencyAnalysis} from './production-dependencies.js';
export type ProductionApprovalPlan=Extract<ProductionPlanContext,{canManage:true}>;
export interface ProductionApprovalSubject {revision:ProductionApprovalPlan['revision'];planningFormat:1|2;dependencyDocument:ProductionDependencyDocument;analysis:ProductionDependencyAnalysis|null;analysisUnavailable:'unsupported_legacy_window'|null}
export interface ProductionApprovalPolicyInput {expectedVersion:number;enabled:boolean;reviewerMembershipIds:string[];quorum:number}
export interface ProductionApprovalPolicyCommand {commandId:string;input:ProductionApprovalPolicyInput&{reviewFingerprint:string;reviewed:true;reason:string}}
export interface ProductionApprovalPolicyDocument {target:'production_plan.publish';enabled:boolean;reviewers:{membershipId:string;name:string}[];quorum:number;separation:'submitter_and_executor'}
export interface ProductionApprovalPolicyPreview {eventId:string;version:number;document:ProductionApprovalPolicyDocument;reviewFingerprint:string}
export interface ProductionApprovalPolicy {eventId:string;title:string;timezoneName:string;eventStatus:string;version:number;enabled:boolean;document:ProductionApprovalPolicyDocument|null;canConfigure:boolean;canEnable:boolean;history:{version:number;document:ProductionApprovalPolicyDocument;reason:string;recordedAt:string;recordedByName:string}[];nextOffset:number|null;asOf:string}
export type ProductionApprovalDecision='approve'|'reject'|'return'|'withdraw';
export type ProductionApprovalStage='submitted'|'under_review'|'approved'|'rejected'|'returned'|'withdrawn'|'executed';
export type ProductionApprovalStatus=ProductionApprovalStage|'event_closed'|'policy_changed'|'subject_changed'|'expired'|'reviewers_changed';
export interface ProductionApprovalReviewed {expectedVersion:number;reviewed:true;reason:string}
export interface ProductionApprovalInputs {submit:ProductionApprovalReviewed&{expectedPolicyVersion:number;expectedPlanVersion:number;sourceFingerprint:string;validUntil:string};decide:ProductionApprovalReviewed&{decision:ProductionApprovalDecision};withdraw:ProductionApprovalReviewed;execute:ProductionApprovalReviewed}
export type ProductionApprovalAction=keyof ProductionApprovalInputs;
export type ProductionApprovalCommand<A extends ProductionApprovalAction=ProductionApprovalAction>=A extends ProductionApprovalAction?{commandId:string;action:A;input:ProductionApprovalInputs[A]}:never;
export interface ProductionApprovalNativeReceipt {commandId:string;eventId:string;version:number;stage:'published';recordedAt:string;recordedByName:string;sourceFingerprint:string}
export interface ProductionApprovalReceipt {commandId:string;kind:'policy'|'request';eventId:string;approvalId?:string;version:number;enabled?:boolean;stage?:ProductionApprovalStage;recordedAt:string;recordedByName:string;nativeReceipt?:ProductionApprovalNativeReceipt|null}
export interface ProductionApprovalVote {membershipId:string;name:string;recordedAt:string;commandId:string;decision:ProductionApprovalDecision}
export interface ProductionApprovalSummary {approvalId:string;version:number;policyVersion:number;planVersion:number;sourceFingerprint:string;proposerMembershipId:string;proposerName:string;validUntil:string;stage:ProductionApprovalStage;status:ProductionApprovalStatus;quorum:number;currentApprovalCount:number;canDecide:boolean;canExecute:boolean;canWithdraw:boolean;recordedAt:string;recordedByName:string}
export interface ProductionApprovalDetails extends ProductionApprovalSummary {policyDocument:ProductionApprovalPolicyDocument;votes:ProductionApprovalVote[];reason:string;nativeReceipt:ProductionApprovalNativeReceipt|null;subject:ProductionApprovalSubject;history:{version:number;action:ProductionApprovalAction;stage:ProductionApprovalStage;reason:string;recordedAt:string;recordedByName:string;votes:ProductionApprovalVote[];nativeReceipt:ProductionApprovalNativeReceipt|null}[];nextOffset:number|null;asOf:string}
export interface ProductionApprovalWorkspace {openRequest:ProductionApprovalSummary|null;policy:ProductionApprovalPolicy;plan:ProductionApprovalPlan;requests:ProductionApprovalSummary[];nextOffset:number|null;asOf:string}
export interface ProductionApprovalEvents {events:{eventId:string;title:string;status:string}[];nextOffset:number|null}
