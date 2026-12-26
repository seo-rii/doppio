import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {before,test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {assertParserOutput,parserCases} from './classfile_parser_cases.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here,'ClassFileParserRegression.java');
const original = fs.readFileSync(fixture);
let output;
before(()=>{
  const marker = JSON.parse(fs.readFileSync(path.resolve(here,'../build/java-compatibility-toolchains/toolchains.json')));
  const sdk = marker.toolchains.find(item=>item.feature===25).home;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-parser-cases-'));
  try {
    const empty = path.join(dir,'empty'), classes = path.join(dir,'classes');
    fs.mkdirSync(empty); fs.mkdirSync(classes);
    const options = {cwd:dir,timeout:60000,maxBuffer:4*1024*1024,encoding:'utf8'};
    execFileSync(path.join(sdk,'bin/javac'),['--release','25','-encoding','UTF-8','-proc:none','-g','-parameters',
      '-sourcepath',empty,'-classpath',empty,'-d',classes,fixture],options);
    const compiled = path.join(classes,'classes/modern_test');
    assert.deepEqual(fs.readdirSync(compiled),['ClassFileParserRegression.class']);
    assert.equal(fs.readFileSync(path.join(compiled,'ClassFileParserRegression.class')).readUInt32BE(4),69);
    output = execFileSync(path.join(sdk,'bin/java'),['-XX:-UsePerfData','-Xverify:all','-cp',classes,
      'classes.modern_test.ClassFileParserRegression'],options);
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
    assert.deepEqual(fs.readFileSync(fixture),original);
  }
});

test('stock Java 25 pins 127 inputs, 14 parse failures and 46 deferred accessor failures',()=>{
  assert.deepEqual(assertParserOutput(output,{native:true}),parserCases);
  assert.deepEqual(assertParserOutput(output.replaceAll('\n','\r\n')),parserCases);
  assert.equal(parserCases.filter(row=>row.stage.startsWith('parse-')).length,14);
  assert.equal(parserCases.filter(row=>row.stage!=='ok' && !row.stage.startsWith('parse-')).length,46);
  assert.equal(parserCases.reduce((n,row)=>n+row.messages.length,0),100);
  assert.throws(()=>parserCases[0].messages.push('waiver'),TypeError);
});

function reject(change) {
  const changed = change(output);
  assert.notEqual(changed,output,'Mutation must affect the selected record');
  assert.throws(()=>assertParserOutput(changed));
}
test('rejects substituted bytes, malformed empty packets, omissions, repeats and uncontrolled output',()=>{
  reject(text=>text.replace('PARSER_BYTES|valid|y','PARSER_BYTES|valid|z'));
  reject(text=>text.replace('PARSER_BYTES|size-0|','PARSER_BYTES|size-0|='));
  reject(text=>text.replace(/^PARSER_BYTES\|valid\|.*\n/m,''));
  reject(text=>text.replace('CF_PARSER|valid|','CF_PARSER|major-0|'));
  reject(text=>text.replace('CLASSFILE_PARSER_OK|cases=127','CLASSFILE_PARSER_OK|cases=126'));
  reject(text=>text+'unaccounted output\n');
});
test('rejects eager inflation, model/byte discrepancies and replacing thrown exceptions with returned errors',()=>{
  reject(text=>text.replace('fieldName-java.lang.classfile.constantpool.ConstantPoolException',
    'parse-java.lang.classfile.constantpool.ConstantPoolException'));
  reject(text=>text.replace('CF_PARSER|duplicate-code|ok|errors-1|errors-1','CF_PARSER|duplicate-code|ok|errors-1|errors-0'));
  reject(text=>text.replace('throw-java.lang.StringIndexOutOfBoundsException','errors-1'));
  reject(text=>text.replace('PARSER_MESSAGE|unused-ref-0|model|','PARSER_MESSAGE|unused-ref-0|bytes|'));
});
test('diagnostics are ordered and the native oracle cannot use a guest-only equivalent',()=>{
  reject(text=>text.replace(/^(PARSER_MESSAGE\|underflow\|bytes\|0\|)(.+)$/m,
    (_,prefix,encoded)=>prefix+Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(encoded,'base64')]).toString('base64')));
  reject(text=>text.replace(/^(PARSER_MESSAGE\|duplicates-names-and-underflow\|bytes\|1\|).+$/m,
    '$1'+Buffer.from('Duplicate interface Serializable in class Probe').toString('base64')));
  reject(text=>text.replace(/^(PARSER_MESSAGE\|underflow\|bytes\|0\|).+$/m,
    '$1'+Buffer.from('Return opcode does not match method descriptor').toString('base64')));
  const shorter = output.replaceAll(Buffer.from('Multiple SourceFile attributes in class Probe').toString('base64'),
    Buffer.from('Multiple SourceFile attributes').toString('base64'));
  assert.deepEqual(assertParserOutput(shorter),parserCases);
  assert.throws(()=>assertParserOutput(shorter,{native:true}));
});
