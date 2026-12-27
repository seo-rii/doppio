import {ClassData, ArrayClassData} from './ClassData';
import {ClassLoader} from './ClassLoader';
import {IClasspathItem} from './classpath';
import * as JVMTypes from '../includes/JVMTypes';

/** A descriptor from an explicit module, or the bootstrap root for the
 * retained, pre-JPMS runtime image. Loader identity is part of ownership. */
export class RuntimeModule {
  public packages = new Set<string>();
  public classes = new Set<string>();
  public requires = new Map<string, number>();
  public reads = new Set<RuntimeModule>();
  public exports = new Map<string, Set<string>>();
  public opens = new Map<string, Set<string>>();
  public uses = new Set<string>();
  public providers = new Map<string, string[]>();
  public mirror: JVMTypes.java_lang_Object = null;
  public mainClass: string = null;
  public open = false;
  public version: string = null;

  constructor(public name: string, public source: IClasspathItem, public loader: ClassLoader) {
    this.reads.add(this);
  }

  public permits(pkg: string, target: RuntimeModule, deep = false): boolean {
    if (!this.packages.has(pkg)) return false;
    if (this === target || this.open) return true;
    const matches = (targets: Set<string>) =>
      targets !== undefined && (!targets.size || target !== null && targets.has(target.name));
    return matches(this.opens.get(pkg)) || (!deep && matches(this.exports.get(pkg)));
  }
}

const layers = new WeakMap<ClassLoader, ModuleGraph>();

export class ModuleGraph {
  public modules = new Map<string, RuntimeModule>();
  public owners = new Map<string, RuntimeModule>();
  public base: RuntimeModule;

  constructor(public loader: ClassLoader) {
    this.base = new RuntimeModule('java.base', null, loader.bootstrap);
    this.modules.set(this.base.name, this.base);
  }

  public install(): void {
    layers.set(this.loader.bootstrap, this);
    layers.set(this.loader, this);
  }

  public owner(cls: ClassData): RuntimeModule {
    while (cls.getInternalName()[0] === '[') cls = (<ArrayClassData<any>> cls).getComponentClass();
    const loader = cls.getLoader();
    if (loader === this.loader.bootstrap) {
      // The retained bootstrap JAR has no module-info.class. Register its
      // actual defined packages as they are observed; never assign a user
      // class to the bootstrap module by package name.
      const pkg = cls.getPackageName();
      if (pkg && !this.base.packages.has(pkg)) {
        this.base.packages.add(pkg);
        if (/^(java|javax)\./.test(pkg)) this.base.exports.set(pkg, new Set());
      }
      return this.base;
    }
    return loader === this.loader ? this.owners.get(cls.getPackageName()) || null : null;
  }

  public byMirror(mirror: JVMTypes.java_lang_Object): RuntimeModule {
    for (const mod of Array.from(this.modules.values())) if (mod.mirror !== null && mod.mirror === mirror) return mod;
    return null;
  }
}

export function moduleGraph(loader: ClassLoader): ModuleGraph {
  return layers.get(loader) || (loader && layers.get(loader.bootstrap)) || null;
}

/** Reflection assumes readability, normal bytecode and Lookup do not. */
export function moduleAccess(caller: ClassData, target: ClassData, deep = false, reflection = false): boolean {
  const graph = moduleGraph(caller.getLoader());
  if (graph === null) return true;
  while (target.getInternalName()[0] === '[') target = (<ArrayClassData<any>> target).getComponentClass();
  const from = graph.owner(caller), to = graph.owner(target);
  if (from === to) return true;
  // The retained publicLookup has Object as its lookup class. Its
  // UNCONDITIONAL mode requires an unqualified export, without a read edge.
  if (!deep && !reflection && caller === graph.loader.bootstrap.getLoadedClass('Ljava/lang/Object;')) {
    return !to || to.permits(target.getPackageName(), null);
  }
  if (!reflection && from && !from.reads.has(to)) return false;
  return !to || to.permits(target.getPackageName(), from, deep);
}
