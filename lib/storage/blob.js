import { get, put, del, list, BlobError } from '@vercel/blob';
import { AppError, StorageConflictError } from '../errors.js';

function isPreconditionFailure(err) {
  if (!err) return false;
  if (err.name === 'BlobPreconditionFailedError') return true;
  const status = err.status || err.statusCode;
  if (status === 409 || status === 412) return true;
  const msg = String(err.message || '');
  return /precondition|already exists|conditional|does not match/i.test(msg);
}

function wrapBlobError(err) {
  if (isPreconditionFailure(err)) return new StorageConflictError(err.message);
  if (err instanceof AppError) return err;
  console.error('Vercel Blob error:', err?.name, err?.message);
  return new AppError(503, 'Cloud storage is temporarily unreachable. Please try again in a moment.', 'STORAGE_UNAVAILABLE');
}

function cleanEtag(value) {
  const s = String(value || '')
    .trim()
    .replace(/^W\//i, '')
    .replace(/^"|"$/g, '')
    .trim();
  return s || null;
}

export function createBlobStorage({ token, access = 'private' } = {}) {
  const opts = token ? { token } : {};

  return {
    kind: 'vercel-blob',

    async readJson(key) {
      try {
        const result = await get(key, { access, useCache: false, ...opts });
        if (!result || result.statusCode !== 200 || !result.stream) return null;
        const text = await new Response(result.stream).text();
        const etag = cleanEtag(result.blob?.etag || result.headers?.get?.('etag'));
        return { data: JSON.parse(text), etag };
      } catch (err) {
        if (err?.name === 'BlobNotFoundError' || err?.status === 404) return null;
        throw wrapBlobError(err);
      }
    },

    async writeJson(key, data, { allowOverwrite = true, ifMatch } = {}) {
      try {
        const putOpts = {
          access,
          addRandomSuffix: false,
          contentType: 'application/json; charset=utf-8',
          cacheControlMaxAge: 60,
          ...opts,
        };
        if (ifMatch !== undefined && ifMatch !== null) {
          putOpts.ifMatch = ifMatch;
        } else {
          putOpts.allowOverwrite = Boolean(allowOverwrite);
        }
        const result = await put(key, JSON.stringify(data), putOpts);
        return { etag: cleanEtag(result?.etag) };
      } catch (err) {
        throw wrapBlobError(err);
      }
    },

    async deleteJson(key, { ifMatch } = {}) {
      try {
        const delOpts = ifMatch !== undefined && ifMatch !== null ? { ...opts, ifMatch } : opts;
        await del(key, delOpts);
        return true;
      } catch (err) {
        if (ifMatch !== undefined && ifMatch !== null && isPreconditionFailure(err)) return false;
        throw wrapBlobError(err);
      }
    },

    async listKeys(prefix = '') {
      try {
        const keys = [];
        let cursor;
        do {
          const page = await list({ prefix, limit: 1000, cursor, ...opts });
          for (const b of page.blobs || []) keys.push(b.pathname);
          cursor = page.hasMore ? page.cursor : undefined;
        } while (cursor);
        return keys.sort();
      } catch (err) {
        if (err instanceof BlobError) throw wrapBlobError(err);
        throw wrapBlobError(err);
      }
    },
  };
}
