import type {Socket} from 'net';
import type * as JVMTypes from '../includes/JVMTypes';
import type {JVMThread} from './threading';
import {SocketPending as Pending} from './SocketPending';
import {ServerSocketHost} from './ServerSocketHost';
import {GuestSocketStream} from './GuestSocketStream';
import {signalSelector} from './DatagramHost';
import {LoopbackGrant, loopbackHost, parseLoopbackGrant} from './LoopbackAddress';
import {TLS13Transport, tls13Profile, handshakeTLS13} from './TLS13Host';
import {stopWebSockets} from './WebSocketHost';

type AddressContainer = {'java/net/InetAddressContainer/addr': JVMTypes.java_net_InetAddress};
type Owner = JVMTypes.java_net_PlainSocketImpl;
type Bytes = JVMTypes.JVMArray<number>;
type SocketStream = Socket & {readableLength: number; destroyed: boolean};
type Transfer = {wait: Pending; bytes: Bytes; offset: number; length: number};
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

/** Linux Node IPv4 or IPv6 loopback with separate client and listener grants, or
 * an explicitly isolated VM-local transport without host network access.
 * VM ownership survives the creating thread and ends at socket close or halt. */
export class LoopbackSocket {
  private socket: SocketStream | GuestSocketStream;
  private listener: ServerSocketHost;
  private connecting: Pending;
  private handshake: Pending;
  private security: TLS13Transport;
  private reads: Transfer[] = [];
  private writes: Transfer[] = [];
  private closed = false;
  private eof = false;
  private outputClosed = false;

  private constructor(public vm: object, private owner: Owner, private grant: LoopbackGrant, private guest: boolean) {}

  public static isolated(thread: JVMThread): boolean {
    return thread.getJVM().getSystemProperty('doppio.tcp.guest') !== undefined;
  }

  private static grant(thread: JVMThread, server: boolean): LoopbackGrant {
    const host = typeof process !== 'undefined' && <any>process;
    const guest = LoopbackSocket.isolated(thread);
    const grant = thread.getJVM().getSystemProperty(guest ? 'doppio.tcp.guest' : server ? 'doppio.tcp.listen' : 'doppio.tcp.loopback');
    const localNode = typeof window === 'undefined' && typeof self === 'undefined' && host &&
        host.platform === 'linux' && host.versions && host.versions.node && typeof host.getBuiltinModule === 'function';
    return guest || localNode ? parseLoopbackGrant(grant,server && !guest) : null;
  }

  public static supportsOptions(thread: JVMThread): boolean {
    return !LoopbackSocket.isolated(thread) &&
      !!(LoopbackSocket.grant(thread,false) || LoopbackSocket.grant(thread,true));
  }

  public setOptions(thread: JVMThread, noDelay: boolean, keepAlive: boolean): void {
    if (!this.ready(thread)) return;
    if (this.socket instanceof GuestSocketStream) {
      return thread.throwNewException(CLOSED, 'No host transport');
    }
    try {
      this.socket.setNoDelay(noDelay);
      this.socket.setKeepAlive(keepAlive);
    } catch (error) {
      thread.throwNewException(CLOSED, 'Cannot set TCP socket options');
    }
  }

  public static checkClient(thread: JVMThread, port: number): void {
    if (port <= 0 || LoopbackSocket.grant(thread,false)?.port !== port) {
      thread.throwNewException(CLOSED, 'TCP client denied by host');
    }
  }

  public static create(thread: JVMThread, owner: Owner, stream: number): void {
    const server = !!owner['java/net/SocketImpl/serverSocket'];
    const guest = LoopbackSocket.isolated(thread);
    const profile = tls13Profile(thread.getJVM(),server ? owner['java/net/SocketImpl/serverSocket'] :
      owner['java/net/SocketImpl/socket']);
    const grant = profile ? (server ? profile.listen : profile.connect) : LoopbackSocket.grant(thread,server);
    if (!stream || !grant || owners.has(owner)) {
      return thread.throwNewException(CLOSED, 'Loopback TCP unavailable or denied by host');
    }
    // FileDescriptor.valid() uses -1 as its sentinel. Never give guest file
    // operations a real (or potentially reusable) Node file descriptor.
    owner['java/net/SocketImpl/fd']['java/io/FileDescriptor/fd'] = -2;
    const endpoint = new LoopbackSocket(thread.getJVM(), owner, grant, guest);
    if (profile) endpoint.security = {profile,server,verified:false};
    if (server) endpoint.listener = new ServerSocketHost(endpoint, owner, grant, guest);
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

  public canAccept(): boolean {
    return !!this.listener && this.listener.canAccept();
  }

  public configureAccept(thread: JVMThread, channel: boolean, nonBlocking: boolean): void {
    if (!this.listener || this.closed) return thread.throwNewException(CLOSED, 'TCP accept unavailable');
    this.listener.configureAccept(channel,nonBlocking);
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
    const endpoint = new LoopbackSocket(this.vm, impl, {host:this.grant.host, port:peer.remotePort}, this.guest);
    impl['java/net/SocketImpl/fd']['java/io/FileDescriptor/fd'] = -2;
    impl['java/net/SocketImpl/address'] = address;
    impl['java/net/SocketImpl/port'] = peer.remotePort;
    impl['java/net/SocketImpl/localport'] = peer.localPort;
    impl['java/net/AbstractPlainSocketImpl/stream'] = 1;
    if (this.security) endpoint.security = {profile:this.security.profile,server:true,verified:false};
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
    // Both endpoints must use the same exact loopback literal.
    (container as JVMTypes.java_lang_Object & AddressContainer)['java/net/InetAddressContainer/addr'] =
      this.owner['java/net/SocketImpl/address'];
    return 0;
  }

  public connect(thread: JVMThread, address: JVMTypes.java_net_InetAddress, port: number, timeout: number): void {
    if (this.closed || this.listener || this.socket || port !== this.grant.port || loopbackHost(address) !== this.grant.host) {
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
      this.owner['java/net/SocketImpl/port'] = this.grant.port;
      this.owner['java/net/SocketImpl/localport'] = socket.localPort;
      const pending = this.connecting;
      this.connecting = null;
      pending.finish();
    });
    this.watch(socket);
    try {
      // Pass constants plus the immutable startup port, never a guest name.
      socket.connect(this.grant.port, this.grant.host);
    } catch (error) {
      this.close(false, CONNECT, 'Cannot connect loopback socket');
    }
  }

