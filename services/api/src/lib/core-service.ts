import { randomUUID } from 'node:crypto';
import {
  AthenaQueryInputSchema,
  ClarificationReplyInputSchema,
  CreateClaimInputSchema,
  CreateEventInputSchema,
  GenerateReportInputSchema,
  PayoutDetailsPlaintextSchema,
  PresignUploadInputSchema,
  RecordPayoutInputSchema,
  RevealPayoutInputSchema,
  ReviewDecisionInputSchema,
  UpdateEventBudgetInputSchema,
  calculateEventBudgetMetrics,
  computeSlaDeadline,
  createAuditEntry,
  decryptPayoutEnvelope,
  encryptPayoutEnvelope,
  evaluateClaimPolicy,
  toMaskedPayoutProfile,
  verifyAuditChain,
  type AuditEntry,
  type ClaimRecord,
  type EventBudget,
  type ExpenseCategory,
  type SpendReport,
  type UserPersona,
} from '@club-treasury/shared';
import { executeAthenaAnalytics } from './athena-engine.js';
import { HttpError, requireRole } from './auth.js';
import { analyzeReceiptWithBedrock, generateExecutiveReportSummary } from './bedrock.js';
import { logger } from './logger.js';
import type { TreasuryStore } from './store.js';

export class ClubTreasuryService {
  constructor(private readonly store: TreasuryStore) {}

  async getOverview(actor: UserPersona) {
    const [club, events, claims, reports, audits, notifications, myPayout] = await Promise.all([
      this.store.getClubConfig(actor.clubId),
      this.store.listEvents(actor.clubId),
      this.listClaims(actor),
      this.store.listSpendReports(actor.clubId),
      this.store.listAuditEntries(actor.clubId),
      this.store.listNotifications(),
      this.store.getPayoutVault(actor.userId),
    ]);

    const chainStatus = verifyAuditChain(audits);
    return {
      mode: this.store.mode,
      actor,
      club,
      events: events.map((e) => ({
        ...e,
        metrics: calculateEventBudgetMetrics(e),
      })),
      claims,
      reports,
      auditIntegrity: chainStatus,
      recentAudits: audits.slice(0, 200),
      notifications,
      myPayoutProfile: toMaskedPayoutProfile(myPayout, actor.userId),
    };
  }

  async listEvents(actor: UserPersona) {
    const events = await this.store.listEvents(actor.clubId);
    return events.map((e) => ({
      ...e,
      metrics: calculateEventBudgetMetrics(e),
    }));
  }

  async createEvent(actor: UserPersona, rawInput: unknown) {
    requireRole(actor, ['Treasurer', 'FacultyApprover']);
    const input = CreateEventInputSchema.parse(rawInput);
    const now = new Date().toISOString();
    const eventId = `evt-${randomUUID().slice(0, 8)}`;

    const event: EventBudget = {
      clubId: actor.clubId,
      eventId,
      name: input.name,
      description: input.description,
      venue: input.venue,
      startDate: input.startDate,
      endDate: input.endDate,
      allocatedBudget: input.allocatedBudget,
      pendingAmount: 0,
      approvedAmount: 0,
      reimbursedAmount: 0,
      status: 'ACTIVE',
      lastBurnAlertPct: 0,
      version: 1,
      createdBy: actor.userId,
      createdAt: now,
      updatedAt: now,
    };

    const club = await this.store.getClubConfig(actor.clubId);
    const seq = club.auditSeq + 1;
    const auditEntry = createAuditEntry({
      scopeId: actor.clubId,
      seq,
      timestamp: now,
      actorId: actor.userId,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'EVENT_CREATED',
      entityType: 'EVENT',
      entityId: eventId,
      eventId,
      previousState: 'NONE',
      newState: 'ACTIVE',
      metadata: { name: event.name, allocatedBudget: event.allocatedBudget },
      prevHash: club.auditHeadHash,
    });

    await this.store.saveEvent(event);
    await this.store.appendAuditEntry({
      clubId: actor.clubId,
      entry: auditEntry,
      newClubAuditHead: { seq, headHash: auditEntry.entryHash },
    });

    logger.info('Event created', { eventId, actorId: actor.userId });
    return { ...event, metrics: calculateEventBudgetMetrics(event) };
  }

