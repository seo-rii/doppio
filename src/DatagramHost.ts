import type {Socket} from 'dgram';
import type * as JVMTypes from '../includes/JVMTypes';
import type {ReferenceClassData} from './ClassData';
import type {JVMThread} from './threading';
import {ThreadStatus} from './enums';
import {boxPrimitiveValue} from './util';

type Owner = JVMTypes.java_net_PlainDatagramSocketImpl;
type Address = JVMTypes.java_net_InetAddress;
type Packet = JVMTypes.java_net_DatagramPacket;
type ObjectValue = JVMTypes.java_lang_Object;
type Raw = Socket & {
  setRecvBufferSize(n: number): void;
  setSendBufferSize(n: number): void;
  getRecvBufferSize(): number;
  getSendBufferSize(): number;
};
type Message = {source: number; bytes: Buffer};
type Reader = {pending: Pending; packet: Packet; peek: boolean; channel: boolean; address?: Address};
const LOOPBACK = '127.0.0.1', LOCAL = 0x7f000001, MAX_PACKET = 65507;
const SOCKET = 'Ljava/net/SocketException;', BIND = 'Ljava/net/BindException;';
const TIMEOUT = 'Ljava/net/SocketTimeoutException;', DENIED = 'Ljava/lang/SecurityException;';
const ILLEGAL = 'Ljava/lang/IllegalArgumentException;';
const IP_TOS = 3, REUSE = 4, BINDADDR = 15, BROADCAST = 32, SNDBUF = 4097, RCVBUF = 4098;
const owners = new WeakMap<Owner, Endpoint>();
const networks = new WeakMap<object, Network>();

function ipv4(address: Address): number {
  const holder = address && address['java/net/InetAddress/holder'];
  if (!holder || holder['java/net/InetAddress$InetAddressHolder/family'] !== 1) return -1;
  return holder['java/net/InetAddress$InetAddressHolder/address'];
}

/** Complete once, including races between close, timeout and thread halt. */
class Pending {
  private timer: ReturnType<typeof setTimeout>;
  private abort: () => void;
  constructor(private thread: JVMThread, endpoint: Endpoint | (() => void), timeout = 0, expire?: () => void) {
    this.abort = typeof endpoint === 'function' ? endpoint : () => endpoint.close();
    thread.abortHostRequest = this.abort;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    if (timeout > 0) this.timer = setTimeout(expire, timeout);
  }

  finish(value?: number, error?: string, message?: string, halt = false): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.thread.abortHostRequest !== this.abort) return;
    this.thread.abortHostRequest = null;
    if (halt || this.thread.getStatus() !== ThreadStatus.ASYNC_WAITING) return;
    if (error) this.thread.throwNewException(error, message);
    else if (value === undefined) this.thread.asyncReturn();
    else this.thread.asyncReturn(value);
  }
}

class SelectionEvents {
  generation = 0;
  waiting = new Set<Pending>();

  signal(halt = false): void {
    this.generation = (this.generation + 1) | 0;
    const previous = this.waiting;
    this.waiting = new Set<Pending>();
    previous.forEach(pending => pending.finish(undefined, undefined, undefined, halt));
  }
}

const selectors = new WeakMap<object, SelectionEvents>();

/** Recheck pending selections after a transport readiness change. */
export function signalSelector(vm: object): void {
  selectors.get(vm)?.signal();
}

function selectionEvents(vm: object): SelectionEvents {
  if (!selectors.has(vm)) selectors.set(vm, new SelectionEvents());
  return selectors.get(vm);
}

class DatagramSelector {
  static 'generation()I'(thread: JVMThread): number {
    return selectionEvents(thread.getJVM()).generation;
  }

  static 'signal()V'(thread: JVMThread): void {
    signalSelector(thread.getJVM());
  }

  static 'awaitChange(II)V'(thread: JVMThread, generation: number, timeout: number): void {
    const events = selectionEvents(thread.getJVM());
    // If any readiness event raced the Java key scan, rescan immediately.
    if (events.generation !== generation) return;
    const release = (halt = false) => {
      if (events.waiting.delete(pending)) pending.finish(undefined, undefined, undefined, halt);
    };
    const pending = new Pending(thread, () => release(true), timeout, release);
    events.waiting.add(pending);
  }
}

/** A separate local port space for each VM. A raw transport, when granted,
 * can communicate with one host peer. Intra-VM traffic stays in the VM. */
