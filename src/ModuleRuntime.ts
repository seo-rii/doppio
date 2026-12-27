import {JVMThread} from './threading';
import {ClassData, ReferenceClassData} from './ClassData';
import {ThreadStatus} from './enums';
import * as util from './util';
import * as JVMTypes from '../includes/JVMTypes';
import {moduleGraph, moduleAccess, RuntimeModule, ModuleTarget} from './ModuleGraph';
import {layerServices, serviceProviders, ProviderList, moduleCaller} from './ModuleAccess';

type Obj = JVMTypes.java_lang_Object;
type JClass = JVMTypes.java_lang_Class;
type JString = JVMTypes.java_lang_String;
type Exception = JVMTypes.java_lang_Throwable;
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
      info && info !== layer.base && !info.classes.has(binary)) return null;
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
      if (!descriptors.has(mod)) {
        const value: any = new (cls.getConstructor(thread))(thread), prefix = 'java/lang/module/ModuleDescriptor/';
        value[prefix + 'name'] = util.initString(bootstrap, mod.name);
        value[prefix + 'main'] = mod.mainClass && util.initString(bootstrap, mod.mainClass);
        value[prefix + 'version'] = mod.version && util.initString(bootstrap, mod.version);
        value[prefix + 'open'] = mod.open ? 1 : 0;
        value[prefix + 'automatic'] = mod.automatic ? 1 : 0;
        value[prefix + 'packages'] = strings(thread, mod.packages);
        value[prefix + 'uses'] = strings(thread, mod.uses);
        descriptors.set(mod, value);
      }
      thread.asyncReturn(descriptors.get(mod));
    });
  }
};

export const layerMethods = {
  'namedModules()[Ljava/lang/Module;': (thread: JVMThread) => {
    const bootstrap = thread.getBsCl(), graph = moduleGraph(bootstrap);
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    bootstrap.initializeClass(thread, 'Ljava/lang/Module;', (type: Reference) => {
      if (!type) return;
      const values = graph ? Array.from(graph.modules.values()).map(info => mirror(thread, type, info)) : [];
      thread.asyncReturn(util.newArrayFromData(thread, bootstrap, '[Ljava/lang/Module;', values));
    });
  }
};

function serviceError(thread: JVMThread, reason: string): void {
  thread.throwNewException('Ljava/util/ServiceConfigurationError;', reason);
}

export const serviceMethods = {
  'load(Ljava/lang/ModuleLayer;Ljava/lang/Class;)Ljava/util/ServiceLoader;':
      (thread: JVMThread, layer: Obj, service: JClass) => {
    if (!layer || !service) {
      thread.throwNewException('Ljava/lang/NullPointerException;', '');
      return;
    }
    const bootstrap = thread.getBsCl(), graph = moduleGraph(bootstrap);
    const caller = moduleCaller(thread), source = graph && caller && graph.owner(caller);
    const name = service.$cls.getExternalName();
    if (source && (!source.canUse(service.$cls) || !moduleAccess(caller, service.$cls))) {
      serviceError(thread, source.name + ' cannot use ' + name);
      return;
    }
    const list: ProviderList = {service: service.$cls, entries: []};
    if (graph) graph.modules.forEach(owner => {
      const providers = owner.providers.get(name);
      if (providers) providers.forEach(provider => list.entries.push({owner, name: provider}));
    });
    // Retain the guest ServiceLoader object and its stock classpath methods.
    // A private association selects the layer-specific iterator and reload.
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    bootstrap.initializeClass(thread, 'Ljava/util/DoppioLayerServices;', (helper: Reference) => {
      if (!helper) return;
      const type = <Reference> bootstrap.getInitializedClass(thread, 'Ljava/util/ServiceLoader;');
      const loader: any = new (type.getConstructor(thread))(thread);
      loader['<init>(Ljava/lang/Class;Ljava/lang/ClassLoader;)V'](thread,
        [service, service.$cls.getLoader().getLoaderObject()], (error: Exception) => {
          if (error) { thread.throwException(error); return; }
          const instance: any = new (helper.getConstructor(thread))(thread);
          instance['<init>(I)V'](thread, [list.entries.length], (failure: Exception) => {
            if (failure) { thread.throwException(failure); return; }
            serviceProviders.set(instance, list);
            layerServices.set(loader, instance);
            thread.asyncReturn(loader);
          });
        });
    });
  }
};

export const providerMethods = {
  'create(I)Ljava/lang/Object;': (thread: JVMThread, helper: Obj, index: number) => {
    const list = serviceProviders.get(helper), entry = list && list.entries[index];
    if (!entry || !entry.owner.classes.has(entry.name)) {
      serviceError(thread, entry ? 'Missing provider ' + entry.name : 'No matching provider declaration');
      return;
    }
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    entry.owner.loader.initializeClass(thread, util.int_classname(entry.name), (cls: Reference) => {
      if (!cls) return;
      const graph = moduleGraph(thread.getBsCl());
      if (graph.owner(cls) !== entry.owner || !cls.accessFlags.isPublic()) {
        serviceError(thread, 'Invalid provider class ' + entry.name);
        return;
      }
      // A META-INF/services provider in an automatic module follows
      // the constructor contract even if it also declares provider().
      const factory = entry.owner.automatic ? [] : cls.getMethods().filter(method => method.name === 'provider' &&
        !method.parameterTypes.length && method.accessFlags.isPublic() && method.accessFlags.isStatic());
      const accept = (error: Exception, value: Obj) => {
        if (error || !value || !value.getClass().isCastable(list.service)) serviceError(thread, entry.name);
        else thread.asyncReturn(value);
      };
      if (factory.length === 1) {
        (<any> cls.getConstructor(thread))[factory[0].fullSignature](thread, [], accept);
        return;
      }
      const ctor = cls.getDeclaredMethod('<init>()V');
      if (factory.length || !ctor || !ctor.accessFlags.isPublic() || cls.accessFlags.isAbstract() ||
          !cls.isCastable(list.service)) {
        serviceError(thread, 'Invalid provider ' + entry.name + ' for ' + list.service.getExternalName());
        return;
      }
      const value: any = new (cls.getConstructor(thread))(thread);
      value['<init>()V'](thread, [], (error: Exception) => accept(error, value));
    }, true);
  }
};
