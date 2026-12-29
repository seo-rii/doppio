import {loadJNI, tryJNI} from './JNI';
import {readMapped, storeMapped} from './MappedFiles';
import {constructReference, constructSoftReference, readSoftReference, reachabilityFence} from './ReferenceProcessing';
import {Flags, descriptor2typestr, forwardResult, initString, reescapeJVMName, getTypes} from './util';
import * as util from './util';
import ByteStream from './ByteStream';
import {characterMethods, emojiMethods, characterName, codePointForName, compareIgnoringCase} from './UnicodeProperties';
import {IAttribute, AttributeContext, makeAttributes, Signature, RuntimeVisibleAnnotations, Code, ConstantValue, Exceptions, InnerClasses} from './attributes';
import {ConstantPool, ConstUTF8, ClassReference, MethodReference, InterfaceMethodReference} from './ConstantPool';
import {ReferenceClassData, ArrayClassData, ClassData} from './ClassData';
import {JVMThread, annotateOpcode, BytecodeStackFrame, NativeStackFrame, InternalStackFrame} from './threading';
import assert from './assert';
import {ThreadStatus, OpcodeLayoutType, OpCode, OpcodeLayouts, MethodHandleReferenceKind, ConstantPoolItemType} from './enums';
import Monitor from './Monitor';
import StringOutputStream from './StringOutputStream';
import * as JVMTypes from '../includes/JVMTypes';
import global from './global';
import {JitInfo, opJitInfo} from './jit';
import {validateFieldDescriptor, validateMethodDescriptor, validateUnqualifiedName, validateVisibility} from './classfile_validation';

declare var RELEASE: boolean;
if (typeof RELEASE === 'undefined') global.RELEASE = false;

export const enum NativeCallKind {
  Converted = 0,
  Static0,
  Instance0,
  Static1,
  Static2,
  Static3,
  Static4,
  Instance1,
  Instance2,
  Instance3,
  Instance4
}

function checkByteBufferBulkArgs(thread: JVMThread, javaThis: JVMTypes.java_nio_ByteBuffer, bytes: JVMTypes.JVMArray<number>, offset: number, length: number, overflowException: string): boolean {
  if (bytes === null) {
    thread.throwNewException('Ljava/lang/NullPointerException;', '');
    return false;
  }
  if (offset < 0 || length < 0 || offset > bytes.array.length - length) {
    thread.throwNewException('Ljava/lang/IndexOutOfBoundsException;', '');
    return false;
  }
  if (length > (<any> javaThis)['java/nio/Buffer/limit'] - (<any> javaThis)['java/nio/Buffer/position']) {
    thread.throwNewException(overflowException, '');
    return false;
  }
  return true;
}

function advanceByteBufferPosition(javaThis: JVMTypes.java_nio_ByteBuffer, position: number): void {
  (<any> javaThis)['java/nio/Buffer/position'] = position;
  if ((<any> javaThis)['java/nio/Buffer/mark'] > position) {
    (<any> javaThis)['java/nio/Buffer/mark'] = -1;
  }
}

function kotlinParameterIsNullMessage(thread: JVMThread, paramName: JVMTypes.java_lang_String): string {
  var trace = thread.getStackTrace(),
    param = paramName !== null ? paramName.toString() : "null";
  for (var i = trace.length - 1; i >= 0; i--) {
    var method = trace[i].method;
    if (method.cls.getInternalName() !== 'Lkotlin/jvm/internal/Intrinsics;') {
      return `Parameter specified as non-null is null: method ${method.cls.getExternalName()}.${method.name}, parameter ${param}`;
    }
  }
  return `Parameter specified as non-null is null: parameter ${param}`;
}

function kotlinCheckNotNullParameter(thread: JVMThread, value: JVMTypes.java_lang_Object, paramName: JVMTypes.java_lang_String): void {
  if (value === null) {
    thread.throwNewException('Ljava/lang/NullPointerException;', kotlinParameterIsNullMessage(thread, paramName));
  }
}

function kotlinCheckParameterIsNotNull(thread: JVMThread, value: JVMTypes.java_lang_Object, paramName: JVMTypes.java_lang_String): void {
  if (value === null) {
    thread.throwNewException('Ljava/lang/IllegalArgumentException;', kotlinParameterIsNullMessage(thread, paramName));
  }
}

function kotlinCheckNotNull(thread: JVMThread, value: JVMTypes.java_lang_Object, message: JVMTypes.java_lang_String): void {
  if (value === null) {
    thread.throwNewException('Ljava/lang/NullPointerException;', message !== null ? message.toString() : null);
  }
}

