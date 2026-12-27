import {JVMThread} from './threading';
import {ClassData, ReferenceClassData} from './ClassData';
import {ThreadStatus} from './enums';
import * as util from './util';
import * as JVMTypes from '../includes/JVMTypes';
import {moduleGraph, ModuleGraph, RuntimeModule, ModuleTarget} from './ModuleGraph';
import {moduleCaller} from './ModuleAccess';
import {loadServices} from './ModuleServices';
export {providerMethods} from './ModuleServices';

type Obj = JVMTypes.java_lang_Object;
type JClass = JVMTypes.java_lang_Class;
type JString = JVMTypes.java_lang_String;
type Reference = ReferenceClassData<Obj>;

function strings(thread: JVMThread, values: Set<string>): JVMTypes.JVMArray<JString> {
  return util.newArrayFromData(thread, thread.getBsCl(), '[Ljava/lang/String;',
    Array.from(values).map(value => util.initString(thread.getBsCl(), value)));
}

function mirror(thread: JVMThread, type: Reference, info: RuntimeModule): Obj {
  if (!info.mirror) {
    const value: any = new (type.getConstructor(thread))(thread);
    value['java/lang/Module/name'] = util.initString(thread.getBsCl(), info.name);
    value['java/lang/Module/loader'] = info.loader.getLoaderObject();
    value['java/lang/Module/packages'] = strings(thread, info.packages);
    info.mirror = value;
  }
  return info.mirror;
}

export function namedModule(thread: JVMThread, cls: JClass): boolean {
  const layer = moduleGraph(thread.getBsCl()), owner = layer && layer.owner(cls.$cls);
  if (!owner) return false;
  thread.setStatus(ThreadStatus.ASYNC_WAITING);
  thread.getBsCl().initializeClass(thread, 'Ljava/lang/Module;', (type: Reference) => {
    if (type) thread.asyncReturn(mirror(thread, type, owner));
  });
  return true;
}

