# Modern TimeUnit design

## Runtime and compiler image

Both loaders start from the retained SDK's `TimeUnit.class`. In that SDK
each constant has its own anonymous class, the root enum is abstract, and
its scalar conversion methods throw `AbstractMethodError`. The locked Java
21 and 25 runtimes use a final enum. All seven constants have the same
runtime class.

The overlay constructs each constant through the original private enum
constructor. It preserves the field table, names, ordinals, value lookup,
values array, and the original code and exception metadata of
`timedWait`, `timedJoin` and `sleep`. The seven anonymous class references
in the initializer, the synthetic constructor used by those classes, and
their nested type metadata are retired together. The old anonymous
implementations remain in the unmodified SDK archive. Their private
binary names are outside the supported API.

The conversion methods and the remaining nanoseconds calculation use
`DoppioTimeScales`. For finer units the helper checks the integer overflow
threshold before multiplying. For coarser units it divides by the exact
unit ratio and truncates toward zero. The timeout methods call the same
`toMillis` and `excessNanos` descriptors as before. Sub-millisecond
remainders are computed after subtracting the whole milliseconds.

The Java 9 and 11 methods keep their existing delegates in
`DoppioTimeUnit`. Direct calls, reflection and unreflected method handles
resolve the same parsed declarations.

## ChronoUnit Mapping

The mapping is one-to-one for nanoseconds, microseconds, milliseconds,
seconds, minutes, hours, and days. `of` rejects null with the native
`chronoUnit` message and rejects every unsupported `ChronoUnit` with
`No TimeUnit equivalent for <unit>`. `toChronoUnit` treats an impossible
unknown `TimeUnit` enum value as an assertion failure, matching the JDK's
closed-enum assumption.

## Duration Conversion

`Duration` stores a signed seconds component and a non-negative nanosecond
adjustment. The helper forms the exact mathematical total nanoseconds with
`BigInteger`, divides by the target unit's nanosecond scale using truncation
toward zero, and clamps values outside the signed 64-bit range to
`Long.MIN_VALUE` or `Long.MAX_VALUE`. This preserves Java 11 behavior for:

- positive and negative fractional durations;
- sub-microsecond truncation;
- exact seconds/minutes/hours/days conversion;
- overflow saturation for both signs;
- the `Long.MIN_VALUE` seconds boundary with a positive nanosecond adjustment.

The arbitrary-precision intermediate is local to this overload.

## Test Gates

`Java9TimeUnitChrono` compares all seven bidirectional mappings, null and
unsupported-unit failures, exact reflection metadata, reflective invocation,
and unreflected handle types and results with HotSpot 17.

`Java11TimeUnitDuration` compares all seven target units across zero,
sub-microsecond, positive and negative fractional, maximum, minimum, and
minimum-with-fraction durations. It also covers null failure, exact method
metadata, reflection, and unreflected invocation.

Run `node ci/java_time_unit_test.mjs` on an image built with the pinned
toolchains. Native JVMs, Node and Chromium exercise enum identity, all
49 scalar conversion pairs, duration boundaries, unsupported units,
monitor ownership and interruption. The report is
`build/java-time-unit-results.json`.

A separate probe in the same command runs the original SDK classes and the
compiler-facing overlay on the same JDK 21 VM. It compares 213,346 scalar
results and 14,336 pairs of milliseconds and remaining nanoseconds byte
for byte. Timeout tests check observable control flow and arithmetic.
They do not measure scheduling precision or guarantee a wake-up deadline.

The existing Kotlin and Scala duration smokes also compile calls to the
Java 9 and Java 11 methods and compare host and Doppio output.
