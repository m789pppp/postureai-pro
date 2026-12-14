/**
 * Photos for Side check stay on this device, in IndexedDB, so the same photo can be
 * measured again later or opened in Kinovea. Nothing is uploaded.
 */
const DB = "posmoz-sidecheck", STORE = "photos";

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export const putPhoto = (id, blob) => run("readwrite", s => s.put(blob, id));
export const getPhoto = id => run("readonly", s => s.get(id));
export const deletePhoto = id => run("readwrite", s => s.delete(id));
