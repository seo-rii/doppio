import assert from 'node:assert/strict';

const byKey = (keys, make) => Object.fromEntries(keys.map(key => [key, make()]));
const increment = (counts, key) => { counts[key] = (counts[key] || 0) + 1; };
const sum = counts => Object.values(counts).reduce((n, value) => n + value, 0);
const apiCounts = () => ({ moduleContracts: 0, publicTypes: 0, memberViews: 0 });
const sourceCounts = () => ({ JLS: 0, JVMS: 0, ...apiCounts(), supplementary: 0 });
const families = ['specification', 'api', 'supplementary'];

// Consume the same validated catalogue rows as the inventory. API IDs are
// stable across editions, so each release has its own identity namespace.
export function createPackageReview(roadmap, owners, apiEditions) {
  const packages = [...owners].filter(id => id !== 'OUT-OF-SCOPE').sort();
  const rows = [...roadmap.matchAll(/^\|[ \t]+([A-Z]+-\d{3})[ \t]+\|/gm)].map(m => m[1]);
  assert.deepEqual(rows.sort(), packages, 'Roadmap must list each planning package exactly once');
  const editions = new Map(apiEditions.map(edition => [edition.feature, {
    seen: byKey(families, () => new Set()),
    boundary: byKey(families, () => ({})),
    byOwner: byKey(packages, () => ({ unassessed: 0, sources: sourceCounts(), modules: {} })),
    rawModules: byKey(edition.modules.map(m => m.name), () => ({})),
    counts: sourceCounts(), classifications: {}, apiOwners: {}, supplementaryKinds: {}, assignments: 0,
  }]));
  assert.equal(editions.size, apiEditions.length, 'Duplicate package review edition');

  function record(release, family, unit, ownerIds, category, boundary, module) {
    const state = editions.get(release);
    assert.ok(state, 'Unknown source edition');
    const seen = state.seen[family];
    assert.ok(unit.id && !seen.has(unit.id), 'Missing or duplicate source obligation: ' + unit.id);
    seen.add(unit.id);
    assert.ok(ownerIds.length && ownerIds.length === new Set(ownerIds).size,
      'Missing or repeated planning owner: ' + unit.id);
    for (const id of ownerIds) assert.ok(owners.has(id), 'Unknown planning owner: ' + id);
    if (boundary) {
      increment(state.boundary[family], boundary);
      return;
    }
    assert.equal(family === 'specification' ? unit.assessmentStatus : unit.implementationState, 'unassessed',
      'Package aggregation cannot promote a source assessment: ' + unit.id);
    assert.ok(Object.hasOwn(state.counts, category), 'Unknown source category: ' + unit.id);
    state.counts[category]++;
    for (const id of ownerIds) {
      const entry = state.byOwner[id];
      assert.ok(entry, 'Applicable obligation has no planning package: ' + unit.id);
      entry.sources[category]++;
      entry.unassessed++;
      state.assignments++;
      if (module) {
        const counts = entry.modules[module] ??= apiCounts();
        counts[category]++;
      }
    }
  }

  function addApi(unit) {
    const state = editions.get(unit.edition);
    assert.ok(state, 'Unknown API edition');
    increment(state.classifications, unit.classification);
    increment(state.apiOwners, unit.ownerPackage);
    if (unit.kind !== 'excludedModule') {
      assert.ok(Object.hasOwn(state.rawModules, unit.module), 'Unknown Java SE module: ' + unit.module);
      increment(state.rawModules[unit.module], unit.kind);
    }
    let category;
    if (unit.classification === 'Java-SE-module-contract') {
      assert.ok(['module', 'requires', 'exports', 'opens', 'uses', 'provides'].includes(unit.kind),
        'Unexpected module contract kind');
      category = 'moduleContracts';
    }
    if (unit.classification === 'Java-SE-exported-API') {
      assert.ok(['type', 'member'].includes(unit.kind), 'Unexpected exported API kind');
      category = unit.kind === 'type' ? 'publicTypes' : 'memberViews';
    }
    if (category) assert.equal(unit.verificationState, 'pending-specification-derived-test');
    record(unit.edition, 'api', unit, [unit.ownerPackage], category,
      category ? null : unit.classification, unit.module);
  }

  function finish(spec, contracts, pinned) {
    for (const unit of spec.units) {
      const boundary = ['non-normative-navigation', 'excluded-preview-opt-in'].includes(unit.applicability);
      assert.ok(['JLS', 'JVMS'].includes(unit.spec) && unit.pendingTestId, 'Missing specification test assignment');
      record(unit.release, 'specification', unit, [unit.ownerPackageId], unit.spec,
        boundary ? unit.applicability : null);
    }
    assert.deepEqual(contracts.releases.map(e => e.release), [...editions.keys()]);
    for (const edition of contracts.releases) {
      const state = editions.get(edition.release);
      for (const unit of edition.units) {
        const applicable = ['target-contract', 'incorporated-by-contract'].includes(unit.applicability);
        if (applicable) assert.equal(unit.tests.state, 'planned');
        increment(state.supplementaryKinds, unit.applicability);
        record(edition.release, 'supplementary', unit, unit.owners, 'supplementary',
          applicable ? null : unit.applicability);
      }
    }
    const releases = apiEditions.map(edition => {
      const release = edition.feature;
      const state = editions.get(release);
      const supplement = pinned.releases.find(e => e.release === release);
      assert.deepEqual(state.supplementaryKinds, supplement.applicability, 'Supplementary applicability totals');
      assert.equal(state.seen.supplementary.size, supplement.units, 'Missing supplementary rows');
      assert.deepEqual(state.classifications, edition.projection.byClassification, 'API applicability totals');
      assert.deepEqual(state.apiOwners, edition.projection.byOwner, 'API ownership totals');
      assert.equal(state.seen.api.size, edition.catalogueRecords, 'Missing API catalogue rows');
      for (const module of edition.modules) {
        assert.deepEqual(state.rawModules[module.name], module.counts, 'API rows by module: ' + module.name);
        assert.equal(sum(state.rawModules[module.name]), module.records);
      }
      const inputRows = Object.fromEntries(families.map(key => [key, state.seen[key].size]));
      const nonTarget = Object.values(state.boundary).reduce((n, counts) => n + sum(counts), 0);
      const unassessed = sum(state.counts);
      assert.equal(unassessed + nonTarget, sum(inputRows), 'Each source must be classified exactly once');
      const packageRows = Object.values(state.byOwner);
      for (const owner of packageRows) {
        assert.equal(owner.unassessed, sum(owner.sources));
        for (const kind of Object.keys(apiCounts())) {
          assert.equal(owner.sources[kind], Object.values(owner.modules).reduce((n, m) => n + m[kind], 0));
        }
      }
      assert.equal(packageRows.reduce((n, owner) => n + owner.unassessed, 0), state.assignments);
      return { release, inputRows, nonTargetByReason: state.boundary, distinctSources: state.counts,
        unassessed, pendingTests: unassessed, ownerAssignments: state.assignments,
        packagesWithoutApplicableRows: packages.filter(id => state.byOwner[id].unassessed === 0),
        byPackage: state.byOwner };
    });
    return { unit: 'edition-specific source contract including inherited API views',
      scope: 'Applicable source contracts only. Shared contracts count once per edition and once per assigned package. Empty packages still require review.',
      // Source assignments do not bring hosted compilers into the approved workload.
      deferredPackages: packages.filter(id => id === 'TOOL-001'),
      semanticAssessmentComplete: false, fullJavaSeConformance: false, releases };
  }
  return { addApi, finish };
}
