export type AdmissionPurpose='pass_issuer'|'gate_operator';
export interface AdmissionPurposeAssignment {purposeId:string;purpose:AdmissionPurpose;actions:string[];expiresAt:string;membershipId?:string;name?:string;revoked?:boolean}
export interface AdmissionStation {stationId:string;name:string;revision:number;enabled:boolean;opensAt:string;closesAt:string;validationLimitPerMinute:number;operatorPurposeIds:string[];activeLeaseIds:string[]}
export interface AdmissionDevice {deviceId:string;stationId:string;label:string;expiresAt:string;revoked:boolean;thisDevice:boolean;previousLeaseId:string|null;ownLease:{leaseId:string;expiresAt:string;purposeId:string}|null}
export interface AdmissionGuest {participationId:string;name:string|null;status:string;activeCredentialId:string|null;credentialKind:string|null;supportedCredential:boolean;expiresAt:string|null}
export interface AdmissionWorkspace {history:AdmissionReceipt[];supervisor:boolean;canAssignIssuer:boolean;ownPurposes:AdmissionPurposeAssignment[];purposes:AdmissionPurposeAssignment[];members:{membershipId:string;name:string;canIssue:boolean}[];stations:AdmissionStation[];devices:AdmissionDevice[];guests:AdmissionGuest[];nextGuestOffset:number|null;session:{sessionId:string;title:string;startsAt:string;endsAt:string;timezoneName:string};serverTime:string;privacyResetSeconds:30}
export interface AdmissionCommandDetails {
 'purpose.assign':{membershipId:string;purpose:AdmissionPurpose;actions:string[];expiresAt:string};
 'purpose.revoke':{purposeId:string;reason:string};
 'station.configure':{stationId:string|null;expectedRevision:number;name:string;opensAt:string;closesAt:string;validationLimitPerMinute:number;operatorPurposeIds:string[];acknowledgedLeaseIds:string[];reason:string;enabled:boolean;confirmed:true};
 'device.enroll':{stationId:string;expectedRevision:number;label:string;expiresAt:string;confirmed:true};
 'device.revoke':{deviceId:string;reason:string;confirmed:true};
 'lease.open':{stationId:string;deviceId:string;purposeId:string;expectedPreviousLeaseId:string|null;durationSeconds:number};
 'lease.end':{leaseId:string};
 'pass.issue':{purposeId:string;participationId:string;expectedCredentialId:null;validFrom:string;expiresAt:string;reason:string;confirmed:true};
 'pass.replace':{purposeId:string;participationId:string;expectedCredentialId:string;validFrom:string;expiresAt:string;reason:string;confirmed:true};
 'pass.revoke':{purposeId:string;participationId:string;expectedCredentialId:string;reason:string;confirmed:true};
 'gate.arrive':{leaseId:string;reviewId:string;confirmed:true};
}
export type AdmissionAction=keyof AdmissionCommandDetails;
export interface AdmissionReceipt {commandId:string;action:AdmissionAction;eventId:string;sessionId:string|null;recordedAt:string;purposeId?:string;stationId?:string;revision?:number;deviceId?:string;leaseId?:string;expiresAt?:string|null;credentialId?:string|null;previousCredentialId?:string|null;participationId?:string;attemptId?:string;attendanceId?:string|null;disposition?:'accepted'|'duplicate';firstArrivedAt?:string|null}
export interface AdmissionCommandResponse {data:AdmissionReceipt;oneShotCredential:string|null;oneShotUnavailable:boolean}
export interface AdmissionValidation {outcome:'ready'|'duplicate'|'invalid';reviewId:string|null;expiresAt:string;guestName:string|null;firstArrivedAt:string|null}

export interface AdmissionMonitor {definition:'initial-arrivals-v1';arrivalTotalAvailable:boolean;cursor:string;asOf:string;changed:boolean;resetRequired:boolean;session:AdmissionWorkspace['session'];counts:{eligible:number;everArrived:number|null;duplicateValidations:number;duplicateAttempts:number;invalidAttempts:number;rejectedAttempts:number;otherAttendanceRecords:number};stations:{stationId:string;name:string;revision:number;enabled:boolean;opensAt:string;closesAt:string;recordedDevices:number;recordedLeaseWindows:number}[];stationsTruncated:boolean}