var trapped_methods: { [clsName: string]: { [methodName: string]: Function } } = {
  'java/lang/String': {
    'regionMatches(ZILjava/lang/String;II)Z': (thread: JVMThread, value: JVMTypes.java_lang_String, ignoreCase: boolean,
        offset: number, other: JVMTypes.java_lang_String, start: number, length: number) => {
      if (other === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return;
      }
      const left = value.toString(), right = other.toString();
      if (offset < 0 || start < 0 || offset > left.length - length || start > right.length - length) return 0;
      if (length <= 0) return 1;
      if (!ignoreCase) return left.substring(offset, offset + length) === right.substring(start, start + length) ? 1 : 0;
      return compareIgnoringCase(thread, left, offset, offset + length, right, start, start + length) === 0 ? 1 : 0;
    }
  },
  'java/lang/String$CaseInsensitiveComparator': {
    'compare(Ljava/lang/String;Ljava/lang/String;)I': (thread: JVMThread, receiver: JVMTypes.java_lang_Object,
        first: JVMTypes.java_lang_String, second: JVMTypes.java_lang_String) => {
      if (first === null || second === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return;
      }
      const left = first.toString(), right = second.toString();
      return compareIgnoringCase(thread, left, 0, left.length, right, 0, right.length);
    }
  },
  'java/lang/Character': {
    ...characterMethods,
    'getName(I)Ljava/lang/String;': (thread: JVMThread, cp: number) => {
      if (cp < 0 || cp > 0x10ffff) {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;',
          'Not a valid Unicode code point: 0x' + (cp >>> 0).toString(16).toUpperCase());
        return;
      }
      const name = characterName(thread, cp);
      return name === null ? null : util.initString(thread.getBsCl(), name);
    }
  },
  'java/lang/DoppioCharacter': {
    ...emojiMethods,
    'lookupName(Ljava/lang/String;)I': (thread: JVMThread, name: JVMTypes.java_lang_String) =>
      codePointForName(thread, name.toString())
  },
  'java/lang/Class': {
    'getSimpleName()Ljava/lang/String;': function(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.java_lang_String {
      var cls = javaThis.$cls,
        arraySuffix = '',
        simpleName: string = null;
      while (cls instanceof ArrayClassData) {
        arraySuffix += '[]';
        cls = cls.getComponentClass();
      }
      if (cls instanceof ReferenceClassData) {
        var myClass = cls.getInternalName(),
          iclses = <InnerClasses[]> cls.getAttributes('InnerClasses');
        for (let i = 0; i < iclses.length && simpleName === null; i++) {
          let innerClassInfo = iclses[i].classes;
          for (let j = 0; j < innerClassInfo.length; j++) {
            let entry = innerClassInfo[j],
              name = (<ClassReference> cls.constantPool.get(entry.innerInfoIndex)).name;
            if (name === myClass) {
              simpleName = entry.innerNameIndex <= 0 ? '' : (<ConstUTF8> cls.constantPool.get(entry.innerNameIndex)).value;
              break;
            }
          }
        }
      }
      if (simpleName === null) {
        simpleName = cls.getExternalName();
        var packageIndex = simpleName.lastIndexOf('.');
        if (packageIndex >= 0) {
          simpleName = simpleName.slice(packageIndex + 1);
        }
      }
      return initString(thread.getBsCl(), simpleName + arraySuffix);
    }
  },
  'kotlin/jvm/internal/Intrinsics': {
    'checkNotNull(Ljava/lang/Object;)V': function(thread: JVMThread, value: JVMTypes.java_lang_Object): void {
      if (value === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
      }
    },
    'checkNotNull(Ljava/lang/Object;Ljava/lang/String;)V': kotlinCheckNotNull,
    'checkParameterIsNotNull(Ljava/lang/Object;Ljava/lang/String;)V': kotlinCheckParameterIsNotNull,
    'checkNotNullParameter(Ljava/lang/Object;Ljava/lang/String;)V': kotlinCheckNotNullParameter
  },
  'org/jetbrains/kotlin/codegen/serialization/JvmSerializationBindings': {
    'get(Lorg/jetbrains/kotlin/codegen/serialization/JvmSerializationBindings$SerializationMappingSlice;Ljava/lang/Object;)Ljava/lang/Object;': function(thread: JVMThread, javaThis: JVMTypes.java_lang_Object, slice: JVMTypes.java_lang_Object, key: JVMTypes.java_lang_Object): JVMTypes.java_lang_Object {
      if (slice === null) {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;',
          "Argument for @NotNull parameter 'slice' of org/jetbrains/kotlin/codegen/serialization/JvmSerializationBindings.get must not be null");
        return null;
      }
      if (key === null) {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;',
          "Argument for @NotNull parameter 'key' of org/jetbrains/kotlin/codegen/serialization/JvmSerializationBindings.get must not be null");
        return null;
      }

      const map = (<any> javaThis)['org/jetbrains/kotlin/codegen/serialization/JvmSerializationBindings/map'];
      if (map === null) {
        return null;
      }
      const backing = (<any> map)['org/jetbrains/kotlin/util/slicedMap/SlicedMapImpl/map'];
      if (backing === null) {
        return null;
      }
      const arrayObject = (<any> backing)['org/jetbrains/kotlin/util/slicedMap/OpenAddressLinearProbingHashTable/array'],
        array = arrayObject !== null && arrayObject !== undefined ? arrayObject.array : null,
        shift = (<any> backing)['org/jetbrains/kotlin/util/slicedMap/OpenAddressLinearProbingHashTable/shift'];
      if (array === null || array === undefined || typeof shift !== 'number') {
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        (<any> map)['get(Lorg/jetbrains/kotlin/util/slicedMap/ReadOnlySlice;Ljava/lang/Object;)Ljava/lang/Object;'](thread, [slice, key], forwardResult(thread));
        return null;
      }
      const keyClass = typeof (<any> key).getClass === 'function' ? (<any> key).getClass() : null,
        keyHashCodeMethod = keyClass !== null ? keyClass.methodLookup('hashCode()I') : null;
      if (keyHashCodeMethod === null || keyHashCodeMethod.cls.getInternalName() !== 'Ljava/lang/Object;') {
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        (<any> map)['get(Lorg/jetbrains/kotlin/util/slicedMap/ReadOnlySlice;Ljava/lang/Object;)Ljava/lang/Object;'](thread, [slice, key], forwardResult(thread));
        return null;
      }

      const keyRef = (<any> key).ref | 0,
        keyRefLow = keyRef & 0xffff,
        keyRefHigh = keyRef >>> 16,
        mixedHash = (keyRefLow * 0x79b9 + (((keyRefHigh * 0x79b9 + keyRefLow * 0x9e37) & 0xffff) << 16)) | 0;
      let holder: JVMTypes.java_lang_Object = null,
        fallback = false,
        i = ((mixedHash >>> shift) << 1) >>> 0;
      if (i >= array.length) {
        fallback = true;
      } else {
        const candidate = array[i];
        if (candidate === null || candidate === undefined) {
          return null;
        } else if (candidate === key) {
          holder = array[i + 1];
        } else {
          fallback = true;
        }
      }

      if (fallback) {
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        (<any> map)['get(Lorg/jetbrains/kotlin/util/slicedMap/ReadOnlySlice;Ljava/lang/Object;)Ljava/lang/Object;'](thread, [slice, key], forwardResult(thread));
        return null;
      }
      if (holder === null) {
        return null;
      }

      const oneKey = (<any> holder)['com/intellij/util/keyFMap/OneElementFMap/myKey'];
      if (oneKey !== undefined) {
        return oneKey === slice ? (<any> holder)['com/intellij/util/keyFMap/OneElementFMap/myValue'] : null;
      }
      const pairKey1 = (<any> holder)['com/intellij/util/keyFMap/PairElementsFMap/key1'];
      if (pairKey1 !== undefined) {
        if (pairKey1 === slice) {
          return (<any> holder)['com/intellij/util/keyFMap/PairElementsFMap/value1'];
        }
        return (<any> holder)['com/intellij/util/keyFMap/PairElementsFMap/key2'] === slice ?
          (<any> holder)['com/intellij/util/keyFMap/PairElementsFMap/value2'] : null;
      }
      const arrayKeysObject = (<any> holder)['com/intellij/util/keyFMap/ArrayBackedFMap/keys'],
        arrayValuesObject = (<any> holder)['com/intellij/util/keyFMap/ArrayBackedFMap/values'];
      if (arrayKeysObject !== undefined && arrayValuesObject !== undefined) {
        const keys = arrayKeysObject.array,
          values = arrayValuesObject.array,
          sliceIndex = (<any> slice)['com/intellij/openapi/util/Key/myIndex'];
        for (let j = 0; j < keys.length; j++) {
          if (keys[j] === sliceIndex) {
            return values[j];
          }
        }
        return null;
      }

      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      (<any> map)['get(Lorg/jetbrains/kotlin/util/slicedMap/ReadOnlySlice;Ljava/lang/Object;)Ljava/lang/Object;'](thread, [slice, key], forwardResult(thread));
      return null;
    }
  },
  'java/lang/ref/Reference': {
    // The retained SDK handler expects its VM's intrusive pending list.
    // Host registrations use the lazy DoppioReferenceHandler instead.
    '<clinit>()V': function (thread: JVMThread): void { },
    'reachabilityFence(Ljava/lang/Object;)V': reachabilityFence
  },
  'java/lang/ref/SoftReference': {
    '<init>(Ljava/lang/Object;)V': constructSoftReference,
    '<init>(Ljava/lang/Object;Ljava/lang/ref/ReferenceQueue;)V': constructSoftReference,
    'get()Ljava/lang/Object;': readSoftReference
  },
  'java/lang/ref/WeakReference': {
    '<init>(Ljava/lang/Object;)V': constructReference,
    '<init>(Ljava/lang/Object;Ljava/lang/ref/ReferenceQueue;)V': constructReference
  },
  'java/lang/ref/PhantomReference': {
    '<init>(Ljava/lang/Object;Ljava/lang/ref/ReferenceQueue;)V': constructReference
  },
  'java/lang/System': {
    'loadLibrary(Ljava/lang/String;)V': (thread: JVMThread, name: any) => loadJNI(thread,name,false),
    'load(Ljava/lang/String;)V': (thread: JVMThread, name: any) => loadJNI(thread,name,true)
  },
  'java/lang/Runtime': {
    'loadLibrary(Ljava/lang/String;)V': (thread: JVMThread, self: any, name: any) => loadJNI(thread,name,false),
    'load(Ljava/lang/String;)V': (thread: JVMThread, self: any, name: any) => loadJNI(thread,name,true)
  },
  'java/lang/Terminator': {
    'setup()V': function (thread: JVMThread): void {
      // XXX: We should probably fix this; we support threads now.
      // Historically: NOP'd because we didn't support threads.
    }
  },
  'java/nio/charset/Charset$3': {
    // this is trapped and NOP'ed for speed
    'run()Ljava/lang/Object;': function (thread: JVMThread, javaThis: JVMTypes.java_nio_charset_Charset$3): JVMTypes.java_lang_Object {
      return null;
    }
  },
  'java/nio/DirectByteBuffer': {
    'get([BII)Ljava/nio/ByteBuffer;': function(thread: JVMThread, javaThis: JVMTypes.java_nio_ByteBuffer, bytes: JVMTypes.JVMArray<number>, offset: number, length: number): JVMTypes.java_nio_ByteBuffer {
      if (!checkByteBufferBulkArgs(thread, javaThis, bytes, offset, length, 'Ljava/nio/BufferUnderflowException;')) {
        return null;
      }
      var heap = thread.getJVM().getHeap(),
        position = (<any> javaThis)['java/nio/Buffer/position'],
        address = (<any> javaThis)['java/nio/Buffer/address'].toNumber() + position;
      if (!readMapped(thread, address, length)) return null;
      for (var i = 0; i < length; i++) {
        bytes.array[offset + i] = heap.get_signed_byte(address + i);
      }
      advanceByteBufferPosition(javaThis, position + length);
      return javaThis;
    },
    'put([BII)Ljava/nio/ByteBuffer;': function(thread: JVMThread, javaThis: JVMTypes.java_nio_ByteBuffer, bytes: JVMTypes.JVMArray<number>, offset: number, length: number): JVMTypes.java_nio_ByteBuffer {
      if (!checkByteBufferBulkArgs(thread, javaThis, bytes, offset, length, 'Ljava/nio/BufferOverflowException;')) {
        return null;
      }
      var heap = thread.getJVM().getHeap(),
        position = (<any> javaThis)['java/nio/Buffer/position'],
        address = (<any> javaThis)['java/nio/Buffer/address'].toNumber() + position;
      if (!storeMapped(thread, address, length, () => {
        for (var i = 0; i < length; i++) {
          heap.set_signed_byte(address + i, bytes.array[offset + i]);
        }
      })) return null;
      advanceByteBufferPosition(javaThis, position + length);
      return javaThis;
    }
  },
  'sun/nio/fs/DefaultFileSystemProvider': {
    // OpenJDK doesn't know what the "Doppio" platform is. Tell it to use the Linux file system.
    'create()Ljava/nio/file/spi/FileSystemProvider;': function(thread: JVMThread): void {
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      var dfsp: ReferenceClassData<JVMTypes.sun_nio_fs_DefaultFileSystemProvider> = <any> thread.getBsCl().getInitializedClass(thread, 'Lsun/nio/fs/DefaultFileSystemProvider;'),
       dfspCls: typeof JVMTypes.sun_nio_fs_DefaultFileSystemProvider = <any> dfsp.getConstructor(thread);
      dfspCls['createProvider(Ljava/lang/String;)Ljava/nio/file/spi/FileSystemProvider;'](thread, [thread.getJVM().internString('sun.nio.fs.LinuxFileSystemProvider')], forwardResult(thread));
    }
  }
};

