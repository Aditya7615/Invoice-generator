import { getRepository } from '../lib/runtime.js';
import { handle, sendJson, requireAuth, requireMethod } from '../lib/http.js';

export default handle(async (req, res) => {
  requireMethod(req, ['GET']);
  requireAuth(req);
  const data = await getRepository().bootstrap();
  sendJson(res, 200, data);
});