  async updateEventBudget(actor: UserPersona, eventId: string, rawInput: unknown) {
    requireRole(actor, ['Treasurer', 'FacultyApprover']);
    const input = UpdateEventBudgetInputSchema.parse(rawInput);
    const event = await this.store.getEvent(actor.clubId, eventId);
    if (!event) throw new HttpError(404, 'Event not found', 'EVENT_NOT_FOUND');

    const committed = event.approvedAmount + event.pendingAmount;
    if (input.allocatedBudget < committed && actor.role !== 'FacultyApprover') {
      throw new HttpError(
        400,
        `Cannot lower budget below committed spend INR ${committed} without Faculty Approver override.`,
        'BUDGET_BELOW_COMMITTED'
      );
    }

    const now = new Date().toISOString();
    const prevBudget = event.allocatedBudget;
    const updated: EventBudget = {
      ...event,
      allocatedBudget: input.allocatedBudget,
      version: event.version + 1,
      updatedAt: now,
    };

    const club = await this.store.getClubConfig(actor.clubId);
    const seq = club.auditSeq + 1;
    const auditEntry = createAuditEntry({
      scopeId: actor.clubId,
      seq,
      timestamp: now,
      actorId: actor.userId,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'EVENT_BUDGET_UPDATED',
      entityType: 'EVENT',
      entityId: eventId,
      eventId,
      previousState: `INR_${prevBudget}`,
      newState: `INR_${input.allocatedBudget}`,
      metadata: { reason: input.reason, prevBudget, nextBudget: input.allocatedBudget },
      prevHash: club.auditHeadHash,
    });

    await this.store.saveEvent(updated);
    await this.store.appendAuditEntry({
      clubId: actor.clubId,
      entry: auditEntry,
      newClubAuditHead: { seq, headHash: auditEntry.entryHash },
    });

    const metrics = calculateEventBudgetMetrics(updated);
    if (metrics.burnAlertLevel >= 75) {
      await this.store.emitNotification({
        channel: 'SNS_ALERT',
        topicOrRecipient: 'club-treasury-budget-burn-alerts',
        subject: `Budget Updated & Burn at ${metrics.utilizationPct}%: ${updated.name}`,
        bodyPreview: `${actor.name} updated budget from INR ${prevBudget} to INR ${input.allocatedBudget}. Reason: ${input.reason}`,
        severity: metrics.burnAlertLevel >= 90 ? 'CRITICAL' : 'WARNING',
      });
    }

    return { ...updated, metrics };
  }

  async presignReceiptUpload(actor: UserPersona, rawInput: unknown) {
    const input = PresignUploadInputSchema.parse(rawInput);
    const isDup = await this.store.isReceiptSha256Duplicate(actor.clubId, input.sha256);

    if (isDup) {
      const club = await this.store.getClubConfig(actor.clubId);
      const now = new Date().toISOString();
      const seq = club.auditSeq + 1;
      const entry = createAuditEntry({
        scopeId: actor.clubId,
        seq,
        timestamp: now,
        actorId: actor.userId,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'DUPLICATE_RECEIPT_BLOCKED',
        entityType: 'CLAIM',
        entityId: 'PENDING_UPLOAD',
        previousState: 'NONE',
        newState: 'BLOCKED_DUPLICATE',
        receiptSha256: input.sha256,
        metadata: { fileName: input.fileName },
        prevHash: club.auditHeadHash,
      });
      await this.store.appendAuditEntry({
        clubId: actor.clubId,
        entry,
        newClubAuditHead: { seq, headHash: entry.entryHash },
      });
      await this.store.emitNotification({
        channel: 'SNS_ALERT',
        topicOrRecipient: 'club-treasury-sla-anomaly-alerts',
        subject: `Duplicate Bill Upload Blocked (${actor.name})`,
        bodyPreview: `SHA-256 ${input.sha256.slice(0, 16)}... matched an existing receipt in the ledger.`,
        severity: 'CRITICAL',
      });
      throw new HttpError(
        409,
        'Duplicate bill detected! A receipt with this exact SHA-256 fingerprint has already been submitted.',
        'DUPLICATE_RECEIPT'
      );
    }

    const safeFileName = input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `receipts/${actor.clubId}/${Date.now()}-${randomUUID().slice(0, 8)}-${safeFileName}`;
    const presigned = await this.store.createPresignedPutUrl({
      key,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
    });

    return {
      receiptKey: key,
      uploadUrl: presigned.uploadUrl,
      expiresInSeconds: presigned.expiresInSeconds,
    };
  }

  async previewReceiptAi(
    actor: UserPersona,
    rawInput: {
      receiptKey: string;
      fileName: string;
      mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
      eventId?: string;
      claimedAmount?: number;
    }
  ) {
    const obj = await this.store.getReceiptObject(rawInput.receiptKey);
    if (!obj) {
      throw new HttpError(404, 'Uploaded receipt object not found in bucket.', 'RECEIPT_NOT_FOUND');
    }
    const event = rawInput.eventId
      ? (await this.store.getEvent(actor.clubId, rawInput.eventId)) ?? undefined
      : undefined;

    return analyzeReceiptWithBedrock({
      fileBytes: obj.bytes,
      mimeType: rawInput.mimeType,
      fileName: rawInput.fileName,
      claimedAmount: rawInput.claimedAmount,
      event,
    });
  }

