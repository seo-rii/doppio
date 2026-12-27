import * as fs from 'fs';
import * as path from 'path';
import ByteStream from './ByteStream';
import {ConstantPool, ConstUTF8, ClassReference, ModuleReference, PackageReference} from './ConstantPool';
import {ConstantPoolItemType as Tag, TriState} from './enums';
import {ClassLoader} from './ClassLoader';
import {ClasspathFolder, IClasspathItem, UnindexedClasspathJar} from './classpath';
import {ModuleGraph, RuntimeModule} from './ModuleGraph';

const keywords = new Set(('abstract assert boolean break byte case catch char class const continue default do double ' +
  'else enum extends final finally float for goto if implements import instanceof int interface long native new ' +
  'package private protected public return short static strictfp super switch synchronized this throw throws ' +
  'transient try void volatile while _ true false null').split(' '));
const javaIdentifier = new RegExp('^[\\p{L}\\p{Nl}\\p{Sc}\\p{Pc}][\\p{L}\\p{Nl}\\p{Sc}\\p{Pc}\\p{Mn}\\p{Mc}\\p{Nd}\\p{Cf}]*$', 'u');

function validName(name: string): boolean {
  return name.split('.').every(part => javaIdentifier.test(part) && !keywords.has(part));
}

/** Derive an automatic descriptor only for a JAR without module-info.
 * Read the manifest main section, never per-entry attributes. */
function automaticModule(jar: UnindexedClasspathJar, loader: ClassLoader): RuntimeModule {
  const read = (file: string) => jar.getFS().getCentralDirectoryEntry(file).getData();
  const manifest = '/META-INF/MANIFEST.MF';
  const attributes = new Map<string, string>();
  if (jar.tryStatSync(manifest)) {
    // Manifest continuation lines may divide a UTF-8 code point.
    const bytes = read(manifest).toString('latin1').replace(/(?:\r\n|\n|\r) /g, '');
    for (const line of Buffer.from(bytes, 'latin1').toString('utf8').split(/\r\n|\n|\r/)) {
      if (!line) break;
      const separator = line.indexOf(': ');
      if (separator < 1) throw new Error('Invalid manifest in ' + jar.getPath());
      attributes.set(line.slice(0, separator).toLowerCase(), line.slice(separator + 2));
    }
  }
  const file = path.basename(jar.getPath(), '.jar');
  const suffix = file.search(/-[0-9]+(?:\.|$)/);
  const base = suffix < 0 ? file : file.slice(0, suffix);
  const name = attributes.has('automatic-module-name') ? attributes.get('automatic-module-name') :
    base.replace(/[^A-Za-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
  if (!validName(name) || name === 'java.base') throw new Error('Invalid automatic module name: ' + name);
  const result = new RuntimeModule(name, jar, loader);
  result.automatic = true;
  result.requires.set('java.base', 0x8000);
  if (suffix >= 0) result.version = file.slice(suffix + 1);
  scanPackages(result);
  const main = (attributes.get('main-class') || '').trim().replace(/\//g, '.');
  if (validName(main) && result.packages.has(main.slice(0, main.lastIndexOf('.')))) result.mainClass = main;

  const dir = '/META-INF/services/';
  for (const service of jar.tryReaddirSync(dir) || []) {
    if (!validName(service) || !jar.tryStatSync(dir + service).isFile()) continue;
    const providers: string[] = [];
    for (const line of read(dir + service).toString('utf8').split(/\r\n|\n|\r/)) {
      const provider = line.split('#', 1)[0].trim();
      if (!provider) continue;
      if (!validName(provider) || !result.packages.has(provider.slice(0, provider.lastIndexOf('.')))) {
        throw new Error('Invalid provider ' + provider + ' in module ' + name);
      }
      providers.push(provider);
    }
    if (providers.length) result.providers.set(service, providers);
  }
  return result;
}

/** Read JVMS 4.7.25-27 from the original module-info.class. Do not define
 * module-info as a Java class or treat directory names as module names. */
export function readModule(source: IClasspathItem, loader: ClassLoader): RuntimeModule {
  const bytes = source.tryLoadClassSync('module-info');
  if (!bytes) {
    if (source instanceof UnindexedClasspathJar && source.hasClass('module-info') === TriState.FALSE &&
        source.getFS()) return automaticModule(source, loader);
    throw new Error('Missing module descriptor in ' + source.getPath());
  }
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
  result.descriptorBytes = bytes;
  scanPackages(result);
  if (packages) for (const key of packages) result.packages.add(key);
  for (const table of [result.exports, result.opens]) {
    for (const key of Array.from(table.keys())) requireValid(result.packages.has(key));
  }
  for (const providers of Array.from(result.providers.values())) {
    for (const name of providers) requireValid(result.classes.has(name));
  }
  return result;
}

function scanPackages(result: RuntimeModule): void {
  const source = result.source, jar = source instanceof UnindexedClasspathJar;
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
        if (!key || /^java(\.|$)/.test(key)) throw new Error('Invalid package in ' + source.getPath());
        if (result.automatic && !validName(key)) continue;
        result.packages.add(key);
        result.classes.add(entry.slice(0, -6).replace(/\//g, '.'));
      }
    }
  };
  scan('');
}

/** Resolve the root's required modules, bind service providers and compute
 * readability via requires transitive. Only selected modules own packages. */
export function resolveModules(loader: ClassLoader, available: Map<string, RuntimeModule>, root: string): ModuleGraph {
  const graph = new ModuleGraph(loader), active = new Set<string>();
  const automatics = Array.from(available.values()).filter(info => info.automatic);
  let automaticSelected = false;
  const visit = (name: string) => {
    if (graph.modules.has(name)) return;
    if (active.has(name)) throw new Error('Cyclic dependence on ' + name);
    const descriptor = available.get(name);
    if (!descriptor) throw new Error('Module ' + name + ' not found');
    active.add(name);
    for (const [dep, flags] of Array.from(descriptor.requires)) if (!(flags & 0x40)) visit(dep);
    active.delete(name);
    graph.modules.set(name, descriptor);
    // Resolving one automatic module selects all observable automatic
    // modules, even if the first was selected through service binding.
    if (descriptor.automatic && !automaticSelected) {
      automaticSelected = true;
      automatics.forEach(other => visit(other.name));
    }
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
    if (module.automatic) graph.modules.forEach(target => module.reads.add(target));
    module.reads.forEach(read => {
      // Reads of an automatic module imply reads of the other automatic
      // modules. Its own universal readability does not otherwise propagate.
      if (read.automatic) automatics.forEach(other => module.reads.add(other));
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