function getTrappedMethod(clsName: string, methSig: string): Function {
  clsName = descriptor2typestr(clsName);
  if (trapped_methods.hasOwnProperty(clsName) && trapped_methods[clsName].hasOwnProperty(methSig)) {
    return trapped_methods[clsName][methSig];
  }
  return null;
}

/**
 * Shared functionality between Method and Field objects, as they are
 * represented similarly in class files.
 */
export class AbstractMethodField {
  /**
   * The declaring class of this method or field.
   */
  public cls: ReferenceClassData<JVMTypes.java_lang_Object>;
  /**
   * The method / field's index in its defining class's method/field array.
   */
  public slot: number;
  /**
   * The method / field's flags (e.g. static).
   */
  public accessFlags: Flags;
  /**
   * The name of the field, without the descriptor or owning class.
   */
  public name: string;
  /**
   * The method/field's type descriptor.
   * e.g.:
   * public String foo; => Ljava/lang/String;
   * public void foo(String bar); => (Ljava/lang/String;)V
   */
  public rawDescriptor: string;
  /**
   * Any attributes on this method or field.
   */
  public attrs: IAttribute[];

  /**
   * Constructs a field or method object from raw class data.
   */
  constructor(cls: ReferenceClassData<JVMTypes.java_lang_Object>, constantPool: ConstantPool, slot: number, byteStream: ByteStream, context: AttributeContext) {
    this.cls = cls;
    this.slot = slot;
    this.accessFlags = new Flags(byteStream.getUint16());
    this.name = constantPool.getTyped<ConstUTF8>(byteStream.getUint16(), ConstantPoolItemType.UTF8).value;
    this.rawDescriptor = constantPool.getTyped<ConstUTF8>(byteStream.getUint16(), ConstantPoolItemType.UTF8).value;
    this.attrs = makeAttributes(byteStream, constantPool, context, cls.majorVersion,
      context === 'field' ? this.accessFlags.isStatic() : undefined);
  }

  public getAttribute(name: string): IAttribute {
    for (var i = 0; i < this.attrs.length; i++) {
      var attr = this.attrs[i];
      if (attr.getName() === name) {
        return attr;
      }
    }
    return null;
  }

  public getAttributes(name: string): IAttribute[] {
    return this.attrs.filter((attr) => attr.getName() === name);
  }

  /**
   * Get the particular type of annotation as a JVM byte array. Returns null
   * if the annotation does not exist.
   */
  protected getAnnotationType(thread: JVMThread, name: string): JVMTypes.JVMArray<number> {
    var annotation = <{ rawBytes: Buffer }> <any> this.getAttribute(name);
    if (annotation === null) {
      return null;
    }
    var byteArrCons = (<ArrayClassData<number>> thread.getBsCl().getInitializedClass(thread, '[B')).getConstructor(thread),
      rv = new byteArrCons(thread, 0);

    // TODO: Convert to typed array.
    var i: number, len = annotation.rawBytes.length, arr = new Array(len);
    for (i = 0; i < len; i++) {
      arr[i] = annotation.rawBytes.readInt8(i);
    }
    rv.array = arr;
    return rv;
  }

  // To satiate TypeScript. Consider it an 'abstract' method.
  public parseDescriptor(raw_descriptor: string): void {
    throw new Error("Unimplemented error.");
  }
}

export class Field extends AbstractMethodField {
  /**
   * The field's full name, which includes the defining class
   * (e.g. java/lang/String/value).
   */
  public fullName: string;
  public isStatic: boolean;
  private escapedFullName: string;
  private escapedName: string;
  private defaultFieldValue: string;

  constructor(cls: ReferenceClassData<JVMTypes.java_lang_Object>, constantPool: ConstantPool, slot: number, byteStream: ByteStream) {
    super(cls, constantPool, slot, byteStream, 'field');
    validateUnqualifiedName(this.name);
    validateFieldDescriptor(this.rawDescriptor);
    var flags = this.accessFlags.getRawByte();
    validateVisibility(flags);
    if ((flags & 0x0050) === 0x0050 ||
        cls.accessFlags.isInterface() && ((flags & 0x0019) !== 0x0019 || (flags & (cls.majorVersion >= 49 ? 0x40c6 : 0x00c6)) !== 0)) {
      throw new Error('Invalid field access flags: ' + this.name);
    }
    var constantValue = <ConstantValue> this.getAttribute('ConstantValue');
    if (constantValue !== null && this.accessFlags.isStatic()) {
      var expectedConstant = this.rawDescriptor === 'Ljava/lang/String;' ? ConstantPoolItemType.STRING :
        this.rawDescriptor === 'J' ? ConstantPoolItemType.LONG : this.rawDescriptor === 'D' ? ConstantPoolItemType.DOUBLE :
        this.rawDescriptor === 'F' ? ConstantPoolItemType.FLOAT : 'BCISZ'.indexOf(this.rawDescriptor) !== -1 ? ConstantPoolItemType.INTEGER : -1;
      if (constantValue.value.getType() !== expectedConstant) throw new Error('ConstantValue type does not match field descriptor');
    }
    this.fullName = `${descriptor2typestr(cls.getInternalName())}/${this.name}`;
    this.isStatic = this.accessFlags.isStatic();
    this.escapedFullName = reescapeJVMName(this.fullName);
    this.escapedName = reescapeJVMName(this.name);
    this.defaultFieldValue = this.getDefaultFieldValue();
  }

  /** Hidden identity is minted after parsing but before hierarchy/constructor
   * assembly. Every field consumer must use the same declaring-identity key;
   * descriptor strings and field slots are deliberately not rewritten. */
  public rebindHiddenOwner(): void {
    if (!this.cls.isHidden() || this.cls.getFields().indexOf(this) === -1) {
      throw new Error('Only a hidden declaration can rebind its own field key');
    }
    this.fullName = `${descriptor2typestr(this.cls.getInternalName())}/${this.name}`;
    this.escapedFullName = reescapeJVMName(this.fullName);
  }

  /**
   * Calls cb with the reflectedField if it succeeds. Calls cb with null if it
   * fails.
   */
  public reflector(thread: JVMThread, cb: (reflectedField: JVMTypes.java_lang_reflect_Field) => void): void {
    var signatureAttr = <Signature> this.getAttribute("Signature"),
      jvm = thread.getJVM(),
      bsCl = thread.getBsCl();
    var createObj = (typeObj: JVMTypes.java_lang_Class): JVMTypes.java_lang_reflect_Field => {
      var fieldCls = <ReferenceClassData<JVMTypes.java_lang_reflect_Field>> bsCl.getInitializedClass(thread, 'Ljava/lang/reflect/Field;'),
        fieldObj = new (fieldCls.getConstructor(thread))(thread);

      fieldObj['java/lang/reflect/Field/clazz'] = this.cls.getClassObject(thread);
      fieldObj['java/lang/reflect/Field/name'] = jvm.internString(this.name);
      fieldObj['java/lang/reflect/Field/type'] = typeObj;
      fieldObj['java/lang/reflect/Field/modifiers'] = this.accessFlags.getRawByte();
      fieldObj['java/lang/reflect/Field/slot'] = this.slot;
      fieldObj['java/lang/reflect/Field/signature'] = signatureAttr !== null ? initString(bsCl, signatureAttr.sig) : null;
      fieldObj['java/lang/reflect/Field/annotations'] = this.getAnnotationType(thread, 'RuntimeVisibleAnnotations');

      return fieldObj;
    };
    // Our field's type may not be loaded, so we asynchronously load it here.
    // In the future, we can speed up reflection by having a synchronous_reflector
    // method that we can try first, and which may fail.
    this.cls.getLoader().resolveClass(thread, this.rawDescriptor, (cdata: ClassData) => {
      if (cdata != null) {
        cb(createObj(cdata.getClassObject(thread)));
      } else {
        cb(null);
      }
    });
  }

  private getDefaultFieldValue(): string {
    var desc = this.rawDescriptor;
    if (desc === 'J') return 'gLongZero';
    var c = desc[0];
    if (c === '[' || c === 'L') return 'null';
    return '0';
  }

  /**
   * Outputs a JavaScript field assignment for this field.
   */
  public outputJavaScriptField(jsConsName: string, outputStream: StringOutputStream): void {
    if (this.isStatic) {
      outputStream.write(`${jsConsName}["${this.escapedFullName}"] = cls._getInitialStaticFieldValue(thread, "${this.escapedName}");\n`);
    } else {
      outputStream.write(`this["${this.escapedFullName}"] = ${this.defaultFieldValue};\n`);
    }
  }
}