  async createClaim(actor: UserPersona, rawInput: unknown) {
    const input = CreateClaimInputSchema.parse(rawInput);
    const event = await this.store.getEvent(actor.clubId, input.eventId);
    if (!event) throw new HttpError(404, 'Selected event not found.', 'EVENT_NOT_FOUND');

    const isDup = await this.store.isReceiptSha256Duplicate(actor.clubId, input.receiptSha256);
    const club = await this.store.getClubConfig(actor.clubId);

    const policy = evaluateClaimPolicy({
      amount: input.amount,
      expenseDate: input.expenseDate,
      event,
      tier1LimitInr: club.tier1LimitInr,
      isDuplicateReceipt: isDup,
      allowOverBudgetEscalation: input.allowOverBudgetEscalation,
      aiAudit: input.aiExtractionOverride,
    });

    if (policy.hardBlocked) {
      throw new HttpError(
        isDup ? 409 : 400,
        policy.blockReason ?? 'Claim blocked by treasury policy.',
        isDup ? 'DUPLICATE_RECEIPT' : 'OVER_BUDGET'
      );
    }

    const payoutVault = await this.store.getPayoutVault(actor.userId);
    const maskedPreview = toMaskedPayoutProfile(payoutVault, actor.userId).maskedAccount;

    const now = new Date().toISOString();
    const claimId = `clm-${randomUUID().slice(0, 8)}`;
    const claim: ClaimRecord = {
      clubId: actor.clubId,
      claimId,
      eventId: event.eventId,
      eventName: event.name,
      submitterId: actor.userId,
      submitterName: actor.name,
      submitterEmail: actor.email,
      title: input.title,
      description: input.description,
      category: input.category,
      amount: input.amount,
      expenseDate: input.expenseDate,
      vendorName: input.vendorName,
      invoiceNumber: input.invoiceNumber,
      receiptKey: input.receiptKey,
      receiptFileName: input.receiptFileName,
      receiptMimeType: input.receiptMimeType,
      receiptSizeBytes: input.receiptSizeBytes,
      receiptSha256: input.receiptSha256,
      status: 'SUBMITTED',
      tier: policy.tier,
      overBudgetFlag: policy.requiresFacultyOverride,
      budgetReservedAmount: input.amount,
      aiAudit: input.aiExtractionOverride,
      remarks: [],
      slaDeadlineAt: computeSlaDeadline(now, club.slaHours),
      slaRemindedCount: 0,
      payoutMaskedPreview: maskedPreview,
      createdAt: now,
      updatedAt: now,
    };

    const seq = club.auditSeq + 1;
    const auditEntry = createAuditEntry({
      scopeId: actor.clubId,
      seq,
      timestamp: now,
      actorId: actor.userId,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'CLAIM_SUBMITTED',
      entityType: 'CLAIM',
      entityId: claimId,
      eventId: event.eventId,
      previousState: 'NEW',
      newState: 'SUBMITTED',
      receiptSha256: input.receiptSha256,
      metadata: {
        amount: input.amount,
        tier: policy.tier,
        overBudgetFlag: policy.requiresFacultyOverride,
      },
      prevHash: club.auditHeadHash,
    });

    await this.store.createClaimTransaction({
      claim,
      event,
      allowOverBudgetEscalation: input.allowOverBudgetEscalation,
      auditEntry,
      newClubAuditHead: { seq, headHash: auditEntry.entryHash },
    });

    await this.store.startApprovalWorkflow(claim);
    const refreshed = await this.store.getClaim(actor.clubId, claimId);
    logger.info('Claim submitted and workflow started', { claimId, eventId: event.eventId });
    return refreshed ?? claim;
  }

  async listClaims(
    actor: UserPersona,
    filter?: { status?: string; eventId?: string; mineOnly?: boolean }
  ): Promise<ClaimRecord[]> {
    const submitterId =
      actor.role === 'Member' || filter?.mineOnly ? actor.userId : undefined;
    return this.store.listClaims(actor.clubId, {
      status: filter?.status,
      eventId: filter?.eventId,
      submitterId,
    });
  }

  async getClaimDetail(actor: UserPersona, claimId: string) {
    const claim = await this.store.getClaim(actor.clubId, claimId);
    if (!claim) throw new HttpError(404, 'Claim not found', 'CLAIM_NOT_FOUND');
    if (actor.role === 'Member' && claim.submitterId !== actor.userId) {
      throw new HttpError(403, 'Members can only view their own claims.', 'FORBIDDEN_CLAIM_ACCESS');
    }

    const [event, audits, receiptUrl, submitterVault] = await Promise.all([
      this.store.getEvent(actor.clubId, claim.eventId),
      this.store.listAuditEntries(actor.clubId, claim.eventId),
      this.store.createPresignedGetUrl(claim.receiptKey, 60),
      this.store.getPayoutVault(claim.submitterId),
    ]);

    return {
      claim,
      event: event ? { ...event, metrics: calculateEventBudgetMetrics(event) } : null,
      receiptUrl,
      maskedPayoutProfile: toMaskedPayoutProfile(submitterVault, claim.submitterId),
      auditTrail: audits.filter((a) => a.entityId === claimId || a.eventId === claim.eventId),
    };
  }

  async getReceiptPresignedUrl(actor: UserPersona, claimId: string) {
    const claim = await this.store.getClaim(actor.clubId, claimId);
    if (!claim) throw new HttpError(404, 'Claim not found', 'CLAIM_NOT_FOUND');
    if (actor.role === 'Member' && claim.submitterId !== actor.userId) {
      throw new HttpError(403, 'Forbidden receipt access.', 'FORBIDDEN');
    }
    const url = await this.store.createPresignedGetUrl(claim.receiptKey, 60);
    return { url, expiresInSeconds: 60 };
  }

