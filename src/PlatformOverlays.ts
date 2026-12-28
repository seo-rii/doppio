// Straight-line classfile additions to the retained SDK. Keep original constant
// indices, exception tables and branch targets stable. Java helpers carry the
// nontrivial control flow and are verified together with the class library.
type Tools = {
  u2(n: number): Buffer;
  u4(n: number): Buffer;
  utf8Constant(s: string): Buffer;
  constantPoolEnd(data: Buffer, names: {[n: number]: string}): {count: number, offset: number};
  skipMember(data: Buffer, offset: number): number;
};

const owners = new Set([
  'java/lang/IndexOutOfBoundsException', 'java/lang/StringBuilder', 'java/lang/StringBuffer',
  'java/lang/Thread', 'java/lang/ProcessBuilder', 'java/lang/ProcessBuilder$Redirect',
  'java/lang/reflect/InvocationHandler', 'java/lang/reflect/MalformedParameterizedTypeException',
  'java/lang/invoke/MethodType', 'java/lang/invoke/MethodHandle', 'java/lang/invoke/MethodHandles',
  'java/lang/instrument/Instrumentation', 'java/lang/instrument/ClassFileTransformer',
  'java/lang/management/ThreadMXBean', 'java/lang/management/RuntimeMXBean', 'java/lang/management/ThreadInfo',
  'java/math/BigInteger', 'java/math/BigDecimal', 'javax/xml/crypto/NodeSetData',
  'java/rmi/server/UnicastRemoteObject', 'javax/management/MBeanServer', 'javax/management/remote/JMXConnector',
  'javax/management/remote/rmi/RMIConnectorServer', 'javax/security/auth/Subject',
  'javax/security/auth/kerberos/KerberosPrincipal', 'javax/crypto/interfaces/DHPrivateKey',
  'javax/crypto/interfaces/DHPublicKey', 'java/security/Provider', 'java/security/AuthProvider',
  'java/security/KeyStore', 'java/security/KeyStore$Builder', 'java/security/KeyStoreSpi',
  'java/security/PermissionCollection', 'java/security/ProtectionDomain',
  'java/security/SecureRandom', 'java/security/SecureRandomSpi',
  'java/text/DecimalFormatSymbols', 'java/text/NumberFormat', 'java/text/NumberFormat$Field',
  'java/text/DecimalFormat', 'java/text/spi/NumberFormatProvider',
  'java/time/format/DateTimeFormatter', 'java/time/format/DateTimeFormatterBuilder'
]);

