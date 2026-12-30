'use strict';
const path=require('node:path');
const root=path.resolve('build/release-cli');
const java=require(path.join(root,'src/java_cli')).default;
const [release,classes,transport,library,mode]=process.argv.slice(2);
const methods=[
  'memory()Ljava/nio/ByteBuffer;','getByte(I)I','setByte(II)V',
  'inspect(Ljava/nio/ByteBuffer;Ljava/lang/Object;Ljava/nio/ByteBuffer;)V',
  'runWorkers(Ljava/lang/ThreadGroup;)I','nested(I)I'
].map(s=>'probes/NativeSharing.'+s);
const main=mode==='segments'?'probes.NativeSharedSegments':'probes.NativeSharing';
java(['-Ddoppio.java.release='+release,'-Ddoppio.unicode.release='+release,'-cp',classes,main,mode||'bound'],
  {doppioHomePath:root,launcherName:'doppio-jni'},
  status=>{ process.exitCode=status; },
  vm=>vm.registerJNILibrary({name:'shared',path:library,[mode==='helper'?'helper':'binding']:transport,methods}));