  async submitReviewDecision(actor: UserPersona, claimId: string, rawInput: unknown) {
    requireRole(actor, ['Treasurer', 'FacultyApprover']);
    const input = ReviewDecisionInputSchema.parse(rawInput);

    const claim = await this.store.getClaim(actor.clubId, claimId);
    if (!claim) throw new HttpError(404, 'Claim not found', 'CLAIM_NOT_FOUND');

    if (claim.status === 'TREASURER_REVIEW' && actor.role !== 'Treasurer') {
      throw new HttpError(
        403,
        'Claim is currently awaiting Treasurer review.',
        'STAGE_ROLE_MISMATCH'
      );
    }
    if (claim.status === 'FACULTY_APPROVAL' && actor.role !== 'FacultyApprover') {
      throw new HttpError(
        403,
        'Claim is escalated to FacultyApprover for Tier-2 / over-budget sign-off.',
        'STAGE_ROLE_MISMATCH'
      );
    }
    if (claim.status !== 'TREASURER_REVIEW' && claim.status !== 'FACULTY_APPROVAL') {
      throw new HttpError(
        409,
        `Claim in status ${claim.status} cannot be reviewed right now.`,
        'INVALID_CLAIM_STATE'
      );
    }

    const event = await this.store.getEvent(actor.clubId, claim.eventId);
    if (!event) throw new HttpError(404, 'Event not found', 'EVENT_NOT_FOUND');

    if (this.store.mode === 'aws' && claim.taskToken) {
      await this.store.resumeApprovalWorkflow({
        taskToken: claim.taskToken,
        payload: {
          action: input.action,
          remark: input.remark,
          reviewerId: actor.userId,
          reviewerName: actor.name,
          reviewerRole: actor.role,
          allowBudgetOverride: input.allowBudgetOverride,
        },
      });
    }

    const now = new Date().toISOString();
    const club = await this.store.getClubConfig(actor.clubId);
    const prevState = claim.status;
    const nextRemarks = [
      ...claim.remarks,
      {
        id: `rem-${randomUUID().slice(0, 6)}`,
        authorId: actor.userId,
        authorName: actor.name,
        authorRole: actor.role,
        type:
          input.action === 'REQUEST_INFO'
            ? ('CLARIFICATION_REQUEST' as const)
            : ('DECISION' as const),
        message: input.remark,
        createdAt: now,
      },
    ];

    // Local mode or synchronous fallback state machine transition matching ASL
    if (input.action === 'REQUEST_INFO') {
      const updated: ClaimRecord = {
        ...claim,
        status: 'CLARIFICATION_REQUIRED',
        remarks: nextRemarks,
        slaDeadlineAt: computeSlaDeadline(now, club.slaHours),
        updatedAt: now,
      };
      const seq = club.auditSeq + 1;
      const entry = createAuditEntry({
        scopeId: actor.clubId,
        seq,
        timestamp: now,
        actorId: actor.userId,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'CLARIFICATION_REQUESTED',
        entityType: 'CLAIM',
        entityId: claimId,
        eventId: claim.eventId,
        previousState: prevState,
        newState: 'CLARIFICATION_REQUIRED',
        receiptSha256: claim.receiptSha256,
        metadata: { remark: input.remark },
        prevHash: club.auditHeadHash,
      });

      await this.store.saveClaim(updated);
      await this.store.appendAuditEntry({
        clubId: actor.clubId,
        entry,
        newClubAuditHead: { seq, headHash: entry.entryHash },
      });
      await this.store.emitNotification({
        channel: 'SES_EMAIL',
        topicOrRecipient: claim.submitterEmail,
        subject: `Clarification Requested on ${claim.claimId}: ${claim.title}`,
        bodyPreview: `${actor.name} (${actor.role}) asked: "${input.remark}". Reply in your Member Tracker.`,
        severity: 'WARNING',
      });
      return updated;
    }

    if (input.action === 'REJECT') {
      const updated: ClaimRecord = {
        ...claim,
        status: 'REJECTED',
        remarks: nextRemarks,
        ...(actor.role === 'Treasurer'
          ? { treasurerReviewerId: actor.userId, treasurerReviewedAt: now }
          : { facultyReviewerId: actor.userId, facultyReviewedAt: now }),
        updatedAt: now,
      };
      const seq = club.auditSeq + 1;
      const entry = createAuditEntry({
        scopeId: actor.clubId,
        seq,
        timestamp: now,
        actorId: actor.userId,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'CLAIM_REJECTED',
        entityType: 'CLAIM',
        entityId: claimId,
        eventId: claim.eventId,
        previousState: prevState,
        newState: 'REJECTED',
        receiptSha256: claim.receiptSha256,
        metadata: { remark: input.remark },
        prevHash: club.auditHeadHash,
      });

      await this.store.finalizeClaimBudgetTransaction({
        claim: updated,
        event,
        outcome: 'REJECTED',
        auditEntry: entry,
        newClubAuditHead: { seq, headHash: entry.entryHash },
      });
      await this.store.emitNotification({
        channel: 'SES_EMAIL',
        topicOrRecipient: claim.submitterEmail,
        subject: `Claim Rejected: ${claim.title} (${claim.claimId})`,
        bodyPreview: `Rejected by ${actor.name} (${actor.role}): "${input.remark}". Reserved budget released.`,
        severity: 'CRITICAL',
      });
      return (await this.store.getClaim(actor.clubId, claimId)) ?? updated;
    }

    // APPROVE branch
    const needsFaculty =
      prevState === 'TREASURER_REVIEW' &&
      (claim.tier === 'TIER_2' || claim.overBudgetFlag);

    if (needsFaculty) {
      const updated: ClaimRecord = {
        ...claim,
        status: 'FACULTY_APPROVAL',
        remarks: nextRemarks,
        treasurerReviewerId: actor.userId,
        treasurerReviewedAt: now,
        slaDeadlineAt: computeSlaDeadline(now, club.slaHours),
        updatedAt: now,
      };
      const seq = club.auditSeq + 1;
      const entry = createAuditEntry({
        scopeId: actor.clubId,
        seq,
        timestamp: now,
        actorId: actor.userId,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'CLAIM_FORWARDED_TO_FACULTY',
        entityType: 'CLAIM',
        entityId: claimId,
        eventId: claim.eventId,
        previousState: prevState,
        newState: 'FACULTY_APPROVAL',
        receiptSha256: claim.receiptSha256,
        metadata: { tier: claim.tier, overBudgetFlag: claim.overBudgetFlag, remark: input.remark },
        prevHash: club.auditHeadHash,
      });

      await this.store.saveClaim(updated);
      await this.store.appendAuditEntry({
        clubId: actor.clubId,
        entry,
        newClubAuditHead: { seq, headHash: entry.entryHash },
      });
      await this.store.emitNotification({
        channel: 'SES_EMAIL',
        topicOrRecipient: 'r.krishnan@campus.edu',
        subject: `Faculty Sign-Off Needed (${claim.tier}): ${claim.title} — INR ${claim.amount}`,
        bodyPreview: `Treasurer ${actor.name} verified ${claim.claimId}. Remarks: "${input.remark}"`,
        severity: 'INFO',
      });
      return updated;
    }

    // Final approval (Tier-1 by Treasurer, or Tier-2 / Override by FacultyApprover)
    const updated: ClaimRecord = {
      ...claim,
      status: 'APPROVED',
      remarks: nextRemarks,
      ...(actor.role === 'Treasurer'
        ? { treasurerReviewerId: actor.userId, treasurerReviewedAt: now }
        : { facultyReviewerId: actor.userId, facultyReviewedAt: now }),
      updatedAt: now,
    };

    const seq = club.auditSeq + 1;
    const entry = createAuditEntry({
      scopeId: actor.clubId,
      seq,
      timestamp: now,
      actorId: actor.userId,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'CLAIM_APPROVED',
      entityType: 'CLAIM',
      entityId: claimId,
      eventId: claim.eventId,
      previousState: prevState,
      newState: 'APPROVED',
      receiptSha256: claim.receiptSha256,
      metadata: {
        amount: claim.amount,
        tier: claim.tier,
        budgetOverride: claim.overBudgetFlag && input.allowBudgetOverride,
        remark: input.remark,
      },
      prevHash: club.auditHeadHash,
    });

    await this.store.finalizeClaimBudgetTransaction({
      claim: updated,
      event,
      outcome: 'APPROVED',
      auditEntry: entry,
      newClubAuditHead: { seq, headHash: entry.entryHash },
    });

    const refreshedEvent = (await this.store.getEvent(actor.clubId, claim.eventId)) ?? event;
    const metrics = calculateEventBudgetMetrics(refreshedEvent);
    if (metrics.burnAlertLevel > refreshedEvent.lastBurnAlertPct) {
      await this.store.saveEvent({
        ...refreshedEvent,
        lastBurnAlertPct: metrics.burnAlertLevel,
      });
      await this.store.emitNotification({
        channel: 'SNS_ALERT',
        topicOrRecipient: 'club-treasury-budget-burn-alerts',
        subject: `Budget Burn Threshold Crossed (${metrics.burnAlertLevel}%): ${refreshedEvent.name}`,
        bodyPreview: `Approved + committed spend is now ${metrics.utilizationPct}% of INR ${refreshedEvent.allocatedBudget}.`,
        severity: metrics.burnAlertLevel >= 90 ? 'CRITICAL' : 'WARNING',
      });
    }

    await this.store.emitNotification({
      channel: 'SES_EMAIL',
      topicOrRecipient: claim.submitterEmail,
      subject: `Claim Approved: ${claim.title} (INR ${claim.amount})`,
      bodyPreview: `Approved by ${actor.name} (${actor.role}). Treasurer will record offline reimbursement shortly.`,
      severity: 'INFO',
    });

    return (await this.store.getClaim(actor.clubId, claimId)) ?? updated;
  }

