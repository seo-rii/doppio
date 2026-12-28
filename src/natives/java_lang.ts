import {referenceHandler} from '../ReferenceProcessing';
import {ProcessHost} from '../ProcessHost';
import {namedModule, moduleClass, moduleMethods, layerMethods, serviceMethods, providerMethods} from '../ModuleRuntime';
import {moduleCaller} from '../ModuleAccess';
import {moduleGraph, moduleAccess} from '../ModuleGraph';
import CleanerQueue from '../CleanerQueue';
import hostGlobal from '../global';
import * as Doppio from '../doppiojvm';
import JVMThread = Doppio.VM.Threading.JVMThread;
import ReferenceClassData = Doppio.VM.ClassFile.ReferenceClassData;
import ClassFileVersionError = Doppio.VM.ClassFile.ClassFileVersionError;
import logging = Doppio.Debug.Logging;
import util = Doppio.VM.Util;
import ArrayClassData = Doppio.VM.ClassFile.ArrayClassData;
import ThreadStatus = Doppio.VM.Enums.ThreadStatus;
import Method = Doppio.VM.ClassFile.Method;
import Field = Doppio.VM.ClassFile.Field;
import AbstractMethodField = Doppio.VM.ClassFile.AbstractMethodField;
import Long = Doppio.VM.Long;
import assert = Doppio.Debug.Assert;
import ConstantPool = Doppio.VM.ClassFile.ConstantPool;
import PrimitiveClassData = Doppio.VM.ClassFile.PrimitiveClassData;
import MethodHandleReferenceKind = Doppio.VM.Enums.MethodHandleReferenceKind;
import attributes = Doppio.VM.ClassFile.Attributes;
import ClassData = Doppio.VM.ClassFile.ClassData;
import ClassLoader = Doppio.VM.ClassFile.ClassLoader;
import * as JVMTypes from '../../includes/JVMTypes';
import {setImmediate} from 'browserfs';
import {refreshMemberNameMethodTarget} from '../method_handles';
import {accessClassNest, getKnownNestHost, resolveNestHost, registerHiddenNestHost, isVirtualMachineError} from '../ClassAccess';
import varHandleNatives from './java_lang_invoke';
import nominalConstantNatives from './java_lang_constant';

