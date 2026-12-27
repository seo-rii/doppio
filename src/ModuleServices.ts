import {ClassData, ReferenceClassData} from './ClassData';
import {sameRuntimePackage} from './ClassAccess';
import {JVMThread} from './threading';
import {ThreadStatus} from './enums';
import {Method} from './methods';
import * as JVMTypes from '../includes/JVMTypes';
import {moduleGraph, moduleAccess, RuntimeModule} from './ModuleGraph';

type Obj = JVMTypes.java_lang_Object;
type Loader = JVMTypes.java_lang_ClassLoader;
type Reference = ReferenceClassData<Obj>;
type Exception = JVMTypes.java_lang_Throwable;

interface ProviderList {
  service: ClassData;
  entries: {owner: RuntimeModule; name: string}[];
}

// Authority comes from VM-owned associations, never guest-supplied names.
export const serviceProviders = new WeakMap<Obj, ProviderList>();
const layerServices = new WeakMap<Obj, Obj>();
const pathServices = new WeakMap<Obj, Obj>();

function visibleTo(loader: Loader, owner: RuntimeModule): boolean {
  // ClassLoader-based discovery visits the specified loader and its
  // ancestors. A disconnected loader must not see system providers.
  const target = owner.loader.getLoaderObject();
  while (loader && loader !== target) loader = loader['java/lang/ClassLoader/parent'];
  return loader === target;
}

/** The layer overload has no class-path tail. The loader overloads use
 * the supplied loader (system for null), including a thread context loader. */
export function loadServices(thread: JVMThread, caller: ClassData, service: JVMTypes.java_lang_Class,
                             requested?: Loader): void {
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
  const path = requested === undefined ? null : requested || graph.loader.getLoaderObject();
  const list: ProviderList = {service: type, entries: []};
  if (graph) graph.modules.forEach(owner => {
    if (path && !visibleTo(path, owner)) return;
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
            const legacy = instance['java/util/DoppioLayerServices/path'];
            if (legacy) pathServices.set(legacy, instance);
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
    // Calls from the retained runtime, including the helper's own path
    // loader construction, continue through the original implementation.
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
  // In the retained class library the lazy iterator calls a static accessor
  // to parse each configuration URL. Preserve the stock parser and skip
  // named classes before any class-path constructor can run.
  if (method.isStatic && method.signature.slice(method.name.length) ===
      '(Ljava/util/ServiceLoader;Ljava/lang/Class;Ljava/net/URL;)Ljava/util/Iterator;') {
    const helper: any = pathServices.get(locals[0]);
    if (!helper) return false;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    locals[0]['parse(Ljava/lang/Class;Ljava/net/URL;)Ljava/util/Iterator;'](thread,
      [locals[1], locals[2]], (error: Exception, names: Obj) => {
        if (error) { thread.throwException(error); return; }
        helper['filter(Ljava/util/Iterator;)Ljava/util/Iterator;'](thread, [names], (failure: Exception, value: Obj) => {
          if (failure) thread.throwException(failure);
          else thread.asyncReturn(value);
        });
      });
    return true;
  }
  return false;
}
