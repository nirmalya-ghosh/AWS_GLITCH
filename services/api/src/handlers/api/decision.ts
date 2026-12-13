import { HttpError } from '../../lib/auth.js';
import { type ApiGwHttpEvent, withApiHandler } from './_shared.js';

export const handler = (event: ApiGwHttpEvent) =>
  withApiHandler(event, async ({ actor, service, body }) => {
    const claimId = event.pathParameters?.claimId;
    if (!claimId) throw new HttpError(400, 'Missing claimId', 'MISSING_PARAM');

    const rawPath = event.rawPath ?? event.requestContext.http.path ?? '';
    if (rawPath.endsWith('/clarify')) {
      return { claim: await service.submitClarificationReply(actor, claimId, body) };
    }
    return { claim: await service.submitReviewDecision(actor, claimId, body) };
  });
