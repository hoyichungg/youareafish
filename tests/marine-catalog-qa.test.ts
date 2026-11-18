import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SPECIES, depthToMeters, getSpecies } from '../shared/ecology.ts';
import { CATALOG_ENTRIES, filterCatalog } from '../shared/marine-catalog.ts';
import { canPreyOn, getFoodWebProfile } from '../shared/food-web.ts';
import { getBioluminescenceProfile } from '../shared/bioluminescence.ts';
import { isTentacleSquid } from '../shared/squid.ts';
import { getProactivePredatorProfile } from '../shared/proactive-predators.ts';
import { getDeepPredatorProfile } from '../shared/deep-predators.ts';
import { CatalogSpecimen } from '../src/catalog-specimen.ts';
import { catalogShortcut } from '../src/catalog-shortcut.ts';

const entry = (id: string) => {
  const found = CATALOG_ENTRIES.find(item => item.species.id === id);
  assert.ok(found, `catalog contains ${id}`); return found;
};
const has = (id: string, trait: string) => entry(id).traits.some(item => item.id === trait);

test('QA catalog: all shipped animals have one accessible reference, with scientific groups and no obsolete size-to-eat restriction', () => {
  assert.equal(SPECIES.length, 70);
  assert.deepEqual(CATALOG_ENTRIES.map(item => item.species.id).sort(), SPECIES.map(item => item.id).sort());
  assert.equal(new Set(CATALOG_ENTRIES.map(item => item.species.id)).size, 70);
  for (const item of CATALOG_ENTRIES) {
    assert.equal(item.species, getSpecies(item.species.id));
    assert.deepEqual(item.depthMeters, [depthToMeters(item.species.minDepth), depthToMeters(item.species.maxDepth)]);
    assert.ok(item.zoneIds.length > 0); assert.ok(item.reaction.length > 0);
    assert.ok(item.advice.some(text => text.includes('任何體型') && text.includes('擊敗後') && text.includes('肉塊')), `${item.species.id}: old edible=false cannot hide the present attack-and-eat rule`);
  }
  for (const id of ['whale-shark', 'blue-shark', 'shark']) assert.equal(entry(id).category, 'sharks');
  for (const id of ['blue-whale', 'sperm-whale']) assert.equal(entry(id).category, 'whales');
  for (const id of ['chambered-nautilus', 'vampire-squid', 'dumbo-octopus', 'giant-squid']) assert.equal(entry(id).category, 'cephalopods');
  assert.equal(entry('whale-shark').species.kind, 'fish');
  assert.ok(!CATALOG_ENTRIES.some(item => ['meat', 'castaway', 'bait'].includes(item.species.id)), 'food and non-marine actors are not fictitious species');
});

test('QA catalog: listed prey and hazardous traits agree with the actual food web rather than names or decorative anatomy', () => {
  const byName = new Map(SPECIES.map(species => [species.name, species]));
  for (const item of CATALOG_ENTRIES) {
    const species = item.species, identity = { species: species.id, kind: species.predator ?? species.kind };
    const profile = getFoodWebProfile(identity)!;
    for (const name of item.preyNames) {
      const prey = byName.get(name); assert.ok(prey, `${species.id} lists a real species`);
      assert.notEqual(prey.id, species.id); assert.ok(profile.preySpecies.includes(prey.id));
      assert.ok(Math.min(species.maxDepth, prey.maxDepth) >= Math.max(species.minDepth, prey.minDepth), `${species.id}/${prey.id} have a shared habitat band`);
      assert.ok(canPreyOn({ ...identity, id: 'hunter', x: 0, y: 0, size: species.sizeRange[1] }, { id: 'prey', kind: prey.predator ?? prey.kind, species: prey.id, size: prey.sizeRange[0], toxic: prey.toxic, x: 0, y: 0 }), `${species.id} can actually eat a legal ${prey.id} individual`);
    }
    assert.equal(has(species.id, 'toxic-meat'), species.toxic === true);
    assert.equal(has(species.id, 'bioluminescent'), !!getBioluminescenceProfile(identity));
    assert.equal(has(species.id, 'tentacles'), isTentacleSquid(species.id));
    assert.equal(has(species.id, 'ink'), species.id === 'reef-octopus' || isTentacleSquid(species.id));
    assert.equal(has(species.id, 'active-hunter'), !!getProactivePredatorProfile(identity) || !!getDeepPredatorProfile(identity) || isTentacleSquid(species.id) || species.predator === 'shark');
  }
  for (const id of ['whale-shark', 'blue-whale', 'manta-ray']) {
    assert.deepEqual(entry(id).preyNames, [getSpecies('krill')!.name]); assert.equal(has(id, 'active-hunter'), false);
  }
  assert.ok(entry('sperm-whale').preyNames.includes(getSpecies('humboldt-squid')!.name));
  assert.match(entry('sperm-whale').reaction, /較小威脅.*反擊/); assert.match(entry('sperm-whale').reaction, /重傷.*深處/);
  assert.match(entry('sperm-whale').reaction, /呼吸.*優先/);
  assert.equal(has('pufferfish', 'toxic-meat'), true); assert.equal(has('red-lionfish', 'toxic-meat'), false, 'venomous spines are not a new poisonous-meat mechanic');
  for (const id of ['vampire-squid', 'dumbo-octopus', 'chambered-nautilus']) {
    assert.equal(has(id, 'ink'), false); assert.equal(has(id, 'tentacles'), false);
  }
});

