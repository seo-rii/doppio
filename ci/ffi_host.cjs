'use strict';
const path=require('node:path');
const root=path.resolve('build/release-cli');
const java=require(path.join(root,'src/java_cli')).default;
const [classes,binding,library,mode]=process.argv.slice(2);
const symbols={
  adjust:'{ID}{ID}D',combine:'D{{ID}{ID}}',shift_bits:'J{J}',mark:'PP',
  accumulate:'DI:DDD',transform:'I(II)I',triple:'II',sum_points:'I{{III}}',select_max:'PP(PPP)',
  bump_alias:'IPP',bump_long:'JP',
  advance_range:'{{IP}P}{{IP}P}',unregistered_pointer:'{IP}',
  visit_range:'{{IP}P}({{IP}P}{IP}{{IP}P}){{IP}P}',visit_external:'{IP}({IP}{IP})I',
  change_tag:'{J}{J}',change_order:'{DJ}{JD}{J}',
  visit_pair:'{ID}({ID}{ID}I){ID}',visit_sample:'{{ID}{ID}}({{ID}{ID}}{{ID}{ID}}){{ID}{ID}}'
};
java(['-Ddoppio.java.release=25','-cp',classes,'probes.NativeLayouts',library,mode],
  {doppioHomePath:root,launcherName:'doppio-ffi'},status=>{process.exitCode=status;},
  vm=>vm.registerForeignLibrary({name:'layouts',path:library,binding,symbols}));
