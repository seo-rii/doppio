'use strict';
const path = require('node:path');
const root = path.resolve('build/release-cli');
const java = require(path.join(root,'src/java_cli')).default;
const [release,classes,helper,library,mode='native'] = process.argv.slice(2);
const methods = [
  'version()I','fold(JI)J','scale(FD)D','pick(I)I','pick(J)J',
  'echo_문자(Ljava/lang/String;)Ljava/lang/String;','chars(Ljava/lang/String;)[C',
  'bump([I)[I','references(Ljava/lang/Object;)[Ljava/lang/Object;','raise()V',
  'callback(I)I','recover()Z','registered(I)I','missing()V',
  'metadata(Ljava/lang/Object;Ljava/lang/Thread;)I','wide(JD)J','roundtrip(I)I'
].map(s=>'probes/NativeProbe.'+s);
java(['-Ddoppio.java.release='+release, '-Ddoppio.unicode.release='+release,
    '-cp',classes,...(mode==='native' ? ['probes.NativeProbe',library] : ['probes.NativeAccess',mode,library])],
  {doppioHomePath:root, launcherName:'doppio-jni'},
  status=>{process.exitCode=status;},
  vm=>{ if (mode!=='denied') vm.registerJNILibrary({name:'doppio_test',path:library,helper,methods}); });
