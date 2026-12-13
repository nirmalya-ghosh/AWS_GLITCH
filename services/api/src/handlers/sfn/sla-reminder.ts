import { createAuditEntry } from '@club-treasury/shared';
import { getAwsService } from '../api/_shared.js';

interface SlaReminderEvent {
  stage: string;
  claimId: string;
  clubId: string;
  eventId: string;
}

export async function handler(event: SlaReminderEvent) {
  const { store } = getAwsService();
  const [claim, club] = await Promise.all([
    store.getClaim(event.clubId, event.claimId),
    store.getClubConfig(event.clubId),
  ]);
  if (!claim) return { reminded: false };

  const now = new Date().toISOString();
  const nextCount = claim.slaRemindedCount + 1;
  await store.saveClaim({
    ...claim,
    slaRemindedCount: nextCount,
    updatedAt: now,
  });

  const seq = club.auditSeq + 1;
  const entry = createAuditEntry({
    scopeId: event.clubId,
    seq,
    timestamp: now,
    actorId: 'SYSTEM',
    actorName: 'StepFunctions SLA Timer',
    actorRole: 'SYSTEM',
    action: 'SLA_REMINDER_TRIGGERED',
    entityType: 'CLAIM',
    entityId: event.claimId,
    eventId: event.eventId,
    previousState: event.stage,
    newState: event.stage,
    receiptSha256: claim.receiptSha256,
    metadata: { reminderCount: nextCount },
    prevHash: club.auditHeadHash,
  });

  await store.appendAuditEntry({
    clubId: event.clubId,
    entry,
    newClubAuditHead: { seq, headHash: entry.entryHash },
  });

  await store.emitNotification({
    channel: 'SNS_ALERT',
    topicOrRecipient: 'club-treasury-sla-anomaly-alerts',
    subject: `48h SLA Reminder #${nextCount}: ${claim.claimId}`,
    bodyPreview: `Claim "${claim.title}" (INR ${claim.amount}) has exceeded 48h in ${event.stage}.`,
    severity: 'WARNING',
  });

  return { reminded: true, reminderCount: nextCount };
}
