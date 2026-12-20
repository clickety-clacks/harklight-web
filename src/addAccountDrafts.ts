import type { AppMemory } from './ui/App';

const key = 'harklight.add-account-drafts';

interface SavedDraft {
  ticket: string;
  memory: AppMemory;
}

// Keep one entry per account, including picked files. A ticket in sessionStorage
// allows only the tab returning from Hosted sign-in to restore its saved drafts.
function update<T>(action: (store: IDBObjectStore) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(key, 2);
    open.onupgradeneeded = () => {
      if (open.result.objectStoreNames.contains('drafts')) open.result.deleteObjectStore('drafts');
      open.result.createObjectStore('accounts');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('accounts', 'readwrite');
        const result = action(tx.objectStore('accounts'));
        tx.oncomplete = () => { db.close(); resolve(result); };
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
  sessionStorage.setItem(key, ticket);
  try {
    await update((store) => {
      for (const [id, memory] of items) store.put({ ticket, memory } satisfies SavedDraft, id);
    });
  } catch (error) {
    sessionStorage.removeItem(key);
    throw error;
  }
}

export async function takeAddAccountDrafts(opening?: string): Promise<Map<string, AppMemory>> {
  const memories = new Map<string, AppMemory>();
  try {
    const ticket = sessionStorage.getItem(key);
    if (ticket) sessionStorage.removeItem(key);
    if (!ticket && !opening) return memories;
    await update((store) => {
      if (!ticket) {
        store.delete(opening!);
        return;
      }
      const scan = store.openCursor();
      scan.onsuccess = () => {
        const entry = scan.result;
        if (!entry) return;
        const id = entry.key as string;
        const saved = entry.value as SavedDraft;
        if (saved.ticket === ticket) memories.set(id, saved.memory);
        if (saved.ticket === ticket || id === opening) entry.delete();
        entry.continue();
      };
    });
  } catch {
    // Draft storage is best effort when the browser does not allow it.
  }
  return memories;
}

export async function clearAddAccountDraft(account: string): Promise<void> {
  try {
    await update((store) => store.delete(account));
  } catch {
    // Signing out or switching can still proceed without storage access.
  }
}
