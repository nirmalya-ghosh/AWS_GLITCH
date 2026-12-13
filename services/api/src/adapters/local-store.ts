import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  calculateEventBudgetMetrics,
  computeSlaDeadline,
  createAuditEntry,
  createLocalKmsAdapter,
  evaluateClaimPolicy,
  type AuditEntry,
  type ClaimRecord,
  type ClubConfig,
  type EventBudget,
  type NotificationEvent,
  type PayoutVaultEncryptedRecord,
  type SpendReport,
} from '@club-treasury/shared';
import { analyzeReceiptWithBedrock } from '../lib/bedrock.js';
import { HttpError } from '../lib/auth.js';
import { buildSeedSnapshot, type LocalDbSnapshot } from '../lib/seed.js';
import type { TreasuryStore } from '../lib/store.js';

export class LocalTreasuryStore implements TreasuryStore {
  public readonly mode = 'local' as const;
  public readonly kmsAdapter = createLocalKmsAdapter();

  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly receiptsDir: string;
  private readonly analyticsDir: string;
  private readonly baseUrl: string;
  private db!: LocalDbSnapshot;
  private readyPromise: Promise<void>;

  constructor(options?: { dataDir?: string; baseUrl?: string }) {
    this.dataDir = options?.dataDir ?? process.env.LOCAL_DATA_DIR ?? join(process.cwd(), '.local-data');
    this.dbPath = join(this.dataDir, 'treasury-db.json');
    this.receiptsDir = join(this.dataDir, 'receipts');
    this.analyticsDir = join(this.dataDir, 'analytics');
    this.baseUrl = options?.baseUrl ?? `http://localhost:${process.env.API_PORT ?? '4000'}`;
    this.readyPromise = this.init();
  }

  private async init(): Promise<void> {
    mkdirSync(this.receiptsDir, { recursive: true });
    mkdirSync(this.analyticsDir, { recursive: true });

    if (existsSync(this.dbPath)) {
      this.db = JSON.parse(readFileSync(this.dbPath, 'utf8')) as LocalDbSnapshot;
      return;
    }

    await this.seedFresh();
  }

