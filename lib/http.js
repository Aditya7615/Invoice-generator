import crypto from 'node:crypto';
import { AppError } from './errors.js';

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

export async function parseBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (!req.body.trim()) return {};
      try {
        return JSON.parse(req.body);
      } catch {
        throw new AppError(400, 'Invalid JSON in request body.', 'INVALID_JSON');
      }
    }
    if (typeof req.body === 'object') return req.body;
    throw new AppError(400, 'Request body must be a JSON object.', 'INVALID_JSON');
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 512 * 1024) {
      throw new AppError(413, 'Request body is too large (max 512 KB).', 'PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(400, 'Invalid JSON in request body.', 'INVALID_JSON');
  }
}

export function getQuery(req) {
  const url = new URL(req.url || '/', 'http://localhost');
  const params = Object.fromEntries(url.searchParams.entries());
  return { ...params, ...(req.query || {}) };
}

export function requireAuth(req) {
  const expected = process.env.SHOP_PIN;
  if (!expected) return;
  const headers = req.headers || {};
  const provided = headers['x-shop-pin'] ?? headers['X-Shop-Pin'] ?? '';
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length || a.length === 0 || !crypto.timingSafeEqual(a, b)) {
    throw new AppError(401, 'Please enter your shop PIN to continue.', 'UNAUTHORIZED');
  }
}

export function requireMethod(req, methods) {
  const method = String(req.method || 'GET').toUpperCase();
  if (!methods.includes(method)) {
    throw new AppError(405, `Method ${method} is not allowed.`, 'METHOD_NOT_ALLOWED');
  }
  return method;
}

export function handle(handler) {
  return async function route(req, res) {
    try {
      await handler(req, res);
    } catch (err) {
      const status = Number(err?.status) || (err instanceof AppError ? err.status : 500);
      const safeStatus = status >= 400 && status < 600 ? status : 500;
      if (safeStatus >= 500) {
        console.error('API error:', err?.stack || err);
      }
      sendJson(res, safeStatus, {
        error: safeStatus >= 500 && !err?.status ? 'Unexpected server error. Please try again.' : err.message,
        code: err?.code || 'INTERNAL_ERROR',
      });
    }
  };
}
