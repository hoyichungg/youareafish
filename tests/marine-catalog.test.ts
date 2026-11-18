import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG_ENTRIES, CATALOG_CATEGORIES, CATALOG_TRAITS, filterCatalog } from '../shared/marine-catalog.ts';
import { SPECIES } from '../shared/ecology.ts';

const entry = (id: string) => {
  const result = CATALOG_ENTRIES.find(row => row.species.id === id);
  assert.ok(result, `missing ${id}`); return result;
};
const traits = (id: string) => entry(id).traits.map(trait => trait.id);

test('the complete public catalog preserves sources and classifies animals rather than renderer shapes', () => {
  assert.equal(CATALOG_ENTRIES.length, 70); assert.equal(new Set(CATALOG_ENTRIES.map(row => row.species.id)).size, 70);
  for (const species of SPECIES) {
    const row = entry(species.id);
    assert.equal(row.species, species, 'biology facts and sources come unchanged from the existing catalog');
    assert.ok(CATALOG_CATEGORIES.some(category => category.id === row.category));
    assert.ok(row.traits.every(trait => CATALOG_TRAITS.some(option => option.id === trait.id && option.label === trait.label)));
    assert.ok(row.dietLabel.startsWith('本作食物鏈：')); assert.ok(row.reaction.startsWith('本作受威脅反應：'));
  }
  for (const id of ['whale-shark', 'shark', 'goblin-shark']) assert.equal(entry(id).category, 'sharks');
  for (const id of ['sperm-whale', 'blue-whale']) assert.equal(entry(id).category, 'whales');
  for (const id of ['chambered-nautilus', 'vampire-squid', 'dumbo-octopus']) assert.equal(entry(id).category, 'cephalopods');
  assert.equal(entry('hadal-amphipod').category, 'crustaceans'); assert.equal(entry('sea-pig').category, 'echinoderms');
  assert.equal(entry('green-turtle').category, 'turtles'); assert.equal(entry('seahorse').category, 'fish');
});

test('filter feeders do not become hostile sharks and legacy edible flags never forbid player attacks', () => {
  for (const id of ['whale-shark', 'blue-whale', 'manta-ray']) {
    assert.ok(traits(id).includes('filter-feeder')); assert.ok(!traits(id).includes('active-hunter'));
    assert.deepEqual(entry(id).preyNames, ['磷蝦']);
  }
  for (const id of ['moon-jelly', 'bigfin-squid', 'sperm-whale', 'green-turtle']) {
    assert.equal(entry(id).species.edible, false);
    assert.ok(entry(id).advice.some(text => text.includes('任何體型都能用 F 咬擊') && text.includes('擊敗後')));
    assert.ok(!traits(id).includes('active-hunter'));
  }
  assert.ok(traits('swordfish').includes('active-hunter'));
  assert.ok(traits('angler').includes('active-hunter'));
  assert.ok(entry('sperm-whale').preyNames.includes('大王魷魚'));
  assert.ok(!entry('swordfish').preyNames.includes('劍旗魚'), 'same-species cannibalism is not advertised');
});

test('cephalopod ink and tentacles follow species capabilities rather than their shared model kind', () => {
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { trait: 'ink' }).map(row => row.species.id).sort(), ['reef-octopus', 'giant-squid', 'glass-squid', 'deep-squid', 'reef-squid', 'humboldt-squid'].sort());
  assert.ok(!traits('reef-octopus').includes('tentacles'));
  for (const id of ['chambered-nautilus', 'vampire-squid', 'dumbo-octopus', 'bigfin-squid']) {
    assert.ok(!traits(id).includes('ink')); assert.ok(!traits(id).includes('tentacles'));
  }
});

test('deep habitats do not imply universal glow and threatened vampire tips remain conditional', () => {
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { trait: 'bioluminescent' }).map(row => row.species.id).sort(), ['lanternfish', 'deep-shrimp', 'angler', 'viperfish', 'dragonfish', 'vampire-squid'].sort());
  assert.ok(entry('vampire-squid').advice.some(text => text.includes('只在受威脅時') && text.includes('腕尖')));
  assert.ok(!traits('sea-pig').includes('bioluminescent')); assert.ok(!traits('hadal-snailfish').includes('bioluminescent'));
});

test('toxic flesh is distinct from lionfish defensive spines', () => {
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { trait: 'toxic-meat' }).map(row => row.species.id), ['pufferfish']);
  assert.ok(entry('pufferfish').advice.some(text => text.includes('持續中毒')));
  assert.ok(traits('red-lionfish').includes('defensive')); assert.ok(!traits('red-lionfish').includes('toxic-meat'));
  assert.match(entry('red-lionfish').species.fact, /毒棘不等於魚肉有毒/);
  assert.ok(!entry('red-lionfish').advice.some(text => text.includes('肉也帶毒')));
});

test('sperm whale defence is conditional and air breathers retain their surfacing requirement', () => {
  const sperm = entry('sperm-whale');
  for (const text of ['較小威脅', '可能', '重傷', '深處撤離', '呼吸時優先上浮']) assert.ok(sperm.reaction.includes(text));
  assert.doesNotMatch(sperm.reaction, /\d|%/, 'player guidance must not expose internal timers or size ratios');
  assert.ok(traits('sperm-whale').includes('defensive'));
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { trait: 'breathes-air' }).map(row => row.species.id).sort(), ['green-turtle', 'blue-whale', 'sperm-whale'].sort());
  assert.ok(!traits('whale-shark').includes('breathes-air'));
});

test('depth conversion and conjunctive filters retain species spanning multiple water layers', () => {
  assert.deepEqual(entry('sperm-whale').depthMeters, [0, 1400]);
  assert.deepEqual(entry('deep-shrimp').depthMeters, [700, 1000]);
  assert.deepEqual(entry('giant-phantom-jelly').zoneIds, ['twilight', 'midnight', 'abyss', 'hadal']);
  assert.deepEqual(entry('deep-squid').zoneIds, ['midnight']);
  assert.ok(filterCatalog(CATALOG_ENTRIES, { zone: 'shelf' }).includes(entry('anchovy')));
  assert.ok(filterCatalog(CATALOG_ENTRIES, { zone: 'hadal' }).includes(entry('bigfin-squid')));
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { query: '  ＷＨＡＬＥ　ＳＨＡＲＫ ', category: 'sharks', trait: 'filter-feeder', zone: 'twilight' }).map(row => row.species.id), ['whale-shark']);
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { query: '不存在的物種' }), []);
  assert.deepEqual(filterCatalog(CATALOG_ENTRIES, { category: 'whales', trait: 'ink' }), []);
  const subset = [entry('pufferfish'), entry('anchovy')];
  assert.deepEqual(filterCatalog(subset, {}), subset); assert.equal(filterCatalog(subset, { trait: 'toxic-meat' }).length, 1);
  assert.equal(subset.length, 2, 'filtering does not mutate the caller list');
});
