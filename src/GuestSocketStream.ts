import {setImmediate} from 'browserfs';

type Write = {data: Buffer; finish: (error?: Error) => void};
type Ports = {next: number; used: Set<number>};
const ports = new WeakMap<object,Ports>();
const LIMIT = 65536;

/**
 * A pair of bounded byte streams private to one VM. Guest ports never name
 * a host service. Writes pause when the receiver's ring fills, and a FIN
 * preserves unread bytes before EOF. SocketHost serializes 16 KiB writes.
 */
export class GuestSocketStream {
  public readableLength = 0;
  public destroyed = false;
  private peer: GuestSocketStream;
  private ring: Buffer;
  private head = 0;
  private blocked: Write;
  private eof = false;
  private changed: (ended: boolean) => void;

  private constructor(public localPort: number, public remotePort: number, private release: () => void) {}

  public static pair(vm: object, port: number): [GuestSocketStream,GuestSocketStream] {
    let state = ports.get(vm);
    if (!state) ports.set(vm, state = {next:49152, used:new Set<number>()});
    for (let n = 0; n < 16384; n++) {
      const local = state.next;
      state.next = local === 65535 ? 49152 : local + 1;
      if (local === port || state.used.has(local)) continue;
      state.used.add(local);
      const release = () => state.used.delete(local);
      const client = new GuestSocketStream(local,port,release);
      const server = new GuestSocketStream(port,local,release);
      client.peer = server;
      server.peer = client;
      return [client, server];
    }
    return null;
  }

  public watch(changed: (ended: boolean) => void): void {
    this.changed = changed;
    if (this.eof || this.readableLength) this.notify();
  }

  private notify(): void {
    if (this.changed) setImmediate(() => {
      if (!this.destroyed) this.changed(this.eof);
    });
  }

  // A channel may report only bytes it has actually enqueued in the
  // peer ring. A closed peer is ready to report a write error.
  public writableBytes(): number {
    if (this.destroyed || this.peer.destroyed || this.peer.eof) return -1;
    return LIMIT - this.peer.readableLength;
  }

  public read(size: number): Buffer {
    if (size === 0) return null;
    const result = Buffer.alloc(size);
    const first = Math.min(size,LIMIT - this.head);
    this.ring.copy(result,0,this.head,this.head + first);
    if (first < size) this.ring.copy(result,first,0,size - first);
    this.head = (this.head + size) % LIMIT;
    if (this.readableLength === LIMIT) this.peer.notify();
    this.readableLength -= size;
    this.flush();
    return result;
  }

  public write(data: Buffer, finish: (error?: Error) => void): void {
    if (this.destroyed || this.peer.destroyed || this.peer.eof) {
      setImmediate(() => finish(new Error('Guest socket closed')));
      return;
    }
    this.peer.blocked = {data,finish};
    this.peer.flush();
  }

  private flush(): void {
    const pending = this.blocked;
    if (!pending || pending.data.length + this.readableLength > LIMIT) return;
    this.blocked = null;
    if (!this.ring) this.ring = Buffer.alloc(LIMIT);
    const data = pending.data, pos = (this.head + this.readableLength) % LIMIT;
    const first = Math.min(data.length,LIMIT - pos);
    data.copy(this.ring,pos,0,first);
    if (first < data.length) data.copy(this.ring,0,first);
    this.readableLength += data.length;
    this.notify();
    setImmediate(() => pending.finish());
  }

  public end(): void {
    if (!this.peer.eof) {
      this.peer.eof = true;
      this.peer.notify();
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.changed = null;
    this.ring = null;
    this.readableLength = 0;
    if (this.blocked) {
      const request = this.blocked;
      this.blocked = null;
      setImmediate(() => request.finish(new Error('Guest socket closed')));
    }
    // Cancel a send still waiting for space in the other receive buffer.
    this.peer.blocked = null;
    this.end();
    if (this.peer.destroyed) this.release();
  }
}