const opcodeSize: number[] = function() {
  const table: number[] = [];

  table[OpcodeLayoutType.OPCODE_ONLY] = 1;
  table[OpcodeLayoutType.CONSTANT_POOL_UINT8] = 2;
  table[OpcodeLayoutType.CONSTANT_POOL] = 3;
  table[OpcodeLayoutType.CONSTANT_POOL_AND_UINT8_VALUE] = 4;
  table[OpcodeLayoutType.UINT8_VALUE] = 2;
  table[OpcodeLayoutType.UINT8_AND_INT8_VALUE] = 3;
  table[OpcodeLayoutType.INT8_VALUE] = 2;
  table[OpcodeLayoutType.INT16_VALUE] = 3;
  table[OpcodeLayoutType.INT32_VALUE] = 5;
  table[OpcodeLayoutType.ARRAY_TYPE] = 2;
  table[OpcodeLayoutType.WIDE] = 1;

  return table;
}();

class TraceInfo {
  pops: string[] = [];
  pushes: string[] = [];
  prefixEmit: string = "";
  onErrorPushes: string[];

  constructor(public pc: number, public jitInfo: JitInfo) {
  }
}

class Trace {
  private infos: TraceInfo[] = [];
  private endPc: number = -1;

  constructor(public startPC: number, private code: Buffer, private method: Method) {
  }

  /**
   * Emits a PC update statement at the end of the trace.
   */
  public emitEndPC(pc: number): void {
    this.endPc = pc;
  }

  public addOp(pc: number, jitInfo: JitInfo) {
    this.infos.push(new TraceInfo(pc, jitInfo));
  }

  public close(thread: JVMThread): Function {
    if (this.infos.length > 1) {
      const symbolicStack: string[] = [];
      let symbolCount = 0;
      // Ensure that the last statement sets the PC if the
      // last opcode doesn't.
      let emitted = this.endPc > -1 ? `f.pc=${this.endPc};` : "";
      for (let i = 0; i < this.infos.length; i++) {
        const info = this.infos[i];
        const jitInfo = info.jitInfo;

        const pops = info.pops;
        const normalizedPops = jitInfo.pops < 0 ? Math.min(-jitInfo.pops, symbolicStack.length) : jitInfo.pops;
        for (let j = 0; j < normalizedPops; j++) {
          if (symbolicStack.length > 0) {
            pops.push(symbolicStack.pop());
          } else {
            const symbol = "s" + symbolCount++;
            info.prefixEmit += `var ${symbol} = f.opStack.pop();`;
            pops.push(symbol);
          }
        }

        info.onErrorPushes = symbolicStack.slice();

        const pushes = info.pushes;
        for (let j = 0; j < jitInfo.pushes; j++) {
          const symbol = "s" + symbolCount++;
          symbolicStack.push(symbol);
          pushes.push(symbol);
        }

      }

      if (symbolicStack.length === 1) {
        emitted += `f.opStack.push(${symbolicStack[0]});`;
      } else if (symbolicStack.length > 1) {
        emitted += `f.opStack.pushAll(${symbolicStack.join(',')});`;
      }

      for (let i = this.infos.length-1; i >= 0; i--) {
        const info = this.infos[i];
        const jitInfo = info.jitInfo;
        emitted = info.prefixEmit + jitInfo.emit(info.pops, info.pushes, ""+i, emitted, this.code, info.pc, info.onErrorPushes, this.method);
      }

      if (!RELEASE && thread.getJVM().shouldPrintJITCompilation()) {
        console.log(`Emitted trace of ${this.infos.length} ops: ` + emitted);
      }
      // f = frame, t = thread, u = util
      const compiled = new Function("invokeExactMethod", "invokeVirtualMethod", "invokeSpecialMethod", "return function(f,t,u){" + emitted + "};")(invokeExactMethod, invokeVirtualMethod, invokeSpecialMethod);
      compiled.dispatchCost = this.infos.length;
      return compiled;
    } else {
      if (!RELEASE && thread.getJVM().shouldPrintJITCompilation()) {
        console.log(`Trace was cancelled`);
      }
      return null;
    }
  }
}

/** JVMS 5.4.5, without loading descriptor types or assuming the declaring
 * class itself implements an interface introduced by a receiver subclass.
 * This function also accepts VM-owned structural Method declarations. */
export function canOverrideMethod(candidate: Method, base: Method): boolean {
  var memo = new Map<Method, Map<Method, boolean>>();
  var check = (current: Method, inherited: Method): boolean => {
    var results = memo.get(current);
    if (results && results.has(inherited)) return results.get(inherited);
    if (!results) { results = new Map(); memo.set(current, results); }
    results.set(inherited, false);
    if (current.signature !== inherited.signature || current.name[0] === '<' || inherited.name[0] === '<' ||
        current.accessFlags.isStatic() || inherited.accessFlags.isStatic() ||
        current.accessFlags.isPrivate() || inherited.accessFlags.isPrivate()) return false;
    if (inherited.accessFlags.isPublic() || inherited.accessFlags.isProtected() ||
        current.cls.getLoader() === inherited.cls.getLoader() && current.cls.getPackageName() === inherited.cls.getPackageName()) {
      results.set(inherited, true);
      return true;
    }
    if (current.cls.accessFlags.isInterface() || inherited.cls.accessFlags.isInterface()) return false;
    var between: ReferenceClassData<JVMTypes.java_lang_Object>[] = [], parent = current.cls.getSuperClass();
    while (parent !== null && parent !== inherited.cls) {
      between.push(parent);
      parent = parent.getSuperClass();
    }
    if (parent !== inherited.cls) return false;
    for (var i = 0; i < between.length; i++) {
      var bridge = between[i].getDeclaredMethod(current.signature);
      if (bridge !== null && check(current, bridge) && check(bridge, inherited)) {
        results.set(inherited, true);
        return true;
      }
    }
    return false;
  };
  return check(candidate, base);
}

/** Arguments already use JVM word slots, including category-two padding.
 * The ordinary frame entry gate and monitor protocol remain authoritative. */
function isHiddenFinalAlias(thread: JVMThread, method: Method): boolean {
  if (typeof method.name !== 'string' || method.name.indexOf('doppioHiddenFinalBase$') !== 0) return false;
  var bootstrap = thread.getBsCl();
  return method.cls === bootstrap.getLoadedClass('Ljava/lang/reflect/Field;') ||
    method.name === 'doppioHiddenFinalBase$unreflectSetter' &&
      method.cls === bootstrap.getLoadedClass('Ljava/lang/invoke/MethodHandles$Lookup;');
}

export function invokeExactMethod(thread: JVMThread, method: Method, receiver: JVMTypes.java_lang_Object,
    args: any[], cb?: (e?: JVMTypes.java_lang_Throwable, value?: any) => void): boolean {
  var hiddenFinalAlias = isHiddenFinalAlias(thread, method);
  // Only this exact pre-entry guard can throw directly into its own callback;
  // ordinary native and bytecode method callback boundaries are unchanged.
  if (cb) (<any> thread).stack.push(new InternalStackFrame(cb, hiddenFinalAlias));
  if (!method.accessFlags.isStatic() && receiver == null) {
    thread.throwNewException('Ljava/lang/NullPointerException;', '');
    return false;
  }
  if (method.accessFlags.isAbstract()) {
    thread.throwNewException('Ljava/lang/AbstractMethodError;', method.fullSignature);
    return false;
  }
  // C5 keeps stock Code under private aliases. Deep reflection or a private
  // Lookup must not turn those names into a hidden-final write bypass. Check
  // only exact bootstrap alias declarations and the actual captured Field;
  // guest classes with similar names gain neither authority nor restrictions.
  if (hiddenFinalAlias) {
    var bootstrap = thread.getBsCl(), field: JVMTypes.java_lang_reflect_Field = null;
    if (method.cls === bootstrap.getLoadedClass('Ljava/lang/reflect/Field;')) {
      field = <JVMTypes.java_lang_reflect_Field> receiver;
    } else if (method.name === 'doppioHiddenFinalBase$unreflectSetter' &&
        method.cls === bootstrap.getLoadedClass('Ljava/lang/invoke/MethodHandles$Lookup;')) {
      field = <JVMTypes.java_lang_reflect_Field> args[0];
    }
    if (field !== null && field !== undefined) {
      var declaring = <ReferenceClassData<JVMTypes.java_lang_Object>> field['java/lang/reflect/Field/clazz'].$cls;
      if (declaring.isHidden() && declaring.getFieldFromSlot(field['java/lang/reflect/Field/slot']).accessFlags.isFinal()) {
        thread.throwNewException('Ljava/lang/IllegalAccessException;', 'Hidden class final fields are not modifiable');
        return false;
      }
    }
  }
  // Callee locals are writable, including when callers share the empty argument vector.
  var locals = method.accessFlags.isStatic() ? (args || []).slice() : [receiver].concat(args || []);
  (<any> thread).stack.push(method.accessFlags.isNative() ? new NativeStackFrame(method, locals) : new BytecodeStackFrame(method, locals));
  thread.setStatus(ThreadStatus.RUNNABLE);
  return true;
}