  async submitClarificationReply(actor: UserPersona, claimId: string, rawInput: unknown) {
    const input = ClarificationReplyInputSchema.parse(rawInput);
    const claim = await this.store.getClaim(actor.clubId, claimId);
    if (!claim) throw new HttpError(404, 'Claim not found', 'CLAIM_NOT_FOUND');
    if (claim.submitterId !== actor.userId && actor.role === 'Member') {
      throw new HttpError(403, 'Only the claim submitter can reply.', 'FORBIDDEN');
    }
    if (claim.status !== 'CLARIFICATION_REQUIRED') {
      throw new HttpError(409, 'Claim is not awaiting clarification.', 'INVALID_CLAIM_STATE');
    }

    const now = new Date().toISOString();
    const club = await this.store.getClubConfig(actor.clubId);
    const updated: ClaimRecord = {
      ...claim,
      status: 'TREASURER_REVIEW',
      remarks: [
        ...claim.remarks,
        {
          id: `rem-${randomUUID().slice(0, 6)}`,
          authorId: actor.userId,
          authorName: actor.name,
          authorRole: actor.role,
          type: 'CLARIFICATION_RESPONSE',
          message: input.message,
          createdAt: now,
        },
      ],
      slaDeadlineAt: computeSlaDeadline(now, club.slaHours),
      updatedAt: now,
    };

    const seq = club.auditSeq + 1;
    const entry = createAuditEntry({
      scopeId: actor.clubId,
      seq,
      timestamp: now,
      actorId: actor.userId,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'CLARIFICATION_SUBMITTED',
      entityType: 'CLAIM',
      entityId: claimId,
      eventId: claim.eventId,
      previousState: 'CLARIFICATION_REQUIRED',
      newState: 'TREASURER_REVIEW',
      receiptSha256: claim.receiptSha256,
      metadata: { message: input.message },
      prevHash: club.auditHeadHash,
    });

    await this.store.saveClaim(updated);
    await this.store.appendAuditEntry({
      clubId: actor.clubId,
      entry,
      newClubAuditHead: { seq, headHash: entry.entryHash },
    });
    await this.store.emitNotification({
      channel: 'SES_EMAIL',
      topicOrRecipient: 'priya.nair@campus.edu',
      subject: `Clarification Received on ${claim.claimId}`,
      bodyPreview: `${actor.name} replied: "${input.message}". Ready for review.`,
      severity: 'INFO',
    });

    return updated;
  }

