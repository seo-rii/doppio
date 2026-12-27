import * as fs from 'fs';
import FDState from './fd_state';
import type {JVMThread} from './threading';

interface Anchor { vm: object; generation: number; }
const anchors = new Map<number, Anchor>();

// Linux follows a procfs fd link to the open directory itself. Preserve the
// suffix verbatim so the kernel resolves names and O_NOFOLLOW together, even
// if the original pathname was renamed or replaced after the stream opened.
const root = '/proc/self/fd/';

export function directoryHandlesSupported(): boolean {
  const flags = (<any>fs).constants;
  if (typeof process === 'undefined' || process.platform !== 'linux' || !flags ||
      typeof flags.O_DIRECTORY !== 'number' || typeof flags.O_NOFOLLOW !== 'number') return false;
  try {
    return fs.statSync(root).isDirectory();
  } catch (_) {
    return false;
  }
}

export function directoryCall<T>(thread: JVMThread, fds: number[], requireAnchor: boolean,
    work: (pathAt: (directory: number, name: string) => string) => T,
    failed: (error: NodeJS.ErrnoException) => void): T {
  const leases = fds.map(fd => FDState.acquireOperation(fd));
  try {
    if (!directoryHandlesSupported()) throw Object.assign(new Error('Descriptor operations unavailable'), {code: 'ENOTSUP'});
    leases.forEach((lease, i) => {
      const anchor = anchors.get(fds[i]);
      if (!lease || (requireAnchor && (!anchor || anchor.vm !== thread.getJVM() ||
          anchor.generation !== lease.generation))) {
        throw Object.assign(new Error('Closed directory'), {code: 'EBADF'});
      }
    });
    return work((directory, name) => {
      if (name.startsWith('/')) return name;
      const base = root + directory;
      return name ? base + '/' + name : base;
    });
  } catch (error) {
    failed(<NodeJS.ErrnoException>error);
  } finally {
    leases.forEach(lease => FDState.releaseOperation(lease));
  }
}

export function duplicateDirectory(thread: JVMThread, name: string): number {
  const flags = (<any>fs).constants;
  const fd = fs.openSync(name, flags.O_RDONLY | flags.O_DIRECTORY);
  FDState.open(fd, 0);
  anchors.set(fd, {vm: thread.getJVM(), generation: FDState.getGeneration(fd)});
  return fd;
}

export function forgetDirectory(fd: number): void {
  anchors.delete(fd);
}

export function closeDirectories(vm: object): void {
  anchors.forEach((anchor, fd) => {
    if (anchor.vm !== vm) return;
    anchors.delete(fd);
    if (FDState.isCurrent(fd, anchor.generation)) FDState.requestClose(fd, () => fs.close(fd, () => {}));
  });
}
