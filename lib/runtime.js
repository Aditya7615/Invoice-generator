import path from 'node:path';
import { createBillRepository } from './repository.js';
import { createFileStorage } from './storage/file.js';
import { createBlobStorage } from './storage/blob.js';
import { AppError } from './errors.js';

let cachedRepo = null;

export function getStorageKind() {
  if (process.env.BLOB_READ_WRITE_TOKEN) return 'vercel-blob';
  if (process.env.VERCEL && process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN) {
    return 'vercel-blob';
  }
  if (process.env.VERCEL) return 'unconfigured';
  return 'filesystem';
}

function createUnconfiguredStorage() {
  const fail = async () => {
    throw new AppError(
      503,
      'Cloud database is not connected yet. Please connect a Vercel Blob store to this project and set BLOB_READ_WRITE_TOKEN.',
      'STORAGE_UNCONFIGURED'
    );
  };
  return { kind: 'unconfigured', readJson: fail, writeJson: fail, deleteJson: fail, listKeys: fail };
}

export function getRepository() {
  if (globalThis.__INVOICE_REPOSITORY__) return globalThis.__INVOICE_REPOSITORY__;
  if (cachedRepo) return cachedRepo;

  const kind = getStorageKind();
  const prefix =
    process.env.BLOB_PREFIX ||
    (process.env.VERCEL_ENV === 'preview'
      ? 'invoice-app-preview'
      : process.env.VERCEL
        ? 'invoice-app'
        : 'invoice-app-dev');
  let storage;
  if (kind === 'vercel-blob') {
    storage = createBlobStorage({ token: process.env.BLOB_READ_WRITE_TOKEN });
  } else if (kind === 'unconfigured') {
    storage = createUnconfiguredStorage();
  } else {
    storage = createFileStorage({ rootDir: path.resolve(process.env.LOCAL_DATA_DIR || '.data') });
  }
  cachedRepo = createBillRepository(storage, { prefix });
  return cachedRepo;
}
