import { api } from "./api";

const dbName = "event_schedule_source_images";
const storeName = "source_images";
const dbVersion = 1;

type CachedSourceImage = {
  sourceId: string;
  blob: Blob;
  mimeType: string;
  size: number;
  updatedAt: number;
};

let dbPromise: Promise<IDBDatabase | null> | null = null;
const remoteLoads = new Map<string, Promise<Blob>>();

function openImageCache() {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    const request = window.indexedDB.open(dbName, dbVersion);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName, { keyPath: "sourceId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });

  return dbPromise;
}

function runStoreRequest<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
) {
  return openImageCache().then((db) => new Promise<T | null>((resolve) => {
    if (!db) {
      resolve(null);
      return;
    }

    const transaction = db.transaction(storeName, mode);
    const request = action(transaction.objectStore(storeName));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    transaction.onerror = () => resolve(null);
  }));
}

export async function cacheSourceImageFile(sourceId: string | null | undefined, blob: Blob) {
  if (!sourceId) return;
  const record: CachedSourceImage = {
    sourceId,
    blob,
    mimeType: blob.type || "application/octet-stream",
    size: blob.size,
    updatedAt: Date.now(),
  };
  await runStoreRequest("readwrite", (store) => store.put(record));
}

export async function getCachedSourceImageBlob(sourceId: string) {
  const record = await runStoreRequest<CachedSourceImage>("readonly", (store) => store.get(sourceId));
  if (!record?.blob) return null;
  return record.blob;
}

export async function loadSourceImageBlob(sourceId: string) {
  const cached = await getCachedSourceImageBlob(sourceId);
  if (cached) return cached;

  const existingLoad = remoteLoads.get(sourceId);
  if (existingLoad) return existingLoad;

  const nextLoad = api.sourceFile(sourceId)
    .then(async (blob) => {
      await cacheSourceImageFile(sourceId, blob);
      return blob;
    })
    .finally(() => {
      remoteLoads.delete(sourceId);
    });
  remoteLoads.set(sourceId, nextLoad);
  return nextLoad;
}
