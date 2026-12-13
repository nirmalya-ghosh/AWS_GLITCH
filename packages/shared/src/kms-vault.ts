import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type {
  PayoutDetailsPlaintext,
  PayoutVaultEncryptedRecord,
  PayoutVaultMasked,
} from './schemas.js';

export interface KmsEnvelopeAdapter {
  kmsKeyId: string;
  generateDataKey(): Promise<{ plaintextKey: Buffer; encryptedKeyB64: string }>;
  decryptDataKey(encryptedKeyB64: string): Promise<Buffer>;
}

/**
 * Local KMS envelope adapter using AES-256-GCM key wrapping derived from
 * a local dev master secret. Used strictly when APP_MODE=local.
 */
export function createLocalKmsAdapter(
  masterSecret = process.env.LOCAL_KMS_MASTER_SECRET ?? 'club-treasury-local-dev-kms-master-v1'
): KmsEnvelopeAdapter {
  const kek = createHash('sha256').update(masterSecret, 'utf8').digest();
  return {
    kmsKeyId: 'alias/club-treasury-local-cmk',
    async generateDataKey() {
      const dek = randomBytes(32);
      const wrapIv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', kek, wrapIv);
      const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
      const tag = cipher.getAuthTag();
      const packed = Buffer.concat([wrapIv, tag, wrapped]).toString('base64');
      return { plaintextKey: dek, encryptedKeyB64: packed };
    },
    async decryptDataKey(encryptedKeyB64: string) {
      const buf = Buffer.from(encryptedKeyB64, 'base64');
      const wrapIv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const wrapped = buf.subarray(28);
      const decipher = createDecipheriv('aes-256-gcm', kek, wrapIv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(wrapped), decipher.final()]);
    },
  };
}

export function maskBankAccount(accountNumber: string): string {
  const clean = accountNumber.replace(/\s+/g, '');
  if (clean.length <= 4) return `•••• ${clean}`;
  return `•••• ${clean.slice(-4)}`;
}

export function maskIfsc(ifscCode: string): string {
  const clean = ifscCode.trim().toUpperCase();
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}••••${clean.slice(-2)}`;
}

export function maskUpiId(upiId: string): string {
  const [handle, provider] = upiId.split('@');
  if (!provider) return '••••';
  const visiblePrefix = handle.slice(0, Math.min(2, handle.length));
  return `${visiblePrefix}••••@${provider}`;
}

const SENSITIVE_KEYS = new Set([
  'accountNumber',
  'ifscCode',
  'upiId',
  'encryptedPayload',
  'encryptedDataKey',
  'taskToken',
  'authorization',
]);

/**
 * Recursively strips or masks PII fields before emitting structured logs.
 */
export function redactSensitiveFields<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveFields(item)) as unknown as T;
  }
  if (input !== null && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveFields(v);
      }
    }
    return out as T;
  }
  return input;
}

export async function encryptPayoutEnvelope(
  userId: string,
  plaintext: PayoutDetailsPlaintext,
  kms: KmsEnvelopeAdapter,
  updatedAt = new Date().toISOString()
): Promise<PayoutVaultEncryptedRecord> {
  const { plaintextKey, encryptedKeyB64 } = await kms.generateDataKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', plaintextKey, iv);
  cipher.setAAD(Buffer.from(`PAYOUT_VAULT#${userId}`, 'utf8'));

  const encoded = Buffer.from(JSON.stringify(plaintext), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(encoded), cipher.final()]);
  const authTag = cipher.getAuthTag();
  plaintextKey.fill(0);

  return {
    userId,
    accountHolderName: plaintext.accountHolderName,
    bankName: plaintext.bankName,
    maskedAccount: maskBankAccount(plaintext.accountNumber),
    maskedIfsc: maskIfsc(plaintext.ifscCode),
    maskedUpi: maskUpiId(plaintext.upiId),
    hasPayoutProfile: true,
    updatedAt,
    encryptedPayload: ciphertext.toString('base64'),
    encryptedDataKey: encryptedKeyB64,
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    kmsKeyId: kms.kmsKeyId,
  };
}

export async function decryptPayoutEnvelope(
  record: PayoutVaultEncryptedRecord,
  kms: KmsEnvelopeAdapter
): Promise<PayoutDetailsPlaintext> {
  const dek = await kms.decryptDataKey(record.encryptedDataKey);
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      dek,
      Buffer.from(record.iv, 'base64')
    );
    decipher.setAAD(Buffer.from(`PAYOUT_VAULT#${record.userId}`, 'utf8'));
    decipher.setAuthTag(Buffer.from(record.authTag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(record.encryptedPayload, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString('utf8')) as PayoutDetailsPlaintext;
  } finally {
    dek.fill(0);
  }
}

export function toMaskedPayoutProfile(
  record: PayoutVaultEncryptedRecord | null | undefined,
  userId: string
): PayoutVaultMasked {
  if (!record) {
    return {
      userId,
      accountHolderName: 'Not configured',
      bankName: 'Not configured',
      maskedAccount: '•••• ----',
      maskedIfsc: '----',
      maskedUpi: 'not-configured',
      hasPayoutProfile: false,
      updatedAt: '',
    };
  }
  return {
    userId: record.userId,
    accountHolderName: record.accountHolderName,
    bankName: record.bankName,
    maskedAccount: record.maskedAccount,
    maskedIfsc: record.maskedIfsc,
    maskedUpi: record.maskedUpi,
    hasPayoutProfile: true,
    updatedAt: record.updatedAt,
  };
}
