import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {readStructureLayout} from './java_class_structure_test.mjs';
import {compareLibrary} from './java_library_comparison.mjs';

// Verify every generated XML bridge against the retained class file and
// the runtime transformer before compiling independent JDK test inputs.
const {applyModernBootstrapOverlays} = createRequire(import.meta.url)('../build/release-cli/src/ClassLoader.js');
const additions = new Map([
  ['com/sun/org/apache/xerces/internal/dom/ElementImpl', 5],
  ['javax/xml/datatype/DatatypeFactory', 1],
  ['javax/xml/parsers/DocumentBuilderFactory', 4],
  ['javax/xml/parsers/SAXParserFactory', 4],
  ['javax/xml/stream/XMLEventFactory', 1],
  ['javax/xml/stream/XMLInputFactory', 1],
  ['javax/xml/stream/XMLOutputFactory', 1],
  ['javax/xml/transform/Source', 1],
  ['javax/xml/transform/TransformerFactory', 1],
  ['javax/xml/transform/dom/DOMSource', 1],
  ['javax/xml/transform/sax/SAXSource', 1],
  ['javax/xml/transform/stax/StAXSource', 1],
  ['javax/xml/transform/stream/StreamSource', 1],
  ['javax/xml/validation/SchemaFactory', 1],
  ['org/xml/sax/ContentHandler', 1],
  ['org/xml/sax/InputSource', 1]
]);
for (const [name, count] of additions) {
  const read = jar => execFileSync('unzip', ['-p', jar, name + '.class']);
  const stock = read('vendor/java_home/lib/rt.jar');
  const overlay = read('build/modern-bootstrap-overlay/modern-bootstrap.jar');
  assert.deepEqual(overlay, applyModernBootstrapOverlays('L' + name + ';', stock));
  const before = readStructureLayout(stock);
  const after = readStructureLayout(overlay);
  assert.equal(after.methods.entries.length, before.methods.entries.length + count, name);
  assert.equal(after.interfaceCount, before.interfaceCount + (name.endsWith('/ElementImpl') ? 1 : 0), name);
  for (const [index, original] of before.methods.entries.entries()) {
    const current = after.methods.entries[index];
    assert.deepEqual(overlay.subarray(current.start, current.end), stock.subarray(original.start, original.end),
      name + '.' + original.name + original.descriptor);
  }
}

await compareLibrary({
  name: 'java-xml', phase: 'java.xml',
  inventory: {XmlCatalog: 5, XmlCatalogActions: 1, XmlXPath: 5, XmlFactories: 4},
  only25: ['XmlCatalogActions'],
  javaRelease: true,
  summary: {cells: 21, outcomes: 87}
});
