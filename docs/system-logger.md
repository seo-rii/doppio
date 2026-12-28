# System logger selection

The two caller-sensitive `System.getLogger` overloads use the application's
module when calling `System.LoggerFinder`. The caller walk ignores the
bootstrap helpers and reflection adapters. The first class-path finder
from the system loader is cached for the VM. A recursive lookup while
that finder is being constructed uses the built-in logger. A provider
configuration failure also selects the built-in logger.

The built-in logger emits `java.util.logging.LogRecord` objects through the
retained JUL logger with the requested name. Changes to JUL levels, filters
and handlers apply during subsequent calls. String and format overloads on
a localized logger carry its resource bundle. A supplied bundle takes
precedence, including an explicit null. Object and supplier overloads call
the underlying logger directly.

## Reproduce the probes

After building the release CLI and web image and preparing the locked
toolchains, run `node ci/java_logger_test.mjs`. The report is written to
`build/java-logger-results.json`.

- `LoggerBridge` checks member metadata, singleton lookup, null arguments,
  disabled suppliers, all seven levels, bundle identity, formatting and
  throwable identity through an installed JUL handler.
- `LoggerProvider` supplies a service descriptor and an original compiled
  provider in the locked input tree. It checks caller-module identity,
  direct and reflective selection, localized dispatch and provider reuse.

Both drivers run in fresh JVMs on the pinned JDK 21 and 25, Node and
Chromium. The current profile does not establish module-path provider
selection, separate JUL logger contexts for platform modules, source
location inference, security-manager checks, or every provider startup
and failure policy.
