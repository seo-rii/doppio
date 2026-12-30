import {patchPlatform} from './PlatformOverlays';
import {applyNetworkOverlays} from './NetworkOverlays';
import {applyUtilityOverlays} from './UtilityOverlays';
import {applyDesktopOverlays} from './DesktopOverlays';
import {moduleGraph} from './ModuleGraph';
import {unicodeSubset} from './UnicodeProperties';
import {ClassData, ReferenceClassData, ArrayClassData, PrimitiveClassData, ClassFileVersionError} from './ClassData';
import {JVMThread} from './threading';
import {IClasspathItem, ClasspathFactory} from './classpath';
import {TriState} from './enums';
import {get_component_type, is_array_type, is_primitive_type, is_reference_type, asyncForEach, ext_classname, descriptor2typestr, asyncFind, initString} from './util';
import * as logging from './logging';
import assert from './assert';
import JAR from './jar';
import * as path from 'path';
import * as fs from 'fs';
import * as JVMTypes from '../includes/JVMTypes';
import {setImmediate} from 'browserfs';
import {getLoadingConstraints} from './LoadingConstraints';
const debug = logging.debug;
const error = logging.error;

function u2(value: number): Buffer {
  var rv = Buffer.alloc(2);
  rv.writeUInt16BE(value, 0);
  return rv;
}

function u4(value: number): Buffer {
  var rv = Buffer.alloc(4);
  rv.writeUInt32BE(value, 0);
  return rv;
}

function utf8Constant(value: string): Buffer {
  var text = Buffer.from(value, 'utf8'),
    rv = Buffer.alloc(3 + text.length);
  rv.writeUInt8(1, 0);
  rv.writeUInt16BE(text.length, 1);
  text.copy(rv, 3);
  return rv;
}

function constantPoolEnd(data: Buffer, utf8Constants?: {[index: number]: string}, nameAndTypeOffsets?: number[], offsets?: number[]): { count: number; offset: number } {
  var count = data.readUInt16BE(8),
    offset = 10;
  for (var i = 1; i < count; i++) {
    if (offsets) offsets[i] = offset;
    var tag = data.readUInt8(offset++);
    if (tag === 12 && nameAndTypeOffsets) nameAndTypeOffsets.push(offset);
    switch (tag) {
      case 1:
        if (utf8Constants !== undefined) {
          utf8Constants[i] = data.toString('utf8', offset + 2, offset + 2 + data.readUInt16BE(offset));
        }
        offset += 2 + data.readUInt16BE(offset);
        break;
      case 3:
      case 4:
      case 9:
      case 10:
      case 11:
      case 12:
      case 17:
      case 18:
        offset += 4;
        break;
      case 5:
      case 6:
        offset += 8;
        i++;
        break;
      case 7:
      case 8:
      case 16:
      case 19:
      case 20:
        offset += 2;
        break;
      case 15:
        offset += 3;
        break;
      default:
        throw new Error('Unknown constant-pool tag ' + tag);
    }
  }
  return { count: count, offset: offset };
}

function skipMember(data: Buffer, offset: number): number {
  var attributesCount: number;
  offset += 6;
  attributesCount = data.readUInt16BE(offset);
  offset += 2;
  for (var i = 0; i < attributesCount; i++) {
    offset += 2;
    offset += 4 + data.readUInt32BE(offset);
  }
  return offset;
}

function methodsInfo(data: Buffer, cpEnd: number): { countOffset: number; count: number; endOffset: number } {
  var offset = cpEnd + 6,
    interfacesCount = data.readUInt16BE(offset);
  offset += 2 + interfacesCount * 2;

  var fieldsCount = data.readUInt16BE(offset);
  offset += 2;
  for (var i = 0; i < fieldsCount; i++) {
    offset = skipMember(data, offset);
  }

  var countOffset = offset,
    methodsCount = data.readUInt16BE(offset);
  offset += 2;
  for (i = 0; i < methodsCount; i++) {
    offset = skipMember(data, offset);
  }

  return { countOffset: countOffset, count: methodsCount, endOffset: offset };
}

function stackMapObject(classIndex: number): Buffer {
  return Buffer.concat([Buffer.from([7]), u2(classIndex)]);
}

/** Overlay branch targets have empty operand stacks. Explicit full frames keep
 * their locals independent of encoding choices made for preceding targets. */
function fullFrameStackMapTable(nameIndex: number,
    frames: {pc: number; locals: Buffer[]}[]): Buffer {
  var previousPC = -1,
    entries = frames.map((frame: {pc: number; locals: Buffer[]}): Buffer => {
      if (frame.pc <= previousPC) throw new Error('Overlay stack-map frames must be ordered');
      var delta = frame.pc - previousPC - 1;
      previousPC = frame.pc;
      return Buffer.concat([
        Buffer.from([255]), u2(delta), u2(frame.locals.length),
        Buffer.concat(frame.locals), u2(0)
      ]);
    }),
    payload = Buffer.concat([u2(entries.length), Buffer.concat(entries)]);
  return Buffer.concat([u2(nameIndex), u4(payload.length), payload]);
}

function replaceMethodCode(data: Buffer, cpEnd: number, name: string, descriptor: string,
    codeNameIndex: number, maxStack: number, maxLocals: number, code: Buffer,
    accessFlags?: number, additionalAttributes?: Buffer[], codeAttributes: Buffer[] = []): Buffer {
  var nestedCodeAttributes = Buffer.concat(codeAttributes),
    cp = constantPoolEnd(data),
    utf8Constants: {[index: number]: string} = {},
    constantOffset = 10,
    constantLength: number,
    constantTag: number;
  for (var constantIndex = 1; constantIndex < cp.count; constantIndex++) {
    constantTag = data.readUInt8(constantOffset++);
    switch (constantTag) {
      case 1:
        constantLength = data.readUInt16BE(constantOffset);
        utf8Constants[constantIndex] = data.toString(
          'utf8', constantOffset + 2, constantOffset + 2 + constantLength);
        constantOffset += 2 + constantLength;
        break;
      case 3:
      case 4:
      case 9:
      case 10:
      case 11:
      case 12:
      case 17:
      case 18:
        constantOffset += 4;
        break;
      case 5:
      case 6:
        constantOffset += 8;
        constantIndex++;
        break;
      case 7:
      case 8:
      case 16:
      case 19:
      case 20:
        constantOffset += 2;
        break;
      case 15:
        constantOffset += 3;
        break;
      default:
        throw new Error('Unknown constant-pool tag ' + constantTag);
    }
  }

  var methods = methodsInfo(data, cpEnd),
    methodOffset = methods.countOffset + 2;
  for (var methodIndex = 0; methodIndex < methods.count; methodIndex++) {
    var methodStart = methodOffset,
      methodNameIndex = data.readUInt16BE(methodStart + 2),
      methodDescriptorIndex = data.readUInt16BE(methodStart + 4),
      attributesCount = data.readUInt16BE(methodStart + 6),
      attributeOffset = methodStart + 8,
      replacementAttributes: Buffer[] = [],
      foundCode = false;
    for (var attributeIndex = 0; attributeIndex < attributesCount; attributeIndex++) {
      var attributeStart = attributeOffset,
        attributeNameIndex = data.readUInt16BE(attributeStart),
        attributeLength = data.readUInt32BE(attributeStart + 2);
      attributeOffset += 6 + attributeLength;
      if (utf8Constants[attributeNameIndex] === 'Code') {
        replacementAttributes.push(Buffer.concat([
          u2(codeNameIndex),
          u4(12 + code.length + nestedCodeAttributes.length),
          u2(maxStack),
          u2(maxLocals),
          u4(code.length),
          code,
          u2(0),
          u2(codeAttributes.length),
          nestedCodeAttributes
        ]));
        foundCode = true;
      } else {
        replacementAttributes.push(data.slice(attributeStart, attributeOffset));
      }
    }
    methodOffset = attributeOffset;
    if (utf8Constants[methodNameIndex] === name &&
        utf8Constants[methodDescriptorIndex] === descriptor) {
      if (!foundCode) {
        throw new Error(name + descriptor + ' is missing its Code attribute');
      }
      if (additionalAttributes !== undefined) {
        replacementAttributes = replacementAttributes.concat(additionalAttributes);
      }
      var replacement = Buffer.concat([
        accessFlags === undefined ? data.slice(methodStart, methodStart + 2) : u2(accessFlags),
        data.slice(methodStart + 2, methodStart + 6),
        u2(replacementAttributes.length),
        Buffer.concat(replacementAttributes)
      ]);
      return Buffer.concat([
        data.slice(0, methodStart),
        replacement,
        data.slice(methodOffset)
      ]);
    }
  }
  throw new Error('Missing method ' + name + descriptor);
}

function addJavaLangReflectExecutableReceiverModernOverlays(data: Buffer,
    constructor: boolean): Buffer {
  var cp = constantPoolEnd(data),
    constants: Buffer[] = [],
    nextIndex = cp.count;

  function addConstant(constant: Buffer): number {
    constants.push(constant);
    return nextIndex++;
  }

  function addUtf8(value: string): number {
    return addConstant(utf8Constant(value));
  }

  function addClass(name: string): number {
    var nameIndex = addUtf8(name);
    return addConstant(Buffer.concat([Buffer.from([7]), u2(nameIndex)]));
  }

  function addNameAndType(name: string, descriptor: string): number {
    var nameIndex = addUtf8(name),
      descriptorIndex = addUtf8(descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([12]),
      u2(nameIndex),
      u2(descriptorIndex)
    ]));
  }

  function addMemberRef(tag: number, ownerIndex: number, name: string,
      descriptor: string): number {
    var nameAndTypeIndex = addNameAndType(name, descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([tag]),
      u2(ownerIndex),
      u2(nameAndTypeIndex)
    ]));
  }

  var codeNameIndex = addUtf8('Code'),
    signatureNameIndex = addUtf8('Signature'),
    parameterizeNameIndex = addUtf8('parameterize'),
    parameterizeDescriptorIndex = addUtf8('(Ljava/lang/Class;)Ljava/lang/reflect/Type;'),
    parameterizeSignatureIndex = addUtf8('(Ljava/lang/Class<*>;)Ljava/lang/reflect/Type;'),
    executableClassIndex = addClass('java/lang/reflect/Executable'),
    classClassIndex = addClass('java/lang/Class'),
    modifierClassIndex = addClass('java/lang/reflect/Modifier'),
    sharedSecretsClassIndex = addClass('sun/misc/SharedSecrets'),
    javaLangAccessClassIndex = addClass('sun/misc/JavaLangAccess'),
    receiverTargetClassIndex = addClass(
      'sun/reflect/annotation/TypeAnnotation$TypeAnnotationTarget'),
    typeAnnotationParserClassIndex = addClass('sun/reflect/annotation/TypeAnnotationParser'),
    parameterizedTypeImplClassIndex = addClass(
      'sun/reflect/generics/reflectiveObjects/ParameterizedTypeImpl'),
    getModifiersMethodIndex = addMemberRef(
      10, executableClassIndex, 'getModifiers', '()I'),
    isStaticMethodIndex = addMemberRef(
      10, modifierClassIndex, 'isStatic', '(I)Z'),
    getTypeAnnotationBytesMethodIndex = addMemberRef(
      10, executableClassIndex, 'getTypeAnnotationBytes0', '()[B'),
    getJavaLangAccessMethodIndex = addMemberRef(
      10, sharedSecretsClassIndex, 'getJavaLangAccess', '()Lsun/misc/JavaLangAccess;'),
    getDeclaringClassMethodIndex = addMemberRef(
      10, executableClassIndex, 'getDeclaringClass', '()Ljava/lang/Class;'),
    getConstantPoolMethodIndex = addMemberRef(
      11, javaLangAccessClassIndex, 'getConstantPool',
      '(Ljava/lang/Class;)Lsun/reflect/ConstantPool;'),
    parameterizeMethodIndex = addMemberRef(
      10, executableClassIndex, 'parameterize',
      '(Ljava/lang/Class;)Ljava/lang/reflect/Type;'),
    receiverTargetFieldIndex = addMemberRef(
      9, receiverTargetClassIndex, 'METHOD_RECEIVER',
      'Lsun/reflect/annotation/TypeAnnotation$TypeAnnotationTarget;'),
    buildAnnotatedTypeMethodIndex = addMemberRef(
      10, typeAnnotationParserClassIndex, 'buildAnnotatedType',
      '([BLsun/reflect/ConstantPool;Ljava/lang/reflect/AnnotatedElement;Ljava/lang/Class;Ljava/lang/reflect/Type;Lsun/reflect/annotation/TypeAnnotation$TypeAnnotationTarget;)Ljava/lang/reflect/AnnotatedType;'),
    classGetDeclaringClassMethodIndex = addMemberRef(
      10, classClassIndex, 'getDeclaringClass', '()Ljava/lang/Class;'),
    classGetEnclosingClassMethodIndex = addMemberRef(
      10, classClassIndex, 'getEnclosingClass', '()Ljava/lang/Class;'),
    classGetTypeParametersMethodIndex = addMemberRef(
      10, classClassIndex, 'getTypeParameters', '()[Ljava/lang/reflect/TypeVariable;'),
    classGetModifiersMethodIndex = addMemberRef(
      10, classClassIndex, 'getModifiers', '()I'),
    makeParameterizedTypeMethodIndex = addMemberRef(
      10, parameterizedTypeImplClassIndex, 'make',
      '(Ljava/lang/Class;[Ljava/lang/reflect/Type;Ljava/lang/reflect/Type;)Lsun/reflect/generics/reflectiveObjects/ParameterizedTypeImpl;'),
    stackMapNameIndex = addUtf8('StackMapTable'),
    receiverClassIndex = constructor ? addClass('java/lang/reflect/Constructor') : executableClassIndex,
    typeClassIndex = addClass('java/lang/reflect/Type'),
    typeVariablesClassIndex = addClass('[Ljava/lang/reflect/TypeVariable;'),
    extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(nextIndex),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    receiverCode: Buffer;

  if (constructor) {
    receiverCode = Buffer.concat([
      Buffer.from([0x2a, 0xb6]), u2(getDeclaringClassMethodIndex), Buffer.from([0x4c]),
      Buffer.from([0x2b, 0xb6]), u2(classGetEnclosingClassMethodIndex), Buffer.from([0x4d]),
      Buffer.from([0x2c, 0xc7, 0x00, 0x05, 0x01, 0xb0]),
      Buffer.from([0x2b, 0xb6]), u2(classGetDeclaringClassMethodIndex), Buffer.from([0x4e]),
      Buffer.from([0x2d, 0xc7, 0x00, 0x05, 0x01, 0xb0]),
      Buffer.from([0x2b, 0xb6]), u2(classGetModifiersMethodIndex),
      Buffer.from([0xb8]), u2(isStaticMethodIndex),
      Buffer.from([0x99, 0x00, 0x05, 0x01, 0xb0]),
      Buffer.from([0x2a, 0xb6]), u2(getTypeAnnotationBytesMethodIndex),
      Buffer.from([0xb8]), u2(getJavaLangAccessMethodIndex),
      Buffer.from([0x2b, 0xb9]), u2(getConstantPoolMethodIndex), Buffer.from([0x02, 0x00]),
      Buffer.from([0x2a, 0x2b, 0x2a, 0x2c, 0xb6]), u2(parameterizeMethodIndex),
      Buffer.from([0xb2]), u2(receiverTargetFieldIndex),
      Buffer.from([0xb8]), u2(buildAnnotatedTypeMethodIndex),
      Buffer.from([0xb0])
    ]);
  } else {
    receiverCode = Buffer.concat([
      Buffer.from([0x2a, 0xb6]), u2(getModifiersMethodIndex),
      Buffer.from([0xb8]), u2(isStaticMethodIndex),
      Buffer.from([0x99, 0x00, 0x05, 0x01, 0xb0]),
      Buffer.from([0x2a, 0xb6]), u2(getTypeAnnotationBytesMethodIndex),
      Buffer.from([0xb8]), u2(getJavaLangAccessMethodIndex),
      Buffer.from([0x2a, 0xb6]), u2(getDeclaringClassMethodIndex),
      Buffer.from([0xb9]), u2(getConstantPoolMethodIndex), Buffer.from([0x02, 0x00]),
      Buffer.from([0x2a, 0x2a, 0xb6]), u2(getDeclaringClassMethodIndex),
      Buffer.from([0x2a, 0x2a, 0xb6]), u2(getDeclaringClassMethodIndex),
      Buffer.from([0xb6]), u2(parameterizeMethodIndex),
      Buffer.from([0xb2]), u2(receiverTargetFieldIndex),
      Buffer.from([0xb8]), u2(buildAnnotatedTypeMethodIndex),
      Buffer.from([0xb0])
    ]);
  }

  var receiverType = stackMapObject(receiverClassIndex),
    classType = stackMapObject(classClassIndex),
    receiverFrames = fullFrameStackMapTable(stackMapNameIndex, constructor ? [
      {pc: 16, locals: [receiverType, classType, classType]},
      {pc: 27, locals: [receiverType, classType, classType, classType]},
      {pc: 39, locals: [receiverType, classType, classType, classType]}
    ] : [{pc: 12, locals: [receiverType]}]),
    withReceiver = replaceMethodCode(
    withConstants,
    cp.offset + extraConstants.length,
    'getAnnotatedReceiverType',
    '()Ljava/lang/reflect/AnnotatedType;',
    codeNameIndex,
    6,
    constructor ? 4 : 1,
    receiverCode, undefined, undefined, [receiverFrames]);
  if (constructor) {
    return withReceiver;
  }

  var parameterizeCode = Buffer.concat([
      Buffer.from([0x2b, 0xb6]), u2(classGetDeclaringClassMethodIndex), Buffer.from([0x4d]),
      Buffer.from([0x2b, 0xb6]), u2(classGetTypeParametersMethodIndex), Buffer.from([0x4e]),
      Buffer.from([0x2c, 0xc6, 0x00, 0x0d]),
      Buffer.from([0x2b, 0xb6]), u2(classGetModifiersMethodIndex),
      Buffer.from([0xb8]), u2(isStaticMethodIndex),
      Buffer.from([0x99, 0x00, 0x11]),
      Buffer.from([0x2d, 0xbe, 0x9a, 0x00, 0x05, 0x2b, 0xb0]),
      Buffer.from([0x2b, 0x2d, 0x01, 0xb8]), u2(makeParameterizedTypeMethodIndex),
      Buffer.from([0xb0, 0x2a, 0x2c, 0xb6]), u2(parameterizeMethodIndex),
      Buffer.from([0x3a, 0x04, 0x19, 0x04, 0xc1]), u2(classClassIndex),
      Buffer.from([0x99, 0x00, 0x0a, 0x2d, 0xbe, 0x9a, 0x00, 0x05, 0x2b, 0xb0]),
      Buffer.from([0x2b, 0x2d, 0x19, 0x04, 0xb8]), u2(makeParameterizedTypeMethodIndex),
      Buffer.from([0xb0])
    ]),
    parameterizeLocals = [receiverType, classType, classType, stackMapObject(typeVariablesClassIndex)],
    parameterizeFrames = fullFrameStackMapTable(stackMapNameIndex, [
      {pc: 24, locals: parameterizeLocals},
      {pc: 31, locals: parameterizeLocals},
      {pc: 38, locals: parameterizeLocals},
      {pc: 60, locals: parameterizeLocals.concat([stackMapObject(typeClassIndex)])}
    ]),
    methods = methodsInfo(withReceiver, cp.offset + extraConstants.length),
    parameterizeMethod = Buffer.concat([
      u2(0),
      u2(parameterizeNameIndex),
      u2(parameterizeDescriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(12 + parameterizeCode.length + parameterizeFrames.length),
      u2(3),
      u2(5),
      u4(parameterizeCode.length),
      parameterizeCode,
      u2(0),
      u2(1),
      parameterizeFrames,
      u2(signatureNameIndex),
      u4(2),
      u2(parameterizeSignatureIndex)
    ]);

  return Buffer.concat([
    withReceiver.slice(0, methods.countOffset),
    u2(methods.count + 1),
    withReceiver.slice(methods.countOffset + 2, methods.endOffset),
    parameterizeMethod,
    withReceiver.slice(methods.endOffset)
  ]);
}

function addJavaLangReflectAccessibleObjectModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    constants: Buffer[] = [],
    nextIndex = cp.count;

  function addConstant(constant: Buffer): number {
    constants.push(constant);
    return nextIndex++;
  }

  function addUtf8(value: string): number {
    return addConstant(utf8Constant(value));
  }

  function addClass(name: string): number {
    var nameIndex = addUtf8(name);
    return addConstant(Buffer.concat([Buffer.from([7]), u2(nameIndex)]));
  }

  function addNameAndType(name: string, descriptor: string): number {
    var nameIndex = addUtf8(name),
      descriptorIndex = addUtf8(descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([12]),
      u2(nameIndex),
      u2(descriptorIndex)
    ]));
  }

  function addMemberRef(tag: number, ownerIndex: number, name: string,
      descriptor: string): number {
    var nameAndTypeIndex = addNameAndType(name, descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([tag]),
      u2(ownerIndex),
      u2(nameAndTypeIndex)
    ]));
  }

  var codeNameIndex = addUtf8('Code'),
    annotationsNameIndex = addUtf8('RuntimeVisibleAnnotations'),
    callerSensitiveDescriptorIndex = addUtf8('Ljdk/internal/reflect/CallerSensitive;'),
    canAccessNameIndex = addUtf8('canAccess'),
    canAccessDescriptorIndex = addUtf8('(Ljava/lang/Object;)Z'),
    trySetAccessibleNameIndex = addUtf8('trySetAccessible'),
    trySetAccessibleDescriptorIndex = addUtf8('()Z'),
    accessibleObjectClassIndex = addClass('java/lang/reflect/AccessibleObject'),
    memberClassIndex = addClass('java/lang/reflect/Member'),
    methodClassIndex = addClass('java/lang/reflect/Method'),
    fieldClassIndex = addClass('java/lang/reflect/Field'),
    constructorClassIndex = addClass('java/lang/reflect/Constructor'),
    classClassIndex = addClass('java/lang/Class'),
    modifierClassIndex = addClass('java/lang/reflect/Modifier'),
    illegalArgumentExceptionClassIndex = addClass('java/lang/IllegalArgumentException'),
    reflectionClassIndex = addClass('sun/reflect/Reflection'),
    isAccessibleMethodIndex = addMemberRef(
      10, accessibleObjectClassIndex, 'isAccessible', '()Z'),
    memberGetDeclaringClassMethodIndex = addMemberRef(
      11, memberClassIndex, 'getDeclaringClass', '()Ljava/lang/Class;'),
    memberGetModifiersMethodIndex = addMemberRef(
      11, memberClassIndex, 'getModifiers', '()I'),
    modifierIsStaticMethodIndex = addMemberRef(
      10, modifierClassIndex, 'isStatic', '(I)Z'),
    classIsInstanceMethodIndex = addMemberRef(
      10, classClassIndex, 'isInstance', '(Ljava/lang/Object;)Z'),
    illegalArgumentExceptionConstructorIndex = addMemberRef(
      10, illegalArgumentExceptionClassIndex, '<init>', '()V'),
    reflectionGetCallerClassMethodIndex = addMemberRef(
      10, reflectionClassIndex, 'getCallerClass', '()Ljava/lang/Class;'),
    modifierIsPrivateMethodIndex = addMemberRef(
      10, modifierClassIndex, 'isPrivate', '(I)Z'),
    classIsNestmateOfMethodIndex = addMemberRef(
      10, classClassIndex, 'isNestmateOf', '(Ljava/lang/Class;)Z'),
    reflectionVerifyMemberAccessMethodIndex = addMemberRef(
      10, reflectionClassIndex, 'verifyMemberAccess',
      '(Ljava/lang/Class;Ljava/lang/Class;Ljava/lang/Object;I)Z'),
    setAccessibleMethodIndex = addMemberRef(
      10, accessibleObjectClassIndex, 'setAccessible', '(Z)V'),
    constructorGetDeclaringClassMethodIndex = addMemberRef(
      10, constructorClassIndex, 'getDeclaringClass', '()Ljava/lang/Class;'),
    stackMapNameIndex = addUtf8('StackMapTable'),
    objectClassIndex = addClass('java/lang/Object'),
    extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(nextIndex),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    canAccessCode = Buffer.concat([
      Buffer.from([0x2a, 0x4d, 0x2c, 0xc1]), u2(memberClassIndex),
      Buffer.from([0x9a, 0x00, 0x08, 0x2a, 0xb6]), u2(isAccessibleMethodIndex),
      Buffer.from([0xac, 0x2c, 0xc0]), u2(memberClassIndex),
      Buffer.from([0x4e, 0x2d, 0xb9]), u2(memberGetDeclaringClassMethodIndex),
      Buffer.from([0x01, 0x00, 0x3a, 0x04, 0x2d, 0xb9]),
      u2(memberGetModifiersMethodIndex), Buffer.from([0x01, 0x00, 0x36, 0x05]),
      Buffer.from([0x15, 0x05, 0xb8]), u2(modifierIsStaticMethodIndex),
      Buffer.from([0x9a, 0x00, 0x2c, 0x2c, 0xc1]), u2(methodClassIndex),
      Buffer.from([0x9a, 0x00, 0x0a, 0x2c, 0xc1]), u2(fieldClassIndex),
      Buffer.from([0x99, 0x00, 0x1e, 0x2b, 0xc6, 0x00, 0x0c, 0x19, 0x04, 0x2b, 0xb6]),
      u2(classIsInstanceMethodIndex),
      Buffer.from([0x9a, 0x00, 0x0b, 0xbb]), u2(illegalArgumentExceptionClassIndex),
      Buffer.from([0x59, 0xb7]), u2(illegalArgumentExceptionConstructorIndex),
      Buffer.from([0xbf, 0x2b, 0x3a, 0x06, 0xa7, 0x00, 0x12, 0x2b, 0xc6, 0x00, 0x0b,
        0xbb]), u2(illegalArgumentExceptionClassIndex),
      Buffer.from([0x59, 0xb7]), u2(illegalArgumentExceptionConstructorIndex),
      Buffer.from([0xbf, 0x01, 0x3a, 0x06, 0x2a, 0xb6]), u2(isAccessibleMethodIndex),
      Buffer.from([0x99, 0x00, 0x05, 0x04, 0xac, 0xb8]),
      u2(reflectionGetCallerClassMethodIndex),
      Buffer.from([0x3a, 0x07, 0x15, 0x05, 0xb8]), u2(modifierIsPrivateMethodIndex),
      Buffer.from([0x99, 0x00, 0x0f, 0x19, 0x07, 0x19, 0x04, 0xb6]),
      u2(classIsNestmateOfMethodIndex),
      Buffer.from([0x99, 0x00, 0x05, 0x04, 0xac, 0x19, 0x07, 0x19, 0x04, 0x19, 0x06,
        0x15, 0x05, 0xb8]), u2(reflectionVerifyMemberAccessMethodIndex),
      Buffer.from([0xac])
    ]),
    trySetAccessibleCode = Buffer.concat([
      Buffer.from([0x2a, 0x2a, 0xb6]), u2(isAccessibleMethodIndex),
      Buffer.from([0xb6]), u2(setAccessibleMethodIndex),
      Buffer.from([0x2a, 0xb6]), u2(isAccessibleMethodIndex),
      Buffer.from([0x99, 0x00, 0x05, 0x04, 0xac, 0x2a, 0x4c, 0x2b, 0xc1]),
      u2(constructorClassIndex),
      Buffer.from([0x99, 0x00, 0x12, 0x2b, 0xc0]), u2(constructorClassIndex),
      Buffer.from([0xb6]), u2(constructorGetDeclaringClassMethodIndex),
      Buffer.from([0x13]), u2(classClassIndex),
      Buffer.from([0xa6, 0x00, 0x05, 0x03, 0xac, 0x2a, 0x04, 0xb6]),
      u2(setAccessibleMethodIndex), Buffer.from([0x04, 0xac])
    ]),
    callerSensitiveAnnotation = Buffer.concat([
      u2(annotationsNameIndex),
      u4(6),
      u2(1),
      u2(callerSensitiveDescriptorIndex),
      u2(0)
    ]),
    accessibleObjectType = stackMapObject(accessibleObjectClassIndex),
    objectType = stackMapObject(objectClassIndex),
    classType = stackMapObject(classClassIndex),
    accessLocals = [accessibleObjectType, objectType, accessibleObjectType,
      stackMapObject(memberClassIndex), classType, Buffer.from([1])],
    accessTargetLocals = accessLocals.concat([objectType]),
    canAccessFrames = fullFrameStackMapTable(stackMapNameIndex, [
      {pc: 14, locals: [accessibleObjectType, objectType, accessibleObjectType]},
      {pc: 57, locals: accessLocals},
      {pc: 70, locals: accessLocals},
      {pc: 78, locals: accessLocals},
      {pc: 84, locals: accessLocals},
      {pc: 96, locals: accessLocals},
      {pc: 99, locals: accessTargetLocals},
      {pc: 108, locals: accessTargetLocals},
      {pc: 133, locals: accessTargetLocals.concat([classType])}
    ]),
    trySetAccessibleFrames = fullFrameStackMapTable(stackMapNameIndex, [
      {pc: 17, locals: [accessibleObjectType]},
      {pc: 41, locals: [accessibleObjectType, accessibleObjectType]}
    ]),
    canAccessMethod = Buffer.concat([
      u2(0x0011),
      u2(canAccessNameIndex),
      u2(canAccessDescriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(12 + canAccessCode.length + canAccessFrames.length),
      u2(4),
      u2(8),
      u4(canAccessCode.length),
      canAccessCode,
      u2(0),
      u2(1),
      canAccessFrames,
      callerSensitiveAnnotation
    ]),
    trySetAccessibleMethod = Buffer.concat([
      u2(0x0011),
      u2(trySetAccessibleNameIndex),
      u2(trySetAccessibleDescriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(12 + trySetAccessibleCode.length + trySetAccessibleFrames.length),
      u2(2),
      u2(2),
      u4(trySetAccessibleCode.length),
      trySetAccessibleCode,
      u2(0),
      u2(1),
      trySetAccessibleFrames,
      callerSensitiveAnnotation
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + 2),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    canAccessMethod,
    trySetAccessibleMethod,
    withConstants.slice(methods.endOffset)
  ]);
}

function addAnnotatedOwnerTypeModernOverlay(data: Buffer, typeStr: string): Buffer {
  var cp = constantPoolEnd(data),
    constants: Buffer[] = [],
    nextIndex = cp.count;

  function addConstant(constant: Buffer): number {
    constants.push(constant);
    return nextIndex++;
  }

  function addUtf8(value: string): number {
    return addConstant(utf8Constant(value));
  }

  function addClass(name: string): number {
    var nameIndex = addUtf8(name);
    return addConstant(Buffer.concat([Buffer.from([7]), u2(nameIndex)]));
  }

  function addNameAndType(name: string, descriptor: string): number {
    var nameIndex = addUtf8(name),
      descriptorIndex = addUtf8(descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([12]),
      u2(nameIndex),
      u2(descriptorIndex)
    ]));
  }

  function addMemberRef(tag: number, ownerIndex: number, name: string,
      descriptor: string): number {
    var nameAndTypeIndex = addNameAndType(name, descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([tag]),
      u2(ownerIndex),
      u2(nameAndTypeIndex)
    ]));
  }

  var ownerNameIndex = addUtf8('getAnnotatedOwnerType'),
    ownerDescriptorIndex = addUtf8('()Ljava/lang/reflect/AnnotatedType;'),
    method: Buffer;

  if (typeStr === 'Ljava/lang/reflect/AnnotatedType;') {
    var interfaceCodeNameIndex = addUtf8('Code'),
      interfaceCode = Buffer.from([0x01, 0xb0]);
    method = Buffer.concat([
      u2(0x0001),
      u2(ownerNameIndex),
      u2(ownerDescriptorIndex),
      u2(1),
      u2(interfaceCodeNameIndex),
      u4(12 + interfaceCode.length),
      u2(1),
      u2(1),
      u4(interfaceCode.length),
      interfaceCode,
      u2(0),
      u2(0)
    ]);
  } else if (typeStr.indexOf('Ljava/lang/reflect/Annotated') === 0) {
    method = Buffer.concat([
      u2(0x0401),
      u2(ownerNameIndex),
      u2(ownerDescriptorIndex),
      u2(0)
    ]);
  } else {
    var codeNameIndex = addUtf8('Code');
    if (typeStr ===
        'Lsun/reflect/annotation/AnnotatedTypeFactory$AnnotatedArrayTypeImpl;' ||
        typeStr ===
        'Lsun/reflect/annotation/AnnotatedTypeFactory$AnnotatedTypeVariableImpl;' ||
        typeStr ===
        'Lsun/reflect/annotation/AnnotatedTypeFactory$AnnotatedWildcardTypeImpl;') {
      var nullCode = Buffer.from([0x01, 0xb0]);
      method = Buffer.concat([
        u2(0x0001),
        u2(ownerNameIndex),
        u2(ownerDescriptorIndex),
        u2(1),
        u2(codeNameIndex),
        u4(12 + nullCode.length),
        u2(1),
        u2(1),
        u4(nullCode.length),
        nullCode,
        u2(0),
        u2(0)
      ]);
    } else {
      var baseImplClassIndex = addClass(
          'sun/reflect/annotation/AnnotatedTypeFactory$AnnotatedTypeBaseImpl'),
        parameterizedImplClassIndex = addClass(
          'sun/reflect/annotation/AnnotatedTypeFactory$AnnotatedParameterizedTypeImpl'),
        classClassIndex = addClass('java/lang/Class'),
        parameterizedTypeClassIndex = addClass('java/lang/reflect/ParameterizedType'),
        illegalStateExceptionClassIndex = addClass('java/lang/IllegalStateException'),
        locationInfoClassIndex = addClass(
          'sun/reflect/annotation/TypeAnnotation$LocationInfo'),
        typeAnnotationClassIndex = addClass('sun/reflect/annotation/TypeAnnotation'),
        cannotComputeOwnerStringIndex = addConstant(Buffer.concat([
          Buffer.from([8]),
          u2(addUtf8("Can't compute owner"))
        ])),
        getTypeMethodIndex = addMemberRef(
          10, baseImplClassIndex, 'getType', '()Ljava/lang/reflect/Type;'),
        getLocationMethodIndex = addMemberRef(
          10, baseImplClassIndex, 'getLocation',
          '()Lsun/reflect/annotation/TypeAnnotation$LocationInfo;'),
        getTypeAnnotationsMethodIndex = addMemberRef(
          10, baseImplClassIndex, 'getTypeAnnotations',
          '()[Lsun/reflect/annotation/TypeAnnotation;'),
        getDeclMethodIndex = addMemberRef(
          10, baseImplClassIndex, 'getDecl', '()Ljava/lang/reflect/AnnotatedElement;'),
        classGetDeclaringClassMethodIndex = addMemberRef(
          10, classClassIndex, 'getDeclaringClass', '()Ljava/lang/Class;'),
        parameterizedGetOwnerTypeMethodIndex = addMemberRef(
          11, parameterizedTypeClassIndex, 'getOwnerType', '()Ljava/lang/reflect/Type;'),
        popLocationMethodIndex = addMemberRef(
          10, locationInfoClassIndex, 'popLocation',
          '(B)Lsun/reflect/annotation/TypeAnnotation$LocationInfo;'),
        filterMethodIndex = addMemberRef(
          10, locationInfoClassIndex, 'filter',
          '([Lsun/reflect/annotation/TypeAnnotation;)[Lsun/reflect/annotation/TypeAnnotation;'),
        baseLocationFieldIndex = addMemberRef(
          9, locationInfoClassIndex, 'BASE_LOCATION',
          'Lsun/reflect/annotation/TypeAnnotation$LocationInfo;'),
        baseConstructorIndex = addMemberRef(
          10, baseImplClassIndex, '<init>',
          '(Ljava/lang/reflect/Type;Lsun/reflect/annotation/TypeAnnotation$LocationInfo;[Lsun/reflect/annotation/TypeAnnotation;[Lsun/reflect/annotation/TypeAnnotation;Ljava/lang/reflect/AnnotatedElement;)V'),
        parameterizedConstructorIndex = addMemberRef(
          10, parameterizedImplClassIndex, '<init>',
          '(Ljava/lang/reflect/ParameterizedType;Lsun/reflect/annotation/TypeAnnotation$LocationInfo;[Lsun/reflect/annotation/TypeAnnotation;[Lsun/reflect/annotation/TypeAnnotation;Ljava/lang/reflect/AnnotatedElement;)V'),
        illegalStateConstructorIndex = addMemberRef(
          10, illegalStateExceptionClassIndex, '<init>', '(Ljava/lang/String;)V'),
        stackMapNameIndex = addUtf8('StackMapTable'),
        typeClassIndex = addClass('java/lang/reflect/Type'),
        annotationsClassIndex = addClass('[Lsun/reflect/annotation/TypeAnnotation;'),
        ownerCode: Buffer;

      if (typeStr ===
          'Lsun/reflect/annotation/AnnotatedTypeFactory$AnnotatedTypeBaseImpl;') {
        ownerCode = Buffer.concat([
          Buffer.from([0x2a, 0xb6]), u2(getTypeMethodIndex), Buffer.from([0x4c, 0x2b, 0xc1]),
          u2(classClassIndex), Buffer.from([0x9a, 0x00, 0x0e, 0xbb]),
          u2(illegalStateExceptionClassIndex), Buffer.from([0x59, 0x13]),
          u2(cannotComputeOwnerStringIndex), Buffer.from([0xb7]),
          u2(illegalStateConstructorIndex), Buffer.from([0xbf, 0x2b, 0xc0]),
          u2(classClassIndex), Buffer.from([0xb6]), u2(classGetDeclaringClassMethodIndex),
          Buffer.from([0x4d, 0x2c, 0xc7, 0x00, 0x05, 0x01, 0xb0, 0x2a, 0xb6]),
          u2(getLocationMethodIndex), Buffer.from([0x04, 0xb6]), u2(popLocationMethodIndex),
          Buffer.from([0x4e, 0x2d, 0xc7, 0x00, 0x14, 0xb2]), u2(baseLocationFieldIndex),
          Buffer.from([0x4e, 0x03, 0xbd]), u2(typeAnnotationClassIndex),
          Buffer.from([0x3a, 0x04, 0x19, 0x04, 0x3a, 0x05, 0xa7, 0x00, 0x11,
            0x2a, 0xb6]), u2(getTypeAnnotationsMethodIndex),
          Buffer.from([0x3a, 0x04, 0x2d, 0x19, 0x04, 0xb6]), u2(filterMethodIndex),
          Buffer.from([0x3a, 0x05, 0xbb]), u2(baseImplClassIndex),
          Buffer.from([0x59, 0x2c, 0x2d, 0x19, 0x05, 0x19, 0x04, 0x2a, 0xb6]),
          u2(getDeclMethodIndex), Buffer.from([0xb7]), u2(baseConstructorIndex),
          Buffer.from([0xb0])
        ]);
      } else {
        ownerCode = Buffer.concat([
          Buffer.from([0x2a, 0xb6]), u2(getTypeMethodIndex), Buffer.from([0xc0]),
          u2(parameterizedTypeClassIndex), Buffer.from([0x4c, 0x2b, 0xb9]),
          u2(parameterizedGetOwnerTypeMethodIndex), Buffer.from([0x01, 0x00, 0x4d,
            0x2c, 0xc7, 0x00, 0x05, 0x01, 0xb0, 0x2a, 0xb6]),
          u2(getLocationMethodIndex), Buffer.from([0x04, 0xb6]), u2(popLocationMethodIndex),
          Buffer.from([0x4e, 0x2d, 0xc7, 0x00, 0x14, 0xb2]), u2(baseLocationFieldIndex),
          Buffer.from([0x4e, 0x03, 0xbd]), u2(typeAnnotationClassIndex),
          Buffer.from([0x3a, 0x04, 0x19, 0x04, 0x3a, 0x05, 0xa7, 0x00, 0x11,
            0x2a, 0xb6]), u2(getTypeAnnotationsMethodIndex),
          Buffer.from([0x3a, 0x04, 0x2d, 0x19, 0x04, 0xb6]), u2(filterMethodIndex),
          Buffer.from([0x3a, 0x05, 0x2c, 0xc1]), u2(parameterizedTypeClassIndex),
          Buffer.from([0x99, 0x00, 0x18, 0xbb]), u2(parameterizedImplClassIndex),
          Buffer.from([0x59, 0x2c, 0xc0]), u2(parameterizedTypeClassIndex),
          Buffer.from([0x2d, 0x19, 0x05, 0x19, 0x04, 0x2a, 0xb6]),
          u2(getDeclMethodIndex), Buffer.from([0xb7]), u2(parameterizedConstructorIndex),
          Buffer.from([0xb0, 0xbb]), u2(baseImplClassIndex),
          Buffer.from([0x59, 0x2c, 0x2d, 0x19, 0x05, 0x19, 0x04, 0x2a, 0xb6]),
          u2(getDeclMethodIndex), Buffer.from([0xb7]), u2(baseConstructorIndex),
          Buffer.from([0xb0])
        ]);
      }

      var typeType = stackMapObject(typeClassIndex),
        locationType = stackMapObject(locationInfoClassIndex),
        annotationsType = stackMapObject(annotationsClassIndex),
        baseOwner = typeStr === 'Lsun/reflect/annotation/AnnotatedTypeFactory$AnnotatedTypeBaseImpl;',
        ownerLocals = baseOwner ? [stackMapObject(baseImplClassIndex), typeType,
          stackMapObject(classClassIndex)] : [stackMapObject(parameterizedImplClassIndex),
          stackMapObject(parameterizedTypeClassIndex), typeType],
        locatedOwnerLocals = ownerLocals.concat([locationType]),
        annotatedOwnerLocals = locatedOwnerLocals.concat([annotationsType, annotationsType]),
        ownerFrames = fullFrameStackMapTable(stackMapNameIndex, baseOwner ? [
          {pc: 23, locals: ownerLocals.slice(0, 2)},
          {pc: 37, locals: ownerLocals},
          {pc: 67, locals: locatedOwnerLocals},
          {pc: 81, locals: annotatedOwnerLocals}
        ] : [
          {pc: 21, locals: ownerLocals},
          {pc: 51, locals: locatedOwnerLocals},
          {pc: 65, locals: annotatedOwnerLocals},
          {pc: 93, locals: annotatedOwnerLocals}
        ]);
      method = Buffer.concat([
        u2(0x0001),
        u2(ownerNameIndex),
        u2(ownerDescriptorIndex),
        u2(1),
        u2(codeNameIndex),
        u4(12 + ownerCode.length + ownerFrames.length),
        u2(7),
        u2(6),
        u4(ownerCode.length),
        ownerCode,
        u2(0),
        u2(1),
        ownerFrames
      ]);
    }
  }

  var extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(nextIndex),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + 1),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    method,
    withConstants.slice(methods.endOffset)
  ]);
}

/** Java 8 omitted the implicit Object upper bound of a lower-bounded wildcard.
 * Its annotations belong only to the lower bound, never to that implicit bound. */
function addAnnotatedWildcardBoundsModernOverlay(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    constants: Buffer[] = [],
    nextIndex = cp.count;

  function addConstant(constant: Buffer): number {
    constants.push(constant);
    return nextIndex++;
  }

  function addUtf8(value: string): number {
    return addConstant(utf8Constant(value));
  }

  function addClass(name: string): number {
    var nameIndex = addUtf8(name);
    return addConstant(Buffer.concat([Buffer.from([7]), u2(nameIndex)]));
  }

  function addMemberRef(tag: number, ownerIndex: number, name: string,
      descriptor: string): number {
    var nameIndex = addUtf8(name),
      descriptorIndex = addUtf8(descriptor),
      nameAndTypeIndex = addConstant(Buffer.concat([
        Buffer.from([12]), u2(nameIndex), u2(descriptorIndex)
      ]));
    return addConstant(Buffer.concat([
      Buffer.from([tag]), u2(ownerIndex), u2(nameAndTypeIndex)
    ]));
  }

  var codeNameIndex = addUtf8('Code'),
    stackMapNameIndex = addUtf8('StackMapTable'),
    wildcardImplClassIndex = addClass(
      'sun/reflect/annotation/AnnotatedTypeFactory$AnnotatedWildcardTypeImpl'),
    baseImplClassIndex = addClass(
      'sun/reflect/annotation/AnnotatedTypeFactory$AnnotatedTypeBaseImpl'),
    wildcardTypeClassIndex = addClass('java/lang/reflect/WildcardType'),
    annotatedTypeClassIndex = addClass('java/lang/reflect/AnnotatedType'),
    objectClassIndex = addClass('java/lang/Object'),
    typeAnnotationClassIndex = addClass('sun/reflect/annotation/TypeAnnotation'),
    locationClassIndex = addClass('sun/reflect/annotation/TypeAnnotation$LocationInfo'),
    factoryClassIndex = addClass('sun/reflect/annotation/AnnotatedTypeFactory'),
    hasUpperBoundsMethodIndex = addMemberRef(
      10, wildcardImplClassIndex, 'hasUpperBounds', '()Z'),
    getWildcardTypeMethodIndex = addMemberRef(
      10, wildcardImplClassIndex, 'getWildcardType', '()Ljava/lang/reflect/WildcardType;'),
    getUpperBoundsMethodIndex = addMemberRef(
      11, wildcardTypeClassIndex, 'getUpperBounds', '()[Ljava/lang/reflect/Type;'),
    getAnnotatedBoundsMethodIndex = addMemberRef(
      10, wildcardImplClassIndex, 'getAnnotatedBounds',
      '([Ljava/lang/reflect/Type;)[Ljava/lang/reflect/AnnotatedType;'),
    baseLocationFieldIndex = addMemberRef(
      9, locationClassIndex, 'BASE_LOCATION',
      'Lsun/reflect/annotation/TypeAnnotation$LocationInfo;'),
    getDeclMethodIndex = addMemberRef(
      10, baseImplClassIndex, 'getDecl', '()Ljava/lang/reflect/AnnotatedElement;'),
    buildAnnotatedTypeMethodIndex = addMemberRef(
      10, factoryClassIndex, 'buildAnnotatedType',
      '(Ljava/lang/reflect/Type;Lsun/reflect/annotation/TypeAnnotation$LocationInfo;[Lsun/reflect/annotation/TypeAnnotation;[Lsun/reflect/annotation/TypeAnnotation;Ljava/lang/reflect/AnnotatedElement;)Ljava/lang/reflect/AnnotatedType;'),
    code = Buffer.concat([
      Buffer.from([0x2a, 0xb7]), u2(hasUpperBoundsMethodIndex),
      Buffer.from([0x9a, 0x00, 0x20, 0x04, 0xbd]), u2(annotatedTypeClassIndex),
      Buffer.from([0x59, 0x03, 0x13]), u2(objectClassIndex),
      Buffer.from([0xb2]), u2(baseLocationFieldIndex),
      Buffer.from([0x03, 0xbd]), u2(typeAnnotationClassIndex),
      Buffer.from([0x03, 0xbd]), u2(typeAnnotationClassIndex),
      Buffer.from([0x2a, 0xb6]), u2(getDeclMethodIndex),
      Buffer.from([0xb8]), u2(buildAnnotatedTypeMethodIndex),
      Buffer.from([0x53, 0xb0, 0x2a, 0x2a, 0xb7]), u2(getWildcardTypeMethodIndex),
      Buffer.from([0xb9]), u2(getUpperBoundsMethodIndex), Buffer.from([0x01, 0x00, 0xb7]),
      u2(getAnnotatedBoundsMethodIndex), Buffer.from([0xb0])
    ]),
    frames = fullFrameStackMapTable(stackMapNameIndex, [
      {pc: 36, locals: [stackMapObject(wildcardImplClassIndex)]}
    ]),
    extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([
      data.slice(0, 8), u2(nextIndex), data.slice(10, cp.offset),
      extraConstants, data.slice(cp.offset)
    ]);

  return replaceMethodCode(withConstants, cp.offset + extraConstants.length,
    'getAnnotatedUpperBounds', '()[Ljava/lang/reflect/AnnotatedType;',
    codeNameIndex, 8, 1, code, undefined, undefined, [frames]);
}

function addTypeAnnotationLocationInfoModernOverlay(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    constants: Buffer[] = [],
    nextIndex = cp.count;

  function addConstant(constant: Buffer): number {
    constants.push(constant);
    return nextIndex++;
  }

  function addUtf8(value: string): number {
    return addConstant(utf8Constant(value));
  }

  function addClass(name: string): number {
    var nameIndex = addUtf8(name);
    return addConstant(Buffer.concat([Buffer.from([7]), u2(nameIndex)]));
  }

  function addNameAndType(name: string, descriptor: string): number {
    var nameIndex = addUtf8(name),
      descriptorIndex = addUtf8(descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([12]),
      u2(nameIndex),
      u2(descriptorIndex)
    ]));
  }

  function addMemberRef(tag: number, ownerIndex: number, name: string,
      descriptor: string): number {
    var nameAndTypeIndex = addNameAndType(name, descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([tag]),
      u2(ownerIndex),
      u2(nameAndTypeIndex)
    ]));
  }

  var codeNameIndex = addUtf8('Code'),
    popNameIndex = addUtf8('popLocation'),
    popDescriptorIndex = addUtf8(
      '(B)Lsun/reflect/annotation/TypeAnnotation$LocationInfo;'),
    locationInfoClassIndex = addClass(
      'sun/reflect/annotation/TypeAnnotation$LocationInfo'),
    locationClassIndex = addClass(
      'sun/reflect/annotation/TypeAnnotation$LocationInfo$Location'),
    systemClassIndex = addClass('java/lang/System'),
    depthFieldIndex = addMemberRef(9, locationInfoClassIndex, 'depth', 'I'),
    locationsFieldIndex = addMemberRef(
      9, locationInfoClassIndex, 'locations',
      '[Lsun/reflect/annotation/TypeAnnotation$LocationInfo$Location;'),
    tagFieldIndex = addMemberRef(9, locationClassIndex, 'tag', 'B'),
    arraycopyMethodIndex = addMemberRef(
      10, systemClassIndex, 'arraycopy', '(Ljava/lang/Object;ILjava/lang/Object;II)V'),
    constructorIndex = addMemberRef(
      10, locationInfoClassIndex, '<init>',
      '(I[Lsun/reflect/annotation/TypeAnnotation$LocationInfo$Location;)V'),
    stackMapNameIndex = addUtf8('StackMapTable'),
    popCode = Buffer.concat([
      Buffer.from([0x2a, 0xb4]), u2(depthFieldIndex),
      Buffer.from([0x99, 0x00, 0x15, 0x2a, 0xb4]), u2(locationsFieldIndex),
      Buffer.from([0x2a, 0xb4]), u2(depthFieldIndex),
      Buffer.from([0x04, 0x64, 0x32, 0xb4]), u2(tagFieldIndex),
      Buffer.from([0x1b, 0x9f, 0x00, 0x05, 0x01, 0xb0, 0x2a, 0xb4]),
      u2(depthFieldIndex), Buffer.from([0x04, 0x64, 0xbd]), u2(locationClassIndex),
      Buffer.from([0x4d, 0x2a, 0xb4]), u2(locationsFieldIndex),
      Buffer.from([0x03, 0x2c, 0x03, 0x2a, 0xb4]), u2(depthFieldIndex),
      Buffer.from([0x04, 0x64, 0xb8]), u2(arraycopyMethodIndex),
      Buffer.from([0xbb]), u2(locationInfoClassIndex), Buffer.from([0x59, 0x2a, 0xb4]),
      u2(depthFieldIndex), Buffer.from([0x04, 0x64, 0x2c, 0xb7]),
      u2(constructorIndex), Buffer.from([0xb0])
    ]),
    popLocals = [stackMapObject(locationInfoClassIndex), Buffer.from([1])],
    popFrames = fullFrameStackMapTable(stackMapNameIndex, [
      {pc: 25, locals: popLocals},
      {pc: 27, locals: popLocals}
    ]),
    method = Buffer.concat([
      u2(0x0001),
      u2(popNameIndex),
      u2(popDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + popCode.length + popFrames.length),
      u2(6),
      u2(3),
      u4(popCode.length),
      popCode,
      u2(0),
      u2(1),
      popFrames
    ]),
    extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(nextIndex),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + 1),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    method,
    withConstants.slice(methods.endOffset)
  ]);
}

function addAnnotatedTypeFactoryNestingModernOverlay(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    constants: Buffer[] = [],
    nextIndex = cp.count;

  function addConstant(constant: Buffer): number {
    constants.push(constant);
    return nextIndex++;
  }

  function addUtf8(value: string): number {
    return addConstant(utf8Constant(value));
  }

  function addClass(name: string): number {
    var nameIndex = addUtf8(name);
    return addConstant(Buffer.concat([Buffer.from([7]), u2(nameIndex)]));
  }

  function addNameAndType(name: string, descriptor: string): number {
    var nameIndex = addUtf8(name),
      descriptorIndex = addUtf8(descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([12]),
      u2(nameIndex),
      u2(descriptorIndex)
    ]));
  }

  function addMemberRef(tag: number, ownerIndex: number, name: string,
      descriptor: string): number {
    var nameAndTypeIndex = addNameAndType(name, descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([tag]),
      u2(ownerIndex),
      u2(nameAndTypeIndex)
    ]));
  }

  var codeNameIndex = addUtf8('Code'),
    factoryClassIndex = addClass('sun/reflect/annotation/AnnotatedTypeFactory'),
    classClassIndex = addClass('java/lang/Class'),
    parameterizedTypeClassIndex = addClass('java/lang/reflect/ParameterizedType'),
    modifierClassIndex = addClass('java/lang/reflect/Modifier'),
    locationInfoClassIndex = addClass(
      'sun/reflect/annotation/TypeAnnotation$LocationInfo'),
    isArrayMethodIndex = addMemberRef(
      10, factoryClassIndex, 'isArray', '(Ljava/lang/reflect/Type;)Z'),
    addNestingMethodIndex = addMemberRef(
      10, factoryClassIndex, 'addNesting',
      '(Ljava/lang/reflect/Type;Lsun/reflect/annotation/TypeAnnotation$LocationInfo;)Lsun/reflect/annotation/TypeAnnotation$LocationInfo;'),
    classGetEnclosingClassMethodIndex = addMemberRef(
      10, classClassIndex, 'getEnclosingClass', '()Ljava/lang/Class;'),
    classGetModifiersMethodIndex = addMemberRef(
      10, classClassIndex, 'getModifiers', '()I'),
    modifierIsStaticMethodIndex = addMemberRef(
      10, modifierClassIndex, 'isStatic', '(I)Z'),
    pushInnerMethodIndex = addMemberRef(
      10, locationInfoClassIndex, 'pushInner',
      '()Lsun/reflect/annotation/TypeAnnotation$LocationInfo;'),
    getOwnerTypeMethodIndex = addMemberRef(
      11, parameterizedTypeClassIndex, 'getOwnerType', '()Ljava/lang/reflect/Type;'),
    getRawTypeMethodIndex = addMemberRef(
      11, parameterizedTypeClassIndex, 'getRawType', '()Ljava/lang/reflect/Type;'),
    stackMapNameIndex = addUtf8('StackMapTable'),
    typeClassIndex = addClass('java/lang/reflect/Type'),
    nestingCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]), u2(isArrayMethodIndex),
      Buffer.from([0x99, 0x00, 0x05, 0x2b, 0xb0, 0x2a, 0xc1]), u2(classClassIndex),
      Buffer.from([0x99, 0x00, 0x29, 0x2a, 0xc0]), u2(classClassIndex),
      Buffer.from([0x4d, 0x2c, 0xb6]), u2(classGetEnclosingClassMethodIndex),
      Buffer.from([0xc7, 0x00, 0x05, 0x2b, 0xb0, 0x2c, 0xb6]),
      u2(classGetModifiersMethodIndex), Buffer.from([0xb8]), u2(modifierIsStaticMethodIndex),
      Buffer.from([0x99, 0x00, 0x05, 0x2b, 0xb0, 0x2c, 0xb6]),
      u2(classGetEnclosingClassMethodIndex), Buffer.from([0x2b, 0xb6]),
      u2(pushInnerMethodIndex), Buffer.from([0xb8]), u2(addNestingMethodIndex),
      Buffer.from([0xb0, 0x2a, 0xc1]), u2(parameterizedTypeClassIndex),
      Buffer.from([0x99, 0x00, 0x41, 0x2a, 0xc0]), u2(parameterizedTypeClassIndex),
      Buffer.from([0x4d, 0x2c, 0xb9]), u2(getOwnerTypeMethodIndex),
      Buffer.from([0x01, 0x00, 0xc7, 0x00, 0x05, 0x2b, 0xb0, 0x2c, 0xb9]),
      u2(getRawTypeMethodIndex), Buffer.from([0x01, 0x00, 0xc1]), u2(classClassIndex),
      Buffer.from([0x99, 0x00, 0x17, 0x2c, 0xb9]), u2(getRawTypeMethodIndex),
      Buffer.from([0x01, 0x00, 0xc0]), u2(classClassIndex), Buffer.from([0xb6]),
      u2(classGetModifiersMethodIndex), Buffer.from([0xb8]), u2(modifierIsStaticMethodIndex),
      Buffer.from([0x99, 0x00, 0x05, 0x2b, 0xb0, 0x2c, 0xb9]),
      u2(getOwnerTypeMethodIndex), Buffer.from([0x01, 0x00, 0x2b, 0xb6]),
      u2(pushInnerMethodIndex), Buffer.from([0xb8]), u2(addNestingMethodIndex),
      Buffer.from([0xb0, 0x2b, 0xb0])
    ]),
    nestingLocals = [stackMapObject(typeClassIndex), stackMapObject(locationInfoClassIndex)],
    classNestingLocals = nestingLocals.concat([stackMapObject(classClassIndex)]),
    parameterizedNestingLocals = nestingLocals.concat([stackMapObject(parameterizedTypeClassIndex)]),
    nestingFrames = fullFrameStackMapTable(stackMapNameIndex, [
      {pc: 9, locals: nestingLocals},
      {pc: 30, locals: classNestingLocals},
      {pc: 42, locals: classNestingLocals},
      {pc: 54, locals: nestingLocals},
      {pc: 77, locals: parameterizedNestingLocals},
      {pc: 109, locals: parameterizedNestingLocals},
      {pc: 123, locals: nestingLocals}
    ]),
    extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(nextIndex),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]);

  return replaceMethodCode(
    withConstants,
    cp.offset + extraConstants.length,
    'addNesting',
    '(Ljava/lang/reflect/Type;Lsun/reflect/annotation/TypeAnnotation$LocationInfo;)Lsun/reflect/annotation/TypeAnnotation$LocationInfo;',
    codeNameIndex,
    2,
    3,
    nestingCode, undefined, undefined, [nestingFrames]);
}

function addParameterizedTypeImplModernOverlay(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    constants: Buffer[] = [],
    nextIndex = cp.count;

  function addConstant(constant: Buffer): number {
    constants.push(constant);
    return nextIndex++;
  }

  function addUtf8(value: string): number {
    return addConstant(utf8Constant(value));
  }

  function addClass(name: string): number {
    var nameIndex = addUtf8(name);
    return addConstant(Buffer.concat([Buffer.from([7]), u2(nameIndex)]));
  }

  function addString(value: string): number {
    var valueIndex = addUtf8(value);
    return addConstant(Buffer.concat([Buffer.from([8]), u2(valueIndex)]));
  }

  function addNameAndType(name: string, descriptor: string): number {
    var nameIndex = addUtf8(name),
      descriptorIndex = addUtf8(descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([12]),
      u2(nameIndex),
      u2(descriptorIndex)
    ]));
  }

  function addMemberRef(tag: number, ownerIndex: number, name: string,
      descriptor: string): number {
    var nameAndTypeIndex = addNameAndType(name, descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([tag]),
      u2(ownerIndex),
      u2(nameAndTypeIndex)
    ]));
  }

  var codeNameIndex = addUtf8('Code'),
    dollarStringIndex = addString('$'),
    emptyStringIndex = addString(''),
    separatorStringIndex = addString(', '),
    prefixStringIndex = addString('<'),
    suffixStringIndex = addString('>'),
    parameterizedTypeImplClassIndex = addClass(
      'sun/reflect/generics/reflectiveObjects/ParameterizedTypeImpl'),
    stringBuilderClassIndex = addClass('java/lang/StringBuilder'),
    typeClassIndex = addClass('java/lang/reflect/Type'),
    classClassIndex = addClass('java/lang/Class'),
    stringClassIndex = addClass('java/lang/String'),
    stringJoinerClassIndex = addClass('java/util/StringJoiner'),
    stringBuilderConstructorIndex = addMemberRef(
      10, stringBuilderClassIndex, '<init>', '()V'),
    ownerTypeFieldIndex = addMemberRef(
      9, parameterizedTypeImplClassIndex, 'ownerType', 'Ljava/lang/reflect/Type;'),
    typeNameMethodIndex = addMemberRef(
      11, typeClassIndex, 'getTypeName', '()Ljava/lang/String;'),
    stringBuilderAppendIndex = addMemberRef(
      10, stringBuilderClassIndex, 'append',
      '(Ljava/lang/String;)Ljava/lang/StringBuilder;'),
    rawTypeFieldIndex = addMemberRef(
      9, parameterizedTypeImplClassIndex, 'rawType', 'Ljava/lang/Class;'),
    classGetNameMethodIndex = addMemberRef(
      10, classClassIndex, 'getName', '()Ljava/lang/String;'),
    stringBuilderToStringIndex = addMemberRef(
      10, stringBuilderClassIndex, 'toString', '()Ljava/lang/String;'),
    stringReplaceMethodIndex = addMemberRef(
      10, stringClassIndex, 'replace',
      '(Ljava/lang/CharSequence;Ljava/lang/CharSequence;)Ljava/lang/String;'),
    classGetSimpleNameMethodIndex = addMemberRef(
      10, classClassIndex, 'getSimpleName', '()Ljava/lang/String;'),
    actualTypeArgumentsFieldIndex = addMemberRef(
      9, parameterizedTypeImplClassIndex, 'actualTypeArguments',
      '[Ljava/lang/reflect/Type;'),
    stringJoinerConstructorIndex = addMemberRef(
      10, stringJoinerClassIndex, '<init>',
      '(Ljava/lang/CharSequence;Ljava/lang/CharSequence;Ljava/lang/CharSequence;)V'),
    stringJoinerSetEmptyValueIndex = addMemberRef(
      10, stringJoinerClassIndex, 'setEmptyValue',
      '(Ljava/lang/CharSequence;)Ljava/util/StringJoiner;'),
    stringJoinerAddIndex = addMemberRef(
      10, stringJoinerClassIndex, 'add',
      '(Ljava/lang/CharSequence;)Ljava/util/StringJoiner;'),
    stringJoinerToStringIndex = addMemberRef(
      10, stringJoinerClassIndex, 'toString', '()Ljava/lang/String;'),
    stackMapNameIndex = addUtf8('StackMapTable'),
    typesClassIndex = addClass('[Ljava/lang/reflect/Type;');

  if (dollarStringIndex > 255 || emptyStringIndex > 255 ||
      separatorStringIndex > 255 || prefixStringIndex > 255 || suffixStringIndex > 255) {
    throw new Error('ParameterizedTypeImpl string constants exceed ldc range');
  }

  var extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(nextIndex),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    code = Buffer.concat([
      Buffer.from([0xbb]), u2(stringBuilderClassIndex),
      Buffer.from([0x59, 0xb7]), u2(stringBuilderConstructorIndex),
      Buffer.from([0x4c, 0x2a, 0xb4]), u2(ownerTypeFieldIndex),
      Buffer.from([0xc6, 0x00, 0x64, 0x2b, 0x2a, 0xb4]), u2(ownerTypeFieldIndex),
      Buffer.from([0xb9]), u2(typeNameMethodIndex), Buffer.from([0x01, 0x00]),
      Buffer.from([0xb6]), u2(stringBuilderAppendIndex),
      Buffer.from([0x57, 0x2b, 0x12, dollarStringIndex, 0xb6]), u2(stringBuilderAppendIndex),
      Buffer.from([0x57, 0x2a, 0xb4]), u2(ownerTypeFieldIndex),
      Buffer.from([0xc1]), u2(parameterizedTypeImplClassIndex),
      Buffer.from([0x99, 0x00, 0x36, 0x2b, 0x2a, 0xb4]), u2(rawTypeFieldIndex),
      Buffer.from([0xb6]), u2(classGetNameMethodIndex),
      Buffer.from([0xbb]), u2(stringBuilderClassIndex),
      Buffer.from([0x59, 0xb7]), u2(stringBuilderConstructorIndex),
      Buffer.from([0x2a, 0xb4]), u2(ownerTypeFieldIndex),
      Buffer.from([0xc0]), u2(parameterizedTypeImplClassIndex),
      Buffer.from([0xb4]), u2(rawTypeFieldIndex),
      Buffer.from([0xb6]), u2(classGetNameMethodIndex),
      Buffer.from([0xb6]), u2(stringBuilderAppendIndex),
      Buffer.from([0x12, dollarStringIndex, 0xb6]), u2(stringBuilderAppendIndex),
      Buffer.from([0xb6]), u2(stringBuilderToStringIndex),
      Buffer.from([0x12, emptyStringIndex, 0xb6]), u2(stringReplaceMethodIndex),
      Buffer.from([0xb6]), u2(stringBuilderAppendIndex),
      Buffer.from([0x57, 0xa7, 0x00, 0x1e, 0x2b, 0x2a, 0xb4]), u2(rawTypeFieldIndex),
      Buffer.from([0xb6]), u2(classGetSimpleNameMethodIndex),
      Buffer.from([0xb6]), u2(stringBuilderAppendIndex),
      Buffer.from([0x57, 0xa7, 0x00, 0x0f, 0x2b, 0x2a, 0xb4]), u2(rawTypeFieldIndex),
      Buffer.from([0xb6]), u2(classGetNameMethodIndex),
      Buffer.from([0xb6]), u2(stringBuilderAppendIndex),
      Buffer.from([0x57, 0x2a, 0xb4]), u2(actualTypeArgumentsFieldIndex),
      Buffer.from([0xc6, 0x00, 0x4c, 0xbb]), u2(stringJoinerClassIndex),
      Buffer.from([0x59, 0x12, separatorStringIndex, 0x12, prefixStringIndex,
        0x12, suffixStringIndex, 0xb7]), u2(stringJoinerConstructorIndex),
      Buffer.from([0x4d, 0x2c, 0x12, emptyStringIndex, 0xb6]), u2(stringJoinerSetEmptyValueIndex),
      Buffer.from([0x57, 0x2a, 0xb4]), u2(actualTypeArgumentsFieldIndex),
      Buffer.from([0x4e, 0x2d, 0xbe, 0x36, 0x04, 0x03, 0x36, 0x05,
        0x15, 0x05, 0x15, 0x04, 0xa2, 0x00, 0x1b, 0x2d, 0x15, 0x05,
        0x32, 0x3a, 0x06, 0x2c, 0x19, 0x06, 0xb9]),
      u2(typeNameMethodIndex), Buffer.from([0x01, 0x00, 0xb6]), u2(stringJoinerAddIndex),
      Buffer.from([0x57, 0x84, 0x05, 0x01, 0xa7, 0xff, 0xe4, 0x2b, 0x2c, 0xb6]),
      u2(stringJoinerToStringIndex), Buffer.from([0xb6]), u2(stringBuilderAppendIndex),
      Buffer.from([0x57, 0x2b, 0xb6]), u2(stringBuilderToStringIndex),
      Buffer.from([0xb0])
    ]);

  var toStringLocals = [stackMapObject(parameterizedTypeImplClassIndex), stackMapObject(stringBuilderClassIndex)],
    loopLocals = toStringLocals.concat([stackMapObject(stringJoinerClassIndex), stackMapObject(typesClassIndex),
      Buffer.from([1]), Buffer.from([1])]),
    toStringFrames = fullFrameStackMapTable(stackMapNameIndex, [
      {pc: 97, locals: toStringLocals},
      {pc: 112, locals: toStringLocals},
      {pc: 124, locals: toStringLocals},
      {pc: 164, locals: loopLocals},
      {pc: 195, locals: loopLocals},
      {pc: 204, locals: toStringLocals}
    ]);
  return replaceMethodCode(
    withConstants,
    cp.offset + extraConstants.length,
    'toString',
    '()Ljava/lang/String;',
    codeNameIndex,
    5,
    7,
    code, undefined, undefined, [toStringFrames]);
}

function addStaticNoopModernOverlay(data: Buffer, name: string, descriptor: string,
    maxLocals: number, annotationDescriptor: string): Buffer {
  var cp = constantPoolEnd(data),
    nameIndex = cp.count,
    descriptorIndex = cp.count + 1,
    codeNameIndex = cp.count + 2,
    annotationsNameIndex = cp.count + 3,
    annotationTypeIndex = cp.count + 4,
    extraConstants = Buffer.concat([
      utf8Constant(name),
      utf8Constant(descriptor),
      utf8Constant('Code'),
      utf8Constant('RuntimeVisibleAnnotations'),
      utf8Constant(annotationDescriptor)
    ]),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 5),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    method = Buffer.concat([
      u2(0x0009),
      u2(nameIndex),
      u2(descriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(13),
      u2(0),
      u2(maxLocals),
      u4(1),
      Buffer.from([0xb1]),
      u2(0),
      u2(0),
      u2(annotationsNameIndex),
      u4(6),
      u2(1),
      u2(annotationTypeIndex),
      u2(0)
    ]);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + 1),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    method,
    withConstants.slice(methods.endOffset)
  ]);
}

/** Named-module operations added to retained bootstrap classes. Keep
 * existing methods and Code intact, including the classpath service loader. */
function addBootstrapNative(data: Buffer, name: string, descriptor: string, signature: string, flags = 0x0109): Buffer {
  const pool = constantPoolEnd(data), table = methodsInfo(data, pool.offset);
  return Buffer.concat([data.slice(0, 8), u2(pool.count + 4), data.slice(10, pool.offset),
    utf8Constant(name), utf8Constant(descriptor), utf8Constant('Signature'), utf8Constant(signature),
    data.slice(pool.offset, table.countOffset), u2(table.count + 1),
    data.slice(table.countOffset + 2, table.endOffset), u2(flags), u2(pool.count), u2(pool.count + 1),
    u2(1), u2(pool.count + 2), u4(2), u2(pool.count + 3), data.slice(table.endOffset)]);
}

function addJavaLangClassModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    existingSignatureNameIndex = 0,
    constantOffset = 10,
    constantLength: number,
    constantTag: number;
  for (var constantIndex = 1; constantIndex < cp.count; constantIndex++) {
    constantTag = data.readUInt8(constantOffset++);
    switch (constantTag) {
      case 1:
        constantLength = data.readUInt16BE(constantOffset);
        if (data.toString('utf8', constantOffset + 2, constantOffset + 2 + constantLength) === 'Signature') {
          existingSignatureNameIndex = constantIndex;
        }
        constantOffset += 2 + constantLength;
        break;
      case 3:
      case 4:
      case 9:
      case 10:
      case 11:
      case 12:
      case 17:
      case 18:
        constantOffset += 4;
        break;
      case 5:
      case 6:
        constantOffset += 8;
        constantIndex++;
        break;
      case 7:
      case 8:
      case 16:
      case 19:
      case 20:
        constantOffset += 2;
        break;
      case 15:
        constantOffset += 3;
        break;
      default:
        throw new Error('Unknown constant-pool tag ' + constantTag);
    }
  }
  if (existingSignatureNameIndex === 0) {
    throw new Error('java.lang.Class is missing its Signature constant');
  }

  var getModuleNameIndex = cp.count,
    getModuleDescriptorIndex = cp.count + 1,
    getRecordComponentsNameIndex = cp.count + 2,
    getRecordComponentsDescriptorIndex = cp.count + 3,
    isHiddenNameIndex = cp.count + 4,
    isHiddenDescriptorIndex = cp.count + 5,
    annotationsNameIndex = cp.count + 6,
    annotationTypeIndex = cp.count + 7,
    isRecordNameIndex = cp.count + 8,
    codeNameIndex = cp.count + 9,
    helperNameIndex = cp.count + 10,
    helperClassIndex = cp.count + 11,
    helperDescriptorIndex = cp.count + 12,
    helperNameAndTypeIndex = cp.count + 13,
    helperMethodIndex = cp.count + 14,
    isSealedNameIndex = cp.count + 15,
    getPermittedSubclassesNameIndex = cp.count + 16,
    getPermittedSubclassesDescriptorIndex = cp.count + 17,
    getPermittedSubclassesHelperDescriptorIndex = cp.count + 18,
    isSealedHelperNameAndTypeIndex = cp.count + 19,
    isSealedHelperMethodIndex = cp.count + 20,
    getPermittedSubclassesHelperNameAndTypeIndex = cp.count + 21,
    getPermittedSubclassesHelperMethodIndex = cp.count + 22,
    signatureNameIndex = cp.count + 23,
    getPermittedSubclassesSignatureIndex = cp.count + 24,
    callerSensitiveTypeIndex = cp.count + 25,
    getPackageNameIndex = cp.count + 26,
    getPackageNameDescriptorIndex = cp.count + 27,
    getPackageNameHelperDescriptorIndex = cp.count + 28,
    getPackageNameHelperNameAndTypeIndex = cp.count + 29,
    getPackageNameHelperMethodIndex = cp.count + 30,
    descriptorStringNameIndex = cp.count + 31,
    descriptorStringHelperNameAndTypeIndex = cp.count + 32,
    descriptorStringHelperMethodIndex = cp.count + 33,
    ofFieldNameIndex = cp.count + 34,
    ofFieldClassIndex = cp.count + 35,
    classNameIndex = cp.count + 36,
    classClassIndex = cp.count + 37,
    componentTypeNameIndex = cp.count + 38,
    classReturnDescriptorIndex = cp.count + 39,
    classHelperDescriptorIndex = cp.count + 40,
    componentTypeHelperNameAndTypeIndex = cp.count + 41,
    componentTypeHelperMethodIndex = cp.count + 42,
    ofFieldReturnDescriptorIndex = cp.count + 43,
    componentTypeNameAndTypeIndex = cp.count + 44,
    componentTypeMethodIndex = cp.count + 45,
    classReturnSignatureIndex = cp.count + 46,
    arrayTypeNameIndex = cp.count + 47,
    arrayTypeHelperNameAndTypeIndex = cp.count + 48,
    arrayTypeHelperMethodIndex = cp.count + 49,
    arrayTypeNameAndTypeIndex = cp.count + 50,
    arrayTypeMethodIndex = cp.count + 51,
    classSignatureIndex = cp.count + 52,
    constableNameIndex = cp.count + 53,
    constableClassIndex = cp.count + 54,
    describeConstableNameIndex = cp.count + 55,
    optionalDescriptorIndex = cp.count + 56,
    describeConstableHelperDescriptorIndex = cp.count + 57,
    describeConstableHelperNameAndTypeIndex = cp.count + 58,
    describeConstableHelperMethodIndex = cp.count + 59,
    describeConstableSignatureIndex = cp.count + 60,
    extraConstants = Buffer.concat([
      utf8Constant('getModule'),
      utf8Constant('()Ljava/lang/Module;'),
      utf8Constant('getRecordComponents'),
      utf8Constant('()[Ljava/lang/reflect/RecordComponent;'),
      utf8Constant('isHidden'),
      utf8Constant('()Z'),
      utf8Constant('RuntimeVisibleAnnotations'),
      utf8Constant('Ljdk/internal/vm/annotation/IntrinsicCandidate;'),
      utf8Constant('isRecord'),
      utf8Constant('Code'),
      utf8Constant('java/lang/DoppioClass'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      utf8Constant('(Ljava/lang/Class;)Z'),
      Buffer.concat([
        Buffer.from([12]),
        u2(isRecordNameIndex),
        u2(helperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(helperNameAndTypeIndex)
      ]),
      utf8Constant('isSealed'),
      utf8Constant('getPermittedSubclasses'),
      utf8Constant('()[Ljava/lang/Class;'),
      utf8Constant('(Ljava/lang/Class;)[Ljava/lang/Class;'),
      Buffer.concat([
        Buffer.from([12]),
        u2(isSealedNameIndex),
        u2(helperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(isSealedHelperNameAndTypeIndex)
      ]),
      Buffer.concat([
        Buffer.from([12]),
        u2(getPermittedSubclassesNameIndex),
        u2(getPermittedSubclassesHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(getPermittedSubclassesHelperNameAndTypeIndex)
      ]),
      utf8Constant('Signature'),
      utf8Constant('()[Ljava/lang/Class<*>;'),
      utf8Constant('Ljdk/internal/reflect/CallerSensitive;'),
      utf8Constant('getPackageName'),
      utf8Constant('()Ljava/lang/String;'),
      utf8Constant('(Ljava/lang/Class;)Ljava/lang/String;'),
      Buffer.concat([
        Buffer.from([12]),
        u2(getPackageNameIndex),
        u2(getPackageNameHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(getPackageNameHelperNameAndTypeIndex)
      ]),
      utf8Constant('descriptorString'),
      Buffer.concat([
        Buffer.from([12]),
        u2(descriptorStringNameIndex),
        u2(getPackageNameHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(descriptorStringHelperNameAndTypeIndex)
      ]),
      utf8Constant('java/lang/invoke/TypeDescriptor$OfField'),
      Buffer.concat([Buffer.from([7]), u2(ofFieldNameIndex)]),
      utf8Constant('java/lang/Class'),
      Buffer.concat([Buffer.from([7]), u2(classNameIndex)]),
      utf8Constant('componentType'),
      utf8Constant('()Ljava/lang/Class;'),
      utf8Constant('(Ljava/lang/Class;)Ljava/lang/Class;'),
      Buffer.concat([
        Buffer.from([12]),
        u2(componentTypeNameIndex),
        u2(classHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(componentTypeHelperNameAndTypeIndex)
      ]),
      utf8Constant('()Ljava/lang/invoke/TypeDescriptor$OfField;'),
      Buffer.concat([
        Buffer.from([12]),
        u2(componentTypeNameIndex),
        u2(classReturnDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(classClassIndex),
        u2(componentTypeNameAndTypeIndex)
      ]),
      utf8Constant('()Ljava/lang/Class<*>;'),
      utf8Constant('arrayType'),
      Buffer.concat([
        Buffer.from([12]),
        u2(arrayTypeNameIndex),
        u2(classHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(arrayTypeHelperNameAndTypeIndex)
      ]),
      Buffer.concat([
        Buffer.from([12]),
        u2(arrayTypeNameIndex),
        u2(classReturnDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(classClassIndex),
        u2(arrayTypeNameAndTypeIndex)
      ]),
      utf8Constant('<T:Ljava/lang/Object;>Ljava/lang/Object;Ljava/io/Serializable;Ljava/lang/reflect/GenericDeclaration;Ljava/lang/reflect/Type;Ljava/lang/reflect/AnnotatedElement;Ljava/lang/invoke/TypeDescriptor$OfField<Ljava/lang/Class<*>;>;Ljava/lang/constant/Constable;'),
      utf8Constant('java/lang/constant/Constable'),
      Buffer.concat([Buffer.from([7]), u2(constableNameIndex)]),
      utf8Constant('describeConstable'),
      utf8Constant('()Ljava/util/Optional;'),
      utf8Constant('(Ljava/lang/Class;)Ljava/util/Optional;'),
      Buffer.concat([
        Buffer.from([12]),
        u2(describeConstableNameIndex),
        u2(describeConstableHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(describeConstableHelperNameAndTypeIndex)
      ]),
      utf8Constant('()Ljava/util/Optional<Ljava/lang/constant/ClassDesc;>;')
    ]),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 61),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    interfacesCountOffset = cp.offset + extraConstants.length + 6,
    interfacesCount = withConstants.readUInt16BE(interfacesCountOffset),
    interfacesEndOffset = interfacesCountOffset + 2 + interfacesCount * 2,
    withInterface = Buffer.concat([
      withConstants.slice(0, interfacesCountOffset),
      u2(interfacesCount + 2),
      withConstants.slice(interfacesCountOffset + 2, interfacesEndOffset),
      u2(ofFieldClassIndex),
      u2(constableClassIndex),
      withConstants.slice(interfacesEndOffset)
    ]),
    methods = methodsInfo(withInterface, cp.offset + extraConstants.length),
    getModuleMethod = Buffer.concat([
      u2(0x0101),
      u2(getModuleNameIndex),
      u2(getModuleDescriptorIndex),
      u2(0)
    ]),
    getRecordComponentsMethod = Buffer.concat([
      u2(0x0101),
      u2(getRecordComponentsNameIndex),
      u2(getRecordComponentsDescriptorIndex),
      u2(0)
    ]),
    isHiddenMethod = Buffer.concat([
      u2(0x0101),
      u2(isHiddenNameIndex),
      u2(isHiddenDescriptorIndex),
      u2(1),
      u2(annotationsNameIndex),
      u4(6),
      u2(1),
      u2(annotationTypeIndex),
      u2(0)
    ]),
    isRecordCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(helperMethodIndex),
      Buffer.from([0xac])
    ]),
    isRecordMethod = Buffer.concat([
      u2(0x0001),
      u2(isRecordNameIndex),
      u2(isHiddenDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + isRecordCode.length),
      u2(1),
      u2(1),
      u4(isRecordCode.length),
      isRecordCode,
      u2(0),
      u2(0)
    ]),
    isSealedCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(isSealedHelperMethodIndex),
      Buffer.from([0xac])
    ]),
    isSealedMethod = Buffer.concat([
      u2(0x0001),
      u2(isSealedNameIndex),
      u2(isHiddenDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + isSealedCode.length),
      u2(1),
      u2(1),
      u4(isSealedCode.length),
      isSealedCode,
      u2(0),
      u2(0)
    ]),
    getPermittedSubclassesCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(getPermittedSubclassesHelperMethodIndex),
      Buffer.from([0xb0])
    ]),
    getPermittedSubclassesMethod = Buffer.concat([
      u2(0x0001),
      u2(getPermittedSubclassesNameIndex),
      u2(getPermittedSubclassesDescriptorIndex),
      u2(3),
      u2(codeNameIndex),
      u4(12 + getPermittedSubclassesCode.length),
      u2(1),
      u2(1),
      u4(getPermittedSubclassesCode.length),
      getPermittedSubclassesCode,
      u2(0),
      u2(0),
      u2(signatureNameIndex),
      u4(2),
      u2(getPermittedSubclassesSignatureIndex),
      u2(annotationsNameIndex),
      u4(6),
      u2(1),
      u2(callerSensitiveTypeIndex),
      u2(0)
    ]),
    getPackageNameCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(getPackageNameHelperMethodIndex),
      Buffer.from([0xb0])
    ]),
    getPackageNameMethod = Buffer.concat([
      u2(0x0001),
      u2(getPackageNameIndex),
      u2(getPackageNameDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + getPackageNameCode.length),
      u2(1),
      u2(1),
      u4(getPackageNameCode.length),
      getPackageNameCode,
      u2(0),
      u2(0)
    ]),
    descriptorStringCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(descriptorStringHelperMethodIndex),
      Buffer.from([0xb0])
    ]),
    descriptorStringMethod = Buffer.concat([
      u2(0x0001),
      u2(descriptorStringNameIndex),
      u2(getPackageNameDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + descriptorStringCode.length),
      u2(1),
      u2(1),
      u4(descriptorStringCode.length),
      descriptorStringCode,
      u2(0),
      u2(0)
    ]),
    componentTypeCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(componentTypeHelperMethodIndex),
      Buffer.from([0xb0])
    ]),
    componentTypeMethod = Buffer.concat([
      u2(0x0001),
      u2(componentTypeNameIndex),
      u2(classReturnDescriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(12 + componentTypeCode.length),
      u2(1),
      u2(1),
      u4(componentTypeCode.length),
      componentTypeCode,
      u2(0),
      u2(0),
      u2(signatureNameIndex),
      u4(2),
      u2(classReturnSignatureIndex)
    ]),
    componentTypeBridgeCode = Buffer.concat([
      Buffer.from([0x2a, 0xb6]),
      u2(componentTypeMethodIndex),
      Buffer.from([0xb0])
    ]),
    componentTypeBridgeMethod = Buffer.concat([
      u2(0x1041),
      u2(componentTypeNameIndex),
      u2(ofFieldReturnDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + componentTypeBridgeCode.length),
      u2(1),
      u2(1),
      u4(componentTypeBridgeCode.length),
      componentTypeBridgeCode,
      u2(0),
      u2(0)
    ]),
    arrayTypeCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(arrayTypeHelperMethodIndex),
      Buffer.from([0xb0])
    ]),
    arrayTypeMethod = Buffer.concat([
      u2(0x0001),
      u2(arrayTypeNameIndex),
      u2(classReturnDescriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(12 + arrayTypeCode.length),
      u2(1),
      u2(1),
      u4(arrayTypeCode.length),
      arrayTypeCode,
      u2(0),
      u2(0),
      u2(signatureNameIndex),
      u4(2),
      u2(classReturnSignatureIndex)
    ]),
    arrayTypeBridgeCode = Buffer.concat([
      Buffer.from([0x2a, 0xb6]),
      u2(arrayTypeMethodIndex),
      Buffer.from([0xb0])
    ]),
    arrayTypeBridgeMethod = Buffer.concat([
      u2(0x1041),
      u2(arrayTypeNameIndex),
      u2(ofFieldReturnDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + arrayTypeBridgeCode.length),
      u2(1),
      u2(1),
      u4(arrayTypeBridgeCode.length),
      arrayTypeBridgeCode,
      u2(0),
      u2(0)
    ]),
    describeConstableCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(describeConstableHelperMethodIndex),
      Buffer.from([0xb0])
    ]),
    describeConstableMethod = Buffer.concat([
      u2(0x0001),
      u2(describeConstableNameIndex),
      u2(optionalDescriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(12 + describeConstableCode.length),
      u2(1),
      u2(1),
      u4(describeConstableCode.length),
      describeConstableCode,
      u2(0),
      u2(0),
      u2(signatureNameIndex),
      u4(2),
      u2(describeConstableSignatureIndex)
    ]);

  var withMethods = Buffer.concat([
    withInterface.slice(0, methods.countOffset),
    u2(methods.count + 13),
    withInterface.slice(methods.countOffset + 2, methods.endOffset),
    getModuleMethod,
    getRecordComponentsMethod,
    isHiddenMethod,
    isRecordMethod,
    isSealedMethod,
    getPermittedSubclassesMethod,
    getPackageNameMethod,
    descriptorStringMethod,
    componentTypeMethod,
    componentTypeBridgeMethod,
    arrayTypeMethod,
    arrayTypeBridgeMethod,
    describeConstableMethod,
    withInterface.slice(methods.endOffset)
  ]),
    overlaidMethods = methodsInfo(withMethods, cp.offset + extraConstants.length),
    classAttributesOffset = overlaidMethods.endOffset,
    classAttributesCount = withMethods.readUInt16BE(classAttributesOffset),
    classSignaturePatched = false;
  classAttributesOffset += 2;
  for (var attributeIndex = 0; attributeIndex < classAttributesCount; attributeIndex++) {
    var attributeNameIndex = withMethods.readUInt16BE(classAttributesOffset),
      attributeLength = withMethods.readUInt32BE(classAttributesOffset + 2);
    if (attributeNameIndex === existingSignatureNameIndex && attributeLength === 2) {
      withMethods.writeUInt16BE(classSignatureIndex, classAttributesOffset + 6);
      classSignaturePatched = true;
      break;
    }
    classAttributesOffset += 6 + attributeLength;
  }
  if (!classSignaturePatched) {
    throw new Error('java.lang.Class is missing its Signature attribute');
  }
  return withMethods;
}

// Inject a parsed method so direct calls and reflection share exact metadata.
function addJavaLangRuntimeModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    versionNameIndex = cp.count,
    versionDescriptorIndex = cp.count + 1,
    codeNameIndex = cp.count + 2,
    helperNameIndex = cp.count + 3,
    helperClassIndex = cp.count + 4,
    helperNameAndTypeIndex = cp.count + 5,
    helperMethodIndex = cp.count + 6,
    extraConstants = Buffer.concat([
      utf8Constant('version'),
      utf8Constant('()Ljava/lang/Runtime$Version;'),
      utf8Constant('Code'),
      utf8Constant('java/lang/DoppioRuntime'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      Buffer.concat([
        Buffer.from([12]),
        u2(versionNameIndex),
        u2(versionDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(helperNameAndTypeIndex)
      ])
    ]),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 7),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    code = Buffer.concat([
      Buffer.from([0xb8]),
      u2(helperMethodIndex),
      Buffer.from([0xb0])
    ]),
    versionMethod = Buffer.concat([
      u2(0x0009),
      u2(versionNameIndex),
      u2(versionDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + code.length),
      u2(1),
      u2(0),
      u4(code.length),
      code,
      u2(0),
      u2(0)
    ]);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + 1),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    versionMethod,
    withConstants.slice(methods.endOffset)
  ]);
}

function addJavaLangCharacterModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    methodNameIndex = cp.count,
    methodDescriptorIndex = cp.count + 1,
    codeNameIndex = cp.count + 2,
    helperNameIndex = cp.count + 3,
    helperClassIndex = cp.count + 4,
    helperNameAndTypeIndex = cp.count + 5,
    helperMethodIndex = cp.count + 6,
    extraConstants = Buffer.concat([
      utf8Constant('toString'),
      utf8Constant('(I)Ljava/lang/String;'),
      utf8Constant('Code'),
      utf8Constant('java/lang/DoppioCharacter'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      Buffer.concat([
        Buffer.from([12]),
        u2(methodNameIndex),
        u2(methodDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(helperNameAndTypeIndex)
      ])
    ]),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 7),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    code = Buffer.concat([
      Buffer.from([0x1a, 0xb8]),
      u2(helperMethodIndex),
      Buffer.from([0xb0])
    ]),
    method = Buffer.concat([
      u2(0x0009),
      u2(methodNameIndex),
      u2(methodDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + code.length),
      u2(1),
      u2(1),
      u4(code.length),
      code,
      u2(0),
      u2(0)
    ]);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + 1),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    method,
    withConstants.slice(methods.endOffset)
  ]);
}

function addJavaLangClassLoaderModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    methodNameIndex = cp.count,
    methodDescriptorIndex = cp.count + 1,
    codeNameIndex = cp.count + 2,
    helperNameIndex = cp.count + 3,
    helperClassIndex = cp.count + 4,
    helperNameAndTypeIndex = cp.count + 5,
    helperMethodIndex = cp.count + 6,
    annotationsNameIndex = cp.count + 7,
    annotationTypeIndex = cp.count + 8,
    extraConstants = Buffer.concat([
      utf8Constant('getPlatformClassLoader'),
      utf8Constant('()Ljava/lang/ClassLoader;'),
      utf8Constant('Code'),
      utf8Constant('java/lang/DoppioClassLoader'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      Buffer.concat([
        Buffer.from([12]),
        u2(methodNameIndex),
        u2(methodDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(helperNameAndTypeIndex)
      ]),
      utf8Constant('RuntimeVisibleAnnotations'),
      utf8Constant('Ljdk/internal/reflect/CallerSensitive;')
    ]),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 9),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    code = Buffer.concat([
      Buffer.from([0xb8]),
      u2(helperMethodIndex),
      Buffer.from([0xb0])
    ]),
    method = Buffer.concat([
      u2(0x0009),
      u2(methodNameIndex),
      u2(methodDescriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(12 + code.length),
      u2(1),
      u2(0),
      u4(code.length),
      code,
      u2(0),
      u2(0),
      u2(annotationsNameIndex),
      u4(6),
      u2(1),
      u2(annotationTypeIndex),
      u2(0)
    ]);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + 1),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    method,
    withConstants.slice(methods.endOffset)
  ]);
}

function addJavaLangClassLoaderPackageModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    definedPackageNameIndex = cp.count,
    definedPackageDescriptorIndex = cp.count + 1,
    definedPackagesNameIndex = cp.count + 2,
    definedPackagesDescriptorIndex = cp.count + 3,
    codeNameIndex = cp.count + 4,
    helperNameIndex = cp.count + 5,
    helperClassIndex = cp.count + 6,
    definedPackageHelperDescriptorIndex = cp.count + 7,
    definedPackageNameAndTypeIndex = cp.count + 8,
    definedPackageHelperMethodIndex = cp.count + 9,
    definedPackagesHelperDescriptorIndex = cp.count + 10,
    definedPackagesNameAndTypeIndex = cp.count + 11,
    definedPackagesHelperMethodIndex = cp.count + 12,
    extraConstants = Buffer.concat([
      utf8Constant('getDefinedPackage'),
      utf8Constant('(Ljava/lang/String;)Ljava/lang/Package;'),
      utf8Constant('getDefinedPackages'),
      utf8Constant('()[Ljava/lang/Package;'),
      utf8Constant('Code'),
      utf8Constant('java/lang/DoppioClassLoader'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      utf8Constant('(Ljava/lang/ClassLoader;Ljava/lang/String;)Ljava/lang/Package;'),
      Buffer.concat([
        Buffer.from([12]),
        u2(definedPackageNameIndex),
        u2(definedPackageHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(definedPackageNameAndTypeIndex)
      ]),
      utf8Constant('(Ljava/lang/ClassLoader;)[Ljava/lang/Package;'),
      Buffer.concat([
        Buffer.from([12]),
        u2(definedPackagesNameIndex),
        u2(definedPackagesHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(definedPackagesNameAndTypeIndex)
      ])
    ]),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 13),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    definedPackageCode = Buffer.concat([
      Buffer.from([0x2a, 0x2b, 0xb8]),
      u2(definedPackageHelperMethodIndex),
      Buffer.from([0xb0])
    ]),
    definedPackagesCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(definedPackagesHelperMethodIndex),
      Buffer.from([0xb0])
    ]),
    definedPackageMethod = Buffer.concat([
      u2(0x0011),
      u2(definedPackageNameIndex),
      u2(definedPackageDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + definedPackageCode.length),
      u2(2),
      u2(2),
      u4(definedPackageCode.length),
      definedPackageCode,
      u2(0),
      u2(0)
    ]),
    definedPackagesMethod = Buffer.concat([
      u2(0x0011),
      u2(definedPackagesNameIndex),
      u2(definedPackagesDescriptorIndex),
      u2(1),
      u2(codeNameIndex),
      u4(12 + definedPackagesCode.length),
      u2(1),
      u2(1),
      u4(definedPackagesCode.length),
      definedPackagesCode,
      u2(0),
      u2(0)
    ]);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + 2),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    definedPackageMethod,
    definedPackagesMethod,
    withConstants.slice(methods.endOffset)
  ]);
}

function addJavaLangSystemModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    methodNameIndex = cp.count,
    singleDescriptorIndex = cp.count + 1,
    bundledDescriptorIndex = cp.count + 2,
    singleHelperDescriptorIndex = cp.count + 3,
    bundledHelperDescriptorIndex = cp.count + 4,
    codeNameIndex = cp.count + 5,
    helperNameIndex = cp.count + 6,
    helperClassIndex = cp.count + 7,
    singleNameAndTypeIndex = cp.count + 8,
    singleHelperMethodIndex = cp.count + 9,
    bundledNameAndTypeIndex = cp.count + 10,
    bundledHelperMethodIndex = cp.count + 11,
    loggerNameIndex = cp.count + 12,
    loggerClassIndex = cp.count + 13,
    annotationsNameIndex = cp.count + 14,
    annotationTypeIndex = cp.count + 15,
    extraConstants = Buffer.concat([
      utf8Constant('getLogger'),
      utf8Constant('(Ljava/lang/String;)Ljava/lang/System$Logger;'),
      utf8Constant('(Ljava/lang/String;Ljava/util/ResourceBundle;)Ljava/lang/System$Logger;'),
      utf8Constant('(Ljava/lang/String;)Ljava/lang/Object;'),
      utf8Constant('(Ljava/lang/String;Ljava/util/ResourceBundle;)Ljava/lang/Object;'),
      utf8Constant('Code'),
      utf8Constant('java/lang/DoppioSystem'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      Buffer.concat([
        Buffer.from([12]),
        u2(methodNameIndex),
        u2(singleHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(singleNameAndTypeIndex)
      ]),
      Buffer.concat([
        Buffer.from([12]),
        u2(methodNameIndex),
        u2(bundledHelperDescriptorIndex)
      ]),
      Buffer.concat([
        Buffer.from([10]),
        u2(helperClassIndex),
        u2(bundledNameAndTypeIndex)
      ]),
      utf8Constant('java/lang/System$Logger'),
      Buffer.concat([Buffer.from([7]), u2(loggerNameIndex)]),
      utf8Constant('RuntimeVisibleAnnotations'),
      utf8Constant('Ljdk/internal/reflect/CallerSensitive;')
    ]),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 16),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    singleCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(singleHelperMethodIndex),
      Buffer.from([0xc0]),
      u2(loggerClassIndex),
      Buffer.from([0xb0])
    ]),
    bundledCode = Buffer.concat([
      Buffer.from([0x2a, 0x2b, 0xb8]),
      u2(bundledHelperMethodIndex),
      Buffer.from([0xc0]),
      u2(loggerClassIndex),
      Buffer.from([0xb0])
    ]),
    singleMethod = Buffer.concat([
      u2(0x0009),
      u2(methodNameIndex),
      u2(singleDescriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(12 + singleCode.length),
      u2(1),
      u2(1),
      u4(singleCode.length),
      singleCode,
      u2(0),
      u2(0),
      u2(annotationsNameIndex),
      u4(6),
      u2(1),
      u2(annotationTypeIndex),
      u2(0)
    ]),
    bundledMethod = Buffer.concat([
      u2(0x0009),
      u2(methodNameIndex),
      u2(bundledDescriptorIndex),
      u2(2),
      u2(codeNameIndex),
      u4(12 + bundledCode.length),
      u2(2),
      u2(2),
      u4(bundledCode.length),
      bundledCode,
      u2(0),
      u2(0),
      u2(annotationsNameIndex),
      u4(6),
      u2(1),
      u2(annotationTypeIndex),
      u2(0)
    ]);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + 2),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    singleMethod,
    bundledMethod,
    withConstants.slice(methods.endOffset)
  ]);
}

function addJavaLangStringBuilderModernOverlays(data: Buffer, typeStr: string): Buffer {
  var cp = constantPoolEnd(data),
    constants: Buffer[] = [],
    methodData: Buffer[] = [],
    baseType = 'Ljava/lang/AbstractStringBuilder;',
    concrete = typeStr !== baseType;

  function constant(value: Buffer): number {
    constants.push(value);
    return cp.count + constants.length - 1;
  }

  var helperNameIndex = constant(utf8Constant('java/lang/DoppioStringBuilder')),
    helperClassIndex = constant(Buffer.concat([Buffer.from([7]), u2(helperNameIndex)])),
    ownerNameIndex = constant(utf8Constant(typeStr.slice(1, -1))),
    ownerClassIndex = constant(Buffer.concat([Buffer.from([7]), u2(ownerNameIndex)])),
    codeNameIndex = constant(utf8Constant('Code')),
    nameIndex = constant(utf8Constant('repeat'));

  function methodRef(owner: number, descriptorIndex: number): number {
    var nameAndTypeIndex = constant(Buffer.concat([
      Buffer.from([12]), u2(nameIndex), u2(descriptorIndex)
    ]));
    return constant(Buffer.concat([Buffer.from([10]), u2(owner), u2(nameAndTypeIndex)]));
  }

  function method(descriptorIndex: number, flags: number, code: Buffer): void {
    methodData.push(Buffer.concat([
      u2(flags), u2(nameIndex), u2(descriptorIndex), u2(1),
      u2(codeNameIndex), u4(12 + code.length), u2(3), u2(3),
      u4(code.length), code, u2(0), u2(0)
    ]));
  }

  ['II', 'Ljava/lang/CharSequence;I'].forEach((parameters: string, index: number) => {
    var descriptorIndex = constant(utf8Constant('(' + parameters + ')' + typeStr)),
      helperDescriptorIndex = constant(utf8Constant('(' + baseType + parameters + ')V')),
      helperMethodIndex = methodRef(helperClassIndex, helperDescriptorIndex),
      loadArguments = Buffer.from([0x2a, index === 0 ? 0x1b : 0x2b, 0x1c]);
    method(descriptorIndex, typeStr === 'Ljava/lang/StringBuffer;' ? 0x0021 : 0x0001,
      Buffer.concat([loadArguments, Buffer.from([0xb8]), u2(helperMethodIndex),
        Buffer.from([0x2a, 0xb0])]));
    if (concrete) {
      // Covariant bridges must dispatch through the concrete overload, which
      // acquires the StringBuffer monitor even though the bridge itself does not.
      var bridgeDescriptorIndex = constant(utf8Constant('(' + parameters + ')' + baseType)),
        concreteMethodIndex = methodRef(ownerClassIndex, descriptorIndex);
      method(bridgeDescriptorIndex, 0x1041,
        Buffer.concat([loadArguments, Buffer.from([0xb6]), u2(concreteMethodIndex),
          Buffer.from([0xb0])]));
    }
  });

  var extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([
      data.slice(0, 8), u2(cp.count + constants.length),
      data.slice(10, cp.offset), extraConstants, data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length);
  return Buffer.concat([
    withConstants.slice(0, methods.countOffset), u2(methods.count + methodData.length),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    Buffer.concat(methodData), withConstants.slice(methods.endOffset)
  ]);
}

function addSplitWithDelimitersModernOverlay(data: Buffer, typeStr: string): Buffer {
  var cp = constantPoolEnd(data),
    stringReceiver = typeStr === 'Ljava/lang/String;',
    argumentType = stringReceiver ? 'Ljava/lang/String;' : 'Ljava/lang/CharSequence;',
    descriptor = '(' + argumentType + 'I)[Ljava/lang/String;',
    nameIndex = cp.count,
    descriptorIndex = cp.count + 1,
    helperNameIndex = cp.count + 2,
    helperClassIndex = cp.count + 3,
    helperDescriptorIndex = cp.count + 4,
    codeNameIndex = cp.count + 5,
    nameAndTypeIndex = cp.count + 6,
    helperMethodIndex = cp.count + 7,
    extraConstants = Buffer.concat([
      utf8Constant('splitWithDelimiters'),
      utf8Constant(descriptor),
      utf8Constant('java/util/regex/DoppioPattern'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      utf8Constant('(' + typeStr + argumentType + 'I)[Ljava/lang/String;'),
      utf8Constant('Code'),
      Buffer.concat([Buffer.from([12]), u2(nameIndex), u2(helperDescriptorIndex)]),
      Buffer.concat([Buffer.from([10]), u2(helperClassIndex), u2(nameAndTypeIndex)])
    ]),
    withConstants = Buffer.concat([
      data.slice(0, 8), u2(cp.count + 8), data.slice(10, cp.offset),
      extraConstants, data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    code = Buffer.concat([
      Buffer.from([0x2a, 0x2b, 0x1c, 0xb8]), u2(helperMethodIndex), Buffer.from([0xb0])
    ]),
    method = Buffer.concat([
      u2(0x0001), u2(nameIndex), u2(descriptorIndex), u2(1),
      u2(codeNameIndex), u4(12 + code.length), u2(3), u2(3),
      u4(code.length), code, u2(0), u2(0)
    ]);
  return Buffer.concat([
    withConstants.slice(0, methods.countOffset), u2(methods.count + 1),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    method, withConstants.slice(methods.endOffset)
  ]);
}

function addJavaLangStringIndexOfRangeOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    helperNameIndex = cp.count,
    helperClassIndex = cp.count + 1,
    codeNameIndex = cp.count + 2,
    nameIndex = cp.count + 3,
    parameters = ['III', 'Ljava/lang/String;II'],
    extraConstants = Buffer.concat([
      utf8Constant('java/lang/DoppioString'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      utf8Constant('Code'),
      utf8Constant('indexOf')
    ].concat(parameters.reduce((constants: Buffer[], args: string, index: number) => {
      var descriptorIndex = cp.count + 4 + index * 4,
        helperDescriptorIndex = descriptorIndex + 1,
        nameAndTypeIndex = descriptorIndex + 2;
      constants.push(
        utf8Constant('(' + args + ')I'),
        utf8Constant('(Ljava/lang/String;' + args + ')I'),
        Buffer.concat([Buffer.from([12]), u2(nameIndex), u2(helperDescriptorIndex)]),
        Buffer.concat([Buffer.from([10]), u2(helperClassIndex), u2(nameAndTypeIndex)])
      );
      return constants;
    }, []))),
    withConstants = Buffer.concat([
      data.slice(0, 8), u2(cp.count + 12), data.slice(10, cp.offset),
      extraConstants, data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    methodData = Buffer.concat(parameters.map((args: string, index: number) => {
      var descriptorIndex = cp.count + 4 + index * 4,
        helperMethodIndex = descriptorIndex + 3,
        code = Buffer.concat([
          Buffer.from([0x2a, index === 0 ? 0x1b : 0x2b, 0x1c, 0x1d, 0xb8]),
          u2(helperMethodIndex), Buffer.from([0xac])
        ]);
      return Buffer.concat([
        u2(0x0001), u2(nameIndex), u2(descriptorIndex), u2(1),
        u2(codeNameIndex), u4(12 + code.length), u2(4), u2(4),
        u4(code.length), code, u2(0), u2(0)
      ]);
    }));
  return Buffer.concat([
    withConstants.slice(0, methods.countOffset), u2(methods.count + 2),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    methodData, withConstants.slice(methods.endOffset)
  ]);
}

/** Append public API declarations after the existing Character and String
 * delegates. The helper takes the original String as its first argument. */
function addTextOverlays(data: Buffer, string: boolean): Buffer {
  const cp = constantPoolEnd(data), table = methodsInfo(data, cp.offset);
  const constants: Buffer[] = [], methods: Buffer[] = [];
  function add(value: Buffer): number {
    return cp.count + constants.push(value) - 1;
  }
  const helper = add(utf8Constant(string ? 'java/lang/DoppioString' : 'java/lang/DoppioCharacter'));
  const owner = add(Buffer.concat([Buffer.from([7]), u2(helper)]));
  const code = add(utf8Constant('Code'));
  function declare(name: string, parameter: string, result: string, generic?: string): void {
    const method = add(utf8Constant(name));
    const descriptor = add(utf8Constant('(' + parameter + ')' + result));
    const targetDescriptor = string ? add(utf8Constant('(Ljava/lang/String;' + parameter + ')' + result)) : descriptor;
    const pair = add(Buffer.concat([Buffer.from([12]), u2(method), u2(targetDescriptor)]));
    const target = add(Buffer.concat([Buffer.from([10]), u2(owner), u2(pair)]));
    const loads = string ? [0x2a] : [];
    if (parameter) loads.push((parameter === 'I' ? 0x1a : 0x2a) + loads.length);
    const body = Buffer.concat([Buffer.from(loads.concat([0xb8])), u2(target),
      Buffer.from([result === 'I' || result === 'Z' ? 0xac : 0xb0])]);
    const attributes = generic ? [Buffer.concat([u2(add(utf8Constant('Signature'))), u4(2), u2(add(utf8Constant(generic)))])] : [];
    const flags = string ? (name === 'formatted' ? 0x81 : 1) : 9;
    methods.push(Buffer.concat([u2(flags), u2(method), u2(descriptor), u2(1 + attributes.length),
      u2(code), u4(body.length + 12), u2(loads.length), u2(loads.length), u4(body.length), body,
      u2(0), u2(0), ...attributes]));
  }
  if (string) {
    const text = 'Ljava/lang/String;';
    declare('isBlank', '', 'Z');
    for (const name of ['strip', 'stripLeading', 'stripTrailing', 'stripIndent', 'translateEscapes']) declare(name, '', text);
    for (const name of ['repeat', 'indent']) declare(name, 'I', text);
    declare('formatted', '[Ljava/lang/Object;', text);
    declare('lines', '', 'Ljava/util/stream/Stream;', '()Ljava/util/stream/Stream<Ljava/lang/String;>;');
    declare('transform', 'Ljava/util/function/Function;', 'Ljava/lang/Object;',
      '<R:Ljava/lang/Object;>(Ljava/util/function/Function<-Ljava/lang/String;+TR;>;)TR;');
  } else {
    declare('codePointOf', 'Ljava/lang/String;', 'I');
    for (const name of ['isEmoji', 'isEmojiPresentation', 'isEmojiModifier', 'isEmojiModifierBase',
        'isEmojiComponent', 'isExtendedPictographic']) declare(name, 'I', 'Z');
  }
  return Buffer.concat([data.slice(0, 8), u2(cp.count + constants.length), data.slice(10, cp.offset),
    ...constants, data.slice(cp.offset, table.countOffset), u2(table.count + methods.length),
    data.slice(table.countOffset + 2, table.endOffset), ...methods, data.slice(table.endOffset)]);
}

function addJavaLangMathModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    overlays = [
      ['ceilDiv', '(II)I'],
      ['ceilDiv', '(JI)J'],
      ['ceilDiv', '(JJ)J'],
      ['ceilMod', '(II)I'],
      ['ceilMod', '(JI)I'],
      ['ceilMod', '(JJ)J'],
      ['divideExact', '(II)I'],
      ['divideExact', '(JJ)J'],
      ['floorDivExact', '(II)I'],
      ['floorDivExact', '(JJ)J'],
      ['ceilDivExact', '(II)I'],
      ['ceilDivExact', '(JJ)J'],
      ['multiplyFull', '(II)J'],
      ['multiplyHigh', '(JJ)J'],
      ['unsignedMultiplyHigh', '(JJ)J'],
      ['floorDiv', '(JI)J'],
      ['floorMod', '(JI)I'],
      ['absExact', '(I)I'],
      ['absExact', '(J)J'],
      ['clamp', '(JII)I'],
      ['clamp', '(JJJ)J'],
      ['clamp', '(DDD)D'],
      ['clamp', '(FFF)F'],
      ['multiplyExact', '(JI)J'],
      ['fma', '(FFF)F'],
      ['fma', '(DDD)D'],
      ['powExact', '(II)I'],
      ['powExact', '(JI)J'],
      ['unsignedPowExact', '(II)I'],
      ['unsignedPowExact', '(JI)J'],
      ['unsignedMultiplyExact', '(II)I'],
      ['unsignedMultiplyExact', '(JI)J'],
      ['unsignedMultiplyExact', '(JJ)J']
    ],
    helperNameIndex = cp.count,
    helperClassIndex = cp.count + 1,
    codeNameIndex = cp.count + 2,
    extraConstants = Buffer.concat([
      utf8Constant('java/lang/DoppioMath'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      utf8Constant('Code')
    ].concat(overlays.reduce((constants: Buffer[], overlay: string[], index: number) => {
      var nameIndex = cp.count + 3 + index * 4,
        descriptorIndex = nameIndex + 1,
        nameAndTypeIndex = nameIndex + 2;
      constants.push(
        utf8Constant(overlay[0]),
        utf8Constant(overlay[1]),
        Buffer.concat([Buffer.from([12]), u2(nameIndex), u2(descriptorIndex)]),
        Buffer.concat([Buffer.from([10]), u2(helperClassIndex), u2(nameAndTypeIndex)])
      );
      return constants;
    }, []))),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 3 + overlays.length * 4),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    methodData = Buffer.concat(overlays.map((overlay: string[], index: number) => {
      var nameIndex = cp.count + 3 + index * 4,
        descriptorIndex = nameIndex + 1,
        helperMethodIndex = nameIndex + 3,
        descriptor = overlay[1],
        code: Buffer,
        maxStack: number,
        maxLocals: number;
      if (descriptor === '(II)I') {
        code = Buffer.concat([Buffer.from([0x1a, 0x1b, 0xb8]), u2(helperMethodIndex), Buffer.from([0xac])]);
        maxStack = 2;
        maxLocals = 2;
      } else if (descriptor === '(II)J') {
        code = Buffer.concat([Buffer.from([0x1a, 0x1b, 0xb8]), u2(helperMethodIndex), Buffer.from([0xad])]);
        maxStack = 2;
        maxLocals = 2;
      } else if (descriptor === '(JI)J') {
        code = Buffer.concat([Buffer.from([0x1e, 0x1c, 0xb8]), u2(helperMethodIndex), Buffer.from([0xad])]);
        maxStack = 3;
        maxLocals = 3;
      } else if (descriptor === '(JI)I') {
        code = Buffer.concat([Buffer.from([0x1e, 0x1c, 0xb8]), u2(helperMethodIndex), Buffer.from([0xac])]);
        maxStack = 3;
        maxLocals = 3;
      } else if (descriptor === '(I)I') {
        code = Buffer.concat([Buffer.from([0x1a, 0xb8]), u2(helperMethodIndex), Buffer.from([0xac])]);
        maxStack = 1;
        maxLocals = 1;
      } else if (descriptor === '(J)J') {
        code = Buffer.concat([Buffer.from([0x1e, 0xb8]), u2(helperMethodIndex), Buffer.from([0xad])]);
        maxStack = 2;
        maxLocals = 2;
      } else if (descriptor === '(JJ)J') {
        code = Buffer.concat([Buffer.from([0x1e, 0x20, 0xb8]), u2(helperMethodIndex), Buffer.from([0xad])]);
        maxStack = 4;
        maxLocals = 4;
      } else if (descriptor === '(JII)I') {
        code = Buffer.concat([Buffer.from([0x1e, 0x1c, 0x1d, 0xb8]), u2(helperMethodIndex), Buffer.from([0xac])]);
        maxStack = 4;
        maxLocals = 4;
      } else if (descriptor === '(JJJ)J') {
        code = Buffer.concat([Buffer.from([0x1e, 0x20, 0x16, 0x04, 0xb8]), u2(helperMethodIndex), Buffer.from([0xad])]);
        maxStack = 6;
        maxLocals = 6;
      } else if (descriptor === '(DDD)D') {
        code = Buffer.concat([Buffer.from([0x26, 0x28, 0x18, 0x04, 0xb8]), u2(helperMethodIndex), Buffer.from([0xaf])]);
        maxStack = 6;
        maxLocals = 6;
      } else if (descriptor === '(FFF)F') {
        code = Buffer.concat([Buffer.from([0x22, 0x23, 0x24, 0xb8]), u2(helperMethodIndex), Buffer.from([0xae])]);
        maxStack = 3;
        maxLocals = 3;
      } else {
        throw new Error('Unsupported java.lang.Math overlay descriptor: ' + descriptor);
      }
      return Buffer.concat([
        u2(0x0009),
        u2(nameIndex),
        u2(descriptorIndex),
        u2(1),
        u2(codeNameIndex),
        u4(12 + code.length),
        u2(maxStack),
        u2(maxLocals),
        u4(code.length),
        code,
        u2(0),
        u2(0)
      ]);
    }));

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + overlays.length),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    methodData,
    withConstants.slice(methods.endOffset)
  ]);
}

/**
 * The SDK's TimeUnit is an abstract enum with seven anonymous subclasses.
 * Replace those factories and their dispatch together. Keep the three SDK
 * timeout methods and the earlier ChronoUnit/Duration overlays byte-for-byte.
 */
function makeTimeUnitConcrete(data: Buffer): Buffer {
  const names: {[index: number]: string} = {}, offsets: number[] = [];
  const pool = constantPoolEnd(data, names, undefined, offsets), table = methodsInfo(data, pool.offset);
  const owner = data.readUInt16BE(pool.offset + 2), type = 'Ljava/util/concurrent/TimeUnit;';
  const extra: Buffer[] = [], methods: Buffer[] = [], attrs: Buffer[] = [];
  const add = (bytes: Buffer) => pool.count + extra.push(bytes) - 1;
  const utf = (s: string) => add(utf8Constant(s));
  const ref = (tag: number, ...indices: number[]) => add(Buffer.concat([Buffer.from([tag]), ...indices.map(u2)]));
  const helper = ref(7, utf('java/util/concurrent/DoppioTimeScales')), code = utf('Code');
  const call = (target: number, name: string, desc: string) => ref(10, target, ref(12, utf(name), utf(desc)));
  const constructor = call(owner, '<init>', '(Ljava/lang/String;I)V');
  const toUnit = call(helper, 'toUnit', '(' + type + 'JI)J');
  const conversions = ['toNanos', 'toMicros', 'toMillis', 'toSeconds', 'toMinutes', 'toHours', 'toDays'];
  function delegate(at: number, slots: number, stack: number, loads: number[], target: number, remainder = false): void {
    const body = Buffer.concat([Buffer.from(loads), Buffer.from([0xb8]), u2(target), Buffer.from([remainder ? 0xac : 0xad])]);
    methods.push(Buffer.concat([u2(remainder ? 0 : 1), data.slice(at + 2, at + 6), u2(1),
      u2(code), u4(12 + body.length), u2(stack), u2(slots), u4(body.length), body, u2(0), u2(0)]));
  }

  let delegated = 0, initialized = false, removedBridge = false, removedClasses = false;
  for (let at = table.countOffset + 2; at < table.endOffset; at = skipMember(data, at)) {
    const name = names[data.readUInt16BE(at + 2)], desc = names[data.readUInt16BE(at + 4)];
    const unit = conversions.indexOf(name);
    if (name === '<init>' && desc === '(Ljava/lang/String;ILjava/util/concurrent/TimeUnit$1;)V' &&
        data.readUInt16BE(at) === 0x1000) {
      // No anonymous subtype remains to call this synthetic access constructor.
      removedBridge = true;
    } else if (name === 'excessNanos' && desc === '(JJ)I' && data.readUInt16BE(at) === 0x400) {
      delegate(at, 5, 5, [0x2a, 0x1f, 0x21], call(helper, name, '(' + type + 'JJ)I'), true);
      delegated++;
    } else if (unit >= 0 && desc === '(J)J') {
      delegate(at, 3, 4, [0x2a, 0x1f].concat(unit === 6 ? [0x10, 6] : [3 + unit]), toUnit);
      delegated++;
    } else if (name === 'convert' && desc === '(J' + type + ')J') {
      delegate(at, 4, 4, [0x2a, 0x1f, 0x2d], call(helper, name, '(' + type + 'J' + type + ')J'));
      delegated++;
    } else if (name === '<clinit>') {
      const init = Buffer.from(data.slice(at, skipMember(data, at)));
      if (names[init.readUInt16BE(8)] !== 'Code' || init.readUInt32BE(18) !== 144)
        throw new Error('Unexpected TimeUnit initializer');
      for (let i = 0; i < conversions.length; i++) {
        // The final ordinal is bipush 6, all preceding ordinals are iconst.
        const start = 22 + i * 13, invoke = start + (i === 6 ? 8 : 7);
        const original = offsets[init.readUInt16BE(start + 1)];
        if (init[start] !== 0xbb || init[invoke] !== 0xb7 || init[invoke + 3] !== 0xb3 ||
            names[data.readUInt16BE(original + 1)] !== 'java/util/concurrent/TimeUnit$' + (i + 1))
          throw new Error('Unexpected TimeUnit constant at ' + i);
        init.writeUInt16BE(owner, start + 1);
        init.writeUInt16BE(constructor, invoke + 1);
      }
      methods.push(init);
      initialized = true;
    } else methods.push(data.slice(at, skipMember(data, at)));
  }
  for (let at = table.endOffset + 2; at < data.length;) {
    const end = at + 6 + data.readUInt32BE(at + 2);
    if (names[data.readUInt16BE(at)] === 'InnerClasses') {
      if (data.readUInt16BE(at + 6) !== 7) throw new Error('Unexpected TimeUnit nested types');
      for (let i = at + 8; i < end; i += 8) {
        const cls = offsets[data.readUInt16BE(i)];
        if (!/^java\/util\/concurrent\/TimeUnit\$[1-7]$/.test(names[data.readUInt16BE(cls + 1)]))
          throw new Error('Unexpected TimeUnit inner class');
      }
      removedClasses = true;
    } else attrs.push(data.slice(at, end));
    at = end;
  }
  if (data.readUInt16BE(pool.offset) !== 0x4421 || delegated !== 9 || !initialized || !removedBridge || !removedClasses)
    throw new Error('Incompatible SDK TimeUnit');
  return Buffer.concat([data.slice(0, 8), u2(pool.count + extra.length), data.slice(10, pool.offset), ...extra,
    u2(0x4031), data.slice(pool.offset + 2, table.countOffset), u2(methods.length), ...methods, u2(attrs.length), ...attrs]);
}

function addJavaUtilConcurrentTimeUnitModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    overlays: Array<{
      name: string;
      descriptor: string;
      helperDescriptor: string;
      accessFlags: number;
      codePrefix: number[];
      returnOpcode: number;
      maxStack: number;
      maxLocals: number;
    }> = [
      {
        name: 'toChronoUnit',
        descriptor: '()Ljava/time/temporal/ChronoUnit;',
        helperDescriptor: '(Ljava/util/concurrent/TimeUnit;)Ljava/time/temporal/ChronoUnit;',
        accessFlags: 0x0001,
        codePrefix: [0x2a],
        returnOpcode: 0xb0,
        maxStack: 1,
        maxLocals: 1
      },
      {
        name: 'of',
        descriptor: '(Ljava/time/temporal/ChronoUnit;)Ljava/util/concurrent/TimeUnit;',
        helperDescriptor: '(Ljava/time/temporal/ChronoUnit;)Ljava/util/concurrent/TimeUnit;',
        accessFlags: 0x0009,
        codePrefix: [0x2a],
        returnOpcode: 0xb0,
        maxStack: 1,
        maxLocals: 1
      },
      {
        name: 'convert',
        descriptor: '(Ljava/time/Duration;)J',
        helperDescriptor: '(Ljava/util/concurrent/TimeUnit;Ljava/time/Duration;)J',
        accessFlags: 0x0001,
        codePrefix: [0x2a, 0x2b],
        returnOpcode: 0xad,
        maxStack: 2,
        maxLocals: 2
      }
    ],
    helperNameIndex = cp.count,
    helperClassIndex = cp.count + 1,
    codeNameIndex = cp.count + 2,
    extraConstants = Buffer.concat([
      utf8Constant('java/util/concurrent/DoppioTimeUnit'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      utf8Constant('Code')
    ].concat(overlays.reduce((constants: Buffer[], overlay, index: number) => {
      var nameIndex = cp.count + 3 + index * 5,
        descriptorIndex = nameIndex + 1,
        helperDescriptorIndex = nameIndex + 2,
        nameAndTypeIndex = nameIndex + 3;
      constants.push(
        utf8Constant(overlay.name),
        utf8Constant(overlay.descriptor),
        utf8Constant(overlay.helperDescriptor),
        Buffer.concat([Buffer.from([12]), u2(nameIndex), u2(helperDescriptorIndex)]),
        Buffer.concat([Buffer.from([10]), u2(helperClassIndex), u2(nameAndTypeIndex)])
      );
      return constants;
    }, []))),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 3 + overlays.length * 5),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    methodData = Buffer.concat(overlays.map((overlay, index: number) => {
      var nameIndex = cp.count + 3 + index * 5,
        descriptorIndex = nameIndex + 1,
        helperMethodIndex = nameIndex + 4,
        code = Buffer.concat([
          Buffer.from(overlay.codePrefix.concat([0xb8])),
          u2(helperMethodIndex),
          Buffer.from([overlay.returnOpcode])
        ]);
      return Buffer.concat([
        u2(overlay.accessFlags),
        u2(nameIndex),
        u2(descriptorIndex),
        u2(1),
        u2(codeNameIndex),
        u4(12 + code.length),
        u2(overlay.maxStack),
        u2(overlay.maxLocals),
        u4(code.length),
        code,
        u2(0),
        u2(0)
      ]);
    }));

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + overlays.length),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    methodData,
    withConstants.slice(methods.endOffset)
  ]);
}

function addJavaTimeDurationModernOverlays(data: Buffer): Buffer {
  var legacyCp = constantPoolEnd(data),
    constantOffset = 10,
    legacyNameStart = -1,
    legacyNameEnd = -1,
    constantLength: number,
    constantTag: number;

  for (var constantIndex = 1; constantIndex < legacyCp.count; constantIndex++) {
    var constantStart = constantOffset;
    constantTag = data.readUInt8(constantOffset++);
    switch (constantTag) {
      case 1:
        constantLength = data.readUInt16BE(constantOffset);
        if (data.toString('utf8', constantOffset + 2,
            constantOffset + 2 + constantLength) === 'toSeconds') {
          if (legacyNameStart !== -1) {
            throw new Error('Duplicate legacy Duration.toSeconds UTF-8 constant');
          }
          legacyNameStart = constantStart;
          legacyNameEnd = constantOffset + 2 + constantLength;
        }
        constantOffset += 2 + constantLength;
        break;
      case 3:
      case 4:
      case 9:
      case 10:
      case 11:
      case 12:
      case 17:
      case 18:
        constantOffset += 4;
        break;
      case 5:
      case 6:
        constantOffset += 8;
        constantIndex++;
        break;
      case 7:
      case 8:
      case 16:
      case 19:
      case 20:
        constantOffset += 2;
        break;
      case 15:
        constantOffset += 3;
        break;
      default:
        throw new Error('Unknown constant-pool tag ' + constantTag);
    }
  }
  if (legacyNameStart === -1) {
    throw new Error('Missing legacy Duration.toSeconds UTF-8 constant');
  }
  data = Buffer.concat([
    data.slice(0, legacyNameStart),
    utf8Constant('toBigDecimalSeconds'),
    data.slice(legacyNameEnd)
  ]);

  var cp = constantPoolEnd(data),
    overlays: Array<{
      name: string;
      descriptor: string;
      helperDescriptor: string;
      returnOpcode: number;
      maxStack: number;
      maxLocals: number;
      codePrefix: number[];
    }> = [
      {
        name: 'dividedBy',
        descriptor: '(Ljava/time/Duration;)J',
        helperDescriptor: '(Ljava/time/Duration;Ljava/time/Duration;)J',
        returnOpcode: 0xad,
        maxStack: 2,
        maxLocals: 2,
        codePrefix: [0x2a, 0x2b]
      },
      {
        name: 'toSeconds',
        descriptor: '()J',
        helperDescriptor: '(Ljava/time/Duration;)J',
        returnOpcode: 0xad,
        maxStack: 2,
        maxLocals: 1,
        codePrefix: [0x2a]
      },
      {
        name: 'isPositive',
        descriptor: '()Z',
        helperDescriptor: '(Ljava/time/Duration;)Z',
        returnOpcode: 0xac,
        maxStack: 1,
        maxLocals: 1,
        codePrefix: [0x2a]
      },
      {
        name: 'toDaysPart',
        descriptor: '()J',
        helperDescriptor: '(Ljava/time/Duration;)J',
        returnOpcode: 0xad,
        maxStack: 2,
        maxLocals: 1,
        codePrefix: [0x2a]
      },
      {
        name: 'toHoursPart',
        descriptor: '()I',
        helperDescriptor: '(Ljava/time/Duration;)I',
        returnOpcode: 0xac,
        maxStack: 1,
        maxLocals: 1,
        codePrefix: [0x2a]
      },
      {
        name: 'toMinutesPart',
        descriptor: '()I',
        helperDescriptor: '(Ljava/time/Duration;)I',
        returnOpcode: 0xac,
        maxStack: 1,
        maxLocals: 1,
        codePrefix: [0x2a]
      },
      {
        name: 'toSecondsPart',
        descriptor: '()I',
        helperDescriptor: '(Ljava/time/Duration;)I',
        returnOpcode: 0xac,
        maxStack: 1,
        maxLocals: 1,
        codePrefix: [0x2a]
      },
      {
        name: 'toMillisPart',
        descriptor: '()I',
        helperDescriptor: '(Ljava/time/Duration;)I',
        returnOpcode: 0xac,
        maxStack: 1,
        maxLocals: 1,
        codePrefix: [0x2a]
      },
      {
        name: 'toNanosPart',
        descriptor: '()I',
        helperDescriptor: '(Ljava/time/Duration;)I',
        returnOpcode: 0xac,
        maxStack: 1,
        maxLocals: 1,
        codePrefix: [0x2a]
      }
    ],
    helperNameIndex = cp.count,
    helperClassIndex = cp.count + 1,
    codeNameIndex = cp.count + 2,
    extraConstants = Buffer.concat([
      utf8Constant('java/time/DoppioDuration'),
      Buffer.concat([Buffer.from([7]), u2(helperNameIndex)]),
      utf8Constant('Code')
    ].concat(overlays.reduce((constants: Buffer[], overlay, index: number) => {
      var nameIndex = cp.count + 3 + index * 5,
        descriptorIndex = nameIndex + 1,
        helperDescriptorIndex = nameIndex + 2,
        nameAndTypeIndex = nameIndex + 3;
      constants.push(
        utf8Constant(overlay.name),
        utf8Constant(overlay.descriptor),
        utf8Constant(overlay.helperDescriptor),
        Buffer.concat([Buffer.from([12]), u2(nameIndex), u2(helperDescriptorIndex)]),
        Buffer.concat([Buffer.from([10]), u2(helperClassIndex), u2(nameAndTypeIndex)])
      );
      return constants;
    }, []))),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + 3 + overlays.length * 5),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    methodData = Buffer.concat(overlays.map((overlay, index: number) => {
      var nameIndex = cp.count + 3 + index * 5,
        descriptorIndex = nameIndex + 1,
        helperMethodIndex = nameIndex + 4,
        code = Buffer.concat([
          Buffer.from(overlay.codePrefix.concat([0xb8])),
          u2(helperMethodIndex),
          Buffer.from([overlay.returnOpcode])
        ]);
      return Buffer.concat([
        u2(0x0001),
        u2(nameIndex),
        u2(descriptorIndex),
        u2(1),
        u2(codeNameIndex),
        u4(12 + code.length),
        u2(overlay.maxStack),
        u2(overlay.maxLocals),
        u4(code.length),
        code,
        u2(0),
        u2(0)
      ]);
    }));

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + overlays.length),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    methodData,
    withConstants.slice(methods.endOffset)
  ]);
}

function addJavaLangInvokeMethodHandlesModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    overlays = [
      ['privateLookupIn', '(Ljava/lang/Class;Ljava/lang/invoke/MethodHandles$Lookup;)Ljava/lang/invoke/MethodHandles$Lookup;'],
      ['zero', '(Ljava/lang/Class;)Ljava/lang/invoke/MethodHandle;'],
      ['empty', '(Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;'],
      ['arrayLength', '(Ljava/lang/Class;)Ljava/lang/invoke/MethodHandle;'],
      ['arrayConstructor', '(Ljava/lang/Class;)Ljava/lang/invoke/MethodHandle;'],
      ['dropArgumentsToMatch', '(Ljava/lang/invoke/MethodHandle;ILjava/util/List;I)Ljava/lang/invoke/MethodHandle;'],
      ['dropReturn', '(Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'],
      ['foldArguments', '(Ljava/lang/invoke/MethodHandle;ILjava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'],
      ['loop', '([[Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'],
      ['whileLoop', '(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'],
      ['doWhileLoop', '(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'],
      ['countedLoop', '(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'],
      ['countedLoop', '(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'],
      ['iteratedLoop', '(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'],
      ['tryFinally', '(Ljava/lang/invoke/MethodHandle;Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;'],
      ['tableSwitch', '(Ljava/lang/invoke/MethodHandle;[Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;']
    ],
    extraConstants = Buffer.concat(overlays.reduce((constants: Buffer[], overlay: string[]) => {
      constants.push(utf8Constant(overlay[0]), utf8Constant(overlay[1]));
      return constants;
    }, [])),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + overlays.length * 2),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    methodData = Buffer.concat(overlays.map((overlay: string[], index: number) => {
      var nameIndex = cp.count + index * 2,
        descriptorIndex = nameIndex + 1;
      return Buffer.concat([
        u2(0x0109),
        u2(nameIndex),
        u2(descriptorIndex),
        u2(0)
      ]);
    }));

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + overlays.length),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    methodData,
    withConstants.slice(methods.endOffset)
  ]);
}

/** Java 8 wraps filters in the opposite execution order from the modern API.
 * Replace only this public Code body, retaining flags and non-Code attributes;
 * the helper reuses the unchanged stock single-filter implementation. */
function addJavaLangInvokeFilterArgumentsModernOverlay(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    descriptor = '(Ljava/lang/invoke/MethodHandle;I[Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;',
    extraConstants = Buffer.concat([
      utf8Constant('Code'),
      utf8Constant('java/lang/invoke/DoppioMethodHandles'),
      Buffer.concat([Buffer.from([7]), u2(cp.count + 1)]),
      utf8Constant('filterArguments'),
      utf8Constant(descriptor),
      Buffer.concat([Buffer.from([12]), u2(cp.count + 3), u2(cp.count + 4)]),
      Buffer.concat([Buffer.from([10]), u2(cp.count + 2), u2(cp.count + 5)])
    ]),
    withConstants = Buffer.concat([
      data.slice(0, 8), u2(cp.count + 7), data.slice(10, cp.offset),
      extraConstants, data.slice(cp.offset)
    ]),
    code = Buffer.concat([
      Buffer.from([0x2a, 0x1b, 0x2c, 0xb8]), u2(cp.count + 6), Buffer.from([0xb0])
    ]);
  return replaceMethodCode(withConstants, cp.offset + extraConstants.length,
    'filterArguments', descriptor, cp.count, 3, 3, code);
}

/** Append C3 delegates only after the older invoke overlays have allocated
 * their constants. Keep their Code operands stable, and retain the complete
 * stock findVirtual body under a private alias for non-VarHandle lookups. */
function addJavaLangInvokeVarHandleModernOverlays(data: Buffer, lookup: boolean): Buffer {
  var utf8: {[index: number]: string} = {},
    cp = constantPoolEnd(data, utf8),
    constants: Buffer[] = [],
    nextIndex = cp.count;
  function addConstant(value: Buffer): number {
    var index = nextIndex++;
    constants.push(value);
    return index;
  }
  function addUtf8(value: string): number { return addConstant(utf8Constant(value)); }
  function addClass(value: string): number {
    return addConstant(Buffer.concat([Buffer.from([7]), u2(addUtf8(value))]));
  }
  function addMethodRef(owner: number, name: string, descriptor: string): number {
    var nameIndex = addUtf8(name), descriptorIndex = addUtf8(descriptor),
      nameAndType = addConstant(Buffer.concat([
        Buffer.from([12]), u2(nameIndex), u2(descriptorIndex)
      ]));
    return addConstant(Buffer.concat([Buffer.from([10]), u2(owner), u2(nameAndType)]));
  }
  var codeName = addUtf8('Code'), signatureName = addUtf8('Signature'),
    exceptionsName = addUtf8('Exceptions'),
    helperClass = addClass('java/lang/invoke/DoppioVarHandles'),
    lookupDescriptor = 'Ljava/lang/invoke/MethodHandles$Lookup;',
    fieldDescriptor = '(Ljava/lang/Class;Ljava/lang/String;Ljava/lang/Class;)Ljava/lang/invoke/VarHandle;',
    virtualDescriptor = '(Ljava/lang/Class;Ljava/lang/String;Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;',
    illegalAccess = lookup ? addClass('java/lang/IllegalAccessException') : 0,
    noSuchField = lookup ? addClass('java/lang/NoSuchFieldException') : 0,
    overlays: Array<{name: string; descriptor: string; arguments: number;
      signature?: string; exceptions?: number[]}> = lookup ? [
      {name: 'findVarHandle', descriptor: fieldDescriptor, arguments: 4,
        signature: '(Ljava/lang/Class<*>;Ljava/lang/String;Ljava/lang/Class<*>;)Ljava/lang/invoke/VarHandle;',
        exceptions: [noSuchField, illegalAccess]},
      {name: 'findStaticVarHandle', descriptor: fieldDescriptor, arguments: 4,
        signature: '(Ljava/lang/Class<*>;Ljava/lang/String;Ljava/lang/Class<*>;)Ljava/lang/invoke/VarHandle;',
        exceptions: [noSuchField, illegalAccess]},
      {name: 'unreflectVarHandle', descriptor: '(Ljava/lang/reflect/Field;)Ljava/lang/invoke/VarHandle;',
        arguments: 2, exceptions: [illegalAccess]}
    ] : [
      {name: 'arrayElementVarHandle', descriptor: '(Ljava/lang/Class;)Ljava/lang/invoke/VarHandle;',
        arguments: 1, signature: '(Ljava/lang/Class<*>;)Ljava/lang/invoke/VarHandle;'},
      {name: 'varHandleInvoker', descriptor: '(Ljava/lang/invoke/VarHandle$AccessMode;Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;',
        arguments: 2},
      {name: 'varHandleExactInvoker', descriptor: '(Ljava/lang/invoke/VarHandle$AccessMode;Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;',
        arguments: 2}
    ],
    methodData = overlays.map((overlay): Buffer => {
      var nameIndex = addUtf8(overlay.name), descriptorIndex = addUtf8(overlay.descriptor),
        helperDescriptor = lookup ? '(' + lookupDescriptor + overlay.descriptor.slice(1) : overlay.descriptor,
        helperMethod = addMethodRef(helperClass, overlay.name, helperDescriptor),
        loads: number[] = [];
      for (var i = 0; i < overlay.arguments; i++) loads.push(0x2a + i);
      var code = Buffer.concat([Buffer.from(loads.concat([0xb8])), u2(helperMethod), Buffer.from([0xb0])]),
        attributes = [Buffer.concat([
          u2(codeName), u4(12 + code.length), u2(overlay.arguments), u2(overlay.arguments),
          u4(code.length), code, u2(0), u2(0)
        ])];
      if (overlay.signature !== undefined) {
        attributes.push(Buffer.concat([u2(signatureName), u4(2), u2(addUtf8(overlay.signature))]));
      }
      if (overlay.exceptions !== undefined) {
        attributes.push(Buffer.concat([u2(exceptionsName), u4(2 + 2 * overlay.exceptions.length),
          u2(overlay.exceptions.length), Buffer.concat(overlay.exceptions.map(u2))]));
      }
      return Buffer.concat([u2(lookup ? 0x0001 : 0x0009), u2(nameIndex), u2(descriptorIndex),
        u2(attributes.length), Buffer.concat(attributes)]);
    }),
    virtualCode: Buffer = null;
  if (lookup) {
    var methods = methodsInfo(data, cp.offset), offset = methods.countOffset + 2,
      aliasName = addUtf8('doppioFindVirtualBase'), found = false;
    for (var index = 0; index < methods.count; index++) {
      var end = skipMember(data, offset);
      if (utf8[data.readUInt16BE(offset + 2)] === 'findVirtual' &&
          utf8[data.readUInt16BE(offset + 4)] === virtualDescriptor) {
        methodData.push(Buffer.concat([u2(0x0002), u2(aliasName), data.slice(offset + 4, end)]));
        found = true;
        break;
      }
      offset = end;
    }
    if (!found) throw new Error('Stock Lookup.findVirtual is missing');
    virtualCode = Buffer.concat([Buffer.from([0x2a, 0x2b, 0x2c, 0x2d, 0xb8]),
      u2(addMethodRef(helperClass, 'findVirtual', '(' + lookupDescriptor + virtualDescriptor.slice(1))),
      Buffer.from([0xb0])]);
  }
  var extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([data.slice(0, 8), u2(nextIndex), data.slice(10, cp.offset),
      extraConstants, data.slice(cp.offset)]),
    bodyOffset = cp.offset + extraConstants.length,
    withVirtual = lookup ? replaceMethodCode(withConstants, bodyOffset, 'findVirtual',
      virtualDescriptor, codeName, 4, 4, virtualCode) : withConstants,
    table = methodsInfo(withVirtual, bodyOffset);
  return Buffer.concat([withVirtual.slice(0, table.countOffset), u2(table.count + methodData.length),
    withVirtual.slice(table.countOffset + 2, table.endOffset), Buffer.concat(methodData),
    withVirtual.slice(table.endOffset)]);
}

function addJavaLangInvokeMethodHandleModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    overlays = [
      ['asCollector', '(ILjava/lang/Class;I)Ljava/lang/invoke/MethodHandle;'],
      ['asSpreader', '(ILjava/lang/Class;I)Ljava/lang/invoke/MethodHandle;']
    ],
    delegateIndex = cp.count + overlays.length * 2,
    delegateDescriptor = '(Ljava/lang/invoke/MethodHandle;Z)Ljava/lang/invoke/MethodHandle;',
    delegateConstants = Buffer.concat([
      utf8Constant('withVarargs'),
      utf8Constant('(Z)Ljava/lang/invoke/MethodHandle;'),
      utf8Constant('Code'),
      utf8Constant('java/lang/invoke/DoppioMethodHandleVarargs'),
      Buffer.concat([Buffer.from([7]), u2(delegateIndex + 3)]),
      utf8Constant(delegateDescriptor),
      Buffer.concat([Buffer.from([12]), u2(delegateIndex), u2(delegateIndex + 5)]),
      Buffer.concat([Buffer.from([10]), u2(delegateIndex + 4), u2(delegateIndex + 6)])
    ]),
    extraConstants = Buffer.concat(overlays.reduce((constants: Buffer[], overlay: string[]) => {
      constants.push(utf8Constant(overlay[0]), utf8Constant(overlay[1]));
      return constants;
    }, []).concat([delegateConstants])),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(delegateIndex + 8),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    methodData = Buffer.concat(overlays.map((overlay: string[], index: number) => {
      var nameIndex = cp.count + index * 2,
        descriptorIndex = nameIndex + 1;
      return Buffer.concat([
        u2(0x0101),
        u2(nameIndex),
        u2(descriptorIndex),
        u2(0)
      ]);
    })),
    delegateCode = Buffer.concat([
      Buffer.from([0x2a, 0x1b, 0xb8]), u2(delegateIndex + 7), Buffer.from([0xb0])
    ]),
    delegate = Buffer.concat([
      u2(0x0001), u2(delegateIndex), u2(delegateIndex + 1), u2(1),
      u2(delegateIndex + 2), u4(12 + delegateCode.length),
      u2(2), u2(2), u4(delegateCode.length), delegateCode, u2(0), u2(0)
    ]);

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + overlays.length + 1),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    methodData,
    delegate,
    withConstants.slice(methods.endOffset)
  ]);
}

/** Append nominal API delegates without changing any stock member or Code.
 * The helper projects held metadata, while resolution remains caller-checked. */
function addJavaLangInvokeNominalOverlays(data: Buffer, methodType: boolean): Buffer {
  var utf8Values: {[index: number]: string} = {}, cp = constantPoolEnd(data, utf8Values),
    table = methodsInfo(data, cp.offset), constants: Buffer[] = [], next = cp.count;
  function utf8(value: string): number { constants.push(utf8Constant(value)); return next++; }
  function cls(value: string): number {
    var name = utf8(value), index = next++;
    constants.push(Buffer.concat([Buffer.from([7]), u2(name)]));
    return index;
  }
  function ref(owner: number, name: string, descriptor: string): number {
    var nameIndex = utf8(name), descriptorIndex = utf8(descriptor), pair = next++;
    constants.push(Buffer.concat([Buffer.from([12]), u2(nameIndex), u2(descriptorIndex)]));
    var index = next++;
    constants.push(Buffer.concat([Buffer.from([10]), u2(owner), u2(pair)]));
    return index;
  }
  var nominalInterface = cls('java/lang/constant/Constable'), helper = cls('java/lang/invoke/DoppioNominalConstants'),
    codeName = utf8('Code'), signatureName = utf8('Signature'), describeName = utf8('describeConstable'),
    describeDescriptor = utf8('()Ljava/util/Optional;'),
    type = methodType ? 'MethodType' : 'MethodHandle',
    describeSignature = utf8('()Ljava/util/Optional<Ljava/lang/constant/' + type + 'Desc;>;'),
    delegate = ref(helper, 'describe' + type, '(Ljava/lang/invoke/' + type + ';)Ljava/util/Optional;'),
    newMethods: Buffer[] = [], originalMethods = Buffer.from(data.slice(table.countOffset + 2, table.endOffset));
  function codeMethod(name: number, descriptor: number, code: Buffer, signature?: number): Buffer {
    return Buffer.concat([u2(0x0001), u2(name), u2(descriptor), u2(signature === undefined ? 1 : 2),
      u2(codeName), u4(12 + code.length), u2(1), u2(1), u4(code.length), code, u2(0), u2(0),
      signature === undefined ? Buffer.alloc(0) : Buffer.concat([u2(signatureName), u4(2), u2(signature)])]);
  }
  newMethods.push(codeMethod(describeName, describeDescriptor,
    Buffer.concat([Buffer.from([0x2a, 0xb8]), u2(delegate), Buffer.from([0xb0])]), describeSignature));
  if (methodType) {
    var descriptorName = utf8('descriptorString'), descriptorDescriptor = utf8('()Ljava/lang/String;'),
      self = cls('java/lang/invoke/MethodType'), descriptorDelegate = ref(self, 'toMethodDescriptorString', '()Ljava/lang/String;');
    newMethods.push(codeMethod(descriptorName, descriptorDescriptor,
      Buffer.concat([Buffer.from([0x2a, 0xb6]), u2(descriptorDelegate), Buffer.from([0xb0])])));
    // The Java8 implementation derives descriptors by replacing dots in
    // Class.getName(), which incorrectly nominalizes a hidden-class suffix.
    // Retain its full stock Code privately, and expose a fixed native that uses
    // actual held ClassData descriptors instead of guessing from runtime names.
    var aliasName = utf8('$doppio$nominal$toMethodDescriptorString'), methodOffset = 0, found = false;
    for (var methodIndex = 0; methodIndex < table.count; methodIndex++) {
      var start = methodOffset, flags = originalMethods.readUInt16BE(start), nameIndex = originalMethods.readUInt16BE(start + 2),
        descriptorIndex = originalMethods.readUInt16BE(start + 4), attributeCount = originalMethods.readUInt16BE(start + 6),
        retainedAttributes: Buffer[] = [];
      methodOffset += 8;
      for (var attributeIndex = 0; attributeIndex < attributeCount; attributeIndex++) {
        var attributeStart = methodOffset, attributeName = originalMethods.readUInt16BE(methodOffset),
          attributeLength = originalMethods.readUInt32BE(methodOffset + 2);
        methodOffset += 6 + attributeLength;
        if (utf8Values[attributeName] !== 'Code') retainedAttributes.push(originalMethods.slice(attributeStart, methodOffset));
      }
      if (utf8Values[nameIndex] === 'toMethodDescriptorString' && utf8Values[descriptorIndex] === '()Ljava/lang/String;') {
        if (found || flags !== 0x0001 || attributeCount === retainedAttributes.length) {
          throw new Error('Unexpected stock MethodType descriptor method');
        }
        found = true;
        originalMethods.writeUInt16BE(0x1002, start);
        originalMethods.writeUInt16BE(aliasName, start + 2);
        newMethods.push(Buffer.concat([u2(0x0101), u2(nameIndex), u2(descriptorIndex), u2(retainedAttributes.length),
          Buffer.concat(retainedAttributes)]));
      }
    }
    if (!found) throw new Error('Missing stock MethodType descriptor method');
  }
  // When a stock class already declares a generic class signature, keep it in
  // sync with the appended raw interface. Absence needs no invented signature.
  var attributes = Buffer.from(data.slice(table.endOffset)), offset = 2;
  for (var i = 0; i < attributes.readUInt16BE(0); i++) {
    var name = attributes.readUInt16BE(offset), length = attributes.readUInt32BE(offset + 2);
    if (utf8Values[name] === 'Signature' && length === 2) {
      var originalSignature = utf8Values[attributes.readUInt16BE(offset + 6)];
      attributes.writeUInt16BE(utf8(originalSignature + 'Ljava/lang/constant/Constable;'), offset + 6);
    }
    offset += 6 + length;
  }
  var interfaceOffset = cp.offset + 6, interfaceCount = data.readUInt16BE(interfaceOffset),
    interfaceEnd = interfaceOffset + 2 + interfaceCount * 2;
  return Buffer.concat([data.slice(0, 8), u2(next), data.slice(10, cp.offset), Buffer.concat(constants),
    data.slice(cp.offset, interfaceOffset), u2(interfaceCount + 1), data.slice(interfaceOffset + 2, interfaceEnd), u2(nominalInterface),
    data.slice(interfaceEnd, table.countOffset), u2(table.count + newMethods.length),
    originalMethods, Buffer.concat(newMethods), attributes]);
}

/** C5 delegates append their constants after every retained invoke overlay.
 * Public factories retain real Code, declared checked exceptions and varargs
 * metadata; private VM hooks remain only on the fixed helper class. */
function addJavaLangInvokeHiddenClassOverlays(data: Buffer, lookup: boolean): Buffer {
  var cp = constantPoolEnd(data), constants: Buffer[] = [], nextIndex = cp.count;
  function utf8(value: string): number { constants.push(utf8Constant(value)); return nextIndex++; }
  function cls(value: string): number {
    var name = utf8(value), index = nextIndex++;
    constants.push(Buffer.concat([Buffer.from([7]), u2(name)]));
    return index;
  }
  function method(owner: number, name: string, descriptor: string): number {
    var n = utf8(name), d = utf8(descriptor), pair = nextIndex++;
    constants.push(Buffer.concat([Buffer.from([12]), u2(n), u2(d)]));
    var index = nextIndex++;
    constants.push(Buffer.concat([Buffer.from([10]), u2(owner), u2(pair)]));
    return index;
  }
  var codeName = utf8('Code'), signatureName = utf8('Signature'), exceptionsName = utf8('Exceptions'),
    helper = cls('java/lang/invoke/DoppioHiddenClasses'), illegalAccess = cls('java/lang/IllegalAccessException'),
    lookupType = 'Ljava/lang/invoke/MethodHandles$Lookup;', optionType = '[Ljava/lang/invoke/MethodHandles$Lookup$ClassOption;',
    entries = lookup ? [
      {name: 'defineHiddenClass', descriptor: '([BZ' + optionType + ')' + lookupType,
        loads: [0x2a, 0x2b, 0x1c, 0x2d], words: 4,
        signature: '([BZ' + optionType + ')' + lookupType, varargs: true},
      {name: 'defineHiddenClassWithClassData', descriptor: '([BLjava/lang/Object;Z' + optionType + ')' + lookupType,
        loads: [0x2a, 0x2b, 0x2c, 0x1d, 0x19, 4], words: 5,
        signature: '([BLjava/lang/Object;Z' + optionType + ')' + lookupType, varargs: true}
    ] : [
      {name: 'classData', descriptor: '(' + lookupType + 'Ljava/lang/String;Ljava/lang/Class;)Ljava/lang/Object;',
        loads: [0x2a, 0x2b, 0x2c], words: 3,
        signature: '<T:Ljava/lang/Object;>(' + lookupType + 'Ljava/lang/String;Ljava/lang/Class<TT;>;)TT;', varargs: false},
      {name: 'classDataAt', descriptor: '(' + lookupType + 'Ljava/lang/String;Ljava/lang/Class;I)Ljava/lang/Object;',
        loads: [0x2a, 0x2b, 0x2c, 0x1d], words: 4,
        signature: '<T:Ljava/lang/Object;>(' + lookupType + 'Ljava/lang/String;Ljava/lang/Class<TT;>;I)TT;', varargs: false}
    ],
    bodies = entries.map(entry => {
      var name = utf8(entry.name), descriptor = utf8(entry.descriptor),
        target = method(helper, entry.name, lookup ? '(' + lookupType + entry.descriptor.slice(1) : entry.descriptor),
        code = Buffer.concat([Buffer.from(entry.loads.concat([0xb8])), u2(target), Buffer.from([0xb0])]),
        attributes = [Buffer.concat([u2(codeName), u4(12 + code.length), u2(entry.words), u2(entry.words),
          u4(code.length), code, u2(0), u2(0)]),
          Buffer.concat([u2(exceptionsName), u4(4), u2(1), u2(illegalAccess)])];
      if (!lookup) attributes.push(Buffer.concat([u2(signatureName), u4(2), u2(utf8(entry.signature))]));
      return Buffer.concat([u2((lookup ? 0x0001 : 0x0009) | (entry.varargs ? 0x0080 : 0)),
        u2(name), u2(descriptor), u2(attributes.length), Buffer.concat(attributes)]);
    }),
    extra = Buffer.concat(constants), withConstants = Buffer.concat([data.slice(0, 8), u2(nextIndex),
      data.slice(10, cp.offset), extra, data.slice(cp.offset)]), table = methodsInfo(withConstants, cp.offset + extra.length);
  return Buffer.concat([withConstants.slice(0, table.countOffset), u2(table.count + bodies.length),
    withConstants.slice(table.countOffset + 2, table.endOffset), Buffer.concat(bodies), withConstants.slice(table.endOffset)]);
}

/** Project a compiled binary-name shim as a genuine public nested type in
 * both the runtime and compiler-facing class files. */
function addNestedTypeMetadata(data: Buffer, owner: string, simpleName: string, flags: number): Buffer {
  var names: {[index: number]: string} = {}, cp = constantPoolEnd(data, names),
    constants = Buffer.concat([
      utf8Constant('InnerClasses'), utf8Constant(owner + '$' + simpleName),
      Buffer.concat([Buffer.from([7]), u2(cp.count + 1)]),
      utf8Constant(owner), Buffer.concat([Buffer.from([7]), u2(cp.count + 3)]),
      utf8Constant(simpleName)
    ]),
    withConstants = Buffer.concat([data.slice(0, 8), u2(cp.count + 6), data.slice(10, cp.offset),
      constants, data.slice(cp.offset)]),
    table = methodsInfo(withConstants, cp.offset + constants.length), countOffset = table.endOffset,
    count = withConstants.readUInt16BE(countOffset), offset = countOffset + 2,
    entry = Buffer.concat([u2(cp.count + 2), u2(cp.count + 4), u2(cp.count + 5), u2(flags)]);
  for (var i = 0; i < count; i++) {
    var nameIndex = withConstants.readUInt16BE(offset), length = withConstants.readUInt32BE(offset + 2);
    if (names[nameIndex] === 'InnerClasses') {
      var members = withConstants.readUInt16BE(offset + 6);
      return Buffer.concat([withConstants.slice(0, offset + 2), u4(length + entry.length), u2(members + 1),
        withConstants.slice(offset + 8, offset + 6 + length), entry, withConstants.slice(offset + 6 + length)]);
    }
    offset += 6 + length;
  }
  return Buffer.concat([withConstants.slice(0, countOffset), u2(count + 1), withConstants.slice(countOffset + 2),
    u2(cp.count), u4(2 + entry.length), u2(1), entry]);
}

function addHiddenUnreflectSetterOverlay(data: Buffer): Buffer {
  var names: {[index: number]: string} = {}, cp = constantPoolEnd(data, names),
    descriptor = '(Ljava/lang/reflect/Field;)Ljava/lang/invoke/MethodHandle;',
    constants = Buffer.concat([utf8Constant('Code'), utf8Constant('doppioHiddenFinalBase$unreflectSetter'),
      utf8Constant('java/lang/invoke/DoppioHiddenClasses'), Buffer.concat([Buffer.from([7]), u2(cp.count + 2)]),
      utf8Constant('unreflectSetter'), utf8Constant('(Ljava/lang/invoke/MethodHandles$Lookup;' + descriptor.slice(1)),
      Buffer.concat([Buffer.from([12]), u2(cp.count + 4), u2(cp.count + 5)]),
      Buffer.concat([Buffer.from([10]), u2(cp.count + 3), u2(cp.count + 6)])]),
    table = methodsInfo(data, cp.offset), offset = table.countOffset + 2, alias: Buffer = null;
  for (var i = 0; i < table.count; i++) {
    var end = skipMember(data, offset);
    if (names[data.readUInt16BE(offset + 2)] === 'unreflectSetter' && names[data.readUInt16BE(offset + 4)] === descriptor) {
      alias = Buffer.concat([u2((data.readUInt16BE(offset) & ~0x0007) | 0x0002), u2(cp.count + 1), data.slice(offset + 4, end)]);
      break;
    }
    offset = end;
  }
  if (alias === null) throw new Error('Stock Lookup.unreflectSetter is missing');
  var withConstants = Buffer.concat([data.slice(0, 8), u2(cp.count + 8), data.slice(10, cp.offset), constants, data.slice(cp.offset)]),
    bodyOffset = cp.offset + constants.length, rewritten = replaceMethodCode(withConstants, bodyOffset,
      'unreflectSetter', descriptor, cp.count, 2, 2, Buffer.concat([Buffer.from([0x2a, 0x2b, 0xb8]), u2(cp.count + 7), Buffer.from([0xb0])]));
  table = methodsInfo(rewritten, bodyOffset);
  return Buffer.concat([rewritten.slice(0, table.countOffset), u2(table.count + 1),
    rewritten.slice(table.countOffset + 2, table.endOffset), alias, rewritten.slice(table.endOffset)]);
}

function addHiddenCanonicalNameOverlay(data: Buffer): Buffer {
  var names: {[index: number]: string} = {}, cp = constantPoolEnd(data, names),
    descriptor = '()Ljava/lang/String;',
    constants = Buffer.concat([utf8Constant('Code'), utf8Constant('doppioHiddenCanonicalNameBase'),
      utf8Constant('java/lang/invoke/DoppioHiddenClasses'), Buffer.concat([Buffer.from([7]), u2(cp.count + 2)]),
      utf8Constant('canonicalName'), utf8Constant('(Ljava/lang/Class;)Ljava/lang/String;'),
      Buffer.concat([Buffer.from([12]), u2(cp.count + 4), u2(cp.count + 5)]),
      Buffer.concat([Buffer.from([10]), u2(cp.count + 3), u2(cp.count + 6)])]),
    table = methodsInfo(data, cp.offset), offset = table.countOffset + 2, alias: Buffer = null;
  for (var i = 0; i < table.count; i++) {
    var end = skipMember(data, offset);
    if (names[data.readUInt16BE(offset + 2)] === 'getCanonicalName' && names[data.readUInt16BE(offset + 4)] === descriptor) {
      alias = Buffer.concat([u2((data.readUInt16BE(offset) & ~0x0007) | 0x0002), u2(cp.count + 1), data.slice(offset + 4, end)]);
      break;
    }
    offset = end;
  }
  if (alias === null) throw new Error('Stock Class.getCanonicalName is missing');
  var withConstants = Buffer.concat([data.slice(0, 8), u2(cp.count + 8), data.slice(10, cp.offset), constants, data.slice(cp.offset)]),
    bodyOffset = cp.offset + constants.length, rewritten = replaceMethodCode(withConstants, bodyOffset,
      'getCanonicalName', descriptor, cp.count, 1, 1, Buffer.concat([Buffer.from([0x2a, 0xb8]), u2(cp.count + 7), Buffer.from([0xb0])]));
  table = methodsInfo(rewritten, bodyOffset);
  return Buffer.concat([rewritten.slice(0, table.countOffset), u2(table.count + 1),
    rewritten.slice(table.countOffset + 2, table.endOffset), alias, rewritten.slice(table.endOffset)]);
}

/** Guard only hidden-class final writes, preserving each complete stock Code
 * body and its StackMapTable under a private alias. Ordinary final fields and
 * records retain their existing behavior outside the selected C5 boundary. */
function addHiddenFinalFieldWriteOverlays(data: Buffer): Buffer {
  var names: {[index: number]: string} = {}, cp = constantPoolEnd(data, names),
    constants: Buffer[] = [], nextIndex = cp.count;
  function utf8(value: string): number { constants.push(utf8Constant(value)); return nextIndex++; }
  function cls(value: string): number {
    var name = utf8(value), index = nextIndex++;
    constants.push(Buffer.concat([Buffer.from([7]), u2(name)])); return index;
  }
  function ref(owner: number, nameIndex: number, descriptorIndex: number): number {
    var pair = nextIndex++, index = nextIndex++;
    constants.push(Buffer.concat([Buffer.from([12]), u2(nameIndex), u2(descriptorIndex)]),
      Buffer.concat([Buffer.from([10]), u2(owner), u2(pair)]));
    return index;
  }
  var codeName = utf8('Code'), helper = cls('java/lang/invoke/DoppioHiddenClasses'), owner = cls('java/lang/reflect/Field'),
    guard = ref(helper, utf8('checkFieldWritable'), utf8('(Ljava/lang/reflect/Field;)V')),
    table = methodsInfo(data, cp.offset), offset = table.countOffset + 2, aliases: Buffer[] = [],
    rewrites: {name: string; descriptor: string; words: number; code: Buffer}[] = [],
    types: {[name: string]: {descriptor: string; load: number; width: number}} = {
      set: {descriptor: 'Ljava/lang/Object;', load: 0x2c, width: 1},
      setBoolean: {descriptor: 'Z', load: 0x1c, width: 1},
      setByte: {descriptor: 'B', load: 0x1c, width: 1},
      setChar: {descriptor: 'C', load: 0x1c, width: 1},
      setShort: {descriptor: 'S', load: 0x1c, width: 1},
      setInt: {descriptor: 'I', load: 0x1c, width: 1},
      setLong: {descriptor: 'J', load: 0x20, width: 2},
      setFloat: {descriptor: 'F', load: 0x24, width: 1},
      setDouble: {descriptor: 'D', load: 0x28, width: 2}
    };
  for (var i = 0; i < table.count; i++) {
    var end = skipMember(data, offset), name = names[data.readUInt16BE(offset + 2)], type = types[name],
      descriptor = names[data.readUInt16BE(offset + 4)];
    if (type && descriptor === '(Ljava/lang/Object;' + type.descriptor + ')V') {
      var aliasName = utf8('doppioHiddenFinalBase$' + name),
        alias = ref(owner, aliasName, data.readUInt16BE(offset + 4));
      aliases.push(Buffer.concat([u2((data.readUInt16BE(offset) & ~0x0007) | 0x0002), u2(aliasName), data.slice(offset + 4, end)]));
      rewrites.push({name, descriptor, words: 2 + type.width, code: Buffer.concat([
        Buffer.from([0x2a, 0xb8]), u2(guard), Buffer.from([0x2a, 0x2b, type.load, 0xb7]), u2(alias), Buffer.from([0xb1])
      ])});
    }
    offset = end;
  }
  if (aliases.length !== 9) throw new Error('Stock Field write declaration inventory changed');
  var extra = Buffer.concat(constants), rewritten = Buffer.concat([data.slice(0, 8), u2(nextIndex),
    data.slice(10, cp.offset), extra, data.slice(cp.offset)]), bodyOffset = cp.offset + extra.length;
  rewrites.forEach(entry => {
    rewritten = replaceMethodCode(rewritten, bodyOffset, entry.name, entry.descriptor,
      codeName, entry.words, entry.words, entry.code);
  });
  table = methodsInfo(rewritten, bodyOffset);
  return Buffer.concat([rewritten.slice(0, table.countOffset), u2(table.count + aliases.length),
    rewritten.slice(table.countOffset + 2, table.endOffset), Buffer.concat(aliases), rewritten.slice(table.endOffset)]);
}

function addJavaLangInvokeSpreadArgumentModernOverlay(data: Buffer): Buffer {
  var utf8Constants: {[index: number]: string} = {},
    cp = constantPoolEnd(data, utf8Constants),
    initNameIndex = 0,
    voidDescriptorIndex = 0;
  Object.keys(utf8Constants).forEach((key: string): void => {
    if (utf8Constants[+key] === '<init>') initNameIndex = +key;
    if (utf8Constants[+key] === '()V') voidDescriptorIndex = +key;
  });
  if (initNameIndex === 0 || voidDescriptorIndex === 0) {
    throw new Error('Spread argument overlay requires constructor constants');
  }
  var methods = methodsInfo(data, cp.offset),
    methodOffset = methods.countOffset + 2;
  for (var methodIndex = 0; methodIndex < methods.count; methodIndex++) {
    var methodStart = methodOffset;
    methodOffset = skipMember(data, methodStart);
    if (utf8Constants[data.readUInt16BE(methodStart + 2)] !== 'checkSpreadArgument' ||
        utf8Constants[data.readUInt16BE(methodStart + 4)] !== '(Ljava/lang/Object;I)V') continue;
    var attributeOffset = methodStart + 8,
      attributeCount = data.readUInt16BE(methodStart + 6);
    for (var attributeIndex = 0; attributeIndex < attributeCount; attributeIndex++) {
      var attributeStart = attributeOffset,
        attributeNameIndex = data.readUInt16BE(attributeStart),
        attributeEnd = attributeStart + 6 + data.readUInt32BE(attributeStart + 2);
      attributeOffset = attributeEnd;
      if (utf8Constants[attributeNameIndex] !== 'Code') continue;
      var codeStart = attributeStart + 14,
        codeLength = data.readUInt32BE(attributeStart + 10),
        codeEnd = codeStart + codeLength,
        originalCode = data.slice(codeStart, codeEnd);
      if (data.readUInt16BE(methodStart) !== 0x0008 || codeLength !== 68 ||
          data.readUInt16BE(attributeStart + 6) !== 2 || data.readUInt16BE(attributeStart + 8) !== 3 ||
          originalCode.slice(0, 9).toString('hex') !== '2ac700081b9a0028b1' ||
          data.readUInt16BE(codeEnd) !== 0) {
        throw new Error('Unsupported stock spread argument Code shape');
      }
      var extraConstants = Buffer.concat([
          utf8Constant('java/lang/NullPointerException'),
          Buffer.concat([Buffer.from([7]), u2(cp.count)]),
          Buffer.concat([Buffer.from([12]), u2(initNameIndex), u2(voidDescriptorIndex)]),
          Buffer.concat([Buffer.from([10]), u2(cp.count + 1), u2(cp.count + 2)]),
          utf8Constant('java/lang/Object'),
          Buffer.concat([Buffer.from([7]), u2(cp.count + 4)])
        ]),
        code = Buffer.concat([
          originalCode.slice(0, 6), u2(63), originalCode.slice(8),
          Buffer.from([0xbb]), u2(cp.count + 1), Buffer.from([0x59, 0xb7]),
          u2(cp.count + 3), Buffer.from([0xbf])
        ]),
        nestedCount = data.readUInt16BE(codeEnd + 2),
        nestedOffset = codeEnd + 4,
        nestedAttributes: Buffer[] = [],
        foundFrames = false;
      for (var nestedIndex = 0; nestedIndex < nestedCount; nestedIndex++) {
        var nestedStart = nestedOffset,
          nestedNameIndex = data.readUInt16BE(nestedStart);
        nestedOffset += 6 + data.readUInt32BE(nestedStart + 2);
        if (utf8Constants[nestedNameIndex] === 'StackMapTable') {
          if (foundFrames || data.slice(nestedStart + 6, nestedOffset).toString('hex') !== '00040915020a') {
            throw new Error('Unsupported stock spread argument stack-map shape');
          }
          foundFrames = true;
          nestedAttributes.push(fullFrameStackMapTable(nestedNameIndex,
            [9, 31, 34, 45, 68].map((pc: number): {pc: number; locals: Buffer[]} => ({
              pc: pc, locals: [stackMapObject(cp.count + 5), Buffer.from([1])]
            }))));
        } else {
          nestedAttributes.push(data.slice(nestedStart, nestedOffset));
        }
      }
      if (!foundFrames || nestedOffset !== attributeEnd) {
        throw new Error('Spread argument overlay requires exact stock Code attributes');
      }
      var withConstants = Buffer.concat([
        data.slice(0, 8), u2(cp.count + 6), data.slice(10, cp.offset),
        extraConstants, data.slice(cp.offset)
      ]);
      // Preserve every non-null instruction and null/zero return; only redirect
      // the positive-length null branch to the modern exception type.
      return replaceMethodCode(withConstants, cp.offset + extraConstants.length,
        'checkSpreadArgument', '(Ljava/lang/Object;I)V', attributeNameIndex,
        2, 3, code, undefined, undefined, nestedAttributes);
    }
    throw new Error('Spread argument validator is missing its Code attribute');
  }
  throw new Error('Missing stock spread argument validator');
}

function addJavaLangInvokeMethodHandlesLookupModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    constants: Buffer[] = [],
    nextIndex = cp.count;

  function addConstant(constant: Buffer): number {
    constants.push(constant);
    return nextIndex++;
  }

  function addUtf8(value: string): number {
    return addConstant(utf8Constant(value));
  }

  function addClass(name: string): number {
    var nameIndex = addUtf8(name);
    return addConstant(Buffer.concat([Buffer.from([7]), u2(nameIndex)]));
  }

  function addNameAndType(name: string, descriptor: string): number {
    var nameIndex = addUtf8(name),
      descriptorIndex = addUtf8(descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([12]),
      u2(nameIndex),
      u2(descriptorIndex)
    ]));
  }

  function addMethodRef(ownerIndex: number, name: string, descriptor: string): number {
    var nameAndTypeIndex = addNameAndType(name, descriptor);
    return addConstant(Buffer.concat([
      Buffer.from([10]),
      u2(ownerIndex),
      u2(nameAndTypeIndex)
    ]));
  }

  var nativeOverlays = [
      ['previousLookupClass', '()Ljava/lang/Class;'],
      ['hasFullPrivilegeAccess', '()Z'],
      ['dropLookupMode', '(I)Ljava/lang/invoke/MethodHandles$Lookup;']
    ],
    nativeIndexes = nativeOverlays.map((overlay: string[]): number[] => [
      addUtf8(overlay[0]),
      addUtf8(overlay[1])
    ]),
    codeNameIndex = addUtf8('Code'),
    exceptionsNameIndex = addUtf8('Exceptions'),
    signatureNameIndex = addUtf8('Signature'),
    deprecatedNameIndex = addUtf8('Deprecated'),
    runtimeVisibleAnnotationsNameIndex = addUtf8('RuntimeVisibleAnnotations'),
    deprecatedDescriptorIndex = addUtf8('Ljava/lang/Deprecated;'),
    sinceNameIndex = addUtf8('since'),
    sinceValueIndex = addUtf8('14'),
    constantValueNameIndex = addUtf8('ConstantValue'),
    integerDescriptorIndex = addUtf8('I'),
    moduleFieldNameIndex = addUtf8('MODULE'),
    unconditionalFieldNameIndex = addUtf8('UNCONDITIONAL'),
    originalFieldNameIndex = addUtf8('ORIGINAL'),
    moduleValueIndex = addConstant(Buffer.concat([Buffer.from([3]), u4(16)])),
    unconditionalValueIndex = addConstant(Buffer.concat([Buffer.from([3]), u4(32)])),
    originalValueIndex = addConstant(Buffer.concat([Buffer.from([3]), u4(64)])),
    helperClassIndex = addClass('java/lang/invoke/DoppioMethodHandles'),
    verifyAccessClassIndex = addClass('sun/invoke/util/VerifyAccess'),
    lookupClassIndex = addClass('java/lang/invoke/MethodHandles$Lookup'),
    hasFullPrivilegeAccessMethodIndex = addMethodRef(
      lookupClassIndex, 'hasFullPrivilegeAccess', '()Z'),
    lookupToStringMethodIndex = addMethodRef(
      helperClassIndex, 'lookupToString',
      '(Ljava/lang/invoke/MethodHandles$Lookup;)Ljava/lang/String;'),
    lookupModesMethodIndex = addMethodRef(
      helperClassIndex, 'lookupModes',
      '(Ljava/lang/invoke/MethodHandles$Lookup;)I'),
    illegalAccessExceptionClassIndex = addClass('java/lang/IllegalAccessException'),
    classNotFoundExceptionClassIndex = addClass('java/lang/ClassNotFoundException'),
    parsedOverlays: Array<{
      name: string;
      descriptor: string;
      helperClassIndex: number;
      helperDescriptor: string;
      signature: string;
      exceptionIndexes: number[];
    }> = [
      {
        name: 'defineClass',
        descriptor: '([B)Ljava/lang/Class;',
        helperClassIndex: helperClassIndex,
        helperDescriptor: '(Ljava/lang/invoke/MethodHandles$Lookup;[B)Ljava/lang/Class;',
        signature: '([B)Ljava/lang/Class<*>;',
        exceptionIndexes: [illegalAccessExceptionClassIndex]
      },
      {
        name: 'findClass',
        descriptor: '(Ljava/lang/String;)Ljava/lang/Class;',
        helperClassIndex: helperClassIndex,
        helperDescriptor: '(Ljava/lang/invoke/MethodHandles$Lookup;Ljava/lang/String;)Ljava/lang/Class;',
        signature: '(Ljava/lang/String;)Ljava/lang/Class<*>;',
        exceptionIndexes: [classNotFoundExceptionClassIndex, illegalAccessExceptionClassIndex]
      },
      {
        name: 'accessClass',
        descriptor: '(Ljava/lang/Class;)Ljava/lang/Class;',
        helperClassIndex: verifyAccessClassIndex,
        helperDescriptor: '(Ljava/lang/invoke/MethodHandles$Lookup;Ljava/lang/Class;)Ljava/lang/Class;',
        signature: '(Ljava/lang/Class<*>;)Ljava/lang/Class<*>;',
        exceptionIndexes: [illegalAccessExceptionClassIndex]
      },
      {
        name: 'ensureInitialized',
        descriptor: '(Ljava/lang/Class;)Ljava/lang/Class;',
        helperClassIndex: helperClassIndex,
        helperDescriptor: '(Ljava/lang/invoke/MethodHandles$Lookup;Ljava/lang/Class;)Ljava/lang/Class;',
        signature: '(Ljava/lang/Class<*>;)Ljava/lang/Class<*>;',
        exceptionIndexes: [illegalAccessExceptionClassIndex]
      }
    ],
    parsedIndexes = parsedOverlays.map((overlay): {
      nameIndex: number;
      descriptorIndex: number;
      signatureIndex: number;
      helperMethodIndex: number;
    } => ({
      nameIndex: addUtf8(overlay.name),
      descriptorIndex: addUtf8(overlay.descriptor),
      signatureIndex: addUtf8(overlay.signature),
      helperMethodIndex: addMethodRef(
        overlay.helperClassIndex, overlay.name, overlay.helperDescriptor)
    })),
    extraConstants = Buffer.concat(constants),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(nextIndex),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]);

  var modernModeFields: Array<{nameIndex: number; valueIndex: number}> = [
      {nameIndex: moduleFieldNameIndex, valueIndex: moduleValueIndex},
      {nameIndex: unconditionalFieldNameIndex, valueIndex: unconditionalValueIndex},
      {nameIndex: originalFieldNameIndex, valueIndex: originalValueIndex}
    ],
    modernModeFieldData = Buffer.concat(modernModeFields.map((field): Buffer => {
      return Buffer.concat([
        u2(0x0019),
        u2(field.nameIndex),
        u2(integerDescriptorIndex),
        u2(1),
        u2(constantValueNameIndex),
        u4(2),
        u2(field.valueIndex)
      ]);
    })),
    classBodyOffset = cp.offset + extraConstants.length,
    interfacesCountOffset = classBodyOffset + 6,
    interfacesCount = withConstants.readUInt16BE(interfacesCountOffset),
    fieldsCountOffset = interfacesCountOffset + 2 + interfacesCount * 2,
    fieldsCount = withConstants.readUInt16BE(fieldsCountOffset),
    fieldsEndOffset = fieldsCountOffset + 2;
  for (var fieldIndex = 0; fieldIndex < fieldsCount; fieldIndex++) {
    fieldsEndOffset = skipMember(withConstants, fieldsEndOffset);
  }

  var withModeFields = Buffer.concat([
      withConstants.slice(0, fieldsCountOffset),
      u2(fieldsCount + modernModeFields.length),
      withConstants.slice(fieldsCountOffset + 2, fieldsEndOffset),
      modernModeFieldData,
      withConstants.slice(fieldsEndOffset)
    ]),
    hasPrivateAccessCode = Buffer.concat([
      Buffer.from([0x2a, 0xb6]),
      u2(hasFullPrivilegeAccessMethodIndex),
      Buffer.from([0xac])
    ]),
    hasPrivateAccessAttributes = [
      Buffer.concat([
        u2(deprecatedNameIndex),
        u4(0)
      ]),
      Buffer.concat([
        u2(runtimeVisibleAnnotationsNameIndex),
        u4(11),
        u2(1),
        u2(deprecatedDescriptorIndex),
        u2(1),
        u2(sinceNameIndex),
        Buffer.from([0x73]),
        u2(sinceValueIndex)
      ])
    ],
    withPrivateAccess = replaceMethodCode(
      withModeFields,
      cp.offset + extraConstants.length,
      'hasPrivateAccess',
      '()Z',
      codeNameIndex,
      1,
      1,
      hasPrivateAccessCode,
      0x0001,
      hasPrivateAccessAttributes),
    lookupModesCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(lookupModesMethodIndex),
      Buffer.from([0xac])
    ]),
    withLookupModes = replaceMethodCode(
      withPrivateAccess,
      cp.offset + extraConstants.length,
      'lookupModes',
      '()I',
      codeNameIndex,
      1,
      1,
      lookupModesCode),
    lookupToStringCode = Buffer.concat([
      Buffer.from([0x2a, 0xb8]),
      u2(lookupToStringMethodIndex),
      Buffer.from([0xb0])
    ]),
    withLookupToString = replaceMethodCode(
      withLookupModes,
      cp.offset + extraConstants.length,
      'toString',
      '()Ljava/lang/String;',
      codeNameIndex,
      1,
      1,
      lookupToStringCode),
    methods = methodsInfo(withLookupToString, cp.offset + extraConstants.length),
    nativeMethodData = Buffer.concat(nativeIndexes.map((indexes: number[]) => {
      return Buffer.concat([
        u2(0x0101),
        u2(indexes[0]),
        u2(indexes[1]),
        u2(0)
      ]);
    })),
    parsedMethodData = Buffer.concat(parsedOverlays.map((overlay, index: number) => {
      var indexes = parsedIndexes[index],
        code = Buffer.concat([
          Buffer.from([0x2a, 0x2b, 0xb8]),
          u2(indexes.helperMethodIndex),
          Buffer.from([0xb0])
        ]);
      return Buffer.concat([
        u2(0x0001),
        u2(indexes.nameIndex),
        u2(indexes.descriptorIndex),
        u2(3),
        u2(codeNameIndex),
        u4(12 + code.length),
        u2(2),
        u2(2),
        u4(code.length),
        code,
        u2(0),
        u2(0),
        u2(exceptionsNameIndex),
        u4(2 + overlay.exceptionIndexes.length * 2),
        u2(overlay.exceptionIndexes.length),
        Buffer.concat(overlay.exceptionIndexes.map((exceptionIndex: number) => u2(exceptionIndex))),
        u2(signatureNameIndex),
        u4(2),
        u2(indexes.signatureIndex)
      ]);
    }));

  return Buffer.concat([
    withLookupToString.slice(0, methods.countOffset),
    u2(methods.count + nativeOverlays.length + parsedOverlays.length),
    withLookupToString.slice(methods.countOffset + 2, methods.endOffset),
    nativeMethodData,
    parsedMethodData,
    withLookupToString.slice(methods.endOffset)
  ]);
}

function addJavaNioMappedByteBufferModernOverlays(data: Buffer): Buffer {
  var cp = constantPoolEnd(data),
    overlays = [
      ['force', '(II)Ljava/nio/MappedByteBuffer;']
    ],
    extraConstants = Buffer.concat(overlays.reduce((constants: Buffer[], overlay: string[]) => {
      constants.push(utf8Constant(overlay[0]), utf8Constant(overlay[1]));
      return constants;
    }, [])),
    withConstants = Buffer.concat([
      data.slice(0, 8),
      u2(cp.count + overlays.length * 2),
      data.slice(10, cp.offset),
      extraConstants,
      data.slice(cp.offset)
    ]),
    methods = methodsInfo(withConstants, cp.offset + extraConstants.length),
    methodData = Buffer.concat(overlays.map((overlay: string[], index: number) => {
      var nameIndex = cp.count + index * 2,
        descriptorIndex = nameIndex + 1;
      return Buffer.concat([
        u2(0x0111),
        u2(nameIndex),
        u2(descriptorIndex),
        u2(0)
      ]);
    }));

  return Buffer.concat([
    withConstants.slice(0, methods.countOffset),
    u2(methods.count + overlays.length),
    withConstants.slice(methods.countOffset + 2, methods.endOffset),
    methodData,
    withConstants.slice(methods.endOffset)
  ]);
}

/** Add the nominal role without changing earlier member bodies or pool indexes.
 * Enum declares Constable first, while the wrappers and String declare it
 * immediately before ConstantDesc (where present). */
function addValueConstable(data: Buffer, type: string, direct: boolean): Buffer {
  const names: {[index: number]: string} = {}, pool = constantPoolEnd(data, names);
  const table = methodsInfo(data, pool.offset), extra: Buffer[] = [];
  const add = (bytes: Buffer) => pool.count + extra.push(bytes) - 1;
  const utf = (name: string) => add(utf8Constant(name));
  const ref = (tag: number, ...operands: number[]) =>
    add(Buffer.concat([Buffer.from([tag]), ...operands.map(u2)]));
  const iface = 'java/lang/constant/Constable', constable = ref(7, utf(iface));
  const isEnum = type === 'Ljava/lang/Enum;', optional = 'Ljava/util/Optional;';
  const attrs = Buffer.from(data.slice(table.endOffset));
  let found = false;
  for (let i = 0, at = 2; i < attrs.readUInt16BE(0); i++) {
    const length = attrs.readUInt32BE(at + 2);
    if (names[attrs.readUInt16BE(at)] === 'Signature' && length === 2) {
      const old = names[attrs.readUInt16BE(at + 6)], role = 'L' + iface + ';';
      const position = isEnum ? old.indexOf('Ljava/lang/Comparable<') : old.length;
      if (position < 0) throw new Error('Unexpected Enum class signature');
      attrs.writeUInt16BE(utf(old.slice(0, position) + role + old.slice(position)), at + 6);
      found = true;
    }
    at += 6 + length;
  }
  if (!found) throw new Error('Missing value class signature for ' + type);

  const methods: Buffer[] = [];
  const argument = direct ? type : isEnum ? 'Ljava/lang/Enum$EnumDesc<TE;>;' :
    'Ljava/lang/constant/DynamicConstantDesc<' + type + '>;';
  const helper = ref(7, utf(direct ? 'java/util/Optional' : 'java/lang/DoppioValueConstants'));
  const target = ref(10, helper, ref(12, utf(direct ? 'of' : 'describe'),
    utf('(' + (direct ? 'Ljava/lang/Object;' : type) + ')' + optional)));
  const code = Buffer.concat([Buffer.from([0x2a, 0xb8]), u2(target), Buffer.from([0xb0])]);
  methods.push(Buffer.concat([u2(isEnum ? 0x11 : 1), u2(utf('describeConstable')), u2(utf('()' + optional)), u2(2),
    u2(utf('Code')), u4(code.length + 12), u2(1), u2(1), u4(code.length), code, u2(0), u2(0),
    u2(utf('Signature')), u4(2), u2(utf('()Ljava/util/Optional<' + argument + '>;'))]));
  const start = pool.offset + 6, count = data.readUInt16BE(start), end = start + 2 + 2 * count;
  const insertion = isEnum ? start + 2 : end;
  return Buffer.concat([data.slice(0, 8), u2(pool.count + extra.length), data.slice(10, pool.offset), ...extra,
    data.slice(pool.offset, start), u2(count + 1), data.slice(start + 2, insertion), u2(constable),
    data.slice(insertion, table.countOffset), u2(table.count + methods.length),
    data.slice(table.countOffset + 2, table.endOffset), ...methods, attrs]);
}

/** Java 8's five directly loadable nominal constants need a real interface
 * identity, including its erased method, for casts, arrays and invokeinterface.
 * Native declarations leave every original member and Code attribute intact.
 */
function addNominalConstantDescOverlay(data: Buffer, typeStr: string): Buffer {
  var utf8Constants: {[index: number]: string} = {},
    cp = constantPoolEnd(data, utf8Constants),
    methods = methodsInfo(data, cp.offset),
    classAttributes = Buffer.from(data.slice(methods.endOffset)),
    attributesCount = classAttributes.readUInt16BE(0),
    attributeOffset = 2,
    signatureOffset = -1,
    oldSignature: string = null;
  for (var i = 0; i < attributesCount; i++) {
    var nameIndex = classAttributes.readUInt16BE(attributeOffset),
      length = classAttributes.readUInt32BE(attributeOffset + 2);
    if (utf8Constants[nameIndex] === 'Signature' && length === 2) {
      signatureOffset = attributeOffset + 6;
      oldSignature = utf8Constants[classAttributes.readUInt16BE(signatureOffset)];
    }
    attributeOffset += 6 + length;
  }
  if (typeof oldSignature !== 'string' || signatureOffset < 0) {
    throw new Error(typeStr + ' is missing its class Signature attribute');
  }

  var interfaceNameIndex = cp.count,
    interfaceClassIndex = cp.count + 1,
    methodNameIndex = cp.count + 2,
    typedDescriptorIndex = cp.count + 3,
    bridgeDescriptorIndex = cp.count + 4,
    signatureIndex = cp.count + 5,
    exceptionsNameIndex = cp.count + 6,
    exceptionNameIndex = cp.count + 7,
    exceptionClassIndex = cp.count + 8,
    methodParametersNameIndex = cp.count + 9,
    extraConstants = Buffer.concat([
      utf8Constant('java/lang/constant/ConstantDesc'),
      Buffer.concat([Buffer.from([7]), u2(interfaceNameIndex)]),
      utf8Constant('resolveConstantDesc'),
      utf8Constant('(Ljava/lang/invoke/MethodHandles$Lookup;)' + typeStr),
      utf8Constant('(Ljava/lang/invoke/MethodHandles$Lookup;)Ljava/lang/Object;'),
      utf8Constant(oldSignature + 'Ljava/lang/constant/ConstantDesc;'),
      utf8Constant('Exceptions'),
      utf8Constant('java/lang/ReflectiveOperationException'),
      Buffer.concat([Buffer.from([7]), u2(exceptionNameIndex)]),
      utf8Constant('MethodParameters')
    ]),
    interfacesCountOffset = cp.offset + 6,
    interfacesCount = data.readUInt16BE(interfacesCountOffset),
    interfacesEndOffset = interfacesCountOffset + 2 + interfacesCount * 2,
    typedMethod = Buffer.concat([
      u2(0x0101), u2(methodNameIndex), u2(typedDescriptorIndex), u2(0)
    ]),
    bridgeMethod = Buffer.concat([
      u2(0x1141), u2(methodNameIndex), u2(bridgeDescriptorIndex), u2(2),
      u2(exceptionsNameIndex), u4(4), u2(1), u2(exceptionClassIndex),
      u2(methodParametersNameIndex), u4(5), Buffer.from([1]), u2(0), u2(0x1000)
    ]);
  classAttributes.writeUInt16BE(signatureIndex, signatureOffset);
  return Buffer.concat([
    data.slice(0, 8), u2(cp.count + 10), data.slice(10, cp.offset), extraConstants,
    data.slice(cp.offset, interfacesCountOffset), u2(interfacesCount + 1),
    data.slice(interfacesCountOffset + 2, interfacesEndOffset), u2(interfaceClassIndex),
    data.slice(interfacesEndOffset, methods.countOffset), u2(methods.count + 2),
    data.slice(methods.countOffset + 2, methods.endOffset), typedMethod, bridgeMethod, classAttributes
  ]);
}

/**
 * Used to lock classes for loading.
 */
class ClassLocks {
  /**
   * Load locks retain every waiting thread so an owner's Java exception can
   * reach all callers, not just the thread that performed the actual load.
   * Initialization locks have different failure rules and retain their
   * separate ClassLock implementation.
   */
  private locks: { [typeStr: string]: {
    thread: JVMThread;
    cb: (cdata: ClassData) => void;
    explicit: boolean;
    onFailure: (failure: JVMTypes.java_lang_Throwable, ownerExplicit: boolean) => void;
  }[] } = {};

  constructor() {}

  /**
   * Checks if the lock for the given class is already taken. If not, it takes
   * the lock. If it is taken, we enqueue the callback.
   * NOTE: For convenience, will handle triggering the owner's callback as well.
   */
  public tryLock(typeStr: string, thread: JVMThread, cb: (cdata: ClassData) => void,
      explicit: boolean, onFailure: (failure: JVMTypes.java_lang_Throwable, ownerExplicit: boolean) => void): boolean {
    if (typeof this.locks[typeStr] === 'undefined') {
      this.locks[typeStr] = [];
    }
    return this.locks[typeStr].push({thread, cb, explicit, onFailure}) === 1;
  }

  /**
   * Releases the lock on the given string.
   */
  public unlock(typeStr: string, cdata: ClassData, failure: JVMTypes.java_lang_Throwable = null): void {
    var waiters = this.locks[typeStr], notified = new Set<JVMThread>();
    // A callback may retry synchronously. It must acquire a new queue, not
    // append to the queue that this completion is about to discard.
    delete this.locks[typeStr];
    waiters.forEach(waiter => {
      if (failure !== null && waiter.thread !== null && !notified.has(waiter.thread)) {
        notified.add(waiter.thread);
        waiter.onFailure(failure, waiters[0].explicit);
      }
      waiter.cb(cdata);
    });
  }

  /**
   * Returns the owning thread of a given lock. Returns null if the specified
   * type string is not locked.
   */
  public getOwner(typeStr: string): JVMThread {
    if (this.locks[typeStr]) {
      return this.locks[typeStr][0].thread;
    }
    return null;
  }
}

// The retained ISO 3166-1 table still includes the withdrawn Netherlands
// Antilles. Keep every constant pool index and all original Code intact.
function updateLocaleCountries(data: Buffer): Buffer {
  const names: {[index: number]: string} = {};
  constantPoolEnd(data, names);
  const tables = Object.keys(names).map(index => names[+index]).filter(value => /^ADAND[A-Z]{1245}$/.test(value));
  if (tables.length !== 1) throw new Error('Unexpected ISO 3166-1 country table');
  const rows = tables[0].match(/.{5}/g).filter(row => row !== 'ANANT');
  if (rows.length !== 249) throw new Error('Missing withdrawn country code');
  // BrowserFS may supply a different Buffer implementation. Search ASCII bytes by value.
  const original = utf8Constant(tables[0]), offset = data.indexOf(tables[0]) - 3;
  if (offset < 10) throw new Error('Missing ISO 3166-1 bytes');
  return Buffer.concat([data.slice(0, offset), utf8Constant(rows.join('')), data.slice(offset + original.length)]);
}

// Keep the existing cache and comparison keys. Expose the modern ISO 639
// spelling consistently to Locale getters, string formatting and language tags.
function modernLocaleLanguage(data: Buffer): Buffer {
  const pool = constantPoolEnd(data), n = pool.count;
  const extra = Buffer.concat([
    utf8Constant('Code'), utf8Constant('language'), utf8Constant('Ljava/lang/String;'),
    Buffer.from([12]), u2(n + 1), u2(n + 2),
    Buffer.from([9]), u2(data.readUInt16BE(pool.offset + 2)), u2(n + 3),
    utf8Constant('java/util/DoppioLocale'), Buffer.from([7]), u2(n + 5),
    utf8Constant('(Ljava/lang/String;)Ljava/lang/String;'),
    Buffer.from([12]), u2(n + 1), u2(n + 7),
    Buffer.from([10]), u2(n + 6), u2(n + 8)
  ]);
  const updated = Buffer.concat([data.slice(0, 8), u2(n + 10), data.slice(10, pool.offset), extra, data.slice(pool.offset)]);
  const body = Buffer.concat([Buffer.from([0x2a, 0xb4]), u2(n + 4), Buffer.from([0xb8]), u2(n + 9), Buffer.from([0xb0])]);
  return replaceMethodCode(updated, pool.offset + extra.length, 'getLanguage', '()Ljava/lang/String;', n, 1, 1, body);
}

const xmlDefaults: {[type: string]: string} = {
  'Ljavax/xml/datatype/DatatypeFactory;': 'com/sun/org/apache/xerces/internal/jaxp/datatype/DatatypeFactoryImpl',
  'Ljavax/xml/parsers/DocumentBuilderFactory;': 'com/sun/org/apache/xerces/internal/jaxp/DocumentBuilderFactoryImpl',
  'Ljavax/xml/parsers/SAXParserFactory;': 'com/sun/org/apache/xerces/internal/jaxp/SAXParserFactoryImpl',
  'Ljavax/xml/stream/XMLEventFactory;': 'com/sun/xml/internal/stream/events/XMLEventFactoryImpl',
  'Ljavax/xml/stream/XMLInputFactory;': 'com/sun/xml/internal/stream/XMLInputFactoryImpl',
  'Ljavax/xml/stream/XMLOutputFactory;': 'com/sun/xml/internal/stream/XMLOutputFactoryImpl',
  'Ljavax/xml/transform/TransformerFactory;': 'com/sun/org/apache/xalan/internal/xsltc/trax/TransformerFactoryImpl',
  'Ljavax/xml/validation/SchemaFactory;': 'com/sun/org/apache/xerces/internal/jaxp/validation/XMLSchemaFactory'
};
const xmlElement = 'Lcom/sun/org/apache/xerces/internal/dom/ElementImpl;';
const xmlSources = new Set(['Lorg/xml/sax/InputSource;', 'Ljavax/xml/transform/Source;',
  'Ljavax/xml/transform/stream/StreamSource;', 'Ljavax/xml/transform/dom/DOMSource;',
  'Ljavax/xml/transform/sax/SAXSource;', 'Ljavax/xml/transform/stax/StAXSource;']);
function hasXmlDefaults(type: string): boolean {
  return !!xmlDefaults[type] || type === xmlElement || type === 'Lorg/xml/sax/ContentHandler;' || xmlSources.has(type);
}

const jdbcFactories: {[type: string]: string} = {
  'Ljavax/sql/CommonDataSource;': 'java/sql/ShardingKeyBuilder',
  'Ljavax/sql/DataSource;': 'java/sql/ConnectionBuilder',
  'Ljavax/sql/ConnectionPoolDataSource;': 'javax/sql/PooledConnectionBuilder',
  'Ljavax/sql/XADataSource;': 'javax/sql/XAConnectionBuilder'
};

function hasJdbcDefaults(type: string): boolean {
  return type === 'Ljava/sql/Connection;' || type === 'Ljava/sql/Statement;' ||
    type === 'Ljava/sql/DatabaseMetaData;' || type === 'Ljava/sql/DriverManager;' || !!jdbcFactories[type];
}

function isLoaderApi(typeStr: string): boolean {
  return typeStr === 'Ljava/lang/ClassLoader;' || typeStr === 'Ljava/security/SecureClassLoader;' ||
    typeStr === 'Ljava/net/URLClassLoader;';
}

// Each declaring class owns its named constructor's final field. Keeping the name on
// the loader preserves identity even when two loaders override equals/hashCode.
function addLoaderNameField(data: Buffer): Buffer {
  const pool = constantPoolEnd(data), fields = pool.offset + 8 + 2 * data.readUInt16BE(pool.offset + 6);
  const end = methodsInfo(data, pool.offset).countOffset;
  return Buffer.concat([data.slice(0, 8), u2(pool.count + 2), data.slice(10, pool.offset),
    utf8Constant('doppioLoaderName'), utf8Constant('Ljava/lang/String;'), data.slice(pool.offset, fields),
    u2(data.readUInt16BE(fields) + 1), data.slice(fields + 2, end),
    u2(0x1012), u2(pool.count), u2(pool.count + 1), u2(0), data.slice(end)]);
}

function isTextUI(typeStr: string): boolean {
  return typeStr === 'Ljavax/swing/plaf/TextUI;' || typeStr === 'Ljavax/swing/text/JTextComponent;' ||
    typeStr === 'Ljavax/swing/plaf/basic/BasicTextUI;' || typeStr === 'Ljavax/swing/plaf/multi/MultiTextUI;';
}

/** Expose ordinary Java declarations for lookup, reflection, the interpreter
 * and compiled traces. Only bootstrap definitions receive these additions.
 * The retained guest methods keep their original constant-pool indices. */
function hasAccessFlags(type: string): boolean {
  return type === 'Ljava/lang/Class;' || type === 'Ljava/lang/reflect/Member;' ||
    type === 'Ljava/lang/reflect/Executable;' || type === 'Ljava/lang/reflect/Field;' ||
    type === 'Ljava/lang/reflect/Parameter;';
}

function addLibraryOverlays(data: Buffer, typeStr: string, javaRelease = 25): Buffer {
  const names: {[index: number]: string} = {}, pool = constantPoolEnd(data, names);
  const constants: Buffer[] = [], methods: Buffer[] = [];
  function add(bytes: Buffer): number {
    constants.push(bytes);
    return pool.count + constants.length - 1;
  }
  function utf8(value: string): number { return add(utf8Constant(value)); }
  function cls(name: string): number {
    return add(Buffer.concat([Buffer.from([7]), u2(utf8(name))]));
  }
  function ref(owner: number, name: string, descriptor: string): number {
    const pair = add(Buffer.concat([Buffer.from([12]), u2(utf8(name)), u2(utf8(descriptor))]));
    return add(Buffer.concat([Buffer.from([10]), u2(owner), u2(pair)]));
  }
  const table = methodsInfo(data, pool.offset), codeName = utf8('Code');
  const owner = data.readUInt16BE(pool.offset + 2), thread = typeStr === 'Ljava/lang/Thread;';
  const jdbc = hasJdbcDefaults(typeStr);
  const helper = cls(hasAccessFlags(typeStr) ? 'jdk/internal/doppio/DoppioFlags' :
    isLoaderApi(typeStr) ? 'java/lang/DoppioClassLoader' :
    typeStr === 'Ljavax/swing/plaf/multi/MultiTextUI;' ? 'javax/swing/plaf/multi/DoppioMultiText' :
    isTextUI(typeStr) ? 'javax/swing/plaf/basic/DoppioText' :
    typeStr === 'Ljava/awt/Component;' ? 'java/awt/DoppioComponent' :
    hasXmlDefaults(typeStr) ? 'jdk/internal/doppio/xml/XmlSupport' : jdbc ? 'java/sql/DoppioJdbc' : thread ? 'java/lang/Thread$DoppioBuilders' :
    typeStr === 'Ljava/util/Collections;' ? 'java/util/DoppioSequencedCollections' :
    typeStr === 'Ljava/util/ServiceLoader;' ? 'java/util/DoppioLayerServices' :
    typeStr === 'Ljava/util/Locale;' ? 'java/util/DoppioLocale' :
    typeStr === 'Ljava/util/LinkedList;' ? 'java/util/DoppioLinkedList' :
    typeStr === 'Ljava/util/LinkedHashSet;' || typeStr === 'Ljava/util/LinkedHashMap;' ?
      'java/util/DoppioLinkedHash' : 'java/util/concurrent/DoppioPerTaskExecutor');
  let extraInterface = 0, daemonBody: Buffer = null, daemonFrame: Buffer = null;
  function declare(flags: number, name: string, descriptor: string, locals: number,
      body: Buffer, attributes: Buffer[] = [], stack = Math.max(1, locals)): void {
    methods.push(Buffer.concat([u2(flags), u2(utf8(name)), u2(utf8(descriptor)), u2(1 + attributes.length),
      u2(codeName), u4(body.length + 12), u2(stack), u2(locals), u4(body.length),
      body, u2(0), u2(0), ...attributes]));
  }
  function factory(name: string, descriptor: string, takesArgument: boolean): void {
    const target = ref(helper, name, descriptor);
    declare(0x0009, name, descriptor, takesArgument ? 1 : 0, Buffer.concat([
      Buffer.from(takesArgument ? [0x2a, 0xb8] : [0xb8]), u2(target), Buffer.from([0xb0])]));
  }
  function delegate(name: string, args: string, result: string, loads: number[], isStatic = false,
      signature?: string): void {
    const descriptor = '(' + args + ')' + result;
    const target = ref(helper, name, '(' + (isStatic ? '' : typeStr) + args + ')' + result);
    const attributes = signature ? [Buffer.concat([u2(utf8('Signature')), u4(2), u2(utf8(signature))])] : [];
    declare(isStatic ? 9 : 1, name, descriptor, loads.length, Buffer.concat([
      Buffer.from(loads.concat([0xb8])), u2(target), Buffer.from([result === 'V' ? 0xb1 : 0xb0])]), attributes);
  }
  // Keep Java-visible modifiers separate from the private VM entry points.
  // The call stays on the receiver so overridden methods cannot intercept it.
  function mirror(flags: number, name: string, descriptor: string, loads: number[], result: number, signature?: string): void {
    const hook = name + '0', isStatic = (flags & 8) !== 0;
    methods.push(Buffer.concat([u2(isStatic ? 0x010a : 0x0102), u2(utf8(hook)), u2(utf8(descriptor)), u2(0)]));
    const attributes = signature ? [Buffer.concat([u2(utf8('Signature')), u4(2), u2(utf8(signature))])] : [];
    declare(flags, name, descriptor, loads.length, Buffer.concat([
      Buffer.from(loads.concat([isStatic ? 0xb8 : 0xb7])), u2(ref(owner, hook, descriptor)), Buffer.from([result])
    ]), attributes, Math.max(loads.length, result === 0xad ? 2 : 1));
  }
  function reverseBridge(target: string, result: string): void {
    declare(0x1041, 'reversed', '()Ljava/util/' + result + ';', 1, Buffer.concat([
      Buffer.from([0x2a, 0xb6]), u2(ref(owner, 'reversed', '()Ljava/util/' + target + ';')), Buffer.from([0xb0])]));
  }
  if (hasAccessFlags(typeStr)) {
    delegate('accessFlags', '', 'Ljava/util/Set;', [0x2a], false, '()Ljava/util/Set<Ljava/lang/reflect/AccessFlag;>;');
    if (typeStr === 'Ljava/lang/Class;') {
      mirror(1, 'getNestHost', '()Ljava/lang/Class;', [0x2a], 0xb0, '()Ljava/lang/Class<*>;');
      mirror(1, 'getNestMembers', '()[Ljava/lang/Class;', [0x2a], 0xb0, '()[Ljava/lang/Class<*>;');
      mirror(1, 'isNestmateOf', '(Ljava/lang/Class;)Z', [0x2a, 0x2b], 0xac, '(Ljava/lang/Class<*>;)Z');
      if (javaRelease >= 22) {
        mirror(9, 'forPrimitiveName', '(Ljava/lang/String;)Ljava/lang/Class;', [0x2a], 0xb0,
          '(Ljava/lang/String;)Ljava/lang/Class<*>;');
      }
    }
  } else if (isLoaderApi(typeStr)) {
    const loader = 'Ljava/lang/ClassLoader;', string = 'Ljava/lang/String;', url = 'Ljava/net/URL;';
    const urls = typeStr === 'Ljava/net/URLClassLoader;';
    const resources = cls('java/lang/ClassLoader$DoppioResources');
    const checkName = ref(resources, 'checkName', '(' + string + ')V');
    const pair = add(Buffer.concat([Buffer.from([12]), u2(utf8('doppioLoaderName')), u2(utf8(string))]));
    const field = add(Buffer.concat([Buffer.from([9]), u2(owner), u2(pair)]));

    // Invoke the existing constructor to preserve the retained library's security context,
    // parallel lock registration, URL path and URLStreamHandlerFactory handling.
    for (const factory of (urls ? [false, true] : [false])) {
      const args = (urls ? '[' + url : '') + loader + (factory ? 'Ljava/net/URLStreamHandlerFactory;' : '');
      const loads = factory ? [0x2a, 0x2c, 0x2d, 0x19, 4] : urls ? [0x2a, 0x2c, 0x2d] : [0x2a, 0x2c];
      const validate = urls ? [Buffer.from([0x2c, 0xb8]), u2(ref(resources, 'checkURLs', '([' + url + ')V'))] : [];
      declare(urls ? 1 : 4, '<init>', '(' + string + args + ')V', factory ? 5 : urls ? 4 : 3, Buffer.concat([
        Buffer.from([0x2b, 0xb8]), u2(checkName), ...validate,
        Buffer.from(loads.concat([0xb7])), u2(ref(owner, '<init>', '(' + args + ')V')),
        Buffer.from([0x2a, 0x2b, 0xb5]), u2(field), Buffer.from([0xb1])
      ]));
    }
    if (typeStr === loader) {
      const signature = (value: string) => Buffer.concat([u2(utf8('Signature')), u4(2), u2(utf8(value))]);
      delegate('getName', '', string, [0x2a]);
      declare(0x11, 'getUnnamedModule', '()Ljava/lang/Module;', 1, Buffer.concat([
        Buffer.from([0x2a, 0xb8]), u2(ref(helper, 'getUnnamedModule', '(' + loader + ')Ljava/lang/Module;')),
        Buffer.from([0xb0])
      ]));
      declare(0x11, 'isRegisteredAsParallelCapable', '()Z', 1, Buffer.concat([
        Buffer.from([0x2a, 0xb6]), u2(ref(cls('java/lang/Object'), 'getClass', '()Ljava/lang/Class;')),
        Buffer.from([0xb8]), u2(ref(cls('java/lang/ClassLoader$ParallelLoaders'), 'isRegistered', '(Ljava/lang/Class;)Z')),
        Buffer.from([0xac])
      ]));
      const stream = 'Ljava/util/stream/Stream;';
      declare(1, 'resources', '(' + string + ')' + stream, 2, Buffer.concat([
        Buffer.from([0x2a, 0x2b, 0xb8]), u2(ref(resources, 'stream', '(' + loader + string + ')' + stream)),
        Buffer.from([0xb0])
      ]), [signature('(' + string + ')Ljava/util/stream/Stream<Ljava/net/URL;>;')]);
      const args = string + string;
      declare(4, 'findClass', '(' + args + ')Ljava/lang/Class;', 3, Buffer.concat([
        Buffer.from([0x2a, 0x2b, 0x2c, 0xb8]), u2(ref(helper, 'findClass', '(' + loader + args + ')Ljava/lang/Class;')),
        Buffer.from([0xb0])
      ]), [signature('(' + args + ')Ljava/lang/Class<*>;')]);
      declare(4, 'findResource', '(' + args + ')' + url, 3, Buffer.concat([
        Buffer.from([0x2a, 0x2b, 0x2c, 0xb8]), u2(ref(helper, 'findResource', '(' + loader + args + ')' + url)),
        Buffer.from([0xb0])
      ]), [Buffer.concat([u2(utf8('Exceptions')), u4(4), u2(1), u2(cls('java/io/IOException'))])]);
    }
  } else if (typeStr === 'Ljavax/swing/JComponent;') {
    const result = 'Ljavax/swing/plaf/ComponentUI;';
    const pair = add(Buffer.concat([Buffer.from([12]), u2(utf8('ui')), u2(utf8(result))]));
    const field = add(Buffer.concat([Buffer.from([9]), u2(owner), u2(pair)]));
    declare(1, 'getUI', '()' + result, 1, Buffer.concat([
      Buffer.from([0x2a, 0xb4]), u2(field), Buffer.from([0xb0])
    ]));
  } else if (isTextUI(typeStr)) {
    const text = 'Ljavax/swing/text/JTextComponent;', bias = 'Ljavax/swing/text/Position$Bias;';
    const point = 'Ljava/awt/geom/Point2D;', rectangle = 'Ljava/awt/geom/Rectangle2D;';
    const component = typeStr === text;
    const forward = (name: string, args: string, result: string, loads: number[], checked = false): void => {
      const target = ref(helper, name, '(' + typeStr + args + ')' + result);
      const attributes = checked ? [Buffer.concat([
        u2(utf8('Exceptions')), u4(4), u2(1), u2(cls('javax/swing/text/BadLocationException'))
      ])] : [];
      declare(1, name, '(' + args + ')' + result, loads.length, Buffer.concat([
        Buffer.from(loads.concat([0xb8])), u2(target), Buffer.from([result === 'I' ? 0xac : 0xb0])
      ]), attributes);
    };
    forward('modelToView2D', component ? 'I' : text + 'I' + bias, rectangle,
      component ? [0x2a, 0x1b] : [0x2a, 0x2b, 0x1c, 0x2d], true);
    forward('viewToModel2D', component ? point : text + point + '[' + bias, 'I',
      component ? [0x2a, 0x2b] : [0x2a, 0x2b, 0x2c, 0x2d]);
    if (typeStr === 'Ljavax/swing/plaf/TextUI;') {
      forward('getToolTipText2D', text + point, 'Ljava/lang/String;', [0x2a, 0x2b, 0x2c]);
    }
    if (component) {
      declare(0x1041, 'getUI', '()Ljavax/swing/plaf/ComponentUI;', 1, Buffer.concat([
        Buffer.from([0x2a, 0xb6]), u2(ref(owner, 'getUI', '()Ljavax/swing/plaf/TextUI;')), Buffer.from([0xb0])
      ]));
    }
  } else if (typeStr === 'Ljava/awt/Component;') {
    const cause = 'Ljava/awt/event/FocusEvent$Cause;', shape = 'Ljava/awt/Shape;';
    const focus = ref(helper, 'focus', '(' + typeStr + 'ZZ' + cause + ')Z');
    declare(1, 'requestFocus', '(' + cause + ')V', 2, Buffer.concat([
      Buffer.from([0x2a, 0x03, 0x04, 0x2b, 0xb8]), u2(focus), Buffer.from([0x57, 0xb1])
    ]), [], 4);
    declare(4, 'requestFocus', '(Z' + cause + ')Z', 3, Buffer.concat([
      Buffer.from([0x2a, 0x1b, 0x04, 0x2c, 0xb8]), u2(focus), Buffer.from([0xac])
    ]), [], 4);
    declare(1, 'requestFocusInWindow', '(' + cause + ')Z', 2, Buffer.concat([
      Buffer.from([0x2a, 0x03, 0x03, 0x2b, 0xb8]), u2(focus), Buffer.from([0xac])
    ]), [], 4);
    const setShape = ref(cls('com/sun/awt/AWTUtilities'), 'setComponentMixingCutoutShape', '(' + typeStr + shape + ')V');
    declare(1, 'setMixingCutoutShape', '(' + shape + ')V', 2, Buffer.concat([
      Buffer.from([0x2a, 0x2b, 0xb8]), u2(setShape), Buffer.from([0xb1])
    ]));
  } else if (typeStr === 'Ljavax/swing/Action;') {
    const pair = add(Buffer.concat([Buffer.from([12]), u2(utf8('isEnabled')), u2(utf8('()Z'))]));
    const enabled = add(Buffer.concat([Buffer.from([11]), u2(owner), u2(pair)]));
    declare(1, 'accept', '(Ljava/lang/Object;)Z', 2, Buffer.concat([
      Buffer.from([0x2a, 0xb9]), u2(enabled), Buffer.from([1, 0, 0xac])
    ]), [], 1);
  } else if (xmlDefaults[typeStr]) {
    // Default factories bypass service discovery. Preserve the provider
    // lookup performed by the existing newInstance overloads for newNSInstance.
    const impl = cls(xmlDefaults[typeStr]);
    const method = typeStr.startsWith('Ljavax/xml/stream/') ? 'newDefaultFactory' : 'newDefaultInstance';
    declare(9, method, '()' + typeStr, 0, Buffer.concat([
      Buffer.from([0xbb]), u2(impl), Buffer.from([0x59, 0xb7]), u2(ref(impl, '<init>', '()V')), Buffer.from([0xb0])
    ]), [], 2);
    if (typeStr.startsWith('Ljavax/xml/parsers/')) {
      const aware = ref(owner, 'setNamespaceAware', '(Z)V');
      for (const name of ['newDefaultNSInstance', 'newNSInstance', 'newNSInstanceWithLoader']) {
        const explicit = name === 'newNSInstanceWithLoader';
        const descriptor = (explicit ? '(Ljava/lang/String;Ljava/lang/ClassLoader;)' : '()') + typeStr;
        const target = ref(owner, name === 'newDefaultNSInstance' ? method : 'newInstance', descriptor);
        declare(9, explicit ? 'newNSInstance' : name, descriptor, explicit ? 2 : 0, Buffer.concat([
          Buffer.from(explicit ? [0x2a, 0x2b, 0xb8] : [0xb8]), u2(target),
          Buffer.from([0x59, 0x04, 0xb6]), u2(aware), Buffer.from([0xb0])
        ]), [], 3);
      }
    }
  } else if (typeStr === xmlElement) {
    extraInterface = cls('org/w3c/dom/ElementTraversal');
    for (const name of ['getFirstElementChild', 'getLastElementChild', 'getNextElementSibling',
                        'getPreviousElementSibling', 'getChildElementCount']) {
      const result = name === 'getChildElementCount' ? 'I' : 'Lorg/w3c/dom/Element;';
      declare(1, name, '()' + result, 1, Buffer.concat([
        Buffer.from([0x2a, 0xb8]), u2(ref(helper, name, '(Lorg/w3c/dom/Node;)' + result)),
        Buffer.from([result === 'I' ? 0xac : 0xb0])
      ]));
    }
  } else if (xmlSources.has(typeStr)) {
    declare(1, 'isEmpty', '()Z', 1, Buffer.concat([
      Buffer.from([0x2a, 0xb8]), u2(ref(helper, 'isEmpty', '(Ljava/lang/Object;)Z')), Buffer.from([0xac])
    ]));
  } else if (typeStr === 'Lorg/xml/sax/ContentHandler;') {
    // The SAX declaration event has a default empty handler for older consumers.
    declare(1, 'declaration', '(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V', 4,
      Buffer.from([0xb1]), [Buffer.concat([u2(utf8('Exceptions')), u4(4), u2(1), u2(cls('org/xml/sax/SAXException'))])]);
  } else if (typeStr === 'Ljava/sql/DriverManager;') {
    // getDrivers filters registrations by the caller's class loader. A call
    // from a bootstrap helper would silently change that caller. Duplicate
    // the stock caller-sensitive method, returning the same Vector snapshot
    // through stream() instead of elements(). All branch targets and frames
    // are unchanged. Leave getDrivers itself intact.
    const descriptor = '()Ljava/util/stream/Stream;';
    for (let i = 0, at = table.countOffset + 2; i < table.count; i++) {
      const end = skipMember(data, at);
      if (names[data.readUInt16BE(at + 2)] === 'getDrivers' &&
          names[data.readUInt16BE(at + 4)] === '()Ljava/util/Enumeration;') {
        const stream = Buffer.from(data.slice(at, end));
        stream.writeUInt16BE(utf8('drivers'), 2);
        stream.writeUInt16BE(utf8(descriptor), 4);
        let code = false, signature = false;
        for (let a = 8; a < stream.length; a += 6 + stream.readUInt32BE(a + 2)) {
          const attr = names[stream.readUInt16BE(a)];
          if (attr === 'Code') {
            const tail = a + 14 + stream.readUInt32BE(a + 10) - 5;
            if (stream[tail] !== 0x2a || stream[tail + 1] !== 0xb6 || stream[tail + 4] !== 0xb0) {
              throw new Error('Unexpected stock DriverManager.getDrivers return');
            }
            stream.writeUInt16BE(ref(cls('java/util/Vector'), 'stream', descriptor), tail + 2);
            code = true;
          } else if (attr === 'Signature') {
            stream.writeUInt16BE(utf8('()Ljava/util/stream/Stream<Ljava/sql/Driver;>;'), a + 6);
            signature = true;
          }
        }
        if (code && signature) methods.push(stream);
        break;
      }
      at = end;
    }
    if (!methods.length) throw new Error('Missing generic DriverManager.getDrivers');
  } else if (jdbc) {
    const exceptions = [Buffer.concat([u2(utf8('Exceptions')), u4(4), u2(1), u2(cls('java/sql/SQLException'))])];
    const unsupported = (name: string, descriptor: string, locals = 1): void => {
      const error = cls('java/sql/SQLFeatureNotSupportedException');
      const message = add(Buffer.concat([Buffer.from([8]), u2(utf8(name + ' not implemented'))]));
      declare(1, name, descriptor, locals, Buffer.concat([
        Buffer.from([0xbb]), u2(error), Buffer.from([0x59, 0x13]), u2(message),
        Buffer.from([0xb7]), u2(ref(error, '<init>', '(Ljava/lang/String;)V')), Buffer.from([0xbf])
      ]), exceptions, 3);
    };
    if (typeStr === 'Ljava/sql/Connection;') {
      const key = 'Ljava/sql/ShardingKey;';
      for (const name of ['beginRequest', 'endRequest']) declare(1, name, '()V', 1, Buffer.from([0xb1]), exceptions);
      for (const arity of [1, 2]) {
        unsupported('setShardingKey', '(' + key.repeat(arity) + ')V', 1 + arity);
        unsupported('setShardingKeyIfValid', '(' + key.repeat(arity) + 'I)Z', 2 + arity);
      }
    } else if (typeStr === 'Ljava/sql/DatabaseMetaData;') {
      declare(1, 'supportsSharding', '()Z', 1, Buffer.from([0x03, 0xac]), exceptions);
    } else if (typeStr === 'Ljava/sql/Statement;') {
      for (const name of ['enquoteLiteral', 'enquoteNCharLiteral', 'enquoteIdentifier', 'isSimpleIdentifier']) {
        const quote = name === 'enquoteIdentifier', test = name === 'isSimpleIdentifier';
        const desc = '(Ljava/lang/String;' + (quote ? 'Z' : '') + ')' + (test ? 'Z' : 'Ljava/lang/String;');
        declare(1, name, desc, quote ? 3 : 2, Buffer.concat([
          Buffer.from(quote ? [0x2b, 0x1c, 0xb8] : [0x2b, 0xb8]), u2(ref(helper, name, desc)),
          Buffer.from([test ? 0xac : 0xb0])
        ]), exceptions);
      }
    } else {
      const builder = jdbcFactories[typeStr];
      unsupported('create' + builder.slice(builder.lastIndexOf('/') + 1), '()L' + builder + ';');
    }
  } else if (thread) {
    factory('ofVirtual', '()Ljava/lang/Thread$Builder$OfVirtual;', false);
    factory('ofPlatform', '()Ljava/lang/Thread$Builder$OfPlatform;', false);
    factory('startVirtualThread', '(Ljava/lang/Runnable;)Ljava/lang/Thread;', true);
    const virtual = cls('java/lang/Thread$DoppioVirtual');
    declare(0x0011, 'isVirtual', '()Z', 1, Buffer.concat([
      Buffer.from([0x2a, 0xc1]), u2(virtual), Buffer.from([0xac])]));
    declare(0x0011, 'join', '(Ljava/time/Duration;)Z', 2, Buffer.concat([
      Buffer.from([0x2a, 0x2b, 0xb8]), u2(ref(helper, 'join', '(Ljava/lang/Thread;Ljava/time/Duration;)Z')),
      Buffer.from([0xac])]), [Buffer.concat([u2(utf8('Exceptions')), u4(4), u2(1),
        u2(cls('java/lang/InterruptedException'))])]);

    // Reject false on a virtual thread before the stock isAlive check.
    // Keep access checks, live-thread rejection and ordinary daemon writes.
    const alias = 'doppioSetDaemonBase', illegal = cls('java/lang/IllegalArgumentException');
    for (let i = 0, offset = table.countOffset + 2; i < table.count; i++) {
      const end = skipMember(data, offset);
      if (names[data.readUInt16BE(offset + 2)] === 'setDaemon' && names[data.readUInt16BE(offset + 4)] === '(Z)V') {
        methods.push(Buffer.concat([u2(0x1012), u2(utf8(alias)), data.slice(offset + 4, end)]));
        break;
      }
      offset = end;
    }
    daemonBody = Buffer.concat([
      Buffer.from([0x1b, 0x9a, 0, 18, 0x2a, 0xc1]), u2(virtual), Buffer.from([0x99, 0, 11, 0xbb]),
      u2(illegal), Buffer.from([0x59, 0xb7]), u2(ref(illegal, '<init>', '()V')), Buffer.from([0xbf]),
      Buffer.from([0x2a, 0x1b, 0xb7]), u2(ref(owner, alias, '(Z)V')), Buffer.from([0xb1])
    ]);
    daemonFrame = fullFrameStackMapTable(utf8('StackMapTable'), [
      {pc: 19, locals: [stackMapObject(owner), Buffer.from([1])]}
    ]);
    mirror(0x11, 'threadId', '()J', [0x2a], 0xad);
  } else if (typeStr === 'Ljava/util/concurrent/Executors;') {
    factory('newVirtualThreadPerTaskExecutor', '()Ljava/util/concurrent/ExecutorService;', false);
    factory('newThreadPerTaskExecutor', '(Ljava/util/concurrent/ThreadFactory;)Ljava/util/concurrent/ExecutorService;', true);
  } else if (typeStr === 'Ljava/util/ServiceLoader;') {
    declare(0x0001, 'findFirst', '()Ljava/util/Optional;', 1, Buffer.concat([
      Buffer.from([0x2a, 0xb8]), u2(ref(helper, 'findFirst', '(Ljava/util/ServiceLoader;)Ljava/util/Optional;')),
      Buffer.from([0xb0])]), [Buffer.concat([u2(utf8('Signature')), u4(2), u2(utf8('()Ljava/util/Optional<TS;>;'))])]);
    declare(0x0001, 'stream', '()Ljava/util/stream/Stream;', 1, Buffer.concat([
      Buffer.from([0x2a, 0xb8]), u2(ref(helper, 'stream', '(Ljava/util/ServiceLoader;)Ljava/util/stream/Stream;')),
      Buffer.from([0xb0])]), [Buffer.concat([u2(utf8('Signature')), u4(2),
        u2(utf8('()Ljava/util/stream/Stream<Ljava/util/ServiceLoader$Provider<TS;>;>;'))])]);
  } else if (typeStr === 'Ljava/util/Locale;') {
    const string = 'Ljava/lang/String;', iso = 'Ljava/util/Locale$IsoCountryCode;';
    const target = ref(owner, 'getInstance', '(' + string.repeat(3) + ')' + typeStr);
    const empty = add(Buffer.concat([Buffer.from([8]), u2(utf8(''))]));
    for (let arity = 1; arity <= 3; arity++) {
      const argumentsCode = [Buffer.from([0x2a, 0x2b, 0x2c].slice(0, arity))];
      for (let i = arity; i < 3; i++) argumentsCode.push(Buffer.from([0x13]), u2(empty));
      declare(9, 'of', '(' + string.repeat(arity) + ')' + typeStr, arity,
        Buffer.concat([...argumentsCode, Buffer.from([0xb8]), u2(target), Buffer.from([0xb0])]), [], 3);
    }
    delegate('availableLocales', '', 'Ljava/util/stream/Stream;', [], true,
      '()Ljava/util/stream/Stream<Ljava/util/Locale;>;');
    delegate('getISOCountries', iso, 'Ljava/util/Set;', [0x2a], true,
      '(' + iso + ')Ljava/util/Set<Ljava/lang/String;>;');
    factory('caseFoldLanguageTag', '(' + string + ')' + string, true);
  } else if (typeStr === 'Ljava/util/LinkedList;') {
    delegate('reversed', '', typeStr, [0x2a]);
    for (const view of ['List', 'Deque', 'SequencedCollection']) reverseBridge('LinkedList', view);
  } else if (typeStr === 'Ljava/util/LinkedHashSet;') {
    extraInterface = cls('java/util/SequencedSet');
    delegate('newLinkedHashSet', 'I', typeStr, [0x1a], true);
    delegate('reversed', '', 'Ljava/util/SequencedSet;', [0x2a]);
    reverseBridge('SequencedSet', 'SequencedCollection');
    for (const name of ['addFirst', 'addLast']) delegate(name, 'Ljava/lang/Object;', 'V', [0x2a, 0x2b]);
  } else if (typeStr === 'Ljava/util/LinkedHashMap;') {
    extraInterface = cls('java/util/SequencedMap');
    delegate('newLinkedHashMap', 'I', typeStr, [0x1a], true);
    delegate('reversed', '', 'Ljava/util/SequencedMap;', [0x2a]);
    for (const name of ['putFirst', 'putLast']) {
      delegate(name, 'Ljava/lang/Object;Ljava/lang/Object;', 'Ljava/lang/Object;', [0x2a, 0x2b, 0x2c]);
    }
  } else if (typeStr === 'Ljava/util/Collections;') {
    delegate('newSequencedSetFromMap', 'Ljava/util/SequencedMap;', 'Ljava/util/SequencedSet;', [0x2a], true,
      '<E:Ljava/lang/Object;>(Ljava/util/SequencedMap<TE;Ljava/lang/Boolean;>;)Ljava/util/SequencedSet<TE;>;');
    for (const view of ['SequencedCollection', 'SequencedSet', 'SequencedMap']) {
      const descriptor = 'Ljava/util/' + view + ';';
      delegate('unmodifiable' + view, descriptor, descriptor, [0x2a], true);
    }
  } else {
    extraInterface = cls('java/lang/AutoCloseable');
    declare(0x0001, 'close', '()V', 1, Buffer.concat([Buffer.from([0x2a, 0xb8]),
      u2(ref(helper, 'close', '(Ljava/util/concurrent/ExecutorService;)V')), Buffer.from([0xb1])]));
  }
  const body = Buffer.concat(constants), interfaceCount = data.readUInt16BE(pool.offset + 6);
  const end = pool.offset + 8 + 2 * interfaceCount;
  const updated = Buffer.concat([data.slice(0, 8), u2(pool.count + constants.length), data.slice(10, pool.offset),
    body, data.slice(pool.offset, pool.offset + 6), u2(interfaceCount + (extraInterface ? 1 : 0)),
    data.slice(pool.offset + 8, end), extraInterface ? u2(extraInterface) : Buffer.alloc(0),
    data.slice(end, table.countOffset), u2(table.count + methods.length),
    data.slice(table.countOffset + 2, table.endOffset), ...methods, data.slice(table.endOffset)]);
  return thread ? replaceMethodCode(updated, pool.offset + body.length, 'setDaemon', '(Z)V',
    codeName, 2, 2, daemonBody, undefined, undefined, [daemonFrame]) : updated;
}

/** Deterministic Reference operations on the retained Java 8 layout. Read
 * and clear the field itself: PhantomReference.get() always returns null
 * and user overrides of get() or clear() must not intercept these paths. */
function addReferenceIdentityOverlay(data: Buffer): Buffer {
  const names: {[index: number]: string} = {}, cp = constantPoolEnd(data, names);
  const table = methodsInfo(data, cp.offset);
  function stockCode(name: string, descriptor: string): Buffer {
    for (let i = 0, offset = table.countOffset + 2; i < table.count; i++) {
      const end = skipMember(data, offset);
      if (names[data.readUInt16BE(offset + 2)] === name && names[data.readUInt16BE(offset + 4)] === descriptor) {
        for (let at = offset + 8; at < end; at += 6 + data.readUInt32BE(at + 2)) {
          if (names[data.readUInt16BE(at)] !== 'Code') continue;
          const start = at + 14, limit = start + data.readUInt32BE(at + 10);
          if (limit + 2 > end || data.readUInt16BE(limit) !== 0) break;
          return data.slice(start, limit);
        }
      }
      offset = end;
    }
    throw new Error('Missing stock Reference.' + name + descriptor + ' body without handlers');
  }
  const clear = stockCode('clear', '()V'), enqueue = stockCode('enqueue', '()Z');
  if (clear.length !== 6 || clear[0] !== 0x2a || clear[1] !== 0x01 || clear[2] !== 0xb5 || clear[5] !== 0xb1 ||
      enqueue.length !== 9 || enqueue[0] !== 0x2a || enqueue[1] !== 0xb4 || enqueue[4] !== 0x2a ||
      enqueue[5] !== 0xb6 || enqueue[8] !== 0xac) {
    throw new Error('Unexpected stock Reference.clear or Reference.enqueue bytecode');
  }
  const extra = Buffer.concat(['Code', 'refersTo', '(Ljava/lang/Object;)Z', 'StackMapTable',
    'Signature', '(TT;)Z'].map(utf8Constant));
  // aload_0, getfield referent, aload_1, if_acmpne false, true return, false return
  const code = Buffer.concat([Buffer.from([0x2a, 0xb4]), clear.slice(3, 5),
    Buffer.from([0x2b, 0xa6, 0, 5, 0x04, 0xac, 0x03, 0xac])]);
  const frame = fullFrameStackMapTable(cp.count + 3, [{pc: 10, locals: [
    stackMapObject(data.readUInt16BE(cp.offset + 2)), stackMapObject(data.readUInt16BE(cp.offset + 4))
  ]}]);
  const refersTo = Buffer.concat([u2(0x0011), u2(cp.count + 1), u2(cp.count + 2), u2(2),
    u2(cp.count), u4(12 + code.length + frame.length), u2(2), u2(2), u4(code.length), code, u2(0), u2(1), frame,
    u2(cp.count + 4), u4(2), u2(cp.count + 5)]);
  const updated = Buffer.concat([data.slice(0, 8), u2(cp.count + 6), data.slice(10, cp.offset), extra,
    data.slice(cp.offset, table.countOffset), u2(table.count + 1),
    data.slice(table.countOffset + 2, table.endOffset), refersTo, data.slice(table.endOffset)]);
  // Publish the clear even if the reference has no queue or has already
  // been enqueued. The stock queue still decides insertion and notification.
  return replaceMethodCode(updated, cp.offset + extra.length, 'enqueue', '()Z', cp.count, 2, 1,
    Buffer.concat([clear.slice(0, 5), enqueue]));
}

/**
 * Pattern's parser calls the stock namedGroups method to populate the map.
 * Give that method and its internal call sites a separate name so the public
 * view can be read-only. Matcher snapshots keep the original copying code
 * behind a private method and expose only MatchResult on the resulting copy.
 */
function prepareRegexOverlay(data: Buffer, matcher: boolean): Buffer {
  const names: {[index: number]: string} = {}, pairs: number[] = [];
  const pool = constantPoolEnd(data, names, pairs), table = methodsInfo(data, pool.offset);
  const original = matcher ? 'toMatchResult' : 'namedGroups';
  const descriptor = matcher ? '()Ljava/util/regex/MatchResult;' : '()Ljava/util/Map;';
  const alias = matcher ? 'doppioCopyMatch' : 'doppioMutableGroups';
  const updated = Buffer.from(data);
  for (let i = 0, at = table.countOffset + 2; i < table.count; i++, at = skipMember(data, at)) {
    if (names[data.readUInt16BE(at + 2)] !== original || names[data.readUInt16BE(at + 4)] !== descriptor) continue;
    const cp: Buffer[] = [utf8Constant(alias)], wrappers: Buffer[] = [];
    const index = (value: Buffer) => pool.count + cp.push(value) - 1;
    const ref = (tag: number, ...indices: number[]) => index(Buffer.concat([Buffer.from([tag]), ...indices.map(u2)]));
    updated.writeUInt16BE(pool.count, at + 2);
    if (matcher) {
      updated.writeUInt16BE(0x1002, at); // private synthetic
      const copy = ref(10, data.readUInt16BE(pool.offset + 2), ref(12, pool.count, data.readUInt16BE(at + 4)));
      const snapshot = ref(10, ref(7, index(utf8Constant('java/util/regex/DoppioRegex'))),
        ref(12, index(utf8Constant('snapshot')),
          index(utf8Constant('(Ljava/util/regex/MatchResult;)Ljava/util/regex/MatchResult;'))));
      const code = Buffer.concat([Buffer.from([0x2a, 0xb7]), u2(copy), Buffer.from([0xb8]), u2(snapshot), Buffer.from([0xb0])]);
      wrappers.push(Buffer.concat([data.slice(at, at + 6), u2(1), u2(index(utf8Constant('Code'))),
        u4(12 + code.length), u2(1), u2(1), u4(code.length), code, u2(0), u2(0)]));
    } else {
      const parserCalls = pairs.filter(p => names[data.readUInt16BE(p)] === original &&
        names[data.readUInt16BE(p + 2)] === descriptor);
      if (parserCalls.length !== 1) throw new Error('Unexpected Pattern named group references');
      updated.writeUInt16BE(pool.count, parserCalls[0]);
    }
    return Buffer.concat([updated.slice(0, 8), u2(pool.count + cp.length), updated.slice(10, pool.offset), ...cp,
      updated.slice(pool.offset, table.countOffset), u2(table.count + wrappers.length),
      updated.slice(table.countOffset + 2, table.endOffset), ...wrappers, updated.slice(table.endOffset)]);
  }
  throw new Error('Missing regex method ' + original);
}

/** Retain every stock field, appending new compile-time constants only. */
function addNumberFields(data: Buffer, type: string): Buffer {
  const pool = constantPoolEnd(data), fieldsAt = pool.offset + 8 + 2 * data.readUInt16BE(pool.offset + 6);
  const constants: Buffer[] = [], fields: Buffer[] = [];
  let count = pool.count;
  function append(value: Buffer, width = 1): number {
    constants.push(value);
    const index = count;
    count += width;
    return index;
  }
  const attribute = append(utf8Constant('ConstantValue'));
  function field(name: string, descriptor: string, value: number): void {
    const bytes = Buffer.alloc(descriptor === 'D' ? 9 : 5);
    bytes[0] = descriptor === 'D' ? 6 : 3;
    if (descriptor === 'D') bytes.writeDoubleBE(value, 1);
    else bytes.writeInt32BE(value, 1);
    fields.push(Buffer.concat([u2(0x19), u2(append(utf8Constant(name))), u2(append(utf8Constant(descriptor))),
      u2(1), u2(attribute), u4(2), u2(append(bytes, descriptor === 'D' ? 2 : 1))]));
  }
  if (type === 'Float' || type === 'Double') field('PRECISION', 'I', type === 'Float' ? 24 : 53);
  else if (type === 'Character') {
    ['LEFT_TO_RIGHT', 'RIGHT_TO_LEFT', 'FIRST_STRONG', 'POP_DIRECTIONAL'].forEach((name, i) =>
      field('DIRECTIONALITY_' + name + '_ISOLATE', 'B', 19 + i));
  } else field('TAU', 'D', 2 * Math.PI);
  return Buffer.concat([data.slice(0, 8), u2(count), data.slice(10, pool.offset), ...constants,
    data.slice(pool.offset, fieldsAt), u2(data.readUInt16BE(fieldsAt) + fields.length),
    ...fields, data.slice(fieldsAt + 2)]);
}

/**
 * Let the SDK construct Reiwa using its existing support for additional
 * Japanese eras, then bind the public constant to the canonical instance.
 */
function addJapaneseEra(data: Buffer, calendar: boolean): Buffer {
  const names: {[index: number]: string} = {}, pool = constantPoolEnd(data, names);
  const table = methodsInfo(data, pool.offset), n = pool.count;
  const body = Buffer.from(data), owner = data.readUInt16BE(pool.offset + 2);
  const ref = (tag: number, ...indices: number[]) => Buffer.concat([Buffer.from([tag]), ...indices.map(u2)]);
  for (let at = table.countOffset + 2; at < table.endOffset; at = skipMember(data, at)) {
    const name = names[data.readUInt16BE(at + 2)];
    if (name !== (calendar ? 'getLocalGregorianCalendar' : '<clinit>')) continue;
    const attr = at + 8, code = attr + 14;
    const length = data.readUInt32BE(code - 4), ret = code + length - 1;
    if (names[data.readUInt16BE(attr)] !== 'Code') throw new Error('Missing calendar code');
    if (calendar) {
      // Replace Properties.getProperty with a static delegate consuming the
      // same receiver and key. Branches, frames and exception ranges stay put.
      if (length !== 347 || data[code + 42] !== 0xb6 || data.readUInt16BE(code + 43) !== 12)
        throw new Error('Unexpected calendar property lookup');
      const extra = [utf8Constant('sun/util/calendar/DoppioEraProperties'), ref(7, n),
        utf8Constant('getProperty'), utf8Constant('(Ljava/util/Properties;Ljava/lang/String;)Ljava/lang/String;'),
        ref(12, n + 2, n + 3), ref(10, n + 1, n + 4)];
      body[code + 42] = 0xb8;
      body.writeUInt16BE(n + 5, code + 43);
      return Buffer.concat([body.slice(0, 8), u2(n + extra.length), body.slice(10, pool.offset),
        ...extra, body.slice(pool.offset)]);
    }
    if (length !== 205 || data[ret] !== 0xb1 || data.readUInt16BE(ret + 1) !== 0)
      throw new Error('Unexpected JapaneseEra initializer');
    const fields = pool.offset + 8 + 2 * data.readUInt16BE(pool.offset + 6);
    const type = 'Ljava/time/chrono/JapaneseEra;';
    const extra = [utf8Constant('REIWA'), utf8Constant(type), ref(12, n, n + 1), ref(9, owner, n + 2),
      utf8Constant('of'), utf8Constant('(I)' + type), ref(12, n + 4, n + 5), ref(10, owner, n + 6)];
    const field = Buffer.concat([u2(0x19), u2(n), u2(n + 1), u2(0)]);
    const assignment = Buffer.concat([Buffer.from([6, 0xb8]), u2(n + 7), Buffer.from([0xb3]), u2(n + 3)]);
    body.writeUInt32BE(data.readUInt32BE(attr + 2) + assignment.length, attr + 2);
    body.writeUInt32BE(length + assignment.length, code - 4);
    return Buffer.concat([body.slice(0, 8), u2(n + extra.length), body.slice(10, pool.offset), ...extra,
      body.slice(pool.offset, fields), u2(data.readUInt16BE(fields) + 1), body.slice(fields + 2, table.countOffset),
      field, body.slice(table.countOffset, ret), assignment, body.slice(ret)]);
  }
  throw new Error('Missing calendar method');
}

/** Append EPOCH to the existing, straight-line LocalDate initializer.
 * Reusing the of(int,int,int) call keeps the retained MIN/MAX initialization. */
function addLocalDateEpoch(data: Buffer): Buffer {
  const names: {[index: number]: string} = {}, pool = constantPoolEnd(data, names);
  const table = methodsInfo(data, pool.offset);
  const fields = pool.offset + 8 + 2 * data.readUInt16BE(pool.offset + 6);
  const n = pool.count;
  const constants = [
    utf8Constant('EPOCH'), utf8Constant('Ljava/time/LocalDate;'),
    Buffer.concat([Buffer.from([12]), u2(n), u2(n + 1)]),
    Buffer.concat([Buffer.from([9]), data.slice(pool.offset + 2, pool.offset + 4), u2(n + 2)])
  ];
  const field = Buffer.concat([u2(0x19), u2(n), u2(n + 1), u2(0)]);
  const body = Buffer.from(data);
  for (let at = table.countOffset + 2; at < table.endOffset; at = skipMember(data, at)) {
    const name = names[data.readUInt16BE(at + 2)], desc = names[data.readUInt16BE(at + 4)];
    if (name === 'getEra' && desc === '()Ljava/time/chrono/Era;') {
      body.writeUInt16BE(0x1041, at); // Retain the erased ChronoLocalDate bridge.
    }
    if (name !== '<clinit>') continue;
    const attr = at + 8, code = attr + 14;
    const length = data.readUInt32BE(code - 4), ret = code + length - 1;
    if (names[data.readUInt16BE(attr)] !== 'Code' || length !== 23 || data[ret] !== 0xb1 ||
        data[code + 4] !== 0xb8 || data.readUInt16BE(attr + 6) < 3 || data.readUInt16BE(ret + 1) !== 0)
      throw new Error('Unexpected LocalDate initializer');
    const epoch = Buffer.concat([Buffer.from([0x11]), u2(1970), Buffer.from([4, 4]),
      data.slice(code + 4, code + 7), Buffer.from([0xb3]), u2(n + 3)]);
    body.writeUInt32BE(data.readUInt32BE(attr + 2) + epoch.length, attr + 2);
    body.writeUInt32BE(length + epoch.length, code - 4);
    return Buffer.concat([body.slice(0, 8), u2(n + 4), body.slice(10, pool.offset), ...constants,
      body.slice(pool.offset, fields), u2(data.readUInt16BE(fields) + 1),
      body.slice(fields + 2, table.countOffset), field, body.slice(table.countOffset, ret), epoch, body.slice(ret)]);
  }
  throw new Error('Missing LocalDate initializer');
}

/**
 * Stock random streams already have the correct lazy traversal and virtual
 * draws. Retain those byte sequences, updating the floating-point bounds
 * checks and scaling for finite endpoints whose difference overflows.
 */
function randomRanges(data: Buffer, names: {[index: number]: string}, table: {countOffset: number; count: number},
    target: (name: string, descriptor: string) => number) {
  const replacements: {name: string; desc: string; stack: number; locals: number; code: Buffer}[] = [];
  const call = (name: string, desc: string) => Buffer.concat([Buffer.from([0xb8]), u2(target(name, desc))]);
  for (let i = 0, at = table.countOffset + 2; i < table.count; i++, at = skipMember(data, at)) {
    const name = names[data.readUInt16BE(at + 2)], desc = names[data.readUInt16BE(at + 4)];
    const sized = desc === '(JDD)Ljava/util/stream/DoubleStream;';
    if (!(name === 'doubles' && (sized || desc === '(DD)Ljava/util/stream/DoubleStream;')) &&
        !(name === 'nextDouble' && (desc === '(D)D' || desc === '(DD)D')) &&
        !(name === 'internalNextDouble' && desc === '(DD)D')) continue;
    const attr = at + 8, start = attr + 14, end = start + data.readUInt32BE(attr + 10);
    if (names[data.readUInt16BE(attr)] !== 'Code' || data.readUInt16BE(end) !== 0)
      throw new Error('Unexpected random code attribute for ' + name + desc);
    const stock = data.slice(start, end);
    let code: Buffer;
    if (name === 'internalNextDouble') {
      // Preserve the draw through nextDouble or nextLong, up to dstore 5.
      const drawEnd = stock.length === 43 ? 4 : 12;
      if (stock[drawEnd] !== 0x39 || stock[drawEnd + 1] !== 5)
        throw new Error('Unexpected random double generator');
      code = Buffer.concat([stock.slice(0, drawEnd), Buffer.from([0x27, 0x29]),
        call('scale', '(DDD)D'), Buffer.from([0xaf])]);
    } else if (desc === '(D)D') {
      code = Buffer.concat([Buffer.from([0x2a, 0x27]),
        call('nextDouble', '(Ljava/util/random/RandomGenerator;D)D'), Buffer.from([0xaf])]);
    } else {
      // Only the validation branches precede this straight-line suffix.
      const checked = sized ? 33 : 16;
      if (stock[checked - 1] !== 0xbf || stock[checked] !== (name === 'doubles' ? 0xbb : 0x2a))
        throw new Error('Unexpected random bounds for ' + name + desc);
      code = Buffer.concat([Buffer.from(sized ? [0x1f, 0x29, 0x18, 5] : [0x27, 0x29]),
        call('checkBounds', sized ? '(JDD)V' : '(DD)V'), stock.slice(checked)]);
    }
    replacements.push({name, desc, code, stack: data.readUInt16BE(attr + 6), locals: data.readUInt16BE(attr + 8)});
  }
  return replacements;
}

/**
 * Publish complete method_info entries for the compiler, reflection and
 * ordinary JVM linkage. Delegates use erased helper descriptors internally.
 */
function addLibraryDelegates(data: Buffer, typeStr: string): Buffer {
  const atomic = /^Ljava\/util\/concurrent\/atomic\/Atomic(Boolean|Integer|Long|Reference)(Array)?;$/.exec(typeStr);
  const buffer = /^Ljava\/nio\/(Byte|Char|Double|Float|Int|Long|Short|MappedByte)?Buffer;$/.exec(typeStr);
  const future = 'Ljava/util/concurrent/CompletableFuture;', stage = 'Ljava/util/concurrent/CompletionStage;';
  const numeric = /^Ljava\/lang\/(Byte|Short|Integer|Long|Float|StrictMath);$/.exec(typeStr);
  const regex = typeStr === 'Ljava/util/regex/Matcher;' || typeStr === 'Ljava/util/regex/Pattern;';
  const temporal = /^Ljava\/time\/(Clock|Duration|Instant|LocalDate|LocalTime|OffsetTime|chrono\/(Iso|Japanese|Minguo|ThaiBuddhist)?Chronology);$/.test(typeStr);
  const random = /^Ljava\/util\/(Random|SplittableRandom|concurrent\/ThreadLocalRandom);$/.test(typeStr);
  if (!random && !temporal && !regex && !numeric && !atomic && !buffer && typeStr !== future && typeStr !== stage && typeStr !== 'Ljava/util/Arrays;') return data;

  const names: {[index: number]: string} = {}, pool = constantPoolEnd(data, names);
  const table = methodsInfo(data, pool.offset), constants: Buffer[] = [], methods: Buffer[] = [];
  const cache = new Map<string, number>();
  function entry(key: string, bytes: () => Buffer): number {
    if (!cache.has(key)) cache.set(key, pool.count + constants.push(bytes()) - 1);
    return cache.get(key);
  }
  function utf(value: string): number {
    return entry('utf:' + value, () => utf8Constant(value));
  }
  function cls(type: string): number {
    return entry('class:' + type, () => Buffer.concat([Buffer.from([7]), u2(utf(type.slice(1, -1)))]));
  }
  function ref(owner: string, name: string, desc: string): number {
    const pair = entry('pair:' + name + desc, () =>
      Buffer.concat([Buffer.from([12]), u2(utf(name)), u2(utf(desc))]));
    return entry(owner + name + desc, () => Buffer.concat([Buffer.from([10]), u2(cls(owner)), u2(pair)]));
  }

  const base = 'Ljava/nio/Buffer;', byteBuffer = 'Ljava/nio/ByteBuffer;';
  const existing = new Set<string>();
  let original = data;
  for (let i = 0, at = table.countOffset + 2; i < table.count; i++, at = skipMember(data, at)) {
    const key = names[data.readUInt16BE(at + 2)] + names[data.readUInt16BE(at + 4)];
    existing.add(key);
    // Typed buffers override these methods on modern JDKs.
    if (typeStr === base && /^(position\(I|limit\(I|mark\(|reset\(|clear\(|flip\(|rewind\()\)Ljava\/nio\/Buffer;$/.test(key)) {
      if (original === data) original = Buffer.from(data);
      original.writeUInt16BE(data.readUInt16BE(at) & ~0x10, at);
    }
  }

  function method(flags: number, name: string, args: string, result: string,
      target: string, targetName: string, targetDesc: string, virtual = false, signature?: string): void {
    const desc = '(' + args + ')' + result;
    if (existing.has(name + desc)) return;
    existing.add(name + desc);
    const loads: number[] = [];
    let slots = 0;
    const params = (flags & 8 ? '' : typeStr) + args;
    for (const p of params.match(/\[*(?:L[^;]+;|[BCDFIJSZ])/g) || []) {
      loads.push(p === 'J' ? 0x16 : p === 'F' ? 0x17 : p[0] === 'L' || p[0] === '[' ? 0x19 : 0x15, slots);
      slots += p === 'J' ? 2 : 1;
    }
    const body = [Buffer.from(loads.concat([virtual ? 0xb6 : 0xb8])), u2(ref(target, targetName, targetDesc))];
    if (result[0] === 'L' && targetDesc.slice(targetDesc.indexOf(')') + 1) !== result) {
      body.push(Buffer.from([0xc0]), u2(cls(result)));
    }
    body.push(Buffer.from([result === 'V' ? 0xb1 : result === 'J' ? 0xad : result === 'F' ? 0xae : result[0] === 'L' ? 0xb0 : 0xac]));
    emit(flags, name, desc, Buffer.concat(body), Math.max(slots, result === 'J' ? 2 : 1), slots, signature);
  }

  function emit(flags: number, name: string, desc: string, code: Buffer, stack: number,
      slots: number, signature?: string): void {
    const attrs = signature ? [u2(utf('Signature')), u4(2), u2(utf(signature))] : [];
    methods.push(Buffer.concat([u2(flags), u2(utf(name)), u2(utf(desc)), u2(signature ? 2 : 1),
      u2(utf('Code')), u4(code.length + 12), u2(stack),
      u2(slots), u4(code.length), code, u2(0), u2(0), ...attrs]));
  }

  const interfaces: number[] = [];
  const support = 'Ljdk/internal/doppio/DoppioRandomSupport;';
  const ranges = random ? randomRanges(data, names, table, (name, desc) => ref(support, name, desc)) : [];
  const object = 'Ljava/lang/Object;';
  if (random) {
    // Keep all original RNG state, constructors, virtual overrides and stream methods.
    // Only SplittableRandom itself may use its private (seed, gamma) constructor.
    const generator = 'Ljava/util/random/RandomGenerator;';
    const split = 'Ljava/util/random/RandomGenerator$SplittableGenerator;';
    if (typeStr === 'Ljava/util/concurrent/ThreadLocalRandom;') {
      for (const args of ['F', 'FF'])
        method(1, 'nextFloat', args, 'F', support, 'nextFloat', '(' + generator + args + ')F');
    } else if (typeStr === 'Ljava/util/Random;') {
      interfaces.push(cls(generator));
      method(9, 'from', generator, typeStr, 'Ljava/util/Random$RandomWrapper;', 'wrap', '(' + generator + ')' + typeStr);
    } else {
      interfaces.push(cls(generator), cls(split));
      method(1, 'nextBytes', '[B', 'V', support, 'nextBytes', '(' + generator + '[B)V');
      const pair = entry('pair:nextLong()J', () =>
        Buffer.concat([Buffer.from([12]), u2(utf('nextLong')), u2(utf('()J'))]));
      const draw = Buffer.concat([Buffer.from([0x2b, 0xb9]),
        u2(entry('source.nextLong', () => Buffer.concat([Buffer.from([11]), u2(cls(split)), u2(pair)]))),
        Buffer.from([1, 0])]);
      const code = Buffer.concat([Buffer.from([0xbb]), u2(cls(typeStr)), Buffer.from([0x59]),
        draw, draw, Buffer.from([0xb8]), u2(ref(typeStr, 'mixGamma', '(J)J')),
        Buffer.from([0xb7]), u2(ref(typeStr, '<init>', '(JJ)V')), Buffer.from([0xb0])]);
      emit(1, 'split', '(' + split + ')' + typeStr, code, 6, 2);
      for (const arg of ['', split]) {
        method(0x1041, 'split', arg, split, typeStr, 'split', '(' + arg + ')' + typeStr, true);
        for (const size of ['', 'J']) {
          const args = size + arg, stream = 'Ljava/util/stream/Stream;';
          method(1, 'splits', args, stream, support, 'splits', '(' + split + args + ')' + stream, false,
            '(' + args + ')Ljava/util/stream/Stream<' + split + '>;');
        }
      }
    }
  } else if (temporal) {
    const date = 'Ljava/time/LocalDate;', time = 'Ljava/time/LocalTime;', offset = 'Ljava/time/ZoneOffset;';
    const instant = 'Ljava/time/Instant;', zone = 'Ljava/time/ZoneId;', duration = 'Ljava/time/Duration;';
    const chronology = 'Ljava/time/chrono/Chronology;';
    const chrono = typeStr.startsWith('Ljava/time/chrono/');
    const helper = chrono ? 'Ljava/time/chrono/DoppioChronologies;' : 'Ljava/time/DoppioDates;';
    const invoke = (name: string, args: string, result: string, signature?: string) =>
      method(1, name, args, result, helper, name, '(' + (chrono ? chronology : typeStr) + args + ')' + result, false, signature);
    if (chrono) {
      invoke('isIsoBased', '', 'Z');
      if (typeStr === chronology || typeStr === 'Ljava/time/chrono/IsoChronology;')
        invoke('epochSecond', 'IIIIII' + offset, 'J');
      if (typeStr === chronology) invoke('epochSecond', 'Ljava/time/chrono/Era;IIIIII' + offset, 'J');
    } else if (typeStr === date || typeStr === time) {
      method(9, 'ofInstant', instant + zone, typeStr, helper, typeStr === date ? 'dateOfInstant' : 'timeOfInstant',
        '(' + instant + zone + ')' + typeStr);
      invoke('toEpochSecond', (typeStr === date ? time : date) + offset, 'J');
      if (typeStr === date) {
        invoke('getEra', '', 'Ljava/time/chrono/IsoEra;');
        for (const extra of ['', 'Ljava/time/Period;']) {
          invoke('datesUntil', date + extra, 'Ljava/util/stream/Stream;',
            '(' + date + extra + ')Ljava/util/stream/Stream<' + date + '>;');
        }
      }
    } else if (typeStr === instant) {
      invoke('until', instant, duration);
    } else if (typeStr === duration) {
      invoke('truncatedTo', 'Ljava/time/temporal/TemporalUnit;', duration);
    } else if (typeStr === 'Ljava/time/Clock;') {
      method(9, 'tickMillis', zone, typeStr, helper, 'tickMillis', '(' + zone + ')' + typeStr);
    } else {
      invoke('toEpochSecond', date, 'J');
    }
  } else if (regex) {
    const helper = 'Ljava/util/regex/DoppioRegex;';
    const invoke = (name: string, args: string, result: string, signature?: string) =>
      method(1, name, args, result, helper, name, '(' + typeStr + args + ')' + result, false, signature);
    invoke('namedGroups', '', 'Ljava/util/Map;', '()Ljava/util/Map<Ljava/lang/String;Ljava/lang/Integer;>;');
    if (typeStr === 'Ljava/util/regex/Pattern;') {
      invoke('asMatchPredicate', '', 'Ljava/util/function/Predicate;', '()Ljava/util/function/Predicate<Ljava/lang/String;>;');
    } else {
      const builder = 'Ljava/lang/StringBuilder;', string = 'Ljava/lang/String;';
      invoke('hasMatch', '', 'Z');
      invoke('results', '', 'Ljava/util/stream/Stream;', '()Ljava/util/stream/Stream<Ljava/util/regex/MatchResult;>;');
      invoke('appendReplacement', builder + string, typeStr);
      invoke('appendTail', builder, builder);
      for (const name of ['replaceFirst', 'replaceAll']) {
        invoke(name, 'Ljava/util/function/Function;', string,
          '(Ljava/util/function/Function<Ljava/util/regex/MatchResult;Ljava/lang/String;>;)Ljava/lang/String;');
      }
    }
  } else if (numeric) {
    const type = numeric[1];
    const forward = (name: string, args: string, result: string, target = 'Ljava/lang/DoppioNumbers;') =>
      method(9, name, args, result, target, name, '(' + args + ')' + result);
    if (type === 'StrictMath') {
      for (const name of ['incrementExact', 'decrementExact', 'negateExact']) {
        for (const arg of ['I', 'J']) forward(name, arg, arg, 'Ljava/lang/Math;');
      }
    } else if (type === 'Float') {
      forward('float16ToFloat', 'S', 'F');
      forward('floatToFloat16', 'F', 'S');
    } else if (type === 'Byte' || type === 'Short') {
      forward('compareUnsigned', type === 'Byte' ? 'BB' : 'SS', 'I');
    } else {
      const arg = type === 'Integer' ? 'I' : 'J', suffix = type === 'Integer' ? 'Int' : 'Long';
      for (const name of ['compress', 'expand']) forward(name, arg + arg, arg);
      for (const prefix of ['parse', 'parseUnsigned']) forward(prefix + suffix, 'Ljava/lang/CharSequence;III', arg);
    }
  } else if (typeStr === future || typeStr === stage) {
    const impl = 'Ljava/util/concurrent/CompletableFuture$DoppioFactories;';
    const executor = 'Ljava/util/concurrent/Executor;', unit = 'Ljava/util/concurrent/TimeUnit;';
    const supplier = 'Ljava/util/function/Supplier;', fn = 'Ljava/util/function/Function;';
    const throwable = 'Ljava/lang/Throwable;', variable = '<U:Ljava/lang/Object;>';
    const generic = (type: string, t = 'T') => type.slice(0, -1) + '<T' + t + ';>;';
    const instance = (name: string, args: string, result: string, signature?: string) =>
      method(1, name, args, result, impl, name, '(' + typeStr + args + ')' + result, false, signature);
    const factory = (name: string, args: string, result: string, signature?: string) =>
      method(9, name, args, result, impl, name, '(' + args + ')' + result, false, signature);
    if (typeStr === future) {
      factory('completedStage', object, stage, variable + '(TU;)' + generic(stage, 'U'));
      factory('failedFuture', throwable, future, variable + '(' + throwable + ')' + generic(future, 'U'));
      factory('failedStage', throwable, stage, variable + '(' + throwable + ')' + generic(stage, 'U'));
      for (const dispatch of ['', executor]) {
        factory('delayedExecutor', 'J' + unit + dispatch, executor);
        instance('completeAsync', supplier + dispatch, future,
          '(Ljava/util/function/Supplier<+TT;>;' + dispatch + ')' + generic(future));
      }
      instance('copy', '', future, '()' + generic(future));
      instance('defaultExecutor', '', executor);
      instance('newIncompleteFuture', '', future, variable + '()' + generic(future, 'U'));
      instance('minimalCompletionStage', '', stage, '()' + generic(stage));
      instance('orTimeout', 'J' + unit, future, '(J' + unit + ')' + generic(future));
      instance('completeOnTimeout', object + 'J' + unit, future, '(TT;J' + unit + ')' + generic(future));
    }
    for (const name of ['exceptionallyAsync', 'exceptionallyCompose', 'exceptionallyComposeAsync']) {
      const result = name === 'exceptionallyAsync' ? 'TT;' : generic(stage);
      for (const dispatch of (name === 'exceptionallyCompose' ? [''] : ['', executor])) {
        const args = fn + dispatch;
        instance(name, args, typeStr, '(Ljava/util/function/Function<' + throwable + '+' + result +
          '>;' + dispatch + ')' + generic(typeStr));
        if (typeStr === future) {
          method(0x1041, name, args, stage, future, name, '(' + args + ')' + future, true);
        }
      }
    }
  } else if (atomic) {
    const value = ({Boolean: 'Z', Integer: 'I', Long: 'J', Reference: object} as {[kind: string]: string})[atomic[1]];
    const index = atomic[2] ? 'I' : '';
    // The retained CAS and volatile accesses provide the required ordering
    // (stronger for plain, opaque, acquire/release and weak operations).
    const operation = (name: string, target: string, values: string, result: string): void => {
      const desc = '(' + index + values + ')' + result;
      const sig = value === object ? desc.split(object).join(index ? 'TE;' : 'TV;') : undefined;
      const exchange = target === 'exchange';
      method(atomic[1] === 'Boolean' && name === 'weakCompareAndSetPlain' ? 1 : 17,
        name, index + values, result, exchange ? 'Ljava/util/concurrent/atomic/DoppioAtomic;' : typeStr,
        target, exchange ? '(' + typeStr + desc.slice(1) : desc, !exchange, sig);
    };
    for (const suffix of ['Plain', 'Opaque', 'Acquire']) operation('get' + suffix, 'get', '', value);
    for (const suffix of ['Plain', 'Opaque', 'Release']) operation('set' + suffix, 'set', value, 'V');
    for (const suffix of ['Plain', 'Volatile', 'Acquire', 'Release']) {
      operation('weakCompareAndSet' + suffix, 'compareAndSet', value + value, 'Z');
    }
    for (const suffix of ['', 'Acquire', 'Release']) {
      operation('compareAndExchange' + suffix, 'exchange', value + value, value);
    }
  } else if (!buffer) {
    const helper = 'Ljava/util/DoppioArrayOps;', comparator = 'Ljava/util/Comparator;';
    for (const range of ['', 'II']) {
      const arrays = (name: string, element: string, cmp = false): void => {
        const arg = '[' + element + range, erased = object + range;
        const result = name === 'equals' ? 'Z' : 'I';
        const type = '[TT;' + range;
        const signature = cmp ? '<T:Ljava/lang/Object;>(' + type + type + 'Ljava/util/Comparator<-TT;>;)' + result :
          element === 'Ljava/lang/Comparable;' ? '<T::Ljava/lang/Comparable<-TT;>;>(' + type + type + ')I' : undefined;
        method(9, name, arg + arg + (cmp ? comparator : ''), result, helper, name,
          '(' + erased + erased + (cmp ? comparator : '') + ')' + result, false, signature);
      };
      for (const element of ['Z', 'B', 'C', 'D', 'F', 'I', 'J', 'S', object]) {
        arrays('compare', element === object ? 'Ljava/lang/Comparable;' : element);
        arrays('mismatch', element);
        if (range) arrays('equals', element);
        if ('BIJS'.indexOf(element) >= 0) arrays('compareUnsigned', element);
      }
      for (const name of ['compare', 'equals', 'mismatch']) arrays(name, object, true);
    }
  } else {
    const helper = 'Ljava/nio/DoppioBuffers;', mapped = buffer[1] === 'MappedByte';
    if (typeStr === base) {
      for (const key of ['duplicate()', 'slice()', 'slice(II)']) {
        const split = key.indexOf('(');
        if (!existing.has(key + base)) {
          methods.push(Buffer.concat([u2(0x401), u2(utf(key.slice(0, split))), u2(utf(key.slice(split) + base)), u2(0)]));
        }
      }
    } else {
      for (const name of ['clear', 'flip', 'limit', 'mark', 'position', 'reset', 'rewind']) {
        const arg = name === 'limit' || name === 'position' ? 'I' : '';
        method(typeStr === byteBuffer ? 1 : 17, name, arg, typeStr, base, name, '(' + arg + ')' + base, true);
      }
      if (mapped) {
        for (const name of ['compact', 'duplicate', 'slice']) {
          method(1, name, '', typeStr, byteBuffer, name, '()' + byteBuffer, true);
        }
        method(1, 'slice', 'II', typeStr, byteBuffer, 'slice', '(II)' + byteBuffer, true);
      } else {
        for (const name of ['duplicate', 'slice']) {
          method(0x1041, name, '', base, typeStr, name, '()' + typeStr, true);
        }
        method(0x1041, 'slice', 'II', base, typeStr, 'slice', '(II)' + typeStr, true);
        method(1, 'slice', 'II', typeStr, helper, 'slice', '(' + base + 'II)' + base);
        method(1, 'mismatch', typeStr, 'I', helper, 'mismatch', '(' + base + base + ')I');
        const element = ({Byte:'B', Char:'C', Double:'D', Float:'F', Int:'I', Long:'J', Short:'S'} as
          {[kind: string]: string})[buffer[1]];
        for (const name of ['get', 'put']) {
          for (const range of ['', 'II']) {
            method(1, name, 'I[' + element + range, typeStr, helper, name,
              '(' + base + 'I' + object + range + ')' + base);
          }
        }
        method(1, 'put', 'I' + typeStr + 'II', typeStr, helper, 'put', '(' + base + 'I' + base + 'II)' + base);
        if (typeStr === byteBuffer) {
          method(17, 'alignmentOffset', 'II', 'I', helper, 'alignmentOffset', '(' + typeStr + 'II)I');
          method(17, 'alignedSlice', 'I', typeStr, helper, 'alignedSlice', '(' + typeStr + 'I)' + typeStr);
        } else if (buffer[1] === 'Char') {
          method(1, 'getChars', 'II[CI', 'V', helper, 'getChars', '(' + typeStr + 'II[CI)V');
          method(17, 'isEmpty', '', 'Z', helper, 'isEmpty', '(' + typeStr + ')Z');
        }
      }
    }
  }
  const interfaceCount = pool.offset + 6;
  const codeName = ranges.length ? utf('Code') : 0;
  let updated = Buffer.concat([original.slice(0, 8), u2(pool.count + constants.length),
    original.slice(10, pool.offset), ...constants, original.slice(pool.offset, interfaceCount),
    u2(data.readUInt16BE(interfaceCount) + interfaces.length), ...interfaces.map(u2),
    original.slice(interfaceCount + 2, table.countOffset),
    u2(table.count + methods.length), original.slice(table.countOffset + 2, table.endOffset),
    ...methods, original.slice(table.endOffset)]);
  if (ranges.length) {
    const offset = constantPoolEnd(updated).offset;
    for (const m of ranges)
      updated = replaceMethodCode(updated, offset, m.name, m.desc, codeName, m.stack, m.locals, m.code);
  }
  return updated;
}

/** Rebuild only the public constants and initializer of the retained nested
 * class. Its constructors, of/forName algorithms, enum machinery, metadata
 * and original constant pool indices stay intact. */
function addUnicodeSubset(data: Buffer, typeStr: string, release: number): Buffer {
  const script = typeStr.endsWith('$UnicodeScript;');
  const profile = unicodeSubset(script ? 'UnicodeScript' : 'UnicodeBlock', release);
  const utf: {[index: number]: string} = {}, cp = constantPoolEnd(data, utf);
  const self = data.readUInt16BE(cp.offset + 2);
  const fieldsAt = cp.offset + 8 + data.readUInt16BE(cp.offset + 6) * 2;
  const original: {[name: string]: Buffer} = {}, privateFields: Buffer[] = [];
  let offset = fieldsAt + 2;
  for (let n = data.readUInt16BE(fieldsAt); n > 0; n--) {
    const end = skipMember(data, offset), field = data.slice(offset, end);
    if (utf[field.readUInt16BE(4)] === typeStr && (field.readUInt16BE(0) & 1)) {
      original[utf[field.readUInt16BE(2)]] = field;
    } else privateFields.push(field);
    offset = end;
  }
  const methodsAt = offset;
  let initializer = -1;
  offset += 2;
  for (let n = data.readUInt16BE(methodsAt); n > 0; n--) {
    if (utf[data.readUInt16BE(offset + 2)] === '<clinit>') initializer = offset;
    offset = skipMember(data, offset);
  }
  if (initializer === -1) throw new Error('Missing initializer for ' + typeStr);

  const constants: Buffer[] = [], fields: Buffer[] = [], body: number[] = [];
  const add = (entry: Buffer) => cp.count + constants.push(entry) - 1;
  const text = (s: string) => add(utf8Constant(s));
  const ref = (tag: number, ...indices: number[]) => add(Buffer.concat([Buffer.from([tag]), ...indices.map(u2)]));
  const owner = (name: string) => ref(7, text(name));
  const member = (tag: number, cls: number, name: string, type: string) =>
    ref(tag, cls, ref(12, text(name), text(type)));
  const field = (name: string, type: string) => member(9, self, name, type);
  const emit = (opcode: number, value: number) => body.push(opcode, value >>> 8, value & 255);
  const integer = (n: number) => {
    if (n <= 32767) emit(0x11, n);
    else emit(0x13, add(Buffer.concat([Buffer.from([3]), u4(n)])));
  };
  const hashMap = owner('java/util/HashMap');
  const mapField = script ? field('aliases', 'Ljava/util/HashMap;') : field('map', 'Ljava/util/Map;');
  const put = member(11, owner('java/util/Map'), 'put', '(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;');
  const init = member(10, self, '<init>', script ? '(Ljava/lang/String;I)V' : '(Ljava/lang/String;)V');
  // UnicodeBlock registers its canonical name in map from its constructor.
  emit(0xbb, hashMap);
  body.push(0x59);
  emit(0xb7, member(10, hashMap, '<init>', '()V'));
  emit(0xb3, mapField);
  const type = text(typeStr);
  const refs = profile.fields.map((name, ordinal) => {
    const nameIndex = text(name), constant = ref(9, self, ref(12, nameIndex, type));
    fields.push(original[name] || Buffer.concat([u2(script ? 0x4019 : 0x19), u2(nameIndex), u2(type), u2(0)]));
    emit(0xbb, self);
    body.push(0x59);
    emit(0x13, ref(8, nameIndex));
    if (script) integer(ordinal);
    emit(0xb7, init);
    emit(0xb3, constant);
    return constant;
  });
  for (const [alias, index] of profile.aliases) {
    emit(0xb2, mapField);
    emit(0x13, ref(8, text(alias)));
    emit(0xb2, refs[index]);
    emit(0xb9, put);
    body.push(3, 0, 0x57);
  }
  function array(name: string, entries: number[], primitive: boolean): void {
    integer(entries.length);
    if (primitive) body.push(0xbc, 10);
    else emit(0xbd, self);
    entries.forEach((value, index) => {
      body.push(0x59);
      integer(index);
      if (primitive) integer(value);
      else if (value < 0) body.push(0x01);
      else emit(0xb2, refs[value]);
      body.push(primitive ? 0x4f : 0x53);
    });
    emit(0xb3, field(name, primitive ? '[I' : '[' + typeStr));
  }
  if (script) array('$VALUES', refs.map((_, index) => index), false);
  array(script ? 'scriptStarts' : 'blockStarts', profile.ranges.map(r => r[0]), true);
  array(script ? 'scripts' : 'blocks', profile.ranges.map(r => r[1]), false);
  body.push(0xb1);
  const code = text('Code');
  if (body.length > 65535 || cp.count + constants.length > 65535) throw new Error('Unicode subset exceeds class file limits');
  return Buffer.concat([data.slice(0, 8), u2(cp.count + constants.length), data.slice(10, cp.offset), ...constants,
    data.slice(cp.offset, fieldsAt), u2(fields.length + privateFields.length), ...fields, ...privateFields,
    data.slice(methodsAt, initializer + 6), u2(1), u2(code), u4(body.length + 12), u2(4), u2(0),
    u4(body.length), Buffer.from(body), u2(0), u2(0), data.slice(skipMember(data, initializer))]);
}

/** Keep the SDK's tree lock, mixing state and peer callbacks. Redirect only
 * the shape conversion in Component's accessor away from native Java2D. */
function addSoftwareCutout(data: Buffer): Buffer {
  const offsets: number[] = [], names: {[index: number]: string} = {};
  const pool = constantPoolEnd(data, names, undefined, offsets);
  const member = offsets.find(at => {
    if (!at || data[at] !== 10) return false;
    const owner = offsets[data.readUInt16BE(at + 1)], pair = offsets[data.readUInt16BE(at + 3)];
    return names[data.readUInt16BE(owner + 1)] === 'sun/java2d/pipe/Region' &&
      names[data.readUInt16BE(pair + 1)] === 'getInstance' &&
      names[data.readUInt16BE(pair + 3)] === '(Ljava/awt/Shape;Ljava/awt/geom/AffineTransform;)Lsun/java2d/pipe/Region;';
  });
  if (!member) throw new Error('Missing SDK Component cutout converter');
  const result = Buffer.concat([data.slice(0, 8), u2(pool.count + 2), data.slice(10, pool.offset),
    utf8Constant('java/awt/DoppioCutout'), Buffer.from([7]), u2(pool.count), data.slice(pool.offset)]);
  result.writeUInt16BE(pool.count + 1, member + 1);
  return result;
}

/** Retain the SDK's encoders, buffers, formatting, auto-flush and error
 * handling. Charset objects must reach the encoder directly, including
 * application-supplied charsets which have no registered provider. */
function addOutputOverlays(data: Buffer, typeStr: string): Buffer {
  const names: {[index: number]: string} = {}, offsets: number[] = [];
  const cp = constantPoolEnd(data, names, undefined, offsets), self = data.readUInt16BE(cp.offset + 2);
  const constants: Buffer[] = [], methods: Buffer[] = [], fields: Buffer[] = [];
  const add = (entry: Buffer) => cp.count + constants.push(entry) - 1;
  const utf = (s: string) => add(utf8Constant(s));
  const ref = (tag: number, ...args: number[]) => add(Buffer.concat([Buffer.from([tag]), ...args.map(u2)]));
  const cls = (type: string) => type === typeStr ? self : ref(7, utf(type.slice(1, -1)));
  const op = (code: number, index: number) => Buffer.concat([Buffer.from([code]), u2(index)]);
  const member = (code: number, type: string, name: string, desc: string) =>
    op(code, ref(code === 0xb4 || code === 0xb5 ? 9 : 10, cls(type), ref(12, utf(name), utf(desc))));
  const init = (type: string, args: string) => member(0xb7, type, '<init>', '(' + args + ')V');
  const create = (type: string) => Buffer.concat([op(0xbb, cls(type)), Buffer.from([0x59])]);
  const codeName = utf('Code');
  const out = 'Ljava/io/OutputStream;', cs = 'Ljava/nio/charset/Charset;', text = 'Ljava/lang/String;';
  const file = 'Ljava/io/File;', fileOut = 'Ljava/io/FileOutputStream;', locale = 'Ljava/util/Locale;';
  const ps = 'Ljava/io/PrintStream;', pw = 'Ljava/io/PrintWriter;', fmt = 'Ljava/util/Formatter;';
  const osw = 'Ljava/io/OutputStreamWriter;', buffered = 'Ljava/io/BufferedWriter;', writer = 'Ljava/io/Writer;';
  const ret = Buffer.from([0xb1]), aret = Buffer.from([0xb0]), receiver = Buffer.from([0x2a]);

  function method(name: string, desc: string, stack: number, locals: number, body: Buffer[],
      flags = 1, throwsIO = false, frame?: {pc: number; locals: Buffer[]}): void {
    const code = Buffer.concat(body);
    const nested = frame ? fullFrameStackMapTable(utf('StackMapTable'), [frame]) : Buffer.alloc(0);
    const exceptions = throwsIO ? Buffer.concat([u2(utf('Exceptions')), u4(4), u2(1),
      u2(cls('Ljava/io/IOException;'))]) : Buffer.alloc(0);
    methods.push(Buffer.concat([u2(flags), u2(utf(name)), u2(utf(desc)), u2(throwsIO ? 2 : 1),
      u2(codeName), u4(12 + code.length + nested.length), u2(stack), u2(locals), u4(code.length),
      code, u2(0), u2(frame ? 1 : 0), nested, exceptions]));
  }
  function replaceConstructor(args: string, stack: number, locals: number, ...body: Buffer[]): void {
    data = replaceMethodCode(data, cp.offset, '<init>', '(' + args + ')V', codeName,
      stack, locals, Buffer.concat([...body, ret]));
  }
  const inheritedCharset = () => member(0xb8, osw, 'doppioOutputCharset', '(' + out + ')' + cs);

  if (typeStr === 'Ljava/io/ByteArrayOutputStream;' || typeStr === ps) {
    // Use virtual dispatch even for an empty array. writeBytes deliberately
    // bypasses an override of the checked write(byte[]) convenience method.
    const write = [Buffer.from([0x2a, 0x2b, 0x03, 0x2b, 0xbe]), member(0xb6, typeStr, 'write', '([BII)V'), ret];
    method('writeBytes', '([B)V', 4, 2, write);
    if (typeStr === ps) method('write', '([B)V', 4, 2, write, 1, true);
    else method('toString', '(' + cs + ')' + text, 6, 2, [
      create(text), receiver, member(0xb4, typeStr, 'buf', '[B'), Buffer.from([0x03, 0x2a]),
      member(0xb4, typeStr, 'count', 'I'), Buffer.from([0x2b]), init(text, '[BII' + cs), aret
    ], 0x21);
  }

  if (typeStr === 'Lsun/nio/cs/StreamEncoder;') {
    // Keep the lock, channel path and all encoder state transitions. On the
    // stream path, flush after draining and close even when either fails.
    const charsetEncoder = 'Ljava/nio/charset/CharsetEncoder;';
    method('doppioClose', '()V', 3, 1, [
      receiver, receiver, member(0xb4, typeStr, 'out', out),
      receiver, member(0xb4, typeStr, 'encoder', charsetEncoder),
      member(0xb8, 'Lsun/nio/cs/DoppioEncoderClose;', 'close', '(' + typeStr + out + charsetEncoder + ')V'), ret
    ], 0x1002, true);
    const table = methodsInfo(data, cp.offset);
    data = Buffer.from(data);
    const redirect = (name: string, pc: number, owner: string, previous: string, replacement: Buffer): void => {
      for (let at = table.countOffset + 2; at < table.endOffset; at = skipMember(data, at)) {
        if (names[data.readUInt16BE(at + 2)] !== name) continue;
        const attr = at + 8, instruction = attr + 14 + pc;
        if (names[data.readUInt16BE(attr)] !== 'Code' || pc + 3 > data.readUInt32BE(attr + 10) ||
            data[instruction] !== 0xb6) break;
        const target = offsets[data.readUInt16BE(instruction + 1)];
        if (!target || data[target] !== 10) break;
        const declaring = offsets[data.readUInt16BE(target + 1)], pair = offsets[data.readUInt16BE(target + 3)];
        if (names[data.readUInt16BE(declaring + 1)] !== owner.slice(1, -1) ||
            names[data.readUInt16BE(pair + 1)] !== previous || names[data.readUInt16BE(pair + 3)] !== '()V') break;
        replacement.copy(data, instruction);
        return;
      }
      throw new Error('Unexpected SDK StreamEncoder.' + name + ' call');
    };
    redirect('close', 18, typeStr, 'implClose', member(0xb7, typeStr, 'doppioClose', '()V'));
    redirect('implClose', 110, out, 'close', member(0xb6, out, 'flush', '()V'));
  }
  if (typeStr === osw) {
    // OutputStreamWriter, PrintWriter and Formatter all inherit the encoding
    // of a wrapped PrintStream when the caller omits an explicit encoding.
    method('doppioOutputCharset', '(' + out + ')' + cs, 1, 1, [
      receiver, op(0xc1, cls(ps)), op(0x99, 11), receiver, op(0xc0, cls(ps)),
      member(0xb6, ps, 'charset', '()' + cs), aret, member(0xb8, cs, 'defaultCharset', '()' + cs), aret
    ], 0x1008, false, {pc: 15, locals: [stackMapObject(cls(out))]});
    replaceConstructor(out, 3, 2, Buffer.from([0x2a, 0x2b, 0x2b]), inheritedCharset(), init(osw, out + cs));
  }
  if (typeStr === ps) {
    // Both the old charset-name constructors and the object overload reach
    // the same initializer. Keep the selected charset available after close.
    fields.push(Buffer.concat([u2(0x12), u2(utf('charset')), u2(utf(cs)), u2(0)]));
    replaceConstructor('Z' + out, 4, 3, Buffer.from([0x2a, 0x1b, 0x2c, 0x2c]),
      inheritedCharset(), init(ps, 'Z' + out + cs));
    replaceConstructor('Z' + out + cs, 5, 4,
      Buffer.from([0x2a, 0x2c]), init('Ljava/io/FilterOutputStream;', out),
      Buffer.from([0x2a, 0x1b]), member(0xb5, ps, 'autoFlush', 'Z'),
      Buffer.from([0x2a, 0x2d]), member(0xb5, ps, 'charset', cs),
      receiver, create(osw), Buffer.from([0x2a, 0x2d]), init(osw, out + cs), member(0xb5, ps, 'charOut', osw),
      receiver, create(buffered), receiver, member(0xb4, ps, 'charOut', osw),
      init(buffered, writer), member(0xb5, ps, 'textOut', buffered));
    method('<init>', '(' + out + 'Z' + cs + ')V', 4, 4,
      [Buffer.from([0x2a, 0x1c, 0x2b, 0x2d]), init(ps, 'Z' + out + cs), ret]);
    method('charset', '()' + cs, 1, 1, [receiver, member(0xb4, ps, 'charset', cs), aret]);
  }
  if (typeStr === pw || typeStr === fmt) {
    const buffer = [create(buffered), create(osw), Buffer.from([0x2b, typeStr === pw ? 0x2d : 0x2c]),
      init(osw, out + cs), init(buffered, writer)];
    if (typeStr === pw) {
      // Preserve checkError propagation through a wrapped PrintStream.
      method('<init>', '(' + out + 'Z' + cs + ')V', 7, 4, [
        receiver, ...buffer, Buffer.from([0x1c]), init(pw, writer + 'Z'),
        Buffer.from([0x2b]), op(0xc1, cls(ps)), op(0x99, 11), Buffer.from([0x2a, 0x2b]),
        op(0xc0, cls(ps)), member(0xb5, pw, 'psOut', ps), ret
      ], 1, false, {pc: 36, locals: [stackMapObject(self), stackMapObject(cls(out)),
        Buffer.from([1]), stackMapObject(cls(cs))]});
    } else {
      method('<init>', '(' + out + cs + locale + ')V', 8, 4,
        [Buffer.from([0x2a, 0x2d]), ...buffer, init(fmt, locale + 'Ljava/lang/Appendable;'), ret]);
    }
  }

  if (typeStr === ps || typeStr === pw || typeStr === fmt) {
    // Check the charset before opening or truncating the destination.
    const checked = [Buffer.from([0x2c]), op(0x13, ref(8, utf('charset'))),
      member(0xb8, 'Ljava/util/Objects;', 'requireNonNull',
        '(Ljava/lang/Object;Ljava/lang/String;)Ljava/lang/Object;'), op(0xc0, cls(cs))];
    for (const dest of [file, text]) {
      const body = typeStr === ps ?
        [Buffer.from([0x2a, 0x03]), ...checked, create(fileOut), Buffer.from([0x2b]),
          init(fileOut, dest), init(ps, 'Z' + cs + out), ret] :
        [receiver, ...checked, ...(typeStr === fmt ? [Buffer.from([0x2d])] : []),
          ...(dest === text ? [create(file), Buffer.from([0x2b]), init(file, text)] : [Buffer.from([0x2b])]),
          init(typeStr, cs + (typeStr === fmt ? locale : '') + file), ret];
      method('<init>', '(' + dest + cs + (typeStr === fmt ? locale : '') + ')V', 6,
        typeStr === fmt ? 4 : 3, body, 1, true);
    }
  }
  const table = methodsInfo(data, cp.offset);
  const fieldsAt = cp.offset + 8 + data.readUInt16BE(cp.offset + 6) * 2;
  return Buffer.concat([data.slice(0, 8), u2(cp.count + constants.length), data.slice(10, cp.offset),
    ...constants, data.slice(cp.offset, fieldsAt), u2(data.readUInt16BE(fieldsAt) + fields.length),
    data.slice(fieldsAt + 2, table.countOffset), ...fields, u2(table.count + methods.length),
    data.slice(table.countOffset + 2, table.endOffset), ...methods, data.slice(table.endOffset)]);
}

/** Console's stream encoding and formatter belong to the instance. Keep the
 * retained reader, line discipline, locks and password echo restoration. */
/**
 * Keep the SDK's protocol parser, handle table and class loading callbacks.
 * Every modified call site is checked against the retained SDK before writing.
 * Equal-length substitutions keep all branch, handler and stack map offsets.
 */
function isCollectionReader(type: string): boolean {
  return type === 'Ljava/util/ArrayList;' || type === 'Ljava/util/ArrayDeque;' ||
    type === 'Ljava/util/PriorityQueue;' || type === 'Ljava/util/concurrent/CopyOnWriteArrayList;' ||
    type === 'Ljava/util/HashMap;' || type === 'Ljava/util/HashSet;' ||
    type === 'Ljava/util/Hashtable;' || type === 'Ljava/util/IdentityHashMap;';
}

function addStreamFilters(data: Buffer, type: string): Buffer {
  const names: {[index: number]: string} = {}, pool = constantPoolEnd(data, names);
  const table = methodsInfo(data, pool.offset), original = Buffer.from(data);
  const fieldTable = pool.offset + 8 + 2 * data.readUInt16BE(pool.offset + 6);
  const constants: Buffer[] = [], methods: Buffer[] = [];
  const pack = (...parts: (Buffer | number)[]) => Buffer.concat(parts.map(p =>
    typeof p === 'number' ? Buffer.from([p]) : p));
  const add = (item: Buffer) => pool.count + constants.push(item) - 1;
  const utf = (name: string) => add(utf8Constant(name));
  const cls = (name: string) => add(pack(7, u2(utf(name))));
  const op = (opcode: number, index: number) => pack(opcode, u2(index));
  const member = (tag: number, type: number, name: string, desc: string) =>
    add(pack(tag, u2(type), u2(add(pack(12, u2(utf(name)), u2(utf(desc)))))));
  const owner = data.readUInt16BE(pool.offset + 2), codeName = utf('Code');
  const constantsOnly = type === 'Ljava/io/ObjectStreamConstants;';
  const streamClass = type === 'Ljava/io/ObjectInputStream;';
  const field = constantsOnly ? 'SERIAL_FILTER_PERMISSION' : 'doppioFilterState';
  const fieldType = constantsOnly ? 'Ljava/io/SerializablePermission;' : 'Ljava/io/DoppioStreamInput;';
  const info = constantsOnly || streamClass ? pack(u2(constantsOnly ? 0x19 : 0x02), u2(utf(field)), u2(utf(fieldType)), u2(0)) : Buffer.alloc(0);
  const fieldRef = info.length ? member(9, owner, field, fieldType) : 0;

  function result(): Buffer {
    return Buffer.concat([original.slice(0, 8), u2(pool.count + constants.length), original.slice(10, pool.offset),
      ...constants, original.slice(pool.offset, fieldTable), u2(data.readUInt16BE(fieldTable) + (info.length ? 1 : 0)),
      original.slice(fieldTable + 2, table.countOffset), info, u2(table.count + methods.length),
      original.slice(table.countOffset + 2, table.endOffset), ...methods, original.slice(table.endOffset)]);
  }

  const call = (name: string, signature: string) => op(0xb7, member(10, owner, name, signature));
  function method(name: string, signature: string, stack: number, locals: number, body: Buffer,
      flags = 2, tail = pack(u2(0), u2(0))): Buffer {
    const code = pack(u2(stack), u2(locals), u4(body.length), body, tail);
    methods.push(pack(u2(flags), u2(utf(name)), u2(utf(signature)), u2(1), u2(codeName), u4(code.length), code));
    return call(name, signature);
  }


  if (!streamClass && !constantsOnly && !isCollectionReader(type)) {
    const root = type === 'Ljava/io/ObjectStreamException;', parent = data.readUInt16BE(pool.offset + 4);
    const str = 'Ljava/lang/String;', cause = 'Ljava/lang/Throwable;', both = '(' + str + cause + ')V';
    const init = (signature: string) => op(0xb7, member(10, parent, '<init>', signature));
    method('<init>', both, 3, 3, pack(0x2a, 0x2b, 0x2c, init(both), 0xb1), root ? 4 : 1);
    if (root) {
      const single = '(' + cause + ')V';
      method('<init>', single, 2, 2, pack(0x2a, 0x2b, init(single), 0xb1), 4);
    } else if (type === 'Ljava/io/InvalidClassException;') {
      method('<init>', '(' + str + str + cause + ')V', 3, 4, pack(0x2a, 0x2c, 0x2d, init(both),
        0x2a, 0x2b, op(0xb5, member(9, owner, 'classname', str)), 0xb1), 1);
    }
    return result();
  }

  const bodies: {[key: string]: number} = {};
  for (let i = 0, m = table.countOffset + 2; i < table.count; i++, m = skipMember(data, m)) {
    const key = names[data.readUInt16BE(m + 2)] + names[data.readUInt16BE(m + 4)];
    for (let n = data.readUInt16BE(m + 6), at = m + 8; n > 0; n--, at += 6 + data.readUInt32BE(at + 2)) {
      if (names[data.readUInt16BE(at)] === 'Code') bodies[key] = at + 14;
    }
  }
  function patch(key: string, pc: number, expected: number[], code: Buffer): void {
    const start = bodies[key], at = start + pc;
    if (!start || pc + expected.length > data.readUInt32BE(start - 4) || code.length > expected.length ||
        !Buffer.from(expected).equals(data.slice(at, at + expected.length))) {
      throw new Error('Unexpected SDK serialization method: ' + key + ' at ' + pc);
    }
    original.fill(0, at, at + expected.length);
    code.copy(original, at);
  }

  if (isCollectionReader(type)) {
    // The wire format carries the element count rather than the backing
    // array. Insert checks in each SDK reader before it allocates storage.
    const reader = 'Ljava/io/ObjectInputStream;', signature = '(' + reader + ')V';
    const key = 'readObject' + signature, helper = cls('java/io/DoppioCollectionInput');
    const check = (name: string, desc: string) => op(0xb8, member(10, helper, name, '(' + reader + desc));
    const bridge = (desc: string, stack: number, locals: number, body: Buffer) =>
      method('doppioCheckedStorage', '(' + reader + desc, stack, locals, body, 0x1002);
    if (type === 'Ljava/util/ArrayList;' || type === 'Ljava/util/PriorityQueue;') {
      const list = type === 'Ljava/util/ArrayList;';
      const guard = bridge(')V', 2, 2, pack(0x2b, 0x2a, op(0xb4, list ? 2 : 3),
        check(list ? 'list' : 'queue', 'I)V'), 0xb1));
      patch(key, list ? 11 : 4, [0x2b, 0xb6, 0, list ? 57 : 55, 0x57], pack(0x2a, 0x2b, guard));
    } else if (type === 'Ljava/util/ArrayDeque;' || type === 'Ljava/util/concurrent/CopyOnWriteArrayList;') {
      const deque = type === 'Ljava/util/ArrayDeque;';
      patch(key, deque ? 5 : 9, [0xb6, 0, deque ? 53 : 56], check(deque ? 'deque' : 'copyOnWrite', ')I'));
    } else if (type === 'Ljava/util/IdentityHashMap;') {
      const guard = bridge('I)V', 3, 3, pack(0x2a, 0x2b, 0x1c, op(0xb8, 17),
        check('identity', 'I)I'), op(0xb7, 8), 0xb1));
      patch(key, 40, [0x2a, 0x1c, 0xb8, 0, 17, 0xb7, 0, 8], pack(0x2a, 0x2b, 0x1c, guard));
    } else if (type === 'Ljava/util/HashMap;') {
      patch(key, 117, [0x1c, 0x86, 0x25, 0x6e, 0x0c, 0x62],
        pack(0x2b, 0x1c, 0x25, check('map', 'IF)F')));
    } else if (type === 'Ljava/util/HashSet;') {
      patch(key, 124, [0x15, 4, 0x86, 0x0c, 0x25, 0x6e, 0x12, 51, 0xb8, 0, 52, 0x6a, 0x12, 53, 0xb8, 0, 52, 0x8b],
        pack(0x25, op(0xb8, member(10, helper, 'bound', '(F)F')), 0x46,
          0x2b, 0x15, 4, 0x25, check('set', 'IF)I')));
    } else if (type === 'Ljava/util/Hashtable;') {
      const size = member(10, helper, 'table', '(Ljava/util/Hashtable;' + reader + 'IIF)I');
      const guard = bridge('II)I', 5, 4, pack(0x2a, 0x2b, 0x1c, 0x1d, 0x2a, op(0xb4, 18), op(0xb8, size),
        0x3d, 0x2a, 0x1c, op(0xbd, 19), op(0xb5, 3), 0x1c, 0xac));
      patch(key, 60, [0x2a, 0x15, 4, 0xbd, 0, 19, 0xb5, 0, 3],
        pack(0x2a, 0x2b, 0x1c, 0x1d, guard, 0x36, 4));
    }
    original.writeUInt16BE(Math.max(4, original.readUInt16BE(bodies[key] - 8)), bodies[key] - 8);
    return result();
  }

  if (constantsOnly) {
    const start = bodies['<clinit>()V'];
    if (!start || data.readUInt32BE(start - 4) !== 25 || data[start + 24] !== 0xb1)
      throw new Error('Unexpected ObjectStreamConstants initializer');
    const name = add(op(8, utf('serialFilter')));
    const init = pack(data.slice(start, start + 24), op(0xbb, cls('java/io/SerializablePermission')),
      0x59, op(0x13, name), op(0xb7, 3), op(0xb3, fieldRef), 0xb1);
    const output = result();
    return replaceMethodCode(output, constantPoolEnd(output).offset, '<clinit>', '()V', codeName, 3, 0, init);
  }

  const state = cls('java/io/DoppioStreamInput'), filter = 'Ljava/io/ObjectInputFilter;';
  const stream = 'Ljava/io/ObjectInputStream;', input = 'Ljava/io/InputStream;';
  const descriptor = 'Ljava/io/ObjectStreamClass;', obj = 'Ljava/lang/Object;';
  const handle = '(Z)' + obj, desc = '(Z)' + descriptor;
  const get = pack(0x2a, op(0xb4, fieldRef)), depth = pack(0x2a, op(0xb4, 28));
  const invoke = (name: string, signature: string) => op(0xb6, member(10, state, name, signature));
  method('getObjectInputFilter', '()' + filter, 1, 1, pack(get, invoke('get', '()' + filter), 0xb0), 0x11);
  method('setObjectInputFilter', '(' + filter + ')V', 2, 2,
    pack(get, 0x2b, invoke('set', '(' + filter + ')V'), 0xb1), 0x11);

  // Both constructors consume the process factory, including override mode.
  const create = pack(0x2a, op(0xbb, state), 0x59, 0x2b, op(0xb7, member(10, state, '<init>', '(' + input + ')V')),
    op(0xb5, fieldRef));
  const wrap = method('doppioWrap', '(' + input + ')' + input, 4, 2,
    pack(0x2a, op(0xb7, 11), create, get, 0xb0));
  patch('<init>(' + input + ')V', 9, [0x2a, 3, 0xb5, 0, 4, 0x2a, 0xb7, 0, 11], pack(0x2a, 0x2b, wrap, 0x4c));
  const override = method('doppioOverride', '(' + input + ')V', 4, 2, pack(create, 0xb1));
  patch('<init>()V', 9, [0x2a, 3, 0xb5, 0, 4], pack(0x2a, 1, override));

  const enter = method('doppioEnter', '(I)V', 2, 2,
    pack(0x2a, 0x1b, op(0xb5, 28), get, invoke('enter', '()V'), 0xb1));
  patch('readObject0' + handle, 94, [0xb5, 0, 28], enter);
  const reference = method('doppioHandle', handle, 3, 2,
    pack(0x2a, 0x1b, op(0xb7, 119), get, depth, invoke('handle', '(I)V'), 0xb0));
  patch('readObject0' + handle, 202, [0xb7, 0, 119], reference);
  patch('readTypeString()Ljava/lang/String;', 73, [0xb7, 0, 119], reference);
  patch('readClassDesc' + desc, 62, [0xb7, 0, 119], reference);

  for (const proxy of [true, false]) {
    const type = proxy ? '[Ljava/lang/String;' : descriptor;
    const name = proxy ? 'proxy' : 'resolve';
    const check = method('doppio' + name, '(' + type + ')Ljava/lang/Class;', 4, 2,
      pack(get, 0x2a, 0x2b, depth, invoke(name, '(' + stream + type + 'I)Ljava/lang/Class;'), 0xb0));
    patch((proxy ? 'readProxyDesc' : 'readNonProxyDesc') + desc, proxy ? 114 : 108,
      [0xb6, 0, proxy ? 158 : 174], check);
  }

  // Reading a superclass descriptor adds one reference and a temporary
  // depth level. A catch-all handler restores that level on every exit.
  const begin = pack(get, invoke('enterParent', '()V'));
  const nested = pack(0x2a, 0x1b, op(0xb7, 121));
  const end = pack(get, invoke('exitParent', '()V'));
  const handler = begin.length + nested.length + end.length + 1;
  const frame = pack(u2(1), 64 + handler, stackMapObject(cls('java/lang/Throwable')));
  const parent = method('doppioParent', desc, 2, 2,
    pack(begin, nested, end, 0xb0, end, 0xbf), 2,
    pack(u2(1), u2(begin.length), u2(begin.length + nested.length), u2(handler), u2(0),
      u2(1), u2(utf('StackMapTable')), u4(frame.length), frame));
  patch('readProxyDesc' + desc, 190, [0xb7, 0, 121], parent);
  patch('readNonProxyDesc' + desc, 163, [0xb7, 0, 121], parent);

  // Once initNonProxy has linked the descriptor, find its first resolved
  // stream ancestor before finishing the handle. The --release 9 compiler
  // omits package-private ObjectStreamClass.getSuperDesc from its API view.
  const osc = cls('java/io/ObjectStreamClass');
  const superDesc = op(0xb6, member(10, osc, 'getSuperDesc', '()' + descriptor));
  const forClass = op(0xb6, member(10, osc, 'forClass', '()Ljava/lang/Class;'));
  // Keep the resolved class in local 3. Skip the walk for unresolved
  // descriptors and unfiltered streams. Advance local 1 until we reach
  // either a resolved ancestor or the end of the incoming chain.
  const inspect = pack(get, 0x2d, 0x2b, depth,
    invoke('localParents', '(Ljava/lang/Class;' + descriptor + 'I)V'));
  const walk = pack(0x2b, superDesc, 0x4c, 0x2b, 0xc6, u2(10), 0x2b, forClass, 0xc6, u2(0xfff3));
  const skip = walk.length + inspect.length + 3;
  const setup = pack(0x2b, forClass, 0x4e, 0x2d, 0xc6, u2(skip + 10),
    get, invoke('get', '()' + filter), 0xc6, u2(skip));
  const frames = pack(u2(3), 252, u2(setup.length), stackMapObject(cls('java/lang/Class')),
    walk.length - 1, inspect.length - 1);
  const finish = method('doppioFinishDescriptor', '(' + descriptor + 'I)V', 4, 4,
    pack(setup, walk, inspect, 0x2a, op(0xb4, 7), 0x1c, op(0xb6, 155), 0xb1), 2,
    pack(u2(0), u2(1), u2(utf('StackMapTable')), u4(frames.length), frames));
  patch('readNonProxyDesc' + desc, 169, [0x2a, 0xb4, 0, 7, 0x1d, 0xb6, 0, 155],
    pack(0x2a, 0x2c, 0x1d, finish));

  const array = method('doppioArrayLength', '(' + descriptor + ')I', 4, 2,
    pack(get, 0x2b, 0x2a, op(0xb4, 6), op(0xb6, 87), depth, invoke('array', '(' + descriptor + 'II)I'), 0xac));
  patch('readArray' + handle, 26, [0x2a, 0xb4, 0, 6, 0xb6, 0, 87], pack(0x2a, 0x2c, array));

  // Both readResolve and stream substitution must validate replacements
  // before the handle table makes them observable through later references.
  const replacement = method('doppioReplace', '(' + obj + ')V', 3, 2,
    pack(get, 0x2b, depth, invoke('replacement', '(' + obj + 'I)V'),
      0x2a, op(0xb4, 7), 0x2a, op(0xb4, 8), 0x2b, op(0xb6, 137), 0xb1));
  const handles = [0x2a, 0xb4, 0, 7, 0x2a, 0xb4, 0, 8];
  patch('checkResolve(' + obj + ')' + obj, 34, [...handles, 0x2c, 0xb6, 0, 137], pack(0x2a, 0x2c, replacement));
  patch('readOrdinaryObject' + handle, 258, [...handles, 0x19, 6, 0x59, 0x3a, 4, 0xb6, 0, 137],
    pack(0x2a, 0x19, 6, 0x59, 0x3a, 4, replacement));
  return result();
}

function addConsoleOverlays(data: Buffer): Buffer {
  const names: {[index: number]: string} = {}, pool = constantPoolEnd(data, names);
  const table = methodsInfo(data, pool.offset), original = Buffer.from(data);
  const constants: Buffer[] = [], methods: Buffer[] = [];
  const add = (value: Buffer) => pool.count + constants.push(value) - 1;
  const utf = (value: string) => add(utf8Constant(value));
  const ref = (tag: number, ...indices: number[]) => add(Buffer.concat([Buffer.from([tag]), ...indices.map(u2)]));
  const cls = (name: string) => ref(7, utf(name));
  const member = (tag: number, owner: number, name: string, descriptor: string) =>
    ref(tag, owner, ref(12, utf(name), utf(descriptor)));
  const op = (opcode: number, operand: number) => Buffer.concat([Buffer.from([opcode]), u2(operand)]);
  const owner = data.readUInt16BE(pool.offset + 2), codeName = utf('Code');
  const formatter = cls('java/util/Formatter'), charset = 'Ljava/nio/charset/Charset;';
  const args = 'Ljava/lang/String;[Ljava/lang/Object;', localized = '(Ljava/util/Locale;' + args + ')';
  const self = 'Ljava/io/Console;', text = 'Ljava/lang/String;';

  // The JDK 21 and 25 class is extensible within java.io. Its constructor
  // remains inaccessible to application subclasses.
  original.writeUInt16BE(data.readUInt16BE(pool.offset) & ~0x10, pool.offset);
  for (let n = 0, at = table.countOffset + 2; n < table.count; n++, at = skipMember(data, at)) {
    if (names[data.readUInt16BE(at + 2)] === '<init>' && names[data.readUInt16BE(at + 4)] === '()V') {
      original.writeUInt16BE(data.readUInt16BE(at) & ~0x02, at);
    }
  }

  function method(name: string, descriptor: string, stack: number, ...instructions: Buffer[]): void {
    const code = Buffer.concat(instructions), varargs = descriptor.startsWith(localized);
    methods.push(Buffer.concat([u2(varargs ? 0x81 : 1), u2(utf(name)), u2(utf(descriptor)), u2(1),
      u2(codeName), u4(12 + code.length), u2(stack), u2(varargs ? 4 : 1), u4(code.length), code, u2(0), u2(0)]));
  }

  method('charset', '()' + charset, 1, Buffer.from([0x2a]), op(0xb4, member(9, owner, 'cs', charset)), Buffer.from([0xb0]));
  method('isTerminal', '()Z', 1, op(0xb8, member(10, owner, 'istty', '()Z')), Buffer.from([0xac]));
  const parameters = Buffer.from([0x2b, 0x2c, 0x2d]); // locale, format, arguments
  method('format', localized + self, 4, Buffer.from([0x2a]),
    op(0xb4, member(9, owner, 'formatter', 'Ljava/util/Formatter;')), parameters,
    op(0xb6, member(10, formatter, 'format', localized + 'Ljava/util/Formatter;')),
    op(0xb6, member(10, formatter, 'flush', '()V')), Buffer.from([0x2a, 0xb0]));
  method('printf', localized + self, 4, Buffer.from([0x2a]), parameters,
    op(0xb6, member(10, owner, 'format', localized + self)), Buffer.from([0xb0]));

  // Pass the expanded prompt as one literal argument, so percent signs in
  // either the prompt or a user value cannot be interpreted a second time.
  const prompt = ref(8, utf('%s')), object = cls('java/lang/Object');
  const format = member(10, cls('java/lang/String'), 'format', localized + text);
  for (const name of ['readLine', 'readPassword']) {
    const result = name === 'readLine' ? text : '[C';
    method(name, localized + result, 8, Buffer.from([0x2a]), op(0x13, prompt),
      Buffer.from([0x04]), op(0xbd, object), Buffer.from([0x59, 0x03]), parameters,
      op(0xb8, format), Buffer.from([0x53]), op(0xb6, member(10, owner, name, '(' + args + ')' + result)),
      Buffer.from([0xb0]));
  }
  return Buffer.concat([original.slice(0, 8), u2(pool.count + constants.length), original.slice(10, pool.offset),
    ...constants, original.slice(pool.offset, table.countOffset), u2(table.count + methods.length),
    original.slice(table.countOffset + 2, table.endOffset), ...methods, original.slice(table.endOffset)]);
}

function becameFinalAfter21(type: string): boolean {
  return type === 'Ljava/lang/constant/DynamicCallSiteDesc;' || type === 'Ljava/lang/module/ModuleDescriptor;' ||
    type === 'Ljava/lang/runtime/ObjectMethods;' || type === 'Ljava/lang/runtime/SwitchBootstraps;' ||
    type === 'Ljava/security/DrbgParameters;';
}

export function applyModernBootstrapOverlays(typeStr: string, data: Buffer, unicodeRelease = 25,
    javaRelease = 25): Buffer {
  if (/^L(?:java\/(?:net|nio)\/|javax\/net\/ssl\/|sun\/nio\/ch\/(?:DefaultAsynchronousChannelProvider|FileChannelImpl|SelectorProviderImpl|EPollSelectorProvider|PollSelectorProvider);)/.test(typeStr)) {
    data = applyNetworkOverlays(typeStr, data);
  }
  // The implementations have private constructors on both releases.
  // Their classes became final after 21. Leave the shared input intact.
  if (javaRelease === 21 && becameFinalAfter21(typeStr)) {
    const offset = constantPoolEnd(data).offset;
    data = Buffer.from(data);
    data.writeUInt16BE(data.readUInt16BE(offset) & ~0x0010, offset);
  }
  if (typeStr === 'Ljava/lang/Character$UnicodeBlock;' || typeStr === 'Ljava/lang/Character$UnicodeScript;') {
    return addUnicodeSubset(data, typeStr, unicodeRelease);
  }
  if (typeStr === 'Ljava/lang/Thread;') {
    data = addStaticNoopModernOverlay(data, 'onSpinWait', '()V', 0,
      'Ljdk/internal/vm/annotation/IntrinsicCandidate;');
  }
  if (typeStr === 'Ljava/awt/Component$1;') data = addSoftwareCutout(data);
  if (isTextUI(typeStr) || typeStr === 'Ljavax/swing/JComponent;' ||
      typeStr === 'Ljava/awt/Component;' || typeStr === 'Ljavax/swing/Action;' ||
      typeStr === 'Ljava/lang/Thread;' || typeStr === 'Ljava/util/concurrent/Executors;' ||
      typeStr === 'Ljava/util/Collections;' || typeStr === 'Ljava/util/LinkedList;' ||
      typeStr === 'Ljava/util/LinkedHashMap;' || typeStr === 'Ljava/util/LinkedHashSet;' ||
      typeStr === 'Ljava/util/concurrent/ExecutorService;' || hasJdbcDefaults(typeStr) || hasXmlDefaults(typeStr)) {
    data = addLibraryOverlays(data, typeStr);
  }
  if (typeStr === 'Ljava/lang/ref/Reference;') {
    data = addStaticNoopModernOverlay(data, 'reachabilityFence', '(Ljava/lang/Object;)V', 1,
      'Ljdk/internal/vm/annotation/ForceInline;');
    data = addReferenceIdentityOverlay(data);
  }
  if (typeStr === 'Ljava/lang/Class;') {
    data = addJavaLangClassModernOverlays(data);
  }
  if (typeStr === 'Ljava/util/ServiceLoader;') {
    data = addBootstrapNative(data, 'load', '(Ljava/lang/ModuleLayer;Ljava/lang/Class;)Ljava/util/ServiceLoader;',
      '<S:Ljava/lang/Object;>(Ljava/lang/ModuleLayer;Ljava/lang/Class<TS;>;)Ljava/util/ServiceLoader<TS;>;');
    data = addLibraryOverlays(data, typeStr);
  }
  if (typeStr === 'Lsun/util/locale/BaseLocale;') data = modernLocaleLanguage(data);
  if (typeStr === 'Ljava/util/Locale;') data = addLibraryOverlays(updateLocaleCountries(data), typeStr);
  if (typeStr === 'Ljava/util/Locale;' || typeStr === 'Ljava/util/Locale$IsoCountryCode;') {
    data = addNestedTypeMetadata(data, 'java/util/Locale', 'IsoCountryCode', 0x4409);
  }
  if (typeStr === 'Ljava/util/ServiceLoader;' || typeStr === 'Ljava/util/ServiceLoader$Provider;') {
    data = addNestedTypeMetadata(data, 'java/util/ServiceLoader', 'Provider', 0x0609);
  }
  if (typeStr === 'Ljava/lang/reflect/Executable;') {
    data = addJavaLangReflectExecutableReceiverModernOverlays(data, false);
  }
  if (typeStr === 'Ljava/lang/reflect/Constructor;') {
    data = addJavaLangReflectExecutableReceiverModernOverlays(data, true);
  }
  if (typeStr === 'Ljava/lang/reflect/AccessibleObject;') {
    data = addJavaLangReflectAccessibleObjectModernOverlays(data);
  }
  if ((typeStr.indexOf('Ljava/lang/reflect/Annotated') === 0 &&
      typeStr !== 'Ljava/lang/reflect/AnnotatedElement;') ||
      typeStr.indexOf('Lsun/reflect/annotation/AnnotatedTypeFactory$Annotated') === 0) {
    data = addAnnotatedOwnerTypeModernOverlay(data, typeStr);
  }
  if (typeStr === 'Lsun/reflect/annotation/AnnotatedTypeFactory$AnnotatedWildcardTypeImpl;') {
    data = addAnnotatedWildcardBoundsModernOverlay(data);
  }
  if (typeStr === 'Lsun/reflect/annotation/TypeAnnotation$LocationInfo;') {
    data = addTypeAnnotationLocationInfoModernOverlay(data);
  }
  if (typeStr === 'Lsun/reflect/annotation/AnnotatedTypeFactory;') {
    data = addAnnotatedTypeFactoryNestingModernOverlay(data);
  }
  if (typeStr === 'Lsun/reflect/generics/reflectiveObjects/ParameterizedTypeImpl;') {
    data = addParameterizedTypeImplModernOverlay(data);
  }
  if (typeStr === 'Ljava/lang/ClassLoader;') {
    data = addJavaLangClassLoaderModernOverlays(data);
    data = addJavaLangClassLoaderPackageModernOverlays(data);
  }
  if (isLoaderApi(typeStr)) data = addLibraryOverlays(addLoaderNameField(data), typeStr);
  if (typeStr === 'Ljava/lang/System;') {
    data = addJavaLangSystemModernOverlays(data);
  }
  if (typeStr === 'Ljava/lang/System;' || typeStr === 'Ljava/lang/System$Logger;') {
    data = addNestedTypeMetadata(data, 'java/lang/System', 'Logger', 0x0609);
  }
  if (typeStr === 'Ljava/lang/System;' || typeStr === 'Ljava/lang/System$LoggerFinder;') {
    data = addNestedTypeMetadata(data, 'java/lang/System', 'LoggerFinder', 0x0409);
  }
  if (typeStr === 'Ljava/lang/Runtime;') {
    data = addJavaLangRuntimeModernOverlays(data);
  }
  if (typeStr === 'Ljava/lang/Character;') {
    data = addTextOverlays(addJavaLangCharacterModernOverlays(data), false);
  }
  if (typeStr === 'Ljava/lang/Math;' || typeStr === 'Ljava/lang/StrictMath;') {
    data = addJavaLangMathModernOverlays(data);
  }
  if (typeStr === 'Ljava/lang/AbstractStringBuilder;' ||
      typeStr === 'Ljava/lang/StringBuilder;' || typeStr === 'Ljava/lang/StringBuffer;') {
    data = addJavaLangStringBuilderModernOverlays(data, typeStr);
  }
  if (typeStr === 'Ljava/lang/String;' || typeStr === 'Ljava/util/regex/Pattern;') {
    data = addSplitWithDelimitersModernOverlay(data, typeStr);
  }
  if (typeStr === 'Ljava/lang/String;') {
    data = addTextOverlays(addJavaLangStringIndexOfRangeOverlays(data), true);
  }
  if (typeStr === 'Ljava/util/concurrent/TimeUnit;') {
    data = makeTimeUnitConcrete(addJavaUtilConcurrentTimeUnitModernOverlays(data));
  }
  if (typeStr === 'Ljava/time/Duration;') {
    data = addJavaTimeDurationModernOverlays(data);
  }
  if (typeStr === 'Ljava/lang/invoke/MethodHandles;') {
    data = addJavaLangInvokeMethodHandlesModernOverlays(data);
    data = addJavaLangInvokeFilterArgumentsModernOverlay(data);
    data = addJavaLangInvokeVarHandleModernOverlays(data, false);
    data = addJavaLangInvokeHiddenClassOverlays(data, false);
  }
  if (typeStr === 'Ljava/lang/invoke/MethodHandle;') {
    data = addJavaLangInvokeMethodHandleModernOverlays(data);
    data = addJavaLangInvokeNominalOverlays(data, false);
  }
  if (typeStr === 'Ljava/lang/invoke/MethodType;') data = addJavaLangInvokeNominalOverlays(data, true);
  if (typeStr === 'Ljava/lang/invoke/MethodHandleImpl;') {
    data = addJavaLangInvokeSpreadArgumentModernOverlay(data);
  }
  if (typeStr === 'Ljava/lang/invoke/MethodHandles$Lookup;') {
    data = addJavaLangInvokeMethodHandlesLookupModernOverlays(data);
    data = addJavaLangInvokeVarHandleModernOverlays(data, true);
    data = addJavaLangInvokeHiddenClassOverlays(data, true);
    data = addNestedTypeMetadata(data, 'java/lang/invoke/MethodHandles$Lookup', 'ClassOption', 0x4019);
    data = addHiddenUnreflectSetterOverlay(data);
  }
  if (typeStr === 'Ljava/lang/invoke/MethodHandles$Lookup$ClassOption;') data = addNestedTypeMetadata(data, 'java/lang/invoke/MethodHandles$Lookup', 'ClassOption', 0x4019);
  if (typeStr === 'Ljava/lang/reflect/Field;') data = addHiddenFinalFieldWriteOverlays(data);
  if (typeStr === 'Ljava/nio/MappedByteBuffer;') {
    data = addJavaNioMappedByteBufferModernOverlays(data);
  }
  const numeric = /^Ljava\/lang\/(Math|StrictMath|Character|Float|Double);$/.exec(typeStr);
  if (numeric) data = addNumberFields(data, numeric[1]);
  if (typeStr === 'Ljava/util/regex/Pattern;' || typeStr === 'Ljava/util/regex/Matcher;') {
    data = prepareRegexOverlay(data, typeStr === 'Ljava/util/regex/Matcher;');
  }
  if (typeStr === 'Ljava/time/chrono/JapaneseEra;') data = addJapaneseEra(data, false);
  if (typeStr === 'Lsun/util/calendar/LocalGregorianCalendar;') data = addJapaneseEra(data, true);
  if (typeStr === 'Ljava/time/LocalDate;') data = addLocalDateEpoch(data);
  if (isCollectionReader(typeStr) || typeStr === 'Ljava/io/ObjectInputStream;' || typeStr === 'Ljava/io/ObjectStreamConstants;' ||
      typeStr === 'Ljava/io/InvalidClassException;' || typeStr === 'Ljava/io/InvalidObjectException;' ||
      typeStr === 'Ljava/io/ObjectStreamException;') data = addStreamFilters(data, typeStr);
  if (typeStr === 'Ljava/io/ByteArrayOutputStream;' || typeStr === 'Ljava/io/PrintStream;' ||
      typeStr === 'Ljava/io/OutputStreamWriter;' || typeStr === 'Ljava/io/PrintWriter;' ||
      typeStr === 'Ljava/util/Formatter;' || typeStr === 'Lsun/nio/cs/StreamEncoder;') {
    data = addOutputOverlays(data, typeStr);
  }
  if (typeStr === 'Ljava/io/Console;') data = addConsoleOverlays(data);
  data = addLibraryDelegates(data, typeStr);
  data = applyUtilityOverlays(typeStr, data);
  // Keep this last so pre-existing String overlay CP operands do not change.
  if (typeStr === 'Ljava/lang/Integer;' || typeStr === 'Ljava/lang/Long;' ||
      typeStr === 'Ljava/lang/Float;' || typeStr === 'Ljava/lang/Double;' ||
      typeStr === 'Ljava/lang/String;') {
    data = addNominalConstantDescOverlay(addValueConstable(data, typeStr, true), typeStr);
  } else if (typeStr === 'Ljava/lang/Boolean;' || typeStr === 'Ljava/lang/Byte;' || typeStr === 'Ljava/lang/Short;' ||
      typeStr === 'Ljava/lang/Character;' || typeStr === 'Ljava/lang/Enum;') {
    data = addValueConstable(data, typeStr, false);
  }
  if (typeStr === 'Ljava/lang/Enum;' || typeStr === 'Ljava/lang/Enum$EnumDesc;') {
    data = addNestedTypeMetadata(data, 'java/lang/Enum', 'EnumDesc', 0x19);
  }
  if (typeStr === 'Ljava/lang/Class;') {
    data = addHiddenCanonicalNameOverlay(data);
    data = addBootstrapNative(data, 'forName', '(Ljava/lang/Module;Ljava/lang/String;)Ljava/lang/Class;',
      '(Ljava/lang/Module;Ljava/lang/String;)Ljava/lang/Class<*>;');
  }
  if (typeStr === 'Ljava/lang/Runtime;' || typeStr === 'Ljava/lang/Runtime$Version;') {
    data = addNestedTypeMetadata(data, 'java/lang/Runtime', 'Version', 0x0019);
  }
  if (typeStr === 'Ljava/lang/Thread;' || typeStr === 'Ljava/lang/Thread$Builder;') {
    data = addNestedTypeMetadata(data, 'java/lang/Thread', 'Builder', 0x0609);
  }
  if (typeStr === 'Ljava/text/NumberFormat;' || typeStr === 'Ljava/text/NumberFormat$Style;') {
    data = addNestedTypeMetadata(data, 'java/text/NumberFormat', 'Style', 0x4019);
  }
  if (hasAccessFlags(typeStr)) data = addLibraryOverlays(data, typeStr, javaRelease);
  data = patchPlatform(typeStr, data, javaRelease, {u2, u4, utf8Constant, constantPoolEnd, skipMember});
  return applyDesktopOverlays(typeStr, data, javaRelease, constantPoolEnd, skipMember);
}

export type ClassDerivationPath = Set<ReferenceClassData<JVMTypes.java_lang_Object>>;

interface ClassDefinitionRequest {
  thread: JVMThread;
  candidate: ReferenceClassData<JVMTypes.java_lang_Object>;
  callback: (cls: ReferenceClassData<JVMTypes.java_lang_Object>) => void;
  prepare?: (candidate: ReferenceClassData<JVMTypes.java_lang_Object>) => void;
  ancestry: ClassDerivationPath;
}

interface PendingClassDefinition {
  request: ClassDefinitionRequest;
  definitions: ClassDefinitionRequest[];
  loads: {thread: JVMThread; callback: (cls: ClassData) => void}[];
}

// Only actual Java loader invocation frames carry this context. Inferring it
// from a thread id would mistake unrelated metadata waiters for derivation
// cycles. A popped frame cannot leak ancestry into a subsequent invocation.
var definitionContexts = new WeakMap<object, ClassDerivationPath>();
function definitionAncestry(thread: JVMThread): ClassDerivationPath {
  var stack: object[] = thread === null ? [] : (<any> thread).stack || [];
  for (var i = stack.length - 1; i >= 0; i--) {
    var context = definitionContexts.get(stack[i]);
    if (context) return context;
  }
  return new Set();
}

/**
 * Base classloader class. Contains common class resolution and instantiation
 * logic.
 */
export abstract class ClassLoader {
  /**
   * Stores loaded *reference* and *array* classes.
   */
  private loadedClasses: { [typeStr: string]: ClassData } = {};
  /** Candidates are not part of the initiating-loader namespace until every
   * direct-supertype admission check has succeeded. */
  private pendingDefinitions: { [typeStr: string]: PendingClassDefinition } = {};
  private hiddenArrays = new WeakMap<ClassData, ArrayClassData<any>>();
  /** STRONG retains the VM identity, but does not make its name discoverable.
   * Weak unloading/GC behavior is outside this interpreter's compatibility gate. */
  private strongHiddenClasses: ReferenceClassData<JVMTypes.java_lang_Object>[] = [];
  /**
   * Stores callbacks that are waiting for another thread to finish loading
   * the specified class.
   */
  private loadClassLocks: ClassLocks = new ClassLocks();

  /**
   * @param bootstrap The JVM's bootstrap classloader. ClassLoaders use it
   *   to retrieve primitive types.
   */
  constructor(public bootstrap: BootstrapClassLoader) { }

  /**
   * Retrieve a listing of classes that are loaded in this class loader.
   */
  public getLoadedClassNames(): string[] {
    return Object.keys(this.loadedClasses);
  }

  /**
   * Adds the specified class to the classloader. As opposed to defineClass,
   * which defines a new class from bytes with the classloader.
   *
   * What's the difference?
   * * Classes created with defineClass are defined by this classloader.
   * * Classes added with addClass may have been defined by a different
   *   classloader. This happens when a custom class loader's loadClass
   *   function proxies classloading to a different classloader.
   *
   * @param typeStr The type string of the class.
   * @param classData The class data object representing the class.
   */
  public addClass(typeStr: string, classData: ClassData): void {
    // If the class is already added, ensure it is the same class we are adding again.
    assert(this.loadedClasses[typeStr] != null ? this.loadedClasses[typeStr] === classData : true);
    // Guest publication paths check this inside their exception boundary first.
    // Trusted primitive/array and direct setup paths must also retain records.
    var violation = getLoadingConstraints(this).record(this, classData);
    assert(violation === null, 'Unchecked initiating-loader constraint violation: ' + typeStr);
    this.loadedClasses[typeStr] = classData;
  }

  protected recordInitiation(thread: JVMThread, cls: ClassData): boolean {
    var violation = getLoadingConstraints(this).record(this, cls);
    if (violation === null) return true;
    this.definitionError(thread, 'Ljava/lang/LinkageError;',
      'Loading constraint violation for ' + ext_classname(violation.name));
    return false;
  }

  /**
   * No-frills. Get the class if it's defined in the class loader, no matter
   * what shape it is in.
   *
   * Should only be used internally by ClassLoader subclasses.
   */
  protected getClass(typeStr: string): ClassData {
    return this.loadedClasses[typeStr];
  }

  /**
   * Defines a new class with the class loader from an array of bytes.
   * @param thread The thread that is currently in control when this class is
   *   being defined. An exception may be thrown if there is an issue parsing
   *   the class file.
   * @param typeStr The type string of the class (e.g. "Ljava/lang/Object;")
   * @param data The data associated with the class as a binary blob.
   * @param protectionDomain The protection domain for the class (can be NULL).
   * @return The defined class, or null if there was an issue.
   */
  public defineClass<T extends JVMTypes.java_lang_Object>(thread: JVMThread, typeStr: string | null, data: Buffer,
      protectionDomain: JVMTypes.java_security_ProtectionDomain, cb: (cls: ReferenceClassData<T>) => void,
      prepare?: (candidate: ReferenceClassData<T>) => void, ancestry?: ClassDerivationPath): void {
    var candidate: ReferenceClassData<T>;
    try {
      candidate = new ReferenceClassData<T>(data, protectionDomain, this);
    } catch (e) {
      this.definitionError(thread, e instanceof ClassFileVersionError ?
        'Ljava/lang/UnsupportedClassVersionError;' : 'Ljava/lang/ClassFormatError;', e && e.message ? e.message : String(e));
      cb(null);
      return;
    }
    if ((candidate.accessFlags.getRawByte() & 0x8000) !== 0) {
      this.definitionError(thread, 'Ljava/lang/NoClassDefFoundError;', 'A module descriptor does not define a class');
      cb(null);
      return;
    }
    if (typeStr !== null && typeStr !== candidate.getInternalName()) {
      this.definitionError(thread, 'Ljava/lang/NoClassDefFoundError;',
        ext_classname(typeStr) + ' (wrong name: ' + candidate.getExternalName() + ')');
      cb(null);
      return;
    }
    this.deriveClass({thread, candidate, callback: cb, prepare,
      ancestry: new Set(ancestry || definitionAncestry(thread))});
  }

  /** Lookup has already parsed and checked its package before deriving this
   * exact candidate. Later verification failure does not undo its definition. */
  public defineParsedClass<T extends JVMTypes.java_lang_Object>(thread: JVMThread, candidate: ReferenceClassData<T>,
      cb: (cls: ReferenceClassData<T>) => void, ancestry?: ClassDerivationPath): void {
    if (candidate.getLoader() !== this) throw new Error('Definition candidate belongs to another loader');
    this.deriveClass({thread, candidate, callback: cb, ancestry: new Set(ancestry || definitionAncestry(thread))});
  }

  /** Hidden derivation verifies the actual candidate without reserving,
   * publishing, initiating or applying a loading constraint to its name. */
  public defineHiddenParsedClass<T extends JVMTypes.java_lang_Object>(thread: JVMThread, candidate: ReferenceClassData<T>,
      cb: (cls: ReferenceClassData<T>) => void): void {
    if (candidate.getLoader() !== this || !candidate.isHidden()) throw new Error('Invalid hidden definition candidate');
    var ancestry = new Set(definitionAncestry(thread)), path = new Set(ancestry);
    path.add(candidate);
    asyncForEach(candidate.getInterfaceClassReferences(), (ref, next) => {
      if (ref.cls !== null) next();
      else this.loadClass(thread, ref.name, loaded => next(loaded === null ? true : undefined), false, path);
    }, failure => {
      if (failure) { cb(null); return; }
      candidate.resolveHierarchy(thread, hierarchy => {
        if (hierarchy === null) { cb(null); return; }
        candidate.resolve(thread, linked => {
          if (linked !== null && candidate.isStrongHidden()) this.strongHiddenClasses.push(candidate);
          cb(linked === null ? null : candidate);
        }, false);
      }, false, ancestry);
    });
  }

  /** Array creation requires an already held component identity. Invalid
   * hidden descriptors never become a loader lookup or a public namespace key. */
  public getHiddenArrayClass<T>(component: ClassData): ArrayClassData<T> {
    if (component.getLoader() !== this || !(component instanceof ReferenceClassData ? component.isHidden() :
        component instanceof ArrayClassData && component.hasHiddenComponent())) {
      throw new Error('Hidden array requires an exact hidden component');
    }
    var array = this.hiddenArrays.get(component);
    if (array === undefined) {
      array = new ArrayClassData<any>(component.getInternalName(), this, component);
      this.hiddenArrays.set(component, array);
    }
    return array;
  }

  protected definitionError(thread: JVMThread, name: string, message: string): void {
    if (thread === null) error('JVM bootstrap definition failed: ' + name + ': ' + message);
    else thread.throwNewException(name, message);
  }

  private deriveClass(request: ClassDefinitionRequest): void {
    var candidate = request.candidate, name = candidate.getInternalName(), pending = this.pendingDefinitions[name];
    if (this.getClass(name) != null) {
      this.definitionError(request.thread, 'Ljava/lang/LinkageError;', 'Duplicate class definition: ' + candidate.getExternalName());
      request.callback(null);
      return;
    }
    if (pending) {
      if (request.ancestry.has(pending.request.candidate)) {
        this.definitionError(request.thread, 'Ljava/lang/ClassCircularityError;', candidate.getExternalName());
        request.callback(null);
      } else pending.definitions.push(request);
      return;
    }
    pending = this.pendingDefinitions[name] = {request, definitions: [], loads: []};
    var complete = (failure: JVMTypes.java_lang_Throwable, result: ReferenceClassData<JVMTypes.java_lang_Object>) => {
      // No failure (including a later loadClass/verification failure) may remove
      // an already published identity. Only this reservation is being retired.
      delete this.pendingDefinitions[name];
      if (result !== null) this.addClass(name, result);
      var notified = new Set<JVMThread>();
      if (failure !== null && request.thread !== null) {
        notified.add(request.thread);
        request.thread.throwException(failure);
      }
      request.callback(result);
      pending.loads.forEach(waiter => {
        if (result === null && waiter.thread !== null && !notified.has(waiter.thread)) {
          notified.add(waiter.thread);
          if (failure !== null) waiter.thread.throwException(failure);
          else this.definitionError(waiter.thread, 'Ljava/lang/NoClassDefFoundError;', candidate.getExternalName());
        }
        waiter.callback(result);
      });
      // These are distinct define requests, not loads sharing the first result.
      // A losing request checks the published identity or tries its own bytes.
      if (pending.definitions.length !== 0) setImmediate(() => {
        pending.definitions.forEach(next => this.deriveClass(next));
      });
    };
    var admit = (done: (cls: ReferenceClassData<JVMTypes.java_lang_Object>) => void) => {
      if (request.prepare) {
        try { request.prepare(candidate); }
        catch (failure) {
          this.definitionError(request.thread, 'Ljava/lang/ClassFormatError;',
            failure && failure.message ? failure.message : String(failure));
          done(null);
          return;
        }
      }
      // OpenJDK parses/loads direct interface metadata before fetching the
      // superclass. Preserve that observable Java loader order without
      // publishing CP resolution or changing superclass-first admission.
      // The candidate stays private and must participate in cycle detection
      // even during this anticipatory metadata load.
      var path = new Set(request.ancestry);
      path.add(candidate);
      asyncForEach(candidate.getInterfaceClassReferences(), (ref, next) => {
        if (ref.cls !== null) next();
        else this.loadClass(request.thread, ref.name, loaded => next(loaded === null ? true : undefined), false, path);
      }, failure => {
        if (failure) { done(null); return; }
        candidate.resolveHierarchy(request.thread, cls => {
          var previous = this.getClass(name);
          // Delegated loading can establish an initiating identity while this
          // candidate waits for a parent. Check immediately before publication.
          if (cls !== null && previous != null && previous !== cls) {
            this.definitionError(request.thread, 'Ljava/lang/LinkageError;', 'Conflicting initiating-loader identity: ' + candidate.getExternalName());
            done(null);
          } else if (cls !== null && !this.recordInitiation(request.thread, cls)) done(null);
          else done(<ReferenceClassData<JVMTypes.java_lang_Object>> cls);
        }, false, request.ancestry);
      });
    };
    if (request.thread === null) {
      admit(cls => complete(null, cls));
    } else {
      request.thread.runWithExceptionBoundary<ReferenceClassData<JVMTypes.java_lang_Object>>(done => {
        admit(cls => { if (cls !== null) done(cls); });
      }, (failure, cls) => complete(failure, failure ? null : cls));
    }
  }

  /**
   * Defines a new array class with this loader.
   */
  protected defineArrayClass<T>(typeStr: string): ArrayClassData<T> {
    assert(this.getLoadedClass(get_component_type(typeStr)) != null);
    var arrayClass = new ArrayClassData<T>(get_component_type(typeStr), this);
    this.addClass(typeStr, arrayClass);
    return arrayClass;
  }

  /**
   * Attempts to retrieve the given loaded class.
   * @param typeStr The name of the class.
   * @return Returns the loaded class, or null if no such class is currently
   *   loaded.
   */
  public getLoadedClass(typeStr: string): ClassData {
    var cls = this.loadedClasses[typeStr];
    if (cls != null) {
      return cls;
    } else {
      if (is_primitive_type(typeStr)) {
        // Primitive classes must be fetched from the bootstrap classloader.
        return this.bootstrap.getPrimitiveClass(typeStr);
      } else if (is_array_type(typeStr)) {
        // We might be able to load this array class synchronously.
        // Component class must be loaded. And we must define the array class
        // with the component class's loader.
        var component = this.getLoadedClass(get_component_type(typeStr));
        if (component != null) {
          var componentCl = component.getLoader();
          if (componentCl === this) {
            // We're responsible for defining the array class.
            return this.defineArrayClass(typeStr);
          } else {
            // Delegate to the other loader, then add the class to our loaded
            // roster.
            cls = componentCl.getLoadedClass(typeStr);
            this.addClass(typeStr, cls);
            return cls;
          }
        }
      }
      return null;
    }
  }

  /**
   * Attempts to retrieve the given resolved class.
   * @param typeStr The name of the class.
   * @return Returns the class if it is both loaded and resolved. Returns null
   *   if this is not the case.
   */
  public getResolvedClass(typeStr: string): ClassData {
    var cls = this.getLoadedClass(typeStr);
    if (cls !== null) {
      if (cls.isResolved() || cls.tryToResolve()) {
        return cls;
      } else {
        return null;
      }
    } else {
      return null;
    }
  }

  /**
   * Attempts to retrieve the given initialized class.
   * @param typeStr The name of the class.
   * @return Returns the class if it is initialized. Returns null if this is
   *   not the case.
   */
  public getInitializedClass(thread: JVMThread, typeStr: string): ClassData {
    var cls = this.getLoadedClass(typeStr);
    if (cls !== null) {
      if (cls.isInitialized(thread) || cls.tryToInitialize()) {
        return cls;
      } else {
        return null;
      }
    } else {
      return cls;
    }
  }

  /**
   * Asynchronously loads the given class.
   */
  public loadClass(thread: JVMThread, typeStr: string, cb: (cdata: ClassData) => void, explicit: boolean = true,
      ancestry: ClassDerivationPath = new Set()): void {
    // See if we can grab this synchronously first.
    var cdata = this.getLoadedClass(typeStr);
    if (cdata) {
      setImmediate(() => {
        cb(cdata);
      });
    } else if (this.pendingDefinitions[typeStr]) {
      var pending = this.pendingDefinitions[typeStr];
      if (ancestry.has(pending.request.candidate)) {
        this.definitionError(thread, 'Ljava/lang/ClassCircularityError;', ext_classname(typeStr));
        cb(null);
      } else {
        // In particular, independent verification requests on the same thread
        // are waiters, not evidence of an inheritance cycle.
        pending.loads.push({thread, callback: cb});
      }
    } else {
      // Check the loadClass lock for this class.
      if (this.loadClassLocks.tryLock(typeStr, thread, cb, explicit, (failure, ownerExplicit) => {
        var name = failure.getClass().getInternalName();
        // A shared load can have both explicit Java callers and implicit VM
        // callers. Only missing-class errors change category between them;
        // format, version, verification and other linking errors retain their
        // original Throwable identity.
        if (ownerExplicit !== explicit &&
            ((!explicit && name === 'Ljava/lang/ClassNotFoundException;') ||
             (explicit && name === 'Ljava/lang/NoClassDefFoundError;'))) {
          this.throwClassNotFoundException(thread, typeStr, explicit);
        } else {
          thread.throwException(failure);
        }
      })) {
        var load = (done: (loaded: ClassData) => void): void => {
          if (is_reference_type(typeStr)) {
            this._loadClass(thread, typeStr, done, explicit, ancestry);
          } else {
            this.loadClass(thread, get_component_type(typeStr), component => {
              done(component === null ? null : this.getLoadedClass(typeStr));
            }, explicit, ancestry);
          }
        };
        if (thread === null) {
          // Before java.lang.Thread exists, bootstrap errors are diagnostic
          // plus a null result; there is no guest Throwable to capture yet.
          load(loaded => this.loadClassLocks.unlock(typeStr, loaded));
        } else {
          // A null callback accompanies an exception thrown by the loader.
          // Capture that exception before releasing callbacks, including when
          // an array's component load fails behind a nested load boundary.
          thread.runWithExceptionBoundary<ClassData>(done => {
            load(loaded => { if (loaded !== null) done(loaded); });
          }, (failure, loaded) => {
            this.loadClassLocks.unlock(typeStr, failure ? null : loaded, failure);
          });
        }
      }
    }
  }

  /**
   * Asynchronously loads the given class. Works differently for bootstrap and
   * custom class loaders.
   *
   * Should never be invoked directly! Use loadClass.
   */
  protected abstract _loadClass(thread: JVMThread, typeStr: string, cb: (cdata: ClassData) => void,
    explicit?: boolean, ancestry?: ClassDerivationPath): void;

  /**
   * Convenience function: Resolve many classes. Calls cb with null should
   * an error occur.
   */
  public resolveClasses(thread: JVMThread, typeStrs: string[], cb: (classes: { [typeStr: string]: ClassData }) => void) {
    var classes: { [typeStr: string]: ClassData } = {};
    asyncForEach<string>(typeStrs, (typeStr: string, next_item: (err?: any) => void) => {
      this.resolveClass(thread, typeStr, (cdata) => {
        if (cdata === null) {
          next_item(`Error resolving class: ${typeStr}`);
        } else {
          classes[typeStr] = cdata;
          next_item();
        }
      });
    }, (err?: any): void => {
      if (err) {
        cb(null);
      } else {
        cb(classes);
      }
    });
  }

  /**
   * Asynchronously *resolves* the given class by loading the class and
   * resolving its super class, interfaces, and/or component classes.
   */
  public resolveClass(thread: JVMThread, typeStr: string, cb: (cdata: ClassData) => void, explicit: boolean = true): void {
    this.loadClass(thread, typeStr, (cdata: ClassData) => {
      if (cdata === null || cdata.isResolved()) {
        // Nothing to do! Either cdata is null, an exception triggered, and we
        // failed, or cdata is already resolved.
        setImmediate(() => { cb(cdata); });
      } else {
        cdata.resolve(thread, cb, explicit);
      }
    }, explicit);
  }

  /**
   * Asynchronously *initializes* the given class and its super classes.
   */
  public initializeClass(thread: JVMThread, typeStr: string, cb: (cdata: ClassData) => void, explicit: boolean = true): void {
    // Get the resolved class.
    this.resolveClass(thread, typeStr, (cdata: ClassData) => {
      if (cdata === null || cdata.isInitialized(thread)) {
        // Nothing to do! Either resolution failed and an exception has already
        // been thrown, cdata is already initialized, or the current thread is
        // initializing the class.
        setImmediate(() => {
          cb(cdata);
        });
      } else {
        assert(is_reference_type(typeStr));
        (<ReferenceClassData<JVMTypes.java_lang_Object>> cdata).initialize(thread, cb, explicit);
      }
    }, explicit);
  }

  /**
   * Throws the appropriate exception/error for a class not being found.
   * If loading was implicitly triggered by the JVM, we call NoClassDefFoundError.
   * If the program explicitly called loadClass, then we throw the ClassNotFoundException.
   */
  protected throwClassNotFoundException(thread: JVMThread, typeStr: string, explicit: boolean): void {
    var message = `Cannot load class: ${ext_classname(typeStr)}`;
    if (thread === null) error('JVM bootstrap loading failed: ' + message);
    else thread.throwNewException(explicit ? 'Ljava/lang/ClassNotFoundException;' : 'Ljava/lang/NoClassDefFoundError;', message);
  }

  /**
   * Returns the JVM object corresponding to this ClassLoader.
   */
  public abstract getLoaderObject(): JVMTypes.java_lang_ClassLoader;
}

/**
 * The JVM's bootstrap class loader. Loads classes directly from files on the
 * file system.
 */
export class BootstrapClassLoader extends ClassLoader {
  /**
   * The classpath. The first path in the array is the first searched.
   * Meaning: The *end* of this array is the bootstrap class loader, and the
   *   *beginning* of the array is the classpath item added last.
   */
  private classpath: IClasspathItem[];
  /**
   * Keeps track of all loaded packages, and the classpath item(s) from
   * whence their packages came.
   *
   * Note: Package separators are specified with slashes ('/'), not periods ('.').
   */
  private loadedPackages: {[pkgString: string]: IClasspathItem[]};

  /**
   * Constructs the bootstrap classloader with the given classpath.
   * @param classPath The classpath, where the *first* item is the *last*
   *   classpath searched. Meaning, the classPath[0] should be the bootstrap
   *   class path.
   * @param extractionPath The path where jar files should be extracted.
   * @param cb Called once all of the classpath items have been checked.
   *   Passes an error if one occurs.
   */
  constructor(javaHome: string, classpath: string[], cb: (e?: any) => void) {
    // The correct way to do this would be super(this), but we cannot reference this before calling super()
    super(null);
    this.bootstrap = this;

    this.classpath = null;
    this.loadedPackages = {};

    ClasspathFactory(javaHome, classpath, (items) => {
      this.classpath = items.reverse();
      cb();
    });
  }

  /**
   * Registers that a given class has successfully been loaded from the specified
   * classpath item.
   */
  private _registerLoadedClass(clsType: string, cpItem: IClasspathItem): void {
    let pkgName = clsType.slice(0, clsType.lastIndexOf('/')),
      itemLoader = this.loadedPackages[pkgName];
    if (!itemLoader) {
      this.loadedPackages[pkgName] = [cpItem];
    } else if (itemLoader[0] !== cpItem && itemLoader.indexOf(cpItem) === -1) {
      // Common case optimization: Simply check the first array element.
      itemLoader.push(cpItem);
    }
  }

  /**
   * Returns a listing of tuples containing:
   * * The package name (e.g. java/lang)
   * * Classpath locations where classes in the package were loaded.
   */
  public getPackages(): [string, string[]][] {
    return Object.keys(this.loadedPackages).map((pkgName: string): [string, string[]] => {
      return [pkgName, this.loadedPackages[pkgName].map((item) => item.getPath())];
    });
  }

  /**
   * Retrieves or defines the specified primitive class.
   */
  public getPrimitiveClass(typeStr: string): PrimitiveClassData {
    var cdata = <PrimitiveClassData> this.getClass(typeStr);
    if (cdata == null) {
      cdata = new PrimitiveClassData(typeStr, this);
      this.addClass(typeStr, cdata);
    }
    return cdata;
  }

  /**
   * Asynchronously load the given class from the classpath.
   *
   * SHOULD ONLY BE INVOKED INTERNALLY BY THE CLASSLOADER.
   */
  protected _loadClass(thread: JVMThread, typeStr: string, cb: (cdata: ClassData) => void, explicit: boolean = true,
      ancestry: ClassDerivationPath = new Set()): void {
    debug(`[BOOTSTRAP] Loading class ${typeStr}`);
    // This method is only valid for reference types!
    assert(is_reference_type(typeStr));
    // Search the class path for the class.
    let clsFilePath = descriptor2typestr(typeStr),
      cPathLen = this.classpath.length,
      toSearch: IClasspathItem[] = [],
      clsData: Buffer;

    searchLoop:
    for (let i = 0; i < cPathLen; i++) {
      let item = this.classpath[i];
      switch (item.hasClass(clsFilePath)) {
        case TriState.INDETERMINATE:
          toSearch.push(item);
          break;
        case TriState.TRUE:
          // Break out of the loop; TRUE paths are guaranteed to have the class.
          toSearch.push(item);
          break searchLoop;
      }
    }

    asyncFind<IClasspathItem>(toSearch, (pItem: IClasspathItem, callback: (success: boolean) => void): void => {
      pItem.loadClass(clsFilePath, (err: Error, data?: Buffer) => {
        if (err) {
          callback(false);
        } else {
          clsData = data;
          callback(true);
        }
      });
    }, (pItem?: IClasspathItem) => {
      if (pItem) {
        const unicode21 = typeStr.startsWith('Ljava/lang/Character$Unicode') && thread &&
          thread.getJVM().getSystemProperty('doppio.unicode.release') === '21';
        const java21 = thread &&
          thread.getJVM().getSystemProperty('doppio.java.release') === '21';
        clsData = applyModernBootstrapOverlays(typeStr, clsData, unicode21 ? 21 : 25, java21 ? 21 : 25);
        this.defineClass(thread, typeStr, clsData, null, cls => {
          if (cls !== null) this._registerLoadedClass(clsFilePath, pItem);
          cb(cls);
        }, undefined, ancestry);
      } else {
        if (typeStr === 'Ljava/lang/Record;') {
          this.defineClass(thread, typeStr, Buffer.from([
            0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x34, 0x00, 0x0a,
            0x07, 0x00, 0x02,
            0x01, 0x00, 0x10, 0x6a, 0x61, 0x76, 0x61, 0x2f, 0x6c, 0x61, 0x6e, 0x67, 0x2f, 0x52, 0x65, 0x63, 0x6f, 0x72, 0x64,
            0x07, 0x00, 0x04,
            0x01, 0x00, 0x10, 0x6a, 0x61, 0x76, 0x61, 0x2f, 0x6c, 0x61, 0x6e, 0x67, 0x2f, 0x4f, 0x62, 0x6a, 0x65, 0x63, 0x74,
            0x01, 0x00, 0x06, 0x3c, 0x69, 0x6e, 0x69, 0x74, 0x3e,
            0x01, 0x00, 0x03, 0x28, 0x29, 0x56,
            0x01, 0x00, 0x04, 0x43, 0x6f, 0x64, 0x65,
            0x0a, 0x00, 0x03, 0x00, 0x09,
            0x0c, 0x00, 0x05, 0x00, 0x06,
            0x04, 0x21, 0x00, 0x01, 0x00, 0x03,
            0x00, 0x00, 0x00, 0x00, 0x00, 0x01,
            0x00, 0x04, 0x00, 0x05, 0x00, 0x06, 0x00, 0x01,
            0x00, 0x07, 0x00, 0x00, 0x00, 0x11,
            0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x05,
            0x2a, 0xb7, 0x00, 0x08, 0xb1,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00
          ]), null, cb, undefined, ancestry);
          return;
        }
        // No such class.
        debug(`Could not find class ${typeStr}`);
        this.throwClassNotFoundException(thread, typeStr, explicit);
        cb(null);
      }
    });
  }

  /**
   * Returns a listing of reference classes loaded in the bootstrap loader.
   */
  public getLoadedClassFiles(): string[] {
    var loadedClasses = this.getLoadedClassNames();
    return loadedClasses.filter((clsName: string) => is_reference_type(clsName));
  }

  /**
   * Returns the JVM object corresponding to this ClassLoader.
   * @todo Represent the bootstrap by something other than 'null'.
   * @todo These should be one-in-the-same.
   */
  public getLoaderObject(): JVMTypes.java_lang_ClassLoader {
    return null;
  }

  /**
   * Returns the current classpath.
   */
  public getClassPath(): string[] {
    let cpLen = this.classpath.length,
      cpStrings: string[] = new Array<string>(cpLen);
    for (let i = 0; i < cpLen; i++) {
      // Reverse it so it is the expected order (last item is first search target)
      cpStrings[i] = this.classpath[cpLen - i - 1].getPath();
    }
    return cpStrings;
  }

  /**
   * Returns the classpath item objects in the classpath.
   */
  public getClassPathItems(): IClasspathItem[] {
    return this.classpath.slice(0);
  }
}

/**
 * A Custom ClassLoader. Loads classes by calling loadClass on the user-defined
 * loader.
 */
export class CustomClassLoader extends ClassLoader {
  constructor(bootstrap: BootstrapClassLoader,
    private loaderObj: JVMTypes.java_lang_ClassLoader) {
    super(bootstrap);
  }

  /**
   * Asynchronously load the given class from the classpath. Calls the
   * classloader's loadClass method.
   *
   * SHOULD ONLY BE INVOKED BY THE CLASS LOADER.
   *
   * @param thread The thread that triggered the loading.
   * @param typeStr The type string of the class.
   * @param cb The callback that will be called with the loaded class. It will
   *   be passed a null if there is an error -- which also indicates that it
   *   threw an exception on the JVM thread.
   * @param explicit 'True' if loadClass was explicitly invoked by the program,
   *   false otherwise. This changes the exception/error that we throw.
   */
  protected _loadClass(thread: JVMThread, typeStr: string, cb: (cdata: ClassData) => void, explicit: boolean = true,
      ancestry: ClassDerivationPath = new Set()): void {
    debug(`[CUSTOM] Loading class ${typeStr}`);
    // This method is only valid for reference types!
    assert(is_reference_type(typeStr));
    // A package owned by an explicit module is searched only in that
    // module. Never expose the module path as a fallback user classpath.
    const layer = moduleGraph(this);
    if (layer && layer.loader === this) {
      const name = ext_classname(typeStr), mod = layer.owners.get(name.substring(0, name.lastIndexOf('.')));
      if (mod) {
        const bytes = mod.classes.has(name) && mod.source.tryLoadClassSync(typeStr.slice(1, -1));
        if (bytes) this.defineClass(thread, typeStr, bytes, null, cb, undefined, ancestry);
        else {
          this.throwClassNotFoundException(thread, typeStr, explicit);
          cb(null);
        }
        return;
      }
    }
    // Invoke the custom class loader.
    var stack: object[] = (<any> thread).stack || [], previousDepth = stack.length;
    this.loaderObj['loadClass(Ljava/lang/String;)Ljava/lang/Class;'](thread, [initString(this.bootstrap, ext_classname(typeStr))], (e?: JVMTypes.java_lang_Throwable, jco?: JVMTypes.java_lang_Class) => {
      if (e) {
        // Exception! There was an issue defining the class.
        // A loader may explicitly link a class before returning it. Preserve
        // verification and other linkage failures, not only format/version
        // errors, instead of hiding them as missing-class failures.
        var notFound = this.bootstrap.getLoadedClass('Ljava/lang/ClassNotFoundException;');
        if (notFound !== null && e.getClass().isCastable(notFound)) {
          this.throwClassNotFoundException(thread, typeStr, explicit);
        } else thread.throwException(e);
        cb(null);
      } else {
        // Add the class returned by loadClass, in case the classloader
        // proxied loading to another classloader.
        var cls = jco && jco.$cls;
        if (!(cls instanceof ReferenceClassData) || cls.getInternalName() !== typeStr) {
          this.definitionError(thread, 'Ljava/lang/NoClassDefFoundError;', ext_classname(typeStr));
          cb(null);
          return;
        }
        var previous = this.getClass(typeStr);
        if (previous != null && previous !== cls) {
          this.definitionError(thread, 'Ljava/lang/LinkageError;', 'Conflicting initiating-loader identity: ' + ext_classname(typeStr));
          cb(null);
          return;
        }
        if (!this.recordInitiation(thread, cls)) { cb(null); return; }
        this.addClass(typeStr, cls);
        cb(cls);
      }
    });
    if (stack.length > previousDepth) definitionContexts.set(stack[stack.length - 1], new Set(ancestry));
  }

  /**
   * Returns the JVM object corresponding to this ClassLoader.
   * @todo These should be one-in-the-same.
   */
  public getLoaderObject(): JVMTypes.java_lang_ClassLoader {
    return this.loaderObj;
  }
}
