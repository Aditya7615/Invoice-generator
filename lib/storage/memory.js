import { StorageConflictError } from '../errors.js';

export function createMemoryStorage() {
  const map = new Map();
  let seq = 0;

  return {
    kind: 'memory',

    async readJson(key) {
      const entry = map.get(key);
      if (!entry) return null;
      return { data: structuredClone(entry.data), etag: entry.etag };
    },

    async writeJson(key, data, { allowOverwrite = true, ifMatch } = {}) {
      const current = map.get(key);
      if (ifMatch !== undefined && ifMatch !== null) {
        if (!current || current.etag !== ifMatch) {
          throw new StorageConflictError(`Precondition failed for ${key}`);
        }
      } else if (!allowOverwrite && current) {
        throw new StorageConflictError(`Key already exists: ${key}`);
      }
      seq += 1;
      const etag = `mem-${seq}`;
      map.set(key, { data: structuredClone(data), etag });
      return { etag };
    },

    async deleteJson(key, { ifMatch } = {}) {
      const current = map.get(key);
      if (!current) return false;
      if (ifMatch !== undefined && ifMatch !== null && current.etag !== ifMatch) return false;
      map.delete(key);
      return true;
    },

    async listKeys(prefix = '') {
      return [...map.keys()].filter((k) => k.startsWith(prefix)).sort();
    },
  };
}
