import type {
  AuditEntry,
  ClaimRecord,
  ClubConfig,
  EventBudget,
  KmsEnvelopeAdapter,
  NotificationEvent,
  PayoutVaultEncryptedRecord,
  SpendReport,
} from '@club-treasury/shared';

export interface TreasuryStore {
  mode: 'local' | 'aws';
  kmsAdapter: KmsEnvelopeAdapter;

  getClubConfig(clubId: string): Promise<ClubConfig>;
  updateClubConfig(config: ClubConfig): Promise<void>;

  listEvents(clubId: string): Promise<EventBudget[]>;
  getEvent(clubId: string, eventId: string): Promise<EventBudget | null>;
  saveEvent(event: EventBudget): Promise<void>;

  isReceiptSha256Duplicate(clubId: string, sha256: string): Promise<boolean>;
  putReceiptObject(key: string, bytes: Buffer, mimeType: string): Promise<void>;
  getReceiptObject(key: string): Promise<{ bytes: Buffer; mimeType: string } | null>;
  createPresignedPutUrl(params: {
    key: string;
    mimeType: string;
    sizeBytes: number;
  }): Promise<{ uploadUrl: string; expiresInSeconds: number }>;
  createPresignedGetUrl(key: string, expiresInSeconds?: number): Promise<string>;

  /**
   * Atomically reserve event pendingAmount, insert receipt SHA-256 guard,
   * create claim item, and append initial audit entry.
   */
  createClaimTransaction(params: {
    claim: ClaimRecord;
    event: EventBudget;
    allowOverBudgetEscalation: boolean;
    auditEntry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void>;

  listClaims(clubId: string, filter?: {
    status?: string;
    submitterId?: string;
    eventId?: string;
  }): Promise<ClaimRecord[]>;
  getClaim(clubId: string, claimId: string): Promise<ClaimRecord | null>;
  saveClaim(claim: ClaimRecord): Promise<void>;

  /**
   * Atomically update event pending/approved totals & claim state on final approval/rejection.
   */
  finalizeClaimBudgetTransaction(params: {
    claim: ClaimRecord;
    event: EventBudget;
    outcome: 'APPROVED' | 'REJECTED';
    auditEntry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void>;

  /**
   * Atomically update event reimbursedAmount & claim settled fields on offline payout recording.
   */
  recordPayoutTransaction(params: {
    claim: ClaimRecord;
    event: EventBudget;
    auditEntry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void>;

  getPayoutVault(userId: string): Promise<PayoutVaultEncryptedRecord | null>;
  savePayoutVault(record: PayoutVaultEncryptedRecord): Promise<void>;

  appendAuditEntry(params: {
    clubId: string;
    entry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void>;
  listAuditEntries(clubId: string, eventId?: string): Promise<AuditEntry[]>;

  writeAnalyticsApprovedClaimPartition(claim: ClaimRecord): Promise<string>;
  saveSpendReport(report: SpendReport, csvContent: string): Promise<void>;
  listSpendReports(clubId: string, eventId?: string): Promise<SpendReport[]>;

  emitNotification(notification: Omit<NotificationEvent, 'id' | 'createdAt'>): Promise<NotificationEvent>;
  listNotifications(): Promise<NotificationEvent[]>;

  startApprovalWorkflow(claim: ClaimRecord): Promise<string>;
  resumeApprovalWorkflow(params: {
    taskToken: string;
    payload: Record<string, unknown>;
  }): Promise<void>;
  triggerSlaReminderScan?(clubId: string): Promise<number>;
  resetDemoData?(): Promise<void>;
}
