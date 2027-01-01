import { getRepository } from '../lib/runtime.js';
import { handle, sendJson, parseBody, getQuery, requireAuth, requireMethod } from '../lib/http.js';

export default handle(async (req, res) => {
  const method = requireMethod(req, ['GET', 'POST']);
  requireAuth(req);
  const repo = getRepository();

  if (method === 'GET') {
    const q = getQuery(req);
    const result = await repo.listBills({ q: q.q || '', from: q.from || '', to: q.to || '' });
    sendJson(res, 200, { ...result, nextInvoice: await repo.getNextInvoice() });
    return;
  }

  const body = await parseBody(req);
  const result = await repo.createBill(body);
  sendJson(res, 201, result);
});
