export class AppError extends Error {
  constructor(status, message, code = 'APP_ERROR') {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

export class StorageConflictError extends Error {
  constructor(message = 'Storage write conflict, please retry') {
    super(message);
    this.name = 'StorageConflictError';
    this.status = 409;
    this.code = 'STORAGE_CONFLICT';
  }
}

export function isStorageConflict(err) {
  return Boolean(err) && (err instanceof StorageConflictError || err.code === 'STORAGE_CONFLICT');
}
