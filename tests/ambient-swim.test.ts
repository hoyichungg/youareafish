import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, creatureSeafloorLimit, COMBAT_RULES } from '../server/simulation.ts';
import { getSpecies } from '../shared/ecology.ts';
import type { Food, Vec } from '../shared/types.ts';

const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, a.depth! - b.depth!);
function ocean(seed = 3) {
  return createSimulation('SWIM', false, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

test('the opening school crosses the view in three dimensions without displacing the easy first prey', () => {
  const room = ocean(), player = room.addPlayer('visitor', '魚', '#f6bf64');
  const school = room.foods.filter(f => f.species === 'anchovy' && distance(f, player) < 550);
  assert.equal(school.length, 6);
  assert.ok(room.foods.filter(f => f.species === 'prawn' && distance(f, player) < 160).length >= 4);
  const start = school.map(f => ({ ...f }));
  for (let i = 0; i < 60; i++) {
    room.step(0.05);
    for (const member of school) {
      assert.ok(member.x > player.x && room.foods.includes(member));
      assert.ok(school.some(other => member !== other && distance(member, other) < 100), 'no member loses contact with the group');
    }
  }
  assert.ok(school.every((fish, i) => distance(fish, start[i]) > 80));
  assert.ok(school.filter((fish, i) => Math.abs(fish.depth! - start[i].depth!) > 3).length >= 3);
  room.addPlayer('friend', '朋友', '#f6bf64');
  assert.ok(room.populationCount <= COMBAT_RULES.creatureBudget);
});

test('undisturbed reef fish vary their speed, heading and pitch and stay in habitat', () => {
  const room = ocean();
  room.foods.length = room.predators.length = 0;
  const species = getSpecies('clownfish')!;
  const fish: Food = { id: 'reef', species: species.id, kind: 'fish', x: 800, y: 900, depth: 235, size: 12, angle: 0, value: 3 };
  room.foods.push(fish);
  const depths: number[] = [], angles: number[] = [], speeds: number[] = [];
  for (let i = 0; i < 140; i++) {
    const before = { ...fish };
    room.step(0.05);
    assert.ok(fish.depth! >= species.minDepth && fish.depth! <= species.maxDepth);
    assert.ok(fish.depth! <= creatureSeafloorLimit(species, fish.size, fish.x, fish.y));
    assert.ok(Number.isFinite(fish.pitch));
    depths.push(fish.depth!); angles.push(fish.angle!); speeds.push(distance(before, fish) / 0.05);
  }
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  assert.ok(spread(angles) > 0.35 && spread(depths) > 10 && spread(speeds) > 5);
  assert.ok(speeds.every(speed => speed > 24 && speed < 55), 'idle movement remains slower than escape');
});
