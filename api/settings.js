import { getRepository } from '../lib/runtime.js';
import { handle, sendJson, parseBody, requireAuth, requireMethod } from '../lib/http.js';

export default handle(async (req, res) => {
  const method = requireMethod(req, ['GET', 'PUT']);
  requireAuth(req);
  const repo = getRepository();

  if (method === 'GET') {
    sendJson(res, 200, { settings: await repo.getSettings() });
    return;
  }

  const body = await parseBody(req);
  const settings = await repo.saveSettings(body);
  sendJson(res, 200, { settings });
});
