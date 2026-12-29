'use strict';
const path = require('node:path');
const root = path.resolve('build/release-cli');
const java = require(path.join(root,'src/java_cli')).default;
const [release,classes,helper,library,mode='native'] = process.argv.slice(2);
const scalar = mode.startsWith('scalar');
const app = scalar ? ['probes.NativeForeign',library,...(mode==='scalar'?[]:[mode.slice(7)])] :
  mode==='native'||mode==='bound' ? ['probes.NativeProbe',library] : ['probes.NativeAccess',mode,library];
const methods = [
  'define(Ljava/lang/ClassLoader;[BZ)Ljava/lang/Class;',
  'version()I','fold(JI)J','scale(FD)D','pick(I)I','pick(J)J',
  'echo_문자(Ljava/lang/String;)Ljava/lang/String;','chars(Ljava/lang/String;)[C',
  'bump([I)[I','references(Ljava/lang/Object;)[Ljava/lang/Object;','raise()V',
  'callback(I)I','recover()Z','registered(I)I','missing()V',
  'metadata(Ljava/lang/Object;Ljava/lang/Thread;)I','wide(JD)J','roundtrip(I)I'
].map(s=>'probes/NativeProbe.'+s);
java(['-Ddoppio.java.release='+release, '-Ddoppio.unicode.release='+release,
    '-cp',classes,...app],
  {doppioHomePath:root, launcherName:'doppio-jni'},
  status=>{process.exitCode=status;},
  vm=>{
    if (scalar) {
      if (mode!=='scalar-denied') vm.registerForeignLibrary({name:'doppio_scalar',path:library,helper,
        symbols:{doppio_adjust:'JJI',doppio_mix:'DFD',doppio_narrow:'SCSBZ',doppio_set_error:'VI',doppio_read:'I'}});
    } else if (mode!=='denied') {
      vm.registerJNILibrary({name:'doppio_test',path:library,...(mode==='bound'?{binding:helper}:{helper}),methods});
    }
  });