class Network {
  ports = new Map<number, Port>();
  active = new Set<Endpoint>();
  private cursor = 49152;
  constructor(readonly vm: object, readonly grant: number) {}

  allocate(): number {
    for (let i = 0; i < 16384; ++i) {
      const candidate = this.cursor;
      this.cursor = candidate === 65535 ? 49152 : candidate + 1;
      if (!this.ports.has(candidate)) return candidate;
    }
    return 0;
  }
}

function network(thread: JVMThread): Network {
  const vm = thread.getJVM();
  if (networks.has(vm)) return networks.get(vm);
  // Only the host startup properties are consulted. Java System.setProperty
  // writes to a different map and cannot change this capability.
  const grant = vm.getSystemProperty('doppio.udp.loopback');
  const match = /^127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(grant);
  const host = typeof process !== 'undefined' && <any>process;
  if (grant !== 'isolated' && (!match || +match[1] > 65535 || typeof window !== 'undefined' ||
      typeof self !== 'undefined' || !host || host.platform !== 'linux' || !host.versions ||
      !host.versions.node || typeof host.getBuiltinModule !== 'function')) return null;
  const net = new Network(vm, match ? +match[1] : 0);
  networks.set(vm, net);
  return net;
}

export function stopDatagramSockets(vm: object): void {
  selectors.get(vm)?.signal(true);
  selectors.delete(vm);
  const net = networks.get(vm);
  if (net) {
    net.active.forEach(endpoint => endpoint.close(true));
    networks.delete(vm);
  }
}

/** SO_REUSEADDR sharing is limited to the VM. Keep the host bind exclusive
 * even if the Java caller requests reuse, including for wildcard addresses. */
class Port {
  members = new Set<Endpoint>();
  localPort = 0;
  constructor(readonly net: Network, readonly raw?: Raw) {}

  deliver(source: number, bytes: Buffer): void {
    let recipient: Endpoint;
    this.members.forEach(endpoint => {
      if (endpoint.peer === source || (!endpoint.peer && (!recipient || !recipient.peer))) recipient = endpoint;
    });
    if (recipient) recipient.enqueue({source, bytes});
  }

  release(endpoint: Endpoint): void {
    this.members.delete(endpoint);
    if (this.members.size) return;
    if (this.net.ports.get(this.localPort) === this) this.net.ports.delete(this.localPort);
    // Close is also reachable before the bind callback and after a bind error.
    if (this.raw) {
      try { this.raw.close(); } catch (_) { /* No host handle was opened. */ }
    }
  }
}

class Endpoint {
  peer = 0;
  private port: Port;
  private local: Address;
  private binding: Pending;
  private sends = new Set<Pending>();
  private outbound = 0;
  private writeFailed = false;
  private reader: Reader;
  private queue: Message[] = [];
  private queuedBytes = 0;
  private reuse = false;
  private broadcast = true;
  private sendSize = 0;
  private receiveSize = 0;
  private closed = false;

  constructor(readonly net: Network, private owner: Owner, private loopback: Address, wildcard: Address) {
    this.local = wildcard;
    // Never expose a Node file descriptor to guest FileInputStream/FileOutputStream.
    owner['java/net/DatagramSocketImpl/fd']['java/io/FileDescriptor/fd'] = -2;
    owners.set(owner, this);
  }

