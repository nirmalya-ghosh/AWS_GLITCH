import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  DecryptCommand,
  GenerateDataKeyCommand,
  KMSClient,
} from '@aws-sdk/client-kms';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import {
  SFNClient,
  SendTaskSuccessCommand,
  StartExecutionCommand,
} from '@aws-sdk/client-sfn';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import {
  DdbKeys,
  GENESIS_HASH,
  type AuditEntry,
  type ClaimRecord,
  type ClubConfig,
  type EventBudget,
  type KmsEnvelopeAdapter,
  type NotificationEvent,
  type PayoutVaultEncryptedRecord,
  type SpendReport,
} from '@club-treasury/shared';
import { logger } from '../lib/logger.js';
import type { TreasuryStore } from '../lib/store.js';

export class AwsDynamoTreasuryStore implements TreasuryStore {
  public readonly mode = 'aws' as const;
  public readonly kmsAdapter: KmsEnvelopeAdapter;

  private readonly region = process.env.AWS_REGION ?? 'ap-south-1';
  private readonly tableName = process.env.TABLE_NAME ?? 'ClubTreasuryTable';
  private readonly receiptsBucket = process.env.RECEIPTS_BUCKET ?? '';
  private readonly analyticsBucket = process.env.ANALYTICS_BUCKET ?? '';
  private readonly kmsKeyId = process.env.KMS_KEY_ID ?? '';
  private readonly stateMachineArn = process.env.STATE_MACHINE_ARN ?? '';
  private readonly budgetAlertTopicArn = process.env.BUDGET_ALERT_TOPIC_ARN ?? '';
  private readonly slaAnomalyTopicArn = process.env.SLA_ANOMALY_TOPIC_ARN ?? '';
  private readonly sesSenderEmail = process.env.SES_SENDER_EMAIL ?? 'treasury@campusclub.edu';

  private readonly ddb: DynamoDBDocumentClient;
  private readonly kms: KMSClient;
  private readonly s3: S3Client;
  private readonly sfn: SFNClient;
  private readonly sns: SNSClient;
  private readonly ses: SESClient;

