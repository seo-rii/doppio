# Java XML compatibility

The compatibility library provides local OASIS XML catalogs, XPath result
types, default factory methods and element traversal on the bundled DOM.
The CLI and the browser use the retained JAXP providers. The compiler
overlay and the runtime apply the same transformations to 16 retained XML
classes. The compiler support tree supplies signatures only.

## Verification

After building the release CLI and browser and preparing the pinned JDKs,
run `node ci/java_xml_test.mjs`. The test compares the compiler and runtime
overlays and checks the bytes of the original methods. It then compiles
the fixtures for 21 and 25, runs them on the corresponding JDK, Node and
Chromium, and records 21 executions and 87 outcomes in
`build/java-xml-results.json`. The explicit catalog action overload is
exercised on 25 only.

- [Catalog tests](../classes/modern_fixture/XmlCatalog.java) cover feature
  snapshots, identifier matching, longest rewrites, suffix rules, relative
  bases, delegation, alternative catalogs, resolver bridges and a local
  DTD used by an XML parser. [Action tests](../classes/modern_fixture/XmlCatalogActions.java)
  exercise explicit strict, continue and ignore behavior.
- [XPath tests](../classes/modern_fixture/XmlXPath.java) include typed
  evaluation of node sets and scalars, DOM traversal, compiled expressions and input
  sources. Automatic type inference reads the retained Xalan result
  before conversion.
- [Factory tests](../classes/modern_fixture/XmlFactories.java) cover
  default providers, namespace awareness, source emptiness
  and the SAX declaration callback.

## Limits

Catalog documents and resources opened by the StAX resolver must use
local file URIs. The other resolver bridges may return an identifier that
a downstream parser opens itself. Catalog files with a DOCTYPE are
rejected. Install the resolver on the parser explicitly. The tests do
not cover automatic JAXP configuration or every provider.

Automatic XPath result inference requires the retained Xalan provider.
The wrapper checks expression group and operator limits with a lexical
scan, which may count complex expressions differently from a newer
parser. The retained providers still determine XML parsing behavior.
These checks do not establish full XML specification conformance.
