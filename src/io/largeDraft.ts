// Immutable records. Only the reference in the existing 2D draft slot grants
// recovery. Never enumerate records or recover an unpublished/retired write.
const store = 'snapshots';
const prefix = 'idb:v1:';

export function reference(raw: string | null) {
  return raw?.startsWith('idb:') ? raw : null;
}

function transaction(operation: (snapshots: IDBObjectStore) => IDBRequest, read = false) {
  return new Promise<unknown>((resolve, reject) => {
    const open = indexedDB.open('phaser-gui-tool:2d-drafts', 1);
    let expired = false;
    let tx: IDBTransaction | undefined;
    const timer = setTimeout(() => {
      expired = true;
      try { tx?.abort(); } catch { /* already finished */ }
      reject(new Error('Draft storage timed out'));
    }, 15000);
    function fail(error: unknown) {
      clearTimeout(timer);
      reject(error);
    }
    open.onupgradeneeded = () => open.result.createObjectStore(store);
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        if (expired) return;
        tx = db.transaction(store, read ? 'readonly' : 'readwrite');
        tx.onabort = () => fail(tx?.error);
        const request = operation(tx.objectStore(store));
        // Request success alone is insufficient. The transaction may still abort.
        tx.oncomplete = () => {
          clearTimeout(timer);
          resolve(request.result);
        };
      } catch (error) {
        fail(error);
      } finally {
        db.close();
      }
    };
  });
}

export async function readSnapshot(id: string) {
  if (!/^idb:v1:[0-9a-f]{32}$/.test(id)) throw new Error('Invalid draft reference');
  const raw = await transaction(records => records.get(id), true);
  if (typeof raw !== 'string') throw new Error('Missing draft');
  return raw;
}

export async function stageSnapshot(raw: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = prefix + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  await transaction(records => records.add(raw, id));
  return id;
}

export function retireSnapshot(id: string | null) {
  // The slot has already changed. Cleanup failure can cost space but can
  // never make an old document current again.
  if (id) void transaction(records => records.delete(id)).catch(() => {});
}
