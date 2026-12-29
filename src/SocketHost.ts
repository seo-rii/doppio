import type {Socket} from 'net';
import type * as JVMTypes from '../includes/JVMTypes';
import type {JVMThread} from './threading';
import {SocketPending as Pending} from './SocketPending';
import {ServerSocketHost} from './ServerSocketHost';
import {GuestSocketStream} from './GuestSocketStream';
import {stopWebSockets} from './WebSocketHost';

type AddressContainer = {'java/net/InetAddressContainer/addr': JVMTypes.java_net_InetAddress};
type Owner = JVMTypes.java_net_PlainSocketImpl;
type Bytes = JVMTypes.JVMArray<number>;
type SocketStream = Socket & {readableLength: number};
type Transfer = {wait: Pending; bytes: Bytes; offset: number; length: number};
const LOOPBACK = '127.0.0.1';
const CLOSED = 'Ljava/net/SocketException;';
const TIMEOUT = 'Ljava/net/SocketTimeoutException;';
const CONNECT = 'Ljava/net/ConnectException;';
const owners = new WeakMap<Owner,LoopbackSocket>();
const live = new Set<LoopbackSocket>();

export function stopLoopbackSockets(vm: object): void {
  stopWebSockets(vm);
  live.forEach(socket => {
    if (socket.vm === vm) socket.close(true);
  });
}

/** Linux Node IPv4 loopback with separate client and listener grants, or
 * an explicitly isolated VM-local transport without host network access.
 * VM ownership survives the creating thread and ends at socket close or halt. */
export class LoopbackSocket {
  private socket: SocketStream | GuestSocketStream;
  private listener: ServerSocketHost;
  private connecting: Pending;
  private reads: Transfer[] = [];
  private writes: Transfer[] = [];
  private closed = false;
  private eof = false;
  private outputClosed = false;

  private constructor(public vm: object, private owner: Owner, private port: number, private guest = false) {}

  public static isolated(thread: JVMThread): boolean {
    return thread.getJVM().getSystemProperty('doppio.tcp.guest') !== undefined;
  }

  public static create(thread: JVMThread, owner: Owner, stream: number): void {
    const host = typeof process !== 'undefined' && <any>process;
    const server = !!owner['java/net/SocketImpl/serverSocket'];
    const guest = LoopbackSocket.isolated(thread);
    const grant = thread.getJVM().getSystemProperty(guest ? 'doppio.tcp.guest' : server ? 'doppio.tcp.listen' : 'doppio.tcp.loopback');
    const match = /^127\.0\.0\.1:(0|[1-9][0-9]{0,4})$/.exec(grant);
    const localNode = typeof window === 'undefined' && typeof self === 'undefined' && host &&
        host.platform === 'linux' && host.versions && host.versions.node && typeof host.getBuiltinModule === 'function';
    if ((!guest && !localNode) || !stream || !match || ((!server || guest) && +match[1] === 0) ||
        +match[1] > 65535 || owners.has(owner)) {
      return thread.throwNewException(CLOSED, 'Loopback TCP unavailable or denied by host');
    }
    // FileDescriptor.valid() uses -1 as its sentinel. Never give guest file
    // operations a real (or potentially reusable) Node file descriptor.
    owner['java/net/SocketImpl/fd']['java/io/FileDescriptor/fd'] = -2;
    const endpoint = new LoopbackSocket(thread.getJVM(), owner, +match[1], guest);
    if (server) endpoint.listener = new ServerSocketHost(endpoint, owner, +match[1], guest);
    owners.set(owner, endpoint);
  }

  public static of(thread: JVMThread, owner: Owner): LoopbackSocket {
    const socket = owners.get(owner);
    if (!socket || socket.vm !== thread.getJVM()) {
      thread.throwNewException(CLOSED, 'Socket unavailable');
      return;
    }
    return socket;
  }

  public static closeDescriptor(thread: JVMThread, owner: Owner): void {
    // The SDK resets the provisional SocketImpl after an unsuccessful accept.
    // Its freshly initialized descriptor was never attached to a transport.
    const fd = owner['java/net/SocketImpl/fd'];
    if (!owners.has(owner) && fd && fd['java/io/FileDescriptor/fd'] === -1) return;
    LoopbackSocket.of(thread, owner)?.close();
  }

  public bind(thread: JVMThread, address: JVMTypes.java_net_InetAddress, port: number): void {
    if (!this.listener || this.closed) return thread.throwNewException(CLOSED, 'TCP server bind unavailable');
    this.listener.bind(thread, address, port);
  }

