import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { WORLD, PALETTE, STAGES } from '../shared/types.ts';
import { getSpecies, seafloorDepth, OCEAN_MAX_DEPTH } from '../shared/ecology.ts';

function seeded(seed = 42) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
function cleanOcean() {
  const sim = createSimulation('TESTS', false, seeded());
  sim.predators.length = 0; sim.hazards.length = 0; sim.foods.length = 0;
  const player = sim.addPlayer('fish', '測試魚', PALETTE[0]);
  sim.foods.length = 0; player.x = 1600; player.y = 1100;
  return { sim, player };
}

test('diagonal and oversized input cannot move faster than normal movement', () => {
  const a = cleanOcean(), b = cleanOcean(), c = cleanOcean();
  a.sim.setInput('fish', { x: 1, y: 0, boost: false });
  b.sim.setInput('fish', { x: 1, y: 1, boost: false });
  c.sim.setInput('fish', { x: 100000, y: 100000, boost: false });
  a.sim.step(0.1); b.sim.step(0.1); c.sim.step(0.1);
  const moved = (p: typeof a.player) => Math.hypot(p.x - 1600, p.y - 1100);
  assert.ok(Math.abs(moved(a.player) - moved(b.player)) < 1e-8);
  assert.ok(Math.abs(moved(a.player) - moved(c.player)) < 1e-8);
});

test('movement remains in ocean and stale or non-finite input stops safely', () => {
  const { sim, player } = cleanOcean();
  player.x = WORLD.width - 30; player.y = WORLD.height - 50;
  for (let i = 0; i < 25; i++) { sim.setInput('fish', { x: 1, y: 1, boost: false }); sim.step(0.05); }
  assert.ok(player.x <= WORLD.width - player.size - 10);
  assert.ok(player.y <= WORLD.height - player.size - 25);
  player.x = 1600; player.y = 1100;
  sim.setInput('fish', { x: Number.NaN, y: Infinity, boost: false });
  for (let i = 0; i < 20; i++) sim.step(0.05);
  const stoppedAt = { x: player.x, y: player.y };
  sim.step(0.1);
  assert.equal(player.x, stoppedAt.x); assert.equal(player.y, stoppedAt.y);
  assert.ok(Number.isFinite(player.x) && Number.isFinite(player.y));
});

test('boost consumes stamina, movement recharges it, and boosting is faster', () => {
  const normal = cleanOcean(), boost = cleanOcean();
  normal.sim.setInput('fish', { x: 1, y: 0, boost: false });
  boost.sim.setInput('fish', { x: 1, y: 0, boost: true });
  normal.sim.step(0.25); boost.sim.step(0.25);
  assert.ok(boost.player.x > normal.player.x);
  assert.ok(boost.player.stamina < 100);
  const before = boost.player.stamina;
  boost.sim.setInput('fish', { x: 0, y: 0, boost: false }); boost.sim.step(0.25);
  assert.ok(boost.player.stamina > before);
  assert.equal(boost.player.boosting, false);
});

test('a killed prey drops one meal and advances growth with healing', () => {
  const { sim, player } = cleanOcean();
  const friend = sim.addPlayer('friend', '朋友', PALETTE[1]);
  friend.x = player.x; friend.y = player.y;
  sim.foods.length = 0; player.food = STAGES[1].min - 2; player.hp = 78;
  sim.foods.push({ id: 'meal', x: player.x, y: player.y, kind: 'shrimp', size: 5, value: 2 });
  sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true });
  sim.step(0.05);
  assert.equal(player.food, STAGES[1].min); assert.equal(player.stage, 1); assert.equal(player.size, STAGES[1].size);
  assert.equal(player.hp, 100); assert.equal(friend.food, 0);
  assert.equal(sim.foods.some(food => food.id === 'meal'), false);
});

test('predators damage once during invulnerability; dead fish cannot move or eat; respawn resets state', () => {
  const { sim, player } = cleanOcean();
  const shark = { id: 'shark', kind: 'shark' as const, x: 1600, y: 1100, depth: player.depth, angle: 0, size: 62 };
  sim.predators.push(shark);
  player.invulnerable = 0;
  sim.step(0.05); assert.equal(player.hp, 66);
  player.x = 1600; player.y = 1100;
  sim.step(0.05); assert.equal(player.hp, 66);
  for (let hit = 0; hit < 2; hit++) { player.x = shark.x; player.y = shark.y; player.depth = shark.depth; player.invulnerable = 0; sim.step(0.05); }
  assert.equal(player.alive, false); assert.equal(player.hp, 0);
  assert.equal(player.deathReason, '成了鯊魚的午餐');
  const location = { x: player.x, y: player.y }, food = player.food;
  sim.foods.push({ id: 'afterlife-meal', ...location, kind: 'meat', value: 3, size: 6 });
  sim.setInput('fish', { x: 1, y: 0, boost: true }); sim.step(0.05);
  assert.equal(player.x, location.x); assert.equal(player.food, food);
  const revived = sim.respawn('fish');
  assert.ok(revived?.alive); assert.equal(revived.hp, 100); assert.equal(revived.food, 0); assert.equal(revived.name, '測試魚');
  assert.equal(sim.respawn('fish'), null);
});