export default function (): any {
  var debug = logging.debug;
  var hiddenClassSequence = 0;

  function innerClassAccessFlags(cls: ReferenceClassData<JVMTypes.java_lang_Object>): number {
    var myClass = cls.getInternalName(),
      innerClasses = <attributes.InnerClasses[]> cls.getAttributes('InnerClasses');
    for (var i = 0; i < innerClasses.length; i++) {
      for (var j = 0; j < innerClasses[i].classes.length; j++) {
        var entry = innerClasses[i].classes[j],
          name = (<ConstantPool.ClassReference> cls.constantPool.get(entry.innerInfoIndex)).name;
        if (name === myClass) {
          return entry.innerAccessFlags;
        }
      }
    }
    return null;
  }

  /** Passive CP resolution preserves linking failure state without verifying,
   * preparing or initializing the permitted types. Both public Class methods
   * use this path, including pinned-native original VME propagation/retry. */
  function permittedSubclassMetadata(thread: JVMThread,
      owner: ReferenceClassData<JVMTypes.java_lang_Object>,
      callback: (result: JVMTypes.JVMArray<JVMTypes.java_lang_Class>) => void): void {
    var references = owner.getPermittedSubclassReferences(),
      mirrors: JVMTypes.java_lang_Class[] = [],
      index = 0,
      advancing = false, advancePending = false, finished = false,
      next = () => {
        if (finished) return;
        // A duplicate CP entry may complete synchronously from its cache.
        // Flatten continuations instead of recursing once per permitted entry.
        if (advancing) { advancePending = true; return; }
        advancing = true;
        do {
          advancePending = false;
          if (index === references.length) {
            finished = true;
            callback(util.newArrayFromData<JVMTypes.java_lang_Class>(
              thread, thread.getBsCl(), '[Ljava/lang/Class;', mirrors));
            break;
          }
          var reference = references[index++];
          thread.runWithExceptionBoundary<ClassData>(done => {
            reference.resolveMetadata(thread, owner.getLoader(), owner, success => {
              // Failed symbolic resolution throws before/alongside its false
              // callback. Only the actual exception boundary completes failure.
              if (success) done(reference.cls);
            }, false);
          }, (failure, loaded) => {
            if (failure !== null && isVirtualMachineError(failure, owner)) {
              finished = true;
              thread.throwException(failure);
              return;
            }
            if (failure === null && loaded instanceof ReferenceClassData &&
                (owner.accessFlags.isInterface() ? loaded.getInterfaces().indexOf(owner) !== -1 :
                  loaded.getSuperClass() === owner)) {
              mirrors.push(loaded.getClassObject(thread));
            }
            next();
          });
        } while (advancePending && !finished);
        advancing = false;
      };
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    next();
  }

  function getThrowableBacktraceFrames(throwable: JVMTypes.java_lang_Throwable): any[] {
    var backtrace = (<any> throwable)['java/lang/Throwable/backtrace'];
    if (backtrace === null || backtrace === undefined) {
      return [];
    }
    if (backtrace.array !== undefined) {
      return backtrace.array;
    }
    return backtrace.frames;
  }

  function writeStackTraceElement(thread: JVMThread, element: JVMTypes.java_lang_StackTraceElement, frame: any): void {
    var bsCl = thread.getBsCl(),
      cls = frame.method.cls,
      ln = -1,
      sourceFile: string;
    if (frame.method.accessFlags.isNative()) {
      sourceFile = 'Native Method';
    } else {
      var srcAttr = <attributes.SourceFile> cls.getAttribute('SourceFile'),
        code = frame.method.getCodeAttribute(),
        table = <attributes.LineNumberTable> code.getAttribute('LineNumberTable');
      sourceFile = (srcAttr != null) ? srcAttr.filename : 'unknown';
      if (table != null) {
        ln = table.getLineNumber(frame.pc);
      }
    }
    element['java/lang/StackTraceElement/declaringClass'] = util.initString(bsCl, util.ext_classname(cls.getInternalName()));
    element['java/lang/StackTraceElement/methodName'] = util.initString(bsCl, frame.method.name != null ? frame.method.name : 'unknown');
    element['java/lang/StackTraceElement/fileName'] = util.initString(bsCl, sourceFile);
    element['java/lang/StackTraceElement/lineNumber'] = ln;
  }

  function byteArrayFromBuffer(thread: JVMThread, bytes: Buffer): JVMTypes.JVMArray<number> {
    var data: number[] = new Array(bytes.length), i: number;
    for (i = 0; i < bytes.length; i++) {
      data[i] = bytes.readInt8(i);
    }
    return util.newArrayFromData<number>(thread, thread.getBsCl(), '[B', data);
  }

  function arrayGet(thread: JVMThread, arr: JVMTypes.JVMArray<any>, idx: number): any {
    if (!isNotNull(thread, arr) || !verifyArray(thread, arr)) {
      return null;
    }
    var array = arr.array;
    if (idx < 0 || idx >= array.length) {
      thread.throwNewException('Ljava/lang/ArrayIndexOutOfBoundsException;', 'Tried to access an illegal index in an array.');
    } else {
      return array[idx];
    }
  }

  function isNotNull(thread: JVMThread, obj: JVMTypes.java_lang_Object): boolean {
    if (obj == null) {
      thread.throwNewException('Ljava/lang/NullPointerException;', '');
      return false;
    } else {
      return true;
    }
  }

  function verifyArray(thread: JVMThread, obj: JVMTypes.JVMArray<any>): boolean {
    if (!(obj.getClass() instanceof ArrayClassData)) {
      thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'Object is not an array.');
      return false;
    } else {
      return true;
    }
  }

  function arrayGetPrimitive(thread: JVMThread, arr: JVMTypes.JVMArray<any>, idx: number, requestedType: string): any {
    var wideningSources: {[type: string]: string[]} = {
        Z: ['Z'],
        B: ['B'],
        C: ['C'],
        S: ['B', 'S'],
        I: ['B', 'C', 'S', 'I'],
        J: ['B', 'C', 'S', 'I', 'J'],
        F: ['B', 'C', 'S', 'I', 'J', 'F'],
        D: ['B', 'C', 'S', 'I', 'J', 'F', 'D']
      },
      component: ClassData,
      sourceType: string,
      value: any;
    if (!isNotNull(thread, arr) || !verifyArray(thread, arr)) {
      return null;
    }
    component = arr.getClass().getComponentClass();
    if (!(component instanceof PrimitiveClassData)) {
      thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'argument type mismatch');
      return null;
    }
    sourceType = component.getInternalName();
    if (wideningSources[requestedType].indexOf(sourceType) === -1) {
      thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'argument type mismatch');
      return null;
    }
    if (idx < 0 || idx >= arr.array.length) {
      thread.throwNewException('Ljava/lang/ArrayIndexOutOfBoundsException;', 'Tried to access an illegal index in an array.');
      return null;
    }
    value = arr.array[idx];
    if (requestedType === 'J' && !(value instanceof Long)) {
      return Long.fromNumber(value);
    }
    if ((requestedType === 'F' || requestedType === 'D') && value instanceof Long) {
      return value.toNumber();
    }
    return value;
  }

  function arraySetPrimitive(thread: JVMThread, arr: JVMTypes.JVMArray<any>, idx: number, value: any, sourceType: string): void {
    var wideningTargets: {[type: string]: string[]} = {
        Z: ['Z'],
        B: ['B', 'S', 'I', 'J', 'F', 'D'],
        C: ['C', 'I', 'J', 'F', 'D'],
        S: ['S', 'I', 'J', 'F', 'D'],
        I: ['I', 'J', 'F', 'D'],
        J: ['J', 'F', 'D'],
        F: ['F', 'D'],
        D: ['D']
      },
      component: ClassData,
      targetType: string;
    if (!isNotNull(thread, arr) || !verifyArray(thread, arr)) {
      return;
    }
    component = arr.getClass().getComponentClass();
    if (!(component instanceof PrimitiveClassData)) {
      thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'argument type mismatch');
      return;
    }
    targetType = component.getInternalName();
    if (wideningTargets[sourceType].indexOf(targetType) === -1) {
      thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'argument type mismatch');
      return;
    }
    if (idx < 0 || idx >= arr.array.length) {
      thread.throwNewException('Ljava/lang/ArrayIndexOutOfBoundsException;', 'Tried to write to an illegal index in an array.');
      return;
    }
    if (targetType === 'J' && !(value instanceof Long)) {
      arr.array[idx] = Long.fromNumber(value);
    } else if ((targetType === 'F' || targetType === 'D') && value instanceof Long) {
      arr.array[idx] = value.toNumber();
    } else {
      arr.array[idx] = value;
    }
  }

  class java_lang_Class {
    public static 'getNestHost0()Ljava/lang/Class;'(thread: JVMThread, self: JVMTypes.java_lang_Class): any {
      return accessClassNest('getNestHost()Ljava/lang/Class;', thread, self);
    }

    public static 'getNestMembers0()[Ljava/lang/Class;'(thread: JVMThread, self: JVMTypes.java_lang_Class): any {
      return accessClassNest('getNestMembers()[Ljava/lang/Class;', thread, self);
    }

    public static 'isNestmateOf0(Ljava/lang/Class;)Z'(thread: JVMThread, self: JVMTypes.java_lang_Class, other: JVMTypes.java_lang_Class): any {
      return accessClassNest('isNestmateOf(Ljava/lang/Class;)Z', thread, self, other);
    }

    public static 'forPrimitiveName0(Ljava/lang/String;)Ljava/lang/Class;'(thread: JVMThread, name: JVMTypes.java_lang_String): JVMTypes.java_lang_Class {
      if (!isNotNull(thread, name) || !/^(boolean|byte|char|short|int|float|long|double|void)$/.test(name.toString())) return null;
      return java_lang_Class['getPrimitiveClass(Ljava/lang/String;)Ljava/lang/Class;'](thread, name);
    }
    public static 'forName(Ljava/lang/Module;Ljava/lang/String;)Ljava/lang/Class;' = moduleClass;

    public static 'forName0(Ljava/lang/String;ZLjava/lang/ClassLoader;Ljava/lang/Class;)Ljava/lang/Class;'(thread: JVMThread, jvmStr: JVMTypes.java_lang_String, initialize: number, jclo: JVMTypes.java_lang_ClassLoader, caller: JVMTypes.java_lang_Class): void {
      if (jvmStr === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return;
      }
      var externalName = jvmStr.toString();
      if (util.external2internal[externalName] !== void 0) {
        thread.throwNewException('Ljava/lang/ClassNotFoundException;', externalName);
        return;
      }
      var classname = util.int_classname(externalName);
      if (!util.verify_int_classname(classname)) {
        thread.throwNewException('Ljava/lang/ClassNotFoundException;', classname);
      } else {
        var loader = util.getLoader(thread, jclo);
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        if (initialize) {
          loader.initializeClass(thread, classname, (cls: ReferenceClassData<JVMTypes.java_lang_Object>) => {
            if (cls != null) {
              thread.asyncReturn(cls.getClassObject(thread));
            }
          });
        } else {
          loader.loadClass(thread, classname, (cls: ClassData) => {
            if (cls instanceof ArrayClassData) {
              // Array mirrors expose their component and Object superclass
              // immediately, but this metadata must not verify the component.
              cls.resolve(thread, ready => {
                if (ready !== null) {
                  thread.asyncReturn(ready.getClassObject(thread));
                }
              });
            } else if (cls != null) {
              // A successfully defined class remains discoverable even if a
              // later explicit linking attempt recorded a VerifyError.
              thread.asyncReturn(cls.getClassObject(thread));
            }
          });
        }
      }
    }

    public static 'getModule()Ljava/lang/Module;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): any {
      if (namedModule(thread, javaThis)) return;
      var cachedModule = (<any> javaThis)['java/lang/Class/module'];
      if (cachedModule !== null && cachedModule !== undefined) {
        return cachedModule;
      }
      var loaderObj = (<any> javaThis)['java/lang/Class/classLoader'];
      if (loaderObj !== null && loaderObj !== undefined) {
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        util.getClassLoaderUnnamedModule(thread, loaderObj, (module: JVMTypes.java_lang_Object) => {
          (<any> javaThis)['java/lang/Class/module'] = module;
          thread.asyncReturn(module);
        });
        return;
      }

      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      thread.getBsCl().initializeClass(thread, 'Ljava/lang/Module;', (moduleClass: ReferenceClassData<JVMTypes.java_lang_Object>) => {
        if (moduleClass === null) {
          return;
        }
        var moduleCons = moduleClass.getConstructor(thread),
          module = new moduleCons(thread),
          packageName = javaThis.$cls.getPackageName(),
          packages = packageName === '' ? [] : [util.initString(thread.getBsCl(), packageName)];
        (<any> module)['java/lang/Module/name'] = null;
        (<any> module)['java/lang/Module/loader'] = loaderObj;
        (<any> module)['java/lang/Module/packages'] = util.newArrayFromData<JVMTypes.java_lang_String>(thread, thread.getBsCl(), '[Ljava/lang/String;', packages);
        (<any> javaThis)['java/lang/Class/module'] = module;
        thread.asyncReturn(module);
      });
    }

    public static 'isHidden()Z'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): boolean {
      return javaThis.$cls instanceof ReferenceClassData && javaThis.$cls.isHidden();
    }

    public static 'isInstance(Ljava/lang/Object;)Z'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class, obj: JVMTypes.java_lang_Object): boolean {
      if (obj !== null) {
        return obj.getClass().isCastable(javaThis.$cls);
      } else {
        return false;
      }
    }

    public static 'isAssignableFrom(Ljava/lang/Class;)Z'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class, cls: JVMTypes.java_lang_Class): boolean {
      return cls.$cls.isCastable(javaThis.$cls);
    }

    public static 'isInterface()Z'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): boolean {
      if (!(javaThis.$cls instanceof ReferenceClassData)) {
        return false;
      }
      return javaThis.$cls.accessFlags.isInterface();
    }

    public static 'isArray()Z'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): boolean {
      return javaThis.$cls instanceof ArrayClassData;
    }

    public static 'isPrimitive()Z'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): boolean {
      return javaThis.$cls instanceof PrimitiveClassData;
    }

    public static 'getName0()Ljava/lang/String;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.java_lang_String {
      return util.initString(thread.getBsCl(), javaThis.$cls.getExternalName());
    }

    public static 'getSuperclass()Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.java_lang_Class {
      if (javaThis.$cls instanceof PrimitiveClassData) {
        return null;
      }
      var cls = javaThis.$cls;
      if (cls.accessFlags.isInterface() || (cls.getSuperClass() == null)) {
        return null;
      }
      return cls.getSuperClass().getClassObject(thread);
    }

    public static 'getInterfaces0()[Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.JVMArray<JVMTypes.java_lang_Class> {
      return util.newArrayFromData<JVMTypes.java_lang_Class>(thread, thread.getBsCl(), '[Ljava/lang/Class;', javaThis.$cls.getInterfaces().map((iface) => iface.getClassObject(thread)));
    }

    public static 'getComponentType()Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.java_lang_Class {
      if (!(javaThis.$cls instanceof ArrayClassData)) {
        return null;
      }
      // As this array type is loaded, the component type is guaranteed
      // to be loaded as well. No need for asynchronicity.
      return (<ArrayClassData<any>> javaThis.$cls).getComponentClass().getClassObject(thread);
    }

    public static 'getModifiers()I'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): number {
      if (javaThis.$cls instanceof ReferenceClassData) {
        var flags = innerClassAccessFlags(
          <ReferenceClassData<JVMTypes.java_lang_Object>> javaThis.$cls);
        if (flags !== null) {
          return flags;
        }
        // ACC_SUPER controls bytecode invocation, not the Java modifiers of a class.
        return javaThis.$cls.accessFlags.getRawByte() & ~0x0020;
      }
      if (javaThis.$cls instanceof ArrayClassData) {
        // An array mirrors the public/protected/private bits of its leaf.
        let leaf = javaThis.$cls.getComponentClass();
        while (leaf instanceof ArrayClassData) leaf = leaf.getComponentClass();
        const nested = leaf instanceof ReferenceClassData ? innerClassAccessFlags(leaf) : null;
        return 0x410 | ((nested === null ? leaf.accessFlags.getRawByte() : nested) & 7);
      }
      return javaThis.$cls.accessFlags.getRawByte();
    }

    public static 'getSigners()[Ljava/lang/Object;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.JVMArray<JVMTypes.java_lang_Object> {
      const internalName = javaThis.$cls.getInternalName();
      const internalType = internalName[0];
      if (util.is_reference_type(internalType)) {
        return javaThis.signers == null ? null : util.newArrayFromData(thread, thread.getBsCl(), "[Ljava/lang/Object;", javaThis.signers);
      }
      return null;
    }

    public static 'setSigners([Ljava/lang/Object;)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class, arg0: JVMTypes.JVMArray<JVMTypes.java_lang_Object>): void {
      const internalName = javaThis.$cls.getInternalName();
      const internalType = internalName[0];
      if (util.is_reference_type(internalType)) {
        javaThis.signers = arg0 == null ? null : arg0.array.slice();
      }
    }

    public static 'getEnclosingMethod0()[Ljava/lang/Object;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.JVMArray<JVMTypes.java_lang_Object> {
      var encDesc: JVMTypes.java_lang_String = null,
        enc_name: JVMTypes.java_lang_String = null,
        bsCl = thread.getBsCl();

      if (javaThis.$cls instanceof ReferenceClassData) {
        var cls = <ReferenceClassData<JVMTypes.java_lang_Object>> javaThis.$cls,
          em: attributes.EnclosingMethod = <attributes.EnclosingMethod> cls.getAttribute('EnclosingMethod');
        if (em == null) {
          return null;
        }

        // array w/ 3 elements:
        // - the immediately enclosing class (java/lang/Class)
        // - the immediately enclosing method or constructor's name (can be null). (String)
        // - the immediately enclosing method or constructor's descriptor (null iff name is). (String)
        var rv = util.newArray<JVMTypes.java_lang_Object>(thread, bsCl, '[Ljava/lang/Object;', 3),
          encClassRef = em.encClass;
        if (em.encMethod != null) {
          rv.array[1] = util.initString(bsCl, em.encMethod.name);
          rv.array[2] = util.initString(bsCl, em.encMethod.descriptor);
        }

        if (encClassRef.isResolved()) {
          rv.array[0] = encClassRef.cls.getClassObject(thread);
          return rv;
        } else {
          thread.setStatus(ThreadStatus.ASYNC_WAITING);
          encClassRef.resolve(thread, cls.getLoader(), cls, (status: boolean) => {
            if (status) {
              rv.array[0] = encClassRef.cls.getClassObject(thread);
              thread.asyncReturn(rv);
            }
          });
        }
      }
      return null;
    }

    public static 'getDeclaringClass0()Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.java_lang_Class {
      var declaringName: ConstantPool.ClassReference, entry: attributes.IInnerClassInfo,
        name: string, i: number, len: number;
      if (javaThis.$cls instanceof ReferenceClassData) {
        var cls = <ReferenceClassData<JVMTypes.java_lang_Object>> javaThis.$cls,
          icls = <attributes.InnerClasses> cls.getAttribute('InnerClasses');
        if (icls == null) {
          return null;
        }
        var myClass = cls.getInternalName(),
          innerClassInfo = icls.classes;
        for (i = 0, len = innerClassInfo.length; i < len; i++) {
          entry = innerClassInfo[i];
          if (entry.outerInfoIndex <= 0) {
            continue;
          }
          name = (<ConstantPool.ClassReference> cls.constantPool.get(entry.innerInfoIndex)).name;
          if (name !== myClass) {
            continue;
          }
          // XXX(jez): this assumes that the first enclosing entry is also
          // the immediate enclosing parent, and I'm not 100% sure this is
          // guaranteed by the spec
          declaringName = (<ConstantPool.ClassReference> cls.constantPool.get(entry.outerInfoIndex));
          if (declaringName.isResolved()) {
            return declaringName.cls.getClassObject(thread);
          } else {
            thread.setStatus(ThreadStatus.ASYNC_WAITING);
            declaringName.resolve(thread, cls.getLoader(), cls, (status: boolean) => {
              if (status) {
                thread.asyncReturn(declaringName.cls.getClassObject(thread));
              }
            });
          }
        }
      }
      return null;
    }

    public static 'getSimpleBinaryName0()Ljava/lang/String;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.java_lang_String {
      if (javaThis.$cls instanceof ReferenceClassData) {
        var cls = <ReferenceClassData<JVMTypes.java_lang_Object>> javaThis.$cls,
          myClass = cls.getInternalName(),
          iclses = <attributes.InnerClasses[]> cls.getAttributes('InnerClasses');
        for (let i = 0; i < iclses.length; i++) {
          let innerClassInfo = iclses[i].classes;
          for (let j = 0; j < innerClassInfo.length; j++) {
            let entry = innerClassInfo[j],
              name = (<ConstantPool.ClassReference> cls.constantPool.get(entry.innerInfoIndex)).name;
            if (name === myClass) {
              if (entry.innerNameIndex <= 0) {
                return null;
              }
              return util.initString(thread.getBsCl(), (<ConstantPool.ConstUTF8> cls.constantPool.get(entry.innerNameIndex)).value);
            }
          }
        }
      }
      return null;
    }

    public static 'getProtectionDomain0()Ljava/security/ProtectionDomain;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.java_security_ProtectionDomain {
      return javaThis.$cls.getProtectionDomain();
    }

    public static 'getPrimitiveClass(Ljava/lang/String;)Ljava/lang/Class;'(thread: JVMThread, jvmStr: JVMTypes.java_lang_String): JVMTypes.java_lang_Class {
      var type_desc = util.typestr2descriptor(jvmStr.toString()),
        prim_cls = thread.getBsCl().getInitializedClass(thread, type_desc);
      return prim_cls.getClassObject(thread);
    }

    public static 'getGenericSignature0()Ljava/lang/String;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.java_lang_String {
      var cls = javaThis.$cls;
      // TODO: What if it is a primitive type? What do I return?
      if (!util.is_primitive_type(cls.getInternalName())) {
        var sigAttr = <attributes.Signature> (<ReferenceClassData<JVMTypes.java_lang_Object>> cls).getAttribute('Signature');
        if (sigAttr != null && sigAttr.sig != null) {
          return util.initString(thread.getBsCl(), sigAttr.sig);
        }
      }
      return null;
    }

    public static 'getRecordComponents()[Ljava/lang/reflect/RecordComponent;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): any {
      var clsData = javaThis.$cls;
      if (!(clsData instanceof ReferenceClassData) || !clsData.isRecord()) {
        return null;
      }
      var cls = <ReferenceClassData<any>> clsData;

      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      thread.getBsCl().initializeClass(thread, 'Ljava/lang/reflect/RecordComponent;', (componentCls: ReferenceClassData<any>) => {
        if (componentCls === null) {
          thread.throwNewException('Ljava/lang/NoClassDefFoundError;', 'java/lang/reflect/RecordComponent');
          return;
        }
        var components = cls.getRecordComponents(),
          componentCons = componentCls.getConstructor(thread),
          rv = util.newArray<any>(thread, thread.getBsCl(), '[Ljava/lang/reflect/RecordComponent;', components.length),
          i = 0,
          finishComponent = (index: number, typeObj: JVMTypes.java_lang_Class, accessor: JVMTypes.java_lang_reflect_Method) => {
            var component = components[index],
              signatureAttr: attributes.Signature = null,
              annotationsAttr: attributes.RuntimeVisibleAnnotations = null,
              typeAnnotationsAttr: attributes.RuntimeVisibleTypeAnnotations = null,
              componentObj = new componentCons(thread);
            for (var j = 0; j < component.attrs.length; j++) {
              if (component.attrs[j].getName() === 'Signature') {
                signatureAttr = <attributes.Signature> component.attrs[j];
              } else if (component.attrs[j].getName() === 'RuntimeVisibleAnnotations') {
                annotationsAttr = <attributes.RuntimeVisibleAnnotations> component.attrs[j];
              } else if (component.attrs[j].getName() === 'RuntimeVisibleTypeAnnotations') {
                typeAnnotationsAttr = <attributes.RuntimeVisibleTypeAnnotations> component.attrs[j];
              }
            }
            componentObj['java/lang/reflect/RecordComponent/name'] = util.initString(thread.getBsCl(), component.name);
            componentObj['java/lang/reflect/RecordComponent/type'] = typeObj;
            componentObj['java/lang/reflect/RecordComponent/accessor'] = accessor;
            componentObj['java/lang/reflect/RecordComponent/declaringRecord'] = javaThis;
            componentObj['java/lang/reflect/RecordComponent/signature'] = signatureAttr !== null ? util.initString(thread.getBsCl(), signatureAttr.sig) : null;
            if (annotationsAttr !== null) {
              componentObj['java/lang/reflect/RecordComponent/annotations'] = byteArrayFromBuffer(thread, annotationsAttr.rawBytes);
            } else {
              componentObj['java/lang/reflect/RecordComponent/annotations'] = null;
            }
            if (typeAnnotationsAttr !== null) {
              componentObj['java/lang/reflect/RecordComponent/typeAnnotations'] =
                byteArrayFromBuffer(thread, typeAnnotationsAttr.rawBytes);
            } else {
              componentObj['java/lang/reflect/RecordComponent/typeAnnotations'] = null;
            }
            rv.array[index] = componentObj;
          },
          nextComponent = () => {
            if (i >= components.length) {
              thread.asyncReturn(rv);
              return;
            }
            var index = i++,
              component = components[index],
              accessor = cls.getMethod(component.name + '()' + component.descriptor);
            cls.getLoader().resolveClass(thread, component.descriptor, (typeData: ClassData) => {
              if (typeData === null || accessor === null) {
                thread.throwNewException('Ljava/lang/NoSuchMethodError;', component.name + '()' + component.descriptor);
                return;
              }
              accessor.reflector(thread, (accessorObj: JVMTypes.java_lang_reflect_Method) => {
                if (accessorObj === null) {
                  thread.throwNewException('Ljava/lang/NoSuchMethodError;', component.name + '()' + component.descriptor);
                  return;
                }
                finishComponent(index, typeData.getClassObject(thread), accessorObj);
                nextComponent();
              });
            });
          };
        nextComponent();
      });
    }

    /**
     * Returns RuntimeVisibleAnnotations defined on the class.
     */
    public static 'getRawAnnotations()[B'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.JVMArray<number> {
      var cls = <ReferenceClassData<JVMTypes.java_lang_Class>> javaThis.$cls,
        annotationsVisible = <attributes.RuntimeVisibleAnnotations> cls.getAttribute('RuntimeVisibleAnnotations'),
        methods: Method[], i: number, m: Method;

      if (annotationsVisible !== null) {
        return byteArrayFromBuffer(thread, annotationsVisible.rawBytes);
      }
      return null;
    }

    public static 'getRawTypeAnnotations()[B'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.JVMArray<number> {
      var cls = <ReferenceClassData<JVMTypes.java_lang_Class>> javaThis.$cls,
        annotationsVisible = <attributes.RuntimeVisibleTypeAnnotations>
          cls.getAttribute('RuntimeVisibleTypeAnnotations');
      return annotationsVisible === null ? null :
        byteArrayFromBuffer(thread, annotationsVisible.rawBytes);
    }

    public static 'getConstantPool()Lsun/reflect/ConstantPool;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.sun_reflect_ConstantPool {
      var cls = <ReferenceClassData<JVMTypes.java_lang_Object>> javaThis.$cls,
        cpObj = util.newObject<JVMTypes.sun_reflect_ConstantPool>(thread, thread.getBsCl(), 'Lsun/reflect/ConstantPool;');
      // @todo Make this a proper JavaObject. I don't think the JCL uses it as such,
      // but right now this function fails any automated sanity checks on return values.
      cpObj['sun/reflect/ConstantPool/constantPoolOop'] = <any> cls.constantPool;
      return cpObj;
    }

    public static 'getDeclaredFields0(Z)[Ljava/lang/reflect/Field;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class, publicOnly: number): void {
      var fields = javaThis.$cls.getFields();
      if (publicOnly) {
        fields = fields.filter((f) => f.accessFlags.isPublic());
      }
      var rv = util.newArray<JVMTypes.java_lang_reflect_Field>(thread, thread.getBsCl(), '[Ljava/lang/reflect/Field;', fields.length),
        i: number = 0;
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      util.asyncForEach<Field>(fields,
        (f, nextItem) => {
          f.reflector(thread, (fieldObj: JVMTypes.java_lang_reflect_Field) => {
            if (fieldObj !== null) {
              rv.array[i++] = fieldObj;
              nextItem();
            }
          });
        }, () => {
          thread.asyncReturn(rv);
        });
    }

    public static 'getDeclaredMethods0(Z)[Ljava/lang/reflect/Method;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class, publicOnly: number): void {
      var methods: Method[] = javaThis.$cls.getMethods().filter((m: Method) => {
        return m.name[0] !== '<' && (m.accessFlags.isPublic() || !publicOnly);
      }), rv = util.newArray<JVMTypes.java_lang_reflect_Method>(thread, thread.getBsCl(), '[Ljava/lang/reflect/Method;', methods.length),
        i = 0;
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      util.asyncForEach<Method>(methods,
        (m, nextItem) => {
          m.reflector(thread, (methodObj) => {
            if (methodObj !== null) {
              rv.array[i++] = <JVMTypes.java_lang_reflect_Method> methodObj;
              nextItem()
            }
          });
        }, () => {
          thread.asyncReturn(rv);
        });
    }

    public static 'getDeclaredConstructors0(Z)[Ljava/lang/reflect/Constructor;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class, publicOnly: number): void {
      var methods: Method[] = javaThis.$cls.getMethods().filter((m: Method) => {
        return m.name === '<init>' && (!publicOnly || m.accessFlags.isPublic());
      }), rv = util.newArray<JVMTypes.java_lang_reflect_Constructor>(thread, thread.getBsCl(), '[Ljava/lang/reflect/Constructor;', methods.length),
        i = 0;
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      util.asyncForEach(methods,
        (m: Method, nextItem: (err?: any) => void) => {
          m.reflector(thread, (methodObj) => {
            if (methodObj !== null) {
              rv.array[i++] = <JVMTypes.java_lang_reflect_Constructor> methodObj;
              nextItem()
            }
          });
        }, () => {
          thread.asyncReturn(rv);
        });
    }

    public static 'getDeclaredClasses0()[Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Class): JVMTypes.JVMArray<JVMTypes.java_lang_Class> {
      let ret = util.newArray<JVMTypes.java_lang_Class>(thread, thread.getBsCl(), '[Ljava/lang/Class;', 0),
        cls = javaThis.$cls;
      if (cls instanceof ReferenceClassData) {
        let myClass = cls.getInternalName(),
          iclses = <attributes.InnerClasses[]> cls.getAttributes('InnerClasses'),
          flatNames: ConstantPool.ClassReference[] = [];
        if (iclses.length === 0) {
          return ret;
        }
        for (let i = 0; i < iclses.length; i++) {
          flatNames = flatNames.concat(iclses[i].classes.filter((c: attributes.IInnerClassInfo) =>
            // select inner classes where the enclosing class is my_class
            c.outerInfoIndex > 0 && (<ConstantPool.ClassReference> (<ReferenceClassData<any>> cls).constantPool.get(c.outerInfoIndex)).name === myClass)
            .map((c: attributes.IInnerClassInfo) => (<ConstantPool.ClassReference> (<ReferenceClassData<any>> cls).constantPool.get(c.innerInfoIndex))));
        }
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        util.asyncForEach(flatNames,
          (clsRef: ConstantPool.ClassReference, nextItem: () => void) => {
            if (clsRef.isResolved()) {
              ret.array.push(clsRef.cls.getClassObject(thread));
              nextItem();
            } else {
              clsRef.resolve(thread, cls.getLoader(), <ReferenceClassData<JVMTypes.java_lang_Object>> javaThis.getClass(), (status) => {
                if (status) {
                  ret.array.push(clsRef.cls.getClassObject(thread));
                  nextItem();
                }
              });
            }
          }, () => thread.asyncReturn(ret));
      } else {
        return ret;
      }
    }

    public static 'desiredAssertionStatus0(Ljava/lang/Class;)Z'(thread: JVMThread, arg0: JVMTypes.java_lang_Class): boolean {
      if (arg0.$cls.getLoader().getLoaderObject() === null) {
        return thread.getJVM().areSystemAssertionsEnabled();
      }
      return false;
    }

  }

  class jdk_internal_doppio_DoppioFlags {
    public static 'rawFlags(Ljava/lang/Class;)I'(thread: JVMThread, type: JVMTypes.java_lang_Class): number {
      return type.$cls.accessFlags.getRawByte();
    }

    public static 'major(Ljava/lang/Class;)I'(thread: JVMThread, type: JVMTypes.java_lang_Class): number {
      return type.$cls instanceof ReferenceClassData ? type.$cls.majorVersion : 0;
    }
  }

  class java_lang_DoppioClass {

    public static 'isRecord(Ljava/lang/Class;)Z'(thread: JVMThread, type: JVMTypes.java_lang_Class): boolean {
      return type.$cls instanceof ReferenceClassData && type.$cls.isRecord();
    }

    public static 'isSealed(Ljava/lang/Class;)Z'(thread: JVMThread, type: JVMTypes.java_lang_Class): any {
      if (!(type.$cls instanceof ReferenceClassData) || !type.$cls.isSealed()) {
        return false;
      }
      permittedSubclassMetadata(thread, type.$cls, () => thread.asyncReturn(1));
    }

    public static 'getPermittedSubclasses(Ljava/lang/Class;)[Ljava/lang/Class;'(thread: JVMThread, type: JVMTypes.java_lang_Class): any {
      if (!(type.$cls instanceof ReferenceClassData) || !type.$cls.isSealed()) {
        return null;
      }
      permittedSubclassMetadata(thread, type.$cls, result => thread.asyncReturn(result));
    }

    public static 'getPackageName(Ljava/lang/Class;)Ljava/lang/String;'(thread: JVMThread, type: JVMTypes.java_lang_Class): JVMTypes.java_lang_String {
      if (type.$cls instanceof ReferenceClassData ? type.$cls.isHidden() :
          type.$cls instanceof ArrayClassData && type.$cls.hasHiddenComponent()) {
        var leaf = type.$cls;
        while (leaf instanceof ArrayClassData) leaf = leaf.getComponentClass();
        return util.initString(thread.getBsCl(), leaf.getPackageName());
      }
      var internalName = type.$cls.getInternalName(),
        packageName: string,
        externalName: string,
        lastDot: number;
      while (internalName[0] === '[') {
        internalName = internalName.slice(1);
      }
      if (util.is_primitive_type(internalName)) {
        packageName = 'java.lang';
      } else {
        externalName = util.ext_classname(internalName);
        lastDot = externalName.lastIndexOf('.');
        packageName = lastDot >= 0 ? externalName.slice(0, lastDot) : '';
      }
      return util.initString(thread.getBsCl(), packageName);
    }

    public static 'descriptorString(Ljava/lang/Class;)Ljava/lang/String;'(thread: JVMThread, type: JVMTypes.java_lang_Class): JVMTypes.java_lang_String {
      return util.initString(thread.getBsCl(), type.$cls.getInternalName());
    }

    public static 'componentType(Ljava/lang/Class;)Ljava/lang/Class;'(thread: JVMThread, type: JVMTypes.java_lang_Class): JVMTypes.java_lang_Class {
      if (!(type.$cls instanceof ArrayClassData)) {
        return null;
      }
      return (<ArrayClassData<any>> type.$cls).getComponentClass().getClassObject(thread);
    }

    public static 'arrayType(Ljava/lang/Class;)Ljava/lang/Class;'(thread: JVMThread, type: JVMTypes.java_lang_Class): any {
      var internalName = type.$cls.getInternalName(),
        arrayDepth = 0,
        loader = type.$cls.getLoader();
      while (arrayDepth < internalName.length && internalName[arrayDepth] === '[') {
        arrayDepth++;
      }
      if (internalName === 'V' || arrayDepth >= 255) {
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        thread.getBsCl().initializeClass(thread, 'Ljava/lang/IllegalArgumentException;', (exceptionCls: ReferenceClassData<JVMTypes.java_lang_Object>) => {
          if (exceptionCls === null) {
            return;
          }
          var exception = util.newObjectFromClass<JVMTypes.java_lang_Object>(thread, exceptionCls);
          (<any> exception)['<init>()V'](thread, [], (e?: JVMTypes.java_lang_Throwable) => {
            if (e) {
              thread.throwException(e);
            } else {
              thread.throwException(<JVMTypes.java_lang_Throwable> exception);
            }
          });
        });
        return null;
      }
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      if (type.$cls instanceof ReferenceClassData ? type.$cls.isHidden() :
          type.$cls instanceof ArrayClassData && type.$cls.hasHiddenComponent()) {
        loader.getHiddenArrayClass(type.$cls).resolve(thread, arrayCls => {
          if (arrayCls !== null) thread.asyncReturn(arrayCls.getClassObject(thread));
        });
        return null;
      }
      loader.resolveClass(thread, '[' + internalName, (arrayCls: ClassData) => {
        if (arrayCls !== null) {
          thread.asyncReturn(arrayCls.getClassObject(thread));
        }
      });
      return null;
    }

    public static 'describeConstable(Ljava/lang/Class;)Ljava/util/Optional;'(thread: JVMThread, type: JVMTypes.java_lang_Class): any {
      var descriptor = type.$cls.getInternalName();
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      if (type.$cls instanceof ReferenceClassData ? type.$cls.isHidden() :
          type.$cls instanceof ArrayClassData && type.$cls.hasHiddenComponent()) {
        thread.getBsCl().initializeClass(thread, 'Ljava/util/Optional;', (optionalCls: ReferenceClassData<JVMTypes.java_lang_Object>) => {
          if (optionalCls === null) return;
          (<any> optionalCls.getConstructor(thread))['java/util/Optional/empty()Ljava/util/Optional;'](
            thread, [], (failure?: JVMTypes.java_lang_Throwable, result?: JVMTypes.java_lang_Object) => {
              if (failure) thread.throwException(failure);
              else thread.asyncReturn(result);
            });
        });
        return null;
      }
      thread.getBsCl().initializeClass(thread, 'Ljava/lang/constant/ClassDesc;', (classDescCls: ReferenceClassData<JVMTypes.java_lang_Object>) => {
        if (classDescCls === null) {
          return;
        }
        var classDescCons = <any> classDescCls.getConstructor(thread);
        classDescCons['java/lang/constant/ClassDesc/ofDescriptor(Ljava/lang/String;)Ljava/lang/constant/ClassDesc;'](thread, [util.initString(thread.getBsCl(), descriptor)], (descErr?: JVMTypes.java_lang_Throwable, desc?: JVMTypes.java_lang_Object) => {
          if (descErr) {
            thread.throwException(descErr);
            return;
          }
          thread.getBsCl().initializeClass(thread, 'Ljava/util/Optional;', (optionalCls: ReferenceClassData<JVMTypes.java_lang_Object>) => {
            if (optionalCls === null) {
              return;
            }
            var optionalCons = <any> optionalCls.getConstructor(thread);
            optionalCons['java/util/Optional/of(Ljava/lang/Object;)Ljava/util/Optional;'](thread, [desc], (optionalErr?: JVMTypes.java_lang_Throwable, rv?: JVMTypes.java_lang_Object) => {
              if (optionalErr) {
                thread.throwException(optionalErr);
              } else {
                thread.asyncReturn(rv);
              }
            });
          });
        });
      });
      return null;
    }

  }

  class java_lang_ClassLoader$NativeLibrary {

    public static 'load(Ljava/lang/String;Z)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_ClassLoader$NativeLibrary, name: JVMTypes.java_lang_String, isBuiltIn: number): void {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
    }

    public static 'find(Ljava/lang/String;)J'(thread: JVMThread, javaThis: JVMTypes.java_lang_ClassLoader$NativeLibrary, arg0: JVMTypes.java_lang_String): Long {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
      // Satisfy TypeScript return type.
      return null;
    }

    public static 'unload(Ljava/lang/String;Z)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_ClassLoader$NativeLibrary, name: JVMTypes.java_lang_String): void {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
    }

  }

  class java_lang_DoppioClassLoader {

    public static 'getName(Ljava/lang/ClassLoader;)Ljava/lang/String;'(thread: JVMThread, loader: JVMTypes.java_lang_ClassLoader): JVMTypes.java_lang_String {
      const name = (<any> loader)['java/net/URLClassLoader/doppioLoaderName'] ||
        (<any> loader)['java/security/SecureClassLoader/doppioLoaderName'] ||
        (<any> loader)['java/lang/ClassLoader/doppioLoaderName'];
      if (name) return name;
      const system = thread.getJVM().getSystemClassLoader();
      const app = system === null ? null : system.getLoaderObject();
      if ((<any> loader)['java/lang/ClassLoader/doppioPlatform'] === true ||
          (app !== null && loader === (<any> app)['java/lang/ClassLoader/parent'])) {
        return thread.getJVM().internString('platform');
      }
      return loader === app ? thread.getJVM().internString('app') : null;
    }

    public static 'packageNames(Ljava/lang/ClassLoader;Z)[Ljava/lang/String;'(thread: JVMThread, loader: JVMTypes.java_lang_ClassLoader, unnamedOnly: number): JVMTypes.JVMArray<JVMTypes.java_lang_String> {
      const names = util.getDefinedPackageNames(loader);
      const graph = moduleGraph(thread.getBsCl());
      if (unnamedOnly && graph && loader.$loader) {
        for (const mod of graph.forLoader(loader.$loader)) mod.packages.forEach(name => names.delete(name));
      }
      return util.newArrayFromData<JVMTypes.java_lang_String>(thread, thread.getBsCl(), '[Ljava/lang/String;',
        Array.from(names, name => util.initString(thread.getBsCl(), name)));
    }

    public static 'getUnnamedModule(Ljava/lang/ClassLoader;)Ljava/lang/Module;'(thread: JVMThread, loader: JVMTypes.java_lang_ClassLoader): void {
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      util.getClassLoaderUnnamedModule(thread, loader, (module: JVMTypes.java_lang_Object) => thread.asyncReturn(module));
    }

    public static 'getPlatformClassLoader()Ljava/lang/ClassLoader;'(thread: JVMThread): JVMTypes.java_lang_ClassLoader {
      var systemLoader = thread.getJVM().getSystemClassLoader(),
        systemObj = systemLoader === null ? null : systemLoader.getLoaderObject(),
        platformObj = systemObj === null ? null : (<any> systemObj)['java/lang/ClassLoader/parent'],
        classLoaderCls: ReferenceClassData<JVMTypes.java_lang_ClassLoader>,
        classLoaderCons: any;
      if (platformObj !== null && platformObj !== undefined) {
        (<any> platformObj)['java/lang/ClassLoader/doppioPlatform'] = true;
        return platformObj;
      }
      classLoaderCls = <ReferenceClassData<JVMTypes.java_lang_ClassLoader>>
        thread.getBsCl().getInitializedClass(thread, 'Ljava/lang/ClassLoader;');
      classLoaderCons = classLoaderCls.getConstructor(thread);
      platformObj = (<any> classLoaderCons).$doppioPlatformClassLoader;
      if (platformObj === null || platformObj === undefined) {
        platformObj = new classLoaderCons(thread);
        (<any> platformObj)['java/lang/ClassLoader/parent'] = null;
        (<any> platformObj)['java/lang/ClassLoader/doppioPlatform'] = true;
        (<any> classLoaderCons).$doppioPlatformClassLoader = platformObj;
      }
      return platformObj;
    }

    public static 'packageTable(Ljava/lang/ClassLoader;)Ljava/util/Map;'(thread: JVMThread, loader: JVMTypes.java_lang_ClassLoader): JVMTypes.java_util_Map {
      return (<any> loader)['java/lang/ClassLoader/packages'];
    }

    public static 'packageOwner(Ljava/lang/Package;)Ljava/lang/ClassLoader;'(thread: JVMThread, pkg: JVMTypes.java_lang_Package): JVMTypes.java_lang_ClassLoader {
      return (<any> pkg)['java/lang/Package/loader'];
    }

  }

  class java_lang_DoppioSystem {
    public static 'loggerCaller()Ljava/lang/Class;'(thread: JVMThread): JVMTypes.java_lang_Class {
      const caller = moduleCaller(thread, 'Ljava/lang/System;', 'Ljava/lang/DoppioSystem;');
      if (!caller) {
        thread.throwNewException('Ljava/lang/IllegalCallerException;', 'No caller for System.getLogger');
        return null;
      }
      return caller.getClassObject(thread);
    }
  }

  // Fun Note: The bootstrap classloader object is represented by null.
  class java_lang_ClassLoader {

    public static 'defineClass0(Ljava/lang/String;[BIILjava/security/ProtectionDomain;)Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_ClassLoader, arg0: JVMTypes.java_lang_String, arg1: JVMTypes.JVMArray<number>, arg2: number, arg3: number, arg4: JVMTypes.java_security_ProtectionDomain): JVMTypes.java_lang_Class {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
      // Satisfy TypeScript return type.
      return null;
    }

    public static 'defineClass1(Ljava/lang/String;[BIILjava/security/ProtectionDomain;Ljava/lang/String;)Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_ClassLoader, name: JVMTypes.java_lang_String, bytes: JVMTypes.JVMArray<number>, offset: number, len: number, pd: JVMTypes.java_security_ProtectionDomain, source: JVMTypes.java_lang_String): void {
      var loader = util.getLoader(thread, javaThis),
        type = name === null ? null : util.int_classname(name.toString());
      // Definition loads the hierarchy, but does not recursively verify code.
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      loader.defineClass(thread, type, util.byteArray2Buffer(bytes.array, offset, len), pd, cls => {
        if (cls !== null) thread.asyncReturn(cls.getClassObject(thread));
      });
    }

    public static 'defineClass2(Ljava/lang/String;Ljava/nio/ByteBuffer;IILjava/security/ProtectionDomain;Ljava/lang/String;)Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_ClassLoader, name: JVMTypes.java_lang_String, b: JVMTypes.java_nio_ByteBuffer, off: number, len: number, pd: JVMTypes.java_security_ProtectionDomain, source: JVMTypes.java_lang_String): JVMTypes.java_lang_Class {
      if (b === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return null;
      }

      var limit = (<any> b)['java/nio/Buffer/limit'];
      if (off < 0 || len < 0 || off > limit - len) {
        thread.throwNewException('Ljava/lang/IndexOutOfBoundsException;', '');
        return null;
      }

      var bytes: Buffer,
        heapBacking = (<any> b)['java/nio/ByteBuffer/hb'];
      if (heapBacking !== null && heapBacking !== undefined) {
        var baseOffset = (<any> b)['java/nio/ByteBuffer/offset'] || 0;
        bytes = util.byteArray2Buffer(heapBacking.array, baseOffset + off, len);
      } else {
        var address = (<any> b)['java/nio/Buffer/address'];
        if (address === null || address === undefined) {
          thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'ByteBuffer has no accessible backing storage.');
          return null;
        }

        var heap = thread.getJVM().getHeap(),
          start = address.toNumber() + off,
          byteArray: number[] = new Array(len);
        for (var i = 0; i < len; i++) {
          byteArray[i] = heap.get_signed_byte(start + i);
        }
        bytes = util.byteArray2Buffer(byteArray, 0, len);
      }

      var loader = util.getLoader(thread, javaThis),
        type = name === null ? null : util.int_classname(name.toString());
      // A verifier may be loading this class as metadata for its superclass.
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      loader.defineClass(thread, type, bytes, pd, cls => {
        if (cls !== null) thread.asyncReturn(cls.getClassObject(thread));
      });
    }

    public static 'resolveClass0(Ljava/lang/Class;)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_ClassLoader, cls: JVMTypes.java_lang_Class): void {
      var loader = util.getLoader(thread, javaThis);
      if (cls.$cls.isResolved()) {
        return;
      }
      // Ensure that this class is resolved.
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      cls.$cls.resolve(thread, (cdata: ClassData) => {
        if (cdata !== null) {
          thread.asyncReturn();
        }
        // Else: An exception occurred.
      }, true);
    }

    public static 'findBootstrapClass(Ljava/lang/String;)Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_ClassLoader, name: JVMTypes.java_lang_String): void {
      var type = util.int_classname(name.toString());
      // This returns null in OpenJDK7, but actually can throw an exception
      // in OpenJDK6.
      // TODO: Fix currently incorrect behavior for our JDK. Should return null, not throw an exception on failure.
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      thread.getBsCl().loadClass(thread, type, (cls) => {
        if (cls instanceof ReferenceClassData) {
          cls.resolveHierarchy(thread, linked => {
            if (linked !== null) thread.asyncReturn(linked.getClassObject(thread));
          }, true);
        } else if (cls !== null) thread.asyncReturn(cls.getClassObject(thread));
      }, true);
    }

    public static 'findLoadedClass0(Ljava/lang/String;)Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_ClassLoader, name: JVMTypes.java_lang_String): JVMTypes.java_lang_Class {
      var loader = util.getLoader(thread, javaThis),
        type = util.int_classname(name.toString()),
        // Return JavaClassObject if loaded, or null otherwise.
        cls = loader.getLoadedClass(type);
      if (cls != null) {
        return cls.getClassObject(thread);
      } else {
        return null;
      }
    }

    public static 'retrieveDirectives()Ljava/lang/AssertionStatusDirectives;'(thread: JVMThread): void {
      let jvm = thread.getJVM(), bsCl = thread.getBsCl();
      thread.import('Ljava/lang/AssertionStatusDirectives;', (asd: typeof JVMTypes.java_lang_AssertionStatusDirectives) => {
        let directives = new asd();
        let enabledAssertions = jvm.getEnabledAssertions();
        // The classes for which assertions are to be enabled or disabled.
        let classes: string[] = [],
          // A parallel array to classes, indicating whether each class
          // is to have assertions enabled or disabled.
          classEnabled: number[] = [],
          // The package-trees for which assertions are to be enabled or disabled.
          packages: string[] = [],
          // A parallel array to packages, indicating whether each
          // package-tree is to have assertions enabled or disabled.
          packageEnabled: number[] = [],
          deflt: boolean = false,
          processAssertions = (enabled: number) => {
            return (name: string): void => {
              let dotIndex = name.indexOf('...');
              if (dotIndex === -1) {
                classes.push(name);
                classEnabled.push(enabled);
              } else {
                packages.push(name.slice(0, dotIndex));
                packageEnabled.push(enabled);
              }
            };
          };

        jvm.getDisabledAssertions().forEach(processAssertions(0));

        if (typeof(enabledAssertions) === 'boolean') {
          deflt = <boolean> enabledAssertions;
        } else if (Array.isArray(enabledAssertions)) {
          enabledAssertions.forEach(processAssertions(1));
        } else {
          return thread.throwNewException('Ljava/lang/InternalError;', `Expected enableAssertions option to be a boolean or an array of strings.`);
        }

        directives['java/lang/AssertionStatusDirectives/classes'] = util.newArrayFromData<JVMTypes.java_lang_String>(thread, bsCl, '[Ljava/lang/String;', classes.map((cls) => util.initString(bsCl, cls)));
        directives['java/lang/AssertionStatusDirectives/classEnabled'] = util.newArrayFromData<number>(thread, bsCl, '[Z', classEnabled);
        directives['java/lang/AssertionStatusDirectives/packages'] = util.newArrayFromData<JVMTypes.java_lang_String>(thread, bsCl, '[Ljava/lang/String;', packages.map((pkg) => util.initString(bsCl, pkg)));
        directives['java/lang/AssertionStatusDirectives/packageEnabled'] = util.newArrayFromData<number>(thread, bsCl, '[Z', packageEnabled);
        directives['java/lang/AssertionStatusDirectives/deflt'] = (<boolean> enabledAssertions) ? 1 : 0;

        thread.asyncReturn(directives);
      });
    }

  }

  class java_lang_Compiler {

    public static 'initialize()V'(thread: JVMThread): void {
      // NOP.
    }

    public static 'registerNatives()V'(thread: JVMThread): void {
      // NOP.
    }

    public static 'compileClass(Ljava/lang/Class;)Z'(thread: JVMThread, arg0: JVMTypes.java_lang_Class): number {
      // Return false: No compiler available.
      return 0;
    }

    public static 'compileClasses(Ljava/lang/String;)Z'(thread: JVMThread, arg0: JVMTypes.java_lang_String): number {
      // Return false: No compiler available.
      return 0;
    }

    public static 'command(Ljava/lang/Object;)Ljava/lang/Object;'(thread: JVMThread, arg0: JVMTypes.java_lang_Object): JVMTypes.java_lang_Object {
      // Return null; no compiler available.
      return null;
    }

    // NOP'd.
    public static 'enable()V'(thread: JVMThread): void {}
    public static 'disable()V'(thread: JVMThread): void {}

  }

  // Used for converting between numerical representations.
  var conversionBuffer = new Buffer(8);

  class java_lang_Double {

    public static 'doubleToRawLongBits(D)J'(thread: JVMThread, num: number): Long {
      conversionBuffer.writeDoubleLE(num, 0);
      return Long.fromBits(conversionBuffer.readUInt32LE(0), conversionBuffer.readUInt32LE(4));
    }

    public static 'longBitsToDouble(J)D'(thread: JVMThread, num: Long): number {
      conversionBuffer.writeInt32LE(num.getLowBits(), 0);
      conversionBuffer.writeInt32LE(num.getHighBits(), 4);
      return conversionBuffer.readDoubleLE(0);
    }

  }

  class java_lang_Float {

    public static 'floatToRawIntBits(F)I'(thread: JVMThread, num: number): number {
      conversionBuffer.writeFloatLE(num, 0);
      return conversionBuffer.readInt32LE(0);
    }

    public static 'intBitsToFloat(I)F'(thread: JVMThread, num: number): number {
      conversionBuffer.writeInt32LE(num, 0);
      return conversionBuffer.readFloatLE(0);
    }

  }

  class java_lang_Object {

    public static 'getClass()Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Object): JVMTypes.java_lang_Class {
      return javaThis.getClass().getClassObject(thread);
    }

    public static 'hashCode()I'(thread: JVMThread, javaThis: JVMTypes.java_lang_Object): number {
      return javaThis.ref;
    }

    public static 'clone()Ljava/lang/Object;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Object): JVMTypes.java_lang_Object {
      var cls = javaThis.getClass();
      if (cls.getInternalName()[0] === '[') {
        // Array clone. It's always a shallow clone.
        return (<JVMTypes.JVMArray<any>> javaThis).slice(0);
      } else {
        var clonedObj = util.newObjectFromClass<JVMTypes.java_lang_Object>(thread, <ReferenceClassData<JVMTypes.java_lang_Object>> javaThis.getClass());
        Object.keys(javaThis).forEach((fieldName: string) => {
          (<any> clonedObj)[fieldName] = (<any> javaThis)[fieldName];
        });
        return clonedObj;
      }
    }

    public static 'notify()V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Object): void {
      debug("TE(notify): on lock *" + javaThis.ref);
      javaThis.getMonitor().notify(thread);
    }

    public static 'notifyAll()V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Object): void {
      debug("TE(notifyAll): on lock *" + javaThis.ref);
      javaThis.getMonitor().notifyAll(thread);
    }

    public static 'wait(J)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Object, timeout: Long): void {
      debug("TE(wait): on lock *" + javaThis.ref);
      const monitor = javaThis.getMonitor();
      if (monitor.getOwner() === thread && thread.isInterrupted()) {
        thread.setInterrupted(false);
        thread.throwNewException('Ljava/lang/InterruptedException;', 'wait interrupted');
        return;
      }
      monitor.wait(thread, (fromTimer: boolean) => {
        thread.asyncReturn();
      }, timeout);
    }

  }

  class java_lang_Package {

    public static 'getSystemPackage0(Ljava/lang/String;)Ljava/lang/String;'(thread: JVMThread, pkgNameObj: JVMTypes.java_lang_String): JVMTypes.java_lang_String {
      var pkgName = pkgNameObj.toString();
      // Slice off ending /
      pkgName = pkgName.slice(0, pkgName.length - 1);
      let pkgs = thread.getBsCl().getPackages();
      for (let i = 0; i < pkgs.length; i++) {
        if (pkgs[i][0] === pkgName) {
          // XXX: Ignore secondary load locations.
          return util.initString(thread.getBsCl(), pkgs[i][1][0]);
        }
      }
      // Could not find package.
      return null;
    }

    public static 'getSystemPackages0()[Ljava/lang/String;'(thread: JVMThread): JVMTypes.JVMArray<JVMTypes.java_lang_String> {
      var pkgNames = thread.getBsCl().getPackages();
      // Note: We add / to end of package name, since it appears that is what OpenJDK expects.
      return util.newArrayFromData<JVMTypes.java_lang_String>(thread, thread.getBsCl(), '[Ljava/lang/String;', pkgNames.map((pkgName) => util.initString(thread.getBsCl(), pkgName[0] + "/")));
    }
  }

  class java_lang_ProcessEnvironment {

    public static 'environ()[[B'(thread: JVMThread): JVMTypes.JVMArray<JVMTypes.JVMArray<number>> {
      var envArr = util.newArray<JVMTypes.JVMArray<number>>(thread, thread.getBsCl(), '[[B', 0),
        env = process.env, key: string, v: string, bArr: JVMTypes.JVMArray<number>;
      // convert to an array of strings of the form [key, value, key, value ...]
      for (key in env) {
        v = env[key];
        bArr = util.newArray<number>(thread, thread.getBsCl(), '[B', 0);
        bArr.array = util.bytestr2Array(key);
        envArr.array.push(bArr);
        bArr = util.newArray<number>(thread, thread.getBsCl(), '[B', 0);
        bArr.array = util.bytestr2Array(v);
        envArr.array.push(bArr);
      }
      return envArr;
    }

  }

  class java_lang_reflect_Array {

    public static 'getLength(Ljava/lang/Object;)I'(thread: JVMThread, arr: JVMTypes.JVMArray<JVMTypes.java_lang_Object>): number {
      if (isNotNull(thread, arr) && verifyArray(thread, arr)) {
        return arr.array.length;
      }
    }

    public static 'get(Ljava/lang/Object;I)Ljava/lang/Object;'(thread: JVMThread, arr: JVMTypes.JVMArray<any>, idx: number): any {
      var val = arrayGet(thread, arr, idx);
      if (val != null) {
        var component = arr.getClass().getComponentClass();
        if (util.is_primitive_type(component.getInternalName())) {
          // Box primitive values.
          return (<PrimitiveClassData> component).createWrapperObject(thread, val);
        }
      }
      return val;
    }

    public static 'getBoolean(Ljava/lang/Object;I)Z'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number): number {
      return arrayGetPrimitive(thread, arg0, arg1, 'Z');
    }

    public static 'getByte(Ljava/lang/Object;I)B'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number): number {
      return arrayGetPrimitive(thread, arg0, arg1, 'B');
    }

    public static 'getChar(Ljava/lang/Object;I)C'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number): number {
      return arrayGetPrimitive(thread, arg0, arg1, 'C');
    }

    public static 'getShort(Ljava/lang/Object;I)S'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number): number {
      return arrayGetPrimitive(thread, arg0, arg1, 'S');
    }

    public static 'getInt(Ljava/lang/Object;I)I'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number): number {
      return arrayGetPrimitive(thread, arg0, arg1, 'I');
    }

    public static 'getLong(Ljava/lang/Object;I)J'(thread: JVMThread, arg0: JVMTypes.JVMArray<Long>, arg1: number): Long {
      return arrayGetPrimitive(thread, arg0, arg1, 'J');
    }

    public static 'getFloat(Ljava/lang/Object;I)F'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number): number {
      return arrayGetPrimitive(thread, arg0, arg1, 'F');
    }

    public static 'getDouble(Ljava/lang/Object;I)D'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number): number {
      return arrayGetPrimitive(thread, arg0, arg1, 'D');
    }

    public static 'set(Ljava/lang/Object;ILjava/lang/Object;)V'(thread: JVMThread, arr: JVMTypes.JVMArray<any>, idx: number, val: JVMTypes.java_lang_Object): void {
      var ccls: ClassData,
        sourceType: string;
      if (!isNotNull(thread, arr) || !verifyArray(thread, arr)) {
        return;
      }
      if (idx < 0 || idx >= arr.array.length) {
        thread.throwNewException('Ljava/lang/ArrayIndexOutOfBoundsException;', 'Tried to write to an illegal index in an array.');
        return;
      }
      ccls = arr.getClass().getComponentClass();
      if (ccls instanceof PrimitiveClassData) {
        if (val === null) {
          thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'argument type mismatch');
          return;
        }
        switch (val.getClass().getInternalName()) {
          case 'Ljava/lang/Boolean;':
            sourceType = 'Z';
            break;
          case 'Ljava/lang/Byte;':
            sourceType = 'B';
            break;
          case 'Ljava/lang/Character;':
            sourceType = 'C';
            break;
          case 'Ljava/lang/Short;':
            sourceType = 'S';
            break;
          case 'Ljava/lang/Integer;':
            sourceType = 'I';
            break;
          case 'Ljava/lang/Long;':
            sourceType = 'J';
            break;
          case 'Ljava/lang/Float;':
            sourceType = 'F';
            break;
          case 'Ljava/lang/Double;':
            sourceType = 'D';
            break;
          default:
            thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'argument type mismatch');
            return;
        }
        arraySetPrimitive(thread, arr, idx, (<any> val).unbox(), sourceType);
      } else if (val === null || val.getClass().isSubclass(ccls)) {
        arr.array[idx] = val;
      } else {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'argument type mismatch');
      }
    }

    public static 'setBoolean(Ljava/lang/Object;IZ)V'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number, arg2: number): void {
      arraySetPrimitive(thread, arg0, arg1, arg2, 'Z');
    }

    public static 'setByte(Ljava/lang/Object;IB)V'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number, arg2: number): void {
      arraySetPrimitive(thread, arg0, arg1, arg2, 'B');
    }

    public static 'setChar(Ljava/lang/Object;IC)V'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number, arg2: number): void {
      arraySetPrimitive(thread, arg0, arg1, arg2, 'C');
    }

    public static 'setShort(Ljava/lang/Object;IS)V'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number, arg2: number): void {
      arraySetPrimitive(thread, arg0, arg1, arg2, 'S');
    }

    public static 'setInt(Ljava/lang/Object;II)V'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number, arg2: number): void {
      arraySetPrimitive(thread, arg0, arg1, arg2, 'I');
    }

    public static 'setLong(Ljava/lang/Object;IJ)V'(thread: JVMThread, arg0: JVMTypes.JVMArray<Long>, arg1: number, arg2: Long): void {
      arraySetPrimitive(thread, arg0, arg1, arg2, 'J');
    }

    public static 'setFloat(Ljava/lang/Object;IF)V'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number, arg2: number): void {
      arraySetPrimitive(thread, arg0, arg1, arg2, 'F');
    }

    public static 'setDouble(Ljava/lang/Object;ID)V'(thread: JVMThread, arg0: JVMTypes.JVMArray<number>, arg1: number, arg2: number): void {
      arraySetPrimitive(thread, arg0, arg1, arg2, 'D');
    }

    public static 'newArray(Ljava/lang/Class;I)Ljava/lang/Object;'(thread: JVMThread, cls: JVMTypes.java_lang_Class, len: number): JVMTypes.JVMArray<any> {
      if (cls.$cls instanceof ReferenceClassData ? cls.$cls.isHidden() :
          cls.$cls instanceof ArrayClassData && cls.$cls.hasHiddenComponent()) {
        if (len < 0) {
          thread.throwNewException('Ljava/lang/NegativeArraySizeException;', String(len));
          return null;
        }
        var array = cls.$cls.getLoader().getHiddenArrayClass(cls.$cls);
        if (array.tryToResolve()) return util.newArrayFromClass(thread, array, len);
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        array.resolve(thread, resolved => {
          if (resolved !== null) thread.asyncReturn(util.newArrayFromClass(thread, array, len));
        });
        return null;
      }
      return util.newArray<any>(thread, cls.$cls.getLoader(), `[${cls.$cls.getInternalName()}`, len);
    }

    public static 'multiNewArray(Ljava/lang/Class;[I)Ljava/lang/Object;'(thread: JVMThread, jco: JVMTypes.java_lang_Class, lens: JVMTypes.JVMArray<number>): JVMTypes.JVMArray<any> {
      if (jco.$cls instanceof ReferenceClassData ? jco.$cls.isHidden() :
          jco.$cls instanceof ArrayClassData && jco.$cls.hasHiddenComponent()) {
        for (var i = 0; i < lens.array.length; i++) {
          if (lens.array[i] < 0) {
            thread.throwNewException('Ljava/lang/NegativeArraySizeException;', String(lens.array[i]));
            return null;
          }
        }
        var mirrors: ArrayClassData<any>[] = [], component = jco.$cls;
        for (var rank = 0; rank < lens.array.length; rank++) {
          var array = component.getLoader().getHiddenArrayClass(component);
          if (!array.tryToResolve()) {
            thread.throwNewException('Ljava/lang/InternalError;', 'Hidden array component metadata unavailable');
            return null;
          }
          mirrors.push(array);
          component = array;
        }
        var allocate = (depth: number): JVMTypes.JVMArray<any> => {
          var result = util.newArrayFromClass(thread, mirrors[lens.array.length - depth - 1], lens.array[depth]);
          if (depth + 1 < lens.array.length) {
            for (var index = 0; index < result.array.length; index++) result.array[index] = allocate(depth + 1);
          }
          return result;
        };
        return allocate(0);
      }
      var typeStr = (new Array(lens.array.length + 1)).join('[') + jco.$cls.getInternalName();
      if (jco.$cls.isInitialized(thread)) {
        return util.multiNewArray<any>(thread, jco.$cls.getLoader(), typeStr, lens.array);
      } else {
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        jco.$cls.initialize(thread, (cls) => {
          thread.asyncReturn(util.multiNewArray<any>(thread, jco.$cls.getLoader(), typeStr, lens.array));
        });
      }
    }

  }

  class java_lang_reflect_Proxy {

    public static 'defineClass0(Ljava/lang/ClassLoader;Ljava/lang/String;[BII)Ljava/lang/Class;'(thread: JVMThread, cl: JVMTypes.java_lang_ClassLoader, name: JVMTypes.java_lang_String, bytes: JVMTypes.JVMArray<number>, offset: number, len: number): void {
      var loader = util.getLoader(thread, cl), type = name === null ? null : util.int_classname(name.toString());
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      loader.defineClass(thread, type, util.byteArray2Buffer(bytes.array, offset, len), null, cls => {
        if (cls !== null) thread.asyncReturn(cls.getClassObject(thread));
      });
    }

  }

  class java_lang_reflect_Field {
    public static 'getTypeAnnotationBytes0()[B'(thread: JVMThread, javaThis: JVMTypes.java_lang_reflect_Field): JVMTypes.JVMArray<number> {
      var clazz = javaThis['java/lang/reflect/Field/clazz'],
        slot = javaThis['java/lang/reflect/Field/slot'];
      if (clazz === null || slot < 0) {
        return null;
      }

      var field = (<ReferenceClassData<JVMTypes.java_lang_Object>> clazz.$cls).getFieldFromSlot(slot),
        typeAnnotations = <attributes.RuntimeVisibleTypeAnnotations> field.getAttribute('RuntimeVisibleTypeAnnotations');
      return typeAnnotations === null ? null : byteArrayFromBuffer(thread, typeAnnotations.rawBytes);
    }
  }

  class java_lang_reflect_Executable {
    public static 'getTypeAnnotationBytes0()[B'(thread: JVMThread, javaThis: JVMTypes.java_lang_reflect_Executable): JVMTypes.JVMArray<number> {
      var executable = <any> javaThis,
        clazz: JVMTypes.java_lang_Class = null,
        slot: number = -1,
        method: Method,
        typeAnnotations: attributes.RuntimeVisibleTypeAnnotations;

      if (executable['java/lang/reflect/Method/clazz'] !== undefined) {
        clazz = executable['java/lang/reflect/Method/clazz'];
        slot = executable['java/lang/reflect/Method/slot'];
      } else if (executable['java/lang/reflect/Constructor/clazz'] !== undefined) {
        clazz = executable['java/lang/reflect/Constructor/clazz'];
        slot = executable['java/lang/reflect/Constructor/slot'];
      }

      if (clazz === null || slot < 0) {
        return null;
      }

      method = (<ReferenceClassData<JVMTypes.java_lang_Object>> clazz.$cls).getMethodFromSlot(slot);
      typeAnnotations = <attributes.RuntimeVisibleTypeAnnotations> method.getAttribute('RuntimeVisibleTypeAnnotations');
      if (typeAnnotations === null) {
        return null;
      }

      return byteArrayFromBuffer(thread, typeAnnotations.rawBytes);
    }

    public static 'getParameters0()[Ljava/lang/reflect/Parameter;'(thread: JVMThread, javaThis: JVMTypes.java_lang_reflect_Executable): any {
      var executable = <any> javaThis,
        clazz: JVMTypes.java_lang_Class = null,
        slot: number = -1,
        method: Method,
        methodParameters: attributes.MethodParameters,
        i: number;

      if (executable['java/lang/reflect/Method/clazz'] !== undefined) {
        clazz = executable['java/lang/reflect/Method/clazz'];
        slot = executable['java/lang/reflect/Method/slot'];
      } else if (executable['java/lang/reflect/Constructor/clazz'] !== undefined) {
        clazz = executable['java/lang/reflect/Constructor/clazz'];
        slot = executable['java/lang/reflect/Constructor/slot'];
      }

      if (clazz === null || slot < 0) {
        return null;
      }

      method = (<ReferenceClassData<JVMTypes.java_lang_Object>> clazz.$cls).getMethodFromSlot(slot);
      methodParameters = <attributes.MethodParameters> method.getAttribute('MethodParameters');
      if (methodParameters === null) {
        return null;
      }

      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      thread.getBsCl().initializeClass(thread, 'Ljava/lang/reflect/Parameter;', (parameterCls: ReferenceClassData<JVMTypes.java_lang_reflect_Parameter>) => {
        var parameterCons = parameterCls.getConstructor(thread),
          rv = util.newArray<JVMTypes.java_lang_reflect_Parameter>(thread, thread.getBsCl(), '[Ljava/lang/reflect/Parameter;', methodParameters.parameters.length);
        for (i = 0; i < methodParameters.parameters.length; i++) {
          var info = methodParameters.parameters[i],
            parameter = new parameterCons(thread);
          parameter['java/lang/reflect/Parameter/name'] = info.name === null ? null : util.initString(thread.getBsCl(), info.name);
          parameter['java/lang/reflect/Parameter/modifiers'] = info.accessFlags;
          parameter['java/lang/reflect/Parameter/executable'] = javaThis;
          parameter['java/lang/reflect/Parameter/index'] = i;
          rv.array[i] = parameter;
        }
        thread.asyncReturn(rv);
      });
    }
  }

  class java_lang_Runtime {

    public static 'availableProcessors()I'(thread: JVMThread, javaThis: JVMTypes.java_lang_Runtime): number {
      return 1;
    }

    public static 'freeMemory()J'(thread: JVMThread, javaThis: JVMTypes.java_lang_Runtime): Long {
      return Long.MAX_VALUE;
    }

    public static 'totalMemory()J'(thread: JVMThread, javaThis: JVMTypes.java_lang_Runtime): Long {
      return Long.MAX_VALUE;
    }

    /**
     * Returns the maximum amount of memory that the Java Virtual Machine will
     * attempt to use, in bytes, as a Long. If there is no inherent limit then the
     * value Long.MAX_VALUE will be returned.
     *
     * Currently returns Long.MAX_VALUE because unlike other JVMs Doppio has no
     * hard limit on the heap size.
     */
    public static 'maxMemory()J'(thread: JVMThread, javaThis: JVMTypes.java_lang_Runtime): Long {
      return Long.MAX_VALUE;
    }

    /**
     * No universal way of forcing browser to GC, so we yield in hopes
     * that the browser will use it as an opportunity to GC.
     */
    public static 'gc()V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Runtime): void {
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      setImmediate(() => {
        thread.asyncReturn();
      });
    }

    public static 'runFinalization0()V'(thread: JVMThread): void {
      // Doppio does not maintain a separate finalizer queue to drain here.
      // Treat this as the same best-effort no-op used by modern JVMs when
      // there is no pending finalization work.
    }

    public static 'traceInstructions(Z)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Runtime, arg0: number): void {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
    }

    public static 'traceMethodCalls(Z)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Runtime, arg0: number): void {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
    }

  }

  class java_lang_SecurityManager {

    public static 'getClassContext()[Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_SecurityManager): JVMTypes.JVMArray<JVMTypes.java_lang_Class> {
      // return an array of classes for each method on the stack
      // starting with the current method and going up the call chain
      return util.newArrayFromData<JVMTypes.java_lang_Class>(thread, thread.getBsCl(), '[Ljava/lang/Class;', thread.getStackTrace().map((item) => item.method.cls.getClassObject(thread)));;
    }

    public static 'currentClassLoader0()Ljava/lang/ClassLoader;'(thread: JVMThread, javaThis: JVMTypes.java_lang_SecurityManager): JVMTypes.java_lang_ClassLoader {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
      // Satisfy TypeScript return type.
      return null;
    }

    public static 'classDepth(Ljava/lang/String;)I'(thread: JVMThread, javaThis: JVMTypes.java_lang_SecurityManager, arg0: JVMTypes.java_lang_SecurityManager): number {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
      // Satisfy TypeScript return type.
      return 0;
    }

    public static 'classLoaderDepth0()I'(thread: JVMThread, javaThis: JVMTypes.java_lang_SecurityManager): number {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
      // Satisfy TypeScript return type.
      return 0;
    }

    public static 'currentLoadedClass0()Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_SecurityManager): JVMTypes.java_lang_Class {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
      // Satisfy TypeScript return type.
      return null;
    }

  }

  class java_lang_Shutdown {

    public static 'halt0(I)V'(thread: JVMThread, status: number): void {
      thread.getJVM().halt(status);
    }

    public static 'runAllFinalizers()V'(thread: JVMThread): void {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
    }

  }

  class java_lang_StrictMath {

    public static 'sin(D)D'(thread: JVMThread, d_val: number): number {
      return Math.sin(d_val);
    }

    public static 'cos(D)D'(thread: JVMThread, d_val: number): number {
      return Math.cos(d_val);
    }

    public static 'tan(D)D'(thread: JVMThread, d_val: number): number {
      return Math.tan(d_val);
    }

    public static 'asin(D)D'(thread: JVMThread, d_val: number): number {
      return Math.asin(d_val);
    }

    public static 'acos(D)D'(thread: JVMThread, d_val: number): number {
      return Math.acos(d_val);
    }

    public static 'atan(D)D'(thread: JVMThread, d_val: number): number {
      return Math.atan(d_val);
    }

    public static 'exp(D)D'(thread: JVMThread, d_val: number): number {
      return Math.exp(d_val);
    }

    public static 'log(D)D'(thread: JVMThread, d_val: number): number {
      return Math.log(d_val);
    }

    public static 'log10(D)D'(thread: JVMThread, d_val: number): number {
      return (<any> Math).log10(d_val);
    }

    public static 'sqrt(D)D'(thread: JVMThread, d_val: number): number {
      return Math.sqrt(d_val);
    }

    public static 'cbrt(D)D'(thread: JVMThread, d_val: number): number {
      return (<any> Math).cbrt(d_val);
    }

    public static 'IEEEremainder(DD)D'(thread: JVMThread, x: number, y: number): number {
      // Purge off exception values.
      if (x == Number.NEGATIVE_INFINITY || !(x < Number.POSITIVE_INFINITY)
          || y == 0 || y != y)
        return Number.NaN;

      var TWO_1023 = 8.98846567431158e307; // Long bits 0x7fe0000000000000L.

      var negative = x < 0;
      x = Math.abs(x);
      y = Math.abs(y);
      if (x == y || x == 0)
        return 0 * x; // Get correct sign.

      // Achieve x < 2y, then take first shot at remainder.
      if (y < TWO_1023)
        x %= y + y;

      // Now adjust x to get correct precision.
      if (y < 4 / TWO_1023) {
        if (x + x > y) {
          x -= y;
          if (x + x >= y)
            x -= y;
        }
      } else {
        y *= 0.5;
        if (x > y) {
          x -= y;
          if (x >= y)
            x -= y;
        }
      }
      return negative ? -x : x;
    }

    public static 'atan2(DD)D'(thread: JVMThread, y: number, x: number): number {
      return Math.atan2(y, x);
    }

    public static 'pow(DD)D'(thread: JVMThread, base: number, exp: number): number {
      return Math.pow(base, exp);
    }

    public static 'sinh(D)D'(thread: JVMThread, d_val: number): number {
      return (<any> Math).sinh(d_val);
    }

    public static 'cosh(D)D'(thread: JVMThread, d_val: number): number {
      return (<any> Math).cosh(d_val);
    }

    public static 'tanh(D)D'(thread: JVMThread, d_val: number): number {
      return (<any> Math).tanh(d_val);
    }

    public static 'hypot(DD)D'(thread: JVMThread, arg0: number, arg1: number): number {
      return (<any> Math).hypot(arg0, arg1);
    }

    public static 'expm1(D)D'(thread: JVMThread, d_val: number): number {
      return (<any> Math).expm1(d_val);
    }

    public static 'log1p(D)D'(thread: JVMThread, d_val: number): number {
      return (<any> Math).log1p(d_val);
    }

  }

  class java_lang_StackWalker {

    public static 'getCallerClass()Ljava/lang/Class;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Object): JVMTypes.java_lang_Class {
      if ((<any> javaThis)['java/lang/StackWalker/retainClassRef'] === 0) {
        thread.throwNewException('Ljava/lang/UnsupportedOperationException;', 'This StackWalker does not retain class references');
        return;
      }
      var stack = thread.getStackTrace(),
        skippedImmediateCaller = false;
      for (var i = stack.length - 1; i >= 0; i--) {
        var method = stack[i].method,
          cls = method.cls,
          internalName = cls.getInternalName();
        if (internalName.indexOf('Ljava/lang/StackWalker;') === 0 || internalName.indexOf('Ljava/lang/StackWalker$') === 0) {
          continue;
        }
        if (method.isHidden() || internalName.indexOf('$$Lambda$') !== -1) {
          continue;
        }
        if (internalName.indexOf('Ljava/lang/reflect/') === 0 ||
            internalName.indexOf('Lsun/reflect/') === 0 ||
            internalName.indexOf('Ljdk/internal/reflect/') === 0) {
          continue;
        }
        if (!skippedImmediateCaller) {
          skippedImmediateCaller = true;
          continue;
        }
        return cls.getClassObject(thread);
      }
      thread.throwNewException('Ljava/lang/IllegalCallerException;', 'no caller frame');
      return;
    }

    public static 'getStackFrames()[Ljava/lang/StackWalker$StackFrame;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Object): void {
      var bsCl = thread.getBsCl(),
        retainClassRef = (<any> javaThis)['java/lang/StackWalker/retainClassRef'] !== 0,
        showHiddenFrames = (<any> javaThis)['java/lang/StackWalker/showHiddenFrames'] !== 0,
        showReflectFrames = (<any> javaThis)['java/lang/StackWalker/showReflectFrames'] !== 0;
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      bsCl.initializeClass(thread, 'Ljava/lang/StackWalker$StackFrameImpl;', (frameCls: ReferenceClassData<JVMTypes.java_lang_Object>) => {
        if (frameCls === null) {
          return;
        }
        bsCl.resolveClass(thread, '[Ljava/lang/StackWalker$StackFrame;', (arrayCls: ArrayClassData<JVMTypes.java_lang_Object>) => {
          if (arrayCls === null) {
            return;
          }
          var stack = thread.getStackTrace(),
            frames: JVMTypes.java_lang_Object[] = [];
          for (var i = stack.length - 1; i >= 0; i--) {
            var sf = stack[i],
              method = sf.method,
              cls = method.cls,
              internalName = cls.getInternalName();
            if (internalName.indexOf('Ljava/lang/StackWalker;') === 0 || internalName.indexOf('Ljava/lang/StackWalker$') === 0) {
              continue;
            }
            if (!showHiddenFrames && (method.isHidden() || internalName.indexOf('$$Lambda$') !== -1)) {
              continue;
            }
            if (!showReflectFrames &&
                (internalName.indexOf('Ljava/lang/reflect/') === 0 ||
                 internalName.indexOf('Lsun/reflect/') === 0 ||
                 internalName.indexOf('Ljdk/internal/reflect/') === 0)) {
              continue;
            }

            var sourceFile: string = null,
              lineNumber = -1,
              frame = util.newObjectFromClass<JVMTypes.java_lang_Object>(thread, frameCls);
            if (method.accessFlags.isNative()) {
              sourceFile = 'Native Method';
            } else {
              var srcAttr = <attributes.SourceFile> cls.getAttribute('SourceFile'),
                code = method.getCodeAttribute(),
                table = code !== null ? <attributes.LineNumberTable> code.getAttribute('LineNumberTable') : null;
              sourceFile = srcAttr !== null ? srcAttr.filename : null;
              lineNumber = table !== null ? table.getLineNumber(sf.pc) : -1;
            }
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/dropMethodInfo'] =
              (<any> javaThis)['java/lang/StackWalker/dropMethodInfo'];
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/retainClassRef'] = retainClassRef ? 1 : 0;
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/className'] = util.initString(bsCl, util.ext_classname(internalName));
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/methodName'] = util.initString(bsCl, method.name != null ? method.name : 'unknown');
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/declaringClass'] = cls.getClassObject(thread);
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/descriptor'] = util.initString(bsCl, method.rawDescriptor);
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/byteCodeIndex'] = sf.pc;
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/fileName'] = sourceFile !== null ? util.initString(bsCl, sourceFile) : null;
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/lineNumber'] = lineNumber;
            (<any> frame)['java/lang/StackWalker$StackFrameImpl/nativeMethod'] = method.accessFlags.isNative() ? 1 : 0;
            frames.push(frame);
          }
          thread.asyncReturn(util.newArrayFromDataWithClass<JVMTypes.java_lang_Object>(thread, arrayCls, frames));
        });
      });
    }

  }

  class java_lang_ProcessHandle_CurrentProcessHandle {
    public static 'currentPid0()J'(thread: JVMThread): Long {
      return Long.fromNumber(typeof process !== 'undefined' && process.pid !== undefined ? process.pid : 1);
    }

    public static 'parentPid0()J'(thread: JVMThread): Long {
      return Long.fromNumber(typeof process !== 'undefined' && (<any> process).ppid !== undefined ? (<any> process).ppid : 0);
    }
  }

  class java_lang_ProcessHandle_CurrentProcessInfo {
    public static 'currentCommand0()Ljava/lang/String;'(thread: JVMThread): JVMTypes.java_lang_String {
      var bsCl = thread.getBsCl(),
        command = typeof process !== 'undefined' && process.argv !== undefined && process.argv.length > 0 ? process.argv[0] : 'doppio';
      return util.initString(bsCl, command);
    }

    public static 'currentCommandLine0()Ljava/lang/String;'(thread: JVMThread): JVMTypes.java_lang_String {
      var bsCl = thread.getBsCl(),
        commandLine = typeof process !== 'undefined' && process.argv !== undefined && process.argv.length > 0 ? process.argv.join(' ') : 'doppio';
      return util.initString(bsCl, commandLine);
    }

    public static 'currentArguments0()[Ljava/lang/String;'(thread: JVMThread): JVMTypes.JVMArray<JVMTypes.java_lang_String> {
      var bsCl = thread.getBsCl(),
        args = typeof process !== 'undefined' && process.argv !== undefined ? process.argv.slice(2) : [];
      return util.newArrayFromData<JVMTypes.java_lang_String>(thread, bsCl, '[Ljava/lang/String;', args.map((arg: string) => util.initString(bsCl, arg)));
    }

    public static 'currentStartMillis0()J'(thread: JVMThread): Long {
      var startMillis = Date.now();
      if (typeof process !== 'undefined' && (<any> process).uptime !== undefined) {
        startMillis -= (<any> process).uptime() * 1000;
      }
      return Long.fromNumber(Math.max(1, Math.floor(startMillis)));
    }

    public static 'currentTotalCpuNanos0()J'(thread: JVMThread): Long {
      var totalMicros = 1;
      if (typeof process !== 'undefined' && (<any> process).cpuUsage !== undefined) {
        var usage = (<any> process).cpuUsage();
        totalMicros = usage.user + usage.system;
      }
      return Long.fromNumber(Math.max(1, Math.floor(totalMicros * 1000)));
    }
  }

  class java_lang_StackTraceElement {

    public static 'initStackTraceElements([Ljava/lang/StackTraceElement;Ljava/lang/Throwable;)V'(thread: JVMThread, elements: JVMTypes.JVMArray<JVMTypes.java_lang_StackTraceElement>, throwable: JVMTypes.java_lang_Throwable): void {
      var backtrace = (<any> throwable)['java/lang/Throwable/backtrace'],
        frames = getThrowableBacktraceFrames(throwable);
      if (backtrace !== null && backtrace !== undefined && backtrace.array !== undefined) {
        for (var i = 0; i < elements.array.length; i++) {
          elements.array[i] = frames[i];
        }
      } else {
        for (var j = 0; j < elements.array.length; j++) {
          writeStackTraceElement(thread, elements.array[j], frames[j]);
        }
      }
    }

  }

  class java_lang_String {

    public static 'intern()Ljava/lang/String;'(thread: JVMThread, javaThis: JVMTypes.java_lang_String): JVMTypes.java_lang_String {
      return thread.getJVM().internString(javaThis.toString(), javaThis);
    }

  }

  class java_lang_System {

    public static 'setIn0(Ljava/io/InputStream;)V'(thread: JVMThread, stream: JVMTypes.java_io_InputStream): void {
      var sys = util.getStaticFields<typeof JVMTypes.java_lang_System>(thread, thread.getBsCl(), 'Ljava/lang/System;');
      sys['java/lang/System/in'] = stream;
    }

    public static 'setOut0(Ljava/io/PrintStream;)V'(thread: JVMThread, stream: JVMTypes.java_io_PrintStream): void {
      var sys = util.getStaticFields<typeof JVMTypes.java_lang_System>(thread, thread.getBsCl(), 'Ljava/lang/System;');
      sys['java/lang/System/out'] = stream;
    }

    public static 'setErr0(Ljava/io/PrintStream;)V'(thread: JVMThread, stream: JVMTypes.java_io_PrintStream): void {
      var sys = util.getStaticFields<typeof JVMTypes.java_lang_System>(thread, thread.getBsCl(), 'Ljava/lang/System;');
      sys['java/lang/System/err'] = stream;
    }

    public static 'currentTimeMillis()J'(thread: JVMThread): Long {
      return Long.fromNumber((new Date).getTime());
    }

    /**
     * @todo Use performance.now() if available.
     */
    public static 'nanoTime()J'(thread: JVMThread): Long {
      return Long.fromNumber((new Date).getTime()).multiply(Long.fromNumber(1000000));
    }

    public static 'arraycopy(Ljava/lang/Object;ILjava/lang/Object;II)V'(thread: JVMThread, src: JVMTypes.JVMArray<any>, srcPos: number, dest: JVMTypes.JVMArray<any>, destPos: number, length: number): void {
      // Needs to be checked *even if length is 0*.
      if ((src == null) || (dest == null)) {
        thread.throwNewException('Ljava/lang/NullPointerException;', 'Cannot copy to/from a null array.');
      }
      // Can't do this on non-array types. Need to check before I check bounds below, or else I'll get an exception.
      else if (!(src.getClass() instanceof ArrayClassData) || !(dest.getClass() instanceof ArrayClassData)) {
        thread.throwNewException('Ljava/lang/ArrayStoreException;', 'src and dest arguments must be of array type.');
      }
      // Also needs to be checked *even if length is 0*.
      else if (srcPos < 0 || (srcPos + length) > src.array.length || destPos < 0 || (destPos + length) > dest.array.length || length < 0) {
        // System.arraycopy requires IndexOutOfBoundsException, but Java throws an array variant of the exception in practice.
        thread.throwNewException('Ljava/lang/ArrayIndexOutOfBoundsException;', 'Tried to write to an illegal index in an array.');
      } else {
        var srcClass = src.getClass(), destClass = dest.getClass();
        if (srcClass.isCastable(destClass)) {
          // Fast path. arraycopyNoCheck preserves the Java overlap semantics
          // when src and dest are the same array.
          util.arraycopyNoCheck(src, srcPos, dest, destPos, length);
        } else {
          // Slow path
          // Absolutely cannot do this when two different primitive types, or a primitive type and a reference type.
          var srcCompCls = src.getClass().getComponentClass(),
            destCompCls = dest.getClass().getComponentClass();
          if ((srcCompCls instanceof PrimitiveClassData) || (destCompCls instanceof PrimitiveClassData)) {
            thread.throwNewException('Ljava/lang/ArrayStoreException;', 'If calling arraycopy with a primitive array, both src and dest must be of the same primitive type.');
          } else {
            // Must be two reference types.
            util.arraycopyCheck(thread, src, srcPos, dest, destPos, length);
          }
        }
      }
    }

    public static 'identityHashCode(Ljava/lang/Object;)I'(thread: JVMThread, x: JVMTypes.java_lang_Object): number {
      if (x != null && x.ref != null) {
        return x.ref;
      }
      return 0;
    }

    public static 'initProperties(Ljava/util/Properties;)Ljava/util/Properties;'(thread: JVMThread, props: JVMTypes.java_util_Properties): void {
      var jvm = thread.getJVM(),
        properties = jvm.getSystemPropertyNames();
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      util.asyncForEach(properties, (propertyName: string, nextItem: (err?: JVMTypes.java_lang_Throwable) => void) => {
        var propertyVal = jvm.getSystemProperty(propertyName);
        props["setProperty(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/Object;"](thread, [jvm.internString(propertyName), jvm.internString(propertyVal)], nextItem);
      }, (err?: JVMTypes.java_lang_Throwable) => {
        if (err) {
          thread.throwException(err);
        } else {
          thread.asyncReturn(props);
        }
      });
    }

    public static 'mapLibraryName(Ljava/lang/String;)Ljava/lang/String;'(thread: JVMThread, arg0: JVMTypes.java_lang_String): JVMTypes.java_lang_String {
      if (arg0 === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return null;
      }

      const name = arg0.toString();
      let mappedName: string;
      if (process.platform === 'win32') {
        mappedName = `${name}.dll`;
      } else if (process.platform === 'darwin') {
        mappedName = `lib${name}.dylib`;
      } else {
        mappedName = `lib${name}.so`;
      }
      return util.initString(thread.getBsCl(), mappedName);
    }

  }

  class java_lang_Thread {
    public static 'threadId0()J'(thread: JVMThread, self: JVMTypes.java_lang_Thread): Long {
      const id = (<any>self)['java/lang/Thread/tid'];
      return id == null ? Long.fromNumber(self.$thread.getRef()) : id;
    }

    public static 'currentThread()Ljava/lang/Thread;'(thread: JVMThread): JVMTypes.java_lang_Thread {
      return thread.getJVMObject();
    }

    public static 'yield()V'(thread: JVMThread): void {
      // Force the thread scheduler to pick another thread by waiting for a short
      // amount of time.
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      setImmediate(() => {
        thread.setStatus(ThreadStatus.RUNNABLE);
        thread.asyncReturn();
      });
    }

    public static 'sleep(J)V'(thread: JVMThread, millis: Long): void {
      thread.sleep(millis);
    }

    public static 'start0()V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread): void {
      javaThis['run()V'](javaThis.$thread, null);
    }

    public static 'setNativeName(Ljava/lang/String;)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread, name: JVMTypes.java_lang_String): void {
      // NOP. No need to do anything.
    }

    public static 'isInterrupted(Z)Z'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread, clearFlag: number): boolean {
      var isInterrupted = javaThis.$thread.isInterrupted();
      if (clearFlag) {
        javaThis.$thread.setInterrupted(false);
      }
      return isInterrupted;
    }

    public static 'isAlive()Z'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread): boolean {
      var state = javaThis.$thread.getStatus();
      return state !== ThreadStatus.TERMINATED && state !== ThreadStatus.NEW;
    }

    public static 'countStackFrames()I'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread): number {
      return javaThis.$thread.getStackTrace().length;
    }

    public static 'holdsLock(Ljava/lang/Object;)Z'(thread: JVMThread, obj: JVMTypes.java_lang_Object): boolean {
      var mon = obj.getMonitor();
      return mon.getOwner() === thread;
    }

    public static 'dumpThreads([Ljava/lang/Thread;)[[Ljava/lang/StackTraceElement;'(thread: JVMThread, arg0: JVMTypes.JVMArray<JVMTypes.java_lang_Thread>): JVMTypes.JVMArray<JVMTypes.JVMArray<JVMTypes.java_lang_StackTraceElement>> {
      var bsCl = thread.getBsCl(),
        stackTraceElementCls = <ReferenceClassData<JVMTypes.java_lang_StackTraceElement>> bsCl.getInitializedClass(thread, 'Ljava/lang/StackTraceElement;'),
        stacks: JVMTypes.JVMArray<JVMTypes.java_lang_StackTraceElement>[] = [];
      for (var i = 0; i < arg0.array.length; i++) {
        var javaThread = arg0.array[i],
          frames: any[] = [],
          elements: JVMTypes.java_lang_StackTraceElement[] = [];
        if (javaThread === null || javaThread.$thread === null || javaThread.$thread.getStatus() === ThreadStatus.TERMINATED || javaThread.$thread.getStatus() === ThreadStatus.NEW) {
          stacks.push(util.newArrayFromData<JVMTypes.java_lang_StackTraceElement>(thread, bsCl, '[Ljava/lang/StackTraceElement;', []));
          continue;
        }
        frames = javaThread.$thread.getStackTrace();
        for (var j = 0; j < frames.length; j++) {
          if (frames[j].method.isHidden()) {
            continue;
          }
          var element = util.newObjectFromClass<JVMTypes.java_lang_StackTraceElement>(thread, stackTraceElementCls);
          writeStackTraceElement(thread, element, frames[j]);
          elements.push(element);
        }
        stacks.push(util.newArrayFromData<JVMTypes.java_lang_StackTraceElement>(thread, bsCl, '[Ljava/lang/StackTraceElement;', elements));
      }
      return util.newArrayFromData<JVMTypes.JVMArray<JVMTypes.java_lang_StackTraceElement>>(thread, bsCl, '[[Ljava/lang/StackTraceElement;', stacks);
    }

    public static 'getThreads()[Ljava/lang/Thread;'(thread: JVMThread): JVMTypes.JVMArray<JVMTypes.java_lang_Thread> {
      return util.newArrayFromData<JVMTypes.java_lang_Thread>(thread, thread.getBsCl(), '[Ljava/lang/Thread;', thread.getThreadPool().getThreads().map((thread: JVMThread) => thread.getJVMObject()));
    }

    public static 'setPriority0(I)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread, arg0: number): void {
      // Thread.setPriority has already range-checked the request and stored
      // the tentative value. A virtual thread always uses NORM_PRIORITY.
      if (javaThis.getClass() === thread.getBsCl().getLoadedClass('Ljava/lang/Thread$DoppioVirtual;')) {
        javaThis['java/lang/Thread/priority'] = 5;
      }
      javaThis.$thread.signalPriorityChange();
    }

    public static 'stop0(Ljava/lang/Object;)V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread, arg0: JVMTypes.java_lang_Object): void {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
    }

    public static 'suspend0()V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread): void {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
    }

    public static 'resume0()V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread): void {
      thread.throwNewException('Ljava/lang/UnsatisfiedLinkError;', 'Native method not implemented.');
    }

    /**
     * Interrupts this thread.
     *
     * Unless the current thread is interrupting itself, which is always
     * permitted, the checkAccess method of this thread is invoked, which may
     * cause a SecurityException to be thrown.
     *
     * - If this thread is blocked in an invocation of the Object.wait(),
     *   wait(long), or Object.wait(long,int) methods of the Object class, or of
     *   the join(), join(long), join(long,int), sleep(long), or sleep(long,int),
     *   methods of this class, then its interrupt status will be cleared and it
     *   will receive an InterruptedException.
     *
     * - If this thread is blocked in an I/O operation upon an
     *   java.nio.channels.InterruptibleChannel then the channel will be closed,
     *   the thread's interrupt status will be set, and the thread will receive a
     *   java.nio.channels.ClosedByInterruptException.
     *
     * - If this thread is blocked in a java.nio.channels.Selector then the
     *   thread's interrupt status will be set and it will return immediately from
     *   the selection operation, possibly with a non-zero value, just as if the
     *   selector's java.nio.channels.Selector.wakeup() method were invoked.
     *
     * - If none of the previous conditions hold then this thread's interrupt
     *   status will be set.
     *
     * Interrupting a thread that is not alive need not have any effect.
     */
    public static 'interrupt0()V'(thread: JVMThread, javaThis: JVMTypes.java_lang_Thread): void {
      function throwInterruptedException() {
        javaThis.$thread.throwNewException('Ljava/lang/InterruptedException;', 'interrupt0 called');
      }

      var nativeThreadObj = javaThis.$thread;
      // See if we have access to modify this thread.
      javaThis['checkAccess()V'](thread, null, (e?: JVMTypes.java_lang_Throwable) => {
        if (e) {
          // SecurityException. Rethrow it.
          thread.throwException(e);
        } else {
          // Check if thread is alive.
          var status = nativeThreadObj.getStatus();
          switch (status) {
            case ThreadStatus.NEW:
            case ThreadStatus.TERMINATED:
              // Thread is not alive. NOP.
              return thread.asyncReturn();
            case ThreadStatus.WAITING:
            case ThreadStatus.TIMED_WAITING:
              // Object.wait (including Thread.join) restores the complete
              // recursive monitor count before delivering the exception.
              nativeThreadObj.setInterrupted(false);
              nativeThreadObj.getMonitorBlock().unwait(nativeThreadObj, false, true, throwInterruptedException);
              break;
            case ThreadStatus.PARKED:
              // Publish the flag before resuming the parked native frame.
              nativeThreadObj.setInterrupted(true);
              thread.getJVM().getParker().completelyUnpark(nativeThreadObj);
              break;
            case ThreadStatus.ASYNC_WAITING:
              // A live timer, not a method name on an unrelated suspended
              // frame, identifies an interruptible sleep.
              if (nativeThreadObj.cancelSleep()) {
                nativeThreadObj.setInterrupted(false);
                throwInterruptedException();
              } else {
                nativeThreadObj.setInterrupted(true);
              }
              break;
            default:
              // Ordinary monitor entry and reentry after notification remain
              // queued. Neither may advance without owning the lock.
              nativeThreadObj.setInterrupted(true);
              break;
          }
          thread.asyncReturn();
        }
      });
    }

  }

  class java_lang_Throwable {

    /**
     * NOTE: Integer is only there to distinguish this function from non-native fillInStackTrace()V.
     */
    public static 'fillInStackTrace(I)Ljava/lang/Throwable;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Throwable, dummy: number): JVMTypes.java_lang_Throwable {
      var frames: any[] = [],
        cstack = thread.getStackTrace(),
        i: number;
      /**
       * OK, so we need to toss the following stack frames:
       * - The stack frame for this method.
       * - If we're still constructing the throwable object, we need to toss any
       *   stack frames involved in constructing the throwable. But if we're not,
       *   then there's no other frames we should cut.
       */
      cstack.pop(); // The stack frame for this method.
      // Bytecode methods involved in constructing the throwable. We assume that
      // there are no native methods involved in the mix other than this one.
      while (cstack.length > 0 &&
        !cstack[cstack.length - 1].method.accessFlags.isNative() &&
        cstack[cstack.length - 1].locals[0] === javaThis) {
        cstack.pop();
      }

      // Construct the stack such that the method on top of the stack is at index
      // 0.
      for (i = cstack.length - 1; i >= 0; i--) {
        var sf = cstack[i];
        // Java 8: Ignore 'Hidden' methods. These are involved in constructing
        // Lambdas, and shouldn't be use-visible.
        if (sf.method.isHidden()) {
          continue;
        }
        frames.push({ method: sf.method, pc: sf.pc });
      }
      (<any> javaThis)['java/lang/Throwable/backtrace'] = { frames: frames };
      (<any> javaThis)['java/lang/Throwable/depth'] = frames.length;
      return javaThis;
    }

    public static 'getStackTraceDepth()I'(thread: JVMThread, javaThis: JVMTypes.java_lang_Throwable): number {
      // 'backtrace' is typed as an Object so JVMs have flexibility in what to store there.
      // We store either a lazy frame list or, for older objects, the materialized array.
      return getThrowableBacktraceFrames(javaThis).length;
    }

    public static 'getStackTraceElement(I)Ljava/lang/StackTraceElement;'(thread: JVMThread, javaThis: JVMTypes.java_lang_Throwable, depth: number): JVMTypes.java_lang_StackTraceElement {
      var backtrace = (<any> javaThis)['java/lang/Throwable/backtrace'],
        frames = getThrowableBacktraceFrames(javaThis);
      if (backtrace !== null && backtrace !== undefined && backtrace.array !== undefined) {
        return frames[depth];
      }
      var stackTraceElementCls = <ReferenceClassData<JVMTypes.java_lang_StackTraceElement>> thread.getBsCl().getInitializedClass(thread, 'Ljava/lang/StackTraceElement;'),
        element = util.newObjectFromClass<JVMTypes.java_lang_StackTraceElement>(thread, stackTraceElementCls);
      writeStackTraceElement(thread, element, frames[depth]);
      return element;
    }

  }

  /**
   * Misc. MemberName-specific constants, enum'd so they get inlined.
   */
  enum MemberNameConstants {
    /* Bit masks for FLAGS for particular types */
    IS_METHOD           = 0x00010000, // method (not constructor)
    IS_CONSTRUCTOR      = 0x00020000, // constructor
    IS_FIELD            = 0x00040000, // field
    IS_TYPE             = 0x00080000, // nested type
    CALLER_SENSITIVE    = 0x00100000, // @CallerSensitive annotation detected
    /* Passed in in matchFlags argument of MHN.getMembers */
    SEARCH_SUPERCLASSES = 0x00100000,
    SEARCH_INTERFACES   = 0x00200000,
    /* Number of bits to shift over the reference kind into the MN's flags. */
    REFERENCE_KIND_SHIFT = 24,
    /* Mask to extract member type. */
    ALL_KINDS = (IS_METHOD | IS_CONSTRUCTOR | IS_FIELD | IS_TYPE)
  }

  /**
   * Given a MemberName object and a reflective field/method/constructor,
   * initializes the member name:
   * - name: Name of the field/method.
   * - clazz: Referenced class that contains the method.
   * - flags: Encodes the reference type of the member and the member's access flags.
   * - type: String encoding of the type (method descriptor, or class name of field type in descriptor form)
   * - vmtarget: Contains the VM-specific pointer to the member (in our case, a Method or Field object)
   * (set clazz, updates flags, sets vmtarget).
   */
  function initializeMemberName(thread: JVMThread, mn: JVMTypes.java_lang_invoke_MemberName, ref: AbstractMethodField) {
    var flags = mn['java/lang/invoke/MemberName/flags'],
      type = mn['java/lang/invoke/MemberName/type'],
      name = mn['java/lang/invoke/MemberName/name'],
      refKind: number,
      existingRefKind = flags >>> MemberNameConstants.REFERENCE_KIND_SHIFT,
      targetRefKind: number;

    // Determine the reference type.
    if (ref instanceof Method) {
      flags = MemberNameConstants.IS_METHOD;
      if (ref.cls.accessFlags.isInterface()) {
        refKind = MethodHandleReferenceKind.INVOKEINTERFACE;
      } else if (ref.accessFlags.isStatic()) {
        refKind = MethodHandleReferenceKind.INVOKESTATIC;
      } else if (ref.name[0] === '<') {
        flags = MemberNameConstants.IS_CONSTRUCTOR;
        refKind = MethodHandleReferenceKind.INVOKESPECIAL;
      } else {
        refKind = MethodHandleReferenceKind.INVOKEVIRTUAL;
      }
      targetRefKind = existingRefKind ? existingRefKind : refKind;
      mn.vmtarget = ref.getVMTargetBridgeMethod(thread, targetRefKind);
      if (targetRefKind === MethodHandleReferenceKind.INVOKEINTERFACE ||
        targetRefKind === MethodHandleReferenceKind.INVOKEVIRTUAL) {
        mn.vmindex = ref.cls.getVMIndexForMethod(ref);
      } else {
        mn.vmindex = -1;
      }
      flags |= (targetRefKind << MemberNameConstants.REFERENCE_KIND_SHIFT) | methodFlags(ref);
    } else {
      flags = MemberNameConstants.IS_FIELD;
      // Assume a GET.
      if (ref.accessFlags.isStatic()) {
        refKind = MethodHandleReferenceKind.GETSTATIC;
      } else {
        refKind = MethodHandleReferenceKind.GETFIELD;
      }
      mn.vmindex = ref.cls.getVMIndexForField(<Field> ref);
      flags |= (refKind << MemberNameConstants.REFERENCE_KIND_SHIFT) | ref.accessFlags.getRawByte();
    }
    // Initialize type if we need to.
    if (type === null) {
      type = thread.getJVM().internString(ref.rawDescriptor);
    }
    // Initialize name if we need to.
    if (name === null) {
      name = thread.getJVM().internString(ref.name);
    }
    mn['java/lang/invoke/MemberName/clazz'] = ref.cls.getClassObject(thread);
    mn['java/lang/invoke/MemberName/flags'] = flags;
    mn['java/lang/invoke/MemberName/type'] = type;
    mn['java/lang/invoke/MemberName/name'] = name;
  }

  /**
   * Returns the MemberName flags for the given method.
   */
  function methodFlags(method: Method): number {
    // Keep MethodHandleInfo consistent with reflection. Only generated
    // bridges without a class-file declaration need the runtime flags.
    var flags = method.declaredAccessFlags === undefined ? method.accessFlags.getRawByte() :
      method.declaredAccessFlags;
    if (method.isCallerSensitive()) {
      flags |= MemberNameConstants.CALLER_SENSITIVE;
    }
    return flags;
  }

  class java_lang_invoke_MethodHandles {
    public static callDoppioHelper(
      thread: JVMThread,
      signature: string,
      args: any[]
    ): void {
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      thread.getBsCl().initializeClass(thread, 'Ljava/lang/invoke/DoppioMethodHandles;', (cdata: ReferenceClassData<JVMTypes.java_lang_Object>) => {
        if (cdata === null) {
          thread.throwNewException('Ljava/lang/NoClassDefFoundError;', 'java.lang.invoke.DoppioMethodHandles');
          return;
        }
        (<any> cdata.getConstructor(thread))[signature](thread, args, (e?: JVMTypes.java_lang_Throwable, rv?: any) => {
          if (e) {
            thread.throwException(e);
          } else {
            thread.asyncReturn(rv);
          }
        });
      });
    }

    public static 'privateLookupIn(Ljava/lang/Class;Ljava/lang/invoke/MethodHandles$Lookup;)Ljava/lang/invoke/MethodHandles$Lookup;'(
      thread: JVMThread,
      targetClass: JVMTypes.java_lang_Class,
      callerLookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup
    ): JVMTypes.java_lang_invoke_MethodHandles$Lookup {
      var targetClassData: ClassData,
        callerModes: number,
        lookupClass: ReferenceClassData<JVMTypes.java_lang_Object>,
        lookupCons: any,
        rv: JVMTypes.java_lang_invoke_MethodHandles$Lookup;

      if (targetClass === null || callerLookup === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return;
      }

      targetClassData = targetClass.$cls;
      if (targetClassData instanceof PrimitiveClassData || targetClassData instanceof ArrayClassData) {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'target class is not a reference class');
        return;
      }

      callerModes = callerLookup['java/lang/invoke/MethodHandles$Lookup/allowedModes'];
      if (callerModes !== -1 && (callerModes & 0x0002) === 0) {
        thread.throwNewException('Ljava/lang/IllegalAccessException;', 'caller does not have private lookup access');
        return;
      }

      const layer = moduleGraph(thread.getBsCl());
      const origin = callerLookup['java/lang/invoke/MethodHandles$Lookup/lookupClass'];
      if (layer && callerModes !== -1 && (!origin || !moduleAccess(origin.$cls, targetClassData, true) ||
          (<any> callerLookup)[LOOKUP_MODERN_MODES] !== undefined &&
          !((<any> callerLookup)[LOOKUP_MODERN_MODES] & LOOKUP_MODULE))) {
        thread.throwNewException('Ljava/lang/IllegalAccessException;', 'Target package is not open to lookup class');
        return;
      }
      lookupClass = <ReferenceClassData<JVMTypes.java_lang_Object>> callerLookup.getClass();
      lookupCons = lookupClass.getConstructor(thread);
      rv = new lookupCons(thread);
      rv['java/lang/invoke/MethodHandles$Lookup/lookupClass'] = targetClass;
      rv['java/lang/invoke/MethodHandles$Lookup/allowedModes'] = 0x000f;
      const crossModule = layer && origin && layer.owner(origin.$cls) !== layer.owner(targetClassData);
      (<any> rv)[LOOKUP_MODERN_MODES] = crossModule ? 0x000f : 0x001f;
      if (crossModule) (<any> rv).doppioPreviousLookup = origin;
      return rv;
    }

    public static 'zero(Ljava/lang/Class;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      type: JVMTypes.java_lang_Class
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/zero(Ljava/lang/Class;)Ljava/lang/invoke/MethodHandle;',
        [type]
      );
    }

    public static 'empty(Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      type: JVMTypes.java_lang_invoke_MethodType
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/empty(Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;',
        [type]
      );
    }

    public static 'arrayLength(Ljava/lang/Class;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      arrayClass: JVMTypes.java_lang_Class
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/arrayLength(Ljava/lang/Class;)Ljava/lang/invoke/MethodHandle;',
        [arrayClass]
      );
    }

    public static 'arrayConstructor(Ljava/lang/Class;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      arrayClass: JVMTypes.java_lang_Class
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/arrayConstructor(Ljava/lang/Class;)Ljava/lang/invoke/MethodHandle;',
        [arrayClass]
      );
    }

    public static 'dropArgumentsToMatch(Ljava/lang/invoke/MethodHandle;ILjava/util/List;I)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      target: JVMTypes.java_lang_invoke_MethodHandle,
      skip: number,
      newTypes: JVMTypes.java_util_List,
      pos: number
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/dropArgumentsToMatch(Ljava/lang/invoke/MethodHandle;ILjava/util/List;I)Ljava/lang/invoke/MethodHandle;',
        [target, skip, newTypes, pos]
      );
    }

    public static 'dropReturn(Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      target: JVMTypes.java_lang_invoke_MethodHandle
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/dropReturn(Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [target]
      );
    }

    public static 'foldArguments(Ljava/lang/invoke/MethodHandle;ILjava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      target: JVMTypes.java_lang_invoke_MethodHandle,
      pos: number,
      combiner: JVMTypes.java_lang_invoke_MethodHandle
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/foldArguments(Ljava/lang/invoke/MethodHandle;ILjava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [target, pos, combiner]
      );
    }

    public static 'loop([[Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      clauses: JVMTypes.JVMArray<JVMTypes.JVMArray<JVMTypes.java_lang_invoke_MethodHandle>>
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/loop([[Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [clauses]
      );
    }

    public static 'whileLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      init: JVMTypes.java_lang_invoke_MethodHandle,
      pred: JVMTypes.java_lang_invoke_MethodHandle,
      body: JVMTypes.java_lang_invoke_MethodHandle
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/whileLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [init, pred, body]
      );
    }

    public static 'doWhileLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      init: JVMTypes.java_lang_invoke_MethodHandle,
      body: JVMTypes.java_lang_invoke_MethodHandle,
      pred: JVMTypes.java_lang_invoke_MethodHandle
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/doWhileLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [init, body, pred]
      );
    }

    public static 'countedLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      iterations: JVMTypes.java_lang_invoke_MethodHandle,
      init: JVMTypes.java_lang_invoke_MethodHandle,
      body: JVMTypes.java_lang_invoke_MethodHandle
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/countedLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [iterations, init, body]
      );
    }

    public static 'countedLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      start: JVMTypes.java_lang_invoke_MethodHandle,
      end: JVMTypes.java_lang_invoke_MethodHandle,
      init: JVMTypes.java_lang_invoke_MethodHandle,
      body: JVMTypes.java_lang_invoke_MethodHandle
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/countedLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [start, end, init, body]
      );
    }

    public static 'iteratedLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      iterator: JVMTypes.java_lang_invoke_MethodHandle,
      init: JVMTypes.java_lang_invoke_MethodHandle,
      body: JVMTypes.java_lang_invoke_MethodHandle
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/iteratedLoop(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [iterator, init, body]
      );
    }

    public static 'tryFinally(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      target: JVMTypes.java_lang_invoke_MethodHandle,
      cleanup: JVMTypes.java_lang_invoke_MethodHandle
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/tryFinally(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [target, cleanup]
      );
    }

    public static 'tableSwitch(Ljava/lang/invoke/MethodHandle;[Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      fallback: JVMTypes.java_lang_invoke_MethodHandle,
      targets: JVMTypes.java_lang_invoke_MethodHandle[]
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/tableSwitch(Ljava/lang/invoke/MethodHandle;[Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
        [fallback, targets]
      );
    }
  }

  var LOOKUP_PUBLIC = 0x0001,
    LOOKUP_PRIVATE = 0x0002,
    LOOKUP_PROTECTED = 0x0004,
    LOOKUP_PACKAGE = 0x0008,
    LOOKUP_MODULE = 0x0010,
    LOOKUP_UNCONDITIONAL = 0x0020,
    LOOKUP_ORIGINAL = 0x0040,
    LOOKUP_MODERN_MODES = 'java/lang/invoke/MethodHandles$Lookup/doppioModernModes';

  class java_lang_invoke_MethodHandles$Lookup {
    public static getAllowedModes(lookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup): number {
      var modes = lookup['java/lang/invoke/MethodHandles$Lookup/allowedModes'];
      return modes === -1 ? 0x000f : modes;
    }

    public static getModernModes(lookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup): number {
      var storedModes = (<any> lookup)[LOOKUP_MODERN_MODES],
        legacyModes: number;
      if (typeof storedModes === 'number') {
        return storedModes;
      }

      legacyModes = java_lang_invoke_MethodHandles$Lookup.getAllowedModes(lookup);
      if (java_lang_invoke_MethodHandles$Lookup.isPublicLookup(lookup, legacyModes)) {
        return LOOKUP_UNCONDITIONAL;
      }
      switch (legacyModes) {
        case 0x000f:
          return 0x005f;
        case 0x000b:
          return 0x001f;
        case 0x0009:
          return 0x0019;
        case LOOKUP_PUBLIC:
          return LOOKUP_PUBLIC | LOOKUP_MODULE;
        default:
          return legacyModes;
      }
    }

    private static isPublicLookup(lookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup, modes: number): boolean {
      var lookupClass = <JVMTypes.java_lang_Class> lookup['java/lang/invoke/MethodHandles$Lookup/lookupClass'];
      return modes === LOOKUP_PUBLIC &&
        lookupClass !== null &&
        lookupClass !== undefined &&
        lookupClass.$cls.getInternalName() === 'Ljava/lang/Object;';
    }

    public static 'previousLookupClass()Ljava/lang/Class;'(
      thread: JVMThread,
      javaThis: JVMTypes.java_lang_invoke_MethodHandles$Lookup
    ): JVMTypes.java_lang_Class {
      return (<any> javaThis).doppioPreviousLookup || null;
    }

    public static 'hasFullPrivilegeAccess()Z'(
      thread: JVMThread,
      javaThis: JVMTypes.java_lang_invoke_MethodHandles$Lookup
    ): number {
      var modes = java_lang_invoke_MethodHandles$Lookup.getModernModes(javaThis);
      return (modes & LOOKUP_PRIVATE) !== 0 &&
        (modes & LOOKUP_MODULE) !== 0 ? 1 : 0;
    }

    public static 'dropLookupMode(I)Ljava/lang/invoke/MethodHandles$Lookup;'(
      thread: JVMThread,
      javaThis: JVMTypes.java_lang_invoke_MethodHandles$Lookup,
      modeToDrop: number
    ): JVMTypes.java_lang_invoke_MethodHandles$Lookup {
      var legacyModes = java_lang_invoke_MethodHandles$Lookup.getAllowedModes(javaThis),
        modernModes = java_lang_invoke_MethodHandles$Lookup.getModernModes(javaThis),
        newModernModes: number,
        newLegacyModes: number,
        lookupClass: ReferenceClassData<JVMTypes.java_lang_Object>,
        lookupCons: any,
        rv: JVMTypes.java_lang_invoke_MethodHandles$Lookup;

      if (modeToDrop === 0 || (modeToDrop & (modeToDrop - 1)) !== 0 ||
          (modeToDrop & ~(0x0001 | 0x0002 | 0x0004 | 0x0008 | 0x0010 | 0x0020 | 0x0040)) !== 0) {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'mode is not a valid single lookup mode');
        return;
      }

      if (java_lang_invoke_MethodHandles$Lookup.isPublicLookup(javaThis, legacyModes)) {
        return javaThis;
      }

      switch (modeToDrop) {
        case LOOKUP_PUBLIC:
          newModernModes = 0;
          break;
        case LOOKUP_PRIVATE:
          newModernModes = modernModes &
            ~(LOOKUP_PRIVATE | LOOKUP_PROTECTED | LOOKUP_ORIGINAL);
          break;
        case LOOKUP_PROTECTED:
        case LOOKUP_UNCONDITIONAL:
        case LOOKUP_ORIGINAL:
          newModernModes = modernModes &
            ~(LOOKUP_PROTECTED | LOOKUP_UNCONDITIONAL | LOOKUP_ORIGINAL);
          break;
        case LOOKUP_PACKAGE:
          newModernModes = modernModes &
            ~(LOOKUP_PRIVATE | LOOKUP_PROTECTED | LOOKUP_PACKAGE |
              LOOKUP_UNCONDITIONAL | LOOKUP_ORIGINAL);
          break;
        case LOOKUP_MODULE:
          newModernModes = modernModes &
            ~(LOOKUP_PRIVATE | LOOKUP_PROTECTED | LOOKUP_PACKAGE | LOOKUP_MODULE |
              LOOKUP_UNCONDITIONAL | LOOKUP_ORIGINAL);
          break;
        default:
          thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'mode is not a valid lookup mode');
          return;
      }

      if (newModernModes === modernModes) {
        return javaThis;
      }

      newLegacyModes = newModernModes & 0x000f;
      lookupClass = <ReferenceClassData<JVMTypes.java_lang_Object>> javaThis.getClass();
      lookupCons = lookupClass.getConstructor(thread);
      rv = new lookupCons(thread);
      rv['java/lang/invoke/MethodHandles$Lookup/lookupClass'] = javaThis['java/lang/invoke/MethodHandles$Lookup/lookupClass'];
      rv['java/lang/invoke/MethodHandles$Lookup/allowedModes'] = newLegacyModes;
      (<any> rv)[LOOKUP_MODERN_MODES] = newModernModes;
      return rv;
    }
  }

  class java_lang_invoke_DoppioMethodHandles {
    public static 'filterArgumentBase(Ljava/lang/invoke/MethodHandle;ILjava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      target: JVMTypes.java_lang_invoke_MethodHandle,
      pos: number,
      filter: JVMTypes.java_lang_invoke_MethodHandle
    ): void {
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      thread.getBsCl().initializeClass(thread, 'Ljava/lang/invoke/MethodHandles;', (cdata: ReferenceClassData<JVMTypes.java_lang_Object>) => {
        if (cdata === null) return;
        // Call the untouched package-private Java 8 single-filter factory,
        // never the public filterArguments overlay (which would recurse).
        (<any> cdata.getConstructor(thread))[
          'java/lang/invoke/MethodHandles/filterArgument(Ljava/lang/invoke/MethodHandle;ILjava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'
        ](thread, [target, pos, filter], (e?: JVMTypes.java_lang_Throwable, rv?: JVMTypes.java_lang_invoke_MethodHandle) => {
          if (e) {
            thread.throwException(e);
          } else {
            thread.asyncReturn(rv);
          }
        });
      });
    }

    public static 'lookupModes(Ljava/lang/invoke/MethodHandles$Lookup;)I'(
      thread: JVMThread,
      lookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup
    ): number {
      return java_lang_invoke_MethodHandles$Lookup.getModernModes(lookup);
    }

    public static 'ensureInitialized0(Ljava/lang/Class;)V'(
      thread: JVMThread,
      targetClass: JVMTypes.java_lang_Class
    ): void {
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      targetClass.$cls.initialize(thread, (cdata: ClassData) => {
        if (cdata !== null) {
          thread.asyncReturn();
        }
      }, true);
    }

    public static 'defineClass(Ljava/lang/invoke/MethodHandles$Lookup;[B)Ljava/lang/Class;'(
      thread: JVMThread,
      lookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup,
      bytes: JVMTypes.JVMArray<number>
    ): void {
      var modes = java_lang_invoke_MethodHandles$Lookup.getAllowedModes(lookup);
      if ((modes & LOOKUP_PACKAGE) === 0) {
        thread.throwNewException('Ljava/lang/IllegalAccessException;', 'Lookup does not have PACKAGE access');
        return;
      }
      if (bytes === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return;
      }

      var lookupClassObject = <JVMTypes.java_lang_Class> lookup['java/lang/invoke/MethodHandles$Lookup/lookupClass'],
        lookupClass = <ReferenceClassData<JVMTypes.java_lang_Object>> lookupClassObject.$cls,
        loader = lookupClass.getLoader(),
        protectionDomain = lookupClass.getProtectionDomain(),
        classBytes = util.byteArray2Buffer(bytes.array, 0, bytes.array.length),
        parsedClass: ReferenceClassData<JVMTypes.java_lang_Object>;
      try {
        parsedClass = new ReferenceClassData<JVMTypes.java_lang_Object>(classBytes, protectionDomain, loader);
      } catch (e) {
        var parseError = <any> e,
          message = parseError && parseError.message ? parseError.message : String(parseError);
        thread.throwNewException(
          parseError instanceof ClassFileVersionError ?
            'Ljava/lang/UnsupportedClassVersionError;' : 'Ljava/lang/ClassFormatError;',
          message);
        return;
      }

      if ((parsedClass.accessFlags.getRawByte() & 0x8000) !== 0) {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'Cannot define a module descriptor');
        return;
      }
      if (parsedClass.getPackageName() !== lookupClass.getPackageName()) {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'Class is not in the lookup class package');
        return;
      }

      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      loader.defineParsedClass(thread, parsedClass, definedClass => {
        if (definedClass === null) return;
        // Named derivation has succeeded. A verification failure is retained on
        // that exact published class, not rolled back into a retryable name.
        definedClass.resolve(thread, resolvedClass => {
          if (resolvedClass !== null) thread.asyncReturn(definedClass.getClassObject(thread));
        }, false);
      });
    }
  }

  class java_lang_invoke_DoppioHiddenClasses {
    private static isHiddenFinalField(field: JVMTypes.java_lang_reflect_Field): boolean {
      var cls = <ReferenceClassData<JVMTypes.java_lang_Object>> field['java/lang/reflect/Field/clazz'].$cls;
      return cls.isHidden() && cls.getFieldFromSlot(field['java/lang/reflect/Field/slot']).accessFlags.isFinal();
    }

    public static 'defineHiddenClass0(Ljava/lang/invoke/MethodHandles$Lookup;[BLjava/lang/Object;Z[Ljava/lang/invoke/MethodHandles$Lookup$ClassOption;)Ljava/lang/invoke/MethodHandles$Lookup;'(
      thread: JVMThread, lookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup,
      bytes: JVMTypes.JVMArray<number>, classData: JVMTypes.java_lang_Object, initialize: boolean,
      options: JVMTypes.JVMArray<JVMTypes.java_lang_Object>
    ): void {
      if (lookup === null || bytes === null || options === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return;
      }
      var modes = java_lang_invoke_MethodHandles$Lookup.getModernModes(lookup);
      if ((modes & (LOOKUP_PRIVATE | LOOKUP_MODULE)) !== (LOOKUP_PRIVATE | LOOKUP_MODULE)) {
        thread.throwNewException('Ljava/lang/IllegalAccessException;', 'Lookup does not have full privilege access');
        return;
      }
      var nestmate = false, strong = false,
        optionClass = thread.getBsCl().getLoadedClass('Ljava/lang/invoke/MethodHandles$Lookup$ClassOption;');
      for (var i = 0; i < options.array.length; i++) {
        var option = options.array[i];
        if (option === null) {
          thread.throwNewException('Ljava/lang/NullPointerException;', '');
          return;
        }
        if (option.getClass() !== optionClass) {
          thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'Invalid hidden class option');
          return;
        }
        var name = (<JVMTypes.java_lang_String> (<any> option)['java/lang/Enum/name']).toString();
        if (name === 'NESTMATE' && !nestmate) nestmate = true;
        else if (name === 'STRONG' && !strong) strong = true;
        else {
          thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'Invalid or duplicate hidden class option');
          return;
        }
      }
      var lookupClass = <ReferenceClassData<JVMTypes.java_lang_Object>>
          (<JVMTypes.java_lang_Class> lookup['java/lang/invoke/MethodHandles$Lookup/lookupClass']).$cls,
        loader = lookupClass.getLoader(), candidate: ReferenceClassData<JVMTypes.java_lang_Object>;
      try {
        candidate = new ReferenceClassData<JVMTypes.java_lang_Object>(
          util.byteArray2Buffer(bytes.array, 0, bytes.array.length), lookupClass.getProtectionDomain(), loader);
      } catch (failure) {
        var parseError = <any> failure;
        thread.throwNewException(failure instanceof ClassFileVersionError ?
          'Ljava/lang/UnsupportedClassVersionError;' : 'Ljava/lang/ClassFormatError;',
          parseError && parseError.message ? parseError.message : String(parseError));
        return;
      }
      if ((candidate.accessFlags.getRawByte() & 0x8000) !== 0 ||
          candidate.getPackageName() !== lookupClass.getPackageName()) {
        thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'Class is not in the lookup class package');
        return;
      }
      candidate.markHidden('0x' + (++hiddenClassSequence).toString(16), classData, strong);
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      var define = () => loader.defineHiddenParsedClass(thread, candidate, linked => {
        if (linked === null) return;
        var complete = () => {
          var lookupMetadata = <ReferenceClassData<JVMTypes.java_lang_Object>> lookup.getClass(),
            result = <JVMTypes.java_lang_invoke_MethodHandles$Lookup> new (lookupMetadata.getConstructor(thread))(thread);
          // Never copy a trusted Lookup or select caller-controlled authority.
          result['java/lang/invoke/MethodHandles$Lookup/lookupClass'] = candidate.getClassObject(thread);
          result['java/lang/invoke/MethodHandles$Lookup/allowedModes'] = 0x000f;
          (<any> result)[LOOKUP_MODERN_MODES] = 0x005f;
          thread.asyncReturn(result);
        };
        if (initialize) candidate.initialize(thread, ready => { if (ready !== null) complete(); }, true);
        else complete();
      });
      if (nestmate) resolveNestHost(thread, lookupClass, host => {
        if (host !== null) { registerHiddenNestHost(candidate, host); define(); }
      });
      else { registerHiddenNestHost(candidate, candidate); define(); }
    }

    public static 'classData0(Ljava/lang/invoke/MethodHandles$Lookup;)Ljava/lang/Object;'(
      thread: JVMThread, lookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup
    ): void {
      if (lookup === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return;
      }
      if ((java_lang_invoke_MethodHandles$Lookup.getModernModes(lookup) & LOOKUP_ORIGINAL) === 0) {
        thread.throwNewException('Ljava/lang/IllegalAccessException;', 'Lookup does not have ORIGINAL access');
        return;
      }
      var cls = <ReferenceClassData<JVMTypes.java_lang_Object>>
        (<JVMTypes.java_lang_Class> lookup['java/lang/invoke/MethodHandles$Lookup/lookupClass']).$cls;
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      cls.initialize(thread, ready => {
        if (ready !== null) thread.asyncReturn(cls.getHiddenClassData());
      }, true);
    }

    public static 'checkFieldWritable(Ljava/lang/reflect/Field;)V'(
      thread: JVMThread, field: JVMTypes.java_lang_reflect_Field
    ): void {
      if (field === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return;
      }
      if (java_lang_invoke_DoppioHiddenClasses.isHiddenFinalField(field)) {
        thread.throwNewException('Ljava/lang/IllegalAccessException;', 'Hidden class final fields are not modifiable');
      }
    }

    public static 'unreflectSetterBase(Ljava/lang/invoke/MethodHandles$Lookup;Ljava/lang/reflect/Field;)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread, lookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup, field: JVMTypes.java_lang_reflect_Field
    ): void {
      if (lookup === null) {
        thread.throwNewException('Ljava/lang/NullPointerException;', '');
        return;
      }
      if (field === null || java_lang_invoke_DoppioHiddenClasses.isHiddenFinalField(field)) {
        java_lang_invoke_DoppioHiddenClasses['checkFieldWritable(Ljava/lang/reflect/Field;)V'](thread, field);
        return;
      }
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      (<any> lookup)['java/lang/invoke/MethodHandles$Lookup/doppioHiddenFinalBase$unreflectSetter(Ljava/lang/reflect/Field;)Ljava/lang/invoke/MethodHandle;'](
        thread, [field], (failure?: JVMTypes.java_lang_Throwable, result?: JVMTypes.java_lang_invoke_MethodHandle) => {
          if (failure) thread.throwException(failure);
          else thread.asyncReturn(result);
        });
    }

    public static 'canonicalName(Ljava/lang/Class;)Ljava/lang/String;'(
      thread: JVMThread, cls: JVMTypes.java_lang_Class
    ): JVMTypes.java_lang_String {
      if (cls.$cls instanceof ReferenceClassData && cls.$cls.isHidden()) return null;
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      (<any> cls)['java/lang/Class/doppioHiddenCanonicalNameBase()Ljava/lang/String;'](thread, [],
        (failure?: JVMTypes.java_lang_Throwable, result?: JVMTypes.java_lang_String) => {
          if (failure) thread.throwException(failure);
          else thread.asyncReturn(result);
        });
      return null;
    }
  }

  class java_lang_invoke_MethodHandleNatives {
    /**
     * I'm going by JAMVM's implementation of this method, which is very easy
     * to understand:
     * http://sourceforge.net/p/jamvm/code/ci/master/tree/src/classlib/openjdk/mh.c#l388
     *
     * The second argument is a Reflection object for the specified member,
     * which is either a Field, Method, or Constructor.
     *
     * We need to:
     * * Set "clazz" field to item's declaring class in the reflection object.
     * * Set "flags" field to items's flags, OR'd with its type (method/field/
     *   constructor), and OR'd with its reference kind shifted up by 24.
     * * Set "vmtarget" if relevant.
     * * Set "vmindex" if relevant.
     *
     * This method "resolves" the MemberName unambiguously using the provided
     * reflection object.
     *
     */
    public static 'init(Ljava/lang/invoke/MemberName;Ljava/lang/Object;)V'(thread: JVMThread, self: JVMTypes.java_lang_invoke_MemberName, ref: JVMTypes.java_lang_Object): void {
      var clazz: JVMTypes.java_lang_Class,
        clazzData: ReferenceClassData<JVMTypes.java_lang_Class>,
        flags: number,
        existingRefKind: number,
        targetRefKind: number,
        m: Method, f: Field;
      switch (ref.getClass().getInternalName()) {
        case "Ljava/lang/reflect/Method;":
          var methodObj = <JVMTypes.java_lang_reflect_Method> ref, refKind:  number;
          clazz = methodObj['java/lang/reflect/Method/clazz'];
          clazzData = (<ReferenceClassData<JVMTypes.java_lang_Class>> clazz.$cls);
          m = clazzData.getMethodFromSlot(methodObj['java/lang/reflect/Method/slot']);
          existingRefKind = self['java/lang/invoke/MemberName/flags'] >>> MemberNameConstants.REFERENCE_KIND_SHIFT;
          flags = methodFlags(m) | MemberNameConstants.IS_METHOD;
          if (m.accessFlags.isStatic()) {
            refKind = MethodHandleReferenceKind.INVOKESTATIC;
          } else if (clazzData.accessFlags.isInterface()) {
            refKind = MethodHandleReferenceKind.INVOKEINTERFACE;
          } else {
            refKind = MethodHandleReferenceKind.INVOKEVIRTUAL;
          }
          targetRefKind = existingRefKind ? existingRefKind : refKind;
          flags |= targetRefKind << MemberNameConstants.REFERENCE_KIND_SHIFT;

          self['java/lang/invoke/MemberName/clazz'] = clazz;
          self['java/lang/invoke/MemberName/flags'] = flags;
          self.vmtarget = m.getVMTargetBridgeMethod(thread, targetRefKind);
          // Only set vmindex for virtual dispatch.
          if (targetRefKind === MethodHandleReferenceKind.INVOKEVIRTUAL || targetRefKind === MethodHandleReferenceKind.INVOKEINTERFACE) {
            self.vmindex = clazzData.getVMIndexForMethod(m);
          } else {
            self.vmindex = -1;
          }
          break;
        case "Ljava/lang/reflect/Constructor;":
          var consObj = <JVMTypes.java_lang_reflect_Constructor> ref;
          clazz = consObj['java/lang/reflect/Constructor/clazz'];
          clazzData = (<ReferenceClassData<JVMTypes.java_lang_Class>> clazz.$cls);
          m = clazzData.getMethodFromSlot(consObj['java/lang/reflect/Constructor/slot']);
          refKind = MethodHandleReferenceKind.INVOKESPECIAL;
          flags = methodFlags(m) | MemberNameConstants.IS_CONSTRUCTOR | (refKind << MemberNameConstants.REFERENCE_KIND_SHIFT);
          self['java/lang/invoke/MemberName/clazz'] = clazz;
          self['java/lang/invoke/MemberName/flags'] = flags;
          self.vmtarget = m.getVMTargetBridgeMethod(thread, refKind);
          // vmindex not relevant; nonvirtual dispatch.
          break;
        case "Ljava/lang/reflect/Field;":
          var fieldObj = <JVMTypes.java_lang_reflect_Field> ref;
          clazz = fieldObj['java/lang/reflect/Field/clazz'];
          clazzData = (<ReferenceClassData<JVMTypes.java_lang_Class>> clazz.$cls);
          f = clazzData.getFieldFromSlot(fieldObj['java/lang/reflect/Field/slot']);
          flags = f.accessFlags.getRawByte() | MemberNameConstants.IS_FIELD;
          flags |= (f.accessFlags.isStatic() ? MethodHandleReferenceKind.GETSTATIC : MethodHandleReferenceKind.GETFIELD) << MemberNameConstants.REFERENCE_KIND_SHIFT;

          self['java/lang/invoke/MemberName/clazz'] = clazz;
          self['java/lang/invoke/MemberName/flags'] = flags;
          self.vmindex = clazzData.getVMIndexForField(f);
          // vmtarget not relevant.
          break;
        default:
          thread.throwNewException("Ljava/lang/InternalError;", "init: Invalid target.");
          break;
      }
    }

    public static 'getConstant(I)I'(thread: JVMThread, arg0: number): number {
      // I have no idea what the semantics are, but returning 0 disables some internal MH-related counting.
      return 0;
    }

    /**
     * I'm going by JAMVM's implementation of resolve:
     * http://sourceforge.net/p/jamvm/code/ci/master/tree/src/classlib/openjdk/mh.c#l1266
     * @todo It doesn't do anything with the lookupClass... is that for permission checks?
     *
     * Input: A MemberName object that already has a name, reference kind, and class set.
     * Uses that info to resolve a concrete method, and then updates the MemberName's flags,
     * sets "vmtarget", and sets "vmindex".
     */
    public static 'resolve(Ljava/lang/invoke/MemberName;Ljava/lang/Class;)Ljava/lang/invoke/MemberName;'(thread: JVMThread, memberName: JVMTypes.java_lang_invoke_MemberName, lookupClass: JVMTypes.java_lang_Class): JVMTypes.java_lang_invoke_MemberName {
      var type = memberName['java/lang/invoke/MemberName/type'],
        name = memberName['java/lang/invoke/MemberName/name'].toString(),
        clazz = <ReferenceClassData<JVMTypes.java_lang_Object>> memberName['java/lang/invoke/MemberName/clazz'].$cls,
        lookupCls = lookupClass !== null && lookupClass.$cls instanceof ReferenceClassData ?
          <ReferenceClassData<JVMTypes.java_lang_Object>> lookupClass.$cls : null,
        flags = memberName['java/lang/invoke/MemberName/flags'];

      if (clazz == null || name == null || type == null) {
        thread.throwNewException("Ljava/lang/IllegalArgumentException;", "Invalid MemberName.");
        return;
      }

      if (lookupCls && !moduleAccess(lookupCls, clazz)) {
        thread.throwNewException('Ljava/lang/IllegalAccessException;', 'Target module does not export ' + clazz.getPackageName());
        return;
      }

      // Passive class lookup only derives hierarchy metadata. Binding a member
      // needs full linking before publishing VM indices or constructing a static
      // method bridge, but must not run the target's class initializer.
      if (!clazz.isResolved()) {
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        clazz.resolve(thread, (linked: ClassData) => {
          if (linked === null) return;
          var resolved = java_lang_invoke_MethodHandleNatives[
            'resolve(Ljava/lang/invoke/MemberName;Ljava/lang/Class;)Ljava/lang/invoke/MemberName;'](
              thread, memberName, lookupClass);
          if (resolved !== undefined) thread.asyncReturn(resolved);
        }, false);
        return;
      }

      assert((flags & MemberNameConstants.CALLER_SENSITIVE) === 0, "Not yet supported: Caller sensitive methods.");
      // Java 8 Lookup cannot interpret NestHost/NestMembers. Determine both
      // actual hosts before its compatibility flag adjustment. An ordinary host
      // failure resolves to self; a VME propagates without adjusting access flags.
      var waitForPrivateNest = (declaring: ReferenceClassData<JVMTypes.java_lang_Object>): boolean => {
        if (lookupCls === null || lookupCls === declaring ||
            getKnownNestHost(lookupCls) !== null && getKnownNestHost(declaring) !== null) return false;
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        resolveNestHost(thread, lookupCls, host => {
          if (host === null) return;
          resolveNestHost(thread, declaring, declaringHost => {
            if (declaringHost === null) return;
            var resolved = java_lang_invoke_MethodHandleNatives[
              'resolve(Ljava/lang/invoke/MemberName;Ljava/lang/Class;)Ljava/lang/invoke/MemberName;'](
                thread, memberName, lookupClass);
            if (resolved !== undefined) thread.asyncReturn(resolved);
          });
        });
        return true;
      };
      switch (flags & MemberNameConstants.ALL_KINDS) {
        case MemberNameConstants.IS_CONSTRUCTOR:
        case MemberNameConstants.IS_METHOD:
          // Need to perform method lookup.
          var methodTarget = clazz.signaturePolymorphicAwareMethodLookup(name + (<JVMTypes.java_lang_invoke_MethodType> type).toString());
          if (methodTarget !== null) {
            if (methodTarget.accessFlags.isPrivate() && waitForPrivateNest(methodTarget.cls)) return;
            flags |= methodFlags(methodTarget);
            if (methodTarget.accessFlags.isPrivate() && lookupCls !== null &&
              lookupCls !== methodTarget.cls && lookupCls.isNestmateOf(methodTarget.cls)) {
              // Doppio's Java 8 MethodHandles.Lookup does not know Java 11 nestmates.
              flags = (flags & ~(util.FlagMasks.PUBLIC | util.FlagMasks.PRIVATE | util.FlagMasks.PROTECTED)) | util.FlagMasks.PUBLIC;
            }
            memberName['java/lang/invoke/MemberName/flags'] = flags;
            refreshMemberNameMethodTarget(thread, memberName);
            return memberName;
          } else {
            thread.throwNewException('Ljava/lang/NoSuchMethodError;', `Invalid method ${name + (<JVMTypes.java_lang_invoke_MethodType> type).toString()} in class ${clazz.getExternalName()}.`);
          }
          break;
        case MemberNameConstants.IS_FIELD:
          var requestedFieldType = (<JVMTypes.java_lang_Class> type).$cls,
            fieldDescriptor = requestedFieldType ? requestedFieldType.getInternalName() :
              type.getClass() === thread.getBsCl().getLoadedClass('Ljava/lang/String;') ? type.toString() : null,
            fieldTarget = fieldDescriptor === null ? null : clazz.fieldLookup(name, fieldDescriptor);
          if (fieldTarget !== null) {
            // The requested Class is part of the member identity. Matching a
            // name (or even a descriptor from a different defining loader) must
            // not publish an offset for another field type.
            var actualFieldType = fieldTarget.cls.getLoader().getResolvedClass(fieldTarget.rawDescriptor);
            if (actualFieldType === null) {
              thread.setStatus(ThreadStatus.ASYNC_WAITING);
              fieldTarget.cls.getLoader().resolveClass(thread, fieldTarget.rawDescriptor, actual => {
                if (actual === null) return;
                var resolved = java_lang_invoke_MethodHandleNatives[
                  'resolve(Ljava/lang/invoke/MemberName;Ljava/lang/Class;)Ljava/lang/invoke/MemberName;'](
                    thread, memberName, lookupClass);
                if (resolved !== undefined) thread.asyncReturn(resolved);
              }, false);
              return;
            }
            if (requestedFieldType && actualFieldType !== requestedFieldType) {
              thread.throwNewException('Ljava/lang/NoSuchFieldError;', 'Incorrect field value type identity');
              return;
            }
            if (fieldTarget.accessFlags.isPrivate() && waitForPrivateNest(fieldTarget.cls)) return;
            flags |= fieldTarget.accessFlags.getRawByte();
            if (fieldTarget.accessFlags.isPrivate() && lookupCls !== null &&
              lookupCls !== fieldTarget.cls && lookupCls.isNestmateOf(fieldTarget.cls)) {
              flags = (flags & ~(util.FlagMasks.PUBLIC | util.FlagMasks.PRIVATE | util.FlagMasks.PROTECTED)) | util.FlagMasks.PUBLIC;
            }
            memberName['java/lang/invoke/MemberName/flags'] = flags;
            memberName.vmindex = clazz.getVMIndexForField(fieldTarget);
            return memberName;
          } else {
            thread.throwNewException('Ljava/lang/NoSuchFieldError;', `Invalid method ${name} in class ${clazz.getExternalName()}.`);
          }
          break;
        default:
          thread.throwNewException('Ljava/lang/LinkageError;', 'resolve member name');
          break;
      }
    }

    /**
     * Follows the same logic as sun.misc.Unsafe's objectFieldOffset.
     */
    public static 'objectFieldOffset(Ljava/lang/invoke/MemberName;)J'(thread: JVMThread, memberName: JVMTypes.java_lang_invoke_MemberName): Long {
      if (memberName['vmindex'] === -1) {
        thread.throwNewException("Ljava/lang/IllegalStateException;", "Attempted to retrieve the object offset for an unresolved or non-object MemberName.");
      } else {
        return Long.fromNumber(memberName.vmindex);
      }
    }

    /**
     * Follows the same logic as sun.misc.Unsafe's staticFieldOffset.
     */
    public static 'staticFieldOffset(Ljava/lang/invoke/MemberName;)J'(thread: JVMThread, memberName: JVMTypes.java_lang_invoke_MemberName): Long {
      if (memberName['vmindex'] === -1) {
        thread.throwNewException("Ljava/lang/IllegalStateException;", "Attempted to retrieve the object offset for an unresolved or non-object MemberName.");
      } else {
        return Long.fromNumber(memberName.vmindex);
      }
    }

    /**
     * Follows the same logic as sun.misc.Unsafe's staticFieldBase.
     */
    public static 'staticFieldBase(Ljava/lang/invoke/MemberName;)Ljava/lang/Object;'(thread: JVMThread, memberName: JVMTypes.java_lang_invoke_MemberName): JVMTypes.java_lang_Object {
      // Return a special JVM object.
      // TODO: Actually create a special DoppioJVM class for this.
      var rv = new ((<ReferenceClassData<JVMTypes.java_lang_Object>> thread.getBsCl().getInitializedClass(thread, 'Ljava/lang/Object;')).getConstructor(thread))(thread);
      (<any> rv).$staticFieldBase = memberName['java/lang/invoke/MemberName/clazz'].$cls;
      return rv;
    }

    /**
     * Get the members of the given class that match the specified flags, skipping
     * the specified number of members. For each non-skipped matching member,
     * fill in the fields of a MemberName objects in the results array.
     * If there are more matches than can fit in the array, do *not* overrun
     * the array. Return the total number of matching non-skipped members.
     * TODO: Access checks?
     */
    public static 'getMembers(Ljava/lang/Class;Ljava/lang/String;Ljava/lang/String;ILjava/lang/Class;I[Ljava/lang/invoke/MemberName;)I'(
      thread: JVMThread, defc: JVMTypes.java_lang_Class,
      matchName: JVMTypes.java_lang_String, matchSig: JVMTypes.java_lang_String,
      matchFlags: number, caller: JVMTypes.java_lang_Class, skip: number,
      results: JVMTypes.JVMArray<JVMTypes.java_lang_invoke_MemberName>
    ): number {
      // General search flags.
      var searchSuperclasses = 0 !== (matchFlags & MemberNameConstants.SEARCH_SUPERCLASSES),
        searchInterfaces = 0 !== (matchFlags & MemberNameConstants.SEARCH_INTERFACES),
        matched = 0, targetClass = defc.$cls, methods: Method[],
        fields: Field[], matchArray = results.array,
        name: string = matchName !== null ? matchName.toString() : null,
        sig: string = matchSig !== null ? matchSig.toString() : null;

      /**
       * Helper function: Adds matched items to the array once we've skipped
       * enough.
       */
      function addMatch(item: AbstractMethodField) {
        if (skip >= 0) {
          if (matched < matchArray.length) {
            initializeMemberName(thread, matchArray[matched], item);
          }
          matched++;
        } else {
          skip--;
        }
      }

      // TODO: Support these flags.
      assert(!searchSuperclasses && !searchInterfaces, "Unsupported: Non-local getMembers calls.");

      // Constructors
      if (0 !== (matchFlags & MemberNameConstants.IS_CONSTRUCTOR) && (name === null || name === "<init>")) {
        methods = targetClass.getMethods();
        methods.forEach((m: Method) => {
          if (m.name === "<init>" && (sig === null || sig === m.rawDescriptor)) {
            addMatch(m);
          }
        });
      }

      // Methods
      if (0 !== (matchFlags & MemberNameConstants.IS_METHOD)) {
        methods = targetClass.getMethods();
        methods.forEach((m: Method) => {
          if (m.name !== "<init>" && (name === null || name === m.name) && (sig === null || sig === m.rawDescriptor)) {
            addMatch(m);
          }
        });
      }

      // Fields
      if (0 !== (matchFlags & MemberNameConstants.IS_FIELD) && sig === null) {
        fields = targetClass.getFields();
        fields.forEach((f: Field) => {
          if (name === null || name === f.name) {
            addMatch(f);
          }
        });
      }

      // TODO: Inner types (IS_TYPE).
      assert(0 == (matchFlags & MemberNameConstants.IS_TYPE), "Unsupported: Getting inner type MemberNames.");
      return matched;
    }

    /**
     * Debug native in the JDK: Gets a named constant from MethodHandleNatives.Constants.
     */
    public static 'getNamedCon(I[Ljava/lang/Object;)I'(thread: JVMThread, fieldNum: number, args: JVMTypes.JVMArray<JVMTypes.java_lang_Object>): void {
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      thread.getBsCl().initializeClass(thread, "Ljava/lang/invoke/MethodHandleNatives$Constants;", (constantsCls: ReferenceClassData<JVMTypes.java_lang_invoke_MethodHandleNatives$Constants>) => {
        if (constantsCls === null) {
          return;
        }
        var constants = constantsCls.getFields().filter((field: Field) => field.accessFlags.isStatic() && field.accessFlags.isFinal());
        if (fieldNum < constants.length) {
          var field = constants[fieldNum];
          args.array[0] = util.initString(thread.getBsCl(), field.name);
          thread.asyncReturn((<any> constantsCls.getConstructor(thread))[field.fullName]);
        } else {
          thread.asyncReturn(-1);
        }
      });
    }

    public static 'getMemberVMInfo(Ljava/lang/invoke/MemberName;)Ljava/lang/Object;'(thread: JVMThread, mname: JVMTypes.java_lang_invoke_MemberName): JVMTypes.java_lang_Object {
      var rv = util.newArray(thread, thread.getBsCl(), '[Ljava/lang/Object;', 2),
        flags = mname['java/lang/invoke/MemberName/flags'],
        longCls = (<PrimitiveClassData> thread.getBsCl().getInitializedClass(thread, 'J'));

      refreshMemberNameMethodTarget(thread, mname);

      // VMIndex of the target.
      rv.array[0] = longCls.createWrapperObject(thread, Long.fromNumber(mname.vmindex));
      // Class if field, membername if method
      rv.array[1] = (((flags & MemberNameConstants.ALL_KINDS) & MemberNameConstants.IS_FIELD) > 0) ? mname['java/lang/invoke/MemberName/clazz'] : mname;
      return rv;
    }

    public static 'setCallSiteTargetNormal(Ljava/lang/invoke/CallSite;Ljava/lang/invoke/MethodHandle;)V'(thread: JVMThread, callSite: JVMTypes.java_lang_invoke_CallSite, methodHandle: JVMTypes.java_lang_invoke_MethodHandle): void {
      callSite['java/lang/invoke/CallSite/target'] = methodHandle;
    }

    public static 'setCallSiteTargetVolatile(Ljava/lang/invoke/CallSite;Ljava/lang/invoke/MethodHandle;)V'(thread: JVMThread, callSite: JVMTypes.java_lang_invoke_CallSite, methodHandle: JVMTypes.java_lang_invoke_MethodHandle): void {
      // The retained Java setTarget body checks null and MethodType before
      // entering this VM hook. This synchronous target update supports the
      // selected single-thread consumer, not a cross-thread visibility claim.
      callSite['java/lang/invoke/CallSite/target'] = methodHandle;
    }
  }

  class java_lang_invoke_MethodHandle {
    public static 'asCollector(ILjava/lang/Class;I)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      mh: JVMTypes.java_lang_invoke_MethodHandle,
      pos: number,
      arrayType: JVMTypes.java_lang_Class,
      arrayLength: number
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/asCollector(Ljava/lang/invoke/MethodHandle;ILjava/lang/Class;I)Ljava/lang/invoke/MethodHandle;',
        [mh, pos, arrayType, arrayLength]
      );
    }

    public static 'asSpreader(ILjava/lang/Class;I)Ljava/lang/invoke/MethodHandle;'(
      thread: JVMThread,
      mh: JVMTypes.java_lang_invoke_MethodHandle,
      pos: number,
      arrayType: JVMTypes.java_lang_Class,
      arrayLength: number
    ): void {
      java_lang_invoke_MethodHandles.callDoppioHelper(
        thread,
        'java/lang/invoke/DoppioMethodHandles/asSpreader(Ljava/lang/invoke/MethodHandle;ILjava/lang/Class;I)Ljava/lang/invoke/MethodHandle;',
        [mh, pos, arrayType, arrayLength]
      );
    }

    /**
     * Invokes the method handle, allowing any caller type descriptor, but requiring an exact type match.
     *
     * If this native method is invoked directly via java.lang.reflect.Method.invoke,
     * via JNI, or indirectly via java.lang.invoke.MethodHandles.Lookup.unreflect,
     * it will throw an UnsupportedOperationException.
     *
     * @throws WrongMethodTypeException if the target's type is not identical with the caller's symbolic type descriptor
     * @throws Throwable anything thrown by the underlying method propagates unchanged through the method handle call
     */
    public static 'invokeExact([Ljava/lang/Object;)Ljava/lang/Object;'(thread: JVMThread, mh: JVMTypes.java_lang_invoke_MethodHandle, args: JVMTypes.JVMArray<JVMTypes.java_lang_Object>): void {
      // Like other JVMs, we bake the semantics of invoke/invokeExact directly
      // into the bytecode. Thus, this version of the method will *only* be
      // invoked via reflection, causing this exception.
      thread.throwNewException("Ljava/lang/UnsupportedOperationException;", "MethodHandle.invokeExact cannot be invoked reflectively");
    }

    public static 'invoke([Ljava/lang/Object;)Ljava/lang/Object;'(thread: JVMThread, mh: JVMTypes.java_lang_invoke_MethodHandle, args: JVMTypes.JVMArray<JVMTypes.java_lang_Object>): void {
      // Like other JVMs, we bake the semantics of invoke/invokeExact directly
      // into the bytecode. Thus, this version of the method will *only* be
      // invoked via reflection, causing this exception.
      thread.throwNewException("Ljava/lang/UnsupportedOperationException;", "MethodHandle.invoke cannot be invoked reflectively");
    }

    /**
     * Unlike invoke and invokeExact, invokeBasic *can* be invoked reflectively,
     * and thus it has an implementation here. Note that invokeBasic is private,
     * and thus can only be invoked by trusted OpenJDK code.
     *
     * When invoked reflectively, arguments to invokeBasic will be boxed.
     *
     * The return value is *never* boxed. Yes, this is weird. It's only called by
     * trusted code, though.
     */
    public static 'invokeBasic([Ljava/lang/Object;)Ljava/lang/Object;'(thread: JVMThread, mh: JVMTypes.java_lang_invoke_MethodHandle, argsBoxed: JVMTypes.JVMArray<JVMTypes.java_lang_Object>): void {
      var lmbdaForm = mh['java/lang/invoke/MethodHandle/form'],
        mn = lmbdaForm['java/lang/invoke/LambdaForm/vmentry'],
        descriptor: string, paramTypes: string[];

      assert(mh.getClass().isCastable(thread.getBsCl().getInitializedClass(thread, 'Ljava/lang/invoke/MethodHandle;')), "First argument to invokeBasic must be a method handle.");
      refreshMemberNameMethodTarget(thread, mn);
      assert(mn.vmtarget !== null && mn.vmtarget !== undefined, "vmtarget must be defined");

      assert(mn['java/lang/invoke/MemberName/type'].getClass().getInternalName() === 'Ljava/lang/invoke/MethodType;', "Expected a MethodType object.");
      descriptor = (<JVMTypes.java_lang_invoke_MethodType> mn['java/lang/invoke/MemberName/type']).toString();
      paramTypes = util.getTypes(descriptor);
      // Remove return value.
      paramTypes.pop();
      // Remove method handle; it's not boxed.
      paramTypes.shift();
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      // Need to include methodhandle in the arguments to vmtarget, which handles
      // invoking it appropriately.
      mn.vmtarget(thread, descriptor, [mh].concat(util.unboxArguments(thread, paramTypes, argsBoxed.array)), (e: JVMTypes.java_lang_Throwable, rv: any) => {
        if (e) {
          thread.throwException(e);
        } else {
          thread.asyncReturn(rv);
        }
      });
    }
  }

  var natives: {[name: string]: any} = {
    'java/lang/Class': java_lang_Class,
    'java/lang/Module': moduleMethods,
    'java/lang/ModuleLayer': layerMethods,
    'java/util/ServiceLoader': serviceMethods,
    'java/util/DoppioLayerServices': providerMethods,
    'java/lang/ClassLoader$NativeLibrary': java_lang_ClassLoader$NativeLibrary,
    'java/lang/ClassLoader': java_lang_ClassLoader,
    'jdk/internal/doppio/DoppioFlags': jdk_internal_doppio_DoppioFlags,
    'java/lang/DoppioClass': java_lang_DoppioClass,
    'java/lang/DoppioClassLoader': java_lang_DoppioClassLoader,
    'java/lang/DoppioSystem': java_lang_DoppioSystem,
    'java/lang/Compiler': java_lang_Compiler,
    'java/lang/Double': java_lang_Double,
    'java/lang/Float': java_lang_Float,
    'java/lang/Object': java_lang_Object,
    'java/lang/Package': java_lang_Package,
    'java/lang/ProcessHandle$CurrentProcessHandle': java_lang_ProcessHandle_CurrentProcessHandle,
    'java/lang/ProcessHandle$CurrentProcessInfo': java_lang_ProcessHandle_CurrentProcessInfo,
    'java/lang/ProcessEnvironment': java_lang_ProcessEnvironment,
    'java/lang/ref/DoppioReferenceHandler': referenceHandler,
    'java/lang/ref/Cleaner$Worker': {
      'initialize(Ljava/lang/ref/Cleaner;Ljava/lang/Thread;)V':
          (thread: JVMThread, worker: any, cleaner: object, daemon: JVMTypes.java_lang_Thread) => {
        if (typeof hostGlobal.FinalizationRegistry !== 'function') {
          thread.throwNewException('Ljava/lang/UnsupportedOperationException;', 'Host cannot register cleanup actions');
          return;
        }
        // Halt may precede the daemon's first take(), including with a custom factory.
        worker.$cleanup = new CleanerQueue<JVMTypes.java_lang_Object>(cleaner, hostGlobal.FinalizationRegistry);
        daemon.$thread.cleanerQueue = worker.$cleanup;
      },
      'track(Ljava/lang/Object;Ljava/lang/ref/Cleaner$Cleanable;)V':
          (thread: JVMThread, worker: any, owner: object, ticket: object) => {
        worker.$cleanup.track(owner, ticket);
      },
      'retire(Ljava/lang/ref/Cleaner$Cleanable;)V': (thread: JVMThread, worker: any, ticket: object) => {
        worker.$cleanup.retire(ticket);
      },
      'take()Ljava/lang/ref/Cleaner$Cleanable;': (thread: JVMThread, worker: any) => {
        const queue: CleanerQueue<JVMTypes.java_lang_Object> = worker.$cleanup;
        const ticket = queue.poll();
        if (ticket !== undefined) return ticket;
        thread.setStatus(ThreadStatus.ASYNC_WAITING);
        queue.suspend(next => {
          if (thread.cleanerQueue === queue && !thread.getThreadPool().isHalted() &&
              thread.getStatus() === ThreadStatus.ASYNC_WAITING) thread.asyncReturn(next);
        });
      }
    },
    'java/lang/reflect/Array': java_lang_reflect_Array,
    'java/lang/reflect/Executable': java_lang_reflect_Executable,
    'java/lang/reflect/Field': java_lang_reflect_Field,
    'java/lang/reflect/Proxy': java_lang_reflect_Proxy,
    'java/lang/Runtime': java_lang_Runtime,
    'java/lang/SecurityManager': java_lang_SecurityManager,
    'java/lang/Shutdown': java_lang_Shutdown,
    'java/lang/StrictMath': java_lang_StrictMath,
    'java/lang/StackWalker': java_lang_StackWalker,
    'java/lang/StackTraceElement': java_lang_StackTraceElement,
    'java/lang/String': java_lang_String,
    'java/lang/System': java_lang_System,
    'java/lang/Thread': java_lang_Thread,
    'java/lang/Throwable': java_lang_Throwable,
    'java/lang/UNIXProcess': ProcessHost,
    'java/lang/invoke/MethodHandles': java_lang_invoke_MethodHandles,
    'java/lang/invoke/MethodHandles$Lookup': java_lang_invoke_MethodHandles$Lookup,
    'java/lang/invoke/DoppioMethodHandles': java_lang_invoke_DoppioMethodHandles,
    'java/lang/invoke/DoppioHiddenClasses': java_lang_invoke_DoppioHiddenClasses,
    'java/lang/invoke/MethodHandleNatives': java_lang_invoke_MethodHandleNatives,
    'java/lang/invoke/MethodHandle': java_lang_invoke_MethodHandle
  };
  // These five bootstrap types are nominal descriptors of themselves. Both
  // the typed declaration and its erased interface bridge ignore Lookup,
  // including null, and return the exact receiver without active VM work.
  var resolveNominalConstant = function(thread: JVMThread, javaThis: JVMTypes.java_lang_Object,
      lookup: JVMTypes.java_lang_invoke_MethodHandles$Lookup): JVMTypes.java_lang_Object {
    return javaThis;
  };
  ['java/lang/Integer', 'java/lang/Long', 'java/lang/Float', 'java/lang/Double', 'java/lang/String'].forEach((name: string) => {
    var methods = natives[name] || (natives[name] = {});
    methods['resolveConstantDesc(Ljava/lang/invoke/MethodHandles$Lookup;)L' + name + ';'] = resolveNominalConstant;
    methods['resolveConstantDesc(Ljava/lang/invoke/MethodHandles$Lookup;)Ljava/lang/Object;'] = resolveNominalConstant;
  });
  var invokeNatives = varHandleNatives();
  Object.keys(invokeNatives).forEach((name: string) => {
    natives[name] = invokeNatives[name];
  });
  var constantNatives = nominalConstantNatives();
  Object.keys(constantNatives).forEach((name: string) => {
    natives[name] = constantNatives[name];
  });
  // Java9 SDK symbols lack Class.describeConstable. Reuse the exact existing
  // C5 read-only projection for the nominal Java helper, including hidden and
  // hidden-component rejection, without another lookup or implementation.
  natives['java/lang/invoke/DoppioNominalConstants']['describeClass0(Ljava/lang/Class;)Ljava/util/Optional;'] =
    java_lang_DoppioClass['describeConstable(Ljava/lang/Class;)Ljava/util/Optional;'];
  natives['java/lang/invoke/MethodType'] = {
    'toMethodDescriptorString()Ljava/lang/String;': function(thread: JVMThread,
        javaThis: JVMTypes.java_lang_invoke_MethodType): JVMTypes.java_lang_String {
      return util.initString(thread.getBsCl(), util.getDescriptorString(
        javaThis['java/lang/invoke/MethodType/rtype'], javaThis['java/lang/invoke/MethodType/ptypes']));
    }
  };
  return natives;
};
