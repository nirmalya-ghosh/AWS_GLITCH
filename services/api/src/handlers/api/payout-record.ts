import { HttpError } from '../../lib/auth.js';
import { type ApiGwHttpEvent, withApiHandler } from './_shared.js';

export const handler = (event: ApiGwHttpEvent) =>
  withApiHandler(event, async ({ actor, service, body }) => {
    const claimId = event.pathParameters?.claimId;
    if (!claimId) throw new HttpError(400, 'Missing claimId', 'MISSING_PARAM');
    return { claim: await service.recordOfflinePayout(actor, claimId, body) };
  });
