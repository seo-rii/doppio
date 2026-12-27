import type {ChildProcess} from 'child_process';
import type * as JVMTypes from '../includes/JVMTypes';
import type {JVMThread} from './threading';
import {ThreadStatus} from './enums';

type Owner = JVMTypes.java_lang_Object;
type Bytes = JVMTypes.JVMArray<number>;

function fail(thread: JVMThread, message: string): void {
  thread.throwNewException('Ljava/io/IOException;', message);
}

/** Keep the Node readable in paused mode, including when the child exits before
 * its reader starts. A single synchronized guest read can be outstanding. */
class Pipe {
  private pending: () => void;
  private closed = false;
  private ended = false;
  private error = false;

  constructor(private stream: NodeJS.ReadableStream & {readableLength: number; destroy(): void}) {
    stream.on('readable', () => this.resume());
    stream.on('end', () => { this.ended = true; this.resume(); });
    stream.on('close', () => { this.ended = true; this.resume(); });
    stream.on('error', () => { this.error = true; this.resume(); });
  }

  private resume(): void {
    if (this.pending) this.pending();
  }

  public available(thread: JVMThread): number {
    if (this.closed || this.error) fail(thread, 'Process stream closed');
    return this.stream.readableLength;
  }

  public read(thread: JVMThread, bytes: Bytes, off: number, len: number): void {
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    this.pending = () => {
      if (thread.getStatus() !== ThreadStatus.ASYNC_WAITING) return;
      if (this.closed || this.error) {
        this.pending = null;
        return fail(thread, 'Process stream closed');
      }
      const count = Math.min(len, this.stream.readableLength);
      if (count === 0 && !this.ended) {
        // A paused pipe may have buffered EOF behind the last exact-size read.
        // Request its notification even when there is no next data chunk.
        this.stream.read(0);
        return;
      }
      this.pending = null;
      if (count === 0) return thread.asyncReturn(-1);
      const chunk = this.stream.read(count) as Buffer;
      for (let i = 0; i < chunk.length; i++) bytes.array[off + i] = (chunk[i] << 24) >> 24;
      thread.asyncReturn(chunk.length);
    };
    this.resume();
  }

  public cancel(): void {
    // Halt bypasses guest callbacks, including pending read failures.
    this.pending = null;
    this.close();
  }

  public close(): void {
    this.closed = true;
    this.stream.destroy();
    this.resume();
  }
}

interface Running {
  vm: object;
  child: ChildProcess;
  stdout: Pipe;
  stderr: Pipe;
  code?: number;
  reaper?: JVMThread;
  stopped?: boolean;
}

const owned = new WeakMap<Owner, Running>();
const running = new Set<Running>();

export function stopChildProcesses(vm: object): void {
  running.forEach(state => {
    if (state.vm === vm) {
      running.delete(state);
      state.stopped = true;
      state.reaper = null;
      if (state.code === undefined) state.child.kill('SIGKILL');
      state.stdout.cancel();
      state.stderr.cancel();
      // The pinned Node stream declarations predate Writable.destroy().
      (state.child.stdin as ChildProcess['stdin'] & {destroy(): void}).destroy();
    }
  });
}

/** Linux CLI only. The host names one trusted executable and authorizes its
 * entire argument surface. No shell, PATH lookup, guest redirects or host env.
 * A child is addressed by Java object identity, never by a caller-provided PID. */
export class ProcessHost {
  public static 'forkAndExec([Ljava/lang/String;)I'(thread: JVMThread, owner: Owner,
      command: JVMTypes.JVMArray<JVMTypes.java_lang_String>): void {
    const host = typeof process !== 'undefined' && <any> process;
    if (typeof window !== 'undefined' || typeof self !== 'undefined' || !host ||
        host.platform !== 'linux' || !host.versions || !host.versions.node ||
        typeof host.getBuiltinModule !== 'function') {
      return fail(thread, 'Doppio process launch unavailable on this host');
    }
    const approved: string = host.env.DOPPIO_TRUSTED_PROCESS;
    const argv = command.array.map(arg => arg.toString());
    if (!approved || approved[0] !== '/' || argv[0] !== approved || owned.has(owner) ||
        argv.some(arg => arg.indexOf('\0') !== -1)) {
      return fail(thread, 'Doppio process launch denied by host');
    }
    let child: ChildProcess;
    try {
      child = host.getBuiltinModule('node:child_process').spawn(approved, argv.slice(1),
        {shell: false, env: Object.create(null), stdio: 'pipe'});
    } catch (error) {
      return fail(thread, 'Cannot start approved process');
    }
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    const state: Running = {child, vm: thread.getJVM(), stdout: new Pipe(<any> child.stdout),
      stderr: new Pipe(<any> child.stderr)};
    owned.set(owner, state);
    running.add(state);
    let launched = false;
    child.stdin.on('error', () => { /* write callback reports EPIPE */ });
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (launched || state.stopped) return;
      running.delete(state);
      if (thread.getStatus() === ThreadStatus.ASYNC_WAITING) {
        fail(thread, 'Cannot start approved process: ' + error.code);
      }
    });
    child.once('spawn', () => {
      if (state.stopped) return;
      launched = true;
      if (thread.getStatus() === ThreadStatus.ASYNC_WAITING) thread.asyncReturn(child.pid);
      else child.kill('SIGKILL');
    });
    // 'exit' delivers the status. Descendants may still hold a pipe open
    // until 'close', so keep the pipes cancellable without signalling that PID.
    child.once('close', () => running.delete(state));
    child.once('exit', (code: number, signal: string) => {
      state.code = code === null ? 128 + host.getBuiltinModule('node:os').constants.signals[signal] : code;
      const waiter = state.reaper;
      state.reaper = null;
      if (waiter && waiter.getStatus() === ThreadStatus.ASYNC_WAITING) waiter.asyncReturn(state.code);
    });
  }

  public static 'waitForProcessExit()I'(thread: JVMThread, owner: Owner): number {
    const state = owned.get(owner);
    if (state.code !== undefined) return state.code;
    state.reaper = thread;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
  }

  public static 'destroyProcess(Z)Z'(thread: JVMThread, owner: Owner, force: number): boolean {
    const state = owned.get(owner);
    return state.code === undefined && (<any> state.child).kill(force ? 'SIGKILL' : 'SIGTERM');
  }

  public static 'availablePipe(Z)I'(thread: JVMThread, owner: Owner, error: number): number {
    const state = owned.get(owner);
    return (error ? state.stderr : state.stdout).available(thread);
  }

  public static 'readPipe(Z[BII)I'(thread: JVMThread, owner: Owner, error: number,
      bytes: Bytes, off: number, len: number): void {
    const state = owned.get(owner);
    (error ? state.stderr : state.stdout).read(thread, bytes, off, len);
  }

  public static 'writePipe([BII)V'(thread: JVMThread, owner: Owner, bytes: Bytes, off: number, len: number): void {
    const stdin = owned.get(owner).child.stdin;
    if (!stdin.writable) return fail(thread, 'Process stream closed');
    const data = Buffer.from(bytes.array.slice(off, off + len));
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    stdin.write(data, (error: Error) => {
      if (thread.getStatus() !== ThreadStatus.ASYNC_WAITING) return;
      if (error) fail(thread, 'Cannot write process pipe');
      else thread.asyncReturn();
    });
  }

  public static 'closePipe(I)V'(thread: JVMThread, owner: Owner, pipe: number): void {
    const state = owned.get(owner);
    if (pipe === 0) state.child.stdin.end();
    else (pipe === 2 ? state.stderr : state.stdout).close();
  }
}