  async getMyPayoutProfile(actor: UserPersona) {
    const rec = await this.store.getPayoutVault(actor.userId);
    return toMaskedPayoutProfile(rec, actor.userId);
  }

  async saveMyPayoutProfile(actor: UserPersona, rawInput: unknown) {
    const plaintext = PayoutDetailsPlaintextSchema.parse(rawInput);
    const now = new Date().toISOString();
    const encrypted = await encryptPayoutEnvelope(
      actor.userId,
      plaintext,
      this.store.kmsAdapter,
      now
    );

    const club = await this.store.getClubConfig(actor.clubId);
    const seq = club.auditSeq + 1;
    const entry = createAuditEntry({
      scopeId: actor.clubId,
      seq,
      timestamp: now,
      actorId: actor.userId,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'PAYOUT_PROFILE_SAVED',
      entityType: 'PAYOUT_VAULT',
      entityId: actor.userId,
      previousState: 'ENCRYPTED_VAULT',
      newState: 'ENCRYPTED_VAULT_UPDATED',
      metadata: { maskedAccount: encrypted.maskedAccount, kmsKeyId: encrypted.kmsKeyId },
      prevHash: club.auditHeadHash,
    });

    await this.store.savePayoutVault(encrypted);
    await this.store.appendAuditEntry({
      clubId: actor.clubId,
      entry,
      newClubAuditHead: { seq, headHash: entry.entryHash },
    });

    logger.info('Payout vault encrypted via KMS', { userId: actor.userId });
    return toMaskedPayoutProfile(encrypted, actor.userId);
  }

  async revealPayoutDetails(actor: UserPersona, rawInput: unknown) {
    requireRole(actor, ['Treasurer']);
    const input = RevealPayoutInputSchema.parse(rawInput);

    const claim = await this.store.getClaim(actor.clubId, input.claimId);
    if (!claim) throw new HttpError(404, 'Claim not found', 'CLAIM_NOT_FOUND');

    const vaultRecord = await this.store.getPayoutVault(input.targetUserId);
    if (!vaultRecord) {
      throw new HttpError(
        404,
        'Member has not configured encrypted payout details yet.',
        'PAYOUT_PROFILE_MISSING'
      );
    }

    const decrypted = await decryptPayoutEnvelope(vaultRecord, this.store.kmsAdapter);
    const now = new Date().toISOString();
    const club = await this.store.getClubConfig(actor.clubId);
    const seq = club.auditSeq + 1;

    const entry = createAuditEntry({
      scopeId: actor.clubId,
      seq,
      timestamp: now,
      actorId: actor.userId,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'PAYOUT_DETAILS_REVEALED',
      entityType: 'PAYOUT_VAULT',
      entityId: input.targetUserId,
      eventId: claim.eventId,
      previousState: 'MASKED',
      newState: 'REVEALED_30S',
      receiptSha256: claim.receiptSha256,
      metadata: {
        claimId: input.claimId,
        reason: input.reason,
        maskedAccount: vaultRecord.maskedAccount,
      },
      prevHash: club.auditHeadHash,
    });

    await this.store.appendAuditEntry({
      clubId: actor.clubId,
      entry,
      newClubAuditHead: { seq, headHash: entry.entryHash },
    });

    return {
      userId: input.targetUserId,
      claimId: input.claimId,
      ...decrypted,
      expiresInSeconds: 30,
      revealedAt: now,
      auditEntryHash: entry.entryHash,
    };
  }

