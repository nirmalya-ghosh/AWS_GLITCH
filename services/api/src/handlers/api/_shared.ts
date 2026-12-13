import { ZodError } from 'zod';
import { AwsDynamoTreasuryStore } from '../../adapters/aws-store.js';
import { extractAuthFromApiGatewayEvent, HttpError } from '../../lib/auth.js';
import { ClubTreasuryService } from '../../lib/core-service.js';
import { logger } from '../../lib/logger.js';

export interface ApiGwHttpEvent {
  requestContext: {
    http: { method: string; path: string };
    authorizer?: { jwt?: { claims?: Record<string, string | string[]> } };
  };
  rawPath?: string;
  pathParameters?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  body?: string | null;
}

export interface ApiGwHttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

let cachedService: ClubTreasuryService | null = null;
let cachedStore: AwsDynamoTreasuryStore | null = null;

export function getAwsService(): { service: ClubTreasuryService; store: AwsDynamoTreasuryStore } {
  if (!cachedStore || !cachedService) {
    cachedStore = new AwsDynamoTreasuryStore();
    cachedService = new ClubTreasuryService(cachedStore);
  }
  return { service: cachedService, store: cachedStore };
}

export function jsonResponse(statusCode: number, data: unknown): ApiGwHttpResponse {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
}

export async function withApiHandler(
  event: ApiGwHttpEvent,
  fn: (ctx: {
    actor: ReturnType<typeof extractAuthFromApiGatewayEvent>;
    service: ClubTreasuryService;
    store: AwsDynamoTreasuryStore;
    body: unknown;
  }) => Promise<unknown>
): Promise<ApiGwHttpResponse> {
  try {
    const actor = extractAuthFromApiGatewayEvent(event);
    const { service, store } = getAwsService();
    const body = event.body ? (JSON.parse(event.body) as unknown) : {};
    const result = await fn({ actor, service, store, body });
    return jsonResponse(200, result);
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse(err.statusCode, {
        error: err.message,
        code: err.code,
        details: err.details,
      });
    }
    if (err instanceof ZodError) {
      return jsonResponse(400, {
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: err.flatten(),
      });
    }
    logger.error('Unhandled API Lambda error', { error: String(err) });
    return jsonResponse(500, { error: 'Internal server error', code: 'INTERNAL_ERROR' });
  }
}
