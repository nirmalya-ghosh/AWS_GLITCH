import { type ApiGwHttpEvent, withApiHandler } from './_shared.js';

export const handler = (event: ApiGwHttpEvent) =>
  withApiHandler(event, async ({ actor, service, body }) => {
    if (event.requestContext.http.method === 'GET') {
      return { profile: await service.getMyPayoutProfile(actor) };
    }
    return { profile: await service.saveMyPayoutProfile(actor, body) };
  });
