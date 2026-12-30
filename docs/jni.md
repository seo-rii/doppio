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

## Native threads and shared direct buffers

For applications that must share native storage or attach pthreads, build
the optional Node-API binding against the headers for the host Node release.

```sh
cc -O2 -fPIC -shared -I"$NODE_INCLUDE_DIR" \
  -I"$JAVA_HOME/include" -I"$JAVA_HOME/include/linux" \
  native/jni_node.c -lffi -ldl -pthread -o /path/to/doppio-jni.node
```

In the registration example above replace the `helper` property with
`binding: '/path/to/doppio-jni.node'`. Exactly one transport is required.
This choice loads C code in the embedding Node process. A native fault can
terminate the entire process. Only use the binding with trusted code and
a reviewed library. Neither transport is available in the browser.

The binding gives each attached pthread its own JNI environment, callback
stream, local references, pending exception and Java platform thread. The
attachment arguments supply the group and name. Native code must detach
each worker before it exits, and join workers before unloading the library.
Detaching inside a Java-to-native callback returns `JNI_ERR`. Ordinary and
daemon attachment, nested callbacks, release of JNI monitors at detach
and Java join are exercised on both release profiles. A pending exception at
detach runs the attached thread's uncaught exception handler before the
thread exits. The handler can call back into the library. Reattaching
the same pthread creates a new Java thread.

Direct buffers share the original byte storage. Guest offsets are translated
inside the binding. Java receives no host pointer. As with the JDK, the
native creator must keep storage passed to `NewDirectByteBuffer` alive until
all Java views are gone. Do not retain a pointer to Java-owned memory beyond
the buffer's lifetime. The optional binding retains borrowed buffer views
until the VM is released and keeps loaded code mapped for process lifetime.
For Java 25, live arena allocations also support JNI access through
`MemorySegment.asByteBuffer()`, including slices and typed views. A confined
allocation must belong to the calling Java thread. Closing an arena prevents
new access and defers reuse of borrowed bytes until active JNI frames return.
Do not retain the address after return.
The separate helper reports direct buffer access unavailable and cannot
attach foreign pthreads.

## Trust and lifecycle

Use only trusted libraries, helpers and Java code. The helper runs with
the host account's privileges. A separate process keeps native addresses
out of the guest heap and lets the VM report a failed helper as a linkage
error. It does not sandbox C code. A library can perform host I/O or
block indefinitely. The host must ensure each registered function uses the
declared ABI and keep the executable, shared object, and dependencies under
its control.

In separate-process mode each library uses one helper per VM. Its control pipes are separate from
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
implemented. Bootstrap class definition, the
full invocation API and class-loader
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

## Java 25 in-process C calls

Use the same Node-API binding built above for Java 25 libraries that
need aggregate types, pointers, variable arguments or callbacks. Each
registration chooses one transport. The binding runs in the host process
and requires trusted Java and native code.

```js
vm.registerForeignLibrary({
  name: 'layouts',
  path: '/opt/example/liblayouts.so',
  binding: '/path/to/doppio-jni.node',
  symbols: {
    adjust: '{ID}{ID}D',
    mark: 'PP',
    accumulate: 'DI:DDD',
    transform: 'I(II)I'
  }
});
```

The binding uses libffi's default calling convention on 64-bit
little-endian Linux. In addition to the scalar letters above it accepts

* Braces for naturally aligned structures. `{ID}` describes a 32-bit
  integer and a double. Specify the four padding bytes in the Java
  layout. The binding checks the offsets before calling C. Nest braces
  for substructures or a fixed array, as in `{{III}}` for a structure
  containing three integers in an array. On Linux x86-64, unions without pointers
  can combine different widths, arrays and natural structures. Use one
  field per alignment-sized storage unit with integer precedence in each
  unit. For example, a union of a double and an int uses `{J}`. The union
  of `{ID}` and a two-double array uses `{JD}`.
* `P` for a null pointer or a live native segment. A returned pointer
  must point into an input segment. Doppio returns an alias of that segment
  with the target layout's size. Pointer fields of by-value structures, including nested structures,
  use the same rule. Store the target with a typed address store. Only a
  private copy for the call carries C addresses. The binding translates
  all pointer fields on return before updating the destination. Raw
  numeric addresses and foreign allocations of unknown size are unsupported.
* A colon before the promoted variadic arguments. Each registration fixes
  one signature and one arity, including the variadic part.
* Parentheses for a callback signature with scalar, pointer or group carriers.
  For example, `{ID}({ID}{ID}I){ID}` takes a callback and a structure.
  The callback accepts a structure and an integer and returns a structure.
  Each by-value argument has independent storage scoped to its invocation.
  The result is copied back before that storage is released. Pass a Java upcall stub in
  the corresponding address argument. Calls back into Java must be synchronous
  on the calling native thread. The callback can read and return pointers
  into the downcall input segments, including interior pointers. Use an
  address layout with a target to bound each view. Nested calls into
  the library are supported. Arguments and results can also contain
  nested pointer fields. Each one must be null or refer to held input
  memory. An untracked incoming address prevents callback dispatch, and
  an invalid return is rejected before passing any pointers back to C.

For a pointer to primitive array storage use `Linker.Option.critical(true)`.
Direct byte buffers, including slices, can also back native segments.
Heap segments can supply by-value structures without the critical option.
The binding shares typed array storage directly. Java long arrays use
one temporary mirror per array per call, merging changes on return.
Overlapping slices of a long array share that mirror. As with other
critical functions, native code must return promptly without calling Java.

A function must respect the size and access rights of every buffer and
must never retain the pointers or callbacks after returning. The symbol
arena, argument segments, result storage and optional call-state segment
are held for the call. Doppio rejects guest declarations incompatible
with the registration. It cannot verify a registration against C source.
Use up to 32 arguments and 512 characters per signature. The [native probes](https://github.com/seo-rii/doppio/blob/modern/ci/library_probes/NativeLayouts.java)
include a struct return with an allocator and captured errno.