  public startTLS(thread: JVMThread, view: SocketView, ciphers: JVMTypes.JVMArray<JVMTypes.java_lang_String>,
      protocols: JVMTypes.JVMArray<JVMTypes.java_lang_String>, need: boolean, create: boolean, handle: object): void {
    const error = 'Ljavax/net/ssl/SSLHandshakeException;';
    if (!this.security || this.security.verified || !this.socket || this.guest ||
        this.connecting || this.closed || this.handshake) {
      return thread.throwNewException(error, 'Invalid TLS transport state');
    }
    const timeout = this.owner['java/net/AbstractPlainSocketImpl/timeout'];
    this.handshake = new Pending(thread,this,timeout || 120000,() => this.close(false,TIMEOUT,'TLS handshake timed out'));
    handshakeTLS13(thread,view,this.security,this.grant.host,this.socket as Socket,ciphers,protocols,need,create,handle,secure => {
      if (this.closed || !this.handshake) {
        if (secure) secure.destroy();
        return;
      }
      if (!secure) return this.close(false,error,'TLS 1.3 handshake failed');
      this.socket = secure as SocketStream;
      this.security.verified = true;
      this.watch(this.socket);
      const pending = this.handshake;
      this.handshake = null;
      pending.finish();
    });
  }

  private watch(socket: SocketStream | GuestSocketStream): void {
    if (socket instanceof GuestSocketStream) {
      socket.watch(ended => {
        if (ended) this.eof = true;
        this.pumpReads();
        signalSelector(this.vm);
      });
      return;
    }
    if (this.security && !this.security.verified) {
      // The raw stream is owned exclusively by the TLS negotiation.
      const failed = () => {
        if (!this.closed && this.socket === socket) {
          this.close(false,this.connecting ? CONNECT : 'Ljavax/net/ssl/SSLHandshakeException;', 'TLS transport failed');
        }
      };
      socket.on('error',failed);
      socket.once('close',failed);
      return;
    }
    socket.on('readable', () => { this.pumpReads(); signalSelector(this.vm); });
    socket.once('end', () => { this.eof = true; this.pumpReads(); signalSelector(this.vm); });
    socket.on('error', () => this.close(false, this.connecting ? CONNECT : CLOSED, 'Loopback socket failed'));
    socket.once('close', () => {
      live.delete(this);
      // When both halves ended normally Node releases its transport. Java
      // must still report EOF on every subsequent read until Socket.close().
      if (this.closed) return;
      this.outputClosed = true;
      this.eof = true;
      this.pumpReads();
      signalSelector(this.vm);
    });
  }

  private ready(thread: JVMThread): boolean {
    if (!this.socket || this.connecting || this.closed || (this.security && !this.security.verified)) {
      thread.throwNewException(CLOSED, 'Socket closed');
      return false;
    }
    return true;
  }

  public available(thread: JVMThread): number {
    if (this.ready(thread)) return this.socket.readableLength;
  }

  // Reflect Java SelectionKey.OP_READ and OP_WRITE without consuming data.
  public readyOps(): number {
    if (this.closed) return 1 | 4;
    if (!this.socket || this.connecting) return 0;
    if (!this.eof && !this.socket.readableLength) this.socket.read(0);
    const readable = this.eof || this.socket.readableLength > 0;
    const writable = !this.writes.length && (!(this.socket instanceof GuestSocketStream) ||
        this.socket.writableBytes() !== 0);
    return (readable ? 1 : 0) | (writable ? 4 : 0);
  }

