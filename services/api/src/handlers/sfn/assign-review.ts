import { computeSlaDeadline, type ClaimStatus } from '@club-treasury/shared';
import { getAwsService } from '../api/_shared.js';

interface AssignReviewEvent {
  stage: 'TREASURER_REVIEW' | 'FACULTY_APPROVAL' | 'CLARIFICATION_REQUIRED';
  claimId: string;
  clubId: string;
  eventId: string;
  tier?: 'TIER_1' | 'TIER_2';
  requiresFacultyOverride?: boolean;
  taskToken: string;
}

export async function handler(event: AssignReviewEvent) {
  const { store } = getAwsService();
  const [claim, club] = await Promise.all([
    store.getClaim(event.clubId, event.claimId),
    store.getClubConfig(event.clubId),
  ]);
  if (!claim) throw new Error(`Claim ${event.claimId} not found`);

  const now = new Date().toISOString();
  await store.saveClaim({
    ...claim,
    status: event.stage as ClaimStatus,
    ...(event.tier ? { tier: event.tier } : {}),
    ...(event.requiresFacultyOverride !== undefined
      ? { overBudgetFlag: event.requiresFacultyOverride }
      : {}),
    taskToken: event.taskToken,
    slaDeadlineAt: computeSlaDeadline(now, club.slaHours),
    updatedAt: now,
  });

  const recipient =
    event.stage === 'CLARIFICATION_REQUIRED'
      ? claim.submitterEmail
      : event.stage === 'FACULTY_APPROVAL'
        ? process.env.FACULTY_NOTIFY_EMAIL ?? 'r.krishnan@campus.edu'
        : process.env.TREASURER_NOTIFY_EMAIL ?? 'priya.nair@campus.edu';

  await store.emitNotification({
    channel: 'SES_EMAIL',
    topicOrRecipient: recipient,
    subject: `Action Required (${event.stage}): ${claim.title} — INR ${claim.amount}`,
    bodyPreview: `Claim ${claim.claimId} for ${claim.eventName} is awaiting action.`,
    severity: 'INFO',
  });

  return { assigned: true, stage: event.stage };
}
