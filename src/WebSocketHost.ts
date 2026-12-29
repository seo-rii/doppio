import type {JVMThread} from './threading';
import type * as JVMTypes from '../includes/JVMTypes';
import {ThreadStatus} from './enums';
import {initString, newArrayFromData} from './util';
import host from './global';

type Receiver = {[name: string]: any};
type Message = {kind: number; size: number; text?: string; binary?: Uint8Array; code?: number};
const PREFIX = 'java/net/http/DoppioWebSocket/';
const IO = 'Ljava/io/IOException;';
const MAX_BYTES = 4 * 1024 * 1024;
const sessions = new WeakMap<Receiver, Session>();
const live = new Set<Session>();

// Compare the entire requested endpoint to the immutable VM startup option.
// No DNS, credentials, path resolution, non-loopback host or fallback to HTTP.
function permitted(thread: JVMThread, endpoint: string): boolean {
  if (typeof host.WebSocket !== 'function' || typeof host.URL !== 'function' ||
      thread.getJVM().getSystemProperty('doppio.websocket.uri') !== endpoint) return false;
  const match = /^ws:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})(\/[A-Za-z0-9._~/-]*)?$/.exec(endpoint);
  if (!match || Number(match[1]) > 65535) return false;
  const url = new host.URL(endpoint);
  return url.hostname === '127.0.0.1' && url.pathname === (match[2] || '/');
}

export function stopWebSockets(vm: object): void {
  live.forEach(session => { if (session.vm === vm) session.release(true); });
}

/** A session has one listener worker and at most one suspended native call.
 * Host messages are complete. Demand gates delivery including the close event.
 * Errors bypass demand. Never resume a cancelled native frame. */
class Session {
  public readonly vm: object;
  private opening = true;
  private waiting = false;
  private stopped = false;
  private error: string;
  private timer: ReturnType<typeof setTimeout>;
  private queued: Message[] = [];
  private size = 0;
  private halt = () => this.release(true);

  constructor(private thread: JVMThread, private owner: Receiver, private socket: WebSocket, timeout: number) {
    this.vm = thread.getJVM();
    sessions.set(owner,this);
    live.add(this);
    this.wait();
    if (timeout > 0) this.timer = setTimeout(() =>
      this.fail('WebSocket opening timed out','Ljava/net/http/HttpTimeoutException;'),timeout);
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      if (this.stopped || !this.opening) return;
      this.opening = false;
      if (this.timer) clearTimeout(this.timer);
      if (this.resume()) thread.asyncReturn(initString(thread.getBsCl(),socket.protocol));
    };
    socket.onmessage = event => {
      if (typeof event.data === 'string') {
        this.offer({kind:1, text:event.data, size:event.data.length * 2});
      } else if (event.data instanceof ArrayBuffer) {
        this.offer({kind:2, binary:new Uint8Array(event.data), size:event.data.byteLength});
      } else {
        this.fail('Unsupported WebSocket message');
      }
    };
    socket.onerror = () => this.fail('WebSocket transport failed');
    socket.onclose = event => {
      if (this.opening) this.fail('WebSocket handshake failed');
      else this.offer({kind:3, code:event.code, text:event.reason, size:event.reason.length * 2});
    };
  }

  private wait(): void {
    this.waiting = true;
    this.thread.abortHostRequest = this.halt;
    this.thread.setStatus(ThreadStatus.ASYNC_WAITING);
  }

  private resume(): boolean {
    if (!this.waiting || this.thread.abortHostRequest !== this.halt) return false;
    this.waiting = false;
    this.thread.abortHostRequest = null;
    return this.thread.getStatus() === ThreadStatus.ASYNC_WAITING;
  }

  private fail(message: string, error = IO): void {
    if (this.stopped || this.error) return;
    this.error = message;
    this.queued = [];
    this.size = 0;
    this.closeHost();
    if (this.opening) {
      if (this.timer) clearTimeout(this.timer);
      if (this.resume()) this.thread.throwNewException(error,message);
    } else {
      this.deliver();
    }
  }

  private offer(message: Message): void {
    if (this.stopped || this.error) return;
    if (this.queued.length >= 256 || message.size > MAX_BYTES - this.size) {
      this.fail('WebSocket receive queue exceeded');
      return;
    }
    this.size += message.size;
    this.queued.push(message);
    this.deliver();
  }

  public receive(): void {
    this.wait();
    this.deliver();
  }

  public deliver(): void {
    if (!this.waiting || this.opening || this.stopped) return;
    if (this.error) {
      if (this.resume()) this.thread.throwNewException(IO,this.error);
      return;
    }
    if (!this.queued.length || this.owner[PREFIX + 'demand'].isZero() || !this.resume()) return;
    const message = this.queued.shift();
    this.size -= message.size;
    const loader = this.thread.getBsCl();
    if (message.kind === 2) {
      const bytes = new Array<number>(message.binary.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = (message.binary[i] << 24) >> 24;
      this.owner[PREFIX + 'receivedBinary'] = newArrayFromData<number>(this.thread, loader, '[B', bytes);
    } else {
      this.owner[PREFIX + 'receivedText'] = initString(loader,message.text);
      if (message.kind === 3) this.owner[PREFIX + 'receivedCode'] = message.code;
    }
    this.thread.asyncReturn(message.kind);
  }

  public send(thread: JVMThread, data: string | Uint8Array, code?: number): void {
    try {
      if (this.stopped || this.error || this.socket.readyState !== 1) throw new Error('closed');
      if (code !== undefined) this.socket.close(code,data as string);
      else {
        const size = typeof data === 'string' ? new host.TextEncoder().encode(data).byteLength : data.byteLength;
        if (size + this.socket.bufferedAmount > MAX_BYTES) {
          return thread.throwNewException(IO,'WebSocket send queue exceeded');
        }
        this.socket.send(data);
      }
    } catch (error) {
      thread.throwNewException(IO,'WebSocket send failed');
    }
  }

  private closeHost(): void {
    this.socket.onopen = this.socket.onmessage = this.socket.onclose = null;
    // An aborted handshake may still dispatch an error after close().
    this.socket.onerror = () => {};
    try {
      if (this.socket.readyState < 2) this.socket.close();
    } catch (ignored) {
      // Host teardown must not prevent the VM from halting its other threads.
    }
  }

  public release(halt = false): void {
    if (this.stopped) return;
    this.stopped = true;
    sessions.delete(this.owner);
    live.delete(this);
    if (this.timer) clearTimeout(this.timer);
    this.queued = [];
    this.closeHost();
    if (this.resume() && !halt) this.thread.asyncReturn(this.opening ? null : -1);
  }
}

