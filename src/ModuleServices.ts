import {ClassData, ReferenceClassData} from './ClassData';
import {sameRuntimePackage} from './ClassAccess';
import {JVMThread} from './threading';
import {ThreadStatus} from './enums';
import {Method} from './methods';
import * as util from './util';
import * as JVMTypes from '../includes/JVMTypes';
import {moduleGraph, moduleAccess, RuntimeModule} from './ModuleGraph';

type Obj = JVMTypes.java_lang_Object;
type Loader = JVMTypes.java_lang_ClassLoader;
type Reference = ReferenceClassData<Obj>;
type Exception = JVMTypes.java_lang_Throwable;

interface ProviderList {
  service: ClassData;
  loader?: Obj;
  entries: {owner: RuntimeModule; name: string; resolved?: Reference; factory?: Method}[];
}

// Authority comes from VM-owned associations, never guest-supplied names.
const serviceProviders = new WeakMap<Obj, ProviderList>();
const layerServices = new WeakMap<Obj, Obj>();

/** The layer overload has no class-path tail. The loader overloads use
 * the supplied loader (system for null), including a thread context loader. */
export function loadServices(thread: JVMThread, caller: ClassData, service: JVMTypes.java_lang_Class,
                             requested?: Loader, layer?: Obj): void {
  if (!service) {
    thread.throwNewException('Ljava/lang/NullPointerException;', '');
    return;
  }
  const bootstrap = thread.getBsCl(), graph = moduleGraph(bootstrap);
  const source = graph && caller && graph.owner(caller), type = service.$cls;
  const name = type.getExternalName();
  // Like reflection, service-type access assumes readability but still
  // requires a visible class, an exported package and (if named) uses.
  if (!caller || (!type.accessFlags.isPublic() && !sameRuntimePackage(caller, type)) ||
      !moduleAccess(caller, type, false, true) || (source && !source.canUse(type))) {
    thread.throwNewException('Ljava/util/ServiceConfigurationError;', 'Cannot use ' + name);
    return;
  }
  const path = requested === undefined ? null : requested || thread.getJVM().getSystemClassLoader().getLoaderObject();
  const list: ProviderList = {service: type, entries: []};
  const candidates = new Set<RuntimeModule>();
  if (graph && layer) graph.forLayer(layer).forEach(owner => candidates.add(owner));
  if (graph && path) {
    // A layer may have a different loader for each module. Providers in
    // that layer are visible to its loaders, not to their ancestors.
    for (let loader = path; loader; loader = loader['java/lang/ClassLoader/parent']) {
      graph.forLoader(util.getLoader(thread, loader)).forEach(owner => {
        if (owner.layer) graph.forLayer(owner.layer).forEach(mod => candidates.add(mod));
        else candidates.add(owner);
      });
    }
  }
  candidates.forEach(owner => {
    const providers = owner.providers.get(name);
    if (providers) providers.forEach(provider => list.entries.push({owner, name: provider}));
  });

  thread.setStatus(ThreadStatus.ASYNC_WAITING);
  bootstrap.initializeClass(thread, 'Ljava/util/DoppioLayerServices;', (helper: Reference) => {
    if (!helper) return;
    const cls = <Reference> bootstrap.getInitializedClass(thread, 'Ljava/util/ServiceLoader;');
    const loader: any = new (cls.getConstructor(thread))(thread);
    loader['<init>(Ljava/lang/Class;Ljava/lang/ClassLoader;)V'](thread,
      [service, path || type.getLoader().getLoaderObject()], (error: Exception) => {
        if (error) { thread.throwException(error); return; }
        const instance: any = new (helper.getConstructor(thread))(thread);
        instance['<init>(ILjava/lang/Class;Ljava/lang/ClassLoader;)V'](thread,
          [list.entries.length, service, path], (failure: Exception) => {
            if (failure) { thread.throwException(failure); return; }
            list.loader = loader;
            serviceProviders.set(instance, list);
            layerServices.set(loader, instance);
            thread.asyncReturn(loader);
          });
      });
  });
}

export function serviceEntry(thread: JVMThread, caller: ClassData, method: Method, locals: any[]): boolean {
  if (method.signature === 'load(Ljava/lang/Class;)Ljava/util/ServiceLoader;' ||
      method.signature === 'load(Ljava/lang/Class;Ljava/lang/ClassLoader;)Ljava/util/ServiceLoader;') {
    // Bootstrap initialization can request services before the application
    // loader exists. Preserve the retained VM's initialization sequence.
    if (caller && caller.getLoader() === thread.getBsCl()) return false;
    const requested = method.parameterTypes.length === 1 ?
      thread.getJVMObject()['java/lang/Thread/contextClassLoader'] : locals[1];
    loadServices(thread, caller, locals[0], requested || null);
    return true;
  }
  if (method.name === 'iterator' || method.name === 'reload') {
    const helper: any = layerServices.get(locals[0]);
    if (!helper) return false;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    helper[method.signature](thread, [], (error: Exception, value: Obj) => {
      if (error) thread.throwException(error);
      else thread.asyncReturn(value);
    });
    return true;
  }
  return false;
}