  public listen(thread: JVMThread, backlog: number): void {
    if (!this.listener || this.closed) return thread.throwNewException(CLOSED, 'TCP listener unavailable');
    live.add(this);
    this.listener.listen(thread, backlog);
  }

  public listenFailed(): void {
    // A failed bind releases its host resource. Keep only the weak owner
    // association so a retry on the same Java object can still succeed.
    live.delete(this);
  }

  public accept(thread: JVMThread, target: JVMTypes.java_net_SocketImpl): void {
    if (!this.listener || this.closed) return thread.throwNewException(CLOSED, 'TCP accept unavailable');
    this.listener.accept(thread, target);
  }

  public accepted(target: JVMTypes.java_net_SocketImpl, peer: Socket | GuestSocketStream, address: JVMTypes.java_net_InetAddress): boolean {
    const impl = target as Owner;
    if (!this.listener || this.closed || !impl || !impl['java/net/SocketImpl/fd']) return false;
    const previous = owners.get(impl);
    if (previous && (previous.vm !== this.vm || !previous.closed || previous.listener)) return false;
    const endpoint = new LoopbackSocket(this.vm, impl, peer.remotePort, this.guest);
    impl['java/net/SocketImpl/fd']['java/io/FileDescriptor/fd'] = -2;
    impl['java/net/SocketImpl/address'] = address;
    impl['java/net/SocketImpl/port'] = peer.remotePort;
    impl['java/net/SocketImpl/localport'] = peer.localPort;
    impl['java/net/AbstractPlainSocketImpl/stream'] = 1;
    endpoint.socket = peer as SocketStream | GuestSocketStream;
    owners.set(impl, endpoint);
    live.add(endpoint);
    endpoint.watch(endpoint.socket);
    return true;
  }

  public localAddress(thread: JVMThread, container: JVMTypes.java_lang_Object): number {
    if (this.closed || !container || !this.owner['java/net/SocketImpl/address']) {
      thread.throwNewException(CLOSED, 'No local address');
      return;
    }
    // Both transport endpoints are required to be exactly 127.0.0.1.
    (container as JVMTypes.java_lang_Object & AddressContainer)['java/net/InetAddressContainer/addr'] =
      this.owner['java/net/SocketImpl/address'];
    return 0;
  }

  public connect(thread: JVMThread, address: JVMTypes.java_net_InetAddress, port: number, timeout: number): void {
    const holder = address['java/net/InetAddress/holder'];
    if (this.closed || this.listener || this.socket || port !== this.port || !holder ||
        holder['java/net/InetAddress$InetAddressHolder/address'] !== 0x7f000001 ||
        holder['java/net/InetAddress$InetAddressHolder/family'] !== 1) {
      return thread.throwNewException(CLOSED, 'TCP endpoint outside this VM grant');
    }
    if (this.guest) {
      const stream = ServerSocketHost.connectGuest(this.vm, port);
      if (!stream) return thread.throwNewException(CONNECT, 'No guest listener on this port');
      this.socket = stream;
      this.owner['java/net/SocketImpl/address'] = address;
      this.owner['java/net/SocketImpl/port'] = port;
      this.owner['java/net/SocketImpl/localport'] = stream.localPort;
      live.add(this);
      this.watch(stream);
      return;
    }
    const net = (<any>process).getBuiltinModule('node:net');
    const socket: SocketStream = this.socket = new net.Socket({allowHalfOpen: true});
    live.add(this);
    this.connecting = new Pending(thread, this, timeout, () => {
      if (this.connecting) this.close(false, TIMEOUT, 'Connect timed out');
    });
    socket.once('connect', () => {
      if (this.closed) return;
      this.owner['java/net/SocketImpl/address'] = address;
      this.owner['java/net/SocketImpl/port'] = this.port;
      this.owner['java/net/SocketImpl/localport'] = socket.localPort;
      const pending = this.connecting;
      this.connecting = null;
      pending.finish();
    });
    this.watch(socket);
    try {
      // Pass constants plus the immutable startup port, never a guest name.
      socket.connect(this.port, LOOPBACK);
    } catch (error) {
      this.close(false, CONNECT, 'Cannot connect loopback socket');
    }
  }

