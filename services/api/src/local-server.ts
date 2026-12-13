import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { ZodError } from 'zod';
import { LocalTreasuryStore } from './adapters/local-store.js';
import { DEMO_PERSONAS, extractLocalAuthFromHeaders, HttpError } from './lib/auth.js';
import { ClubTreasuryService } from './lib/core-service.js';
import { logger } from './lib/logger.js';

export function createLocalApiServer(options?: {
  dataDir?: string;
  baseUrl?: string;
  port?: number;
}) {
  const port = options?.port ?? Number(process.env.API_PORT ?? 4000);
  const baseUrl = options?.baseUrl ?? `http://localhost:${port}`;
  const store = new LocalTreasuryStore({
    dataDir: options?.dataDir,
    baseUrl,
  });
  const service = new ClubTreasuryService(store);

  const sendJson = (res: ServerResponse, status: number, payload: unknown) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization,x-demo-user',
    });
    res.end(JSON.stringify(payload));
  };

  const readRawBody = (req: IncomingMessage): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > 12 * 1024 * 1024) {
          reject(new HttpError(413, 'Payload exceeds 12MB limit', 'PAYLOAD_TOO_LARGE'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });

  const readJsonBody = async (req: IncomingMessage): Promise<unknown> => {
    const raw = await readRawBody(req);
    if (raw.length === 0) return {};
    try {
      return JSON.parse(raw.toString('utf8'));
    } catch {
      throw new HttpError(400, 'Invalid JSON body', 'INVALID_JSON');
    }
  };

  const server = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,Authorization,x-demo-user',
      });
      res.end();
      return;
    }

    try {
      const url = new URL(req.url ?? '/', baseUrl);
      const path = url.pathname;

      if (method === 'GET' && path === '/health') {
        sendJson(res, 200, { ok: true, mode: 'local', timestamp: new Date().toISOString() });
        return;
      }

      if (method === 'GET' && path === '/personas') {
        sendJson(res, 200, { personas: Object.values(DEMO_PERSONAS) });
        return;
      }

      // Local Presigned S3 PUT/GET simulation
      if (method === 'PUT' && path === '/local-s3/upload') {
        const key = url.searchParams.get('key');
        const mimeType = url.searchParams.get('mimeType') ?? 'application/octet-stream';
        const exp = Number(url.searchParams.get('exp') ?? '0');
        if (!key || Date.now() > exp) {
          throw new HttpError(403, 'Presigned upload URL expired or invalid', 'PRESIGNED_EXPIRED');
        }
        const raw = await readRawBody(req);
        await store.putReceiptObject(key, raw, mimeType);
        sendJson(res, 200, { ok: true, key, sizeBytes: raw.length });
        return;
      }

      if (method === 'GET' && path === '/local-s3/object') {
        const key = url.searchParams.get('key');
        const exp = Number(url.searchParams.get('exp') ?? '0');
        if (!key || Date.now() > exp) {
          throw new HttpError(403, 'Presigned GET URL expired or invalid', 'PRESIGNED_EXPIRED');
        }
        const obj = await store.getReceiptObject(key);
        if (!obj) {
          throw new HttpError(404, 'Receipt object not found', 'NOT_FOUND');
        }
        const contentType =
          obj.bytes.subarray(0, 5).toString('utf8').startsWith('<svg')
            ? 'image/svg+xml'
            : obj.mimeType;
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=60',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(obj.bytes);
        return;
      }

      // Authenticated API routes
      const actor = extractLocalAuthFromHeaders(req.headers);

      if (method === 'GET' && path === '/overview') {
        sendJson(res, 200, await service.getOverview(actor));
        return;
      }

      if (method === 'GET' && path === '/events') {
        sendJson(res, 200, { events: await service.listEvents(actor) });
        return;
      }

      if (method === 'POST' && path === '/events') {
        const body = await readJsonBody(req);
        sendJson(res, 201, { event: await service.createEvent(actor, body) });
        return;
      }

      const eventBudgetMatch = path.match(/^\/events\/([^/]+)\/budget$/);
      if (method === 'PATCH' && eventBudgetMatch) {
        const body = await readJsonBody(req);
        sendJson(res, 200, {
          event: await service.updateEventBudget(actor, decodeURIComponent(eventBudgetMatch[1]), body),
        });
        return;
      }

      if (method === 'POST' && path === '/receipts/presign') {
        const body = await readJsonBody(req);
        sendJson(res, 200, await service.presignReceiptUpload(actor, body));
        return;
      }

      if (method === 'POST' && path === '/receipts/analyze-preview') {
        const body = (await readJsonBody(req)) as {
          receiptKey: string;
          fileName: string;
          mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
          eventId?: string;
          claimedAmount?: number;
        };
        sendJson(res, 200, await service.previewReceiptAi(actor, body));
        return;
      }

      if (method === 'GET' && path === '/claims') {
        sendJson(res, 200, {
          claims: await service.listClaims(actor, {
            status: url.searchParams.get('status') ?? undefined,
            eventId: url.searchParams.get('eventId') ?? undefined,
            mineOnly: url.searchParams.get('mine') === 'true',
          }),
        });
        return;
      }

      if (method === 'POST' && path === '/claims') {
        const body = await readJsonBody(req);
        sendJson(res, 201, { claim: await service.createClaim(actor, body) });
        return;
      }

      const claimReceiptMatch = path.match(/^\/claims\/([^/]+)\/receipt-url$/);
      if (method === 'GET' && claimReceiptMatch) {
        sendJson(
          res,
          200,
          await service.getReceiptPresignedUrl(actor, decodeURIComponent(claimReceiptMatch[1]))
        );
        return;
      }

      const claimDecisionMatch = path.match(/^\/claims\/([^/]+)\/decision$/);
      if (method === 'POST' && claimDecisionMatch) {
        const body = await readJsonBody(req);
        sendJson(res, 200, {
          claim: await service.submitReviewDecision(actor, decodeURIComponent(claimDecisionMatch[1]), body),
        });
        return;
      }

      const claimClarifyMatch = path.match(/^\/claims\/([^/]+)\/clarify$/);
      if (method === 'POST' && claimClarifyMatch) {
        const body = await readJsonBody(req);
        sendJson(res, 200, {
          claim: await service.submitClarificationReply(
            actor,
            decodeURIComponent(claimClarifyMatch[1]),
            body
          ),
        });
        return;
      }

      const claimPayoutRecordMatch = path.match(/^\/claims\/([^/]+)\/payout-record$/);
      if (method === 'POST' && claimPayoutRecordMatch) {
        const body = await readJsonBody(req);
        sendJson(res, 200, {
          claim: await service.recordOfflinePayout(
            actor,
            decodeURIComponent(claimPayoutRecordMatch[1]),
            body
          ),
        });
        return;
      }

      const claimDetailMatch = path.match(/^\/claims\/([^/]+)$/);
      if (method === 'GET' && claimDetailMatch) {
        sendJson(
          res,
          200,
          await service.getClaimDetail(actor, decodeURIComponent(claimDetailMatch[1]))
        );
        return;
      }

      if (method === 'GET' && path === '/payout-details/me') {
        sendJson(res, 200, { profile: await service.getMyPayoutProfile(actor) });
        return;
      }

      if (method === 'PUT' && path === '/payout-details/me') {
        const body = await readJsonBody(req);
        sendJson(res, 200, { profile: await service.saveMyPayoutProfile(actor, body) });
        return;
      }

      if (method === 'POST' && path === '/payout-details/reveal') {
        const body = await readJsonBody(req);
        sendJson(res, 200, await service.revealPayoutDetails(actor, body));
        return;
      }

      if (method === 'GET' && path === '/reports') {
        const eventId = url.searchParams.get('eventId') ?? undefined;
        sendJson(res, 200, { reports: await service.listSpendReports(actor, eventId) });
        return;
      }

      if (method === 'POST' && path === '/reports/generate') {
        const body = await readJsonBody(req);
        sendJson(res, 201, { report: await service.generateSpendReport(actor, body) });
        return;
      }

      if (method === 'POST' && path === '/analytics/athena') {
        const body = await readJsonBody(req);
        sendJson(res, 200, await service.runAthenaAnalytics(actor, body));
        return;
      }

      if (method === 'GET' && path === '/audit') {
        const eventId = url.searchParams.get('eventId') ?? undefined;
        sendJson(res, 200, await service.getAuditTrail(actor, eventId));
        return;
      }

      if (method === 'GET' && path === '/notifications') {
        sendJson(res, 200, { notifications: await store.listNotifications() });
        return;
      }

      if (method === 'POST' && path === '/sla/scan') {
        sendJson(res, 200, await service.simulateSlaScan(actor));
        return;
      }

      if (method === 'POST' && path === '/demo/reset') {
        await store.resetDemoData();
        sendJson(res, 200, { ok: true, message: 'Demo workspace reset to clean seeded state.' });
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${path}`, code: 'NOT_FOUND' });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.statusCode, {
          error: err.message,
          code: err.code,
          details: err.details,
        });
        return;
      }
      if (err instanceof ZodError) {
        sendJson(res, 400, {
          error: 'Validation failed',
          code: 'VALIDATION_ERROR',
          details: err.flatten(),
        });
        return;
      }
      logger.error('Unhandled local server error', { error: String(err) });
      sendJson(res, 500, { error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  });

  return { server, store, service, port, baseUrl };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server, port } = createLocalApiServer();
  server.listen(port, () => {
    logger.info(`Club Treasury Local API listening on http://localhost:${port}`);
  });
}
