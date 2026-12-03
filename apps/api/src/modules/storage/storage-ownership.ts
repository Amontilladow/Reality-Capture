import { ForbiddenException } from '@nestjs/common';

/**
 * Storage-key ownership check.
 *
 * Every key the API generates has the shape `<companyId>/<type>/<projectId>/<uuid>.<ext>`
 * (StorageService.generateKey). A client-supplied storageKey is only trusted if it sits
 * under the caller's own company AND the project named in the request. Without this, a
 * user could register, read, or (previously) delete another tenant's or another project's
 * object just by knowing or guessing its key.
 *
 * Pure function with no I/O so it is safe to call before any storage or DB access, and
 * a FAILED check must never be followed by a destructive storage operation.
 */
export function isStorageKeyOwnedBy(
  key: unknown,
  companyId: string,
  projectId: string,
  allowedTypes?: readonly string[],
): boolean {
  if (typeof key !== 'string' || key.length === 0 || key.length > 512) return false;
  if (key.startsWith('/') || key.includes('\\') || key.includes('\0')) return false;
  const parts = key.split('/');
  // <companyId>/<type>/<projectId>/<file>
  if (parts.length !== 4) return false;
  const [keyCompany, keyType, keyProject, file] = parts;
  if (keyCompany !== companyId || keyProject !== projectId) return false;
  if (allowedTypes && !allowedTypes.includes(keyType)) return false;
  if (!file || file === '.' || file === '..' || parts.some((p) => p === '..' || p === '.' || p === '')) return false;
  return true;
}

/** Throws 403 when the key is not under the caller's company/project. Never touches storage. */
export function assertStorageKeyOwnedBy(
  key: unknown,
  companyId: string,
  projectId: string,
  allowedTypes?: readonly string[],
): asserts key is string {
  if (!isStorageKeyOwnedBy(key, companyId, projectId, allowedTypes)) {
    throw new ForbiddenException({
      code: 'STORAGE_KEY_NOT_OWNED',
      message: 'The referenced file does not belong to this project.',
    });
  }
}
