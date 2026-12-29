import type {Socket} from 'dgram';
import type * as JVMTypes from '../includes/JVMTypes';
import type {ReferenceClassData} from './ClassData';
import type {JVMThread} from './threading';
import {ThreadStatus} from './enums';
import {loopbackHost} from './LoopbackAddress';
import {boxPrimitiveValue, newArrayFromData} from './util';

type Owner = JVMTypes.java_net_PlainDatagramSocketImpl;
type Address = JVMTypes.java_net_InetAddress;
type Packet = JVMTypes.java_net_DatagramPacket;
type ObjectValue = JVMTypes.java_lang_Object;
type Device = JVMTypes.java_net_NetworkInterface;
type Group = {name: string; port: number; address: number; v6: boolean};
type Raw = Socket & {
  connect(port: number, host: string, done: (error?: NodeJS.ErrnoException) => void): void;
  setMulticastInterface(address: string): void;
  setRecvBufferSize(n: number): void;
  setSendBufferSize(n: number): void;
  getRecvBufferSize(): number;
  getSendBufferSize(): number;
};
type Message = {source: number; bytes: Buffer; address?: Address};
type Reader = {pending: Pending; packet: Packet; peek: boolean; channel: boolean; address?: Address};
const LOOPBACK = '127.0.0.1', LOOPBACK6 = '::1', LOCAL = 0x7f000001;
const MULTICAST_IF = 16, MULTICAST_LOOP = 18, MULTICAST_IF2 = 31;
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

function ipv6(address: Address): number {
  const holder = address && (<JVMTypes.java_net_Inet6Address>address)['java/net/Inet6Address/holder6'];
  const bytes = holder && holder['java/net/Inet6Address$Inet6AddressHolder/ipaddress'];
  if (!bytes || bytes.array.length !== 16) return -1;
  if (bytes.array[15] === 1) return loopbackHost(address) === LOOPBACK6 ? 1 : -1;
  for (let i = 0; i < 16; ++i) if (bytes.array[i] !== 0) return -1;
  return 0;
}

function matchesGroup(group: Group, address: Address): boolean {
  if (!group) return false;
  if (!group.v6) return ipv4(address) === group.address;
  const holder = address && (<JVMTypes.java_net_Inet6Address>address)['java/net/Inet6Address/holder6'];
  if (!holder) return false;
  const scope = holder['java/net/Inet6Address$Inet6AddressHolder/scope_id'];
  const ip = holder['java/net/Inet6Address$Inet6AddressHolder/ipaddress']?.array;
  if ((scope !== 0 && scope !== 1) || !ip || ip.length !== 16 || (ip[0] & 255) !== 255 || ip[1] !== 17) return false;
  for (let i = 2; i < 12; ++i) if (ip[i] !== 0) return false;
  return (ip[12] << 24 | (ip[13] & 255) << 16 | (ip[14] & 255) << 8 | (ip[15] & 255)) === group.address;
}

function destination(group: Group): string {
  return group.v6 ? group.name + '%lo' : group.name;
}

function multicastDevice(group: Group): string {
  return group.v6 ? '::%lo' : LOOPBACK;
}

function sendError(error: NodeJS.ErrnoException): string {
  return error.code === 'ENETUNREACH' ? 'Network is unreachable' : 'UDP send failed';
}

function acceptsLoopback(device: Device, v6: boolean): boolean {
  const addresses = device && device['java/net/NetworkInterface/addrs'];
  return !!addresses && addresses.array.some(a => loopbackHost(a) === (v6 ? LOOPBACK6 : LOOPBACK));
}

