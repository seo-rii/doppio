# JNI on Linux Node

A host application can grant a guest a specific set of native Java methods
from a trusted Linux shared object. With no registration the VM continues
to reject shared objects. Chromium has no operating-system library loader.
Existing built-in JavaScript natives keep their normal dispatch priority.

## Building the optional bridge

Use a 64-bit little-endian Linux host with Node 24, a C compiler, libffi
development files, and JDK 25 headers. From the project root or the unpacked
npm package, run

```sh
cc -O2 -I"$JAVA_HOME/include" -I"$JAVA_HOME/include/linux" \
  native/jni_bridge.c -lffi -ldl -pthread -o /path/to/doppio-jni
```

The ordinary install does not compile or start this program. Register the
helper and library with the VM before running the guest main method.
Method keys use the internal class name, a period, the method name and its
complete JVM descriptor. An embedding application can use the following
registration in its JVM callback.

```js
vm.registerJNILibrary({
  name: 'numbers',
  helper: '/path/to/doppio-jni',
  path: '/opt/example/libnumbers.so',
  methods: ['example/Numbers.sum(II)I']
});
```

The guest calls `System.loadLibrary("numbers")` or
`System.load("/opt/example/libnumbers.so")`. The Runtime entry points
share the same registration. The granted library belongs to the first
loading class loader. Guest system properties cannot add grants.

## Trust and lifecycle

Use only trusted libraries, helpers and Java code. The helper runs with
the host account's privileges. A separate process keeps native addresses
out of the guest heap and lets the VM report a failed helper as a linkage
error. It does not sandbox C code. A library can perform host I/O or
block indefinitely. The host must ensure each registered function uses the
declared ABI and keep the executable, shared object, and dependencies under
its control.

Each library uses one helper per VM. Its control pipes are separate from
standard I/O. The VM serializes independent callers and accepts nested native
calls from a Java callback on the active thread. Local references expire
on return. Global references live until deletion or VM shutdown. Normal
shutdown requests unloading. Forced termination of an active call stops
the helper and cannot guarantee an unload hook.

## Tested behavior

Run `node ci/jni_bridge.mjs` in a development checkout with both release
builds, a C toolchain and the pinned JDKs. It compiles a single shared
object for the JDK and Node executions. The probe covers name mangling,
overloads, library initialization, native registration, object identity,
primitive and reference arrays, UTF-16 and modified UTF-8 strings, fields,
reflection, monitor operations, class definition through supplied Java
loaders (including inferred names and duplicates), nested callbacks and
exception propagation. It checks rejected names, descriptors and versions
separately. The Chromium probe checks the denial path.

The interface version follows the reference JDKs. The Java 25 profile
reports JNI 24. This version number does not imply every JNI function is
implemented. Native thread attachment, bootstrap class definition, the
full invocation API, shared direct-buffer addresses and class-loader
collection are outside this bridge. Primitive arrays travel as copies.
Each control message has a 32 MiB limit. Native applications that rely
on unsupported operations may see a linkage failure. Host integration
tests remain necessary for each library.

See the [JNI design](https://docs.oracle.com/en/java/javase/25/docs/specs/jni/design.html)
and [JNI functions](https://docs.oracle.com/en/java/javase/25/docs/specs/jni/functions.html)
for the reference interfaces.

## Java 25 scalar library lookup

The same helper supports a separate grant for fixed-signature C exports.

```js
vm.registerForeignLibrary({
  name: 'numbers',
  path: '/opt/example/libnumbers.so',
  helper: '/opt/example/jni-bridge',
  symbols: {add_delta: 'JJI', scale: 'DFD'}
});
```

In Java, use `SymbolLookup.libraryLookup("numbers", arena)` or the
registered absolute path. Each signature starts with the result kind,
followed by up to 32 input kinds. Use JVM primitive letters
`Z B C S I J F D` and `V` for a void result. For example, `JJI` takes
a 64-bit integer and a 32-bit integer and returns a 64-bit integer.
Only grant functions whose actual C ABI matches the declaration exactly.
Pointers, structures, native upcalls and variadic C functions are outside
this interface.

Overlapping lookups of a library in one VM share a helper and native state.
Closing the last arena releases the helper. The symbol and the optional
call-state segment stay acquired across each call. The comparison includes
a native `errno` value, signed zero, narrow arguments, 64-bit results,
two overlapping arenas and invocation after close. Unlisted symbols stay
hidden. JNI grants and foreign function grants are independent.