  constructor() {
    this.ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: this.region }), {
      marshallOptions: { removeUndefinedValues: true },
    });
    this.kms = new KMSClient({ region: this.region });
    this.s3 = new S3Client({ region: this.region });
    this.sfn = new SFNClient({ region: this.region });
    this.sns = new SNSClient({ region: this.region });
    this.ses = new SESClient({ region: this.region });

    const kmsClient = this.kms;
    const keyId = this.kmsKeyId;
    this.kmsAdapter = {
      kmsKeyId: keyId,
      async generateDataKey() {
        const out = await kmsClient.send(
          new GenerateDataKeyCommand({ KeyId: keyId, KeySpec: 'AES_256' })
        );
        return {
          plaintextKey: Buffer.from(out.Plaintext!),
          encryptedKeyB64: Buffer.from(out.CiphertextBlob!).toString('base64'),
        };
      },
      async decryptDataKey(encryptedKeyB64: string) {
        const out = await kmsClient.send(
          new DecryptCommand({
            CiphertextBlob: Buffer.from(encryptedKeyB64, 'base64'),
          })
        );
        return Buffer.from(out.Plaintext!);
      },
    };
  }

  async getClubConfig(clubId: string): Promise<ClubConfig> {
    const res = await this.ddb.send(
      new GetCommand({
        TableName: this.tableName,
        Key: DdbKeys.clubMeta(clubId),
      })
    );
    if (res.Item) return res.Item as ClubConfig;

    const fresh: ClubConfig = {
      clubId,
      name: 'Campus Club Chapter',
      academicTerm: 'Fall 2026',
      currency: 'INR',
      tier1LimitInr: 2000,
      slaHours: 48,
      auditHeadHash: GENESIS_HASH,
      auditSeq: 0,
    };
    await this.updateClubConfig(fresh);
    return fresh;
  }

  async updateClubConfig(config: ClubConfig): Promise<void> {
    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...DdbKeys.clubMeta(config.clubId),
          entityType: 'CLUB_CONFIG',
          ...config,
        },
      })
    );
  }

  async listEvents(clubId: string): Promise<EventBudget[]> {
    const res = await this.ddb.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': `CLUB#${clubId}`,
          ':prefix': 'EVENT#',
        },
      })
    );
    return ((res.Items ?? []) as EventBudget[]).sort((a, b) =>
      b.startDate.localeCompare(a.startDate)
    );
  }

  async getEvent(clubId: string, eventId: string): Promise<EventBudget | null> {
    const res = await this.ddb.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { PK: `CLUB#${clubId}`, SK: `EVENT#${eventId}` },
      })
    );
    return (res.Item as EventBudget) ?? null;
  }

  async saveEvent(event: EventBudget): Promise<void> {
    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...DdbKeys.event(event.clubId, event.eventId),
          entityType: 'EVENT',
          ...event,
        },
      })
    );
  }

  async isReceiptSha256Duplicate(clubId: string, sha256: string): Promise<boolean> {
    const res = await this.ddb.send(
      new GetCommand({
        TableName: this.tableName,
        Key: DdbKeys.receiptSha256Guard(clubId, sha256),
      })
    );
    return Boolean(res.Item);
  }

  async putReceiptObject(key: string, bytes: Buffer, mimeType: string): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.receiptsBucket,
        Key: key,
        Body: bytes,
        ContentType: mimeType,
        ServerSideEncryption: 'aws:kms',
        SSEKMSKeyId: this.kmsKeyId,
      })
    );
  }

  async getReceiptObject(key: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
    try {
      const out = await this.s3.send(
        new GetObjectCommand({ Bucket: this.receiptsBucket, Key: key })
      );
      const byteArray = await out.Body?.transformToByteArray();
      if (!byteArray) return null;
      return {
        bytes: Buffer.from(byteArray),
        mimeType: out.ContentType ?? 'application/octet-stream',
      };
    } catch {
      return null;
    }
  }

  async createPresignedPutUrl(params: {
    key: string;
    mimeType: string;
    sizeBytes: number;
  }): Promise<{ uploadUrl: string; expiresInSeconds: number }> {
    const expiresInSeconds = 300;
    const cmd = new PutObjectCommand({
      Bucket: this.receiptsBucket,
      Key: params.key,
      ContentType: params.mimeType,
      ContentLength: params.sizeBytes,
      ServerSideEncryption: 'aws:kms',
      SSEKMSKeyId: this.kmsKeyId,
    });
    const uploadUrl = await getSignedUrl(this.s3, cmd, { expiresIn: expiresInSeconds });
    return { uploadUrl, expiresInSeconds };
  }

  async createPresignedGetUrl(key: string, expiresInSeconds = 60): Promise<string> {
    const cmd = new GetObjectCommand({
      Bucket: this.receiptsBucket,
      Key: key,
    });
    return getSignedUrl(this.s3, cmd, { expiresIn: expiresInSeconds });
  }

  async createClaimTransaction(params: {
    claim: ClaimRecord;
    event: EventBudget;
    allowOverBudgetEscalation: boolean;
    auditEntry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void> {
    const claimKeys = DdbKeys.claim(
      params.claim.clubId,
      params.claim.claimId,
      params.claim.status,
      params.claim.createdAt,
      params.claim.submitterId,
      params.claim.eventId
    );
    const guardKeys = DdbKeys.receiptSha256Guard(
      params.claim.clubId,
      params.claim.receiptSha256
    );
    const auditKeys = DdbKeys.audit(
      params.claim.clubId,
      params.auditEntry.seq,
      params.auditEntry.timestamp,
      params.claim.clubId,
      params.auditEntry.actorId,
      params.claim.eventId
    );

    const eventUpdateCondition = params.allowOverBudgetEscalation
      ? 'version = :expectedVersion'
      : 'version = :expectedVersion AND (allocatedBudget - approvedAmount - pendingAmount) >= :claimAmount';

    await this.ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: this.tableName,
              Key: { PK: `CLUB#${params.event.clubId}`, SK: `EVENT#${params.event.eventId}` },
              UpdateExpression:
                'SET pendingAmount = pendingAmount + :claimAmount, version = version + :one, updatedAt = :now',
              ConditionExpression: eventUpdateCondition,
              ExpressionAttributeValues: {
                ':claimAmount': params.claim.amount,
                ':expectedVersion': params.event.version,
                ':one': 1,
                ':now': params.claim.createdAt,
              },
            },
          },
          {
            Put: {
              TableName: this.tableName,
              Item: {
                ...guardKeys,
                entityType: 'RECEIPT_SHA256',
                claimId: params.claim.claimId,
                uploadedBy: params.claim.submitterId,
                uploadedAt: params.claim.createdAt,
              },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
          {
            Put: {
              TableName: this.tableName,
              Item: {
                ...claimKeys,
                entityType: 'CLAIM',
                ...params.claim,
              },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
          {
            Put: {
              TableName: this.tableName,
              Item: {
                ...auditKeys,
                recordKind: 'AUDIT',
                ...params.auditEntry,
              },
            },
          },
          {
            Update: {
              TableName: this.tableName,
              Key: DdbKeys.clubMeta(params.claim.clubId),
              UpdateExpression: 'SET auditSeq = :seq, auditHeadHash = :head',
              ExpressionAttributeValues: {
                ':seq': params.newClubAuditHead.seq,
                ':head': params.newClubAuditHead.headHash,
              },
            },
          },
        ],
      })
    );
  }

  async listClaims(
    clubId: string,
    filter?: { status?: string; submitterId?: string; eventId?: string }
  ): Promise<ClaimRecord[]> {
    if (filter?.status) {
      const res = await this.ddb.send(
        new QueryCommand({
          TableName: this.tableName,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :pk',
          ExpressionAttributeValues: { ':pk': `STATUS#${filter.status}` },
          ScanIndexForward: false,
        })
      );
      return (res.Items ?? []) as ClaimRecord[];
    }
    if (filter?.submitterId) {
      const res = await this.ddb.send(
        new QueryCommand({
          TableName: this.tableName,
          IndexName: 'GSI2',
          KeyConditionExpression: 'GSI2PK = :pk',
          ExpressionAttributeValues: { ':pk': `SUBMITTER#${filter.submitterId}` },
          ScanIndexForward: false,
        })
      );
      return (res.Items ?? []) as ClaimRecord[];
    }
    if (filter?.eventId) {
      const res = await this.ddb.send(
        new QueryCommand({
          TableName: this.tableName,
          IndexName: 'GSI3',
          KeyConditionExpression: 'GSI3PK = :pk AND begins_with(GSI3SK, :prefix)',
          ExpressionAttributeValues: { ':pk': `EVENT#${filter.eventId}`, ':prefix': 'CLAIM#' },
          ScanIndexForward: false,
        })
      );
      return (res.Items ?? []) as ClaimRecord[];
    }

    const res = await this.ddb.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': `CLUB#${clubId}`, ':prefix': 'CLAIM#' },
      })
    );
    return ((res.Items ?? []) as ClaimRecord[]).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }

  async getClaim(clubId: string, claimId: string): Promise<ClaimRecord | null> {
    const res = await this.ddb.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { PK: `CLUB#${clubId}`, SK: `CLAIM#${claimId}` },
      })
    );
    return (res.Item as ClaimRecord) ?? null;
  }

  async saveClaim(claim: ClaimRecord): Promise<void> {
    const keys = DdbKeys.claim(
      claim.clubId,
      claim.claimId,
      claim.status,
      claim.createdAt,
      claim.submitterId,
      claim.eventId
    );
    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...keys,
          entityType: 'CLAIM',
          ...claim,
        },
      })
    );
  }

  async finalizeClaimBudgetTransaction(params: {
    claim: ClaimRecord;
    event: EventBudget;
    outcome: 'APPROVED' | 'REJECTED';
    auditEntry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void> {
    const reserved = params.claim.budgetReservedAmount || params.claim.amount;
    const claimKeys = DdbKeys.claim(
      params.claim.clubId,
      params.claim.claimId,
      params.claim.status,
      params.claim.createdAt,
      params.claim.submitterId,
      params.claim.eventId
    );
    const auditKeys = DdbKeys.audit(
      params.claim.clubId,
      params.auditEntry.seq,
      params.auditEntry.timestamp,
      params.claim.clubId,
      params.auditEntry.actorId,
      params.claim.eventId
    );

    const updateExpr =
      params.outcome === 'APPROVED'
        ? 'SET pendingAmount = pendingAmount - :reserved, approvedAmount = approvedAmount + :amt, version = version + :one, updatedAt = :now'
        : 'SET pendingAmount = pendingAmount - :reserved, version = version + :one, updatedAt = :now';

    const exprValues: Record<string, unknown> = {
      ':reserved': reserved,
      ':one': 1,
      ':now': new Date().toISOString(),
    };
    if (params.outcome === 'APPROVED') {
      exprValues[':amt'] = params.claim.amount;
    }

    await this.ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: this.tableName,
              Key: { PK: `CLUB#${params.event.clubId}`, SK: `EVENT#${params.event.eventId}` },
              UpdateExpression: updateExpr,
              ExpressionAttributeValues: exprValues,
            },
          },
          {
            Put: {
              TableName: this.tableName,
              Item: {
                ...claimKeys,
                entityType: 'CLAIM',
                ...params.claim,
                budgetReservedAmount: 0,
                taskToken: undefined,
              },
            },
          },
          {
            Put: {
              TableName: this.tableName,
              Item: { ...auditKeys, recordKind: 'AUDIT', ...params.auditEntry },
            },
          },
          {
            Update: {
              TableName: this.tableName,
              Key: DdbKeys.clubMeta(params.claim.clubId),
              UpdateExpression: 'SET auditSeq = :seq, auditHeadHash = :head',
              ExpressionAttributeValues: {
                ':seq': params.newClubAuditHead.seq,
                ':head': params.newClubAuditHead.headHash,
              },
            },
          },
        ],
      })
    );

    if (params.outcome === 'APPROVED') {
      await this.writeAnalyticsApprovedClaimPartition(params.claim);
    }
  }

  async recordPayoutTransaction(params: {
    claim: ClaimRecord;
    event: EventBudget;
    auditEntry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void> {
    const claimKeys = DdbKeys.claim(
      params.claim.clubId,
      params.claim.claimId,
      params.claim.status,
      params.claim.createdAt,
      params.claim.submitterId,
      params.claim.eventId
    );
    const auditKeys = DdbKeys.audit(
      params.claim.clubId,
      params.auditEntry.seq,
      params.auditEntry.timestamp,
      params.claim.clubId,
      params.auditEntry.actorId,
      params.claim.eventId
    );

    await this.ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: this.tableName,
              Key: { PK: `CLUB#${params.event.clubId}`, SK: `EVENT#${params.event.eventId}` },
              UpdateExpression:
                'SET reimbursedAmount = reimbursedAmount + :amt, version = version + :one, updatedAt = :now',
              ExpressionAttributeValues: {
                ':amt': params.claim.amount,
                ':one': 1,
                ':now': new Date().toISOString(),
              },
            },
          },
          {
            Put: {
              TableName: this.tableName,
              Item: { ...claimKeys, entityType: 'CLAIM', ...params.claim },
            },
          },
          {
            Put: {
              TableName: this.tableName,
              Item: { ...auditKeys, recordKind: 'AUDIT', ...params.auditEntry },
            },
          },
          {
            Update: {
              TableName: this.tableName,
              Key: DdbKeys.clubMeta(params.claim.clubId),
              UpdateExpression: 'SET auditSeq = :seq, auditHeadHash = :head',
              ExpressionAttributeValues: {
                ':seq': params.newClubAuditHead.seq,
                ':head': params.newClubAuditHead.headHash,
              },
            },
          },
        ],
      })
    );

    await this.writeAnalyticsApprovedClaimPartition(params.claim);
  }

  async getPayoutVault(userId: string): Promise<PayoutVaultEncryptedRecord | null> {
    const res = await this.ddb.send(
      new GetCommand({
        TableName: this.tableName,
        Key: DdbKeys.payoutVault(userId),
      })
    );
    return (res.Item as PayoutVaultEncryptedRecord) ?? null;
  }

  async savePayoutVault(record: PayoutVaultEncryptedRecord): Promise<void> {
    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...DdbKeys.payoutVault(record.userId),
          entityType: 'PAYOUT_VAULT',
          ...record,
        },
      })
    );
  }

  async appendAuditEntry(params: {
    clubId: string;
    entry: AuditEntry;
    newClubAuditHead: { seq: number; headHash: string };
  }): Promise<void> {
    const auditKeys = DdbKeys.audit(
      params.clubId,
      params.entry.seq,
      params.entry.timestamp,
      params.clubId,
      params.entry.actorId,
      params.entry.eventId
    );

    await this.ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: this.tableName,
              Item: { ...auditKeys, recordKind: 'AUDIT', ...params.entry },
            },
          },
          {
            Update: {
              TableName: this.tableName,
              Key: DdbKeys.clubMeta(params.clubId),
              UpdateExpression: 'SET auditSeq = :seq, auditHeadHash = :head',
              ExpressionAttributeValues: {
                ':seq': params.newClubAuditHead.seq,
                ':head': params.newClubAuditHead.headHash,
              },
            },
          },
        ],
      })
    );
  }

  async listAuditEntries(clubId: string, eventId?: string): Promise<AuditEntry[]> {
    const res = await this.ddb.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `AUDIT#${clubId}` },
        ScanIndexForward: false,
      })
    );
    let list = (res.Items ?? []) as AuditEntry[];
    if (eventId) {
      list = list.filter((a) => a.eventId === eventId || a.entityId === eventId);
    }
    return list;
  }

  async writeAnalyticsApprovedClaimPartition(claim: ClaimRecord): Promise<string> {
    const year = claim.createdAt.slice(0, 4);
    const key = `approved_claims/year=${year}/event_id=${claim.eventId}/${claim.claimId}.json`;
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

    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.analyticsBucket,
        Key: key,
        Body: `${JSON.stringify(row)}\n`,
        ContentType: 'application/json',
        ServerSideEncryption: 'aws:kms',
        SSEKMSKeyId: this.kmsKeyId,
      })
    );
    return key;
  }

  async saveSpendReport(report: SpendReport, csvContent: string): Promise<void> {
    const keys = DdbKeys.report(report.clubId, report.eventId, report.reportId, report.generatedAt);
    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: { ...keys, entityType: 'REPORT', ...report },
      })
    );

    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.analyticsBucket,
        Key: report.s3Key,
        Body: JSON.stringify(report, null, 2),
        ContentType: 'application/json',
        ServerSideEncryption: 'aws:kms',
        SSEKMSKeyId: this.kmsKeyId,
      })
    );
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.analyticsBucket,
        Key: report.s3Key.replace(/\.json$/, '.csv'),
        Body: csvContent,
        ContentType: 'text/csv',
        ServerSideEncryption: 'aws:kms',
        SSEKMSKeyId: this.kmsKeyId,
      })
    );
  }

  async listSpendReports(clubId: string, eventId?: string): Promise<SpendReport[]> {
    const res = await this.ddb.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': `CLUB#${clubId}`,
          ':prefix': eventId ? `REPORT#${eventId}#` : 'REPORT#',
        },
      })
    );
    return ((res.Items ?? []) as SpendReport[]).sort((a, b) =>
      b.generatedAt.localeCompare(a.generatedAt)
    );
  }

  async emitNotification(
    notification: Omit<NotificationEvent, 'id' | 'createdAt'>
  ): Promise<NotificationEvent> {
    const created: NotificationEvent = {
      ...notification,
      id: `notif-${randomUUID().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    };

    try {
      if (notification.channel === 'SNS_ALERT') {
        const topicArn = notification.topicOrRecipient.includes('budget')
          ? this.budgetAlertTopicArn
          : this.slaAnomalyTopicArn;
        if (topicArn) {
          await this.sns.send(
            new PublishCommand({
              TopicArn: topicArn,
              Subject: notification.subject.slice(0, 99),
              Message: notification.bodyPreview,
            })
          );
        }
      } else if (notification.channel === 'SES_EMAIL') {
        await this.ses.send(
          new SendEmailCommand({
            Source: this.sesSenderEmail,
            Destination: { ToAddresses: [notification.topicOrRecipient] },
            Message: {
              Subject: { Data: notification.subject },
              Body: {
                Html: {
                  Data: `<div style="font-family:sans-serif;padding:16px;background:#0f172a;color:#f8fafc;border-radius:8px;"><h2>${notification.subject}</h2><p>${notification.bodyPreview}</p><hr/><small>Club Treasury • Ledger Only Platform</small></div>`,
                },
              },
            },
          })
        );
      }
    } catch (err) {
      logger.warn('AWS Notification delivery error (non-fatal)', { error: String(err) });
    }

    return created;
  }

  async listNotifications(): Promise<NotificationEvent[]> {
    return [];
  }

  async startApprovalWorkflow(claim: ClaimRecord): Promise<string> {
    const out = await this.sfn.send(
      new StartExecutionCommand({
        stateMachineArn: this.stateMachineArn,
        name: `${claim.claimId}-${Date.now()}`,
        input: JSON.stringify({
          claimId: claim.claimId,
          clubId: claim.clubId,
          eventId: claim.eventId,
          submitterId: claim.submitterId,
          amount: claim.amount,
          expenseDate: claim.expenseDate,
          receiptKey: claim.receiptKey,
          receiptFileName: claim.receiptFileName,
          receiptMimeType: claim.receiptMimeType,
          receiptSha256: claim.receiptSha256,
          allowOverBudgetEscalation: claim.overBudgetFlag,
        }),
      })
    );
    const executionArn = out.executionArn ?? '';
    await this.ddb.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: { PK: `CLUB#${claim.clubId}`, SK: `CLAIM#${claim.claimId}` },
        UpdateExpression: 'SET executionArn = :arn',
        ExpressionAttributeValues: { ':arn': executionArn },
      })
    );
    return executionArn;
  }

  async resumeApprovalWorkflow(params: {
    taskToken: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    await this.sfn.send(
      new SendTaskSuccessCommand({
        taskToken: params.taskToken,
        output: JSON.stringify(params.payload),
      })
    );
  }
}