  bind(thread: JVMThread, localPort: number, address: Address): void {
    const ip = ipv4(address);
    if (this.port || localPort < 0 || localPort > 65535) return thread.throwNewException(BIND, 'Invalid UDP bind');
    if (ip !== LOCAL && ip !== 0) return thread.throwNewException(DENIED, 'UDP bind outside IPv4 loopback');
    const active = this.net.ports.get(localPort);
    if (active) {
      if (!this.reuse || Array.from(active.members).some(other => !other.reuse)) {
        return thread.throwNewException(BIND, 'Address already in use');
      }
      this.join(active, address, localPort);
      return;
    }
    if (!this.net.grant) {
      localPort = localPort || this.net.allocate();
      if (!localPort) return thread.throwNewException(BIND, 'No available UDP port');
      this.join(new Port(this.net), address, localPort);
      return;
    }
    if (localPort && localPort !== this.net.grant) return thread.throwNewException(DENIED, 'UDP port outside host grant');
    let raw: Raw;
    try {
      raw = (<any>process).getBuiltinModule('node:dgram').createSocket('udp4');
    } catch (_) {
      return thread.throwNewException(SOCKET, 'Host UDP unavailable');
    }
    const port = this.port = new Port(this.net, raw);
    this.net.active.add(this);
    this.binding = new Pending(thread, this);
    const fail = () => {
      if (!this.binding) return;
      const pending = this.binding;
      this.binding = null;
      this.port = null;
      this.net.active.delete(this);
      port.release(this);
      pending.finish(undefined, BIND, 'Unable to bind UDP loopback port');
    };
    raw.on('error', () => {
      if (this.binding) fail();
      else port.members.forEach(member => member.close());
    });
    raw.on('message', (bytes: Buffer, remote: {address: string; port: number}) => {
      if (remote.address === LOOPBACK && remote.port === this.net.grant) port.deliver(remote.port, bytes);
    });
    try {
      raw.bind(localPort, LOOPBACK, () => {
        if (!this.binding) { port.release(this); return; }
        try {
          raw.setBroadcast(this.broadcast);
          if (this.receiveSize) raw.setRecvBufferSize(this.receiveSize);
          if (this.sendSize) raw.setSendBufferSize(this.sendSize);
          this.join(port, address, raw.address().port);
        } catch (_) { fail(); return; }
        const pending = this.binding;
        this.binding = null;
        pending.finish();
      });
    } catch (_) { fail(); }
  }

  private join(port: Port, address: Address, localPort: number): void {
    this.port = port;
    port.localPort = localPort;
    port.members.add(this);
    this.net.active.add(this);
    this.net.ports.set(localPort, port);
    this.local = address;
    this.owner['java/net/DatagramSocketImpl/localPort'] = localPort;
  }

  private allowed(address: Address, port: number): boolean {
    return ipv4(address) === LOCAL && port > 0 && port <= 65535 &&
      (!this.net.grant || port === this.net.grant || this.net.ports.has(port));
  }

  connect(thread: JVMThread, address: Address, port: number): void {
    if (!this.allowed(address, port)) return thread.throwNewException(DENIED, 'UDP peer outside VM grant');
    // Datagram connections select a default peer and filter inbound messages.
    // Keep the bind across disconnect, including Linux ephemeral ports.
    this.peer = port;
    this.queue = [];
    this.queuedBytes = 0;
  }

  // READ reflects datagram presence, including an empty datagram.
  readyOps(): number {
    return (this.queue.length ? 1 : 0) | (this.outbound < (this.sendSize || 212992) ? 4 : 0);
  }

  send(thread: JVMThread, packet: Packet, immediate = false): number | void {
    const address = packet['java/net/DatagramPacket/address'], target = packet['java/net/DatagramPacket/port'];
    const offset = packet['java/net/DatagramPacket/offset'], length = packet['java/net/DatagramPacket/length'];
    const data = packet['java/net/DatagramPacket/buf'].array;
    if (!address || offset < 0 || length < 0 || offset > data.length - length) {
      return thread.throwNewException(ILLEGAL, 'Invalid UDP packet');
    }
    if (!this.port || !this.port.localPort || length > MAX_PACKET || !target) {
      return thread.throwNewException(SOCKET, 'Invalid UDP destination or length');
    }
    if (!this.allowed(address, target)) return thread.throwNewException(DENIED, 'UDP peer outside VM grant');
    if (this.peer && this.peer !== target) return thread.throwNewException(ILLEGAL, 'Connected UDP peer differs');
    if (this.writeFailed) {
      this.writeFailed = false;
      return thread.throwNewException(SOCKET, 'UDP send failed');
    }
    if (immediate && !(this.readyOps() & 4)) return 0;
    const bytes = Buffer.from(<any>data.slice(offset, offset + length));
    const destination = this.net.ports.get(target);
    if (destination) destination.deliver(this.port.localPort, bytes);
    else if (this.net.grant && immediate) {
      // A nonblocking write returns after Node accepts the packet, without
      // waiting for the completion callback. Bound outstanding payload bytes.
      const size = Math.max(1, length);
      this.outbound += size;
      try {
        this.port.raw.send(bytes, 0, length, this.net.grant, LOOPBACK, error => {
          this.outbound -= size;
          if (this.closed) return;
          if (error) this.writeFailed = true;
          signalSelector(this.net.vm);
        });
      } catch (_) {
        this.outbound -= size;
        return thread.throwNewException(SOCKET, 'UDP send failed');
      }
    } else if (this.net.grant) {
      const pending = new Pending(thread, this);
      this.sends.add(pending);
      const complete = (error?: Error) => {
        if (!this.sends.delete(pending)) return;
        if (error) pending.finish(undefined, SOCKET, 'UDP send failed');
        else pending.finish();
      };
      // Neither the address nor the port in this call originates in guest memory.
      try { this.port.raw.send(bytes, 0, length, this.net.grant, LOOPBACK, complete); }
      catch (err) { complete(err); }
    }
    if (immediate) return 1;
  }

