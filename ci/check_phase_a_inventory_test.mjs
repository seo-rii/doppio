import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createPackageReview } from './phase_a_package_review.mjs';
import { compareEditions, linkSeedRequirements, validateApiCatalogue, validatePinnedComponent } from './check_phase_a_inventory.mjs';

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

function fixture() {
  const units = [{ schemaVersion: 1, id: 'TYPE:java.base:java.lang.String', edition: 21,
    kind: 'type', module: 'java.base', declaration: ['java.lang.String'],
    ownerPackage: 'LIB-008', classification: 'Java-SE-exported-API',
    specificationRef: 'https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/String.html',
    sourceLocator: null, contractScope: 'Entire type contract including normative documentation.',
    implementationState: 'unassessed', verificationState: 'pending-specification-derived-test',
    testPlanId: 'PLAN-001/type/String', testPlanDescription: 'Test specified discovery, access and reflection on Node and Chromium.' }];
  const text = `${units.map(unit => JSON.stringify(unit)).join('\n')}\n`;
  return { units, text, edition: { feature: 21, catalogueSha256: sha256(text), catalogueRecords: 1, records: 1,
    projection: { stableIdSha256: sha256(`${units[0].id}\n`), byOwner: { 'LIB-008': 1 }, byClassification: { 'Java-SE-exported-API': 1 } } } };
}

test('requires a reviewed component baseline and current generator/input hashes', () => {
  const component = { schemaVersion: 1, helperSha256: sha256('helper'), units: 22 };
  validatePinnedComponent(component, structuredClone(component), { helperSha256: sha256('helper') });
  assert.throws(() => validatePinnedComponent({ ...component, units: 21 }, component,
    { helperSha256: sha256('helper') }), /reviewed baseline/);
  assert.throws(() => validatePinnedComponent(component, component,
    { helperSha256: sha256('changed helper') }), /stale inputs/);
  const runner = { ...component, runnerSha256: sha256('runner') };
  assert.throws(() => validatePinnedComponent(runner, runner,
    { helperSha256: component.helperSha256, runnerSha256: sha256('changed runner') }), /stale inputs/);
  assert.throws(() => validatePinnedComponent(component, component, {}), /input hashes are required/);
});

test('validates all full-contract catalogue fields and refuses partial, duplicate or stale records', () => {
  const valid = fixture();
  const result = validateApiCatalogue(valid.text, valid.edition);
  assert.equal(result.refs.get(valid.units[0].specificationRef).unitId, valid.units[0].id);
  assert.equal(result.declarations.size, 1);
  assert.throws(() => validateApiCatalogue(`${valid.text}\n`, valid.edition), /catalogue digest/);
  for (const [mutate, message] of [
    [unit => { unit.ownerPackage = 'LIB-999'; }, /unknown planning owner/],
    [unit => { unit.classification = 'unknown'; }, /unclassified/],
    [unit => { delete unit.contractScope; }, /full-contract scope/],
    [unit => { delete unit.testPlanDescription; }, /test plan/],
    [unit => { unit.implementationState = 'passed'; }, /unassessed/],
    [unit => { unit.verificationState = 'passed'; }, /pending-specification/],
    [unit => { unit.edition = 25; }, /Catalogue edition/],
    [unit => { unit.specificationRef = unit.specificationRef.replace('/21/', '/25/'); }, /wrong specification edition/],
    [unit => { unit.kind = 'member'; }, /member locator/],
  ]) {
    const copy = fixture();
    mutate(copy.units[0]);
    const text = `${JSON.stringify(copy.units[0])}\n`;
    copy.edition.catalogueSha256 = sha256(text);
    assert.throws(() => validateApiCatalogue(text, copy.edition), message);
  }
  const duplicate = valid.text + valid.text;
  assert.throws(() => validateApiCatalogue(duplicate, { ...valid.edition, catalogueSha256: sha256(duplicate) }), /duplicate/);
  assert.throws(() => validateApiCatalogue(valid.text, { ...valid.edition, records: 2 }), /raw and projected counts/);
});

test('retains added, removed and changed edition work without treating text differences as semantic proof', () => {
  const changes = compareEditions(new Map([['same', 'a'], ['removed', 'b'], ['changed', 'c']]),
    new Map([['same', 'a'], ['added', 'd'], ['changed', 'e']]), 'source-family');
  assert.deepEqual(changes.map(change => [change.id, change.change]), [
    ['added', 'added-in-25'], ['changed', 'changed-source'], ['removed', 'removed-after-21'],
  ]);
  assert.ok(changes.every(change => change.assessment === 'pending-review' && change.testPlan));
});

