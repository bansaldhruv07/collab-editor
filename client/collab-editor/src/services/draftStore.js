/**
 * Unsent work, kept on this device (IndexedDB) so that it survives a reload, a crash or signing in again. One record per
 * editing tab and document; it is removed once the server has everything in it. See offlineMerge.js for how a record is
 * put back into a document.
 *
 * Nothing here may break editing: where storage is missing or full, calls resolve quietly and the tab works as before.
 */
const DATABASE = "converge";
const STORE = "drafts";
const KEEP_FOR_MS = 30 * 24 * 60 * 60 * 1000;
const LOCK = "converge-draft:";

export const draftKey = (userId, documentId, clientId) => `${userId}|${documentId}|${clientId}`;

const asPromise = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export function createDraftStore(indexedDB = globalThis.indexedDB, locks = navigator.locks) {
  let opening = null;
  const open = () => {
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return opening;
  };
  const run = async (mode, action, fallback) => {
    try {
      const database = await open();
      return await asPromise(action(database.transaction(STORE, mode).objectStore(STORE)));
    } catch {
      opening = null;
      return fallback;
    }
  };

  return {
    save: (draft) => run("readwrite", (store) => store.put({ ...draft, savedAt: Date.now() })),
    remove: (key) => run("readwrite", (store) => store.delete(key)),

    /** This person's records for one document, oldest first. Records left untouched for a month are dropped. */
    async list(userId, documentId) {
      const prefix = draftKey(userId, documentId, "");
      const range = () => IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const found = await run("readonly", (store) => store.getAll(range()), []);
      const oldest = Date.now() - KEEP_FOR_MS;
      for (const draft of found.filter((d) => d.savedAt < oldest)) await this.remove(draft.key);
      return found.filter((d) => d.savedAt >= oldest).sort((a, b) => a.savedAt - b.savedAt);
    },

    /**
     * Marks `owner` (an editing tab) as alive until the returned function is called. `null` if another tab holds it:
     * its record is its own business. Browsers without the Web Locks API treat every record as abandoned.
     */
    claim(owner) {
      if (!locks) return Promise.resolve(() => {});
      return new Promise((resolve) => {
        locks
          .request(`${LOCK}${owner}`, { ifAvailable: true }, (lock) => {
            if (!lock) {
              resolve(null);
              return undefined;
            }
            return new Promise((release) => resolve(release));
          })
          .catch(() => resolve(() => {}));
      });
    },
  };
}

export const draftStore = createDraftStore();