  available(): number { return this.queue.length ? this.queue[0].bytes.length : 0; }

  enqueue(message: Message): void {
    if (this.closed || (this.peer && this.peer !== message.source)) return;
    // Account for datagram boundaries as well as payload space, including
    // empty datagrams. UDP permits loss when the receive buffer is full.
    const size = Math.max(1, message.bytes.length);
    if (this.queue.length >= 512 || (this.queuedBytes &&
        this.queuedBytes + size > Math.min(this.receiveSize || 212992, 4194304))) return;
    this.queue.push(message);
    this.queuedBytes += size;
    if (this.reader) {
      const reader = this.reader;
      this.reader = null;
      const value = this.consume(reader.packet, reader.peek, reader.address);
      reader.pending.finish(reader.channel ? 1 : value);
    } else signalSelector(this.net.vm);
  }

  private consume(packet: Packet, peek: boolean, address?: Address): number {
    const message = this.queue[0];
    if (!peek) {
      this.queue.shift();
      this.queuedBytes -= Math.max(1, message.bytes.length);
    }
    if (packet) {
      const data = packet['java/net/DatagramPacket/buf'].array;
      const offset = packet['java/net/DatagramPacket/offset'];
      // bufLength remains the caller's capacity across repeated receives.
      const length = Math.min(message.bytes.length, packet['java/net/DatagramPacket/bufLength']);
      for (let i = 0; i < length; i++) data[offset + i] = (message.bytes[i] << 24) >> 24;
      packet['java/net/DatagramPacket/address'] = this.loopback;
      packet['java/net/DatagramPacket/port'] = message.source;
      packet['java/net/DatagramPacket/length'] = length;
    } else if (address) {
      const holder = address['java/net/InetAddress/holder'];
      holder['java/net/InetAddress$InetAddressHolder/address'] = LOCAL;
      holder['java/net/InetAddress$InetAddressHolder/family'] = 1;
    }
    return peek ? message.source : undefined;
  }

  receive(thread: JVMThread, packet: Packet, peek: boolean, address?: Address, channel = false): number | void {
    if (!this.port || !this.port.localPort || this.reader) {
      return thread.throwNewException(SOCKET, 'UDP socket is not ready');
    }
    if (packet) {
      const offset = packet['java/net/DatagramPacket/offset'], length = packet['java/net/DatagramPacket/bufLength'];
      if (offset < 0 || length < 0 || offset > packet['java/net/DatagramPacket/buf'].array.length - length) {
        return thread.throwNewException(ILLEGAL, 'Invalid UDP receive range');
      }
    }
    if (this.queue.length) {
      const value = this.consume(packet, peek, address);
      return channel ? 1 : value;
    }
    const timeout = channel ? 0 : this.owner['java/net/AbstractPlainDatagramSocketImpl/timeout'];
    const pending = new Pending(thread, this, timeout, () => {
      if (!this.reader || this.reader.pending !== pending) return;
      this.reader = null;
      pending.finish(undefined, TIMEOUT, 'Receive timed out');
    });
    this.reader = {pending, packet, peek, address, channel};
  }

  setOption(thread: JVMThread, key: number, value: ObjectValue): void {
    const requested = (<JVMTypes.java_lang_Integer>value)['java/lang/Integer/value'];
    const flag = !!(<JVMTypes.java_lang_Boolean>value)['java/lang/Boolean/value'];
    const raw = this.port && this.port.raw;
    try {
      switch (key) {
        case REUSE: this.reuse = flag; return;
        case BROADCAST:
          if (raw) raw.setBroadcast(flag);
          this.broadcast = flag;
          return;
        case SNDBUF:
        case RCVBUF: {
          if (requested < 0) return thread.throwNewException(ILLEGAL, 'Negative UDP buffer size');
          const size = Math.max(1024, Math.min(requested, 4194304));
          if (key === SNDBUF) {
            if (raw) raw.setSendBufferSize(size);
            this.sendSize = size;
          } else {
            if (raw) raw.setRecvBufferSize(size);
            this.receiveSize = size;
          }
          return;
        }
      }
    } catch (_) { return thread.throwNewException(SOCKET, 'Cannot set UDP option'); }
    thread.throwNewException(SOCKET, 'UDP option unsupported');
  }

