import * as fs from 'fs';
import * as path from 'path';
import ByteStream from './ByteStream';
import {ConstantPool, ConstUTF8, ClassReference, ModuleReference, PackageReference} from './ConstantPool';
import {ConstantPoolItemType as Tag} from './enums';
import {ClassLoader} from './ClassLoader';
import {ClasspathFolder, IClasspathItem, UnindexedClasspathJar} from './classpath';
import {ModuleGraph, RuntimeModule} from './ModuleGraph';

/** Read JVMS 4.7.25-27 from the original module-info.class. Do not define
 * module-info as a Java class or treat directory names as module names. */
export function readModule(source: IClasspathItem, loader: ClassLoader): RuntimeModule {
  const bytes = source.tryLoadClassSync('module-info');
  if (!bytes) throw new Error('Missing module descriptor in ' + source.getPath());
  const input = new ByteStream(bytes), pool = new ConstantPool();
  const requireValid = (ok: boolean) => {
    if (!ok) throw new Error('Invalid module descriptor in ' + source.getPath());
  };
  requireValid(input.getUint32() === 0xcafebabe);
  const minor = input.getUint16(), major = input.getUint16();
  requireValid(major >= 53 && major <= 70 && minor === 0);
  pool.parse(input, null, major);
  const u2 = () => input.getUint16();
  const utf = (index: number) => pool.getTyped<ConstUTF8>(index, Tag.UTF8).value;
  const clazz = () => pool.getTyped<ClassReference>(u2(), Tag.CLASS).name.slice(1, -1).replace(/\//g, '.');
  const mod = () => pool.getTyped<ModuleReference>(u2(), Tag.MODULE).name;
  const pkg = () => pool.getTyped<PackageReference>(u2(), Tag.PACKAGE).name.replace(/\//g, '.');
  function list<T>(next: () => T): T[] {
    const values: T[] = [];
    for (let i = u2(); i > 0; --i) values.push(next());
    return values;
  }
  function flags(mask: number): number {
    const value = u2();
    requireValid((value & ~mask) === 0);
    return value;
  }
  requireValid(u2() === 0x8000 && clazz() === 'module-info' &&
    u2() === 0 && u2() === 0 && u2() === 0 && u2() === 0);
  let result: RuntimeModule = null, packages: string[] = null, main: string = null;
  list(() => {
    const name = utf(u2()), length = input.getUint32(), end = input.pos() + length;
    if (name === 'Module') {
      requireValid(result === null);
      result = new RuntimeModule(mod(), source, loader);
      result.open = !!(flags(0x9020) & 0x20);
      const version = u2();
      if (version) result.version = utf(version);
      list(() => {
        const dep = mod();
        requireValid(!result.requires.has(dep));
        result.requires.set(dep, flags(0x9060));
        const depVersion = u2();
        if (depVersion) utf(depVersion);
      });
      for (const table of [result.exports, result.opens]) {
        list(() => {
          const key = pkg();
          requireValid(!table.has(key));
          flags(0x9000);
          const names = list(mod);
          requireValid(new Set(names).size === names.length);
          table.set(key, new Set(names));
        });
      }
      requireValid(!result.open || !result.opens.size);
      const uses = list(clazz);
      result.uses = new Set(uses);
      requireValid(result.uses.size === uses.length);
      list(() => {
        const service = clazz(), providers = list(clazz);
        requireValid(!result.providers.has(service) && providers.length > 0 &&
          new Set(providers).size === providers.length);
        result.providers.set(service, providers);
      });
    } else if (name === 'ModulePackages') {
      requireValid(packages === null);
      packages = list(pkg);
    } else if (name === 'ModuleMainClass') {
      requireValid(main === null);
      main = clazz();
    } else input.skip(length);
    requireValid(input.pos() === end);
  });
  requireValid(!input.hasBytes() && !!result && !!result.name && result.name !== 'java.base' &&
    result.requires.has('java.base') && !(result.requires.get('java.base') & 0x60));
  result.mainClass = main;
  const jar = source instanceof UnindexedClasspathJar;
  const scan = (dir: string) => {
    const p = (jar ? '/' : '') + dir;
    for (const file of source.tryReaddirSync(p) || []) {
      if (file === 'META-INF' || file === 'module-info.class') continue;
      const entry = dir + file;
      if (!jar && fs.lstatSync(path.join(source.getPath(), entry)).isSymbolicLink()) continue;
      const stat = source.tryStatSync((jar ? '/' : '') + entry);
      if (!stat) continue;
      if (stat.isDirectory()) {
        if (file.indexOf('.') === -1) scan(entry + '/');
      } else if (file.endsWith('.class')) {
        const key = dir.slice(0, -1).replace(/\//g, '.');
        requireValid(!!key && !/^java(\.|$)/.test(key));
        result.packages.add(key);
        result.classes.add(entry.slice(0, -6).replace(/\//g, '.'));
      }
    }
  };
  scan('');
  if (packages) for (const key of packages) result.packages.add(key);
  for (const table of [result.exports, result.opens]) {
    for (const key of Array.from(table.keys())) requireValid(result.packages.has(key));
  }
  for (const providers of Array.from(result.providers.values())) {
    for (const name of providers) requireValid(result.classes.has(name));
  }
  return result;
}

/** Resolve the root's required modules, bind service providers and compute
 * readability via requires transitive. Only selected modules own packages. */
export function resolveModules(loader: ClassLoader, available: Map<string, RuntimeModule>, root: string): ModuleGraph {
  const graph = new ModuleGraph(loader), active = new Set<string>();
  const visit = (name: string) => {
    if (graph.modules.has(name)) return;
    if (active.has(name)) throw new Error('Cyclic dependence on ' + name);
    const descriptor = available.get(name);
    if (!descriptor) throw new Error('Module ' + name + ' not found');
    active.add(name);
    for (const [dep, flags] of Array.from(descriptor.requires)) if (!(flags & 0x40)) visit(dep);
    active.delete(name);
    graph.modules.set(name, descriptor);
    for (const pkg of Array.from(descriptor.packages)) {
      if (graph.owners.has(pkg)) throw new Error('Split package ' + pkg + ' in boot layer');
      graph.owners.set(pkg, descriptor);
    }
  };
  visit(root);
  // Map iteration includes modules added by newly bound providers.
  graph.modules.forEach(module => {
    module.uses.forEach(service => {
      available.forEach(provider => { if (provider.providers.has(service)) visit(provider.name); });
    });
  });
  graph.modules.forEach(module => {
    module.reads.forEach(read => {
      read.requires.forEach((flags, dep) => {
        const target = graph.modules.get(dep);
        if (target && (module === read || (flags & 0x20))) module.reads.add(target);
      });
    });
  });
  return graph;
}

export async function bootModules(loader: ClassLoader, entries: string[], spec: string): Promise<string> {
  const available = new Map<string, RuntimeModule>();
  for (const entry of entries) {
    if (!entry || !fs.existsSync(entry)) continue;
    const root = path.resolve(entry);
    const folder = fs.statSync(root).isDirectory() && !fs.existsSync(path.join(root, 'module-info.class'));
    const names = folder ? fs.readdirSync(root).sort().map(name => path.join(root, name)) : [root];
    const seen = new Set<string>();
    for (const filename of names) {
      let source: IClasspathItem;
      if (fs.statSync(filename).isDirectory() && fs.existsSync(path.join(filename, 'module-info.class'))) {
        source = new ClasspathFolder(filename);
      } else if (filename.endsWith('.jar')) {
        source = new UnindexedClasspathJar(filename);
        await new Promise<void>(done => source.initialize(done));
      } else if (folder) continue;
      else throw new Error('Unsupported module path entry ' + filename);
      const info = readModule(source, loader);
      if (seen.has(info.name)) throw new Error('Duplicate module ' + info.name);
      seen.add(info.name);
      if (!available.has(info.name)) available.set(info.name, info);
    }
  }
  const [root, requested] = spec.split('/');
  const graph = resolveModules(loader, available, root), module = graph.modules.get(root);
  const main = requested || module.mainClass;
  if (!main || spec.split('/').length > 2 || !module.classes.has(main)) {
    throw new Error('Missing main class in module ' + root);
  }
  graph.install();
  return main.replace(/\./g, '/');
}