test('a bare type page resolves to its type contract regardless of inherited member row order', () => {
  const { units } = fixture();
  const inherited = { ...units[0], id: 'MEMBER:java.base:java.lang.String:notify', kind: 'member',
    sourceLocator: { exposedOn: 'java.lang.String', declarationOwner: 'java.lang.Object', name: 'notify',
      erasedParameters: '', documentedAnchor: false } };
  for (const rows of [[units[0], inherited], [inherited, units[0]]]) {
    const text = `${rows.map(row => JSON.stringify(row)).join('\n')}\n`;
    const edition = { feature: 21, catalogueSha256: sha256(text), catalogueRecords: 2, records: 2,
      projection: { stableIdSha256: sha256(`${rows.map(row => row.id).sort().join('\n')}\n`),
        byOwner: { 'LIB-008': 2 }, byClassification: { 'Java-SE-exported-API': 2 } } };
    assert.equal(validateApiCatalogue(text, edition).refs.get(units[0].specificationRef).unitId, units[0].id);
  }
});

test('every executable seed specification must resolve to a full inventory unit', () => {
  const ref = 'https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/String.html#indexOf(int,int,int)';
  const manifest = { requirements: [{ id: 'API-INDEXOF', specificationRefs: { 21: ref } }] };
  const unit = { unitId: 'SE21:MEMBER:java.base:java.lang.String#indexOf', release: 21, applicable: true };
  const refs = new Map([[ref, unit]]);
  assert.equal(linkSeedRequirements(manifest, refs)[0].unitId, unit.unitId);
  assert.throws(() => linkSeedRequirements(manifest, new Map()), /source not present/);
  const otherEdition = new Map([[ref.replace('/21/', '/25/'), 'wrong edition']]);
  assert.throws(() => linkSeedRequirements(manifest, otherEdition), /source not present/);
  assert.throws(() => linkSeedRequirements(manifest, new Map([[ref, { ...unit, release: 25 }]])), /edition mismatch/);
  assert.throws(() => linkSeedRequirements(manifest, new Map([[ref, { ...unit, applicable: false }]])), /excluded or informational/);
});

test('shared inherited member anchors retain all source contracts, while a declared member takes precedence', () => {
  const base = fixture().units[0];
  const member = { ...base, kind: 'member', specificationRef: `${base.specificationRef}#clear()`,
    sourceLocator: { exposedOn: 'java.lang.String', declarationOwner: 'Interface', name: 'clear',
      erasedParameters: '', documentedAnchor: true } };
  const records = ['Interface', 'Base'].map(owner => ({ ...member, id: `MEMBER:${owner}`,
    sourceLocator: { ...member.sourceLocator, declarationOwner: owner } }));
  function project(rows) {
    const text = `${rows.map(row => JSON.stringify(row)).join('\n')}\n`;
    return validateApiCatalogue(text, { feature: 21, catalogueSha256: sha256(text),
      catalogueRecords: rows.length, records: rows.length, projection: {
        stableIdSha256: sha256(`${rows.map(row => row.id).sort().join('\n')}\n`),
        byOwner: { 'LIB-008': rows.length }, byClassification: { 'Java-SE-exported-API': rows.length } } })
      .refs.get(member.specificationRef);
  }
  assert.deepEqual(project(records).unitIds, ['MEMBER:Base', 'MEMBER:Interface']);
  const declared = { ...member, id: 'MEMBER:Declared',
    sourceLocator: { ...member.sourceLocator, declarationOwner: 'java.lang.String' } };
  assert.equal(project([...records, declared]).unitId, 'MEMBER:Declared');
  assert.equal(project([declared, ...records]).unitId, 'MEMBER:Declared');
});

function packageFixture() {
  const owners = new Set(['JVM-011', 'JVM-004', 'LIB-008', 'TOOL-001', 'OUT-OF-SCOPE']);
  const roadmap = '| JVM-011 | modules |\n| JVM-004 | lookup |\n| LIB-008 | core |\n| TOOL-001 | deferred |';
  const base = fixture().units[0];
  const api = [
    base,
    { ...base, id: 'MODULE:java.base', kind: 'module', ownerPackage: 'JVM-011', classification: 'Java-SE-module-contract' },
    { ...base, id: 'PREVIEW', classification: 'preview-excluded-from-final-only-profile' },
    { ...base, id: 'MEMBER', kind: 'member' },
  ];
  const editions = [{ feature: 21, catalogueRecords: 4,
    modules: [{ name: 'java.base', records: 4, counts: { type: 2, module: 1, member: 1 } }],
    projection: { byOwner: { 'LIB-008': 3, 'JVM-011': 1 }, byClassification: {
      'Java-SE-module-contract': 1, 'Java-SE-exported-API': 2, 'preview-excluded-from-final-only-profile': 1 } } }];
  const section = { id: 'JVMS-21:1', spec: 'JVMS', release: 21, ownerPackageId: 'JVM-011',
    applicability: 'guest-runtime-contract', assessmentStatus: 'unassessed', pendingTestId: 'TEST-JVMS-21:1' };
  const spec = { units: [section, { ...section, id: 'JVMS-21:2', pendingTestId: 'TEST-JVMS-21:2',
    applicability: 'non-normative-navigation' }] };
  const shared = { id: 'SE21-service', owners: ['JVM-011', 'LIB-008'], applicability: 'target-contract',
    implementationState: 'unassessed', tests: { state: 'planned' } };
  const contracts = { releases: [{ release: 21, units: [shared, { ...shared, id: 'SE21-provider',
    applicability: 'jdk-implementation-evidence', implementationState: 'not-applicable',
    tests: { state: 'not-applicable' } }] }] };
  const pinned = { releases: [{ release: 21, units: 2, applicability: {
    'target-contract': 1, 'jdk-implementation-evidence': 1 } }] };
  return { roadmap, owners, api, editions, spec, contracts, pinned };
}