  public readChannel(thread: JVMThread, bytes: Bytes, blocking: boolean): number | void {
    if (!this.ready(thread)) return;
    if (!blocking && (!(this.readyOps() & 1) || this.reads.length)) return 0;
    return this.read(thread,bytes,0,bytes.array.length,0);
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

  // Accept at most one in-flight chunk from a nonblocking channel.
  // pumpWrites copies it into host-owned memory before we return to Java.
  public writeNow(thread: JVMThread, bytes: Bytes): number | void {
    if (!this.ready(thread)) return;
    if (this.outputClosed) return thread.throwNewException(CLOSED, 'Socket output closed');
    const space = this.socket instanceof GuestSocketStream ? this.socket.writableBytes() : 16384;
    if (space < 0) return thread.throwNewException(CLOSED, 'Guest socket closed');
    const length = Math.min(space,16384,bytes.array.length);
    if (this.writes.length || !length) return 0;
    this.writes.push({bytes, offset:0, length, wait:null});
    this.pumpWrites();
    return length;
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
        request.wait?.finish();
        signalSelector(this.vm);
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
    signalSelector(this.vm);
  }

  public close(halt = false, error = CLOSED, message = 'Socket closed'): void {
    if (this.closed) return;
    this.closed = true;
    if (!halt) signalSelector(this.vm);
    live.delete(this);
    const fd = this.owner['java/net/SocketImpl/fd'];
    if (fd) fd['java/io/FileDescriptor/fd'] = -1;
    if (this.listener) this.listener.close(halt);
    this.security?.cancel?.();
    if (this.socket) {
      if (!halt && this.security?.verified && !(this.socket instanceof GuestSocketStream) && !this.socket.destroyed) {
        const stream = this.socket;
        stream.setTimeout(2500, () => stream.destroy());
        stream.end(() => stream.destroy());
      } else this.socket.destroy();
    }
    if (this.handshake) this.handshake.finish(undefined,error,message,halt);
    this.handshake = null;
    if (this.connecting) this.connecting.finish(undefined, error, message, halt);
    this.connecting = null;
    this.reads.splice(0).concat(this.writes.splice(0))
      .forEach(request => request.wait?.finish(undefined, error, message, halt));
  }
}

/** The SDK Socket and ServerSocket own the connection. Channel natives
 * never receive a numeric descriptor or a separately accessible host peer. */
type SocketView = {'java/net/Socket/impl': Owner};
type ServerView = {'java/net/ServerSocket/impl': Owner};

export class TLS13SocketHost {
  public static 'handshake0([Ljava/lang/String;[Ljava/lang/String;ZZLjava/lang/Object;)V'(thread: JVMThread, view: SocketView,
      ciphers: JVMTypes.JVMArray<JVMTypes.java_lang_String>, protocols: JVMTypes.JVMArray<JVMTypes.java_lang_String>,
      need: number, create: number, handle: object): void {
    LoopbackSocket.of(thread,view['java/net/Socket/impl'])?.startTLS(thread,view,ciphers,protocols,!!need,!!create,handle);
  }
}

export class SocketChannelHost {
  public static 'supportsOptions0()Z'(thread: JVMThread): boolean {
    return LoopbackSocket.supportsOptions(thread);
  }

  public static 'setOptions0(Ljava/net/Socket;ZZ)V'(thread: JVMThread, view: SocketView,
      noDelay: number, keepAlive: number): void {
    LoopbackSocket.of(thread,view['java/net/Socket/impl'])?.setOptions(thread,!!noDelay,!!keepAlive);
  }

  public static 'checkClient0(I)V'(thread: JVMThread, port: number): void {
    LoopbackSocket.checkClient(thread,port);
  }

  public static 'ready0(Ljava/net/Socket;)I'(thread: JVMThread, view: SocketView): number {
    return LoopbackSocket.of(thread,view['java/net/Socket/impl'])?.readyOps();
  }

  public static 'read0(Ljava/net/Socket;[BZ)I'(thread: JVMThread, view: SocketView,
      bytes: Bytes, blocking: number): number | void {
    return LoopbackSocket.of(thread,view['java/net/Socket/impl'])?.readChannel(thread,bytes,!!blocking);
  }

  public static 'writeNow0(Ljava/net/Socket;[B)I'(thread: JVMThread, view: SocketView, bytes: Bytes): number | void {
    return LoopbackSocket.of(thread,view['java/net/Socket/impl'])?.writeNow(thread,bytes);
  }

  public static 'canAccept0(Ljava/net/ServerSocket;)Z'(thread: JVMThread, view: ServerView): boolean {
    return LoopbackSocket.of(thread,view['java/net/ServerSocket/impl'])?.canAccept();
  }

  public static 'configureAccept0(Ljava/net/ServerSocket;ZZ)V'(thread: JVMThread, view: ServerView,
      channel: number, nonBlocking: number): void {
    LoopbackSocket.of(thread,view['java/net/ServerSocket/impl'])?.configureAccept(thread,!!channel,!!nonBlocking);
  }
}
