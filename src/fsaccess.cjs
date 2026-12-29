/* Explicit, revocable folder access for absolute Windows destinations.
 * The File System Access handle lives in origin-scoped IndexedDB; it is never
 * uploaded or placed in GM storage (GM storage cannot clone a handle). */
function createFsAccess() {
  'use strict';
  const DB_NAME = 'xmd-save-handles-v1';
  const STORE = 'handles';
  const KEY = 'default-root';
  let memory = null;
  let reservations = new Set();
  let reserveTail = Promise.resolve();
  const dirIds = new WeakMap();
  let nextDirId = 1;

  const fail = (code, message) => Object.assign(new Error(message), { code });
  function picker() {
    try {
      if (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function') return window.showDirectoryPicker.bind(window);
    } catch (_) { /* sandbox proxy */ }
    try {
      if (typeof unsafeWindow !== 'undefined' && typeof unsafeWindow.showDirectoryPicker === 'function') return unsafeWindow.showDirectoryPicker.bind(unsafeWindow);
    } catch (_) { /* not available in ordinary browsers */ }
    return null;
  }
  function supported() { return typeof indexedDB === 'object' && indexedDB !== null && !!picker(); }
  function label(raw) {
    const text = String(raw || '').trim().replace(/\//g, '\\').replace(/\\+$/, '');
    return /^[a-zA-Z]:$/.test(text) ? text + '\\' : text;
  }
  function sameLabel(a, b) {
    const norm = x => label(x).replace(/\\+$/, '').toLowerCase();
    return norm(a) === norm(b);
  }
  function folderName(raw) {
    const text = label(raw).replace(/\\+$/, '');
    if (/^[a-zA-Z]:$/.test(text)) return text.toUpperCase();
    return text.split('\\').pop() || '';
  }
  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB !== 'object' || !indexedDB) return reject(fail('NO_INDEXED_DB', '浏览器未提供 IndexedDB，无法保存文件夹授权'));
      let request;
      try { request = indexedDB.open(DB_NAME, 1); }
      catch (error) { return reject(fail('NO_INDEXED_DB', '无法打开文件夹授权存储：' + error.message)); }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(fail('NO_INDEXED_DB', '无法读取保存文件夹授权'));
      request.onblocked = () => reject(fail('NO_INDEXED_DB', '文件夹授权存储被另一个页面占用，请关闭旧标签页重试'));
    });
  }
  async function withStore(mode, operation) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        let request;
        const tx = db.transaction(STORE, mode);
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error || fail('NO_INDEXED_DB', '文件夹授权存储失败'));
        tx.onabort = () => reject(tx.error || fail('NO_INDEXED_DB', '文件夹授权存储中断'));
        try { request = operation(tx.objectStore(STORE)); }
        catch (error) { try { tx.abort(); } catch (_) {} reject(error); }
      });
    } finally { db.close(); }
  }
  async function getBinding() {
    if (memory) return memory;
    const record = await withStore('readonly', store => store.get(KEY));
    if (record?.handle && typeof record.handle.queryPermission === 'function') memory = record;
    return memory;
  }
  async function saveBinding(binding) {
    memory = binding;
    await withStore('readwrite', store => store.put(binding, KEY));
  }
  async function permission(handle, request) {
    try {
      const fn = request ? handle.requestPermission : handle.queryPermission;
      if (typeof fn !== 'function') return 'unsupported';
      return await fn.call(handle, { mode: 'readwrite' });
    } catch (_) { return 'denied'; }
  }
  async function authorize(raw) {
    const pick = picker();
    if (!pick) throw fail('NO_FSA', '当前浏览器/脚本管理器不支持文件夹授权写入，请用 Edge/Chrome 的普通窗口，或把保存位置改为相对子文件夹并调整浏览器默认下载目录');
    let handle;
    try {
      handle = await pick({ id: 'xmd-save-root', mode: 'readwrite', startIn: 'downloads' });
    } catch (error) {
      if (error?.name === 'AbortError') throw fail('FOLDER_CANCELLED', '已取消选择保存文件夹');
      throw fail('FOLDER_UNAVAILABLE', '无法打开文件夹选择器：' + (error?.message || error?.name || '未知错误'));
    }
    const wantName = folderName(raw);
    if (handle.name.toLowerCase() !== wantName.toLowerCase()) {
      throw fail('FOLDER_MISMATCH', `你选择的是「${handle.name}」，但保存位置最后一级是「${wantName}」。请重新点击授权，并在选择器中选中「${wantName}」文件夹。`);
    }
    let state = await permission(handle, false);
    if (state !== 'granted') state = await permission(handle, true);
    if (state !== 'granted') throw fail('FOLDER_DENIED', '未获得「' + handle.name + '」文件夹的写入权限');
    const binding = { key: KEY, label: label(raw), handle, grantedAt: Date.now() };
    try {
      await saveBinding(binding);
      return { ...binding, persisted: true };
    } catch (_) {
      // The handle is still usable in this tab; explain if persistence failed.
      memory = binding;
      return { ...binding, persisted: false };
    }
  }
  // pick=true is called directly from a download click / settings button, so
  // the folder picker and permission request keep the user's gesture.
  async function ensure(raw, pick = false) {
    const wanted = label(raw);
    let binding = null;
    try { binding = await getBinding(); } catch (_) { /* storage may be unavailable */ }
    if (binding?.handle && sameLabel(binding.label, wanted)) {
      let state = await permission(binding.handle, false);
      if (state === 'prompt' || state === 'unsupported') state = await permission(binding.handle, true);
      if (state === 'granted') return binding;
      if (!pick) throw fail('FOLDER_DENIED', '保存文件夹的授权已失效。请点击页面上的下载按钮重新授权，或打开设置点击「选择并授权」。');
    }
    if (!pick) throw fail('FOLDER_NOT_BOUND', '这个绝对保存位置尚未授权。请点击页面上的下载按钮选择一次文件夹，或打开设置点击「选择并授权」。');
    return authorize(wanted);
  }

  function directoryId(handle) {
    let id = dirIds.get(handle);
    if (!id) { id = nextDirId++; dirIds.set(handle, id); }
    return id;
  }
  async function fileExists(dir, name) {
    try { await dir.getFileHandle(name); return true; }
    catch (error) {
      if (error?.name === 'NotFoundError') return false;
      throw error;
    }
  }
  // Reserve a browser-like non-overwriting name before opening a stream. The
  // lock covers only the cheap existence probe, not the download itself.
  function reserveName(dir, requested) {
    const task = reserveTail.then(async () => {
      const original = String(requested || '');
      if (!original) throw fail('BAD_NAME', '文件名为空');
      const dot = original.lastIndexOf('.');
      const stem = dot > 0 ? original.slice(0, dot) : original;
      const ext = dot > 0 ? original.slice(dot) : '';
      let n = 0;
      for (;;) {
        const candidate = n === 0 ? original : `${stem} (${n})${ext}`;
        const key = directoryId(dir) + '\u0000' + candidate.toLowerCase();
        if (!reservations.has(key) && !(await fileExists(dir, candidate))) {
          reservations.add(key);
          return candidate;
        }
        n++;
        if (n > 9999) throw fail('NAME_EXHAUSTED', '同名文件太多，无法再生成不覆盖的文件名');
      }
    });
    reserveTail = task.catch(() => {});
    return task;
  }
  async function inspectFile(rawDir, filename) {
    if (!supported()) return { exists: false, reason: 'unsupported' };
    let binding = null;
    try { binding = await getBinding(); } catch (_) { return { exists: false, reason: 'error' }; }
    if (!binding?.handle || !sameLabel(binding.label, rawDir)) {
      return { exists: false, reason: 'mismatch' };
    }
    let state = 'denied';
    try {
      if (typeof binding.handle.queryPermission === 'function') {
        try {
          state = await binding.handle.queryPermission({ mode: 'read' });
        } catch (_) {
          state = await binding.handle.queryPermission({ mode: 'readwrite' });
        }
        if (state !== 'granted' && state !== 'denied' && state !== 'prompt') {
          state = await binding.handle.queryPermission({ mode: 'readwrite' });
        }
      } else {
        state = 'unsupported';
      }
    } catch (_) {
      state = 'denied';
    }
    if (state !== 'granted') return { exists: false, reason: 'no_permission' };
    if (!filename || typeof filename !== 'string') return { exists: false, reason: 'not_found' };
    try {
      const fileHandle = await binding.handle.getFileHandle(filename);
      const file = await fileHandle.getFile();
      return {
        exists: true,
        size: file.size,
        type: file.type || '',
        lastModified: file.lastModified || 0,
        file,
      };
    } catch (error) {
      if (error?.name === 'NotFoundError') return { exists: false, reason: 'not_found' };
      return { exists: false, reason: 'error' };
    }
  }
  function buildExplorerCommand(fullPath) {
    if (typeof fullPath !== 'string') return '';
    if (/[\x00-\x1f\x7f]/.test(fullPath)) return '';
    const clean = fullPath.trim();
    if (!clean) return '';
    if (/[`"$%!|;^<>]/.test(clean)) return '';
    if (!/^[a-zA-Z]:\\/.test(clean)) return '';
    if (/[\\/]$/.test(clean)) return '';
    return `explorer /select,"${clean}"`;
  }
  function releaseName(dir, name) { reservations.delete(directoryId(dir) + '\u0000' + String(name).toLowerCase()); }
  return { supported, label, sameLabel, folderName, getBinding, authorize, ensure, reserveName, releaseName, inspectFile, buildExplorerCommand };
}
module.exports = createFsAccess;