export function patchPlatform(type: string, input: Buffer, release: number, tools: Tools): Buffer {
  const owner = type.slice(1,-1);
  if (!owners.has(owner)) return input;
  const {u2, u4, utf8Constant, constantPoolEnd, skipMember} = tools;
  const names: {[i: number]: string} = {}, {count,offset} = constantPoolEnd(input,names);
  const data = Buffer.from(input), read = (p: number) => data.readUInt16BE(p);
  const constants: Buffer[] = [], interfaces: Buffer[] = [], fields: Buffer[] = [], methods: Buffer[] = [];
  const bytes = (...ops: number[]) => Buffer.from(ops);
  const cat = (...parts: Buffer[]) => Buffer.concat(parts);
  const constant = (b: Buffer) => count + constants.push(b) - 1;
  const utf = (s: string) => constant(utf8Constant(s));
  const cls = (s: string) => constant(cat(bytes(7),u2(utf(s))));
  const literal = (s: string) => constant(cat(bytes(8),u2(utf(s))));
  const reference = (tag: number, target: string, name: string, desc: string) =>
    constant(cat(bytes(tag),u2(cls(target)),u2(constant(cat(bytes(12),u2(utf(name)),u2(utf(desc)))))));
  const call = (opcode: number, target: string, name: string, desc: string) =>
    cat(bytes(opcode),u2(reference(10,target,name,desc)));
  const access = (opcode: number, name: string, desc: string) =>
    cat(bytes(opcode),u2(reference(9,owner,name,desc)));
  const attribute = (s: string, body: Buffer) => cat(u2(utf(s)),u4(body.length),body);
  const itf = offset+6, ft = itf+2+2*read(itf);
  const originalFields = new Map<string,number>(), originalMethods = new Map<string,number>();
  function table(start: number, entries: Map<string,number>): number {
    let at = start+2;
    for (let i = 0; i < read(start); i++, at = skipMember(data,at)) {
      entries.set(names[read(at+2)]+names[read(at+4)],at);
    }
    return at;
  }
  const mt = table(ft,originalFields), end = table(mt,originalMethods);
  const remove = new Set<number>();
  function existing(name: string, desc: string): number {
    const at = (desc[0] === '(' ? originalMethods : originalFields).get(name+desc);
    if (!at) throw new Error('Missing retained member '+owner+'.'+name+desc);
    return at;
  }
  function flags(name: string, desc: string, value: number): void {
    data.writeUInt16BE(value,existing(name,desc));
  }
  function rename(name: string, desc: string, replacement: string): void {
    const at = existing(name,desc);
    data.writeUInt16BE(utf(replacement),at+2);
    data.writeUInt16BE(read(at)&~7,at);
  }
  function field(name: string, desc: string, mods: number, value?: number): void {
    fields.push(cat(u2(mods),u2(utf(name)),u2(utf(desc)),u2(value ? 1 : 0),
      value ? attribute('ConstantValue',u2(value)) : bytes()));
  }
  function argumentsOf(desc: string, isStatic: boolean) {
    const args = desc.slice(1,desc.indexOf(')')).match(/\[*(?:L[^;]+;|[ZBCSIJFD])/g) || [];
    const loads: number[] = isStatic ? [] : [42];
    let size = loads.length;
    for (const arg of args) {
      const kind = arg[0];
      loads.push(kind === '[' || kind === 'L' ? 25 : kind === 'J' ? 22 : kind === 'D' ? 24 : kind === 'F' ? 23 : 21,size);
      size += kind === 'D' || kind === 'J' ? 2 : 1;
    }
    return {size, loads:bytes(...loads)};
  }
  function method(name: string, desc: string, mods: number, body?: Buffer, signature?: string, exceptions?: string[]) {
    const attrs: Buffer[] = [];
    if (body) {
      const {size} = argumentsOf(desc,!!(mods&8));
      attrs.push(attribute('Code',cat(u2(size+8),u2(size),u4(body.length),body,u2(0),u2(0))));
    }
    if (signature) attrs.push(attribute('Signature',u2(utf(signature))));
    if (exceptions) attrs.push(attribute('Exceptions',cat(u2(exceptions.length),...exceptions.map(n=>u2(cls(n))))));
    methods.push(cat(u2(mods),u2(utf(name)),u2(utf(desc)),u2(attrs.length),...attrs));
  }
  function delegate(helper: string, name: string, desc: string, mods = 1, signature?: string, exceptions?: string[]) {
    const st = !!(mods&8);
    const result = desc[desc.indexOf(')')+1];
    const op = result === 'V' ? 177 : result === 'J' ? 173 : result === 'F' ? 174 :
      result === 'D' ? 175 : result === 'L' || result === '[' ? 176 : 172;
    method(name,desc,mods,cat(argumentsOf(desc,st).loads,
      call(184,helper,name,st ? desc : '('+type+desc.slice(1)),bytes(op)),signature,exceptions);
  }
  function unsupported(name: string, desc: string, mods: number, exceptions?: string[]) {
    const ex = 'java/lang/UnsupportedOperationException';
    method(name,desc,mods,cat(bytes(187),u2(cls(ex)),bytes(89),call(183,ex,'<init>','()V'),bytes(191)),undefined,exceptions);
  }

  let init: Buffer;
  const string = 'Ljava/lang/String;', object = 'Ljava/lang/Object;', klass = 'Ljava/lang/Class;';
  const big = 'Ljava/math/BigInteger;', decimal = 'Ljava/math/BigDecimal;';
  const list = 'Ljava/util/List;', set = 'Ljava/util/Set;', module = 'Ljava/lang/Module;';
  const io = ['java/io/IOException'];
  switch (owner) {
    case 'java/lang/IndexOutOfBoundsException':
      for (const arg of ['I','J']) {
        method('<init>','('+arg+')V',1,cat(bytes(42,arg === 'J' ? 31 : 27),
          call(184,'java/lang/DoppioCore','indexMessage','('+arg+')'+string),
          call(183,owner,'<init>','('+string+')V'),bytes(177)));
      }
      break;
    case 'java/lang/reflect/MalformedParameterizedTypeException':
      method('<init>','('+string+')V',1,cat(bytes(42,43),
        call(183,'java/lang/RuntimeException','<init>','('+string+')V'),bytes(177)));
      break;
    case 'java/lang/StringBuffer':
    case 'java/lang/StringBuilder':
      interfaces.push(u2(cls('java/lang/Comparable')));
      delegate('java/lang/DoppioCore','compareTo','('+type+')I',owner.endsWith('Buffer') ? 33 : 1);
      method('compareTo','('+object+')I',0x1041,cat(bytes(42,43,192),u2(cls(owner)),
        call(182,owner,'compareTo','('+type+')I'),bytes(172)));
      break;
    case 'java/lang/Thread': {
      const helper = 'java/lang/Thread$DoppioBuilders', group = 'Ljava/lang/ThreadGroup;';
      const runnable = 'Ljava/lang/Runnable;', permission = 'Ljava/lang/RuntimePermission;';
      const context = 'Ljava/security/AccessControlContext;', loader = 'Ljava/lang/ClassLoader;';
      const locals = 'Ljava/lang/ThreadLocal$ThreadLocalMap;';
      delegate(helper,'sleep','(Ljava/time/Duration;)V',9,undefined,['java/lang/InterruptedException']);
      // The SDK's four-argument constructor unconditionally calls childValue.
      // Initialize this instance directly, keeping all parent state untouched
      // even when validation fails or a user callback creates another thread.
      const parentField = (name: string, desc: string, getter: string) =>
        cat(bytes(42,45),call(182,owner,getter,'()'+desc),access(181,name,desc));
      const inherit = (name: string, desc: string) =>
        cat(bytes(42,45,21,6),call(184,helper,name,'('+type+'Z)'+desc),access(181,name,desc));
      method('<init>','('+group+runnable+string+'JZ)V',1,cat(
        bytes(42),call(183,'java/lang/Object','<init>','()V'),
        bytes(42,187),u2(cls('java/lang/Object')),bytes(89),call(183,'java/lang/Object','<init>','()V'),
        access(181,'blockerLock',object),
        bytes(42,45),call(182,'java/lang/String','toCharArray','()[C'),access(181,'name','[C'),
        bytes(43,42),call(182,'java/lang/Object','getClass','()'+klass),
        call(184,owner,'isCCLOverridden','('+klass+')Z'),access(178,'SUBCLASS_IMPLEMENTATION_PERMISSION',permission),
        call(184,helper,'checkedGroup','('+group+'Z'+permission+')'+group),bytes(76),
        bytes(43),call(182,'java/lang/ThreadGroup','addUnstarted','()V'),bytes(42,43),access(181,'group',group),
        // Slot 3 is free after storing the checked name. Keep the same parent
        // throughout initialization, including reentrant inheritance hooks.
        call(184,owner,'currentThread','()'+type),bytes(78),
        parentField('daemon','Z','isDaemon'),parentField('priority','I','getPriority'),
        bytes(42),call(184,'java/security/AccessController','getContext','()'+context),
        access(181,'inheritedAccessControlContext',context),
        bytes(42,44),access(181,'target',runnable),bytes(42,42),access(180,'priority','I'),call(182,owner,'setPriority','(I)V'),
        bytes(42,22,4),access(181,'stackSize','J'),bytes(42),call(184,owner,'nextThreadID','()J'),access(181,'tid','J'),
        inherit('inheritableThreadLocals',locals),inherit('contextClassLoader',loader),bytes(177)));
      break;
    }
    case 'java/lang/ProcessBuilder':
      delegate('java/lang/ProcessImpl','startPipeline','('+list+')'+list,9,
        '(Ljava/util/List<Ljava/lang/ProcessBuilder;>;)Ljava/util/List<Ljava/lang/Process;>;',io);
      break;
    case 'java/lang/ProcessBuilder$Redirect':
      field('DISCARD',type,25);
      init = cat(call(184,'java/lang/ProcessImpl','discard','()'+type),access(179,'DISCARD',type));
      break;
    case 'java/lang/reflect/InvocationHandler':
      delegate('jdk/internal/doppio/DoppioProxy','invokeDefault','('+object+'Ljava/lang/reflect/Method;['+object+')'+object,
        137,undefined,['java/lang/Throwable']);
      break;
    case 'java/lang/invoke/MethodHandle':
      flags('asType','(Ljava/lang/invoke/MethodType;)'+type,17);
      break;
    case 'java/lang/invoke/MethodType':
      flags('lastParameterType','()'+klass,1);
      break;
    case 'javax/xml/crypto/NodeSetData':
      interfaces.push(u2(cls('java/lang/Iterable')));
      break;
    case 'java/lang/instrument/Instrumentation': {
      const map = 'Ljava/util/Map;', modules = 'Ljava/util/Set<Ljava/lang/Module;>;',
        exports = 'Ljava/util/Map<'+string+modules+'>;';
      method('isModifiableModule','('+module+')Z',1025);
      method('redefineModule','('+module+set+map+map+set+map+')V',1025,undefined,
        '('+module+modules+exports+exports+'Ljava/util/Set<Ljava/lang/Class<*>;>;'+
        'Ljava/util/Map<Ljava/lang/Class<*>;Ljava/util/List<Ljava/lang/Class<*>;>;>;)V');
      break;
    }
    case 'java/lang/instrument/ClassFileTransformer': {
      const args = 'Ljava/lang/ClassLoader;'+string+klass+'Ljava/security/ProtectionDomain;[B)[B';
      const signature = args.replace(klass,'Ljava/lang/Class<*>;');
      const throws = ['java/lang/instrument/IllegalClassFormatException'];
      remove.add(existing('transform','('+args));
      method('transform','('+args,1,bytes(1,176),'('+signature,throws);
      method('transform','('+module+args,1,cat(bytes(42,44,45,25,4,25,5,25,6,185),
        u2(reference(11,owner,'transform','('+args)),bytes(6,0,176)),'('+module+signature,throws);
      break;
    }
    case 'java/lang/management/RuntimeMXBean':
      method('getPid','()J',1,cat(call(184,'java/lang/DoppioCore','getPid','()J'),bytes(173)));
      break;
    case 'java/lang/management/ThreadMXBean':
      unsupported('getThreadInfo','([JZZI)[Ljava/lang/management/ThreadInfo;',1);
      unsupported('dumpAllThreads','(ZZI)[Ljava/lang/management/ThreadInfo;',1);
      break;
    case 'java/lang/management/ThreadInfo': {
      field('daemon','Z',2);
      field('priority','I',2);
      method('isDaemon','()Z',1,cat(bytes(42),access(180,'daemon','Z'),bytes(172)));
      method('getPriority','()I',1,cat(bytes(42),access(180,'priority','I'),bytes(172)));
      const desc = '(Ljava/lang/Thread;I'+object+'Ljava/lang/Thread;JJJJ[Ljava/lang/StackTraceElement;'+
        '[Ljava/lang/management/MonitorInfo;[Ljava/lang/management/LockInfo;)V';
      rename('initialize',desc,'initializeLegacy');
      method('initialize',desc,2,cat(argumentsOf(desc,false).loads,call(183,owner,'initializeLegacy',desc),
        bytes(42,43),call(182,'java/lang/Thread','isDaemon','()Z'),access(181,'daemon','Z'),
        bytes(42,43),call(182,'java/lang/Thread','getPriority','()I'),access(181,'priority','I'),bytes(177)));
      break;
    }
    case 'java/math/BigInteger': {
      flags('TWO',big,25);
      for (const sign of [false,true]) {
        method('<init>',sign ? '(I[BII)V' : '([BII)V',1,cat(bytes(...(sign ? [42,27,44,29,21,4] : [42,43,28,29])),
          call(184,'java/math/DoppioRoots',sign ? 'magnitude' : 'signed','([BII)[B'),
          call(183,owner,'<init>',sign ? '(I[B)V' : '([B)V'),bytes(177)));
      }
      method('parallelMultiply','('+big+')'+big,1,cat(bytes(42,43),call(182,owner,'multiply','('+big+')'+big),bytes(176)));
      delegate('java/math/DoppioRoots','sqrt','()'+big);
      delegate('java/math/DoppioRoots','sqrtAndRemainder','()['+big);
      break;
    }
    case 'java/math/BigDecimal':
      field('TWO',decimal,25);
      init = cat(bytes(5,133),call(184,owner,'valueOf','(J)'+decimal),access(179,'TWO',decimal));
      delegate('java/math/DoppioRoots','sqrt','(Ljava/math/MathContext;)'+decimal);
      break;
    case 'java/security/ProtectionDomain':
      method('staticPermissionsOnly','()Z',17,cat(bytes(42),access(180,'staticPermissions','Z'),bytes(172)));
      break;
    case 'java/security/PermissionCollection':
      delegate('java/security/DoppioServices','elementsAsStream','()Ljava/util/stream/Stream;',1,
        '()Ljava/util/stream/Stream<Ljava/security/Permission;>;');
      break;
    case 'java/security/Provider': {
      field('versionStr',string,2);
      method('<init>','('+string+string+string+')V',4,cat(bytes(42,43,44),
        call(184,'java/security/DoppioServices','version','('+string+')D'),bytes(45),
        call(183,owner,'<init>','('+string+'D'+string+')V'),bytes(42,44),access(181,'versionStr',string),
        bytes(42,19),u2(literal('Provider.id version')),bytes(44),
        call(183,'java/util/Properties','put','('+object+object+')'+object),bytes(87,177)));
      method('getVersionStr','()'+string,1,cat(bytes(42),access(180,'versionStr',string),bytes(42),
        access(180,'version','D'),call(184,'java/security/DoppioServices','versionText','('+string+'D)'+string),bytes(176)));
      method('isConfigured','()Z',1,bytes(4,172));
      unsupported('configure','('+string+')'+type,1);
      break;
    }
    case 'java/security/AuthProvider': {
      const desc = '('+string+string+string+')V';
      method('<init>',desc,4,cat(bytes(42,43,44,45),call(183,'java/security/Provider','<init>',desc),bytes(177)));
      break;
    }
    case 'java/security/SecureRandomSpi': {
      const params = 'Ljava/security/SecureRandomParameters;';
      method('<init>','('+params+')V',4,cat(bytes(42),call(183,owner,'<init>','()V'),bytes(177)));
      method('engineGetParameters','()'+params,4,bytes(1,176));
      unsupported('engineNextBytes','([B'+params+')V',4);
      unsupported('engineReseed','('+params+')V',4);
      break;
    }
    case 'java/security/SecureRandom': {
      const params = 'Ljava/security/SecureRandomParameters;', provider = 'Ljava/security/Provider;';
      const spi = 'Ljava/security/SecureRandomSpi;', service = 'java/security/DoppioServices';
      for (const suffix of ['',string,provider]) {
        const exceptions = ['java/security/NoSuchAlgorithmException'];
        if (suffix === string) exceptions.push('java/security/NoSuchProviderException');
        delegate(service,'getInstance','('+string+params+suffix+')'+type,9,undefined,exceptions);
      }
      for (const [name,args,result] of [
        ['getParameters','',params], ['reseed','','V'], ['reseed',params,'V'], ['nextBytes','[B'+params,'V']
      ]) {
        method(name,'('+args+')'+result,1,cat(bytes(42),access(180,'secureRandomSpi',spi),
          args ? (name === 'nextBytes' ? bytes(43,44) : bytes(43)) : bytes(),
          call(184,service,name,'('+spi+args+')'+result),bytes(result === 'V' ? 177 : 176)));
      }
      break;
    }
    case 'java/security/KeyStoreSpi':
      method('engineProbe','(Ljava/io/InputStream;)Z',1,cat(bytes(43),
        call(184,'java/util/Objects','requireNonNull','('+object+')'+object),bytes(87,3,172)),undefined,io);
      method('engineGetAttributes','('+string+')'+set,1,cat(call(184,'java/util/Collections','emptySet','()'+set),bytes(176)),
        '('+string+')Ljava/util/Set<Ljava/security/KeyStore$Entry$Attribute;>;');
      break;
    case 'java/security/KeyStore': {
      const spi = 'java/security/KeyStoreSpi';
      method('getAttributes','('+string+')'+set,17,cat(bytes(42),access(180,'initialized','Z'),
        call(184,'java/security/DoppioStores','checkInitialized','(Z)V'),bytes(42),
        access(180,'keyStoreSpi','L'+spi+';'),bytes(43),call(182,spi,'engineGetAttributes','('+string+')'+set),bytes(176)),
        '('+string+')Ljava/util/Set<Ljava/security/KeyStore$Entry$Attribute;>;',['java/security/KeyStoreException']);
      for (const arg of ['[C','Ljava/security/KeyStore$LoadStoreParameter;']) {
        delegate('java/security/DoppioStores','getInstance','(Ljava/io/File;'+arg+')'+type,25,undefined,
          ['java/security/KeyStoreException',...io,'java/security/NoSuchAlgorithmException','java/security/cert/CertificateException']);
      }
      break;
    }
    case 'java/security/KeyStore$Builder':
      delegate('java/security/DoppioStores','newInstance','(Ljava/io/File;Ljava/security/KeyStore$ProtectionParameter;)'+type,9);
      break;
    case 'javax/security/auth/Subject':
      delegate('javax/security/auth/DoppioSubject','current','()'+type,9);
      delegate('javax/security/auth/DoppioSubject','callAs','('+type+'Ljava/util/concurrent/Callable;)'+object,9,
        '<T:Ljava/lang/Object;>('+type+'Ljava/util/concurrent/Callable<TT;>;)TT;',['java/util/concurrent/CompletionException']);
      break;
    case 'javax/security/auth/kerberos/KerberosPrincipal':
      field('KRB_NT_ENTERPRISE','I',25,constant(cat(bytes(3),u4(10))));
      break;
    case 'javax/crypto/interfaces/DHPrivateKey':
    case 'javax/crypto/interfaces/DHPublicKey': {
      if (release < 25) return input;
      const desc = '()Ljavax/crypto/spec/DHParameterSpec;';
      if (originalMethods.has('getParams'+desc)) remove.add(existing('getParams',desc));
      method('getParams',desc,1,bytes(1,176));
      method('getParams','()Ljava/security/spec/AlgorithmParameterSpec;',0x1041,
        cat(bytes(42,185),u2(reference(11,owner,'getParams',desc)),bytes(1,0,176)));
      break;
    }
    case 'javax/management/MBeanServer': {
      const objectName = 'Ljavax/management/ObjectName;';
      for (const args of [objectName,string,string+objectName]) {
        const desc = '('+args+'[B)Ljava/io/ObjectInputStream;';
        remove.add(existing('deserialize',desc));
        const ex = ['javax/management/OperationsException'];
        if (args.includes(objectName)) ex.unshift('javax/management/InstanceNotFoundException');
        if (args.includes(string)) ex.push('javax/management/ReflectionException');
        unsupported('deserialize',desc,1,ex);
      }
      break;
    }
    case 'javax/management/remote/JMXConnector': {
      if (release < 25) return input;
      const desc = '(Ljavax/security/auth/Subject;)Ljavax/management/MBeanServerConnection;';
      remove.add(existing('getMBeanServerConnection',desc));
      delegate('javax/management/remote/DoppioConnections','getMBeanServerConnection',desc,1,undefined,io);
      break;
    }
    case 'javax/management/remote/rmi/RMIConnectorServer':
      field('CREDENTIALS_FILTER_PATTERN',string,25,literal('jmx.remote.rmi.server.credentials.filter.pattern'));
      field('SERIAL_FILTER_PATTERN',string,25,literal('jmx.remote.rmi.server.serial.filter.pattern'));
      break;
    case 'java/rmi/server/UnicastRemoteObject': {
      const remote = 'Ljava/rmi/Remote;', ref = 'Lsun/rmi/server/UnicastServerRef;';
      for (const factories of ['', 'Ljava/rmi/server/RMIClientSocketFactory;Ljava/rmi/server/RMIServerSocketFactory;']) {
        const args = 'I'+factories+'Ljava/io/ObjectInputFilter;';
        method('exportObject','('+remote+args+')'+remote,9,cat(bytes(42,27,44),factories ? bytes(45,25,4) : bytes(),
          call(184,'java/rmi/server/DoppioExport','server','('+args+')'+ref),
          call(184,owner,'exportObject','('+remote+ref+')'+remote),bytes(176)),undefined,['java/rmi/RemoteException']);
      }
      break;
    }
    case 'java/lang/invoke/MethodHandles': {
      const vh = 'Ljava/lang/invoke/VarHandle;', mh = 'Ljava/lang/invoke/MethodHandle;';
      const helper = 'java/lang/invoke/DoppioViews';
      for (const name of ['byteArrayViewVarHandle','byteBufferViewVarHandle']) {
        const args = klass+'Ljava/nio/ByteOrder;';
        method(name,'('+args+')'+vh,9,cat(bytes(42,43,release === 21 ? 4 : 3),
          call(184,helper,name,'('+args+'Z)'+vh),bytes(176)),
          '(Ljava/lang/Class<*>;Ljava/nio/ByteOrder;)'+vh,['java/lang/IllegalArgumentException']);
      }
      if (release === 25) {
        delegate(helper,'filterValue','('+vh+mh+mh+')'+vh,9);
        delegate(helper,'filterCoordinates','('+vh+'I['+mh+')'+vh,137);
        delegate(helper,'collectCoordinates','('+vh+'I'+mh+')'+vh,9);
        delegate(helper,'insertCoordinates','('+vh+'I['+object+')'+vh,137);
        delegate(helper,'dropCoordinates','('+vh+'I['+klass+')'+vh,137,
          '('+vh+'I[Ljava/lang/Class<*>;)'+vh);
        delegate(helper,'permuteCoordinates','('+vh+list+'[I)'+vh,137,
          '('+vh+'Ljava/util/List<Ljava/lang/Class<*>;>;[I)'+vh);
      }
      break;
    }
    case 'java/time/format/DateTimeFormatter':
      delegate('java/time/format/DoppioDates','localizedBy','(Ljava/util/Locale;)'+type);
      method('ofLocalizedPattern','('+string+')'+type,9,cat(bytes(187),u2(cls(owner+'Builder')),bytes(89),
        call(183,owner+'Builder','<init>','()V'),bytes(42),
        call(182,owner+'Builder','appendLocalized','('+string+')L'+owner+'Builder;'),
        call(182,owner+'Builder','toFormatter','()'+type),bytes(178),
        u2(reference(9,'java/time/chrono/IsoChronology','INSTANCE','Ljava/time/chrono/IsoChronology;')),
        call(182,owner,'withChronology','(Ljava/time/chrono/Chronology;)'+type),bytes(176)));
      break;
    case 'java/time/format/DateTimeFormatterBuilder': {
      const helper = 'java/time/format/DoppioDates', parser = 'L'+owner+'$DateTimePrinterParser;';
      const style = 'Ljava/time/format/TextStyle;';
      for (const [name,args] of [['appendDayPeriodText',style],['appendGenericZoneText',style],
          ['appendGenericZoneText',style+set],['appendLocalized',string]]) {
        const desc = '('+args+')';
        method(name,desc+type,1,cat(argumentsOf(desc+type,false).loads,
          call(184,helper,name,desc+parser),call(183,owner,'appendInternal','('+parser+')I'),bytes(87,42,176)),
          args.endsWith(set) ? '('+style+'Ljava/util/Set<Ljava/time/ZoneId;>;)'+type : undefined);
      }
      delegate(helper,'getLocalizedDateTimePattern','('+string+'Ljava/time/chrono/Chronology;Ljava/util/Locale;)'+string,9);
      break;
    }
    case 'java/text/DecimalFormatSymbols': {
      method('getLocale','()Ljava/util/Locale;',1,cat(bytes(42),access(180,'locale','Ljava/util/Locale;'),bytes(176)));
      field('monetaryGroupingSeparator','C',2);
      field('monetaryGroupingSet','Z',2);
      method('getMonetaryGroupingSeparator','()C',1,cat(bytes(42),access(180,'monetaryGroupingSet','Z'),
        bytes(42),access(180,'monetaryGroupingSeparator','C'),bytes(42),access(180,'groupingSeparator','C'),
        call(184,'java/text/DoppioDecimal','grouping','(ZCC)C'),bytes(172)));
      method('setMonetaryGroupingSeparator','(C)V',1,cat(bytes(42,27),access(181,'monetaryGroupingSeparator','C'),
        bytes(42,4),access(181,'monetaryGroupingSet','Z'),bytes(177)));
      break;
    }
    case 'java/text/NumberFormat':
      delegate('java/text/DoppioDecimal','getCompactNumberInstance','()'+type,9);
      delegate('java/text/DoppioDecimal','getCompactNumberInstance','(Ljava/util/Locale;Ljava/text/NumberFormat$Style;)'+type,9);
      if (release === 25) {
        unsupported('isStrict','()Z',1);
        unsupported('setStrict','(Z)V',1);
      }
      break;
    case 'java/text/spi/NumberFormatProvider':
      unsupported('getCompactNumberInstance','(Ljava/util/Locale;Ljava/text/NumberFormat$Style;)Ljava/text/NumberFormat;',1);
      break;
    case 'java/text/NumberFormat$Field': {
      const assignments: Buffer[] = [];
      for (const name of ['PREFIX','SUFFIX']) {
        field(name,type,25);
        assignments.push(bytes(187),u2(cls(owner)),bytes(89,19),u2(literal(name.toLowerCase())),
          call(183,owner,'<init>','('+string+')V'),access(179,name,type));
      }
      init = cat(...assignments);
      break;
    }
    case 'java/text/DecimalFormat': {
      if (release !== 25) return input;
      field('strict','Z',2);
      method('isStrict','()Z',1,cat(bytes(42),access(180,'strict','Z'),bytes(172)));
      method('setStrict','(Z)V',1,cat(bytes(42,27),access(181,'strict','Z'),bytes(177)));
      const position = 'Ljava/text/ParsePosition;', number = 'Ljava/lang/Number;';
      const parse = '('+string+position+')'+number;
      rename('parse',parse,'parseLenient');
      method('parse',parse,1,cat(bytes(42,43,44,44),call(182,'java/text/ParsePosition','getIndex','()I'),
        bytes(42),access(180,'strict','Z'),bytes(42,43,44),call(182,owner,'parseLenient',parse),
        call(184,'java/text/DoppioDecimal','validate','('+type+string+position+'IZ'+number+')'+number),bytes(176)));
      break;
    }
  }
  const retained: Buffer[] = [];
  for (const [key,at] of Array.from(originalMethods)) {
    if (remove.has(at)) continue;
    const member = data.slice(at,skipMember(data,at));
    if (key === '<clinit>()V' && init) {
      // Append before the last return. All old absolute and relative offsets
      // continue to designate the same instructions, including a branch to
      // the original return. Keep final writes inside the real initializer.
      let p = 8;
      while (names[member.readUInt16BE(p)] !== 'Code') p += 6+member.readUInt32BE(p+2);
      const length = member.readUInt32BE(p+10), last = p+14+length-1;
      if (member[last] !== 177) throw new Error('Unexpected initializer for '+owner);
      member.writeUInt32BE(member.readUInt32BE(p+2)+init.length,p+2);
      member.writeUInt16BE(Math.max(6,member.readUInt16BE(p+6)),p+6);
      member.writeUInt32BE(length+init.length,p+10);
      retained.push(cat(member.slice(0,last),init,member.slice(last)));
      init = undefined;
    } else retained.push(member);
  }
  if (init) method('<clinit>','()V',8,cat(init,bytes(177)));
  return cat(data.slice(0,8),u2(count+constants.length),data.slice(10,offset),...constants,
    data.slice(offset,itf),u2(read(itf)+interfaces.length),data.slice(itf+2,ft),...interfaces,
    u2(read(ft)+fields.length),data.slice(ft+2,mt),...fields,u2(retained.length+methods.length),
    ...retained,...methods,data.slice(end));
}