/** Shared interpreter/JIT special invocation. Instruction linkage errors
 * precede null checks; receiver-independent selection errors follow them. */
export function invokeSpecialMethod(thread: JVMThread, caller: ReferenceClassData<JVMTypes.java_lang_Object>,
    symbolicOwner: ClassData, resolved: Method, receiver: JVMTypes.java_lang_Object, args: any[]): boolean {
  if (resolved.name === '<init>' && resolved.cls !== symbolicOwner) {
    thread.throwNewException('Ljava/lang/NoSuchMethodError;', resolved.fullSignature);
    return false;
  }
  if (resolved.accessFlags.isStatic()) {
    thread.throwNewException('Ljava/lang/IncompatibleClassChangeError;', resolved.fullSignature + ' is static');
    return false;
  }
  if (receiver == null) {
    thread.throwNewException('Ljava/lang/NullPointerException;', '');
    return false;
  }
  var selection = caller.selectSpecialMethod(symbolicOwner, resolved);
  if (selection.kind !== 'selected') {
    thread.throwNewException(selection.kind === 'conflict' ? 'Ljava/lang/IncompatibleClassChangeError;' :
      'Ljava/lang/AbstractMethodError;', resolved.fullSignature);
    return false;
  }
  return invokeExactMethod(thread, selection.method, receiver, args);
}

/** Shared interpreter/JIT/MethodHandle/reflection virtual invocation. */
export function invokeVirtualMethod(thread: JVMThread, resolved: Method, receiver: JVMTypes.java_lang_Object,
    args: any[], cb?: (e?: JVMTypes.java_lang_Throwable, value?: any) => void,
    symbolicInterface?: ReferenceClassData<JVMTypes.java_lang_Object>): boolean {
  if (cb) (<any> thread).stack.push(new InternalStackFrame(cb, isHiddenFinalAlias(thread, resolved)));
  if (resolved.accessFlags.isStatic()) {
    thread.throwNewException('Ljava/lang/IncompatibleClassChangeError;', resolved.fullSignature + ' is static');
    return false;
  }
  if (receiver == null) {
    thread.throwNewException('Ljava/lang/NullPointerException;', '');
    return false;
  }
  var receiverClass = receiver.getClass();
  if (symbolicInterface && !receiverClass.isCastable(symbolicInterface)) {
    thread.throwNewException('Ljava/lang/IncompatibleClassChangeError;', receiverClass.getExternalName() +
      ' does not implement ' + symbolicInterface.getExternalName());
    return false;
  }
  var selectingClass = receiverClass instanceof ArrayClassData ? receiverClass.getSuperClass() :
      <ReferenceClassData<JVMTypes.java_lang_Object>> receiverClass,
    selection = selectingClass.selectMethod(resolved);
  if (selection.kind !== 'selected') {
    thread.throwNewException(selection.kind === 'conflict' ? 'Ljava/lang/IncompatibleClassChangeError;' :
      'Ljava/lang/AbstractMethodError;', resolved.fullSignature);
    return false;
  }
  if (symbolicInterface && !selection.method.accessFlags.isPublic() && !selection.method.accessFlags.isPrivate()) {
    thread.throwNewException('Ljava/lang/IllegalAccessError;', selection.method.fullSignature);
    return false;
  }
  return invokeExactMethod(thread, selection.method, receiver, args);
}

export class Method extends AbstractMethodField {
  /**
   * The method's parameters, if any, in descriptor form.
   */
  public parameterTypes: string[];
  /**
   * The method's return type in descriptor form.
   */
  public returnType: string;
  /**
   * The method's signature, e.g. bar()V
   */
  public signature: string;
  /**
   * The method's signature, including defining class; e.g. java/lang/String/bar()V
   */
  public fullSignature: string;
  /**
   * The number of JVM words required to store the parameters (e.g. longs/doubles take up 2 words).
   * Does not include the "this" argument to non-static functions.
   */
  private parameterWords: number;
  public isStatic: boolean;
  public isSynchronized: boolean;
  public isNative: boolean;
  public hasWideParameters: boolean;
  public isSignaturePolymorphicMethod: boolean;
  public nativeCallKind: NativeCallKind = NativeCallKind.Converted;
  public codeBuffer: Buffer = null;
  public maxStack: number = 0;
  private escapedSignature: string;
  private escapedFullSignature: string;
  private escapedClassInternalName: string;
  private hidden: boolean = null;
  private callerSensitive: boolean = null;
  /**
   * Code is either a function, or a CodeAttribute.
   * TODO: Differentiate between NativeMethod objects and BytecodeMethod objects.
   */
  private code: any;

  /**
   * number of basic block entries
   */
  public numBBEntries = 0;

  /** Original declaration, before host trap specialization or bytecode rewriting. */
  public declaredAccessFlags: number;
  public declaredCode: Code;

  private compiledFunctions: Function[] = [];
  private failedCompile: Uint8Array = null;
  private vmTargetBridgeMethods: {[refKind: number]: (thread: JVMThread, descriptor: string, args: any[], cb?: (e?: JVMTypes.java_lang_Throwable, rv?: any) => void) => void} = {};

