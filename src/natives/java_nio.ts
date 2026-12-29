import {openForeign, closeForeign, lookupForeign, callForeign, callExtended} from '../ForeignLibraries';
import {foreignSignature, foreignCall, foreignCallback} from '../ForeignCalls';
import * as JVMTypes from '../../includes/JVMTypes';
import * as Doppio from '../doppiojvm';
import * as fs from 'fs';
import JVMThread = Doppio.VM.Threading.JVMThread;
import ReferenceClassData = Doppio.VM.ClassFile.ReferenceClassData;
import logging = Doppio.Debug.Logging;
import Long = Doppio.VM.Long;
import ClassData = Doppio.VM.ClassFile.ClassData;
import ThreadStatus = Doppio.VM.Enums.ThreadStatus;
import FDState = Doppio.VM.FDState;
import {mappedByteBufferMappings, MappedByteBufferMapping, readMapped, storeMapped} from '../MappedFiles';
export {mappedByteBufferMappings, MappedByteBufferMapping, MappedByteBufferMappingTable} from '../MappedFiles';

export default function (): any {
  function forceMappedRange(thread: JVMThread, fdObj: JVMTypes.java_io_FileDescriptor, addressArg: Long, lenArg: Long, returnValue?: JVMTypes.java_lang_Object): boolean {
    if (fdObj === null || lenArg.lessThanOrEqual(Long.ZERO)) {
      return true;
    }

    const address = addressArg.toNumber(),
      len = lenArg.toNumber(),
      heap = thread.getJVM().getHeap(),
      mappingTable = mappedByteBufferMappings.get(heap);
    let mapping: MappedByteBufferMapping = null,
      baseAddress = 0;

    if (mappingTable !== undefined) {
      for (const key in mappingTable) {
        if (!mappingTable.hasOwnProperty(key)) {
          continue;
        }
        const candidateBase = parseInt(key, 10),
          candidate = mappingTable[candidateBase];
        if (address >= candidateBase && address < candidateBase + candidate.length) {
          mapping = candidate;
          baseAddress = candidateBase;
          break;
        }
      }
    }

    if (mapping === null || mapping.unmapping || mapping.descriptor !== fdObj) {
      thread.throwNewException("Ljava/io/IOException;", "Mapped buffer is no longer available");
      return false;
    }
    if (!mapping.writable) {
      return true;
    }

    const lease = FDState.acquireRetainedOperation(mapping.retention);
    if (lease === null) {
      thread.throwNewException("Ljava/io/IOException;", "Bad file descriptor");
      return false;
    }

    const offset = address - baseAddress,
      writeLen = Math.min(len, Math.max(0, mapping.length - offset));
    if (writeLen <= 0) {
      FDState.releaseOperation(lease);
      return true;
    }

    mapping.pendingOperations++;
    let finished = false;
    const finish = (action: () => void): void => {
      if (finished) {
        return;
      }
      finished = true;
      let actionError: any = null,
        actionFailed = false,
        cleanupError: any = null;
      try {
        action();
      } catch (err) {
        actionFailed = true;
        actionError = err;
      }
      try {
        FDState.releaseOperation(lease);
      } catch (err) {
        cleanupError = err;
      }
      mapping.pendingOperations--;
      if (mapping.pendingOperations < 0) {
        cleanupError = cleanupError || new Error('Mapped-buffer operation underflow.');
      } else if (mapping.unmapping && mapping.pendingOperations === 0) {
        try {
          mapping.dispose();
        } catch (err) {
          cleanupError = cleanupError || err;
        }
      }
      if (actionFailed) {
        throw actionError;
      }
      if (cleanupError !== null) {
        throw cleanupError;
      }
    };
    const fail = (prefix: string, err: NodeJS.ErrnoException): void => {
      finish(() => thread.throwNewException(
        "Ljava/io/IOException;",
        prefix + (err !== null && err !== undefined &&
          typeof err.message === 'string' ? err.message : String(err))
      ));
    };
    let buf: Buffer;
    try {
      buf = heap.get_buffer(address, writeLen);
    } catch (err) {
      fail('Error accessing mapped buffer: ', <NodeJS.ErrnoException> err);
      return false;
    }
    let written = 0;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    const syncAndReturn = (): void => {
      let callbackHandled = false;
      try {
        fs.fsync(lease.fd, (syncErr) => {
          if (callbackHandled) {
            return;
          }
          callbackHandled = true;
          if (syncErr) {
            fail('Error syncing mapped buffer: ', syncErr);
          } else {
            finish(() => {
              if (returnValue !== undefined) {
                thread.asyncReturn(returnValue);
              } else {
                thread.asyncReturn();
              }
            });
          }
        });
      } catch (err) {
        if (finished) {
          throw err;
        }
        fail('Error syncing mapped buffer: ', <NodeJS.ErrnoException> err);
      }
    };
    const writeNext = (): void => {
      if (written === writeLen) {
        syncAndReturn();
        return;
      }
      const remaining = writeLen - written;
      let callbackHandled = false;
      try {
        fs.write(
          lease.fd,
          buf,
          written,
          remaining,
          mapping.position + offset + written,
          (writeErr, numBytes) => {
            if (callbackHandled) {
              return;
            }
            callbackHandled = true;
            if (writeErr) {
              fail('Error forcing mapped buffer: ', writeErr);
            } else if (numBytes <= 0 || numBytes > remaining) {
              const progressErr = <NodeJS.ErrnoException>
                new Error('Unable to make progress while forcing mapped buffer.');
              progressErr.code = 'EIO';
              fail('Error forcing mapped buffer: ', progressErr);
            } else {
              written += numBytes;
              writeNext();
            }
          }
        );
      } catch (err) {
        if (finished) {
          throw err;
        }
        fail('Error forcing mapped buffer: ', <NodeJS.ErrnoException> err);
      }
    };
    // Guest stores already reached the open file. Replaying the original
    // heap image here would overwrite other channels and undo truncation.
    if (mapping.bound) syncAndReturn();
    else writeNext();
    return false;
  }

  interface TypedArrayCopy {
    array: JVMTypes.JVMArray<any>;
    component: string;
    byteOffset: number;
    byteLength: number;
    index: number;
    count: number;
  }

  function getTypedArrayCopy(thread: JVMThread, arrayObj: JVMTypes.java_lang_Object, byteOffsetArg: Long, byteLengthArg: Long, scale: number): TypedArrayCopy {
    if (arrayObj === null) {
      thread.throwNewException('Ljava/lang/NullPointerException;', '');
      return null;
    }

    const byteOffset = byteOffsetArg.toNumber(),
      byteLength = byteLengthArg.toNumber();

    if (byteOffset < 0 || byteLength < 0 || byteOffset % scale !== 0 || byteLength % scale !== 0) {
      thread.throwNewException('Ljava/lang/InternalError;', 'Unaligned java.nio.Bits primitive array copy.');
      return null;
    }

    const array = <JVMTypes.JVMArray<any>> arrayObj,
      index = byteOffset / scale,
      count = byteLength / scale;
    return {
      array,
      component: array.getClass().getInternalName()[1],
      byteOffset,
      byteLength,
      index,
      count
    };
  }

  class java_nio_Bits {

    public static 'copyFromShortArray(Ljava/lang/Object;JJJ)V'(thread: JVMThread, srcObj: JVMTypes.java_lang_Object, srcPos: Long, dstAddress: Long, byteLength: Long): void {
      const copy = getTypedArrayCopy(thread, srcObj, srcPos, byteLength, 2);
      if (copy === null) {
        return;
      }

      storeMapped(thread, dstAddress.toNumber(), copy.byteLength, () => {
        const dst = thread.getJVM().getHeap().get_buffer(dstAddress.toNumber(), copy.byteLength);
        for (let i = 0; i < copy.count; i++) {
          dst.writeUInt16BE(copy.array.array[copy.index + i] & 0xffff, i * 2);
        }
      });
    }

    public static 'copyToShortArray(JLjava/lang/Object;JJ)V'(thread: JVMThread, srcAddress: Long, dstObj: JVMTypes.java_lang_Object, dstPos: Long, byteLength: Long): void {
      const copy = getTypedArrayCopy(thread, dstObj, dstPos, byteLength, 2);
      if (copy === null) {
        return;
      }

      if (!readMapped(thread, srcAddress.toNumber(), copy.byteLength)) return;
      const src = thread.getJVM().getHeap().get_buffer(srcAddress.toNumber(), copy.byteLength);
      for (let i = 0; i < copy.count; i++) {
        copy.array.array[copy.index + i] = copy.component === 'C' ? src.readUInt16BE(i * 2) : src.readInt16BE(i * 2);
      }
    }

    public static 'copyFromIntArray(Ljava/lang/Object;JJJ)V'(thread: JVMThread, srcObj: JVMTypes.java_lang_Object, srcPos: Long, dstAddress: Long, byteLength: Long): void {
      const copy = getTypedArrayCopy(thread, srcObj, srcPos, byteLength, 4);
      if (copy === null) {
        return;
      }

      storeMapped(thread, dstAddress.toNumber(), copy.byteLength, () => {
        const dst = thread.getJVM().getHeap().get_buffer(dstAddress.toNumber(), copy.byteLength);
        for (let i = 0; i < copy.count; i++) {
          if (copy.component === 'F') {
            dst.writeFloatBE(copy.array.array[copy.index + i], i * 4);
          } else {
            dst.writeInt32BE(copy.array.array[copy.index + i], i * 4);
          }
        }
      });
    }

    public static 'copyToIntArray(JLjava/lang/Object;JJ)V'(thread: JVMThread, srcAddress: Long, dstObj: JVMTypes.java_lang_Object, dstPos: Long, byteLength: Long): void {
      const copy = getTypedArrayCopy(thread, dstObj, dstPos, byteLength, 4);
      if (copy === null) {
        return;
      }

      if (!readMapped(thread, srcAddress.toNumber(), copy.byteLength)) return;
      const src = thread.getJVM().getHeap().get_buffer(srcAddress.toNumber(), copy.byteLength);
      for (let i = 0; i < copy.count; i++) {
        copy.array.array[copy.index + i] = copy.component === 'F' ? src.readFloatBE(i * 4) : src.readInt32BE(i * 4);
      }
    }

    public static 'copyFromLongArray(Ljava/lang/Object;JJJ)V'(thread: JVMThread, srcObj: JVMTypes.java_lang_Object, srcPos: Long, dstAddress: Long, byteLength: Long): void {
      const copy = getTypedArrayCopy(thread, srcObj, srcPos, byteLength, 8);
      if (copy === null) {
        return;
      }

      storeMapped(thread, dstAddress.toNumber(), copy.byteLength, () => {
        const dst = thread.getJVM().getHeap().get_buffer(dstAddress.toNumber(), copy.byteLength);
        for (let i = 0; i < copy.count; i++) {
          if (copy.component === 'D') {
            dst.writeDoubleBE(copy.array.array[copy.index + i], i * 8);
          } else {
            const value = <Long> copy.array.array[copy.index + i];
            dst.writeInt32BE(value.getHighBits(), i * 8);
            dst.writeInt32BE(value.getLowBits(), (i * 8) + 4);
          }
        }
      });
    }

    public static 'copyToLongArray(JLjava/lang/Object;JJ)V'(thread: JVMThread, srcAddress: Long, dstObj: JVMTypes.java_lang_Object, dstPos: Long, byteLength: Long): void {
      const copy = getTypedArrayCopy(thread, dstObj, dstPos, byteLength, 8);
      if (copy === null) {
        return;
      }

      if (!readMapped(thread, srcAddress.toNumber(), copy.byteLength)) return;
      const src = thread.getJVM().getHeap().get_buffer(srcAddress.toNumber(), copy.byteLength);
      for (let i = 0; i < copy.count; i++) {
        copy.array.array[copy.index + i] = copy.component === 'D' ?
          src.readDoubleBE(i * 8) :
          Long.fromBits(src.readInt32BE((i * 8) + 4), src.readInt32BE(i * 8));
      }
    }

  }

  class DirectBufferCleaner {
    public static 'bindMapping(Ljava/lang/Runnable;)V'(thread: JVMThread, action: any): void {
      // FileDispatcherImpl.duplicateForMapping creates a distinct Java
      // descriptor per mapping, even if the OS fd and heap address are reused.
      const cls = action.getClass();
      if (cls.getLoader() !== thread.getBsCl() ||
          cls.getInternalName() !== 'Lsun/nio/ch/FileChannelImpl$Unmapper;') return;
      const table = mappedByteBufferMappings.get(thread.getJVM().getHeap()),
        addr = action['sun/nio/ch/FileChannelImpl$Unmapper/address'].toNumber(),
        mapping = table && table[addr];
      if (mapping && !mapping.unmapping) {
        mapping.bound = true;
        mapping.descriptor = action['sun/nio/ch/FileChannelImpl$Unmapper/fd'];
      }
    }
  }

  class java_nio_MappedByteBuffer {

    public static 'isLoaded0(JJI)Z'(thread: JVMThread, javaThis: JVMTypes.java_nio_MappedByteBuffer, address: Long, len: Long, pageCount: number): number {
      return 1;
    }

    public static 'load0(JJ)V'(thread: JVMThread, javaThis: JVMTypes.java_nio_MappedByteBuffer, address: Long, len: Long): void {
    }

    public static 'force0(Ljava/io/FileDescriptor;JJ)V'(thread: JVMThread, javaThis: JVMTypes.java_nio_MappedByteBuffer, fdObj: JVMTypes.java_io_FileDescriptor, addressArg: Long, lenArg: Long): void {
      forceMappedRange(thread, fdObj, addressArg, lenArg);
    }

    public static 'force(II)Ljava/nio/MappedByteBuffer;'(thread: JVMThread, javaThis: JVMTypes.java_nio_MappedByteBuffer, index: number, length: number): JVMTypes.java_nio_MappedByteBuffer | void {
      const fdObj = javaThis['java/nio/MappedByteBuffer/fd'],
        capacity = javaThis['java/nio/Buffer/capacity'],
        address = javaThis['java/nio/Buffer/address'];

      if (fdObj === null || address.isZero() || capacity === 0) {
        return javaThis;
      }
      if (index < 0 || length < 0 || index > capacity - length) {
        thread.throwNewException('Ljava/lang/IndexOutOfBoundsException;', '');
        return;
      }

      if (forceMappedRange(thread, fdObj, Long.fromNumber(address.toNumber() + index), Long.fromNumber(length), javaThis)) {
        return javaThis;
      }
    }

  }

  // Never derive an allocation from a guest-supplied pointer. Only this
  // owner object can access or return its original (possibly padded) block.
  const regions = new WeakMap<object, {raw: number, base: number, size: number}>();
  function byteAddress(thread: JVMThread, owner: object, index: number): number {
    const region = regions.get(owner);
    if (!region) thread.throwNewException('Ljava/lang/IllegalStateException;', 'Region is closed');
    else if (index < 0 || index >= region.size) thread.throwNewException('Ljava/lang/IndexOutOfBoundsException;', '');
    else return region.base + index;
    return 0;
  }
  class ForeignRegion {
    public static 'allocate0(II)J'(thread: JVMThread, owner: object, size: number, alignment: number): Long {
      if (regions.has(owner) || size < 0 || alignment <= 0 || (alignment & (alignment - 1)) !== 0) {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'Invalid region');
        return;
      }
      const heap = thread.getJVM().getHeap();
      try {
        const raw = heap.malloc(Math.max(size, 1) + alignment - 1, true);
        const base = Math.ceil(raw / alignment) * alignment;
        heap.get_buffer(base, size).fill(0);
        regions.set(owner, {raw, base, size});
        return Long.fromNumber(base);
      } catch (error) {
        thread.throwNewException('Ljava/lang/OutOfMemoryError;', 'Foreign memory allocation failed');
      }
    }
    public static 'release0()V'(thread: JVMThread, owner: object): void {
      const region = regions.get(owner);
      if (region) {
        regions.delete(owner);
        thread.getJVM().getHeap().free(region.raw);
      }
    }
    public static 'read0(I)B'(thread: JVMThread, owner: object, index: number): number {
      const address = byteAddress(thread, owner, index);
      if (address) return thread.getJVM().getHeap().get_signed_byte(address);
    }
    public static 'write0(IB)V'(thread: JVMThread, owner: object, index: number, value: number): void {
      const address = byteAddress(thread, owner, index);
      if (address) thread.getJVM().getHeap().set_signed_byte(address, value);
    }
  }

  class ForeignLinker {
    public static 'extended0(Ljava/lang/Object;Ljava/lang/String;Ljava/lang/String;[J[Ljava/lang/foreign/MemorySegment;[I)J'(
        thread:JVMThread, token:object, name:JVMTypes.java_lang_String, abi:JVMTypes.java_lang_String,
        words:JVMTypes.JVMArray<Long>, views:JVMTypes.JVMArray<any>, state:JVMTypes.JVMArray<number>):void {
      callExtended(thread,token,name.toString(),abi.toString(),words.array,views.array,state && state.array,view=>{
        const owner=view['java/lang/foreign/DoppioSegment/region'];
        const start=view['java/lang/foreign/DoppioSegment/start'];
        const length=view['java/lang/foreign/DoppioSegment/length'];
        const backing=owner['java/lang/foreign/DoppioRegion/buffer'] || owner['java/lang/foreign/DoppioRegion/mapping'];
        if (backing) {
          const capacity=backing['java/nio/Buffer/capacity'];
          const offset=backing['java/nio/Buffer/address'].toNumber();
          if (!Number.isSafeInteger(offset) || offset<=0 || start<0 || length<0 || length>capacity-start)
            throw new Error('Invalid direct buffer bounds');
          const bytes=thread.getJVM().getHeap().get_buffer(offset+start,length);
          if (bytes.length!==length) throw new Error('Truncated direct storage');
          return bytes;
        }
        const region=regions.get(owner);
        if (!region) {
          if (length===0 && start===0 && owner['java/lang/foreign/DoppioRegion/address'].isZero()) return null;
          throw new Error('Native pointer requires a live arena allocation');
        }
        if (start<0 || length<0 || length>region.size-start) throw new Error('Invalid native segment bounds');
        return thread.getJVM().getHeap().get_buffer(region.base+start,length);
      });
    }
    public static 'open0(Ljava/lang/Object;Ljava/lang/String;)V'(thread: JVMThread, token: object,
        name: JVMTypes.java_lang_String): void {
      openForeign(thread,token,name && name.toString());
    }
    public static 'close0(Ljava/lang/Object;)V'(thread: JVMThread, token: object): void {
      closeForeign(token);
    }
    public static 'find0(Ljava/lang/Object;Ljava/lang/String;)Ljava/lang/String;'(thread: JVMThread,
        token: object, name: JVMTypes.java_lang_String): JVMTypes.java_lang_String {
      const abi = lookupForeign(token,name && name.toString());
      return abi ? Doppio.VM.Util.initString(thread.getBsCl(),abi) : null;
    }
    public static 'nativeCall0(Ljava/lang/Object;Ljava/lang/String;Ljava/lang/String;[J[I)J'(
        thread: JVMThread, token: object, name: JVMTypes.java_lang_String, abi: JVMTypes.java_lang_String,
        words: JVMTypes.JVMArray<Long>, state: JVMTypes.JVMArray<number>): void {
      callForeign(thread,token,name && name.toString(),abi && abi.toString(),words && words.array,state && state.array);
    }
    public static 'signature0(Ljava/lang/String;)Ljava/lang/String;'(thread: JVMThread,
        name: JVMTypes.java_lang_String): JVMTypes.java_lang_String {
      const signature = foreignSignature(name.toString());
      return signature ? Doppio.VM.Util.initString(thread.getBsCl(), signature) : null;
    }
    public static 'call0(Ljava/lang/String;[J)J'(thread: JVMThread, name: JVMTypes.java_lang_String,
        words: JVMTypes.JVMArray<Long>): Long {
      try {
        return foreignCall(name.toString(), words.array);
      } catch (e) {
        thread.throwNewException('Ljava/lang/UnsupportedOperationException;', 'WebAssembly scalar call unavailable');
      }
    }
  }
  class ForeignSegment {
    public static 'upcall0(Ljava/lang/String;[J)Ljava/lang/Object;'(thread: JVMThread, segment: any,
        signature: JVMTypes.java_lang_String, words: JVMTypes.JVMArray<Long>): void {
      try {
        foreignCallback(signature.toString(), words.array, () => {
          thread.setStatus(ThreadStatus.ASYNC_WAITING);
          segment['dispatch([J)Ljava/lang/Object;'](thread, [words],
            (error: JVMTypes.java_lang_Throwable, result: JVMTypes.java_lang_Object) => {
              if (error) thread.throwException(error);
              else thread.asyncReturn(result);
            });
        });
      } catch (e) {
        thread.throwNewException('Ljava/lang/UnsupportedOperationException;', 'WebAssembly callback unavailable');
      }
    }
  }

  class DoppioBuffers {
    public static 'alignmentOffset0(Ljava/nio/ByteBuffer;II)I'(thread: JVMThread, b: any,
        index: number, unit: number): number {
      // Backing-array offsets are also valid on sliced read-only heap views.
      const heap = b['java/nio/ByteBuffer/hb'] != null;
      if (heap && unit > (thread.getJVM().getSystemProperty('doppio.java.release') === '21' ? 8 : 1)) {
        thread.throwNewException('Ljava/lang/UnsupportedOperationException;', 'Unit size unsupported for non-direct buffers: ' + unit);
        return 0;
      }
      const origin = heap ? b['java/nio/ByteBuffer/offset'] : b['java/nio/Buffer/address'].toNumber();
      return (origin + index) & (unit - 1);
    }
  }

  // Export line. This is what DoppioJVM sees.
  return {
    'java/lang/foreign/DoppioRegion': ForeignRegion,
    'java/lang/foreign/DoppioLinker': ForeignLinker,
    'java/lang/foreign/DoppioSegment': ForeignSegment,
    'sun/misc/Cleaner': DirectBufferCleaner,
    'java/nio/DoppioBuffers': DoppioBuffers,
    'java/nio/Bits': java_nio_Bits,
    'java/nio/MappedByteBuffer': java_nio_MappedByteBuffer
  };
};
