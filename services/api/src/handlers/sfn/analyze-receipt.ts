import { createAuditEntry } from '@club-treasury/shared';
import { analyzeReceiptWithBedrock } from '../../lib/bedrock.js';
import { logger } from '../../lib/logger.js';
import { type ApiGwHttpEvent, getAwsService, withApiHandler } from '../api/_shared.js';

interface SfnAnalyzePayload {
  claimId: string;
  clubId: string;
  eventId: string;
  amount: number;
  expenseDate: string;
  receiptKey: string;
  receiptFileName: string;
  receiptMimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  receiptSha256: string;
}

export async function handler(event: SfnAnalyzePayload | ApiGwHttpEvent) {
  if ('requestContext' in event) {
    return withApiHandler(event, async ({ actor, service, body }) => {
      return service.previewReceiptAi(
        actor,
        body as {
          receiptKey: string;
          fileName: string;
          mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
          eventId?: string;
          claimedAmount?: number;
        }
      );
    });
  }

  const { store } = getAwsService();
  const [obj, ev, claim, club] = await Promise.all([
    store.getReceiptObject(event.receiptKey),
    store.getEvent(event.clubId, event.eventId),
    store.getClaim(event.clubId, event.claimId),
    store.getClubConfig(event.clubId),
  ]);

  const aiAudit = await analyzeReceiptWithBedrock({
    fileBytes: obj?.bytes ?? Buffer.from(event.receiptFileName),
    mimeType: event.receiptMimeType,
    fileName: event.receiptFileName,
    claimedAmount: event.amount,
    expenseDate: event.expenseDate,
    event: ev ?? undefined,
  });

  if (claim) {
    const now = new Date().toISOString();
    await store.saveClaim({
      ...claim,
      aiAudit,
      status: 'AI_AUDITED',
      updatedAt: now,
    });
    const seq = club.auditSeq + 1;
    const entry = createAuditEntry({
      scopeId: event.clubId,
      seq,
      timestamp: now,
      actorId: 'SYSTEM',
      actorName: 'Bedrock Receipt Auditor',
      actorRole: 'SYSTEM',
      action: 'AI_RECEIPT_AUDITED',
      entityType: 'CLAIM',
      entityId: event.claimId,
      eventId: event.eventId,
      previousState: 'SUBMITTED',
      newState: 'AI_AUDITED',
      receiptSha256: event.receiptSha256,
      metadata: { confidenceScore: aiAudit.confidenceScore, anomalyCount: aiAudit.anomalies.length },
      prevHash: club.auditHeadHash,
    });
    await store.appendAuditEntry({
      clubId: event.clubId,
      entry,
      newClubAuditHead: { seq, headHash: entry.entryHash },
    });
  }

  logger.info('SFN Bedrock receipt analysis complete', { claimId: event.claimId });
  return aiAudit;
}