  constructor(cls: ReferenceClassData<JVMTypes.java_lang_Object>, constantPool: ConstantPool, slot: number, byteStream: ByteStream) {
    super(cls, constantPool, slot, byteStream, 'method');
    var declarationFlags = this.accessFlags.getRawByte(), strict = cls.majorVersion >= 46 && cls.majorVersion <= 60 ? 0x0800 : 0;
    var argumentWords = validateMethodDescriptor(this.rawDescriptor);
    if (this.name === '<clinit>') {
      if (this.rawDescriptor[this.rawDescriptor.length - 1] !== 'V' ||
          cls.majorVersion >= 51 && (this.rawDescriptor !== '()V' || (declarationFlags & 8) === 0)) {
        throw new Error('Invalid class initializer declaration');
      }
      // All other bits are ignored for class initializers (JVMS 4.6).
      declarationFlags = (cls.majorVersion >= 51 ? declarationFlags & strict : 0) | 8;
      this.accessFlags = new Flags(declarationFlags);
    } else {
      if (!cls.accessFlags.isInterface() || cls.majorVersion >= 49) validateVisibility(declarationFlags);
      if (this.name === '<init>') {
        if (cls.accessFlags.isInterface() || this.rawDescriptor[this.rawDescriptor.length - 1] !== 'V' ||
            (declarationFlags & (cls.majorVersion >= 49 ? 0x0578 : 0x0538)) !== 0) throw new Error('Invalid constructor declaration');
      } else validateUnqualifiedName(this.name, true);
      if (!cls.accessFlags.isInterface() && this.accessFlags.isAbstract() &&
          (declarationFlags & (0x011a | (cls.majorVersion >= 49 ? 0x0020 | strict : 0))) !== 0) {
        throw new Error('Invalid abstract method access flags');
      }
      if (cls.accessFlags.isInterface()) {
        var badInterfaceFlags = cls.majorVersion < 52 ?
          (declarationFlags & 0x0401) !== 0x0401 || (declarationFlags & (cls.majorVersion >= 49 ? 0x093e : 0x0118)) !== 0 :
          (declarationFlags & 0x0134) !== 0 || (declarationFlags & 3) !== 1 && (declarationFlags & 3) !== 2 ||
          this.accessFlags.isAbstract() && (declarationFlags & (0x000a | strict)) !== 0;
        if (badInterfaceFlags) throw new Error('Invalid interface method access flags');
      }
    }
    if (!this.accessFlags.isStatic()) argumentWords++;
    if (argumentWords > 255) throw new Error('Method parameters exceed 255 words including receiver');
    this.declaredAccessFlags = declarationFlags;
    this.declaredCode = <Code> this.getAttribute('Code');
    if (this.accessFlags.isNative() || this.accessFlags.isAbstract()) {
      if (this.declaredCode !== null) throw new Error('Code attribute on native or abstract method');
    } else if (this.declaredCode === null) {
      throw new Error('Missing Code attribute for method ' + this.name);
    } else if (this.declaredCode.getMaxLocals() < argumentWords) {
      throw new Error('Method arguments do not fit in max_locals');
    }
    var parsedDescriptor = getTypes(this.rawDescriptor), i: number,
      p: string,
      trappedMethod: Function;
    this.isStatic = this.accessFlags.isStatic();
    this.isSynchronized = this.accessFlags.isSynchronized();
    this.signature = this.name + this.rawDescriptor;
    this.fullSignature = `${descriptor2typestr(this.cls.getInternalName())}/${this.signature}`;
    this.escapedSignature = reescapeJVMName(this.signature);
    this.escapedFullSignature = reescapeJVMName(this.fullSignature);
    this.escapedClassInternalName = reescapeJVMName(this.cls.getInternalName());
    this.returnType = parsedDescriptor.pop();
    this.parameterTypes = parsedDescriptor;
    this.parameterWords = parsedDescriptor.length;
    this.hasWideParameters = false;

    // Double count doubles / longs.
    for (i = 0; i < this.parameterTypes.length; i++) {
      p = this.parameterTypes[i];
      if (p === 'D' || p === 'J') {
        this.parameterWords++;
        this.hasWideParameters = true;
      }
    }

    // Initialize 'code' property.
    var clsName = this.cls.getInternalName();
    trappedMethod = getTrappedMethod(clsName, this.signature);
    if (trappedMethod !== null) {
      this.code = trappedMethod;
      this.accessFlags.setNative(true);
    } else if (this.accessFlags.isNative()) {
      // Only the retained SDK uses VM-internal registration stubs. The offline
      // class reader has no live class loader.
      if ((this.signature !== 'registerNatives()V' && this.signature !== 'initIDs()V') ||
          (this.cls.getLoader() && typeof this.cls.getLoader().getLoaderObject === 'function' &&
           this.cls.getLoader().getLoaderObject())) {
        // The first version of the native method attempts to fetch itself and
        // rewrite itself.
        var self = this;
        this.code = function(thread: JVMThread) {
          // Try to fetch the native method.
          var jvm = thread.getJVM(),
            c = jvm.getNative(clsName, self.signature);
          if (c == null) {
            if (tryJNI(thread,self,arguments)) return;
            thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', `Native method '${self.getFullSignature()}' not implemented.\nPlease fix or file a bug at https://github.com/plasma-umass/doppio/issues`);
          } else {
            self.code = c;
            return c.apply(self, arguments);
          }
        };
      } else {
        // Stub out initIDs and registerNatives.
        this.code = () => { };
      }
    } else if (!this.accessFlags.isAbstract()) {
      this.code = this.getAttribute('Code');
      this.codeBuffer = this.code.getCode();
      this.maxStack = this.code.getMaxStack();
      const codeLength = this.codeBuffer.length;
      this.compiledFunctions = new Array(codeLength);
      this.failedCompile = new Uint8Array(codeLength);

      // jit threshold. we countdown to zero from here.
      this.numBBEntries = codeLength > 3 ? 200 : 1000 * codeLength;
    }
    this.isNative = this.accessFlags.isNative();
    this.isSignaturePolymorphicMethod =
      (this.cls.getInternalName() === 'Ljava/lang/invoke/MethodHandle;' ||
       this.cls.getInternalName() === 'Ljava/lang/invoke/VarHandle;') &&
      (this.declaredAccessFlags & 0x0180) === 0x0180 &&
      this.parameterTypes.length === 1 && this.parameterTypes[0] === '[Ljava/lang/Object;';
    if (this.isNative && !this.isSignaturePolymorphicMethod) {
      const parameterCount = this.parameterTypes.length;
      if (parameterCount === 0) {
        this.nativeCallKind = this.isStatic ? NativeCallKind.Static0 : NativeCallKind.Instance0;
      } else if (!this.hasWideParameters) {
        if (this.isStatic) {
          switch (parameterCount) {
            case 1:
              this.nativeCallKind = NativeCallKind.Static1;
              break;
            case 2:
              this.nativeCallKind = NativeCallKind.Static2;
              break;
            case 3:
              this.nativeCallKind = NativeCallKind.Static3;
              break;
            case 4:
              this.nativeCallKind = NativeCallKind.Static4;
              break;
          }
        } else {
          switch (parameterCount) {
            case 1:
              this.nativeCallKind = NativeCallKind.Instance1;
              break;
            case 2:
              this.nativeCallKind = NativeCallKind.Instance2;
              break;
            case 3:
              this.nativeCallKind = NativeCallKind.Instance3;
              break;
            case 4:
              this.nativeCallKind = NativeCallKind.Instance4;
              break;
          }
        }
      }
    }
  }

  public incrBBEntries() {
    // Optimisiation: we countdown to zero, instead of storing a positive limit in a separate variable
    this.numBBEntries--;
  }

  /**
   * Checks if the method is a default method.
   * A default method is a public non-abstract instance method, that
   * is, a non-static method with a body, declared in an interface
   * type.
   */
  public isDefault(): boolean {
    return (this.accessFlags.isPublic() && !this.accessFlags.isAbstract() && !this.isStatic && this.cls.accessFlags.isInterface());
  }

  public canOverride(base: Method): boolean {
    return canOverrideMethod(this, base);
  }

  public getFullSignature(): string {
    return this.fullSignature;
  }

  /**
   * Checks if this particular method should be hidden in stack frames.
   * Used by OpenJDK's lambda implementation to hide lambda boilerplate.
   */
  public isHidden(): boolean {
    if (this.hidden !== null) {
      return this.hidden;
    }
    var rva: RuntimeVisibleAnnotations = <any> this.getAttribute('RuntimeVisibleAnnotations');
    return this.hidden = rva !== null && rva.isHidden;
  }

  /**
   * Checks if this particular method has the CallerSensitive annotation.
   */
  public isCallerSensitive(): boolean {
    if (this.callerSensitive !== null) {
      return this.callerSensitive;
    }
    var rva: RuntimeVisibleAnnotations = <any> this.getAttribute('RuntimeVisibleAnnotations');
    return this.callerSensitive = rva !== null && rva.isCallerSensitive;
  }

  /**
   * Get the number of machine words (32-bit words) required to store the
   * parameters to this function. Includes adding in a machine word for 'this'
   * for non-static functions.
   */
  public getParamWordSize(): number {
    return this.parameterWords;
  }

  public getCodeAttribute(): Code {
    assert(!this.accessFlags.isNative() && !this.accessFlags.isAbstract());
    return this.code;
  }

  public getOp(pc: number, codeBuffer: Buffer, thread: JVMThread): any {
    if (!this.failedCompile[pc]) {
      const cachedCompiledFunction = this.compiledFunctions[pc];
      if (!cachedCompiledFunction) {
        const compiledFunction = this.jitCompileFrom(pc, thread);
        if (compiledFunction) {
          return compiledFunction;
        } else {
          this.failedCompile[pc] = 1;
        }
      } else {
        return cachedCompiledFunction;
      }
    }
    return codeBuffer[pc];
  }

  private makeInvokeStaticJitInfo(code: Buffer, pc: number) : JitInfo {
    const index = code.readUInt16BE(pc + 1);
    const methodReference = <MethodReference | InterfaceMethodReference> this.cls.constantPool.get(index);
    const paramSize = methodReference.paramWordSize;

    return {hasBranch: true, pops: -paramSize, pushes: 0, emit: (pops, pushes, suffix, onSuccess) => {
      const argInitialiser = paramSize > pops.length ? `f.opStack.sliceAndDropFromTop(${paramSize - pops.length});` : `[${pops.reduce((a,b) => b + ',' + a, '')}];`;
      let argMaker = `var args${suffix}=` + argInitialiser;
      if ((paramSize > pops.length) && (pops.length > 0)) {
        argMaker += `args${suffix}.push(${pops.slice().reverse().join(',')});`;
      }
      return argMaker + `
var methodReference${suffix}=f.method.cls.constantPool.get(${index});
f.pc=${pc};
methodReference${suffix}.jsConstructor[methodReference${suffix}.fullSignature](t,args${suffix});
f.returnToThreadLoop=true;
${onSuccess}`;
    }};

  }

  private makeInvokeVirtualJitInfo(code: Buffer, pc: number) : JitInfo {
    const index = code.readUInt16BE(pc + 1);
    const methodReference = <MethodReference | InterfaceMethodReference> this.cls.constantPool.get(index);
    const paramSize = methodReference.paramWordSize;
    return {hasBranch: true, pops: -(paramSize + 1), pushes: 0, emit: (pops, pushes, suffix, onSuccess, code, pc, onErrorPushes) => {
      const onError = makeOnError(onErrorPushes);
      const argInitialiser = paramSize > pops.length ? `f.opStack.sliceAndDropFromTop(${paramSize - pops.length});` : `[${pops.slice(0, paramSize).reduce((a,b) => b + ',' + a, '')}];`;
      let argMaker = `var args${suffix}=` + argInitialiser;
      if ((paramSize > pops.length) && (pops.length > 0)) {
        argMaker += `args${suffix}.push(${pops.slice().reverse().join(',')});`;
      }
      return argMaker + `var methodReference${suffix}=f.method.cls.constantPool.get(${index});var obj${suffix}=${(paramSize+1)===pops.length?pops[paramSize]:"f.opStack.pop()"};f.pc=${pc};f.returnToThreadLoop=true;
if(invokeVirtualMethod(t,methodReference${suffix}.method,obj${suffix},args${suffix},undefined,${code[pc] === OpCode.INVOKEINTERFACE_FAST ? `methodReference${suffix}.classInfo.cls` : 'undefined'})){${onSuccess}}else{${onError}}`;
    }};

  }

