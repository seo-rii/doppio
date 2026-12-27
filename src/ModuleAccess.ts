import {JVMThread} from './threading';
import {Method} from './methods';
import {ClassData} from './ClassData';
import {ThreadStatus} from './enums';
import * as JVMTypes from '../includes/JVMTypes';
import {moduleGraph, moduleAccess, RuntimeModule} from './ModuleGraph';

type Obj = JVMTypes.java_lang_Object;
export interface ProviderList {
  service: ClassData;
  entries: {owner: RuntimeModule; name: string}[];
}

// Do not expose authority through a guest-settable field or a provider name.
export const layerServices = new WeakMap<Obj, Obj>();
export const serviceProviders = new WeakMap<Obj, ProviderList>();

export function moduleCaller(thread: JVMThread, wrapper?: string): ClassData {
  const trace = thread.getStackTrace(), bootstrap = thread.getBsCl();
  for (let i = trace.length - 2; i >= 0; --i) {
    const cls = trace[i].method.cls;
    if (cls.getLoader() === bootstrap && cls.getInternalName() === wrapper) continue;
    if (cls.getLoader() !== bootstrap ||
        !/^L(java\/lang\/reflect\/|sun\/reflect\/|java\/lang\/invoke\/)/.test(cls.getInternalName())) return cls;
  }
  return null;
}

/** Guard the retained Java 8 reflection implementation before its public
 * fast path. All other Java language checks, including nest and protected
 * access checks, continue through the original method. */
export function moduleEntry(thread: JVMThread, method: Method, locals: any[]): boolean {
  const bootstrap = thread.getBsCl();
  const layer = moduleGraph(bootstrap);
  if (!layer || method.cls.getLoader() !== bootstrap) return false;
  const owner = method.cls.getInternalName(), name = method.name;
  if (owner === 'Ljava/lang/ClassLoader;' && name === 'loadClass' &&
      locals[0] === layer.loader.getLoaderObject() && locals[1]) {
    const binary = locals[1].toString();
    const mod = layer.owners.get(binary.substring(0, binary.lastIndexOf('.')));
    if (!mod || /[\\/;\[]/.test(binary)) return false;
    const descriptor = 'L' + binary.replace(/\./g, '/') + ';';
    const complete = (cls: ClassData) => { if (cls) thread.asyncReturn(cls.getClassObject(thread)); };
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    if (locals[2]) layer.loader.resolveClass(thread, descriptor, complete, true);
    else layer.loader.loadClass(thread, descriptor, complete, true);
    return true;
  }
  if (owner === 'Ljava/lang/invoke/MethodHandles$Lookup;' &&
      (name === 'accessClass' || name.indexOf('unreflect') === 0) && locals[1]) {
    const lookup = locals[0], source = lookup['java/lang/invoke/MethodHandles$Lookup/lookupClass'];
    const arg = locals[1];
    if (!source || lookup['java/lang/invoke/MethodHandles$Lookup/allowedModes'] === -1 ||
        arg['java/lang/reflect/AccessibleObject/override']) return false;
    const target = name === 'accessClass' ? arg : arg[arg.getClass().getInternalName().slice(1, -1) + '/clazz'];
    if (!target || moduleAccess(source.$cls, target.$cls)) return false;
    thread.throwNewException('Ljava/lang/IllegalAccessException;', 'Inaccessible target ' + target.$cls.getExternalName());
    return true;
  }
  if (owner === 'Ljava/util/ServiceLoader;' && (name === 'iterator' || name === 'reload')) {
    const helper: any = layerServices.get(locals[0]);
    if (!helper) return false;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    helper[method.signature](thread, [], (error: JVMTypes.java_lang_Throwable, value: Obj) => {
      if (error) thread.throwException(error);
      else thread.asyncReturn(value);
    });
    return true;
  }
  const accessible = owner === 'Ljava/lang/reflect/AccessibleObject;';
  const enable = accessible && (name === 'trySetAccessible' || name === 'setAccessible');
  const test = accessible && (name === 'trySetAccessible' || name === 'canAccess');
  if (!enable && !test &&
      !(owner === 'Ljava/lang/reflect/Method;' && name === 'invoke') &&
      !(owner === 'Ljava/lang/reflect/Constructor;' && name === 'newInstance') &&
      !(owner === 'Ljava/lang/reflect/Field;' && /^(get|set)(Boolean|Byte|Char|Short|Int|Long|Float|Double)?$/.test(name)) &&
      !(owner === 'Ljava/lang/Class;' && name === 'newInstance')) return false;
  if (name === 'setAccessible' && !locals[1]) return false;
  const caller = moduleCaller(thread);
  if (!caller) return false;
  const members: any[] = method.accessFlags.isStatic() ? locals[0] && locals[0].array : [locals[0]];
  if (!members) return false;
  for (const member of members) {
    if (!member || member['java/lang/reflect/AccessibleObject/override'] && name !== 'setAccessible') continue;
    const prefix = member.getClass().getInternalName().slice(1, -1) + '/';
    const declaring: JVMTypes.java_lang_Class = owner === 'Ljava/lang/Class;' ? member : member[prefix + 'clazz'];
    if (!declaring) continue;
    const target = declaring.$cls;
    const publicMember = target.accessFlags.isPublic() && (member[prefix + 'modifiers'] & 1) !== 0;
    if (moduleAccess(caller, target, enable && !publicMember, true)) continue;
    if (name === 'canAccess') {
      // Preserve the original receiver checks and IllegalArgumentException
      // before reporting a module denial, even for an inaccessible member.
      const receiver = locals[1];
      const instance = prefix !== 'java/lang/reflect/Constructor/' && !(member[prefix + 'modifiers'] & 0x0008);
      if (instance ? receiver === null || !receiver.getClass().isCastable(target) : receiver !== null) return false;
    }
    if (test) thread.asyncReturn(0);
    else thread.throwNewException(enable ? 'Ljava/lang/reflect/InaccessibleObjectException;' :
      'Ljava/lang/IllegalAccessException;', caller.getExternalName() + ' cannot access ' + target.getExternalName());
    return true;
  }
  return false;
}