  getOption(thread: JVMThread, key: number): ObjectValue {
    const raw = this.port && this.port.raw;
    try {
      switch (key) {
        case BINDADDR: return this.peer && !ipv4(this.local) ? this.loopback : this.local;
        case REUSE: return boxPrimitiveValue(thread, 'Z', +this.reuse);
        case BROADCAST: return boxPrimitiveValue(thread, 'Z', +this.broadcast);
        case SNDBUF: return boxPrimitiveValue(thread, 'I', raw ? raw.getSendBufferSize() : this.sendSize || 212992);
        case RCVBUF: return boxPrimitiveValue(thread, 'I', raw ? raw.getRecvBufferSize() : this.receiveSize || 212992);
        case IP_TOS: return boxPrimitiveValue(thread, 'I', 0);
      }
    } catch (_) {
      thread.throwNewException(SOCKET, 'Cannot read UDP option');
      return;
    }
    thread.throwNewException(SOCKET, 'UDP option unsupported');
  }

  close(halt = false): void {
    if (this.closed) return;
    this.closed = true;
    this.net.active.delete(this);
    owners.delete(this.owner);
    const fd = this.owner['java/net/DatagramSocketImpl/fd'];
    if (fd) fd['java/io/FileDescriptor/fd'] = -1;
    if (this.port) this.port.release(this);
    this.port = null;
    this.queue = [];
    this.queuedBytes = 0;
    const cancel = (pending: Pending) => pending.finish(undefined, SOCKET, 'Socket closed', halt);
    if (this.binding) cancel(this.binding);
    if (this.reader) cancel(this.reader.pending);
    this.sends.forEach(cancel);
    this.sends.clear();
    this.binding = null;
    this.reader = null;
  }
}

function endpoint(thread: JVMThread, owner: Owner): Endpoint {
  const socket = owners.get(owner);
  if (!socket || socket.net !== networks.get(thread.getJVM())) {
    thread.throwNewException(SOCKET, 'Socket closed');
    return;
  }
  return socket;
}

// The JDK's init methods resolve JNI field IDs. Verify the descriptors of
// the generated JVM field names before the first packet or provider is used.
function checkLayout(thread: JVMThread, type: string, fields: [string, string][]): void {
  const cls = <ReferenceClassData<ObjectValue>>thread.getBsCl().getResolvedClass('Ljava/net/' + type + ';');
  for (const [name, descriptor] of fields) {
    if (!cls || !cls.fieldLookup(name, descriptor)) {
      return thread.throwNewException('Ljava/lang/NoSuchFieldError;', type + '.' + name);
    }
  }
}

class DatagramPacket {
  static 'init()V'(thread: JVMThread): void {
    checkLayout(thread, 'DatagramPacket', [['buf', '[B'], ['offset', 'I'], ['length', 'I'],
      ['bufLength', 'I'], ['address', 'Ljava/net/InetAddress;'], ['port', 'I']]);
  }
}

class PlainDatagramSocketImpl {
  static 'init()V'(thread: JVMThread): void {
    checkLayout(thread, 'PlainDatagramSocketImpl', [['localPort', 'I'], ['fd', 'Ljava/io/FileDescriptor;'], ['timeout', 'I']]);
  }

  static 'datagramSocketCreate()V'(thread: JVMThread, owner: Owner): void {
    const net = network(thread);
    if (!net || owners.has(owner)) return thread.throwNewException(SOCKET, 'UDP unavailable or denied by host');
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    thread.getBsCl().initializeClass(thread, 'Ljava/net/InetAddress;', cls => {
      if (!cls) return;
      const inet = <ReferenceClassData<Address>>cls;
      const address = <typeof JVMTypes.java_net_InetAddress>inet.getConstructor(thread);
      address['java/net/InetAddress/getLoopbackAddress()Ljava/net/InetAddress;'](thread, [], (error, loopback) => {
        if (error) return thread.throwException(error);
        address['java/net/InetAddress/anyLocalAddress()Ljava/net/InetAddress;'](thread, [], (failure, wildcard) => {
          if (failure) return thread.throwException(failure);
          new Endpoint(net, owner, loopback, wildcard);
          thread.asyncReturn();
        });
      });
    });
  }

