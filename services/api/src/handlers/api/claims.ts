import { type ApiGwHttpEvent, withApiHandler } from './_shared.js';

export const handler = (event: ApiGwHttpEvent) =>
  withApiHandler(event, async ({ actor, service, body }) => {
    const method = event.requestContext.http.method;
    const claimId = event.pathParameters?.claimId;
    const rawPath = event.rawPath ?? event.requestContext.http.path ?? '';

    if (method === 'GET' && claimId && rawPath.endsWith('/receipt-url')) {
      return service.getReceiptPresignedUrl(actor, claimId);
    }
    if (method === 'GET' && claimId) {
      return service.getClaimDetail(actor, claimId);
    }
    if (method === 'GET') {
      const qs = event.queryStringParameters ?? {};
      return {
        claims: await service.listClaims(actor, {
          status: qs.status,
          eventId: qs.eventId,
          mineOnly: qs.mine === 'true',
        }),
      };
    }
    if (method === 'POST') {
      return { claim: await service.createClaim(actor, body) };
    }
    return { ok: true };
  });
