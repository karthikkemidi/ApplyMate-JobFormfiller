import type { VaultEnvelope } from './crypto';

const DATABASE_NAME = 'applymate-local-vault';
const DATABASE_VERSION = 2;
const STORE_NAME = 'vault';
const DEVICE_KEY_STORE = 'device-keys';
const VAULT_KEY = 'profile';
const DEVICE_UNLOCK_KEY = 'unlock';

let databasePromise: Promise<IDBDatabase> | undefined;

export class VaultConflictError extends Error {
  constructor() {
    super('The vault changed in another Application Autofiller window. Your changes were not saved.');
    this.name = 'VaultConflictError';
  }
}

export async function loadVault(): Promise<VaultEnvelope | null> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(VAULT_KEY) as IDBRequest<VaultEnvelope | undefined>;
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error ?? new Error('Could not read the local vault.'));
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not read the local vault.'));
  });
}

export async function saveVault(
  envelope: VaultEnvelope,
  expectedEnvelope: VaultEnvelope | null,
): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(VAULT_KEY) as IDBRequest<VaultEnvelope | undefined>;
    let conflict = false;
    request.onsuccess = () => {
      const current = request.result ?? null;
      if (!sameEnvelope(current, expectedEnvelope)) {
        conflict = true;
        transaction.abort();
        return;
      }
      store.put(envelope, VAULT_KEY);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not check the current local vault.'));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(conflict
      ? new VaultConflictError()
      : transaction.error ?? new Error('Could not save the local vault.'));
    transaction.onabort = () => reject(conflict
      ? new VaultConflictError()
      : transaction.error ?? new Error('Saving the local vault was cancelled.'));
  });
}

export async function deleteVault(): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction([STORE_NAME, DEVICE_KEY_STORE], 'readwrite');
    transaction.objectStore(STORE_NAME).delete(VAULT_KEY);
    transaction.objectStore(DEVICE_KEY_STORE).delete(DEVICE_UNLOCK_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not delete the local vault.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Deleting the local vault was cancelled.'));
  });
}

export async function loadDeviceKey(): Promise<CryptoKey | null> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(DEVICE_KEY_STORE, 'readonly');
    const request = transaction.objectStore(DEVICE_KEY_STORE).get(DEVICE_UNLOCK_KEY) as IDBRequest<CryptoKey | undefined>;
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error ?? new Error('Could not read the remembered device key.'));
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not read the remembered device key.'));
  });
}

export async function saveDeviceKey(key: CryptoKey): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(DEVICE_KEY_STORE, 'readwrite');
    transaction.objectStore(DEVICE_KEY_STORE).put(key, DEVICE_UNLOCK_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not remember this device key.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Remembering this device key was cancelled.'));
  });
}

export async function deleteDeviceKey(): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(DEVICE_KEY_STORE, 'readwrite');
    transaction.objectStore(DEVICE_KEY_STORE).delete(DEVICE_UNLOCK_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not remove the remembered device key.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Removing the remembered device key was cancelled.'));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;

  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
      if (!request.result.objectStoreNames.contains(DEVICE_KEY_STORE)) {
        request.result.createObjectStore(DEVICE_KEY_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the local vault.'));
    request.onblocked = () => reject(new Error('Close other Application Autofiller tabs to open the local vault.'));
  });

  databasePromise = pending;
  void pending.catch(() => {
    if (databasePromise === pending) databasePromise = undefined;
  });
  return pending;
}

function sameEnvelope(left: VaultEnvelope | null, right: VaultEnvelope | null): boolean {
  if (left === null || right === null) return left === right;
  return JSON.stringify(left) === JSON.stringify(right);
}
