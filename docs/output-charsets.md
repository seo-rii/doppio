# Output streams and character sets

The Java 21 and 25 bootstrap profiles provide the same output APIs. The
compiler overlay and the runtime transform the retained SDK classes in the
same way. The implementation keeps encoding, replacement of malformed
input, formatting and file access in Java.

- `ByteArrayOutputStream.toString(Charset)` decodes the current byte count
  while holding the stream monitor. Both `writeBytes(byte[])` methods call
  the virtual three-argument write, including for empty arrays.
- `PrintStream` keeps the selected charset after close. When a charset is
  omitted, wrapping another print stream inherits its charset. The default
  `OutputStreamWriter` constructor supplies the same behavior to
  `PrintWriter` and `Formatter`.
- The three charset constructors on each of `PrintStream`, `PrintWriter`
  and `Formatter` pass the supplied object directly to the encoder. File
  and path constructors validate it before opening the destination.
  `PrintWriter` also checks for errors on a wrapped print stream.
- Closing an encoder drains pending characters and flushes the stream.
  The stream closes even if the drain or flush fails. The first exception
  retains any secondary close failure as a suppressed exception. The
  retained channel path continues to close its channel directly.

## Comparison

After building the release CLI and web image and preparing the locked
toolchains, run `node ci/java_output_charsets_test.mjs`. The command
writes `build/java-output-charsets-results.json`. It runs the same two
fixtures on the pinned JDKs, Node and Chromium for each release.

The fixtures check signatures, exception declarations, byte sequences,
dispatch through overrides, buffering, error propagation, truncation and
cleanup. They cover US-ASCII, ISO-8859-1, UTF-8, UTF-16 and both explicit
byte orders, a charset alias and an unregistered charset object. File tests
use scratch files in each host's working directory.

Coverage is limited to the sampled encodings and locales. Other provider
versions, concurrent writes, device files, host-specific permissions and
terminal code pages are outside the comparison. The browser tests use the
virtual filesystem. This work leaves the SDK's formatter grammar and
charset provider inventory in place.