function portKey(port: number, v6: boolean): number {
  return v6 ? port + 65536 : port;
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
 * can communicate with one host peer or one group on the loopback device. */
class Network {
  ports = new Map<number, Port>();
  active = new Set<Endpoint>();
  private cursor = 49152;
  constructor(readonly vm: object, readonly grant: number, readonly host: string, readonly group?: Group) {}

  allocate(): number {
    for (let i = 0; i < 16384; ++i) {
      const candidate = this.cursor;
      this.cursor = candidate === 65535 ? 49152 : candidate + 1;
      if (!this.ports.has(candidate) && !this.ports.has(portKey(candidate, true))) return candidate;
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
  const peer = /^(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})$/.exec(grant);
  const multicast = /^(isolated|multicast):239\.255\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2}):([1-9][0-9]{0,4})$/.exec(grant);
  // Only transient, interface-local IPv6 groups with an explicit lo zone.
  const multicast6 = /^(isolated|multicast):\[ff11::(0|[1-9a-f][0-9a-f]{0,3}):(0|[1-9a-f][0-9a-f]{0,3})%lo\]:([1-9][0-9]{0,4})$/.exec(grant);
  let group: Group;
  if (multicast) {
    if (+multicast[2] > 255 || +multicast[3] > 255) return null;
    group = {v6: false, name: '239.255.' + multicast[2] + '.' + multicast[3], port: +multicast[4],
      address: (0xefff0000 | (+multicast[2] << 8) | +multicast[3])};
  } else if (multicast6) {
    const address = parseInt(multicast6[2], 16) << 16 | parseInt(multicast6[3], 16);
    if (address === 0) return null;
    group = {v6: true, name: 'ff11::' + multicast6[2] + ':' + multicast6[3], port: +multicast6[4], address};
  }
  const port = peer ? +peer[2] : group ? group.port : 0;
  if (port > 65535 || (!port && grant !== 'isolated')) return null;
  const isolated = grant === 'isolated' || multicast?.[1] === 'isolated' || multicast6?.[1] === 'isolated';
  const host = typeof process !== 'undefined' && <any>process;
  if (!isolated && (typeof window !== 'undefined' || typeof self !== 'undefined' ||
      !host || host.platform !== 'linux' || !host.versions ||
      !host.versions.node || typeof host.getBuiltinModule !== 'function')) return null;
  const net = new Network(vm, isolated ? 0 : port, (peer?.[1] === '[::1]' || group?.v6) ? LOOPBACK6 : LOOPBACK, group);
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

class Port {
  members = new Set<Endpoint>();
  localPort = 0;
  private joined = false;

  constructor(readonly net: Network, readonly v4: boolean, readonly v6: boolean, readonly raw?: Raw) {}

  deliver(source: number, bytes: Buffer, address?: Address, multicast = false): void {
    if (multicast) {
      this.members.forEach(endpoint => {
        if (endpoint.member && !endpoint.blocked) endpoint.enqueue({source, bytes, address});
      });
      return;
    }
    let recipient: Endpoint;
    this.members.forEach(endpoint => {
      if (endpoint.matches(source, address) || (!endpoint.peer && (!recipient || !recipient.peer))) recipient = endpoint;
    });
    if (recipient) recipient.enqueue({source, bytes, address});
  }

  refreshMembership(): void {
    if (!this.raw || !this.net.group || this.localPort !== this.net.group.port) return;
    const wanted = Array.from(this.members).some(member => member.member);
    if (wanted === this.joined) return;
    if (wanted) this.raw.addMembership(this.net.group.name, multicastDevice(this.net.group));
    else this.raw.dropMembership(this.net.group.name, multicastDevice(this.net.group));
    this.joined = wanted;
  }

  release(endpoint: Endpoint): void {
    this.members.delete(endpoint);
    if (this.members.size) {
      try { this.refreshMembership(); } catch (_) { /* Remaining members still filter each delivery. */ }
      return;
    }
    for (const key of [this.localPort, portKey(this.localPort, true)]) {
      if (this.net.ports.get(key) === this) this.net.ports.delete(key);
    }
    // Close is also reachable before the bind callback and after a bind error.
    if (this.raw) {
      try { this.raw.close(); } catch (_) { /* No host handle was opened. */ }
    }
  }
}

class Endpoint {
  peer = 0;
  member = false;
  blocked = false;
  ttl = 1;
  private peerAddress: Address;
  private device: Device;
  private interfaceAddress: Address;
  private disableLoop = false;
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

  constructor(readonly net: Network, private owner: Owner, private loopback: Address, wildcard: Address,
      private defaultInterface = wildcard) {
    this.local = wildcard;
    // Never expose a Node file descriptor to guest FileInputStream/FileOutputStream.
    owner['java/net/DatagramSocketImpl/fd']['java/io/FileDescriptor/fd'] = -2;
    owners.set(owner, this);
  }

  bind(thread: JVMThread, localPort: number, address: Address): void {
    const ip = ipv4(address), six = ipv6(address);
    if (this.port || localPort < 0 || localPort > 65535) return thread.throwNewException(BIND, 'Invalid UDP bind');
    const group = this.net.group;
    const groupReceiver = !!group && localPort === group.port;
    if (ip !== LOCAL && ip !== 0 && six < 0 && !(groupReceiver && matchesGroup(group, address))) {
      return thread.throwNewException(DENIED, 'UDP bind outside loopback');
    }
    // In isolated mode an implicit wildcard can receive either family.
    const v4 = (ip !== -1 || (six === 0 && !this.net.grant)) && (!this.net.grant || this.net.host === LOOPBACK);
    const v6 = (six >= 0 || ip === 0 || (groupReceiver && group.v6 && matchesGroup(group, address))) && (!this.net.grant || this.net.host === LOOPBACK6);
    if (!v4 && !v6) return thread.throwNewException(DENIED, 'UDP address family outside host grant');
    if (this.net.host === LOOPBACK6 && ip === 0) address = this.local;
    const active = (v4 && this.net.ports.get(localPort)) || (v6 && this.net.ports.get(portKey(localPort, true)));
    if (active) {
      if (active.v4 !== v4 || active.v6 !== v6 || !this.reuse || Array.from(active.members).some(other => !other.reuse)) {
        return thread.throwNewException(BIND, 'Address already in use');
      }
      try { this.join(active, address, localPort); }
      catch (_) { return thread.throwNewException(BIND, 'Unable to join UDP group'); }
      return;
    }
    if (!this.net.grant) {
      localPort = localPort || this.net.allocate();
      if (!localPort) return thread.throwNewException(BIND, 'No available UDP port');
      this.join(new Port(this.net, v4, v6), address, localPort);
      return;
    }
    if (localPort && localPort !== this.net.grant) return thread.throwNewException(DENIED, 'UDP port outside host grant');
    let raw: Raw;
    try {
      raw = (<any>process).getBuiltinModule('node:dgram').createSocket(
        {type: v6 ? 'udp6' : 'udp4', ipv6Only: v6, reuseAddr: groupReceiver && this.reuse});
    } catch (_) {
      return thread.throwNewException(SOCKET, 'Host UDP unavailable');
    }
    const port = this.port = new Port(this.net, v4, v6, raw);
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
      if (remote.address !== this.net.host) return;
      if (groupReceiver) port.deliver(remote.port, bytes, this.loopback, true);
      else if (!group && remote.port === this.net.grant) port.deliver(remote.port, bytes, v6 ? this.loopback : undefined);
    });
    try {
      // A multicast receiver binds the exact granted group, never an
      // all-interface wildcard. Both membership and send interface are lo.
      raw.bind(localPort, groupReceiver ? destination(group) : this.net.host, () => {
        if (!this.binding) { port.release(this); return; }
        try {
          if (group) {
            // TTL changes are visible to the guest. Never allow guest options
            // to change the selected host interface or forward a packet off-host.
            raw.setMulticastInterface(multicastDevice(group));
            raw.setMulticastTTL(0);
            raw.setMulticastLoopback(true);
          }
          if (v4) raw.setBroadcast(this.broadcast);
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
    port.localPort = localPort;
    port.members.add(this);
    try { port.refreshMembership(); }
    catch (error) { port.members.delete(this); throw error; }
    this.port = port;
    this.net.active.add(this);
    if (port.v4) this.net.ports.set(localPort, port);
    if (port.v6) this.net.ports.set(portKey(localPort, true), port);
    this.local = address;
    this.owner['java/net/DatagramSocketImpl/localPort'] = localPort;
  }

  private multicast(address: Address): boolean {
    return matchesGroup(this.net.group, address);
  }

  private allowed(address: Address, port: number): boolean {
    if (!this.port || port <= 0 || port > 65535) return false;
    if (this.multicast(address)) return (this.net.group.v6 ? this.port.v6 : this.port.v4) && port === this.net.group.port;
    const v6 = ipv6(address) === 1;
    if (v6 ? !this.port.v6 : !this.port.v4 || ipv4(address) !== LOCAL) return false;
    return !this.net.grant || (!this.net.group && port === this.net.grant) || this.net.ports.has(portKey(port, v6));
  }

  matches(source: number, address?: Address): boolean {
    return this.peer === source && !this.multicast(this.peerAddress) && (ipv6(address) === 1) === (ipv6(this.peerAddress) === 1);
  }

  membership(thread: JVMThread, address: Address, device: Device, join: boolean): void {
    const v6 = this.net.group?.v6;
    if (!this.multicast(address) || (device && !acceptsLoopback(device, v6)) ||
        (this.port && !(v6 ? this.port.v6 : this.port.v4))) {
      return thread.throwNewException(DENIED, 'UDP multicast group or interface outside host grant');
    }
    if (this.member === join) return thread.throwNewException(SOCKET, join ? 'Already a member' : 'Not a member');
    this.member = join;
    try { if (this.port) this.port.refreshMembership(); }
    catch (_) {
      this.member = !join;
      return thread.throwNewException(SOCKET, 'Unable to update UDP multicast membership');
    }
    this.blocked = false;
  }

  connect(thread: JVMThread, address: Address, port: number): void {
    if (!this.allowed(address, port)) return thread.throwNewException(DENIED, 'UDP peer outside VM grant');
    // Datagram connections select a default peer and filter inbound messages.
    // Keep the bind across disconnect, including Linux ephemeral ports.
    this.peer = port;
    this.peerAddress = address;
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
    const group = this.multicast(address);
    const six = group ? this.net.group.v6 : ipv6(address) === 1;
    if (!this.port || !this.port.localPort || length > (six ? 65527 : 65507) || !target) {
      return thread.throwNewException(SOCKET, 'Invalid UDP destination or length');
    }
    if (!this.allowed(address, target)) return thread.throwNewException(DENIED, 'UDP peer outside VM grant');
    if (this.peer && (this.peer !== target || this.multicast(this.peerAddress) !== this.multicast(address) ||
        ipv6(this.peerAddress) !== ipv6(address))) return thread.throwNewException(ILLEGAL, 'Connected UDP peer differs');
    // Connected sends use the JDK channel write path, where a source
    // with no remaining bytes does not emit a datagram.
    if (this.peer && !length) return immediate ? 1 : undefined;
    if (this.writeFailed) {
      this.writeFailed = false;
      return thread.throwNewException(SOCKET, 'UDP send failed');
    }
    if (immediate && !(this.readyOps() & 4)) return 0;
    const bytes = Buffer.from(<any>data.slice(offset, offset + length));
    if (group && this.disableLoop) return immediate ? 1 : undefined;
    const recipient = group && this.net.grant ? undefined : this.net.ports.get(portKey(target, six));
    const host = group ? destination(this.net.group) : this.net.host;
    if (recipient) recipient.deliver(this.port.localPort, bytes, group ? this.loopback : address, group);
    else if (this.net.grant && immediate && !(group && six)) {
      // A nonblocking write returns after Node accepts the packet, without
      // waiting for the completion callback. Bound outstanding payload bytes.
      const size = Math.max(1, length);
      this.outbound += size;
      try {
        this.port.raw.send(bytes, 0, length, this.net.grant, host, error => {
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
      // Even a nonblocking IPv6 multicast send must report a missing kernel
      // route before Java advances the source buffer. Only await sendmsg.
      const complete = (error?: NodeJS.ErrnoException) => {
        if (!this.sends.delete(pending)) return;
        if (error) pending.finish(undefined, SOCKET, sendError(error));
        else pending.finish(immediate ? 1 : undefined);
      };
      // Neither the address nor the port in this call originates in guest memory.
      try { this.port.raw.send(bytes, 0, length, this.net.grant, host, complete); }
      catch (err) { complete(err); }
      return;
    }
    if (immediate) return 1;
  }

  available(): number { return this.queue.length ? this.queue[0].bytes.length : 0; }

  enqueue(message: Message): void {
    if (this.closed || (this.peer && !this.matches(message.source, message.address))) return;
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
      packet['java/net/DatagramPacket/address'] = message.address || this.loopback;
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
        case MULTICAST_IF:
          if (!loopbackHost(<Address>value) || ((this.net.grant || this.net.group) && loopbackHost(<Address>value) !== this.net.host))
            return thread.throwNewException(DENIED, 'UDP interface outside loopback');
          this.interfaceAddress = <Address>value;
          this.device = undefined;
          return;
        case MULTICAST_IF2:
          if (!acceptsLoopback(<Device>value, this.net.host === LOOPBACK6)) return thread.throwNewException(DENIED, 'UDP interface outside loopback');
          this.device = <Device>value;
          // An explicit legacy address retains its scope when the same
          // device is subsequently selected through setNetworkInterface.
          if (!this.interfaceAddress) {
            this.interfaceAddress = this.device['java/net/NetworkInterface/addrs'].array
              .find(address => loopbackHost(address) === this.net.host);
          }
          return;
        case MULTICAST_LOOP: this.disableLoop = flag; return;
        case REUSE: this.reuse = flag; return;
        case BROADCAST:
          if (raw && this.port.v4) raw.setBroadcast(flag);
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

  private interfaceOption(thread: JVMThread): Device {
    if (this.device) return this.device;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    thread.getBsCl().initializeClass(thread, 'Ljava/net/NetworkInterface;', cls => {
      if (!cls) return;
      const ctor = (<ReferenceClassData<Device>>cls).getConstructor(thread);
      const network = <typeof JVMTypes.java_net_NetworkInterface>ctor;
      if (this.interfaceAddress) {
        network['java/net/NetworkInterface/getByInetAddress(Ljava/net/InetAddress;)Ljava/net/NetworkInterface;'](
          thread, [this.interfaceAddress], (e, value) => e ? thread.throwException(e) : thread.asyncReturn(value));
      } else {
        // Legacy MulticastSocket represents the default interface with index zero.
        const result = new ctor(thread);
        const empty = newArrayFromData<Address>(thread, thread.getBsCl(), '[Ljava/net/InetAddress;', []);
        result['<init>(Ljava/lang/String;I[Ljava/net/InetAddress;)V'](thread,
          [thread.getJVM().internString(''), 0, empty], e => e ? thread.throwException(e) : thread.asyncReturn(result));
      }
    });
    return undefined;
  }

  getOption(thread: JVMThread, key: number): ObjectValue {
    const raw = this.port && this.port.raw;
    try {
      switch (key) {
        case MULTICAST_IF: return this.interfaceAddress || this.defaultInterface;
        case MULTICAST_IF2: return this.interfaceOption(thread);
        case MULTICAST_LOOP: return boxPrimitiveValue(thread, 'Z', +this.disableLoop);
        case BINDADDR:
          if (!this.peer || (ipv4(this.local) !== 0 && ipv6(this.local) !== 0)) return this.local;
          return this.multicast(this.peerAddress) ? this.loopback : this.peerAddress;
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
      if (net.host === LOOPBACK6) {
        const literal = (last: number, done: (e?: JVMTypes.java_lang_Throwable, value?: Address) => void) => {
          const bytes = newArrayFromData<number>(thread, thread.getBsCl(), '[B',
            [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, last]);
          address['java/net/InetAddress/getByAddress([B)Ljava/net/InetAddress;'](thread, [bytes], done);
        };
        literal(1, (error, loopback) => {
          if (error) return thread.throwException(error);
          literal(0, (failure, wildcard) => {
            if (failure) return thread.throwException(failure);
            address['java/net/InetAddress/anyLocalAddress()Ljava/net/InetAddress;'](thread, [], (error, any) => {
              if (error) return thread.throwException(error);
              new Endpoint(net, owner, loopback, wildcard, any);
              thread.asyncReturn();
            });
          });
        });
        return;
      }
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

  static 'join(Ljava/net/InetAddress;Ljava/net/NetworkInterface;)V'(
      thread: JVMThread, owner: Owner, address: Address, device: Device): void {
    endpoint(thread, owner)?.membership(thread, address, device, true);
  }

  static 'leave(Ljava/net/InetAddress;Ljava/net/NetworkInterface;)V'(
      thread: JVMThread, owner: Owner, address: Address, device: Device): void {
    endpoint(thread, owner)?.membership(thread, address, device, false);
  }

  static 'setTimeToLive(I)V'(thread: JVMThread, owner: Owner, ttl: number): void {
    const socket = endpoint(thread, owner);
    if (socket) socket.ttl = ttl;
  }

  static 'getTimeToLive()I'(thread: JVMThread, owner: Owner): number {
    return endpoint(thread, owner)?.ttl;
  }

  static 'setTTL(B)V'(thread: JVMThread, owner: Owner, ttl: number): void {
    const socket = endpoint(thread, owner);
    if (socket) socket.ttl = ttl & 255;
  }

  static 'getTTL()B'(thread: JVMThread, owner: Owner): number {
    return (endpoint(thread, owner)?.ttl << 24) >> 24;
  }
}

class DatagramSupport {
  // The retained SDK silently falls back to Java packet filtering if native
  // connect fails. Check the actual kernel route before entering that fallback.
  // This temporary IPv6-only socket sends no data and never leaves loopback.
  static 'checkGroupRoute(Ljava/net/InetAddress;I)V'(thread: JVMThread, address: Address, port: number): void {
    const net = networks.get(thread.getJVM());
    if (!net?.grant || !net.group?.v6 || port !== net.grant || !matchesGroup(net.group, address)) return;
    let probe: Raw;
    try {
      probe = (<any>process).getBuiltinModule('node:dgram').createSocket({type: 'udp6', ipv6Only: true});
    } catch (_) {
      return thread.throwNewException(SOCKET, 'Host UDP unavailable');
    }
    let active = true;
    const finish = (error?: NodeJS.ErrnoException, halt = false) => {
      if (!active) return;
      active = false;
      try { probe.close(); } catch (_) { /* Bind may have failed. */ }
      pending.finish(undefined, error ? SOCKET : undefined, error && sendError(error), halt);
    };
    const pending = new Pending(thread, () => finish(undefined, true));
    probe.once('error', finish);
    try {
      probe.bind(0, LOOPBACK6, () => {
        if (!active) return;
        try {
          probe.setMulticastInterface(multicastDevice(net.group));
          probe.setMulticastTTL(0);
          probe.connect(port, destination(net.group), finish);
        } catch (error) { finish(error); }
      });
    } catch (error) { finish(error); }
  }
}

type View = JVMTypes.java_net_DatagramSocket;

class DatagramChannel {
  static 'blockLoopback(Ljava/net/DatagramSocket;Z)V'(thread: JVMThread, view: View, blocked: number): void {
    const socket = endpoint(thread, <Owner>view['java/net/DatagramSocket/impl']);
    if (socket) socket.blocked = !!blocked;
  }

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
  'java/net/DoppioDatagrams': DatagramSupport,
  'sun/nio/ch/DoppioDatagramChannel': DatagramChannel,
  'sun/nio/ch/DoppioSelector': DatagramSelector,
  'java/net/DatagramPacket': DatagramPacket,
  'java/net/PlainDatagramSocketImpl': PlainDatagramSocketImpl
};
