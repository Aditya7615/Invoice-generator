import { getStorageKind } from '../lib/runtime.js';
import { handle, sendJson, requireMethod } from '../lib/http.js';

export default handle(async (req, res) => {
  requireMethod(req, ['GET']);
  sendJson(res, 200, {
    ok: true,
    service: 'garg-invoice-generator',
    storage: getStorageKind(),
    pinProtected: Boolean(process.env.SHOP_PIN),
    time: new Date().toISOString(),
  });
});
