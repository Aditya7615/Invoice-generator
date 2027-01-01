import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { StorageConflictError } from '../errors.js';

function safePath(rootDir, key) {
  const normalized = path.posix.normalize(key);
  if (normalized.startsWith('..') || path.isAbsolute(normalized) || normalized.includes('\\')) {
    throw new Error(`Unsafe storage key: ${key}`);
  }
  const full = path.resolve(rootDir, normalized);
  const rootResolved = path.resolve(rootDir);
  if (!full.startsWith(`${rootResolved}${path.sep}`) && full !== rootResolved) {
    throw new Error(`Unsafe storage path: ${key}`);
  }
  return full;
}

function hashBody(body) {
  return crypto.createHash('sha256').update(body).digest('hex');
}

export function createFileStorage({ rootDir }) {
  const locks = new Map();

  async function withKeyLock(key, fn) {
    const prev = locks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    locks.set(key, prev.then(() => current));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(key) === current) locks.delete(key);
    }
  }

  async function readRaw(key) {
    const file = safePath(rootDir, key);
    try {
      const body = await fs.readFile(file, 'utf8');
      return { body, etag: hashBody(body), file };
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async function atomicWrite(file, body) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmp, body, 'utf8');
    await fs.rename(tmp, file);
  }

  return {
    kind: 'filesystem',

    async readJson(key) {
      const raw = await readRaw(key);
      if (!raw) return null;
      return { data: JSON.parse(raw.body), etag: raw.etag };
    },

    async writeJson(key, data, { allowOverwrite = true, ifMatch } = {}) {
      return withKeyLock(key, async () => {
        const current = await readRaw(key);
        if (ifMatch !== undefined && ifMatch !== null) {
          if (!current || current.etag !== ifMatch) {
            throw new StorageConflictError(`Precondition failed for ${key}`);
          }
        } else if (!allowOverwrite && current) {
          throw new StorageConflictError(`Key already exists: ${key}`);
        }
        const body = JSON.stringify(data);
        const file = safePath(rootDir, key);
        await atomicWrite(file, body);
        return { etag: hashBody(body) };
      });
    },

    async deleteJson(key, { ifMatch } = {}) {
      return withKeyLock(key, async () => {
        const current = await readRaw(key);
        if (!current) return false;
        if (ifMatch !== undefined && ifMatch !== null && current.etag !== ifMatch) return false;
        await fs.unlink(current.file);
        return true;
      });
    },

    async listKeys(prefix = '') {
      try {
        const entries = await fs.readdir(path.resolve(rootDir), { recursive: true });
        const prefixNorm = prefix.replace(/\\/g, '/');
        return entries
          .filter((e) => typeof e === 'string' && e.endsWith('.json'))
          .map((e) => e.split(path.sep).join('/'))
          .filter((k) => k.startsWith(prefixNorm))
          .sort();
      } catch (err) {
        if (err.code === 'ENOENT') return [];
        throw err;
      }
    },
  };
}