  async recordOfflinePayout(actor: UserPersona, claimId: string, rawInput: unknown) {
    requireRole(actor, ['Treasurer']);
    const input = RecordPayoutInputSchema.parse(rawInput);

    const claim = await this.store.getClaim(actor.clubId, claimId);
    if (!claim) throw new HttpError(404, 'Claim not found', 'CLAIM_NOT_FOUND');
    if (claim.status !== 'APPROVED') {
      throw new HttpError(
        409,
        `Only APPROVED claims can be marked reimbursed. Current status: ${claim.status}`,
        'INVALID_CLAIM_STATE'
      );
    }

    const event = await this.store.getEvent(actor.clubId, claim.eventId);
    if (!event) throw new HttpError(404, 'Event not found', 'EVENT_NOT_FOUND');

    const now = new Date().toISOString();
    const cleanRef = input.payoutReference.trim();
    const maskedRef =
      cleanRef.length > 4
        ? `${cleanRef.slice(0, 3)}••••${cleanRef.slice(-4)}`
        : `••••${cleanRef}`;

    const updated: ClaimRecord = {
      ...claim,
      status: 'REIMBURSED',
      payoutReference: maskedRef,
      payoutMethod: input.payoutMethod,
      settledAt: input.settledAt,
      settledBy: actor.userId,
      remarks: [
        ...claim.remarks,
        {
          id: `rem-${randomUUID().slice(0, 6)}`,
          authorId: actor.userId,
          authorName: actor.name,
          authorRole: actor.role,
          type: 'DECISION',
          message: `Offline reimbursement recorded (${input.payoutMethod}, ref ${maskedRef}): ${input.remark}`,
          createdAt: now,
        },
      ],
      updatedAt: now,
    };

    const club = await this.store.getClubConfig(actor.clubId);
    const seq = club.auditSeq + 1;
    const entry = createAuditEntry({
      scopeId: actor.clubId,
      seq,
      timestamp: now,
      actorId: actor.userId,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'PAYOUT_RECORDED',
      entityType: 'CLAIM',
      entityId: claimId,
      eventId: claim.eventId,
      previousState: 'APPROVED',
      newState: 'REIMBURSED',
      receiptSha256: claim.receiptSha256,
      metadata: {
        payoutMethod: input.payoutMethod,
        payoutReference: maskedRef,
        settledAt: input.settledAt,
        ledgerOnlyNote: 'No funds moved by platform; offline settlement recorded.',
      },
      prevHash: club.auditHeadHash,
    });

    await this.store.recordPayoutTransaction({
      claim: updated,
      event,
      auditEntry: entry,
      newClubAuditHead: { seq, headHash: entry.entryHash },
    });

    await this.store.emitNotification({
      channel: 'SES_EMAIL',
      topicOrRecipient: claim.submitterEmail,
      subject: `Reimbursement Settled (Recorded): ${claim.title} — INR ${claim.amount}`,
      bodyPreview: `Treasurer ${actor.name} recorded offline ${input.payoutMethod} settlement (Ref: ${maskedRef}) on ${input.settledAt}.`,
      severity: 'INFO',
    });

    return (await this.store.getClaim(actor.clubId, claimId)) ?? updated;
  }

