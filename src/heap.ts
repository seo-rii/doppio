// A power-of-two segregated freelist "heap",
// for explicit memory management into a buffer.
// by Emery Berger, www.cs.umass.edu/~emery

interface HashTable<T> {
  [key : number]: T;
}

export default class Heap {

  // size = total amount of memory for the heap.
  constructor(public readonly size: number) {
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new RangeError("heap size must be a non-negative safe integer");
    }
    this._buffer    = new Buffer(size);
    this._remaining = size;  // the whole thing is available.
    this._offset    = 0;     // start of the buffer.
    // Initialize the freelists.
    this._freeLists = new Array<Array<number>>(Heap._numSizeClasses);
    for (var i = 0; i < Heap._numSizeClasses; i++) {
      this._freeLists[i] = [];
    }
  }

  // The allocation owner, never a numeric address, identifies foreign
  // memory. A JNI frame may hold a view while Java re-enters and closes
  // the arena. Retire it immediately, defer reuse until the final return.
  private regions=new WeakMap<object,{raw:number,base:number,size:number,pins:number,closed:boolean}>();

  public registerRegion(owner:object,raw:number,base:number,size:number):void {
    this.regions.set(owner,{raw,base,size,pins:0,closed:false});
  }

  public region(owner:object):{base:number,size:number} {
    return this.regions.get(owner);
  }

  public pinRegion(owner:object):()=>void {
    const region=this.regions.get(owner);
    if (!region) throw new Error('Missing foreign memory region');
    region.pins++;
    return ()=>{
      if (--region.pins===0 && region.closed) this.free(region.raw);
    };
  }

  public releaseRegion(owner:object):void {
    const region=this.regions.get(owner);
    if (!region) return;
    this.regions.delete(owner);
    region.closed=true;
    if (region.pins===0) this.free(region.raw);
  }

  // Raw clients may use offset zero; native pointers must reserve it for null.
  malloc(size: number, nonNull: boolean = false): number {
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new RangeError("allocation size must be a non-negative safe integer");
    }
    // if size is less than a word, round it up to a word (4 bytes).
    if (size <= 4) {
      size = 4;
    }
    // compute the size class.
    var cl = Heap.size_to_class(size),
      list = this._freeLists[cl],
      index = list.length - 1;
    while (nonNull && index >= 0 && list[index] === 0) index--;
    // Reuse reserved slots even when no unallocated buffer space remains.
    if (index >= 0) {
      return index === list.length - 1 ? list.pop() : list.splice(index, 1)[0];
    }
    return this.refill(cl, nonNull);
  }

  // Deallocate memory.
  free(addr: number): void {
    // push this address onto the appropriate freelist.
    // first, mask the address.
    var masked = addr & ~(Heap._chunkSize - 1);
    // next, look up the class using the masked address.
    var cl = this._sizeMap[masked];
    // finally, push onto the appropriate free list.
    // TODO: for sanity, we could check to see if this was *really* freed
    // and drop it if not.
    this._freeLists[cl].push(addr);
  }

  // Offsets in this range are VM-local. Only a trusted JNI binding can
  // publish storage and the pointer itself is never written into Java fields.
  private borrowed: {base: number; data: Buffer; pointer?: Buffer}[] = [];
  private highWater = 0;

  public borrow(data: Buffer, pointer?: Buffer): number {
    // Preserve low address bits for alignmentOffset and reuse repeated JNI views.
    if (pointer) {
      const previous=this.borrowed.find(r=>r.pointer && r.pointer.equals(pointer) && r.data.length===data.length);
      if (previous) return previous.base;
    }
    const alignment=pointer ? 4096 : 16;
    const relative=pointer ? pointer.readUInt32LE(0) & (alignment-1) : 0;
    const base = Math.ceil(((this.highWater || this.size + 4096)-relative)/alignment)*alignment+relative;
    if (base + data.length > 0x7fffffff) throw new RangeError('Native address space exhausted');
    this.highWater = base + data.length + 16;
    this.borrowed.push({base, data, pointer:pointer && Buffer.from(pointer)});
    return base;
  }

  // A zero-length Buffer may have no backing address in Node. JNI still
  // exposes a one-past-the-end pointer for an empty slice of native storage.
  public borrowedPointer(addr:number): Buffer {
    const view=this.borrowed.find(r=>r.pointer && addr>=r.base && addr-r.base<=r.data.length);
    if (!view) return null;
    const result=Buffer.from(view.pointer);
    const low=result.readUInt32LE(0)+addr-view.base;
    result.writeUInt32LE(low>>>0,0);
    if (low>0xffffffff) result.writeUInt32LE((result.readUInt32LE(4)+1)>>>0,4);
    return result;
  }

  private external(addr: number, len: number): Buffer {
    for (let i=this.borrowed.length-1; i>=0; i--) {
      const region=this.borrowed[i], offset=addr-region.base;
      if (offset>=0 && len>=0 && len<=region.data.length-offset)
        return region.data.slice(offset,offset+len);
    }
    throw new RangeError('Out of bounds native buffer access');
  }

  // Store a word (32-bits) at this address.
  store_word(addr: number, value: number): void {
    // TODO: add sanity checks?
    if (addr>=this.size) this.external(addr,4).writeInt32LE(value,0);
    else this._buffer.writeInt32LE(value,addr);
  }

  // Access a byte at this location.
  get_byte(addr: number): number {
    // TODO: add sanity checks?
    return addr>=this.size ? this.external(addr,1)[0] : this._buffer[addr];
  }

  get_word(addr: number): number {
    return addr>=this.size ? this.external(addr,4).readInt32LE(0) : this._buffer.readInt32LE(addr);
  }

  get_buffer(addr: number, len: number): Buffer {
    return addr>=this.size ? this.external(addr,len) : this._buffer.slice(addr, addr + len);
  }

  get_signed_byte(addr: number): number {
    return addr>=this.size ? this.external(addr,1).readInt8(0) : this._buffer.readInt8(addr);
  }

  set_byte(addr: number, value: number): void {
    if (addr>=this.size) this.external(addr,1)[0]=value;
    else this._buffer[addr]=value;
  }

  set_signed_byte(addr: number, value: number): void {
    if (addr>=this.size) this.external(addr,1).writeInt8(value,0);
    else this._buffer.writeInt8(value,addr);
  }

  /**
   * Copy len bytes from srcAddr to dstAddr.
   */
  memcpy(srcAddr: number, dstAddr: number, len: number) {
    this.get_buffer(srcAddr,len).copy(this.get_buffer(dstAddr,len));
  }

  // Get more memory for a particular size class.
  private refill(cl: number, nonNull: boolean): number {
    // Get the largest size for this class.
    var sz = this.cl_to_size(cl);
    // A first large native allocation needs one page of prefix padding so its
    // non-null address keeps the chunk-aligned size-map contract. Small chunks
    // retain their zero slot for raw clients instead of exposing it as a pointer.
    var padding = nonNull && this._offset === 0 && sz >= Heap._chunkSize ? Heap._chunkSize : 0,
      available = this._remaining - padding;
    // Check the rounded slot and prefix before changing any allocator state.
    if (available < sz) {
      throw "out of memory";
    }
    // Each chunk belongs to one class, as required by free() and Unsafe.
    // A partial final chunk may contain fewer slots and unusable padding;
    // reserve that padding too so a later class cannot share its size map.
    var reserved = sz >= Heap._chunkSize ? sz : Math.min(Heap._chunkSize, available);
    var count = Math.floor(reserved / sz);
    var addr = this._offset + padding;
    if (nonNull && addr === 0 && count === 1) {
      throw "out of memory";
    }
    this._sizeMap[addr] = cl;
    // Add each one to the freelist.
    for (var i = 0; i < count; i++) {
      this._freeLists[cl].push(addr + i * sz);
    }
    this._offset += padding + reserved;
    this._remaining -= padding + reserved;
    return this._freeLists[cl].pop();
  }

  // Computes ceil(log2(num)).
  private static ilog2(num: number): number {
    var log2  = 0;
    var value = 1;
    while (value < num) {
      value *= 2;
      log2++;
    }
    return (log2);
  }

  // power-of-two size classes (just a ref to ilog2).
  private static size_to_class(size: number): number {
    return Heap.ilog2(size);
  }

  // see above: classes are just powers of two.
  private cl_to_size(cl: number): number {
    return Math.pow(2, cl);
  }

  // Holds all memory, which we will allocate from via pointer bumping.
  private _buffer : NodeBuffer;

  // Unallocated buffer bytes, excluding chunks already reserved for freelists.
  private _remaining : number;

  // The current offset in the buffer.
  private _offset : number;

  // The total number of size classes.
  private static _numSizeClasses : number = 64; // way more than we'll ever need.

  // How much to grab at one time.
  private static _chunkSize : number = 4096;    // should be a power of two.

  // The size class array of stuff.
  private _freeLists : Array<Array<number>>;

  // A map of size classes per chunk (see above).
  private _sizeMap : HashTable<number> = {};

}
