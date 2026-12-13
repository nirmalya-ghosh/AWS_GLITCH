import { evaluateClaimPolicy, type AiReceiptExtraction } from '@club-treasury/shared';
import { getAwsService } from '../api/_shared.js';

interface PolicyCheckEvent {
  claimId: string;
  clubId: string;
  eventId: string;
  submitterId: string;
  amount: number;
  receiptSha256: string;
  aiAuditResult?: AiReceiptExtraction;
}

export async function handler(event: PolicyCheckEvent) {
  const { store } = getAwsService();
  const [club, ev, claim] = await Promise.all([
    store.getClubConfig(event.clubId),
    store.getEvent(event.clubId, event.eventId),
    store.getClaim(event.clubId, event.claimId),
  ]);

  if (!ev || !claim) {
    return {
      hardBlocked: true,
      blockReason: 'Event or claim not found in ledger',
      tier: 'TIER_2',
      requiresFacultyOverride: false,
    };
  }

  const policy = evaluateClaimPolicy({
    amount: event.amount,
    expenseDate: claim.expenseDate,
    event: ev,
    tier1LimitInr: club.tier1LimitInr,
    isDuplicateReceipt: false,
    allowOverBudgetEscalation: claim.overBudgetFlag,
    aiAudit: event.aiAuditResult,
  });

  if (policy.anomalies.length > 0) {
    await store.emitNotification({
      channel: 'SNS_ALERT',
      topicOrRecipient: 'club-treasury-sla-anomaly-alerts',
      subject: `Bedrock AI Anomaly Flagged (${event.claimId})`,
      bodyPreview: policy.anomalies.map((a) => `${a.code}: ${a.message}`).join(' | '),
      severity: policy.anomalies.some((a) => a.severity === 'CRITICAL') ? 'CRITICAL' : 'WARNING',
    });
  }

  return {
    hardBlocked: policy.hardBlocked,
    blockReason: policy.blockReason,
    tier: policy.tier,
    requiresFacultyOverride: policy.requiresFacultyOverride,
  };
}