// A loader created internally by the retained runtime can also be handed
// to user code. Attach its class-path search lazily on the first stream.
export const providerMethods = {
  'state(Ljava/util/ServiceLoader;)Ljava/util/DoppioLayerServices;': (thread: JVMThread, loader: Obj) => {
    const known = layerServices.get(loader);
    if (known) return known;
    const helper = <Reference> thread.getBsCl().getInitializedClass(thread, 'Ljava/util/DoppioLayerServices;');
    const service: JVMTypes.java_lang_Class = (<any> loader)['java/util/ServiceLoader/service'];
    const instance: any = new (helper.getConstructor(thread))(thread);
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    instance['<init>(ILjava/lang/Class;Ljava/lang/ClassLoader;)V'](thread,
      [0, service, (<any> loader)['java/util/ServiceLoader/loader']], (error: Exception) => {
        if (error) { thread.throwException(error); return; }
        serviceProviders.set(instance, {service: service.$cls, loader, entries: []});
        layerServices.set(loader, instance);
        thread.asyncReturn(instance);
      });
  },

  // Parse the real resource using the retained ServiceLoader's UTF-8
  // configuration reader. Each search has its own duplicate-name set.
  'parse(Ljava/net/URL;)Ljava/util/Iterator;': (thread: JVMThread, helper: Obj, url: Obj) => {
    const list = serviceProviders.get(helper);
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    (<any> list.loader)['parse(Ljava/lang/Class;Ljava/net/URL;)Ljava/util/Iterator;'](thread,
      [list.service.getClassObject(thread), url], (error: Exception, names: Obj) => {
        if (error) thread.throwException(error);
        else thread.asyncReturn(names);
      });
  },

  // Resolution and validation never initialize the class. A declared
  // factory contributes its return type, not the factory holder's class.
  'providerType(I)Ljava/lang/Class;': (thread: JVMThread, helper: Obj, index: number) => {
    const list = serviceProviders.get(helper), entry = list && list.entries[index];
    const invalid = () => thread.throwNewException('Ljava/util/ServiceConfigurationError;',
      entry ? 'Invalid provider ' + entry.name + ' for ' + list.service.getExternalName() : 'Unknown provider');
    if (!entry || !entry.owner.layer && !entry.owner.classes.has(entry.name)) { invalid(); return; }
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    const loader = entry.owner.loader;
    loader.resolveClass(thread, util.int_classname(entry.name), (cls: Reference) => {
      if (!cls) return;
      if (moduleGraph(thread.getBsCl()).owner(cls) !== entry.owner || !cls.accessFlags.isPublic()) {
        invalid();
        return;
      }
      // Automatic modules have the same constructor-only contract as
      // class-path configurations, even if a provider() method exists.
      const factories = entry.owner.automatic ? [] : cls.getMethods().filter(method =>
        method.name === 'provider' && !method.parameterTypes.length && method.accessFlags.isPublic() &&
        method.accessFlags.isStatic());
      if (factories.length > 1) { invalid(); return; }
      const factory = factories[0];
      const accept = (type: ClassData) => {
        if (!type) return;
        if (!type.isCastable(list.service)) { invalid(); return; }
        entry.factory = factory;
        entry.resolved = cls;
        thread.asyncReturn(type.getClassObject(thread));
      };
      if (factory) {
        loader.resolveClass(thread, factory.returnType, accept);
      } else {
        const ctor = cls.getDeclaredMethod('<init>()V');
        if (!ctor || !ctor.accessFlags.isPublic()) { invalid(); return; }
        accept(cls);
      }
    });
  },

  // Only entries validated for this helper may instantiate hidden providers.
  // Propagate the actual failure to the Java handle for cause preservation.
  'create(I)Ljava/lang/Object;': (thread: JVMThread, helper: Obj, index: number) => {
    const list = serviceProviders.get(helper), entry = list && list.entries[index];
    if (!entry || !entry.resolved) {
      thread.throwNewException('Ljava/util/ServiceConfigurationError;', 'Unresolved provider');
      return;
    }
    const cls = entry.resolved;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    cls.initialize(thread, initialized => {
      if (!initialized) return;
      const accept = (error: Exception, value: Obj) => {
        if (error) thread.throwException(error);
        else thread.asyncReturn(value);
      };
      if (entry.factory) {
        (<any> cls.getConstructor(thread))[entry.factory.fullSignature](thread, [], accept);
      } else if (cls.accessFlags.isAbstract()) {
        thread.throwNewException('Ljava/lang/InstantiationException;', entry.name);
      } else {
        const value: any = new (cls.getConstructor(thread))(thread);
        value['<init>()V'](thread, [], (error: Exception) => accept(error, value));
      }
    });
  }
};
