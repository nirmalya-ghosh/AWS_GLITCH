import { type ApiGwHttpEvent, withApiHandler } from './_shared.js';

export const handler = (event: ApiGwHttpEvent) =>
  withApiHandler(event, async ({ actor, service }) => {
    const eventId = event.queryStringParameters?.eventId;
    return service.getAuditTrail(actor, eventId);
  });
