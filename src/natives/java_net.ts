import * as Doppio from '../doppiojvm';
import host from '../global';
import {loopbackHost} from '../LoopbackAddress';
import {datagramNatives} from '../DatagramHost';
import {TLS13Settings} from '../TLS13Host';
import {LoopbackSocket, SocketChannelHost, TLS13SocketHost} from '../SocketHost';
import {WebSocketHost} from '../WebSocketHost';
import JVMThread = Doppio.VM.Threading.JVMThread;
import ReferenceClassData = Doppio.VM.ClassFile.ReferenceClassData;
import IJVMConstructor = Doppio.VM.ClassFile.IJVMConstructor;
import logging = Doppio.Debug.Logging;
import util = Doppio.VM.Util;
import ThreadStatus = Doppio.VM.Enums.ThreadStatus;
import debug = logging.debug;
import interfaces = Doppio.VM.Interfaces;
import * as JVMTypes from '../../includes/JVMTypes';
import {setImmediate} from 'browserfs';

declare var Websock: {
  new (): interfaces.IWebsock;
}

export default function (): any {
  /**
   * If an application wants to open a TCP/UDP connection to "foobar.com", the application must first perform
   * a DNS lookup to determine the IP of that domain, and then open a socket to that IP. Doppio needs to emulate
   * this same functionality in JavaScript.
   *
   * However, the browser does not expose any DNS interfaces, as DNS lookup is provided opaquely by the browser
   * platform. For example, an application can make a WebSocket connection directly to "https://foobar.com/", and
   * will never know that domain's IP.
   *
   * To get around this missing functionality, Doppio returns an unused private IP in the range of 240.0.0.0 to
   * 250.0.0.0 for each unique DNS lookup. Doppio uses this IP as a token for that particular DNS lookup. When
   * the application attempts to connect to an IP in this range, Doppio uses the IP as a key into a hash table,
   * which returns a domain name that Doppio uses in the resulting WebSocket connection. An application will never
   * try to connect to one of these invalid IP addresses directly, so Doppio can distinguish between connections to
   * specific IP addresses and connections to domains.
   */
  var host_lookup: {[addr: number]: string} = {},
    host_reverse_lookup: {[real_addr: string]: number} = {},
    // 240.0.0.0 .. 250.0.0.0 is currently unused address space
    next_host_address = 0xF0000000;

  // See RFC 6455 section 7.4
  function websocket_status_to_message(status: number): string {
    switch (status) {
      case 1000:
        return 'Normal closure';
      case 1001:
        return 'Endpoint is going away';
      case 1002:
        return 'WebSocket protocol error';
      case 1003:
        return 'Server received invalid data';
    }
    return 'Unknown status code or error';
  }

  function next_address(): number {
    next_host_address++;
    if (next_host_address > 0xFA000000) {
      logging.error('Out of addresses');
      next_host_address = 0xF0000000;
    }
    return next_host_address;
  }

  function pack_address(address: number[]): number {
    var i: number, ret = 0;
    for (i = 3; i >= 0; i--) {
      ret |= address[i] & 0xFF;
      ret <<= 8;
    }
    return ret;
  }

  function host_allocate_address(address: string): number {
    var ret = next_address();
    host_lookup[ret] = address;
    host_reverse_lookup[address] = ret;
    return ret;
  }

  /**
   * Asynchronously read data from a socket. Note that if this passes 0 to the
   * callback, Java will think it has received an EOF. Thus, we should wait until:
   * - We have at least one byte to return.
   * - The socket is closed.
   */
  function socket_read_async(impl: JVMTypes.java_net_PlainSocketImpl, b: JVMTypes.JVMArray<number>, offset: number, len: number, resume_cb: (arg: number) => void): void {
    var i: number,
      available = impl.$ws.rQlen(),
      trimmed_len = available < len ? available : len,
      read = impl.$ws.rQshiftBytes(trimmed_len);
    for (i = 0; i < trimmed_len; i++) {
      b.array[offset++] = read[i];
    }
    resume_cb(trimmed_len);
  }

  class java_net_Inet4Address {

    public static 'init()V'(thread: JVMThread): void {
      // NOP
    }

  }

  class java_net_Inet4AddressImpl {

    public static 'getLocalHostName()Ljava/lang/String;'(thread: JVMThread, javaThis: JVMTypes.java_net_Inet4AddressImpl): JVMTypes.java_lang_String {
      return thread.getJVM().internString('localhost');
    }

    public static 'lookupAllHostAddr(Ljava/lang/String;)[Ljava/net/InetAddress;'(thread: JVMThread, javaThis: JVMTypes.java_net_Inet4AddressImpl, hostname: JVMTypes.java_lang_String): void {
      var rv = util.newObject<JVMTypes.java_net_Inet4Address>(thread, thread.getBsCl(), 'Ljava/net/Inet4Address;');
      rv['<init>(Ljava/lang/String;I)V'](thread, [hostname, host_allocate_address(hostname.toString())], (e?: JVMTypes.java_lang_Throwable) => {
        if (e) {
          thread.throwException(e);
        } else {
          thread.asyncReturn(util.newArrayFromData<JVMTypes.java_net_InetAddress>(thread, thread.getBsCl(), '[Ljava/net/InetAddress;', [rv]));
        }
      });
    }

    public static 'getHostByAddr([B)Ljava/lang/String;'(thread: JVMThread, javaThis: JVMTypes.java_net_Inet4AddressImpl, addr: JVMTypes.JVMArray<number>): JVMTypes.java_lang_String {
      var ret = host_reverse_lookup[pack_address(addr.array)];
      if (ret == null) {
        return null;
      }
      return util.initString(thread.getBsCl(), "" + ret);
    }

    public static 'isReachable0([BI[BI)Z'(thread: JVMThread, javaThis: JVMTypes.java_net_Inet4AddressImpl, arg0: JVMTypes.JVMArray<number>, arg1: number, arg2: JVMTypes.JVMArray<number>, arg3: number): boolean {
      return false;
    }

  }

  class java_net_Inet6Address {

    public static 'init()V'(thread: JVMThread): void {
      // NOP
    }

  }

  class java_net_InetAddress {

    public static 'init()V'(thread: JVMThread): void {
      // NOP
    }

  }

  class java_net_InetAddressImplFactory {

    public static 'isIPv6Supported()Z'(thread: JVMThread): boolean {
      return false;
    }

  }

  // The opt-in guest network is private to this VM, including in browsers.
  function useLoopback(thread: JVMThread): boolean {
    return !util.are_in_browser() || LoopbackSocket.isolated(thread);
  }

  class java_net_PlainSocketImpl {

    public static 'socketCreate(Z)V'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, stream: number): void {
      // A browser WebSocket can never act as a TCP listener.
      if (useLoopback(thread) || javaThis['java/net/SocketImpl/serverSocket']) {
        return LoopbackSocket.create(thread, javaThis, stream);
      } else {
        var fd = javaThis['java/net/SocketImpl/fd'];
        // Make the FileDescriptor valid with a dummy fd
        fd['java/io/FileDescriptor/fd'] = 8374;
        // Finally, create our websocket instance
        javaThis.$ws = new Websock();
        javaThis.$is_shutdown = false;
      }
    }

    public static 'socketConnect(Ljava/net/InetAddress;II)V'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, address: JVMTypes.java_net_InetAddress, port: number, timeout: number): void {
      if (useLoopback(thread)) return LoopbackSocket.of(thread, javaThis)?.connect(thread, address, port, timeout);
      var i: number,
        // The IPv4 case
        holder = address['java/net/InetAddress/holder'],
        addy = holder['java/net/InetAddress$InetAddressHolder/address'],
        // Assume scheme is ws for now
        host = 'ws://';
      if (host_lookup[addy] == null) {
        // Populate host string based off of IP address
        for (i = 3; i >= 0; i--) {
          var shift = i * 8;
          host += "" + ((addy & (0xFF << shift)) >>> shift) + ".";
        }
        // trim last '.'
        host = host.substring(0, host.length - 1);
      } else {
        host += host_lookup[addy];
      }
      // Add port
      host += ":" + port;
      debug("Connecting to " + host + " with timeout = " + timeout + " ms");
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      var id = 0,
        clear_state = () => {
          window.clearTimeout(id);
          javaThis.$ws.on('open', () => { });
          javaThis.$ws.on('close', () => { });
          javaThis.$ws.on('error', () => { });
        },
        error_cb = (msg: string) => {
          return (e: any) => {
            clear_state();
            thread.throwNewException('Ljava/io/IOException;', msg + ": " + e);
          };
        },
        close_cb = (msg: string) => {
          return (e: any) => {
            clear_state();
            thread.throwNewException('Ljava/io/IOException;', msg + ": " + websocket_status_to_message(e.status));
          };
        };
      // Success case
      javaThis.$ws.on('open', () => {
        debug('Open!');
        clear_state();
        thread.asyncReturn();
      });
      // Error cases
      javaThis.$ws.on('close', close_cb('Connection failed! (Closed)'));
      // Timeout case. In the case of no timeout, we set a default one of 10s.
      if (timeout === 0) {
        timeout = 10000;
      }
      // XXX: Casting to a number because NodeJS typings specify a Timer object.
      id = <number><any> setTimeout(error_cb('Connection timeout!'), timeout);
      debug("Host: " + host);
      // Launch!
      try {
        javaThis.$ws.open(host);
      } catch (err) {
        error_cb('Connection failed! (exception)')(err.message);
      }
    }

    public static 'socketBind(Ljava/net/InetAddress;I)V'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, arg0: JVMTypes.java_net_InetAddress, arg1: number): void {
      return LoopbackSocket.of(thread, javaThis)?.bind(thread, arg0, arg1);
    }

    public static 'socketListen(I)V'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, arg0: number): void {
      return LoopbackSocket.of(thread, javaThis)?.listen(thread, arg0);
    }

    public static 'socketAccept(Ljava/net/SocketImpl;)V'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, arg0: JVMTypes.java_net_SocketImpl): void {
      return LoopbackSocket.of(thread, javaThis)?.accept(thread, arg0);
    }

    public static 'socketAvailable()I'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl): number | void {
      if (useLoopback(thread)) return LoopbackSocket.of(thread, javaThis)?.available(thread);
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      setImmediate(() => {
        thread.asyncReturn(javaThis.$ws.rQlen());
      });
    }

    public static 'socketClose0(Z)V'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, arg0: number): void {
      if (useLoopback(thread)) return LoopbackSocket.closeDescriptor(thread, javaThis);
      // TODO: Something isn't working here
      javaThis.$ws.close();
    }

    public static 'socketShutdown(I)V'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, arg0: number): void {
      if (useLoopback(thread)) return LoopbackSocket.of(thread, javaThis)?.shutdown(thread, arg0);
      javaThis.$is_shutdown = true;
    }

    public static 'initProto()V'(thread: JVMThread): void {
      // NOP
    }

    public static 'socketSetOption0(IZLjava/lang/Object;)V'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, arg0: number, arg1: number, arg2: JVMTypes.java_lang_Object): void {
      if (useLoopback(thread) && arg0 !== 4102) {
        thread.throwNewException('Ljava/net/SocketException;', 'Unsupported loopback socket option');
      }
      // NOP
    }

    public static 'socketGetOption(ILjava/lang/Object;)I'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, arg0: number, arg1: JVMTypes.java_lang_Object): number {
      if (useLoopback(thread)) {
        if (arg0 === 15) return LoopbackSocket.of(thread, javaThis)?.localAddress(thread, arg1);
        if (arg0 === 4102) return javaThis['java/net/AbstractPlainSocketImpl/timeout'];
        thread.throwNewException('Ljava/net/SocketException;', 'Unsupported loopback socket option');
        return;
      }
      // NOP
      return 0;
    }

    public static 'socketSendUrgentData(I)V'(thread: JVMThread, javaThis: JVMTypes.java_net_PlainSocketImpl, data: number): void {
      if (useLoopback(thread)) {
        return thread.throwNewException('Ljava/net/SocketException;', 'Urgent data unavailable');
      }
      // Urgent data is meant to jump ahead of the
      // outbound stream. We keep no notion of this,
      // so queue up the byte like normal
      javaThis.$ws.send(data);
    }

  }

  class java_net_SocketInputStream {

    public static 'socketRead0(Ljava/io/FileDescriptor;[BIII)I'(thread: JVMThread, javaThis: JVMTypes.java_net_SocketInputStream, fd: JVMTypes.java_io_FileDescriptor, b: JVMTypes.JVMArray<number>, offset: number, len: number, timeout: number): number | void {
      var impl = <JVMTypes.java_net_PlainSocketImpl> javaThis['java/net/SocketInputStream/impl'];
      if (useLoopback(thread)) return LoopbackSocket.of(thread, impl)?.read(thread, b, offset, len, timeout);
      if (impl.$is_shutdown === true) {
        thread.throwNewException('Ljava/io/IOException;', 'Socket is shutdown.');
      } else {
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        setTimeout(() => {
          socket_read_async(impl, b, offset, len, (arg: number) => {
            thread.asyncReturn(arg);
          })
        }, timeout);
      }
    }

    public static 'init()V'(thread: JVMThread): void {
      // NOP
    }

  }

  class java_net_SocketOutputStream {

    public static 'socketWrite0(Ljava/io/FileDescriptor;[BII)V'(thread: JVMThread, javaThis: JVMTypes.java_net_SocketOutputStream, fd: JVMTypes.java_io_FileDescriptor, b: JVMTypes.JVMArray<number>, offset: number, len: number): void {
      var impl = <JVMTypes.java_net_PlainSocketImpl> javaThis['java/net/SocketOutputStream/impl'];
      if (useLoopback(thread)) return LoopbackSocket.of(thread, impl)?.write(thread, b, offset, len);
      if (impl.$is_shutdown === true) {
        thread.throwNewException('Ljava/io/IOException;', 'Socket is shutdown.');
      } else if (impl.$ws.get_raw_state() !== WebSocket.OPEN) {
        thread.throwNewException('Ljava/io/IOException;', 'Connection isn\'t open');
      } else {
        // TODO: This can be optimized by accessing the 'Q' directly
        impl.$ws.send(b.array.slice(offset, offset + len));
        // Let the browser write it out
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        setImmediate(() => {
          thread.asyncReturn();
        });
      }
    }

    public static 'init()V'(thread: JVMThread): void {
      // NOP
    }

  }

  // A single virtual loopback interface for both transports. This is a
  // guest namespace and does not enumerate host interfaces or addresses.
  function loopbackInterface(thread: JVMThread, all: boolean): void {
    const loader = thread.getBsCl(), name = thread.getJVM().internString('lo');
    thread.import(['Ljava/net/NetworkInterface;', 'Ljava/net/InetAddress;', 'Ljava/net/InterfaceAddress;'],
      (types: [IJVMConstructor<JVMTypes.java_net_NetworkInterface>, typeof JVMTypes.java_net_InetAddress,
        IJVMConstructor<JVMTypes.java_net_InterfaceAddress>]) => {
        const addresses: JVMTypes.java_net_InetAddress[] = [];
        const bindings: JVMTypes.java_net_InterfaceAddress[] = [];
        const add = (bytes: number[], mask: number, next: () => void) => {
          types[1]['getByAddress(Ljava/lang/String;[B)Ljava/net/InetAddress;'](thread,[null,util.newArrayFromData<number>(thread,loader,'[B',bytes)],
            (error?: JVMTypes.java_lang_Throwable, address?: JVMTypes.java_net_InetAddress) => {
              if (error) return thread.throwException(error);
              addresses.push(address);
              const item = new types[2](thread);
              item['java/net/InterfaceAddress/address'] = address;
              item['java/net/InterfaceAddress/maskLength'] = mask;
              bindings.push(item);
              next();
            });
        };
        add([127,0,0,1],8,() => add([0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],128,() => {
          const device = new types[0](thread);
          const array = util.newArrayFromData(thread,loader,'[Ljava/net/InetAddress;',addresses);
          device['<init>(Ljava/lang/String;I[Ljava/net/InetAddress;)V'](thread,[name,1,array],
            (error?: JVMTypes.java_lang_Throwable) => {
              if (error) return thread.throwException(error);
              // Native loopback bindings carry both the numeric scope and
              // interface. Inet6Address derives multicast scope from this IP.
              const v6 = <JVMTypes.java_net_Inet6Address>addresses[1];
              const scope = v6['java/net/Inet6Address/holder6'];
              scope['java/net/Inet6Address$Inet6AddressHolder/scope_id'] = 1;
              scope['java/net/Inet6Address$Inet6AddressHolder/scope_id_set'] = 1;
              scope['java/net/Inet6Address$Inet6AddressHolder/scope_ifname'] = device;
              scope['java/net/Inet6Address$Inet6AddressHolder/scope_ifname_set'] = 1;
              device['java/net/NetworkInterface/displayName'] = name;
              device['java/net/NetworkInterface/bindings'] = util.newArrayFromData(thread,loader,
                '[Ljava/net/InterfaceAddress;',bindings);
              thread.asyncReturn(all ? util.newArrayFromData(thread,loader,'[Ljava/net/NetworkInterface;',[device]) : device);
            });
        }));
      });
  }

  class java_net_NetworkInterface {
    public static 'init()V'(thread: JVMThread): void {}

    public static 'getAll()[Ljava/net/NetworkInterface;'(thread: JVMThread): void {
      loopbackInterface(thread,true);
    }

    public static 'getByName0(Ljava/lang/String;)Ljava/net/NetworkInterface;'(
        thread: JVMThread, name: JVMTypes.java_lang_String): void | null {
      if (name.toString() !== 'lo') return null;
      loopbackInterface(thread,false);
    }

    public static 'getByIndex0(I)Ljava/net/NetworkInterface;'(thread: JVMThread, index: number): void | null {
      if (index !== 1) return null;
      loopbackInterface(thread,false);
    }

    public static 'getByInetAddress0(Ljava/net/InetAddress;)Ljava/net/NetworkInterface;'(
        thread: JVMThread, address: JVMTypes.java_net_InetAddress): void | null {
      if (!loopbackHost(address)) return null;
      loopbackInterface(thread,false);
    }

    public static 'isLoopback0(Ljava/lang/String;I)Z'(thread: JVMThread, name: JVMTypes.java_lang_String, index: number): boolean {
      return index === 1 && name.toString() === 'lo';
    }

    public static 'isUp0(Ljava/lang/String;I)Z'(thread: JVMThread, name: JVMTypes.java_lang_String, index: number): boolean {
      return index === 1 && name.toString() === 'lo';
    }

    public static 'isP2P0(Ljava/lang/String;I)Z'(): boolean { return false; }
    public static 'supportsMulticast0(Ljava/lang/String;I)Z'(): boolean { return false; }
    public static 'getMTU0(Ljava/lang/String;I)I'(): number { return 65536; }
    public static 'getMacAddr0([BLjava/lang/String;I)[B'(): JVMTypes.JVMArray<number> { return null; }
  }

  const HTTP_LIMIT = 16 * 1024 * 1024;

  // A fetch body has one in-flight write. Resolving writer.write means the
  // host has pulled that chunk, so the guest may request another Flow item.
  // Browsers cannot stream HTTP/1.x requests. Unless the granted origin has
  // negotiated HTTP/2 or HTTP/3, send a bounded body after completion instead.
  function streamingUpload(origin: string): boolean {
    if (typeof host.TransformStream !== 'function') return false;
    if (!util.are_in_browser()) return true;
    if (!/^https:\/\//.test(origin) || !host.Request || !('duplex' in host.Request.prototype) ||
        !host.performance || !host.performance.getEntriesByType) return false;
    const entries = host.performance.getEntriesByType('resource').concat(host.performance.getEntriesByType('navigation'));
    return entries.some((entry: any) => /^h[23]$/.test(entry.nextHopProtocol) &&
      entry.name.indexOf(origin + '/') === 0);
  }

  class HttpUpload {
    public finished: Promise<void>;
    public stream: any;
    public buffer = new Uint8Array(0);
    public size = 0;
    private writer: any;
    private controller: any;
    private resolve: () => void;
    private reject: (failure: Error) => void;
    private settled = false;
    public failed = false;

    constructor(streaming: boolean) {
      this.finished = new Promise<void>((resolve, reject) => {
        this.resolve = resolve;
        this.reject = reject;
      });
      // A synchronous publisher can fail before fetch starts.
      this.finished.catch(() => {});
      if (streaming) {
        this.stream = new host.TransformStream({start: (controller: any) => { this.controller = controller; }});
        this.writer = this.stream.writable.getWriter();
      }
    }

    public write(bytes: Uint8Array): Promise<void> | void {
      if (this.settled) throw new Error('HTTP upload stopped');
      const end = this.size + bytes.length;
      if (end > HTTP_LIMIT) throw new Error('HTTP request exceeds 16 MiB');
      this.size = end;
      if (this.writer) return this.writer.write(bytes);
      if (end > this.buffer.length) {
        const grown = new Uint8Array(Math.min(HTTP_LIMIT, Math.max(8192, end, 2 * this.buffer.length)));
        grown.set(this.buffer);
        this.buffer = grown;
      }
      this.buffer.set(bytes, end - bytes.length);
    }

    public finish(): void {
      if (this.settled) return;
      const complete = () => {
        this.settled = true;
        this.resolve();
      };
      if (this.writer) this.writer.close().then(complete, (error: Error) => this.fail(error));
      else complete();
    }

    public fail(error: Error): void {
      if (this.settled) return;
      this.settled = true;
      this.failed = true;
      if (this.controller) this.controller.error(error);
      this.reject(error);
    }
  }

  // This property belongs to the host's VM startup options. Java code cannot
  // expand the grant by changing java.lang.System properties at runtime.
  class java_net_http_DoppioHttpExchange {
    public static 'enabled()Z'(thread: JVMThread): boolean {
      return !!thread.getJVM().getSystemProperty('doppio.http.origin') &&
        typeof host.fetch === 'function' && typeof host.AbortController === 'function';
    }

    public static 'abort()V'(thread: JVMThread, receiver: any): void {
      if (receiver.$cancel) receiver.$cancel();
      else if (receiver.$upload) receiver.$upload.fail(new Error('HTTP request aborted'));
    }

    public static 'prepareUpload(Z)V'(thread: JVMThread, receiver: any, buffer: boolean): void {
      const origin = thread.getJVM().getSystemProperty('doppio.http.origin');
      receiver.$upload = new HttpUpload(!buffer && streamingUpload(origin));
    }

    public static 'writeUpload([B)V'(thread: JVMThread, receiver: any, bytes: JVMTypes.JVMArray<number>): void {
      try {
        const upload: HttpUpload = receiver.$upload;
        if (!upload) throw new Error('HTTP upload stopped');
        const written = upload.write(new Uint8Array(<any>bytes.array));
        if (!written) return;
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        written.then(() => {
          if (thread.getStatus() === ThreadStatus.ASYNC_WAITING) thread.asyncReturn();
        }, failure => {
          if (thread.getStatus() === ThreadStatus.ASYNC_WAITING) thread.throwNewException('Ljava/io/IOException;', String(failure));
        });
      } catch (failure) {
        thread.throwNewException('Ljava/io/IOException;', String(failure));
      }
    }

    public static 'finishUpload()V'(thread: JVMThread, receiver: any): void {
      if (receiver.$upload) receiver.$upload.finish();
    }

    public static 'failUpload()V'(thread: JVMThread, receiver: any): void {
      if (receiver.$upload) receiver.$upload.fail(new Error('HTTP body publisher failed'));
    }

    public static 'fetch(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;I)V'(
        thread: JVMThread, receiver: any, uri: JVMTypes.java_lang_String,
        method: JVMTypes.java_lang_String, lines: JVMTypes.java_lang_String,
        timeout: number): void {
      const upload: HttpUpload = receiver.$upload;
      const prefix = 'java/net/http/DoppioHttpExchange/';
      // Guest request accessors can yield after the worker's last check.
      // Make the final check and controller publication one host operation.
      if (receiver[prefix + 'cancelled']) return;
      const controller = new host.AbortController();
      const cancel = () => {
        // JVMThread.halt bypasses the guest finally block. Drop the timer
        // and release a live reader even while a read is pending.
        if (timer !== null) clearTimeout(timer);
        if (upload) upload.fail(new Error('HTTP request aborted'));
        controller.abort();
        const reader = receiver.$reader;
        if (reader) {
          receiver.$reader = null;
          reader.releaseLock();
        }
      };
      let timedOut = false;
      const timer = timeout > 0 ? setTimeout(() => {
        timedOut = true;
        cancel();
      }, timeout) : null;
      receiver.$cancel = cancel;
      receiver.$remaining = HTTP_LIMIT;
      thread.abortHostRequest = cancel;
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      function waiting(): boolean {
        if (timer !== null) clearTimeout(timer);
        return thread.abortHostRequest === cancel && thread.getStatus() === ThreadStatus.ASYNC_WAITING;
      }
      async function exchange(): Promise<void> {
        const url = new host.URL(uri.toString());
        if (url.origin !== thread.getJVM().getSystemProperty('doppio.http.origin') ||
            !/^https?:$/.test(url.protocol) || url.username || url.password) {
          throw new Error('HTTP origin is outside this VM grant');
        }
        const headers = new host.Headers();
        for (const line of lines.toString().split('\n')) {
          const i = line.indexOf(':');
          if (i < 1) continue;
          const name = line.slice(0, i);
          if (/^(?:host|connection|content-length|transfer-encoding|cookie|origin|upgrade|proxy-.*|sec-.*)$/i.test(name)) {
            throw new Error('Restricted HTTP header');
          }
          headers.append(name, line.slice(i + 1));
        }
        const options: any = {
          method: method.toString(), headers, signal: controller.signal, credentials: 'omit',
          referrerPolicy: 'no-referrer', redirect: 'manual', cache: 'no-store'
        };
        if (upload) {
          if (upload.failed) throw new Error('HTTP body publisher failed');
          if (upload.stream) {
            options.body = upload.stream.readable;
            options.duplex = 'half';
          } else {
            await upload.finished;
            if (upload.size > 0) options.body = upload.buffer.subarray(0, upload.size);
            upload.buffer = null;
          }
        }
        if (controller.signal.aborted || receiver[prefix + 'cancelled']) throw new Error('HTTP request aborted');
        const response = host.fetch(url, options);
        const result = upload && upload.stream ? (await Promise.all([response, upload.finished]))[0] : await response;
        if (controller.signal.aborted) throw new Error('HTTP request aborted');
        if (result.type === 'opaqueredirect') throw new Error('Opaque redirect response');
        receiver[prefix + 'status'] = result.status;
        let responseHeaders = '';
        result.headers.forEach((value: string, key: string) => { responseHeaders += key + ':' + value + '\n'; });
        receiver[prefix + 'responseLines'] = util.initString(thread.getBsCl(), responseHeaders);
        if (result.body) receiver.$reader = result.body.getReader();
      }
      exchange().then(() => {
        if (waiting()) thread.asyncReturn();
      }, failure => {
        cancel();
        if (waiting()) thread.throwNewException(timedOut ? 'Ljava/net/http/HttpTimeoutException;' :
          'Ljava/io/IOException;', timedOut ? 'HTTP request timed out' : String(failure));
      });
    }

    public static 'readChunk()[B'(thread: JVMThread, receiver: any): JVMTypes.JVMArray<number> | void {
      const reader = receiver.$reader;
      if (!reader) return null;
      const cancel = receiver.$cancel;
      const waiting = () => thread.abortHostRequest === cancel &&
        thread.getStatus() === ThreadStatus.ASYNC_WAITING;
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      async function read(): Promise<number[]> {
        for (;;) {
          const chunk = await reader.read();
          if (receiver.$reader !== reader) return null;
          if (chunk.done) {
            reader.releaseLock();
            receiver.$reader = null;
            return null;
          }
          if (chunk.value.length === 0) continue;
          if (chunk.value.length > receiver.$remaining) {
            cancel();
            throw new Error('HTTP response exceeds 16 MiB');
          }
          receiver.$remaining -= chunk.value.length;
          const bytes = new Array<number>(chunk.value.length);
          for (let i = 0; i < bytes.length; i++) bytes[i] = (chunk.value[i] << 24) >> 24;
          return bytes;
        }
      }
      read().then(bytes => {
        if (waiting()) thread.asyncReturn(bytes === null ? null :
          util.newArrayFromData<number>(thread, thread.getBsCl(), '[B', bytes));
      }, failure => {
        if (waiting()) thread.throwNewException('Ljava/io/IOException;', String(failure));
      });
    }

    public static 'release()V'(thread: JVMThread, receiver: any): void {
      if (thread.abortHostRequest === receiver.$cancel) thread.abortHostRequest = null;
      if (receiver.$reader) receiver.$cancel();
      if (receiver.$upload) receiver.$upload.fail(new Error('HTTP upload stopped'));
      receiver.$upload = null;
      receiver.$cancel = null;
    }
  }

  return {
    ...datagramNatives,
    'java/net/http/DoppioWebSocket': WebSocketHost,
    'sun/nio/ch/DoppioSocketChannel': SocketChannelHost,
    'javax/net/ssl/DoppioTLS13': TLS13Settings,
    'javax/net/ssl/DoppioTLS13Socket': TLS13SocketHost,
    'java/net/http/DoppioHttpExchange': java_net_http_DoppioHttpExchange,
    'java/net/Inet4Address': java_net_Inet4Address,
    'java/net/Inet4AddressImpl': java_net_Inet4AddressImpl,
    'java/net/Inet6Address': java_net_Inet6Address,
    'java/net/InetAddress': java_net_InetAddress,
    'java/net/InetAddressImplFactory': java_net_InetAddressImplFactory,
    'java/net/PlainSocketImpl': java_net_PlainSocketImpl,
    'java/net/SocketInputStream': java_net_SocketInputStream,
    'java/net/SocketOutputStream': java_net_SocketOutputStream,
    'java/net/NetworkInterface': java_net_NetworkInterface
  };
};