  static 'datagramSocketClose()V'(thread: JVMThread, owner: Owner): void {
    const socket = owners.get(owner);
    if (socket && socket.net.vm === thread.getJVM()) socket.close();
  }

  static 'bind0(ILjava/net/InetAddress;)V'(thread: JVMThread, owner: Owner, port: number, address: Address): void {
    endpoint(thread, owner)?.bind(thread, port, address);
  }

  static 'connect0(Ljava/net/InetAddress;I)V'(thread: JVMThread, owner: Owner, address: Address, port: number): void {
    endpoint(thread, owner)?.connect(thread, address, port);
  }

  static 'disconnect0(I)V'(thread: JVMThread, owner: Owner): void {
    const socket = endpoint(thread, owner);
    if (socket) socket.peer = 0;
  }

  static 'send(Ljava/net/DatagramPacket;)V'(thread: JVMThread, owner: Owner, packet: Packet): void {
    endpoint(thread, owner)?.send(thread, packet);
  }

  static 'receive0(Ljava/net/DatagramPacket;)V'(thread: JVMThread, owner: Owner, packet: Packet): void {
    endpoint(thread, owner)?.receive(thread, packet, false);
  }

  static 'peekData(Ljava/net/DatagramPacket;)I'(thread: JVMThread, owner: Owner, packet: Packet): number | void {
    return endpoint(thread, owner)?.receive(thread, packet, true);
  }

  static 'peek(Ljava/net/InetAddress;)I'(thread: JVMThread, owner: Owner, address: Address): number | void {
    return endpoint(thread, owner)?.receive(thread, null, true, address);
  }

  static 'dataAvailable()I'(thread: JVMThread, owner: Owner): number {
    return endpoint(thread, owner)?.available();
  }

  static 'socketSetOption0(ILjava/lang/Object;)V'(thread: JVMThread, owner: Owner, key: number, value: ObjectValue): void {
    endpoint(thread, owner)?.setOption(thread, key, value);
  }

  static 'socketGetOption(I)Ljava/lang/Object;'(thread: JVMThread, owner: Owner, key: number): ObjectValue {
    return endpoint(thread, owner)?.getOption(thread, key);
  }

  static 'join(Ljava/net/InetAddress;Ljava/net/NetworkInterface;)V'(thread: JVMThread): void { noMulticast(thread); }
  static 'leave(Ljava/net/InetAddress;Ljava/net/NetworkInterface;)V'(thread: JVMThread): void { noMulticast(thread); }
  static 'setTimeToLive(I)V'(thread: JVMThread): void { noMulticast(thread); }
  static 'getTimeToLive()I'(thread: JVMThread): void { noMulticast(thread); }
  static 'setTTL(B)V'(thread: JVMThread): void { noMulticast(thread); }
  static 'getTTL()B'(thread: JVMThread): void { noMulticast(thread); }
}

function noMulticast(thread: JVMThread): void {
  thread.throwNewException(SOCKET, 'Multicast outside the UDP loopback capability');
}

type View = JVMTypes.java_net_DatagramSocket;

class DatagramChannel {
  static 'receivePacket(Ljava/net/DatagramSocket;Ljava/net/DatagramPacket;Z)Z'(
      thread: JVMThread, view: View, packet: Packet, blocking: number): number | void {
    const socket = endpoint(thread, <Owner>view['java/net/DatagramSocket/impl']);
    if (!socket) return;
    if (!blocking && !(socket.readyOps() & 1)) return 0;
    return socket.receive(thread, packet, false, undefined, true);
  }

  static 'sendNow(Ljava/net/DatagramSocket;Ljava/net/DatagramPacket;)Z'(
      thread: JVMThread, view: View, packet: Packet): number | void {
    return endpoint(thread, <Owner>view['java/net/DatagramSocket/impl'])?.send(thread, packet, true);
  }

  static 'readyOps(Ljava/net/DatagramSocket;)I'(thread: JVMThread, view: View): number {
    const endpoint = owners.get(<Owner>view['java/net/DatagramSocket/impl']);
    return endpoint && endpoint.net.vm === thread.getJVM() ? endpoint.readyOps() : 0;
  }
}

export const datagramNatives = {
  'sun/nio/ch/DoppioDatagramChannel': DatagramChannel,
  'sun/nio/ch/DoppioSelector': DatagramSelector,
  'java/net/DatagramPacket': DatagramPacket,
  'java/net/PlainDatagramSocketImpl': PlainDatagramSocketImpl
};