  private makeInvokeNonVirtualJitInfo(code: Buffer, pc: number) : JitInfo {
    const index = code.readUInt16BE(pc + 1);
    const methodReference = <MethodReference | InterfaceMethodReference> this.cls.constantPool.get(index);
    const paramSize = methodReference.paramWordSize;
    return {hasBranch: true, pops: -(paramSize + 1), pushes: 0, emit: (pops, pushes, suffix, onSuccess, code, pc, onErrorPushes) => {
      const onError = makeOnError(onErrorPushes);
      const argInitialiser = paramSize > pops.length ? `f.opStack.sliceAndDropFromTop(${paramSize - pops.length});` : `[${pops.slice(0, paramSize).reduce((a,b) => b + ',' + a, '')}];`;
      let argMaker = `var args${suffix}=` + argInitialiser;
      if ((paramSize > pops.length) && (pops.length > 0)) {
        argMaker += `args${suffix}.push(${pops.slice().reverse().join(',')});`;
      }
      return argMaker + `var methodReference${suffix}=f.method.cls.constantPool.get(${index});var obj${suffix}=${(paramSize+1)===pops.length?pops[paramSize]:"f.opStack.pop()"};f.pc=${pc};f.returnToThreadLoop=true;
if(invokeSpecialMethod(t,f.method.cls,methodReference${suffix}.classInfo.cls,methodReference${suffix}.method,obj${suffix},args${suffix})){${onSuccess}}else{${onError}}`;
    }};
  }

  private jitCompileFrom(startPC: number, thread: JVMThread) {
    if (!RELEASE && thread.getJVM().shouldPrintJITCompilation()) {
      console.log(`Planning to JIT: ${this.fullSignature} from ${startPC}`);
    }
    const code = this.getCodeAttribute().getCode();
    let trace: Trace = null;
    const self = this;
    let done = false;

    function closeCurrentTrace() {
      if (trace !== null) {
        // console.log("Tracing method: " + self.fullSignature);
        const compiledFunction = trace.close(thread);
        if (compiledFunction) {
          self.compiledFunctions[trace.startPC] = compiledFunction;
          if (!RELEASE && thread.getJVM().shouldDumpCompiledCode()) {
            thread.getJVM().dumpCompiledMethod(self.fullSignature, trace.startPC, compiledFunction.toString());
          }
        }
        trace = null;
      }
      done = true;
    }

    for (let i = startPC; i < code.length && !done;) {
      const op = code[i];
      // TODO: handle wide()
      if (!RELEASE && thread.getJVM().shouldPrintJITCompilation()) {
        console.log(`${i}: ${annotateOpcode(op, this, code, i)}`);
      }
      const jitInfo = opJitInfo[op];
      if (jitInfo) {
        if (trace === null) {
          trace = new Trace(i, code, self);
        }
        trace.addOp(i, jitInfo);
        if (jitInfo.hasBranch) {
          this.failedCompile[i] = 1;
          closeCurrentTrace();
        }
      } else if (op === OpCode.INVOKESTATIC_FAST && trace !== null) {
        const invokeJitInfo: JitInfo = this.makeInvokeStaticJitInfo(code, i);
        trace.addOp(i, invokeJitInfo);

        this.failedCompile[i] = 1;
        closeCurrentTrace();

      } else if (((op === OpCode.INVOKEVIRTUAL_FAST) || (op === OpCode.INVOKEINTERFACE_FAST)) && trace !== null) {
        const invokeJitInfo: JitInfo = this.makeInvokeVirtualJitInfo(code, i);
        trace.addOp(i, invokeJitInfo);

        this.failedCompile[i] = 1;
        closeCurrentTrace();
      } else if ((op === OpCode.INVOKENONVIRTUAL_FAST) && trace !== null) {
        const invokeJitInfo: JitInfo = this.makeInvokeNonVirtualJitInfo(code, i);
        trace.addOp(i, invokeJitInfo);

        this.failedCompile[i] = 1;
        closeCurrentTrace();
      } else {
        if (!RELEASE) {
          if (trace !== null) {
            statTraceCloser[op]++;
          }
        }
        this.failedCompile[i] = 1;
        if (trace) {
          trace.emitEndPC(i);
        }
        closeCurrentTrace();
      }
      i += opcodeSize[OpcodeLayouts[op]];
    }

    return self.compiledFunctions[startPC];
  }

  public getNativeFunction(): Function {
    assert(this.isNative && typeof (this.code) === 'function');
    return this.code;
  }

  /** Install a VM-owned body on this exact native declaration. Name-keyed
   * native registries cannot distinguish generated classes from other loaders.
   * Never discard an original Code attribute or turn bytecode into a native.
   */
  public installNativeBody(body: Function): void {
    if (!this.isNative || (this.declaredAccessFlags & 0x0100) === 0 || this.declaredCode !== null ||
        typeof body !== 'function') throw new Error('Native body requires an original native declaration');
    this.code = body;
  }

  /**
   * Resolves all of the classes referenced through this method. Required in
   * order to create its reflection object.
   */
  private _resolveReferencedClasses(thread: JVMThread, cb: (classes: {[ className: string ]: ClassData}) => void): void {
    // Start with the return type + parameter types + reflection object types.
    var toResolve: string[] = this.parameterTypes.concat(this.returnType),
      code: Code = this.code,
      exceptionAttribute = <Exceptions> this.getAttribute("Exceptions");
    // Exception handler types.
    if (!this.isNative && !this.accessFlags.isAbstract() && code.exceptionHandlers.length > 0) {
      toResolve.push('Ljava/lang/Throwable;'); // Mimic native Java (in case <any> is the only handler).
      // Filter out the <any> handlers.
      toResolve = toResolve.concat(code.exceptionHandlers.filter((handler) => handler.catchType !== '<any>').map((handler) => handler.catchType));
    }
    // Resolve checked exception types.
    if (exceptionAttribute !== null) {
      toResolve = toResolve.concat(exceptionAttribute.exceptions);
    }

    this.cls.getLoader().resolveClasses(thread, toResolve, (classes: {[className: string]: ClassData}) => {
      // Use bootstrap classloader for reflection classes.
      thread.getBsCl().resolveClasses(thread, ['Ljava/lang/reflect/Method;', 'Ljava/lang/reflect/Constructor;'], (classes2: {[className: string]: ClassData}) => {
        if (classes === null || classes2 === null) {
          cb(null);
        } else {
          classes['Ljava/lang/reflect/Method;'] = classes2['Ljava/lang/reflect/Method;'];
          classes['Ljava/lang/reflect/Constructor;'] = classes2['Ljava/lang/reflect/Constructor;'];
          cb(classes);
        }
      });
    });
  }

  /**
   * Get a reflection object representing this method.
   */
  public reflector(thread: JVMThread, cb: (reflectedMethod: JVMTypes.java_lang_reflect_Executable) => void): void {
    var bsCl = thread.getBsCl(),
      // Grab the classes required to construct the needed arrays.
      clazzArray = (<ArrayClassData<JVMTypes.java_lang_Class>> bsCl.getInitializedClass(thread, '[Ljava/lang/Class;')).getConstructor(thread),
      jvm = thread.getJVM(),
      // Grab the needed
      signatureAttr = <Signature> this.getAttribute("Signature"),
      exceptionAttr = <Exceptions> this.getAttribute("Exceptions");

    // Retrieve all of the required class references.
    this._resolveReferencedClasses(thread, (classes: { [className: string ]: ClassData }) => {
      if (classes === null) {
        return cb(null);
      }

      // Construct the needed objects for the reflection object.
      var clazz = this.cls.getClassObject(thread),
        name = jvm.internString(this.name),
        parameterTypes = new clazzArray(thread, 0),
        returnType = classes[this.returnType].getClassObject(thread),
        exceptionTypes = new clazzArray(thread, 0),
        // Host-backed dispatch sets ACC_NATIVE internally. Reflection must
        // expose the method or constructor flags from the class file.
        modifiers = this.declaredAccessFlags,
        signature = signatureAttr !== null ? jvm.internString(signatureAttr.sig) : null;

      // Prepare the class arrays.
      parameterTypes.array = this.parameterTypes.map((ptype: string) => classes[ptype].getClassObject(thread));
      if (exceptionAttr !== null) {
        exceptionTypes.array = exceptionAttr.exceptions.map((eType: string) => classes[eType].getClassObject(thread));
      }

      if (this.name === '<init>') {
        // Constructor object.
        var consCons = (<ReferenceClassData<JVMTypes.java_lang_reflect_Constructor>> classes['Ljava/lang/reflect/Constructor;']).getConstructor(thread),
          consObj = new consCons(thread);
        consObj['java/lang/reflect/Constructor/clazz'] = clazz;
        consObj['java/lang/reflect/Constructor/parameterTypes'] = parameterTypes;
        consObj['java/lang/reflect/Constructor/exceptionTypes'] = exceptionTypes;
        consObj['java/lang/reflect/Constructor/modifiers'] = modifiers;
        consObj['java/lang/reflect/Constructor/slot'] = this.slot;
        consObj['java/lang/reflect/Constructor/signature'] = signature;
        consObj['java/lang/reflect/Constructor/annotations'] = this.getAnnotationType(thread, 'RuntimeVisibleAnnotations');
        consObj['java/lang/reflect/Constructor/parameterAnnotations'] = this.getAnnotationType(thread, 'RuntimeVisibleParameterAnnotations');
        cb(consObj);
      } else {
        // Method object.
        var methodCons = (<ReferenceClassData<JVMTypes.java_lang_reflect_Method>>  classes['Ljava/lang/reflect/Method;']).getConstructor(thread),
          methodObj = new methodCons(thread);
        methodObj['java/lang/reflect/Method/clazz'] = clazz;
        methodObj['java/lang/reflect/Method/name'] = name;
        methodObj['java/lang/reflect/Method/parameterTypes'] = parameterTypes;
        methodObj['java/lang/reflect/Method/returnType'] = returnType;
        methodObj['java/lang/reflect/Method/exceptionTypes'] = exceptionTypes;
        methodObj['java/lang/reflect/Method/modifiers'] = modifiers;
        methodObj['java/lang/reflect/Method/slot'] = this.slot;
        methodObj['java/lang/reflect/Method/signature'] = signature;
        methodObj['java/lang/reflect/Method/annotations'] = this.getAnnotationType(thread, 'RuntimeVisibleAnnotations');
        methodObj['java/lang/reflect/Method/annotationDefault'] = this.getAnnotationType(thread, 'AnnotationDefault');
        methodObj['java/lang/reflect/Method/parameterAnnotations'] = this.getAnnotationType(thread, 'RuntimeVisibleParameterAnnotations');
        cb(methodObj);
      }
    });
  }

