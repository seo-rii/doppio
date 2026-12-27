'use strict';

// BrowserFS 1.3 InMemory stores directory entries as name -> metadata key,
// and metadata has a separate data key. Share the metadata key for hard
// links. Symbolic links have their own S_IFLNK inode and UTF-8 target data.
// Keep all lookups in the guest mount namespace, including absolute targets.
module.exports = function withLinks(BrowserFS) {
  const fs = BrowserFS.BFSRequire('fs');
  const path = BrowserFS.BFSRequire('path');
  const Bytes = BrowserFS.BFSRequire('buffer').Buffer;
  const api = Object.assign({}, fs);
  const S_IFLNK = 0xa000;
  const openKeys = new WeakMap();
  const isMemory = loc => loc.fs instanceof BrowserFS.FileSystem.InMemory;
  const location = name => {
    const root = fs.getFSModule().getRootFS();
    return root._getFs ? root._getFs(name) : {fs: root, path: name};
  };

  function fail(code, name) {
    throw Object.assign(new Error(code + ': ' + name), {code, path: name});
  }

  function target(loc, required, intermediate = false) {
    if (isMemory(loc)) {
      const tx = loc.fs.store.beginTransaction('readonly');
      try {
        const inode = loc.fs.findINode(tx, loc.path);
        if ((inode.mode & 0xf000) === S_IFLNK) return tx.get(inode.id).toString('utf8');
        if (intermediate && !inode.isDirectory()) fail('ENOTDIR', loc.path);
      } catch (err) {
        if (required || intermediate || err.code !== 'ENOENT') throw err;
      }
    }
    if (required) fail('EINVAL', loc.path);
    return null;
  }

  // Expand one component at a time so "link/.." uses the target's parent.
  // Do not require the final component to exist: it may be about to be created.
  function resolveLinks(name, follow = true) {
    if (!name || name.includes('\0')) fail('EINVAL', name);
    let base = '/';
    const absolute = name.startsWith('/') ? name : path.resolve('.') + '/' + name;
    const pending = absolute.split('/').reverse();
    let hops = 0;
    while (pending.length) {
      const part = pending.pop();
      if (!part || part === '.') continue;
      if (part === '..') {
        base = path.dirname(base);
        continue;
      }
      const next = path.join(base, part);
      const link = (follow || pending.length) ? target(location(next), false, pending.length > 0) : null;
      if (link === null) {
        base = next;
      } else {
        if (++hops > 40) fail('ELOOP', name);
        if (link.startsWith('/')) base = '/';
        for (const segment of link.split('/').reverse()) pending.push(segment);
      }
    }
    return base;
  }
  api.resolveLinks = resolveLinks;

  // Persist extra link counts beside the inodes. A normal single-link
  // file has no extra record, so BrowserFS can remove the last name itself.
  function count(tx, key) {
    const data = tx.get('nlink:' + key);
    return data ? Number(data.toString()) : 1;
  }

  function setCount(tx, key, n) {
    if (n === 1) tx.del('nlink:' + key);
    else tx.put('nlink:' + key, Bytes.from(String(n)), true);
  }

  function entry(tx, loc) {
    const parent = path.dirname(loc.path);
    const dir = loc.fs.findINode(tx, parent);
    const listing = loc.fs.getDirListing(tx, parent, dir);
    const name = path.basename(loc.path);
    const key = Object.prototype.hasOwnProperty.call(listing, name) ? listing[name] : null;
    return {dir, listing, name, key};
  }

  function save(tx, item) {
    tx.put(item.dir.id, Bytes.from(JSON.stringify(item.listing)), true);
  }

  function update(backend, fn) {
    const tx = backend.store.beginTransaction('readwrite');
    try {
      const value = fn(tx);
      tx.commit();
      return value;
    } catch (err) {
      tx.abort();
      throw err;
    }
  }

  function link(source, dest) {
    if (source.fs !== dest.fs) fail('EXDEV', dest.path);
    update(source.fs, tx => {
      const inode = source.fs.findINode(tx, source.path);
      if (inode.isDirectory()) fail('EPERM', source.path);
      const from = entry(tx, source);
      const to = entry(tx, dest);
      if (to.key || dest.path === '/') fail('EEXIST', dest.path);
      Object.defineProperty(to.listing, to.name, {value: from.key, enumerable: true});
      save(tx, to);
      setCount(tx, from.key, count(tx, from.key) + 1);
    });
  }

  // BrowserFS removes data when unlinking or replacing an entry. Intercept
  // exactly the cases in which another name still owns it, plus replacing a
  // symlink (BrowserFS itself only accepts regular files as destinations).
  function removeOrReplace(dest, source) {
    if (source && source.fs !== dest.fs) fail('EXDEV', dest.path);
    if (!isMemory(dest) || dest.path === '/') return false;
    return update(dest.fs, tx => {
      const to = entry(tx, dest);
      if (!to.key) return false;
      const n = count(tx, to.key);
      const inode = dest.fs.getINode(tx, dest.path, to.key);
      if (n === 1) remember(dest.fs, to.key, tx, inode);
      if (n === 1 && !(source && (inode.mode & 0xf000) === S_IFLNK)) return false;
      if (source) {
        if (source.fs.findINode(tx, source.path).isDirectory()) fail('ENOTDIR', dest.path);
        const from = entry(tx, source);
        if (from.key === to.key) return true;
        if (from.dir.id === to.dir.id) {
          delete to.listing[from.name];
        } else {
          delete from.listing[from.name];
          save(tx, from);
        }
        to.listing[to.name] = from.key;
      } else {
        delete to.listing[to.name];
      }
      save(tx, to);
      if (n > 1) setCount(tx, to.key, n - 1);
      else {
        tx.del(inode.id);
        tx.del(to.key);
      }
      return true;
    });
  }

  function inodeKey(loc) {
    const tx = loc.fs.store.beginTransaction('readonly');
    return loc.fs._findINode(tx, path.dirname(loc.path), path.basename(loc.path));
  }

  // InMemory's PreloadFile caches a buffer per handle and syncs it by
  // pathname. A truncate can replace the buffer, and a rename can replace
  // the pathname. Track the inode instead, retaining orphan data only until
  // the final handle closes. Non-InMemory backends keep their own semantics.
  const opened = new WeakMap();
  function remember(backend, key, tx, inode) {
    const state = opened.get(backend)?.get(key);
    if (state) {
      state.data = tx.get(inode.id);
      state.stats = inode.toStats();
    }
  }

  api.hasOpenInode = fd => openKeys.has(fs.getFSModule().fd2file(fd));
  api.sameOpenFile = (a, b) => {
    const first = fs.getFSModule().fd2file(a);
    const second = fs.getFSModule().fd2file(b);
    return first._fs === second._fs && openKeys.has(first) && openKeys.get(first) === openKeys.get(second);
  };

  function attach(file, key) {
    const backend = file._fs;
    openKeys.set(file, key);
    if (!opened.has(backend)) opened.set(backend, new Map());
    const handles = opened.get(backend);
    if (!handles.has(key)) handles.set(key, {references: 0});
    const state = handles.get(key);
    state.references++;
    state.data = file.getBuffer();
    state.stats = file.getStats();

    function refresh() {
      const tx = backend.store.beginTransaction('readonly');
      if (tx.get(key)) remember(backend, key, tx, backend.getINode(tx, file.getPath(), key));
      file._buffer = state.data;
      file._stat = state.stats;
    }

    file.syncSync = function () {
      if (!file.isDirty()) return;
      state.data = file.getBuffer();
      state.stats = file.getStats();
      update(backend, tx => {
        if (!tx.get(key)) return;
        const inode = backend.getINode(tx, file.getPath(), key);
        tx.put(inode.id, state.data, true);
        if (inode.update(state.stats)) tx.put(key, inode.toBuffer(), true);
      });
      file.resetDirty();
    };
    file.closeSync = function () {
      file.syncSync();
      if (!openKeys.delete(file)) return;
      if (--state.references === 0) handles.delete(key);
    };

    // A growing truncate calls writeSync internally. Refresh only on entry
    // and publish a completed mutation before another handle can observe it.
    let active = false;
    for (const op of ['statSync', 'readSync', 'writeSync', 'truncateSync', 'chmodSync']) {
      const invoke = file[op].bind(file);
      file[op] = function (...args) {
        if (active) return invoke(...args);
        active = true;
        try {
          refresh();
          if (op === 'readSync' && file.getFlag().isReadable() &&
              (args[3] ?? file.getPos()) >= state.stats.size) return 0;
          const result = invoke(...args);
          file.syncSync();
          return result;
        } finally {
          active = false;
        }
      };
    }
  }

  function decorate(backend, key, stats) {
    const tx = backend.store.beginTransaction('readonly');
    stats.nlink = tx.get(key) ? count(tx, key) : 0;
    return stats;
  }

  // Keep the underlying sync/async APIs for all other backends, including
  // the read-only runtime mount. Do not modify the host's BrowserFS object.
  function dispatch(op, args, sync) {
    const cb = args[args.length - 1];
    const complete = value => {
      if (sync) return value;
      Promise.resolve().then(() => cb(null, value));
    };
    if (op === 'fstat') {
      const file = fs.getFSModule().fd2file(args[0]);
      const key = openKeys.get(file);
      if (key) return complete(decorate(file._fs, key, fs.fstatSync(args[0])));
      return fs[sync ? 'fstatSync' : 'fstat'](...args);
    }
    const pos = op === 'symlink' ? 1 : 0;
    const flag = op === 'open' ? args[1] : op === 'writeFile' || op === 'appendFile'
      ? (args[2] && args[2].flag) || (op === 'writeFile' ? 'w' : 'a') : '';
    const noFollow = ['lstat', 'lchmod', 'lchown', 'unlink', 'rmdir', 'mkdir',
      'link', 'symlink', 'rename', 'readlink'].includes(op) ||
      flag.includes('x');
    const name = args[pos] = resolveLinks(args[pos], !noFollow);
    const loc = location(name);
    if (op === 'link' || op === 'rename') {
      const other = location(args[1] = resolveLinks(args[1], false));
      if (op === 'link' && isMemory(loc)) return complete(link(loc, other));
      if (op === 'rename' && removeOrReplace(other, loc)) return complete();
    } else if (op === 'unlink' && removeOrReplace(loc)) {
      return complete();
    } else if (op === 'symlink' && isMemory(loc)) {
      if (!args[0] || args[0].includes('\0')) fail('EINVAL', args[0]);
      loc.fs.commitNewFile(loc.fs.store.beginTransaction('readwrite'),
        loc.path, S_IFLNK, 0o777, Bytes.from(args[0], 'utf8'));
      return complete();
    } else if (op === 'readlink' && isMemory(loc)) {
      return complete(target(loc, true));
    } else if (op === 'realpath' && isMemory(loc)) {
      // MountableFileSystem.realpath returns a backend-local path.
      fs.statSync(name);
      return complete(name);
    } else if ((op === 'stat' || op === 'lstat') && isMemory(loc)) {
      const stats = fs[op + 'Sync'](name);
      return complete(stats.isDirectory() ? stats : decorate(loc.fs, inodeKey(loc), stats));
    } else if (isMemory(loc) && (op === 'open' || op === 'writeFile')) {
      // BrowserFS implements "w" by deleting and recreating the inode.
      // Truncate an existing file in place to preserve all its aliases.
      if ((flag === 'w' || flag === 'w+') && fs.existsSync(name)) {
        fs.truncateSync(name, 0);
        if (op === 'open') args[1] = 'r+';
        else {
          const options = typeof args[2] === 'string' ? {encoding: args[2]} : args[2];
          if (!sync && args.length === 3) args.push(cb);
          args[2] = Object.assign({}, options, {flag: 'r+'});
        }
      }
      if (op === 'open') {
        const fd = fs.openSync(name, args[1], typeof args[2] === 'number' ? args[2] : undefined);
        attach(fs.getFSModule().fd2file(fd), inodeKey(loc));
        return complete(fd);
      }
    }
    return fs[sync ? op + 'Sync' : op](...args);
  }

  for (const op of ['link', 'symlink', 'readlink', 'rename', 'unlink', 'mkdir', 'rmdir',
    'stat', 'lstat', 'fstat', 'realpath', 'open', 'access', 'exists', 'readdir', 'truncate',
    'chmod', 'lchmod', 'chown', 'lchown', 'utimes', 'readFile', 'writeFile', 'appendFile']) {
    if (fs[op + 'Sync']) api[op + 'Sync'] = (...args) => {
      try {
        return dispatch(op, args, true);
      } catch (err) {
        if (op === 'exists') return false;
        throw err;
      }
    };
    if (fs[op]) api[op] = (...args) => {
      try {
        return dispatch(op, args, false);
      } catch (err) {
        Promise.resolve().then(() => args[args.length - 1](op === 'exists' ? false : err));
      }
    };
  }
  return api;
};
