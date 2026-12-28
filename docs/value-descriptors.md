# Constant descriptions of enum, string and boxed values

The release image and compiler projection add the Constable interface and
typed Optional signatures to Enum, String and the eight wrappers. String,
Integer, Long, Float and Double retain the two existing ConstantDesc methods
and return themselves in the Optional. Byte, Short and Character describe
a narrowing conversion from an integer constant. Boolean uses the shared
TRUE and FALSE descriptors.

Enum uses the declaring class and the constant name, including for constants
with a specialized class body. Both Enum and Enum.EnumDesc carry public,
static and final inner-class metadata for the descriptor. Resolution uses
the supplied lookup to resolve the class, then Enum.valueOf to select the
instance. Unknown names raise IllegalArgumentException on this typed path.

Run `node ci/java_value_descriptors_test.mjs` on the release CLI and web
builds with the pinned JDKs available. The report is written to
`build/java-value-descriptors-results.json`. The probe checks selected
ordinary, nested and constant-specific enum classes, direct descriptor
identity, narrow conversions and Boolean constants. It does not exhaust
lookup access combinations, all generated enum forms or hidden classes.

The nominal interface and overlay verifier tests also check the original
members and delegate targets, generic signatures, class loader identity
and ConstantDesc bridge dispatch.
