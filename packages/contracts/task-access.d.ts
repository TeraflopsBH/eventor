import type {ChecklistTask,ChecklistMember} from './event-checklist.js';
export type TaskAccessAction='grant'|'revoke';
export interface TaskAccessInputMap {
 grant:{membershipId:string;expectedRevision:number;expiresAt:string|null;reason:string};
 revoke:{grantId:string;expectedRevision:number;reason:string};
}
export type TaskAccessRequest<A extends TaskAccessAction=TaskAccessAction>=A extends TaskAccessAction?{action:A;input:TaskAccessInputMap[A]}:never;
export type TaskAccessCommand<A extends TaskAccessAction=TaskAccessAction>=A extends TaskAccessAction?TaskAccessRequest<A>&{commandId:string;reviewFingerprint:string}:never;
export interface TaskAccessReceipt {
 commandId:string;action:TaskAccessAction;eventId:string;taskId:string;grantId:string;roleId:string;membershipId:string;
 displayNameSnapshot:string;issuedByMembershipId:string;createdAt:string;expiresAt:string|null;revokedAt:string|null;
 recordedAt:string;recordedByName:string;reason:string;
}
export type TaskAccessSource=TaskAccessReceipt&{state:'active'|'expired'|'revoked';revokedByName:string|null;revocationReason:string|null};
export type TaskAccessContext={canManage:false}|{canManage:true;eventStatus:string;task:ChecklistTask;ceilingExpiresAt:string|null;members:ChecklistMember[];
 memberNextOffset:number|null;sources:TaskAccessSource[];sourceNextOffset:number|null;asOf:string};
export interface TaskAccessReview {
 reviewFingerprint:string;
 proposal:{action:TaskAccessAction;eventId:string;task:ChecklistTask;input:TaskAccessInputMap[TaskAccessAction];
 authority:{ceilingExpiresAt:string|null;sources:{permission:string;grantId:string;roleId:string;expiresAt:string|null}[]};
 source:TaskAccessSource|null;recipient:{membershipId:string;displayName:string;status:string;userStatus:string};
 expiresAt:string|null;hasOtherTaskAccess:boolean};
}
