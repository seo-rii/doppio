import type {Server, Socket} from 'net';
import type * as JVMTypes from '../includes/JVMTypes';
import type {JVMThread} from './threading';
import type {LoopbackSocket} from './SocketHost';
import {signalSelector} from './DatagramHost';
import {SocketPending} from './SocketPending';
import {GuestSocketStream} from './GuestSocketStream';

type Listener = Server & {readonly listening: boolean};
type Peer = Socket & {readonly destroyed: boolean};
type Impl = JVMTypes.java_net_SocketImpl;
type Address = JVMTypes.java_net_InetAddress;
type Request = {wait: SocketPending; target: Impl};
const CLOSED = 'Ljava/net/SocketException;';
const BIND = 'Ljava/net/BindException;';
const LOOPBACK = '127.0.0.1';
const MAX_BACKLOG = 128;
const isolated = new WeakMap<object,ServerSocketHost>();

/** The Java SDK calls socketBind and then socketListen inside ServerSocket.bind.
 * Node does both at listen time. Retain only an already checked endpoint here.
 * Socket ownership passes permanently to the accepted SocketImpl at delivery. */
export class ServerSocketHost {
  private address: Address;
  private opening: SocketPending;
  private server: Listener;
  private backlog = 0;
  private requests: Request[] = [];
  private channelAccept = false;
  private nonBlocking = false;
  private queued: (Peer | GuestSocketStream)[] = [];

  constructor(private endpoint: LoopbackSocket, private owner: JVMTypes.java_net_PlainSocketImpl, private grant: number,
              private guest: boolean) {}

  public static connectGuest(vm: object, port: number): GuestSocketStream {
    const listener = isolated.get(vm);
    if (!listener || port !== listener.grant || listener.queued.length >= listener.backlog) return null;
    const pair = GuestSocketStream.pair(vm,port);
    if (!pair) return null;
    listener.queued.push(pair[1]);
    listener.deliver();
    signalSelector(vm);
    return pair[0];
  }

  public bind(thread: JVMThread, address: Address, port: number): void {
    const holder = address && address['java/net/InetAddress/holder'];
    if (this.address || this.server || port !== this.grant || !holder ||
        holder['java/net/InetAddress$InetAddressHolder/address'] !== 0x7f000001 ||
        holder['java/net/InetAddress$InetAddressHolder/family'] !== 1) {
      return thread.throwNewException(BIND, 'TCP listen address outside this VM grant');
    }
    this.address = address;
  }

  public listen(thread: JVMThread, backlog: number): void {
    if (!this.address || this.server) return thread.throwNewException(CLOSED, 'Invalid TCP listener state');
    this.backlog = Math.min(MAX_BACKLOG, backlog > 0 ? backlog : 50);
    if (this.guest) {
      if (isolated.has(this.endpoint.vm)) {
        this.endpoint.listenFailed();
        this.address = null;
        return thread.throwNewException(BIND, 'Guest loopback port in use');
      }
      isolated.set(this.endpoint.vm, this);
      this.owner['java/net/SocketImpl/address'] = this.address;
      this.owner['java/net/SocketImpl/localport'] = this.grant;
      return;
    }
    const net = (<any>process).getBuiltinModule('node:net');
    const server: Listener = net.createServer({allowHalfOpen:true, pauseOnConnect:true});
    this.server = server;
    this.opening = new SocketPending(thread, this.endpoint);
    const failure = () => {
      if (this.server !== server) return;
      if (!this.opening) return this.endpoint.close(false, CLOSED, 'TCP listener failed');
      const wait = this.opening;
      this.opening = null;
      this.server = null;
      this.address = null;
      if (server.listening) server.close();
      this.endpoint.listenFailed();
      wait.finish(undefined, BIND, 'Cannot bind IPv4 loopback socket');
    };
    server.on('error', failure);
    server.on('connection', (peer: Peer) => {
      if (this.server !== server || peer.remoteAddress !== LOOPBACK || peer.localAddress !== LOOPBACK ||
          !peer.remotePort || this.queued.length >= this.backlog) {
        peer.destroy();
        return;
      }
      // Do not start reading until a Java accept owns the stream.
      peer.once('error', this.discard);
      peer.once('close', this.discard);
      this.queued.push(peer);
      this.deliver();
      signalSelector(this.endpoint.vm);
    });
    server.once('listening', () => {
      if (this.server !== server) {
        server.close();
        return;
      }
      const actual = server.address();
      if (!actual || typeof actual === 'string' || actual.address !== LOOPBACK ||
          !actual.port || (this.grant !== 0 && actual.port !== this.grant)) return failure();
      this.owner['java/net/SocketImpl/address'] = this.address;
      this.owner['java/net/SocketImpl/localport'] = actual.port;
      const wait = this.opening;
      this.opening = null;
      wait.finish();
    });
    try {
      // Never pass a guest-supplied hostname, wildcard, pipe or host descriptor.
      server.listen({host:LOOPBACK, port:this.grant, backlog:this.backlog, exclusive:true});
    } catch (error) {
      failure();
    }
  }

  private discard = (): void => {
    this.queued = this.queued.filter(peer => !peer.destroyed);
  };

  public canAccept(): boolean {
    return this.queued.some(peer => !peer.destroyed);
  }

  // Called under the channel's accept lock before the SDK initializes a
  // target SocketImpl. Classic ServerSocket calls retain their own timeout.
  public configureAccept(channel: boolean, nonBlocking: boolean): void {
    this.channelAccept = channel;
    this.nonBlocking = nonBlocking;
  }

  public accept(thread: JVMThread, target: Impl): void {
    if (this.guest ? isolated.get(this.endpoint.vm) !== this : !this.server || this.opening || !this.server.listening) {
      return thread.throwNewException(CLOSED, 'Socket is not listening');
    }
    // A queued peer can close between a nonblocking readiness probe
    // and the SDK's socketAccept call. Never sleep in that case.
    if (this.nonBlocking && !this.canAccept()) {
      return thread.throwNewException('Ljava/net/SocketTimeoutException;', 'No pending connection');
    }
    const timeout = this.channelAccept ? 0 : this.owner['java/net/AbstractPlainSocketImpl/timeout'];
    const request: Request = {target, wait: new SocketPending(thread, this.endpoint, timeout, () => {
      const index = this.requests.indexOf(request);
      if (index < 0) return;
      this.requests.splice(index, 1);
      request.wait.finish(undefined, 'Ljava/net/SocketTimeoutException;', 'Accept timed out');
    })};
    this.requests.push(request);
    this.deliver();
  }

  private deliver(): void {
    while (this.requests.length && this.queued.length) {
      const peer = this.queued.shift();
      if (peer.destroyed) continue;
      if (!(peer instanceof GuestSocketStream)) {
        peer.removeListener('error', this.discard);
        peer.removeListener('close', this.discard);
      }
      const request = this.requests.shift();
      if (this.endpoint.accepted(request.target, peer, this.address)) {
        request.wait.finish();
      } else {
        peer.destroy();
        request.wait.finish(undefined, CLOSED, 'Invalid accepted socket');
      }
    }
  }

  public close(halt: boolean): void {
    if (isolated.get(this.endpoint.vm) === this) isolated.delete(this.endpoint.vm);
    const server = this.server;
    this.server = null;
    this.address = null;
    if (server) server.close();
    if (this.opening) this.opening.finish(undefined, CLOSED, 'Socket closed', halt);
    this.opening = null;
    this.queued.splice(0).forEach(peer => peer.destroy());
    this.requests.splice(0).forEach(request => request.wait.finish(undefined, CLOSED, 'Socket closed', halt));
  }
}
