import { type ApiGwHttpEvent, withApiHandler } from './_shared.js';

export const handler = (event: ApiGwHttpEvent) =>
  withApiHandler(event, async ({ actor, service, body }) => {
    if (event.requestContext.http.method === 'GET') {
      const eventId = event.queryStringParameters?.eventId;
      return { reports: await service.listSpendReports(actor, eventId) };
    }
    return { report: await service.generateSpendReport(actor, body) };
  });