  private watch(socket: SocketStream | GuestSocketStream): void {
    if (socket instanceof GuestSocketStream) {
      socket.watch(ended => {
        if (ended) this.eof = true;
        this.pumpReads();
      });
      return;
    }
    socket.on('readable', () => this.pumpReads());
    socket.once('end', () => { this.eof = true; this.pumpReads(); });
    socket.on('error', () => this.close(false, this.connecting ? CONNECT : CLOSED, 'Loopback socket failed'));
    socket.once('close', () => {
      live.delete(this);
      // When both halves ended normally Node releases its transport. Java
      // must still report EOF on every subsequent read until Socket.close().
      if (this.closed) return;
      this.outputClosed = true;
      this.eof = true;
      this.pumpReads();
    });
  }

  private ready(thread: JVMThread): boolean {
    if (!this.socket || this.connecting || this.closed) {
      thread.throwNewException(CLOSED, 'Socket closed');
      return false;
    }
    return true;
  }

  public available(thread: JVMThread): number {
    if (this.ready(thread)) return this.socket.readableLength;
  }

  public read(thread: JVMThread, bytes: Bytes, offset: number, length: number, timeout: number): number | void {
    if (!this.ready(thread)) return;
    if (offset < 0 || length < 0 || offset > bytes.array.length - length) {
      return thread.throwNewException('Ljava/lang/IndexOutOfBoundsException;', 'Socket read range');
    }
    if (length === 0) return 0;
    const request: Transfer = {bytes, offset, length, wait: new Pending(thread, this, timeout, () => {
      const index = this.reads.indexOf(request);
      if (index < 0) return;
      this.reads.splice(index, 1);
      request.wait.finish(undefined, TIMEOUT, 'Read timed out');
    })};
    this.reads.push(request);
    this.pumpReads();
  }

  private pumpReads(): void {
    while (this.reads.length) {
      const request = this.reads[0];
      const count = Math.min(request.length, this.socket.readableLength);
      if (!count && !this.eof) {
        this.socket.read(0); // Allow a paused stream to report EOF.
        return;
      }
      this.reads.shift();
      if (count) {
        const chunk = this.socket.read(count) as Buffer;
        for (let i = 0; i < count; i++) request.bytes.array[request.offset + i] = (chunk[i] << 24) >> 24;
      }
      request.wait.finish(count || -1);
    }
  }

  public write(thread: JVMThread, bytes: Bytes, offset: number, length: number): void {
    if (!this.ready(thread)) return;
    if (this.outputClosed) return thread.throwNewException(CLOSED, 'Socket output closed');
    if (offset < 0 || length < 0 || offset > bytes.array.length - length) {
      return thread.throwNewException('Ljava/lang/IndexOutOfBoundsException;', 'Socket write range');
    }
    if (length === 0) return;
    this.writes.push({bytes, offset, length, wait: new Pending(thread, this)});
    if (this.writes.length === 1) this.pumpWrites();
  }

  // Serialize writes and copy one bounded chunk per host acknowledgement.
  private pumpWrites(): void {
    const request = this.writes[0];
    if (!request || this.closed) return;
    const size = Math.min(16384, request.length);
    const chunk = Buffer.from(<any>request.bytes.array.slice(request.offset, request.offset + size));
    this.socket.write(chunk, (error?: Error) => {
      if (this.closed || this.writes[0] !== request) return;
      if (error) return this.close(false, CLOSED, 'Loopback write failed');
      request.offset += size;
      request.length -= size;
      if (!request.length) {
        this.writes.shift();
        request.wait.finish();
      }
      if (this.writes.length === 0 && this.outputClosed) this.socket.end();
      else this.pumpWrites();
    });
  }

  public shutdown(thread: JVMThread, direction: number): void {
    if (!this.ready(thread)) return;
    if (direction === 0) {
      this.eof = true;
      this.reads.splice(0).forEach(request => request.wait.finish(-1));
    } else if (!this.outputClosed) {
      this.outputClosed = true;
      if (!this.writes.length) this.socket.end();
    }
  }

  public close(halt = false, error = CLOSED, message = 'Socket closed'): void {
    if (this.closed) return;
    this.closed = true;
    live.delete(this);
    const fd = this.owner['java/net/SocketImpl/fd'];
    if (fd) fd['java/io/FileDescriptor/fd'] = -1;
    if (this.listener) this.listener.close(halt);
    if (this.socket) this.socket.destroy();
    if (this.connecting) this.connecting.finish(undefined, error, message, halt);
    this.connecting = null;
    this.reads.splice(0).concat(this.writes.splice(0))
      .forEach(request => request.wait.finish(undefined, error, message, halt));
  }
}
