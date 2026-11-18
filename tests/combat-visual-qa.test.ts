import test from 'node:test';
import assert from 'node:assert/strict';
import { foodRenderKey } from '../src/species-renderer.ts';
import { isBleeding } from '../src/wound-renderer.ts';
import { SPECIES } from '../shared/ecology.ts';
import type { Food } from '../shared/types.ts';

test('QA combat visuals: drops from every species use the meat model instead of respawning the living species appearance', () => {
  for (const species of SPECIES) {
    const drop: Food = { id: `drop-${species.id}`, species: species.id, kind: 'meat', sourceKind: species.kind, x: 0, y: 0, depth: 260, size: 6, value: 2 };
    assert.equal(foodRenderKey(drop), '__meat');
  }
});

test('QA combat visuals: injury bleeding respects the thirty-percent threshold, healing, death and a valid time-zero physical hit', () => {
  assert.equal(isBleeding(30, 100, 0), true);
  assert.equal(isBleeding(29.9, 100, 12), true);
  assert.equal(isBleeding(30.1, 100, 12), false);
  assert.equal(isBleeding(0, 100, 12), false);
  assert.equal(isBleeding(3, 10, 0), true);
  assert.equal(isBleeding(3.1, 10, 0), false);
  assert.equal(isBleeding(20, 100), false, 'poison-only health loss does not invent a physical wound');
});
