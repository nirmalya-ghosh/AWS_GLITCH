import { calculateEventBudgetMetrics, createAuditEntry } from '@club-treasury/shared';
import { getAwsService } from '../api/_shared.js';

interface FinalizeClaimEvent {
  outcome: 'APPROVED' | 'REJECTED' | 'REJECTED_POLICY';
  claimId: string;
  clubId: string;
  eventId: string;
  reason?: string;
}

export async function handler(event: FinalizeClaimEvent) {
  const { store } = getAwsService();
  const [claim, ev, club] = await Promise.all([
    store.getClaim(event.clubId, event.claimId),
    store.getEvent(event.clubId, event.eventId),
    store.getClubConfig(event.clubId),
  ]);
  if (!claim || !ev) return { finalized: false };

  const now = new Date().toISOString();
  const isApproved = event.outcome === 'APPROVED';
  const nextStatus = isApproved ? 'APPROVED' : 'REJECTED';
  const seq = club.auditSeq + 1;

  const auditEntry = createAuditEntry({
    scopeId: event.clubId,
    seq,
    timestamp: now,
    actorId: 'SYSTEM',
    actorName: 'StepFunctions Finalizer',
    actorRole: 'SYSTEM',
    action: isApproved ? 'CLAIM_APPROVED' : 'CLAIM_REJECTED',
    entityType: 'CLAIM',
    entityId: claim.claimId,
    eventId: claim.eventId,
    previousState: claim.status,
    newState: nextStatus,
    receiptSha256: claim.receiptSha256,
    metadata: { reason: event.reason ?? 'Workflow completed' },
    prevHash: club.auditHeadHash,
  });

  await store.finalizeClaimBudgetTransaction({
    claim: { ...claim, status: nextStatus, updatedAt: now },
    event: ev,
    outcome: isApproved ? 'APPROVED' : 'REJECTED',
    auditEntry,
    newClubAuditHead: { seq, headHash: auditEntry.entryHash },
  });

  const refreshedEvent = await store.getEvent(event.clubId, event.eventId);
  if (refreshedEvent) {
    const metrics = calculateEventBudgetMetrics(refreshedEvent);
    if (metrics.burnAlertLevel > refreshedEvent.lastBurnAlertPct) {
      await store.saveEvent({
        ...refreshedEvent,
        lastBurnAlertPct: metrics.burnAlertLevel,
      });
      await store.emitNotification({
        channel: 'SNS_ALERT',
        topicOrRecipient: 'club-treasury-budget-burn-alerts',
        subject: `Budget Burn Alert (${metrics.burnAlertLevel}%): ${refreshedEvent.name}`,
        bodyPreview: `Utilization reached ${metrics.utilizationPct}% of INR ${refreshedEvent.allocatedBudget}.`,
        severity: metrics.burnAlertLevel >= 90 ? 'CRITICAL' : 'WARNING',
      });
    }
  }

  return { finalized: true, status: nextStatus };
}