  /**
   * Convert the arguments to this method into a form suitable for a native
   * implementation.
   *
   * The JVM uses two parameter slots for double and long values, since they
   * consist of two JVM machine words (32-bits). Doppio stores the entire value
   * in one slot, and stores a NULL in the second.
   *
   * This function strips out these NULLs so the arguments are in a more
   * consistent form. The return value is the arguments to this function without
   * these NULL values. It also adds the 'thread' object to the start of the
   * arguments array.
   */
  public convertArgs(thread: JVMThread, params: any[]): any[] {
    if (this.isSignaturePolymorphic()) {
      // These don't need any conversion, and have arbitrary arguments.
      // Just append the thread object.
      params.unshift(thread);
      return params;
    }
    var convertedArgs = [thread], argIdx = 0, i: number;
    if (!this.isStatic) {
      convertedArgs.push(params[0]);
      argIdx = 1;
    }
    for (i = 0; i < this.parameterTypes.length; i++) {
      var p = this.parameterTypes[i];
      convertedArgs.push(params[argIdx]);
      argIdx += (p === 'J' || p === 'D') ? 2 : 1;
    }
    return convertedArgs;
  }

  /**
   * Lock this particular method.
   */
  public methodLock(thread: JVMThread, frame: BytecodeStackFrame): Monitor {
    if (this.isStatic) {
      // Static methods lock the class.
      return this.cls.getClassObject(thread).getMonitor();
    } else {
      // Non-static methods lock the instance.
      return (<JVMTypes.java_lang_Object> frame.locals[0]).getMonitor();
    }
  }

  /**
   * Check if this is a signature polymorphic method.
   * From JVMS 2.9.3:
   * A method is signature polymorphic if and only if all of the following conditions hold :
   * * It is declared in MethodHandle or VarHandle.
   * * It has a single formal parameter of type Object[].
   * * It has the ACC_VARARGS and ACC_NATIVE flags set.
   * The return type is unrestricted; VarHandle setters and comparisons use
   * void and boolean declarations. Native traps do not change this metadata.
   */
  public isSignaturePolymorphic(): boolean {
    return this.isSignaturePolymorphicMethod;
  }

  /**
   * Retrieve the MemberName/invokedynamic JavaScript "bridge method" that
   * encapsulates the logic required to call this particular method.
   */
  public getVMTargetBridgeMethod(thread: JVMThread, refKind: number): (thread: JVMThread, descriptor: string, args: any[], cb?: (e?: JVMTypes.java_lang_Throwable, rv?: any) => void) => void {
    var cachedBridgeMethod = this.vmTargetBridgeMethods[refKind];
    if (cachedBridgeMethod !== undefined) {
      return cachedBridgeMethod;
    }

    if (!this.isStatic) {
      var target = this;
      cachedBridgeMethod = (current, descriptor, args, callback) => {
        if (refKind === MethodHandleReferenceKind.INVOKESPECIAL || refKind === MethodHandleReferenceKind.NEWINVOKESPECIAL) {
          invokeExactMethod(current, target, args[0], args.slice(1), callback);
        } else {
          invokeVirtualMethod(current, target, args[0], args.slice(1), callback,
            refKind === MethodHandleReferenceKind.INVOKEINTERFACE && target.cls.accessFlags.isInterface() ? target.cls : undefined);
        }
      };
      this.vmTargetBridgeMethods[refKind] = cachedBridgeMethod;
      return cachedBridgeMethod;
    }

    var outStream = new StringOutputStream(),
      virtualDispatch = !(refKind === MethodHandleReferenceKind.INVOKESTATIC || refKind === MethodHandleReferenceKind.INVOKESPECIAL);
    // Args: thread, cls, util
    if (this.isStatic) {
      assert(!virtualDispatch, "Can't have static virtual dispatch.");
      outStream.write(`var jsCons = cls.getConstructor(thread);\n`);
    }
    outStream.write(`function bridgeMethod(thread, descriptor, args, cb) {\n`);
    if (!this.isStatic) {
      outStream.write(`  var obj = args.shift();\n`);
      outStream.write(`  if (obj === null) { return thread.throwNewException('Ljava/lang/NullPointerException;', ''); }\n`);
      outStream.write(`  obj["${virtualDispatch ? this.escapedSignature : this.escapedFullSignature}"](thread, `);
    } else {
      outStream.write(`  jsCons["${this.escapedFullSignature}"](thread, `);
    }
    // TODO: Is it ever appropriate to box arguments for varargs functions? It appears not.
    outStream.write(`args`);
    outStream.write(`, cb);
  }
  return bridgeMethod;`);

    var evalText = outStream.flush();
    if (!RELEASE && thread !== null && thread.getJVM().shouldDumpCompiledCode()) {
      thread.getJVM().dumpBridgeMethod(this.fullSignature, evalText);
    }
    cachedBridgeMethod = new Function("thread", "cls", "util", evalText)(thread, this.cls, util);
    this.vmTargetBridgeMethods[refKind] = cachedBridgeMethod;
    return cachedBridgeMethod;
  }

  /**
   * Generates JavaScript code for this particular method.
   * TODO: Move lock logic and such into this function! And other specialization.
   * TODO: Signature polymorphic functions...?
   */
  public outputJavaScriptFunction(jsConsName: string, outStream: StringOutputStream, nonVirtualOnly: boolean = false, methodExpression?: string): void {
    // Use public declaration metadata so explicitly registered VM bodies can
    // share the emitter without pretending to be parsed Method instances.
    var isStatic = this.accessFlags.isStatic(), signature = JSON.stringify(this.signature),
      fullSignature = JSON.stringify(this.fullSignature),
      methodExpr = methodExpression || `cls.getSpecificMethod(${JSON.stringify(this.cls.getInternalName())}, ${signature})`,
      holder = isStatic ? jsConsName : `${jsConsName}.prototype`;
    outStream.write(`${holder}[${fullSignature}] = (function(method) {
  return function(thread, args, cb) {
    invokeExactMethod(thread, method, ${isStatic ? 'null' : 'this'}, args, cb);
  };
})(${methodExpr});\n`);
    if (isStatic || this.name[0] === '<') {
      if (!nonVirtualOnly) outStream.write(`${holder}[${signature}] = ${holder}[${fullSignature}];\n`);
    } else if (!nonVirtualOnly) {
      outStream.write(`${holder}[${signature}] = (function(method) {
  return function(thread, args, cb) {
    invokeVirtualMethod(thread, method, this, args, cb);
  };
})(${methodExpr});\n`);
    }
  }
}

function makeOnError(onErrorPushes: string[]) {
  return onErrorPushes.length > 0 ? `f.opStack.pushAll(${onErrorPushes.join(',')});` : '';
}

const statTraceCloser: number[] = new Array(256);

if (!RELEASE) {
  for (let i = 0; i < 256; i++) {
    statTraceCloser[i] = 0;
  }
}

export function dumpStats() {
  const range = new Array(256);
  for (let i = 0; i < 256; i++) {
    range[i] = i;
  }
  range.sort((x, y) => statTraceCloser[y] - statTraceCloser[x]);
  const top = range.slice(0, 24);
  console.log("Opcodes that closed a trace (number of times encountered):");
  for (let i = 0; i < top.length; i++) {
    const op = top[i];
    if (statTraceCloser[op] > 0) {
      console.log(OpCode[op], statTraceCloser[op]);
    }
  }
}