function output(thread: JVMThread, owner: Receiver): Session {
  const session = sessions.get(owner);
  if (!session || session.vm !== thread.getJVM()) {
    thread.throwNewException(IO,'WebSocket closed');
    return;
  }
  return session;
}

export class WebSocketHost {
  public static 'open0(Ljava/lang/String;Ljava/lang/String;I)Ljava/lang/String;'(
      thread: JVMThread, owner: Receiver, uri: JVMTypes.java_lang_String, protocols: JVMTypes.java_lang_String, timeout: number): JVMTypes.java_lang_String | void {
    const endpoint = uri.toString();
    if (!permitted(thread,endpoint)) {
      return thread.throwNewException('Ljava/lang/UnsupportedOperationException;', 'WebSocket endpoint denied by host');
    }
    if (owner[PREFIX + 'aborted']) return null;
    const tokens = protocols.toString();
    try {
      const socket = new host.WebSocket(endpoint,tokens ? tokens.split(',') : []);
      new Session(thread,owner,socket,timeout);
    } catch (error) {
      thread.throwNewException(IO,'WebSocket open failed');
    }
  }

  public static 'receive0()I'(thread: JVMThread, owner: Receiver): number | void {
    const session = sessions.get(owner);
    if (!session || session.vm !== thread.getJVM()) return -1;
    session.receive();
  }

  public static 'demand0()V'(thread: JVMThread, owner: Receiver): void {
    const session = sessions.get(owner);
    if (session && session.vm === thread.getJVM()) session.deliver();
  }

  public static 'text0(Ljava/lang/String;)V'(thread: JVMThread, owner: Receiver, data: JVMTypes.java_lang_String): void {
    output(thread,owner)?.send(thread,data.toString());
  }

  public static 'binary0([B)V'(thread: JVMThread, owner: Receiver, data: JVMTypes.JVMArray<number>): void {
    output(thread,owner)?.send(thread,new Uint8Array(data.array));
  }

  public static 'close0(ILjava/lang/String;)V'(thread: JVMThread, owner: Receiver,
      code: number, reason: JVMTypes.java_lang_String): void {
    output(thread,owner)?.send(thread,reason.toString(),code);
  }

  public static 'release0()V'(thread: JVMThread, owner: Receiver): void {
    const session = sessions.get(owner);
    if (session && session.vm === thread.getJVM()) session.release();
  }
}