test('live prey is never contact-eaten, but a small player can defeat larger prey', () => {
  const { sim, player } = cleanOcean();
  const prey = { id: 'large-meal', x: player.x + 10, y: player.y, depth: player.depth, kind: 'starfish' as const, size: 24, value: 5 };
  sim.foods.push(prey);
  sim.step(0.05); assert.equal(player.food, 0); assert.ok(sim.foods.includes(prey));
  sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true }); sim.step(0.05);
  assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(sim.foods[0].hp, 5); assert.equal(player.food, 0);
  for (let i = 0; i < 12; i++) { sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true }); sim.step(0.05); }
  assert.equal(player.lastAttack?.kind, 'kill'); assert.equal(player.food, 5);
  assert.equal(sim.foods.some(food => food.id === prey.id), false);
});

test('predator can damage fish, while spawn protection prevents immediate death', () => {
  const { sim, player } = cleanOcean();
  sim.predators.push({ id: 'shark', x: player.x, y: player.y, angle: 0, size: 62, kind: 'shark' });
  sim.step(0.05); assert.equal(player.hp, 100);
  player.invulnerable = 0; sim.step(0.05); assert.equal(player.hp, 66);
});

test('environment cycles through currents, feeding and fishing and replenishes food', () => {
  const { sim } = cleanOcean();
  const events = [];
  for (let i = 0; i < 4; i++) { sim.event.remaining = 0.01; sim.step(0.05); events.push(sim.event.kind); }
  assert.deepEqual(events, ['current', 'feeding', 'fishing', 'calm']);
  sim.foods.length = 0;
  for (let i = 0; i < 50; i++) sim.step(0.05);
  assert.ok(sim.foods.length > 0);
});

test('spawn algorithm keeps new fish clear of predators and fishing gear', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const sim = createSimulation('SAFE', false, seeded(seed));
    const player = sim.addPlayer('new', '小魚', PALETTE[0]);
    for (const p of sim.predators) assert.ok(Math.hypot(p.x - player.x, p.y - player.y, p.depth! - player.depth!) > p.size + 80);
    for (const h of sim.hazards) assert.ok(Math.hypot(h.x - player.x, h.y - player.y, h.depth! - player.depth!) > h.radius + 80);
  }
});

test('diving and rising are authoritative, bounded and expire with stale input', () => {
  const { sim, player } = cleanOcean();
  assert.equal(player.depth, 260);
  const originalAngle = player.angle;
  sim.setInput('fish', { x: 0, y: 0, dive: 1, boost: false }); sim.step(0.1);
  assert.equal(player.depth, 279); assert.equal(player.angle, originalAngle);
  sim.setInput('fish', { x: 0, y: 0, dive: -1, boost: false }); sim.step(0.1);
  assert.equal(player.depth, 260);
  player.x = 8000; // The expanded western shelf is shallow; descend over the actual open slope.
  for (let i = 0; i < 80; i++) { sim.setInput('fish', { x: 0, y: 0, dive: 1, boost: false }); sim.step(0.05); }
  assert.equal(player.depth, 1020, 'a newly spawned fish can swim beyond the former size-based depth lock');
  for (let i = 0; i < 110; i++) { sim.setInput('fish', { x: 0, y: 0, dive: -1, boost: false }); sim.step(0.05); }
  assert.equal(player.depth, 20);
  player.depth = 260;
  sim.setInput('fish', { x: 0, y: 0, dive: 1, boost: false });
  for (let i = 0; i < 20; i++) sim.step(0.05);
  const stopped = player.depth; sim.step(0.25); assert.equal(player.depth, stopped);
  sim.setInput('fish', { x: 0, y: 0, dive: Number.NaN, boost: false }); sim.step(0.05);
  assert.equal(player.depth, stopped);
});

