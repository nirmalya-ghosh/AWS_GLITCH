import { type ApiGwHttpEvent, withApiHandler } from './_shared.js';

export const handler = (event: ApiGwHttpEvent) =>
  withApiHandler(event, async ({ actor, service, body }) => {
    const method = event.requestContext.http.method;
    if (method === 'GET') {
      return { events: await service.listEvents(actor) };
    }
    if (method === 'POST') {
      return { event: await service.createEvent(actor, body) };
    }
    if (method === 'PATCH' && event.pathParameters?.eventId) {
      return {
        event: await service.updateEventBudget(actor, event.pathParameters.eventId, body),
      };
    }
    return { ok: true };
  });