function reviewFixture({ roadmap, owners, api, editions, spec, contracts, pinned }) {
  const review = createPackageReview(roadmap, owners, editions);
  api.forEach(review.addApi);
  return review.finish(spec, contracts, pinned);
}

test('package attribution retains empty packages and counts shared contracts once per edition', () => {
  const result = reviewFixture(packageFixture());
  assert.equal(result.semanticAssessmentComplete, false);
  assert.equal(result.fullJavaSeConformance, false);
  assert.deepEqual(result.deferredPackages, ['TOOL-001']);
  const [edition] = result.releases;
  assert.deepEqual(edition.inputRows, { specification: 2, api: 4, supplementary: 2 });
  assert.deepEqual(edition.distinctSources,
    { JLS: 0, JVMS: 1, moduleContracts: 1, publicTypes: 1, memberViews: 1, supplementary: 1 });
  assert.equal(edition.unassessed, 5);
  assert.equal(edition.pendingTests, 5);
  assert.equal(edition.ownerAssignments, 6);
  assert.deepEqual(edition.packagesWithoutApplicableRows, ['JVM-004', 'TOOL-001']);
  assert.equal(edition.byPackage['JVM-004'].unassessed, 0);
  assert.equal(edition.byPackage['LIB-008'].sources.supplementary, 1);
  assert.equal(edition.byPackage['JVM-011'].sources.supplementary, 1);
  assert.deepEqual(edition.byPackage['LIB-008'].modules['java.base'],
    { moduleContracts: 0, publicTypes: 1, memberViews: 1 });
  assert.deepEqual(edition.nonTargetByReason.api, { 'preview-excluded-from-final-only-profile': 1 });
});

test('package review refuses dropped, duplicate and misattributed source rows', () => {
  for (const [change, expected] of [
    [f => { f.roadmap = f.roadmap.split('\n').slice(1).join('\n'); }, /each planning package/],
    [f => { f.roadmap += '\n| JVM-011 | duplicate |'; }, /each planning package/],
    [f => f.api.pop(), /API applicability totals/],
    [f => { f.api[2].id = f.api[0].id; }, /duplicate source/],
    [f => { f.api[0].module = 'java.missing'; }, /Unknown Java SE module/],
    [f => { f.api[0].kind = 'member'; }, /API rows by module/],
    [f => { f.api[0].ownerPackage = 'JVM-011'; }, /API ownership totals/],
    [f => { f.api[0].ownerPackage = 'OUT-OF-SCOPE'; }, /no planning package/],
    [f => f.spec.units.push(f.spec.units[0]), /duplicate source/],
    [f => { f.spec.units[0].ownerPackageId = 'JVM-999'; }, /Unknown planning owner/],
    [f => { f.spec.units[0].release = 25; }, /Unknown source edition/],
    [f => { f.spec.units[0].assessmentStatus = 'verified'; }, /cannot promote/],
    [f => f.contracts.releases[0].units.pop(), /Supplementary applicability totals/],
    [f => f.contracts.releases[0].units[0].owners.push('JVM-011'), /repeated planning owner/],
    [f => { f.contracts.releases[0].units[0].tests.state = 'passed'; }, /planned/],
  ]) {
    const input = packageFixture();
    change(input);
    assert.throws(() => reviewFixture(input), expected);
  }
});

test('stable API IDs retain an independent assignment in each edition', () => {
  const data = packageFixture();
  const later = packageFixture();
  later.editions[0].feature = 25;
  later.contracts.releases[0].release = 25;
  later.pinned.releases[0].release = 25;
  data.editions.push(...later.editions);
  data.contracts.releases.push(...later.contracts.releases);
  data.pinned.releases.push(...later.pinned.releases);
  data.api.push(...later.api.map(unit => ({ ...unit, edition: 25 })));
  data.spec.units.push(...later.spec.units.map(unit =>
    ({ ...unit, release: 25, id: unit.id.replace('-21:', '-25:') })));
  const { releases } = reviewFixture(data);
  assert.deepEqual(releases.map(e => [e.release, e.byPackage['LIB-008'].sources.publicTypes]),
    [[21, 1], [25, 1]]);
  data.api.pop();
  assert.throws(() => reviewFixture(data), /API applicability totals/);
});
