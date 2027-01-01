import { getRepository } from '../lib/runtime.js';
import { handle, sendJson, parseBody, getQuery, requireAuth, requireMethod } from '../lib/http.js';

export default handle(async (req, res) => {
  const method = requireMethod(req, ['GET', 'PUT', 'DELETE']);
  requireAuth(req);
  const repo = getRepository();
  const query = getQuery(req);

  let id = query.id;
  let body = {};
  if (method === 'PUT' || method === 'DELETE') {
    body = await parseBody(req);
    id = id || body.id;
  }

  if (method === 'GET') {
    const bill = await repo.getBill(id);
    sendJson(res, 200, { bill });
    return;
  }

  if (method === 'PUT') {
    const result = await repo.updateBill(id, body);
    sendJson(res, 200, result);
    return;
  }

  const result = await repo.deleteBill(id);
  sendJson(res, 200, result);
});
