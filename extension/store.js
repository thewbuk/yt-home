// Private storage for the service worker: the setup, the server's token, the Claude API key and, when Discover runs in the
// browser, your watch history. It is in IndexedDB because the scripts on youtube.com can read chrome.storage.local.
{
  let db;
  const open = () => db ||= new Promise((ok, no) => {
    const r = indexedDB.open("yt-home", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { db = null; no(r.error); };
  });
  const tx = async (mode, fn) => {
    const s = (await open()).transaction("kv", mode).objectStore("kv"), r = fn(s);
    return new Promise((ok, no) => { s.transaction.oncomplete = () => ok(r.result); s.transaction.onerror = s.transaction.onabort = () => no(s.transaction.error); });
  };
  self.YTH_STORE = {
    get: async (key, fallback = null) => (await tx("readonly", s => s.get(key))) ?? fallback,
    set: (key, value) => tx("readwrite", s => value == null ? s.delete(key) : s.put(value, key)),
  };
}
