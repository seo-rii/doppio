import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {assess, indexDescriptors, summarize, fingerprint, checkEdition} from './java_se_linkage.mjs';

function fixture() {
  const classes = new Map();
  function add(name, flags, parent, interfaces, entries) {
    classes.set(name, {name, flags, parent, interfaces, kind:flags & 512 ? 'INTERFACE' : 'CLASS',
      members:new Map(entries.map(([key, desc, flags]) => [key, new Map([[desc, flags]])]))});
  }
  add('I',513,null,[],[['method:factory','()LI;',9],['field:VALUE','I',25],
    ['method:size','()I',1025],['method:run','()V',1]]);
  add('A',1,null,[],[['method:size','()I',1],['method:<init>','()V',1],
    ['method:copy','()LA;',4],['method:hidden','()V',2],['field:VALUE','I',1]]);
  add('B',1,'A',['I'],[['method:copy','()LB;',1],['method:init','()V',17]]);
  return classes;
}
function unit(name, kind, descriptor, flags, binary = 'B', owner = binary) {
  return {
    kind:'member', id:binary+'.'+name+descriptor, module:'java.base', ownerPackage:'test',
    declaration:[binary,kind,name,owner,flags], target:{binary,owner,descriptor}
  };
}
const check = (u, classes = fixture()) => assess(classes, u, u.target);

test('match the complete descriptor, including covariant returns and superclass declarations', () => {
  assert.deepEqual(check(unit('copy','METHOD','()LA;','PROTECTED')), {state:'shape-present',foundOn:'A'});
  assert.equal(check(unit('copy','METHOD','()LA;','PUBLIC')).state,'visibility');
  assert.equal(check(unit('copy','METHOD','()LB;','PUBLIC')).foundOn,'B');
  assert.equal(check(unit('copy','METHOD','()LC;','PUBLIC')).state,'descriptor-mismatch');
  assert.equal(check(unit('size','METHOD','()I','PUBLIC')).foundOn,'A');
  assert.equal(check(unit('run','METHOD','()V','PUBLIC')).foundOn,'I');
  assert.equal(check(unit('VALUE','FIELD','I','PUBLIC,STATIC,FINAL')).foundOn,'I');
});

test('do not inherit constructors, private methods or static interface methods', () => {
  assert.equal(check(unit('<init>','CONSTRUCTOR','()V','PUBLIC')).state,'missing-member');
  for (const u of [unit('hidden','METHOD','()V','PUBLIC'), unit('factory','METHOD','()LI;','PUBLIC,STATIC')]) {
    assert.notEqual(check(u).state,'shape-present');
  }
  assert.equal(check(unit('factory','METHOD','()LI;','PUBLIC','I')).state,'static');
  assert.equal(check(unit('init','METHOD','()V','PUBLIC')).state,'added-final');
  assert.equal(check(unit('size','METHOD','()I','PUBLIC','I')).state,'added-abstract');
  const classes = fixture();
  classes.delete('A');
  assert.equal(check(unit('size','METHOD','()I','PUBLIC','A'),classes).state,'missing-type');
  assert.equal(check(unit('absent','METHOD','()V','PUBLIC'),classes).state,'incomplete-hierarchy');
});

test('validate declared class kind, binary identities and locked census bytes', () => {
  assert.equal(check({kind:'type', declaration:['I','CLASS','PUBLIC'],target:{binary:'I'}}).state,'type-kind');
  const row = 'id\tp/Outer$Inner\tp/Outer$Inner\t(Lp/Outer;)V\n';
  assert.equal(indexDescriptors(row).get('id').descriptor,'(Lp/Outer;)V');
  assert.throws(() => indexDescriptors(row + row),/duplicate/);
  assert.throws(() => indexDescriptors('id\tA\tB\n'));
  assert.throws(() => checkEdition('modified',row,{feature:25,sha256:'wrong'},{}),/locked census/);
});

test('regressions cannot cancel improvements in the same bucket', () => {
  const first = unit('a','METHOD','()V','PUBLIC');
  const other = unit('b','METHOD','()V','PUBLIC');
  const inherited = unit('copy','METHOD','()LA;','PROTECTED','B','A');
  const rows = [];
  const summary = summarize(25,[first,inherited],fixture(),row => rows.push(row));
  assert.equal(summary.totals.declared['missing-member'],1);
  assert.equal(summary.modules['java.base'].inherited['shape-present'],1);
  assert.notEqual(fingerprint(rows),fingerprint([{...rows[0],id:other.id},rows[1]]));
  assert.notEqual(fingerprint(rows),fingerprint([{...rows[0],state:'visibility'},rows[1]]));
  assert.equal(fingerprint(rows),fingerprint([...rows].reverse()));
});

test('inherited source views require the native shadow, owner and path', () => {
  const view = unit('size','METHOD','()I','PUBLIC,ABSTRACT','B','I');
  const field = unit('VALUE','FIELD','I','PUBLIC,STATIC,FINAL','B','I');
  const native = fixture(), image = fixture();
  const compare = u => assess(image,u,u.target,native);
  for (const classes of [native,image]) {
    classes.get('A').members.get('method:size').set('()I',17);
    classes.get('B').members.set('field:VALUE',new Map([['I',10]]));
  }
  assert.equal(compare(view).nativeShadow,'A');
  assert.equal(compare(field).nativeShadow,'B');
  native.get('B').members.delete('field:VALUE');
  assert.equal(compare(field).state,'visibility');
  native.get('A').members.get('method:size').set('()I',1);
  assert.equal(compare(view).state,'added-final');
  native.get('A').members.get('method:size').set('()I',17);
  image.get('I').members.delete('method:size');
  assert.equal(compare(view).state,'added-final');
  image.get('B').interfaces = [];
  image.get('I').members.set('method:size',new Map([['()I',1025]]));
  assert.equal(compare(view).state,'added-final');
});

test('each locked Java SE view is present and the missing identity set is empty', () => {
  const lock = JSON.parse(fs.readFileSync(new URL('java_se_linkage.lock.json',import.meta.url)));
  assert.deepEqual(lock.map(e => e.edition),[21,25]);
  for (const {edition,rows,totals,gapsSha256} of lock) {
    const [types,declared,inherited] = edition === 21 ? [4017,46192,117972] : [4284,48328,122275];
    assert.equal(rows,types+declared+inherited);
    assert.deepEqual(totals,{
      types:{'shape-present':types},declared:{'shape-present':declared},inherited:{'shape-present':inherited}
    });
    assert.equal(gapsSha256,fingerprint([]));
  }
});