  async generateSpendReport(actor: UserPersona, rawInput: unknown): Promise<SpendReport> {
    requireRole(actor, ['Treasurer', 'FacultyApprover']);
    const input = GenerateReportInputSchema.parse(rawInput);

    const event = await this.store.getEvent(actor.clubId, input.eventId);
    if (!event) throw new HttpError(404, 'Event not found', 'EVENT_NOT_FOUND');

    const allEventClaims = await this.store.listClaims(actor.clubId, { eventId: input.eventId });
    // STRICT RULE: Built strictly from APPROVED or REIMBURSED claims
    const approvedClaims = allEventClaims.filter(
      (c) => c.status === 'APPROVED' || c.status === 'REIMBURSED'
    );

    const totalApprovedAmount = approvedClaims.reduce((s, c) => s + c.amount, 0);
    const totalReimbursedAmount = approvedClaims
      .filter((c) => c.status === 'REIMBURSED')
      .reduce((s, c) => s + c.amount, 0);

    const categoryTotals = new Map<ExpenseCategory, { amount: number; count: number }>();
    for (const c of approvedClaims) {
      const curr = categoryTotals.get(c.category) ?? { amount: 0, count: 0 };
      curr.amount += c.amount;
      curr.count += 1;
      categoryTotals.set(c.category, curr);
    }

    const categoryBreakdown = [...categoryTotals.entries()]
      .map(([category, v]) => ({
        category,
        amount: Math.round(v.amount * 100) / 100,
        claimCount: v.count,
        sharePct:
          totalApprovedAmount > 0
            ? Math.round((v.amount / totalApprovedAmount) * 1000) / 10
            : 0,
      }))
      .sort((a, b) => b.amount - a.amount);

    const executiveSummary = await generateExecutiveReportSummary({
      event,
      approvedTotal: totalApprovedAmount,
      reimbursedTotal: totalReimbursedAmount,
      claimCount: approvedClaims.length,
      categoryBreakdown,
    });

    const club = await this.store.getClubConfig(actor.clubId);
    const now = new Date().toISOString();
    const reportId = `rep-${randomUUID().slice(0, 8)}`;
    const s3Key = `reports/${event.eventId}/${reportId}.json`;

    const seq = club.auditSeq + 1;
    const auditEntry = createAuditEntry({
      scopeId: actor.clubId,
      seq,
      timestamp: now,
      actorId: actor.userId,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'SPEND_REPORT_GENERATED',
      entityType: 'REPORT',
      entityId: reportId,
      eventId: event.eventId,
      previousState: 'NONE',
      newState: 'PUBLISHED',
      metadata: {
        approvedClaimCount: approvedClaims.length,
        totalApprovedAmount,
        s3Key,
      },
      prevHash: club.auditHeadHash,
    });

    const report: SpendReport = {
      reportId,
      clubId: actor.clubId,
      eventId: event.eventId,
      eventName: event.name,
      generatedAt: now,
      generatedBy: actor.name,
      generatedByRole: actor.role,
      allocatedBudget: event.allocatedBudget,
      totalApprovedAmount,
      totalReimbursedAmount,
      budgetVariance: event.allocatedBudget - totalApprovedAmount,
      utilizationPct:
        Math.round((totalApprovedAmount / Math.max(event.allocatedBudget, 1)) * 1000) / 10,
      approvedClaimCount: approvedClaims.length,
      categoryBreakdown,
      approvedClaims: approvedClaims.map((c) => ({
        claimId: c.claimId,
        title: c.title,
        submitterName: c.submitterName,
        vendorName: c.vendorName,
        category: c.category,
        expenseDate: c.expenseDate,
        amount: c.amount,
        status: c.status,
        receiptSha256: c.receiptSha256,
        payoutReference: c.payoutReference,
        settledAt: c.settledAt,
      })),
      executiveSummary,
      auditHeadHash: auditEntry.entryHash,
      s3Key,
    };

    const csvHeader =
      'claimId,title,submitterName,vendorName,category,expenseDate,amountINR,status,receiptSha256,payoutReference,settledAt';
    const csvRows = report.approvedClaims.map((c) =>
      [
        c.claimId,
        `"${c.title.replace(/"/g, '""')}"`,
        `"${c.submitterName}"`,
        `"${c.vendorName.replace(/"/g, '""')}"`,
        `"${c.category}"`,
        c.expenseDate,
        c.amount,
        c.status,
        c.receiptSha256,
        c.payoutReference ?? '',
        c.settledAt ?? '',
      ].join(',')
    );
    const csvContent = [csvHeader, ...csvRows].join('\n');

    await this.store.saveSpendReport(report, csvContent);
    await this.store.appendAuditEntry({
      clubId: actor.clubId,
      entry: auditEntry,
      newClubAuditHead: { seq, headHash: auditEntry.entryHash },
    });

    await this.store.emitNotification({
      channel: 'SES_EMAIL',
      topicOrRecipient: 'r.krishnan@campus.edu',
      subject: `Official Post-Event Spend Report Ready: ${event.name}`,
      bodyPreview: `Generated by ${actor.name}: INR ${totalApprovedAmount} across ${approvedClaims.length} strictly approved bills. Audit Hash: ${auditEntry.entryHash.slice(0, 16)}...`,
      severity: 'INFO',
    });

    return report;
  }

  async listSpendReports(actor: UserPersona, eventId?: string) {
    return this.store.listSpendReports(actor.clubId, eventId);
  }

  async runAthenaAnalytics(actor: UserPersona, rawInput: unknown) {
    const input = AthenaQueryInputSchema.parse(rawInput ?? {});
    const [allClaims, events] = await Promise.all([
      this.store.listClaims(actor.clubId),
      this.store.listEvents(actor.clubId),
    ]);
    const approvedClaims = allClaims.filter(
      (c) => c.status === 'APPROVED' || c.status === 'REIMBURSED'
    );
    return executeAthenaAnalytics({ input, approvedClaims, events });
  }

  async getAuditTrail(actor: UserPersona, eventId?: string): Promise<{
    entries: AuditEntry[];
    verification: ReturnType<typeof verifyAuditChain>;
  }> {
    const allEntries = await this.store.listAuditEntries(actor.clubId);
    const verification = verifyAuditChain(allEntries);
    const filtered = eventId
      ? allEntries.filter((a) => a.eventId === eventId || a.entityId === eventId)
      : allEntries;
    return { entries: filtered, verification };
  }

  async simulateSlaScan(actor: UserPersona) {
    requireRole(actor, ['Treasurer', 'FacultyApprover']);
    if (!this.store.triggerSlaReminderScan) {
      return { remindedCount: 0 };
    }
    const remindedCount = await this.store.triggerSlaReminderScan(actor.clubId);
    return { remindedCount };
  }
}
