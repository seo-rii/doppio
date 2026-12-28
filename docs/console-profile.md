# Console compatibility profile

The bootstrap projection keeps the original Console stream setup and code
for reading, password echo restoration, output and flushing. The no-argument
constructor is package-private and the class can be extended inside java.io.
The charset query returns the encoding selected for the instance. The
terminal query requires terminal input and output and an open input source.
A BrowserFS stream can still advertise a terminal after input has ended.

The Java 25 formatting overloads pass the requested locale to the retained
formatter. Input prompts are formatted once and passed as a literal argument
to the original locked line and password operations. The projected API also
exposes these overloads in the shared Java 21 image. Class reflection strips
the class-file ACC_SUPER invocation flag from the ordinary class modifiers.

## Comparison

After building the release CLI, web image and locked JDKs, run
`node ci/java_console_test.mjs` on Linux with Python 3. The command records
results in `build/java-console-results.json`.

- The pinned JDKs, Node and Chromium compare public signatures, varargs,
  constructor access, class modifiers and the redirected-input behavior of
  System.console().
- The JDKs and Node also run the same verified classes with a fresh Linux
  pseudo-terminal per process. The harness compares output, localized
  decimal separators, prompts containing percent signs, line reads and
  terminal echo settings for fixed synthetic inputs. Separate checks redirect
  only standard input or only standard output.
- Chromium uses a closed read stream in the automated harness. Interactive
  browser terminals, platform-specific encodings, signal handling, prior raw
  mode, simultaneous writers and exceptional prompt formatting remain
  outside this comparison.
