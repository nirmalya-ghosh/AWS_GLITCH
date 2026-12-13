export const DdbKeys = {
  clubMeta: (clubId: string) => ({
    PK: `CLUB#${clubId}`,
    SK: 'METADATA',
  }),
  event: (clubId: string, eventId: string) => ({
    PK: `CLUB#${clubId}`,
    SK: `EVENT#${eventId}`,
    GSI3PK: `EVENT#${eventId}`,
    GSI3SK: 'METADATA',
  }),
  claim: (
    clubId: string,
    claimId: string,
    status: string,
    createdAt: string,
    submitterId: string,
    eventId: string
  ) => ({
    PK: `CLUB#${clubId}`,
    SK: `CLAIM#${claimId}`,
    GSI1PK: `STATUS#${status}`,
    GSI1SK: `${createdAt}#${claimId}`,
    GSI2PK: `SUBMITTER#${submitterId}`,
    GSI2SK: `${createdAt}#${claimId}`,
    GSI3PK: `EVENT#${eventId}`,
    GSI3SK: `CLAIM#${createdAt}#${claimId}`,
  }),
  receiptSha256Guard: (clubId: string, sha256: string) => ({
    PK: `CLUB#${clubId}`,
    SK: `RECEIPT_SHA256#${sha256}`,
  }),
  payoutVault: (userId: string) => ({
    PK: `PAYOUT_VAULT#${userId}`,
    SK: 'PROFILE',
  }),
  audit: (
    scopeId: string,
    seq: number,
    timestamp: string,
    clubId: string,
    actorId: string,
    eventId?: string
  ) => {
    const padded = String(seq).padStart(8, '0');
    return {
      PK: `AUDIT#${scopeId}`,
      SK: `SEQ#${padded}#${timestamp}`,
      GSI1PK: `AUDIT_GLOBAL#${clubId}`,
      GSI1SK: `${timestamp}#${padded}`,
      GSI2PK: `AUDIT_ACTOR#${actorId}`,
      GSI2SK: `${timestamp}#${padded}`,
      ...(eventId
        ? {
            GSI3PK: `EVENT#${eventId}`,
            GSI3SK: `AUDIT#${timestamp}#${padded}`,
          }
        : {}),
    };
  },
  report: (clubId: string, eventId: string, reportId: string, createdAt: string) => ({
    PK: `CLUB#${clubId}`,
    SK: `REPORT#${eventId}#${reportId}`,
    GSI3PK: `EVENT#${eventId}`,
    GSI3SK: `REPORT#${createdAt}`,
  }),
};
