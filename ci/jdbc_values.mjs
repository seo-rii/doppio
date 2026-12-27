import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readStructureLayout} from './java_class_structure_test.mjs';
import {runFileMatrix} from './file_runtime_matrix.mjs';

// Appending defaults must not change any existing method_info, including
// Code, checked exceptions, signatures and the original constant-pool indices.
const additions = new Map([
  ['java/sql/Connection',6], ['java/sql/Statement',4],
  ['java/sql/DatabaseMetaData',1], ['java/sql/DriverManager',1],
  ['javax/sql/CommonDataSource',1], ['javax/sql/DataSource',1],
  ['javax/sql/ConnectionPoolDataSource',1], ['javax/sql/XADataSource',1]
]);
for (const [name,count] of additions) {
  const load = jar=>execFileSync('unzip',['-p',jar,name+'.class']);
  const stock = load('vendor/java_home/lib/rt.jar');
  const overlay = load('build/modern-bootstrap-overlay/modern-bootstrap.jar');
  const before = readStructureLayout(stock).methods.entries;
  const after = readStructureLayout(overlay).methods.entries;
  assert.equal(after.length,before.length+count,name);
  for (const [index,original] of before.entries()) {
    const current = after[index];
    assert.deepEqual(overlay.subarray(current.start,current.end),stock.subarray(original.start,original.end),
      name+'.'+original.name+original.descriptor);
  }
}

await runFileMatrix({
  prefix: 'jdbc-values',
  matched: 12,
  generator: 'JdbcAdapters',
  cases: [
    {name: 'JdbcDefaults', expected: 'JDBC|builders|sharding|metadata|quoting|drivers\n'},
    {name: 'AddressValues', expected: 'VALUES|unix address|serialization|timeout|handshake\n'}
  ]
});