test('QA catalog: combined search, category, depth and traits remain truthful across overlapping habitats and empty results', () => {
  const before = CATALOG_ENTRIES.map(item => item.species.id);
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { query: '  ＢＬＵＥ－ＳＨＡＲＫ  ', category: 'sharks', zone: 'twilight', trait: 'active-hunter' }).map(item => item.species.id), ['blue-shark']);
  assert.ok(filterCatalog(CATALOG_ENTRIES, { category: 'sharks', zone: 'shelf' }).includes(entry('blue-shark')));
  assert.ok(filterCatalog(CATALOG_ENTRIES, { category: 'sharks', zone: 'twilight' }).includes(entry('blue-shark')), 'a cross-depth animal is not assigned to one exclusive depth tab');
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { query: '鯨鯊', category: 'whales' }), []);
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { category: 'whales', zone: 'hadal' }), [], 'the deepest band does not invent trench whales');
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { query: '鸚鵡螺', trait: 'ink' }), []);
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { query: '<script>missing-species</script>' }), []);
  assert.equal(filterCatalog(CATALOG_ENTRIES, { query: ' \t\n' }).length, 70);
  assert.deepEqual(CATALOG_ENTRIES.map(item => item.species.id), before, 'searching does not reorder or unlock the source catalog');
});

test('QA catalog shortcut: B toggles only outside editing, composition, other dialogs and browser shortcuts', () => {
  const event = { code: 'KeyB', repeat: false, isComposing: false, ctrlKey: false, metaKey: false, altKey: false };
  assert.equal(catalogShortcut(event, false, false, false), 'open');
  assert.equal(catalogShortcut(event, false, true, false), 'close');
  for (const open of [false, true]) {
    assert.equal(catalogShortcut(event, true, open, false), undefined, 'B in the search field remains text');
    assert.equal(catalogShortcut(event, false, open, true), undefined);
    for (const flag of ['repeat', 'isComposing', 'ctrlKey', 'metaKey', 'altKey']) assert.equal(catalogShortcut({ ...event, [flag]: true }, false, open, false), undefined, flag);
    for (const code of ['KeyF', 'KeyW', 'Space', 'Escape', 'Enter']) assert.equal(catalogShortcut({ ...event, code }, false, open, false), undefined, `${code} stays with native dialog/game routing`);
  }
});

function inspectVisibleVertices(group: THREE.Group): number {
  group.updateMatrixWorld(true);
  const vertex = new THREE.Vector3(), instance = new THREE.Matrix4(), transform = new THREE.Matrix4();
  let count = 0;
  group.traverseVisible(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const positions = node.geometry.getAttribute('position');
    const instances = node instanceof THREE.InstancedMesh ? node.count : 1;
    for (let index = 0; index < instances; index++) {
      transform.copy(node.matrixWorld);
      if (node instanceof THREE.InstancedMesh) { node.getMatrixAt(index, instance); transform.multiply(instance); }
      assert.ok(transform.elements.every(Number.isFinite));
      for (let i = 0; i < positions.count; i++) {
        vertex.fromBufferAttribute(positions, i).applyMatrix4(transform);
        assert.ok(vertex.toArray().every(Number.isFinite));
        assert.ok(vertex.length() < 1.8, 'the visible, animated specimen remains centered and normalized rather than retaining ocean coordinates');
        count++;
      }
    }
  });
  return count;
}

test('QA catalog specimen: all 70 actual game models render finite, centered geometry through real animation updates', t => {
  const dataBefore = JSON.stringify(SPECIES); let vertices = 0;
  for (const species of SPECIES) {
    const specimen = new CatalogSpecimen(species);
    try {
      for (const time of [0, .4, 1.7]) {
        specimen.update(time, .05);
        const count = inspectVisibleVertices(specimen.group);
        assert.ok(count > 0, `${species.id} must have a real visible model, not an empty batch or placeholder`); vertices += count;
      }
    } finally { specimen.dispose(); }
  }
  assert.equal(JSON.stringify(SPECIES), dataBefore, 'detached animated specimens do not mutate the authoritative species records');
  t.diagnostic(`Inspected ${vertices} transformed vertices across 70 species and three animation times.`);
});

test('QA catalog specimen: switching among batched animals, continuous sharks and angler rigs releases each owned resource once', () => {
  const scene = new THREE.Group();
  for (const id of ['anchovy', 'blue-shark', 'whale-shark', 'angler', 'giant-squid', 'chambered-nautilus', 'blue-shark']) {
    const specimen = new CatalogSpecimen(getSpecies(id)!); scene.add(specimen.group); specimen.update(.3, .05);
    const resources = new Map<THREE.BufferGeometry | THREE.Material, number>();
    specimen.group.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      resources.set(node.geometry, 0);
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) resources.set(material, 0);
    });
    for (const resource of resources.keys()) resource.addEventListener('dispose', () => resources.set(resource, resources.get(resource)!+1));
    assert.ok(resources.size > 0); assert.ok(inspectVisibleVertices(specimen.group) > 0);
    specimen.dispose(); specimen.dispose(); specimen.update(3, .05);
    assert.equal(scene.children.length, 0); assert.equal(inspectVisibleVertices(specimen.group), 0);
    for (const count of resources.values()) assert.equal(count, 1, `${id}: each replaced geometry/material is disposed once, even if close/destroy are repeated`);
  }
});
