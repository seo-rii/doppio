# TIFF metadata values

The `javax.imageio.plugins.tiff` implementation provides the seven standard
tag sets, typed TIFF fields, directories, native metadata trees and read
parameters. The tables contain 176 numeric tag descriptors. To refresh the
constants, names, masks, counts, child sets and enumerated values, run
`java ci/TiffTagTables.java` from the repository root with the locked JDK 25.
The generator uses public fields and metadata accessors.

After building both release images, run `node ci/java_tiff_test.mjs`. The
probe compares Java 21 and 25 with Node and Chromium using the same class
files. Its results are in `build/java-tiff-results.json`. It checks all
seven tag sets, all thirteen field types, native node round trips, integral
and floating conversions, clone behavior, directory ordering, nested
pointers, read parameters and rejected values.

## Scope

This is the metadata API. The change does not install a TIFF codec or
implement compressed pixel decoding. The standard ImageIO tree adapter
handles sample widths, channel counts and selected text fields. The native
TIFF tree adapter recognizes the seven built-in tag sets and sets already
present in a directory. It avoids loading arbitrary classes from metadata.
The native format does not carry file offsets for nested directories.

Field cloning retains Java's shallow array semantics for nested rational
pairs. Directory clones have independent maps. On the tested reference
JDKs, clearing a directory clone could also clear the original's storage
while leaving the original's field count unchanged. Doppio keeps the
original directory usable in that case. The probe does not require that
inconsistent state.
