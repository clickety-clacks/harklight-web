import type { AppMemory } from './ui/App';

const key = 'harklight.add-account-drafts';

// Hold the draft for the Hosted round trip only. IndexedDB can store picked files
// alongside the text, and the key in sessionStorage belongs to the initiating tab.
function access(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest) {
  return new Promise<unknown>((resolve, reject) => {
    const open = indexedDB.open(key, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('drafts');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('drafts', mode);
        const result = action(tx.objectStore('drafts'));
        tx.oncomplete = () => { db.close(); resolve(result.result); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}

export async function holdAddAccountDrafts(memories: Iterable<[string, AppMemory]>) {
  const items = new Map<string, AppMemory>();
  for (const [id, memory] of memories) {
    const records = memory.questions && new Map([...memory.questions.records]
      .filter(([, record]) => record.entered && !record.committed && !record.operationKey));
    if (memory.drafts.size || records?.size) {
      const questions = records?.size ? { records, listeners: new Set<() => void>(), sending: false } : null;
      items.set(id, { drafts: memory.drafts, questions });
    }
  }
  if (!items.size) return;
  const ticket = crypto.randomUUID();
  await access('readwrite', (store) => store.put(items, ticket));
  try {
    sessionStorage.setItem(key, ticket);
  } catch (error) {
    await access('readwrite', (store) => store.delete(ticket));
    throw error;
  }
}

export async function takeAddAccountDrafts(): Promise<Map<string, AppMemory> | undefined> {
  try {
    const ticket = sessionStorage.getItem(key);
    if (!ticket) return;
    const items = await access('readwrite', (store) => {
      const result = store.get(ticket);
      store.delete(ticket);
      return result;
    }) as Map<string, AppMemory> | undefined;
    if (sessionStorage.getItem(key) === ticket) sessionStorage.removeItem(key);
    return items;
  } catch {
    return undefined;
  }
}