test('three-axis input is normalized so diagonal diving cannot grant extra speed', () => {
  const { sim, player } = cleanOcean();
  sim.setInput('fish', { x: 1, y: 1, dive: 1, boost: false }); sim.step(0.1);
  const normalizedDistance = Math.hypot((player.x - 1600) / 19, (player.y - 1100) / 19, (player.depth! - 260) / 19);
  assert.ok(Math.abs(normalizedDistance - 1) < 1e-8);
  const oversized = cleanOcean();
  oversized.sim.setInput('fish', { x: 1000, y: 1000, dive: 1000, boost: false }); oversized.sim.step(0.1);
  assert.ok(Math.abs(oversized.player.depth! - player.depth!) < 1e-8);
  assert.ok(Math.abs(oversized.player.x - player.x) < 1e-8);
});

test('free swimming follows its visible pitch and has equal speed along every 3D heading', () => {
  for (const boost of [false, true]) {
    const lengths: number[] = [];
    for (const direction of [{ x: 1, y: 0, dive: 0 }, { x: 0, y: 0, dive: 1 }, { x: 1, y: 1, dive: 1 }, { x: 0.5, y: 0, dive: Math.sqrt(3) / 2 }]) {
      const { sim, player } = cleanOcean();
      sim.setInput(player.id, { ...direction, boost }); sim.step(0.1);
      const dx = player.x - 1600, dy = player.y - 1100, dz = player.depth! - 260;
      lengths.push(Math.hypot(dx, dy, dz));
      assert.ok(Math.abs(player.pitch! + Math.atan2(dz, Math.hypot(dx, dy))) < 1e-8, 'fish pitch must match its actual trajectory');
    }
    for (const length of lengths) assert.ok(Math.abs(length - lengths[0]) < 1e-8);
  }
});

test('food and predators must overlap at the same depth to interact', () => {
  const { sim, player } = cleanOcean();
  sim.foods.push({ id: 'deep-meal', x: player.x, y: player.y, depth: 460, kind: 'shrimp', size: 5, value: 2 });
  sim.step(0.05); assert.equal(player.food, 0);
  player.depth = 460; sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true }); sim.step(0.05); assert.equal(player.food, 2);
  player.depth = 260; player.invulnerable = 0;
  sim.predators.push({ id: 'deep-shark', x: player.x, y: player.y, depth: 390, angle: 0, size: 62, kind: 'shark' });
  sim.step(0.05); assert.equal(player.hp, 100);
  assert.ok(sim.predators[0].depth! < 390, 'predator follows prey vertically within its layer');
  sim.predators[0].depth = player.depth; sim.predators[0].x = player.x;
  sim.step(0.05); assert.equal(player.hp, 66);
});

test('hook bait requires close 3D contact rather than the decorative hook radius', () => {
  const hook = cleanOcean(); hook.player.invulnerable = 0;
  hook.player.x = 8000;
  hook.sim.hazards.push({ id: 'deep-hook', x: hook.player.x, y: hook.player.y, depth: 500, kind: 'hook', radius: 22, phase: 0, bait: { size: 6, value: 2, available: true } });
  hook.sim.step(0.05); assert.equal(hook.player.hp, 100);
  assert.equal(hook.player.fishing, null);
  hook.player.depth = 475; hook.sim.step(0.05);
  assert.equal(hook.player.fishing, null, '25 units away is outside the small bait contact range');
  hook.player.depth = 483; hook.sim.step(0.05);
  assert.equal(hook.player.hp, 100); assert.ok(hook.player.fishing);
});

test('every generated entity includes a finite depth and starter food stays reachable', () => {
  const sim = createSimulation('THREED', false, seeded());
  const player = sim.addPlayer('new', '小魚', PALETTE[0]);
  const snapshot = sim.snapshot();
  for (const entity of [...snapshot.players, ...snapshot.foods, ...snapshot.predators, ...snapshot.hazards]) {
    assert.equal(typeof entity.depth, 'number'); assert.ok(Number.isFinite(entity.depth));
    assert.ok(entity.depth! >= 0 && entity.depth! <= OCEAN_MAX_DEPTH);
    assert.ok(entity.depth! <= seafloorDepth(entity.x, entity.y));
    if ('species' in entity) { const species = getSpecies(entity.species); if (species) assert.ok(entity.depth! >= species.minDepth && entity.depth! <= species.maxDepth); }
  }
  const nearby = snapshot.foods.filter(food => Math.hypot(food.x - player.x, food.y - player.y, food.depth! - player.depth!) < 240 && food.size < player.size && getSpecies(food.species)?.edible && !getSpecies(food.species)?.toxic);
  assert.ok(nearby.length >= 3);
});