  private async seedFresh(): Promise<void> {
    const { snapshot, receiptBlobs } = await buildSeedSnapshot();
    this.db = snapshot;
    for (const [key, blob] of Object.entries(receiptBlobs)) {
      const target = this.resolveReceiptPath(key);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, blob.bytes);
      writeFileSync(`${target}.meta.json`, JSON.stringify({ mimeType: blob.mimeType }));
    }
    for (const claim of Object.values(this.db.claims)) {
      if (claim.status === 'APPROVED' || claim.status === 'REIMBURSED') {
        await this.writeAnalyticsPartitionInternal(claim);
      }
    }
    this.persist();
  }

  private async ensureReady(): Promise<void> {
    await this.readyPromise;
  }

  private persist(): void {
    mkdirSync(this.dataDir, { recursive: true });
    writeFileSync(this.dbPath, JSON.stringify(this.db, null, 2), 'utf8');
  }

  private resolveReceiptPath(key: string): string {
    const safeKey = key.replace(/^\/+/, '').replace(/\.\./g, '');
    return join(this.receiptsDir, safeKey);
  }

  async resetDemoData(): Promise<void> {
    await this.ensureReady();
    await this.seedFresh();
  }

  async getClubConfig(_clubId: string): Promise<ClubConfig> {
    await this.ensureReady();
    return structuredClone(this.db.clubConfig);
  }

  async updateClubConfig(config: ClubConfig): Promise<void> {
    await this.ensureReady();
    this.db.clubConfig = structuredClone(config);
    this.persist();
  }

  async listEvents(_clubId: string): Promise<EventBudget[]> {
    await this.ensureReady();
    return Object.values(this.db.events).sort((a, b) =>
      b.startDate.localeCompare(a.startDate)
    );
  }

  async getEvent(_clubId: string, eventId: string): Promise<EventBudget | null> {
    await this.ensureReady();
    const ev = this.db.events[eventId];
    return ev ? structuredClone(ev) : null;
  }

  async saveEvent(event: EventBudget): Promise<void> {
    await this.ensureReady();
    this.db.events[event.eventId] = structuredClone(event);
    this.persist();
  }

  async isReceiptSha256Duplicate(_clubId: string, sha256: string): Promise<boolean> {
    await this.ensureReady();
    return Boolean(this.db.receiptHashes[sha256]);
  }

  async putReceiptObject(key: string, bytes: Buffer, mimeType: string): Promise<void> {
    await this.ensureReady();
    const target = this.resolveReceiptPath(key);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    writeFileSync(`${target}.meta.json`, JSON.stringify({ mimeType }));
  }

  async getReceiptObject(key: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
    await this.ensureReady();
    const target = this.resolveReceiptPath(key);
    if (!existsSync(target)) return null;
    const bytes = readFileSync(target);
    let mimeType = 'application/octet-stream';
    if (existsSync(`${target}.meta.json`)) {
      const meta = JSON.parse(readFileSync(`${target}.meta.json`, 'utf8')) as { mimeType?: string };
      if (meta.mimeType) mimeType = meta.mimeType;
    }
    return { bytes, mimeType };
  }

  async createPresignedPutUrl(params: {
    key: string;
    mimeType: string;
    sizeBytes: number;
  }): Promise<{ uploadUrl: string; expiresInSeconds: number }> {
    await this.ensureReady();
    const expiresInSeconds = 300;
    const exp = Date.now() + expiresInSeconds * 1000;
    const uploadUrl = `${this.baseUrl}/local-s3/upload?key=${encodeURIComponent(params.key)}&mimeType=${encodeURIComponent(params.mimeType)}&exp=${exp}`;
    return { uploadUrl, expiresInSeconds };
  }

  async createPresignedGetUrl(key: string, expiresInSeconds = 60): Promise<string> {
    await this.ensureReady();
    const exp = Date.now() + expiresInSeconds * 1000;
    return `${this.baseUrl}/local-s3/object?key=${encodeURIComponent(key)}&exp=${exp}`;
  }

  async createClaimTransaction(params: {
    claim: ClaimRecord;
    event: EventBudget;
    allowOverBudgetEscalation: boolean;
    auditEntry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void> {
    await this.ensureReady();
    if (this.db.receiptHashes[params.claim.receiptSha256]) {
      throw new HttpError(
        409,
        'Duplicate receipt detected: this receipt SHA-256 has already been submitted.',
        'DUPLICATE_RECEIPT'
      );
    }

    const currentEvent = this.db.events[params.event.eventId];
    if (!currentEvent) {
      throw new HttpError(404, 'Event not found', 'EVENT_NOT_FOUND');
    }

    const remaining =
      currentEvent.allocatedBudget - currentEvent.approvedAmount - currentEvent.pendingAmount;
    if (params.claim.amount > remaining && !params.allowOverBudgetEscalation) {
      throw new HttpError(
        400,
        `Claim INR ${params.claim.amount} exceeds remaining budget INR ${Math.max(0, remaining)}.`,
        'OVER_BUDGET'
      );
    }

    this.db.events[currentEvent.eventId] = {
      ...currentEvent,
      pendingAmount: currentEvent.pendingAmount + params.claim.amount,
      version: currentEvent.version + 1,
      updatedAt: params.claim.createdAt,
    };
    this.db.claims[params.claim.claimId] = structuredClone(params.claim);
    this.db.receiptHashes[params.claim.receiptSha256] = {
      claimId: params.claim.claimId,
      uploadedBy: params.claim.submitterId,
      uploadedAt: params.claim.createdAt,
    };
    this.db.audits.push(structuredClone(params.auditEntry));
    this.db.clubConfig.auditSeq = params.newClubAuditHead.seq;
    this.db.clubConfig.auditHeadHash = params.newClubAuditHead.headHash;
    this.persist();
  }

  async listClaims(
    _clubId: string,
    filter?: { status?: string; submitterId?: string; eventId?: string }
  ): Promise<ClaimRecord[]> {
    await this.ensureReady();
    let list = Object.values(this.db.claims);
    if (filter?.status) {
      list = list.filter((c) => c.status === filter.status);
    }
    if (filter?.submitterId) {
      list = list.filter((c) => c.submitterId === filter.submitterId);
    }
    if (filter?.eventId) {
      list = list.filter((c) => c.eventId === filter.eventId);
    }
    return list
      .map((c) => structuredClone(c))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getClaim(_clubId: string, claimId: string): Promise<ClaimRecord | null> {
    await this.ensureReady();
    const claim = this.db.claims[claimId];
    return claim ? structuredClone(claim) : null;
  }

  async saveClaim(claim: ClaimRecord): Promise<void> {
    await this.ensureReady();
    this.db.claims[claim.claimId] = structuredClone(claim);
    this.persist();
  }

  async finalizeClaimBudgetTransaction(params: {
    claim: ClaimRecord;
    event: EventBudget;
    outcome: 'APPROVED' | 'REJECTED';
    auditEntry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void> {
    await this.ensureReady();
    const ev = this.db.events[params.event.eventId];
    if (!ev) throw new HttpError(404, 'Event not found', 'EVENT_NOT_FOUND');

    const reserved = params.claim.budgetReservedAmount || params.claim.amount;
    const nextPending = Math.max(0, ev.pendingAmount - reserved);
    const nextApproved =
      params.outcome === 'APPROVED' ? ev.approvedAmount + params.claim.amount : ev.approvedAmount;

    this.db.events[ev.eventId] = {
      ...ev,
      pendingAmount: nextPending,
      approvedAmount: nextApproved,
      version: ev.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.db.claims[params.claim.claimId] = {
      ...structuredClone(params.claim),
      budgetReservedAmount: 0,
      taskToken: undefined,
    };
    this.db.audits.push(structuredClone(params.auditEntry));
    this.db.clubConfig.auditSeq = params.newClubAuditHead.seq;
    this.db.clubConfig.auditHeadHash = params.newClubAuditHead.headHash;

    if (params.outcome === 'APPROVED') {
      await this.writeAnalyticsPartitionInternal(this.db.claims[params.claim.claimId]);
    }
    this.persist();
  }

  async recordPayoutTransaction(params: {
    claim: ClaimRecord;
    event: EventBudget;
    auditEntry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void> {
    await this.ensureReady();
    const ev = this.db.events[params.event.eventId];
    if (!ev) throw new HttpError(404, 'Event not found', 'EVENT_NOT_FOUND');

    this.db.events[ev.eventId] = {
      ...ev,
      reimbursedAmount: ev.reimbursedAmount + params.claim.amount,
      version: ev.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.db.claims[params.claim.claimId] = structuredClone(params.claim);
    this.db.audits.push(structuredClone(params.auditEntry));
    this.db.clubConfig.auditSeq = params.newClubAuditHead.seq;
    this.db.clubConfig.auditHeadHash = params.newClubAuditHead.headHash;
    await this.writeAnalyticsPartitionInternal(this.db.claims[params.claim.claimId]);
    this.persist();
  }

  async getPayoutVault(userId: string): Promise<PayoutVaultEncryptedRecord | null> {
    await this.ensureReady();
    const rec = this.db.payoutVaults[userId];
    return rec ? structuredClone(rec) : null;
  }

  async savePayoutVault(record: PayoutVaultEncryptedRecord): Promise<void> {
    await this.ensureReady();
    this.db.payoutVaults[record.userId] = structuredClone(record);
    this.persist();
  }

  async appendAuditEntry(params: {
    clubId: string;
    entry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void> {
    await this.ensureReady();
    this.db.audits.push(structuredClone(params.entry));
    this.db.clubConfig.auditSeq = params.newClubAuditHead.seq;
    this.db.clubConfig.auditHeadHash = params.newClubAuditHead.headHash;
    this.persist();
  }

  async listAuditEntries(_clubId: string, eventId?: string): Promise<AuditEntry[]> {
    await this.ensureReady();
    let list = this.db.audits;
    if (eventId) {
      list = list.filter((a) => a.eventId === eventId || a.entityId === eventId);
    }
    return list.map((a) => structuredClone(a)).sort((a, b) => b.seq - a.seq);
  }

  private async writeAnalyticsPartitionInternal(claim: ClaimRecord): Promise<string> {
    const year = claim.createdAt.slice(0, 4);
    const relKey = `approved_claims/year=${year}/event_id=${claim.eventId}/${claim.claimId}.json`;
    const fullPath = join(this.analyticsDir, relKey);
    mkdirSync(dirname(fullPath), { recursive: true });
    const doneAt = claim.facultyReviewedAt ?? claim.treasurerReviewedAt ?? claim.updatedAt;
    const turnaroundHours = Math.max(
      0.5,
      Math.round(((new Date(doneAt).getTime() - new Date(claim.createdAt).getTime()) / 3_600_000) * 100) / 100
    );
    const row = {
      claim_id: claim.claimId,
      club_id: claim.clubId,
      event_name: claim.eventName,
      category: claim.category,
      vendor_name: claim.vendorName,
      amount_inr: claim.amount,
      tier: claim.tier,
      status: claim.status,
      submitter_name: claim.submitterName,
      submitted_at: claim.createdAt,
      approved_at: doneAt,
      turnaround_hours: turnaroundHours,
      receipt_sha256: claim.receiptSha256,
    };
    writeFileSync(fullPath, `${JSON.stringify(row)}\n`, 'utf8');
    return relKey;
  }

  async writeAnalyticsApprovedClaimPartition(claim: ClaimRecord): Promise<string> {
    await this.ensureReady();
    return this.writeAnalyticsPartitionInternal(claim);
  }

  async saveSpendReport(report: SpendReport, csvContent: string): Promise<void> {
    await this.ensureReady();
    this.db.reports[report.reportId] = structuredClone(report);
    const jsonPath = join(this.analyticsDir, report.s3Key);
    mkdirSync(dirname(jsonPath), { recursive: true });
    writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    writeFileSync(jsonPath.replace(/\.json$/, '.csv'), csvContent, 'utf8');
    this.persist();
  }

  async listSpendReports(_clubId: string, eventId?: string): Promise<SpendReport[]> {
    await this.ensureReady();
    let list = Object.values(this.db.reports);
    if (eventId) {
      list = list.filter((r) => r.eventId === eventId);
    }
    return list
      .map((r) => structuredClone(r))
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  }

  async emitNotification(
    notification: Omit<NotificationEvent, 'id' | 'createdAt'>
  ): Promise<NotificationEvent> {
    await this.ensureReady();
    const created: NotificationEvent = {
      ...notification,
      id: `notif-${randomUUID().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    };
    this.db.notifications.unshift(created);
    if (this.db.notifications.length > 80) {
      this.db.notifications = this.db.notifications.slice(0, 80);
    }
    this.persist();
    return created;
  }

  async listNotifications(): Promise<NotificationEvent[]> {
    await this.ensureReady();
    return this.db.notifications.map((n) => structuredClone(n));
  }

  /**
   * Simulates Step Functions Standard Workflow execution:
   * Step 1: AnalyzeReceiptWithBedrock
   * Step 2: CheckPolicyAndBudgetHeadroom
   * Step 3: Route to TREASURER_REVIEW (.waitForTaskToken) or hard-block REJECTED
   */
  async startApprovalWorkflow(claim: ClaimRecord): Promise<string> {
    await this.ensureReady();
    const executionArn = `arn:aws:states:ap-south-1:000000000000:execution:claim-approval:${claim.claimId}-${Date.now()}`;
    const event = this.db.events[claim.eventId];
    if (!event) throw new HttpError(404, 'Event not found', 'EVENT_NOT_FOUND');

    const blob = await this.getReceiptObject(claim.receiptKey);
    const aiAudit = await analyzeReceiptWithBedrock({
      fileBytes: blob?.bytes ?? Buffer.from(claim.receiptFileName),
      mimeType: claim.receiptMimeType,
      fileName: claim.receiptFileName,
      claimedAmount: claim.amount,
      expenseDate: claim.expenseDate,
      event,
    });

    const policy = evaluateClaimPolicy({
      amount: claim.amount,
      expenseDate: claim.expenseDate,
      event,
      tier1LimitInr: this.db.clubConfig.tier1LimitInr,
      isDuplicateReceipt: false,
      allowOverBudgetEscalation: claim.overBudgetFlag,
      aiAudit,
    });

    aiAudit.anomalies = policy.anomalies;

    const now = new Date().toISOString();
    const token = `local-tok-${claim.claimId}-${randomUUID().slice(0, 6)}`;
    const nextClaim: ClaimRecord = {
      ...this.db.claims[claim.claimId],
      aiAudit,
      tier: policy.tier,
      overBudgetFlag: policy.requiresFacultyOverride,
      status: 'TREASURER_REVIEW',
      taskToken: token,
      executionArn,
      slaDeadlineAt: computeSlaDeadline(now, this.db.clubConfig.slaHours),
      updatedAt: now,
    };

    const nextSeq = this.db.clubConfig.auditSeq + 1;
    const auditEntry = createAuditEntry({
      scopeId: claim.clubId,
      seq: nextSeq,
      timestamp: now,
      actorId: 'SYSTEM',
      actorName: 'StepFunctions + Bedrock Auditor',
      actorRole: 'SYSTEM',
      action: 'AI_RECEIPT_AUDITED',
      entityType: 'CLAIM',
      entityId: claim.claimId,
      eventId: claim.eventId,
      previousState: 'SUBMITTED',
      newState: 'TREASURER_REVIEW',
      receiptSha256: claim.receiptSha256,
      metadata: {
        tier: policy.tier,
        confidenceScore: aiAudit.confidenceScore,
        anomalyCount: aiAudit.anomalies.length,
        executionArn,
      },
      prevHash: this.db.clubConfig.auditHeadHash,
    });

    this.db.claims[claim.claimId] = nextClaim;
    this.db.audits.push(auditEntry);
    this.db.clubConfig.auditSeq = nextSeq;
    this.db.clubConfig.auditHeadHash = auditEntry.entryHash;
    this.persist();

    if (aiAudit.anomalies.length > 0) {
      await this.emitNotification({
        channel: 'SNS_ALERT',
        topicOrRecipient: 'club-treasury-sla-anomaly-alerts',
        subject: `Bedrock AI Flagged ${aiAudit.anomalies.length} Anomaly(s) on ${claim.claimId}`,
        bodyPreview: aiAudit.anomalies.map((a) => `${a.code}: ${a.message}`).join(' | '),
        severity: aiAudit.anomalies.some((a) => a.severity === 'CRITICAL') ? 'CRITICAL' : 'WARNING',
      });
    }

    await this.emitNotification({
      channel: 'SES_EMAIL',
      topicOrRecipient: 'priya.nair@campus.edu',
      subject: `Review Required (${policy.tier}): ${claim.title} — INR ${claim.amount}`,
      bodyPreview: `${claim.submitterName} submitted claim ${claim.claimId} for ${claim.eventName}. Deep-link: /workbench?claimId=${claim.claimId}`,
      severity: 'INFO',
    });

    // Check burn threshold alerts (75% / 90% / 100%)
    const metrics = calculateEventBudgetMetrics(this.db.events[event.eventId]);
    if (metrics.burnAlertLevel > event.lastBurnAlertPct) {
      this.db.events[event.eventId].lastBurnAlertPct = metrics.burnAlertLevel;
      this.persist();
      await this.emitNotification({
        channel: 'SNS_ALERT',
        topicOrRecipient: 'club-treasury-budget-burn-alerts',
        subject: `Budget Burn Alert (${metrics.burnAlertLevel}%): ${event.name}`,
        bodyPreview: `Committed + approved spend reached ${metrics.utilizationPct}% (INR ${metrics.committedTotal.toLocaleString('en-IN')} / INR ${event.allocatedBudget.toLocaleString('en-IN')}).`,
        severity: metrics.burnAlertLevel >= 90 ? 'CRITICAL' : 'WARNING',
      });
    }

    return executionArn;
  }

  async resumeApprovalWorkflow(params: {
    taskToken: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    await this.ensureReady();
    // In local mode, core-service orchestrates the exact Step Functions state transitions
    // directly with atomic transaction & audit updates; taskToken presence validates state lock.
    const matchingClaim = Object.values(this.db.claims).find(
      (c) => c.taskToken === params.taskToken
    );
    if (!matchingClaim) {
      throw new HttpError(
        409,
        'Workflow task token is invalid or claim is not awaiting human action.',
        'INVALID_TASK_TOKEN'
      );
    }
  }

  async triggerSlaReminderScan(_clubId: string): Promise<number> {
    await this.ensureReady();
    const nowMs = Date.now();
    let reminded = 0;

    for (const claim of Object.values(this.db.claims)) {
      if (
        claim.status === 'TREASURER_REVIEW' ||
        claim.status === 'FACULTY_APPROVAL' ||
        claim.status === 'CLARIFICATION_REQUIRED'
      ) {
        const deadlineMs = claim.slaDeadlineAt ? new Date(claim.slaDeadlineAt).getTime() : nowMs;
        if (nowMs >= deadlineMs || claim.slaRemindedCount === 0) {
          const nowIso = new Date().toISOString();
          claim.slaRemindedCount += 1;
          claim.slaDeadlineAt = computeSlaDeadline(nowIso, this.db.clubConfig.slaHours);
          claim.updatedAt = nowIso;

          const seq = this.db.clubConfig.auditSeq + 1;
          const entry = createAuditEntry({
            scopeId: claim.clubId,
            seq,
            timestamp: nowIso,
            actorId: 'SYSTEM',
            actorName: 'StepFunctions SLA Timer',
            actorRole: 'SYSTEM',
            action: 'SLA_REMINDER_TRIGGERED',
            entityType: 'CLAIM',
            entityId: claim.claimId,
            eventId: claim.eventId,
            previousState: claim.status,
            newState: claim.status,
            receiptSha256: claim.receiptSha256,
            metadata: { reminderCount: claim.slaRemindedCount },
            prevHash: this.db.clubConfig.auditHeadHash,
          });
          this.db.audits.push(entry);
          this.db.clubConfig.auditSeq = seq;
          this.db.clubConfig.auditHeadHash = entry.entryHash;
          reminded += 1;

          await this.emitNotification({
            channel: 'SNS_ALERT',
            topicOrRecipient: 'club-treasury-sla-anomaly-alerts',
            subject: `48h SLA Reminder #${claim.slaRemindedCount}: ${claim.claimId} (${claim.status})`,
            bodyPreview: `Claim "${claim.title}" (INR ${claim.amount}) is awaiting action in ${claim.status}.`,
            severity: 'WARNING',
          });
        }
      }
    }

    if (reminded > 0) this.persist();
    return reminded;
  }
}
