import { getRepository } from '../lib/runtime.js';
import { handle, sendJson, parseBody, requireAuth, requireMethod } from '../lib/http.js';

export default handle(async (req, res) => {
  const method = requireMethod(req, ['GET', 'POST']);
  requireAuth(req);
  const repo = getRepository();

  if (method === 'GET') {
    sendJson(res, 200, { nextInvoice: await repo.getNextInvoice() });
    return;
  }

  const body = await parseBody(req);
  const nextInvoice = await repo.setNextInvoice(body.nextInvoice);
  sendJson(res, 200, { nextInvoice });
});
