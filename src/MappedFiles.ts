import * as fs from 'fs';
import type * as JVMTypes from '../includes/JVMTypes';
import type {JVMThread} from './threading';
import FDState, {FDRetention} from './fd_state';

export const MAPPING_PAGE = 4096;

export interface MappedByteBufferMapping {
  descriptor: JVMTypes.java_io_FileDescriptor;
  position: number;
  length: number;
  writable: boolean;
  retention: FDRetention;
  pendingOperations: number;
  unmapping: boolean;
  dispose: () => void;
  // A guest buffer's Unsafe stores are already visible through the retained
  // descriptor. An unbound native allocation still needs explicit writeback.
  bound: boolean;
  privatePages: Set<number>;
}

export interface MappedByteBufferMappingTable {
  [address: number]: MappedByteBufferMapping;
}

export const mappedByteBufferMappings = new WeakMap<object, MappedByteBufferMappingTable>();

function view(thread: JVMThread, addr: number, length: number) {
  if (!length) return null;
  const heap = thread.getJVM().getHeap();
  const table = mappedByteBufferMappings.get(heap);
  if (!table) return null;
  for (const key in table) {
    const base = +key, mapping = table[base];
    if (addr >= base && addr < base + mapping.length) return {heap, mapping, base};
  }
  return null;
}

// Node and BrowserFS expose positional descriptor I/O rather than mmap.
// Resolve each synchronous guest access against the retained open file, so
// aliases, closed source channels and replacements need no path lookup.
function access(thread: JVMThread, addr: number, length: number, store?: () => void): boolean {
  const region = view(thread, addr, length);
  if (!region) {
    if (store) store();
    return true;
  }
  const {heap, mapping, base} = region;
  const offset = addr - base;
  const lease = mapping.unmapping ? null : FDState.acquireRetainedOperation(mapping.retention);
  try {
    if (!lease || length < 0 || length > mapping.length - offset) throw new Error('Invalid mapped range');
    const fd = lease.fd, position = mapping.position;
    const size = fs.fstatSync(fd).size;
    if (position + offset + length > Math.ceil(size / MAPPING_PAGE) * MAPPING_PAGE) {
      throw new Error('Mapped page beyond end of file');
    }
    const pages = mapping.privatePages;
    if (store && !mapping.writable && !pages) throw new Error('Read-only mapping');
    const refresh = (start: number, end: number) => {
      const buffer = heap.get_buffer(base + start, end - start);
      const available = Math.min(buffer.length, size - position - start);
      let read = 0;
      while (read < available) {
        const count = fs.readSync(fd, buffer, read, available - read, position + start + read);
        if (!count) break;
        read += count;
      }
      if (read < buffer.length) buffer.fill(0, read);
    };
    if (pages) {
      // Copy on the first write to each page, retaining the other bytes as
      // they were at that instant. Untouched pages continue to follow the file.
      for (let page = offset - offset % MAPPING_PAGE; page < offset + length; page += MAPPING_PAGE) {
        if (pages.has(page)) continue;
        if (store) {
          refresh(page, Math.min(page + MAPPING_PAGE, mapping.length));
          pages.add(page);
        } else refresh(Math.max(page, offset), Math.min(page + MAPPING_PAGE, offset + length));
      }
      if (store) store();
    } else if (store) {
      store();
      const count = Math.min(length, size - position - offset);
      if (count > 0) {
        const buffer = heap.get_buffer(addr, count);
        let written = 0;
        while (written < count) {
          const n = fs.writeSync(fd, buffer, written, count - written, position + offset + written);
          if (!n) throw new Error('Mapped write made no progress');
          written += n;
        }
      }
    } else refresh(offset, offset + length);
    return true;
  } catch (error) {
    thread.throwNewException('Ljava/lang/InternalError;', 'Mapped buffer access failed: ' + String(error));
    return false;
  } finally {
    if (lease) FDState.releaseOperation(lease);
  }
}

export function readMapped(thread: JVMThread, addr: number, length: number): boolean {
  return access(thread, addr, length);
}

export function storeMapped(thread: JVMThread, addr: number, length: number, store: () => void): boolean {
  return access(thread, addr, length, store);
}

// A channel may complete asynchronously after unmap and reuse of the same
// address. Stage reads and check object identity before copying any bytes.
export function channelTarget(thread: JVMThread, addr: number, length: number) {
  const target = view(thread, addr, length);
  if (!target) return {buffer: thread.getJVM().getHeap().get_buffer(addr, length), commit: (_n: number) => true};
  const buffer = Buffer.alloc(length);
  return {buffer, commit: (n: number) => {
    if (n <= 0) return true;
    const current = view(thread, addr, n);
    if (!current || current.mapping !== target.mapping) {
      thread.throwNewException('Ljava/io/IOException;', 'Mapped target has been released');
      return false;
    }
    return storeMapped(thread, addr, n, () => buffer.copy(target.heap.get_buffer(addr, n), 0, 0, n));
  }};
}

export function channelSource(thread: JVMThread, addr: number, length: number): Buffer {
  const source = view(thread, addr, length);
  if (!source) return thread.getJVM().getHeap().get_buffer(addr, length);
  if (!readMapped(thread, addr, length)) return null;
  return Buffer.from(source.heap.get_buffer(addr, length));
}

// Truncation discards complete private pages on Linux. Invalidate them at
// the actual resize, even when a later write regrows the file before access.
export function mappingsTruncated(thread: JVMThread, fd: number, size: number): void {
  const table = mappedByteBufferMappings.get(thread.getJVM?.()?.getHeap?.());
  if (!table) return;
  const end = Math.ceil(size / MAPPING_PAGE) * MAPPING_PAGE;
  for (const key in table) {
    const mapping = table[key], pages = mapping.privatePages;
    if (!pages || !pages.size || mapping.unmapping || !mapping.retention) continue;
    const lease = FDState.acquireRetainedOperation(mapping.retention);
    if (!lease) continue;
    try {
      if (fd !== lease.fd) {
        const same = (<any>fs).sameOpenFile;
        if (typeof same === 'function') {
          if (!same(fd, lease.fd)) continue;
        } else {
          const first = fs.fstatSync(fd), second = fs.fstatSync(lease.fd);
          if (first.dev !== second.dev || first.ino !== second.ino) continue;
        }
      }
      pages.forEach(page => { if (mapping.position + page >= end) pages.delete(page); });
    } finally {
      FDState.releaseOperation(lease);
    }
  }
}

// An async map may finish after the VM has stopped running Java cleanups.
export const retiredMappingHeaps = new WeakSet<object>();
export function releaseMappedFiles(heap: object): void {
  if (!heap) return;
  retiredMappingHeaps.add(heap);
  const table = mappedByteBufferMappings.get(heap);
  if (!table) return;
  for (const key in table) {
    const mapping = table[key];
    mapping.unmapping = true;
    if (!mapping.pendingOperations) mapping.dispose();
  }
}