export function moduleClass(thread: JVMThread, module: Obj, name: JString): Obj {
  if (!module || !name) {
    thread.throwNewException('Ljava/lang/NullPointerException;', '');
    return;
  }
  const layer = moduleGraph(thread.getBsCl()), info = layer && layer.byMirror(module);
  const binary = name.toString(), descriptor = util.int_classname(binary);
  if (!binary || /[\[\/;]/.test(binary) || !util.verify_int_classname(descriptor) ||
      info && info !== layer.base && (info.layer ?
        !info.packages.has(binary.substring(0, binary.lastIndexOf('.'))) : !info.classes.has(binary))) return null;
  const loader = info ? info.loader : util.getLoader(thread, (<any> module)['java/lang/Module/loader']);
  thread.runWithExceptionBoundary<ClassData>(done => {
    loader.loadClass(thread, descriptor, cls => { if (cls) done(cls); }, true);
  }, (error, cls) => {
    if (error) {
      const missing = thread.getBsCl().getLoadedClass('Ljava/lang/ClassNotFoundException;');
      if (missing && error.getClass().isCastable(missing)) thread.asyncReturn(null);
      else thread.throwException(error);
    } else if (cls.getLoader() !== loader || layer && layer.owner(cls) !== info) thread.asyncReturn(null);
    else thread.asyncReturn(cls.getClassObject(thread));
  });
}

const descriptors = new WeakMap<RuntimeModule, Obj>();

function targetModule(thread: JVMThread, other: Obj): ModuleTarget {
  if (!other) return null;
  return moduleGraph(thread.getBsCl()).byMirror(other) ||
    util.getLoader(thread, (<any> other)['java/lang/Module/loader']);
}

// Only the owner can add reads, exports or uses. An open package may
// additionally be opened to a third party by an existing recipient.
function authority(thread: JVMThread, self: Obj, delegate?: string): RuntimeModule {
  const graph = moduleGraph(thread.getBsCl()), owner = graph.byMirror(self);
  const caller = moduleCaller(thread, 'Ljava/lang/Module;');
  if (caller) {
    const source = graph.owner(caller) || caller.getLoader();
    if (source === owner || delegate !== undefined && owner.permits(delegate, source, true)) return owner;
  }
  thread.throwNewException('Ljava/lang/IllegalCallerException;', 'Cannot modify module ' + owner.name);
  return null;
}

export const moduleMethods = {
  'enableNativeAccess()V': (thread: JVMThread, self: Obj) => {
    const graph = moduleGraph(thread.getBsCl()), caller = moduleCaller(thread, 'Ljava/lang/ModuleLayer$Controller;');
    const source = graph && caller && graph.owner(caller);
    if (source && (source === graph.base || source.mirror && (<any> source.mirror)['java/lang/Module/nativeAccess'])) {
      (<any> self)['java/lang/Module/nativeAccess'] = 1;
    } else {
      thread.throwNewException('Ljava/lang/IllegalCallerException;', 'Native access is not enabled for caller');
    }
  },
  'resourceVisible(Ljava/lang/String;)Z': (thread: JVMThread, self: Obj, pkg: JString) => {
    const graph = moduleGraph(thread.getBsCl()), caller = moduleCaller(thread, 'Ljava/lang/Module;');
    return graph.byMirror(self).permits(pkg.toString(), caller ? graph.owner(caller) || caller.getLoader() : null, true);
  },
  'reads(Ljava/lang/Module;)Z': (thread: JVMThread, self: Obj, other: Obj) => {
    return moduleGraph(thread.getBsCl()).byMirror(self).canRead(targetModule(thread, other));
  },
  'permits(Ljava/lang/String;Ljava/lang/Module;Z)Z': (thread: JVMThread, self: Obj, pkg: JString, other: Obj, deep: number) => {
    const graph = moduleGraph(thread.getBsCl());
    return graph.byMirror(self).permits(pkg.toString(), targetModule(thread, other), !!deep);
  },
  'uses(Ljava/lang/Class;)Z': (thread: JVMThread, self: Obj, service: JClass) =>
    moduleGraph(thread.getBsCl()).byMirror(self).canUse(service.$cls),
  'addReads0(Ljava/lang/Module;)V': (thread: JVMThread, self: Obj, other: Obj) => {
    const owner = authority(thread, self);
    if (owner) owner.extraReads.add(targetModule(thread, other));
  },
  'grant(Ljava/lang/String;Ljava/lang/Module;Z)V': (thread: JVMThread, self: Obj, pkg: JString, other: Obj, deep: number) => {
    const name = pkg.toString();
    const owner = authority(thread, self, deep ? name : undefined);
    if (!owner) return;
    if (!owner.packages.has(name)) {
      thread.throwNewException('Ljava/lang/IllegalArgumentException;', 'No package ' + name + ' in ' + owner.name);
      return;
    }
    owner.grant(name, targetModule(thread, other), !!deep);
  },
  'addUses0(Ljava/lang/Class;)V': (thread: JVMThread, self: Obj, service: JClass) => {
    if (moduleGraph(thread.getBsCl()).byMirror(self).automatic) return;
    const owner = authority(thread, self);
    if (owner) owner.extraUses.add(service.$cls);
  },
  'descriptor()Ljava/lang/module/ModuleDescriptor;': (thread: JVMThread, self: Obj) => {
    const bootstrap = thread.getBsCl(), mod = moduleGraph(bootstrap).byMirror(self);
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    bootstrap.initializeClass(thread, 'Ljava/lang/module/ModuleDescriptor;', (cls: Reference) => {
      if (!cls) return;
      if (descriptors.has(mod)) { thread.asyncReturn(descriptors.get(mod)); return; }
      const bytes = mod.descriptorBytes && util.newArrayFromData(thread, bootstrap, '[B',
        Array.from(mod.descriptorBytes).map(value => value << 24 >> 24));
      const provided = util.newArrayFromData(thread, bootstrap, '[[Ljava/lang/String;',
        Array.from(mod.providers).map(([service, providers]) => util.newArrayFromData(thread, bootstrap,
          '[Ljava/lang/String;', [service, ...providers].map(value => util.initString(bootstrap, value)))));
      const signature = 'runtime([BLjava/lang/String;Ljava/lang/String;Ljava/lang/String;[Ljava/lang/String;' +
        '[[Ljava/lang/String;)Ljava/lang/module/ModuleDescriptor;';
      (<any> cls.getConstructor(thread))[signature](thread,
        [bytes, util.initString(bootstrap, mod.name), mod.version && util.initString(bootstrap, mod.version),
          mod.mainClass && util.initString(bootstrap, mod.mainClass), strings(thread, mod.packages), provided],
        (error: JVMTypes.java_lang_Throwable, value: Obj) => {
          if (error) { thread.throwException(error); return; }
          if (!descriptors.has(mod)) descriptors.set(mod, value);
          thread.asyncReturn(descriptors.get(mod));
        });
    });
  }
};

function ensureGraph(thread: JVMThread): ModuleGraph {
  let graph = moduleGraph(thread.getBsCl());
  if (!graph) {
    graph = new ModuleGraph(thread.getJVM().getSystemClassLoader());
    graph.install();
  }
  return graph;
}

export const layerMethods = {
  'configuration0([Ljava/lang/Module;)Ljava/lang/module/Configuration;':
      (thread: JVMThread, modules: JVMTypes.JVMArray<Obj>) => {
    const bootstrap = thread.getBsCl(), graph = ensureGraph(thread);
    const paths = util.newArrayFromData(thread, bootstrap, '[Ljava/lang/String;', modules.array.map(module => {
      const source = graph.byMirror(module).source;
      return source && util.initString(bootstrap, source.getPath());
    }));
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    bootstrap.initializeClass(thread, 'Ljava/lang/module/Configuration;', (cls: Reference) => {
      if (!cls) return;
      const signature = 'runtime([Ljava/lang/Module;[Ljava/lang/String;)Ljava/lang/module/Configuration;';
      (<any> cls.getConstructor(thread))[signature](thread, [modules, paths],
        (error: JVMTypes.java_lang_Throwable, value: Obj) => {
          if (error) thread.throwException(error);
          else thread.asyncReturn(value);
        });
    });
  },
  'register(Ljava/lang/ModuleLayer;[Ljava/lang/Module;)Z':
      (thread: JVMThread, layer: Obj, modules: JVMTypes.JVMArray<Obj>) => {
    const bindings = modules.array.map((module: any) => {
      const loader = util.getLoader(thread, module['java/lang/Module/loader']);
      const binding = new RuntimeModule(module['java/lang/Module/name'].toString(), null, loader);
      binding.layer = layer;
      binding.mirror = module;
      binding.open = !!module['java/lang/Module/openModule'];
      binding.automatic = !!module['java/lang/Module/automatic'];
      module['java/lang/Module/packages'].array.forEach((pkg: JString) => binding.packages.add(pkg.toString()));
      return binding;
    });
    for (const mod of bindings) {
      const loader = mod.loader.getLoaderObject();
      if (!loader || util.getClassLoaderDefinedPackageEntries(loader).some(pkg => mod.packages.has(pkg.name))) return false;
    }
    return ensureGraph(thread).register(layer, bindings);
  },
  'readEdge(Ljava/lang/Module;Ljava/lang/Module;Z)V':
      (thread: JVMThread, self: Obj, target: Obj, added: number) => {
    const owner = moduleGraph(thread.getBsCl()).byMirror(self);
    if (added) owner.extraReads.add(targetModule(thread, target));
    else owner.reads.add(moduleGraph(thread.getBsCl()).byMirror(target));
  },
  'expose(Ljava/lang/Module;Ljava/lang/String;Ljava/lang/Module;Z)V':
      (thread: JVMThread, self: Obj, pkg: JString, target: Obj, deep: number) => {
    const owner = moduleGraph(thread.getBsCl()).byMirror(self);
    if (target) owner.grant(pkg.toString(), targetModule(thread, target), !!deep);
    else (deep ? owner.opens : owner.exports).set(pkg.toString(), new Set());
  },
  'services(Ljava/lang/Module;Ljava/lang/String;[Ljava/lang/String;)V':
      (thread: JVMThread, self: Obj, service: JString, providers: JVMTypes.JVMArray<JString>) => {
    const owner = moduleGraph(thread.getBsCl()).byMirror(self);
    if (providers) owner.providers.set(service.toString(), providers.array.map(name => name.toString()));
    else owner.uses.add(service.toString());
  },
  'namedModules()[Ljava/lang/Module;': (thread: JVMThread) => {
    const bootstrap = thread.getBsCl(), graph = ensureGraph(thread);
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    bootstrap.initializeClass(thread, 'Ljava/lang/Module;', (type: Reference) => {
      if (!type) return;
      const values = Array.from(graph.modules.values()).map(info => mirror(thread, type, info));
      thread.asyncReturn(util.newArrayFromData(thread, bootstrap, '[Ljava/lang/Module;', values));
    });
  }
};

export const serviceMethods = {
  'load(Ljava/lang/ModuleLayer;Ljava/lang/Class;)Ljava/util/ServiceLoader;':
      (thread: JVMThread, layer: Obj, service: JClass) => {
    if (!layer) {
      thread.throwNewException('Ljava/lang/NullPointerException;', '');
      return;
    }
    loadServices(thread, moduleCaller(thread), service, undefined, layer);
  }
};
