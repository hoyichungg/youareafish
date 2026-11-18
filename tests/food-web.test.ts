import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, creatureSeafloorLimit } from '../server/simulation.ts';
import { getSpecies, seafloorDepth } from '../shared/ecology.ts';
import { PALETTE, type Food, type Predator } from '../shared/types.ts';

function ocean() {
  const sim = createSimulation('FOODWEB', false, () => 0.5);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  return sim;
}
function prey(id: string, speciesId: string, x: number, depth: number, size: number, y = 10800): Food {
  const species = getSpecies(speciesId)!;
  return { id, species: speciesId, kind: species.kind, value: species.value, size, x, y, depth, angle: 0 };
}

test('an ineligible player in another layer cannot steal a natural NPC hunt or receive its rewards', () => {
  const sim = ocean(), player = sim.addPlayer('observer', '旁觀者', PALETTE[0]);
  Object.assign(player, { x: 14010, y: 10800, depth: 1450, invulnerable: 0 }); sim.foods.length = 0;
  const angler: Predator = { id: 'angler', species: 'angler', kind: 'angler', size: 47, x: 14000, y: 10800, depth: 1700, angle: 0 };
  const lantern = prey('lantern', 'lanternfish', 14100, 1700, 14);
  sim.predators.push(angler); sim.foods.push(lantern);
  let sawNpcTarget = false, sawEarlyEscape = false;
  for (let i = 0; i < 160; i++) {
    sim.step(0.05);
    if (angler.huntState?.targetId === lantern.id) { sawNpcTarget = true; assert.equal(angler.huntState.targetKind, 'food'); }
    if (lantern.huntState?.phase === 'fleeing' && lantern.lastHitAt === undefined) sawEarlyEscape = true;
    if (!sim.foods.includes(lantern)) break;
  }
  assert.ok(sawNpcTarget && sawEarlyEscape); assert.equal(sim.foods.includes(lantern), false);
  assert.equal(angler.huntState?.phase, 'sated'); assert.equal(sim.foods.some(food => food.sourceId === lantern.id), false);
  assert.equal(player.food, 0); assert.equal(player.runCoins, 0); assert.equal(player.hp, 100);
  assert.deepEqual(sim.drainRewards(), []);
});

test('being bitten interrupts satiety for defense without restarting or erasing the original feeding cooldown', () => {
  const sim = ocean();
  const shark: Predator = { id: 'shark', species: 'shark', kind: 'shark', size: 64, x: 14000, y: 10800, depth: 500, angle: 0 };
  const first = prey('first', 'anchovy', 14130, 500, 14);
  sim.predators.push(shark); sim.foods.push(first);
  for (let i = 0; i < 160 && sim.foods.includes(first); i++) sim.step(0.05);
  assert.equal(sim.foods.includes(first), false); assert.equal(shark.huntState?.phase, 'sated');
  const mealAt = sim.time, player = sim.addPlayer('biter', '魚', PALETTE[0]); sim.foods.length = 0;
  Object.assign(player, { x: shark.x - 80, y: shark.y, depth: shark.depth, invulnerable: 1000 });
  sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: shark.id, heading: { x: 1, y: 0 } }); sim.step(0.05);
  assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(shark.behavior?.state, 'warning');
  sim.setInput(player.id, { x: 0, y: 0, boost: false }); player.x += 2000;
  for (let i = 0; i < 150; i++) sim.step(0.05);
  assert.equal(shark.huntState?.phase, 'sated');
  assert.ok(shark.huntState.remaining < 6 && shark.huntState.remaining > 4);
  assert.ok(sim.time - mealAt > 7);
});

test('a real NPC defensive counter can leave one carcass without issuing player progression', () => {
  for (const approach of [-75, 75]) {
    const sim = ocean(), y = 1000, x = 600, depth = seafloorDepth(x, y) - 8;
    const crab = prey('defender', 'rock-crab', x, depth, 26, y), species = getSpecies('shark')!;
    const shark: Predator = { id: 'wounded-shark', species: 'shark', kind: 'shark', size: 40, hp: 10, maxHp: 56,
      x: x + approach, y, depth: creatureSeafloorLimit(species, 40, x + approach, y), angle: approach < 0 ? 0 : Math.PI };
    assert.ok(shark.depth! >= species.minDepth && shark.depth! <= species.maxDepth, 'the whole shark starts in a legal habitat, above the seabed');
    sim.foods.push(crab); sim.predators.push(shark);
    let actualCrabHit = false, travelled = 0;
    for (let i = 0; i < 140 && sim.predators.includes(shark); i++) {
      const before = { x: shark.x, y: shark.y, depth: shark.depth! }, oldHp = shark.hp!, crabHp = crab.hp, previousHit = crab.lastHitAt;
      sim.step(0.05);
      const dx = shark.x - before.x, dy = shark.y - before.y, dz = shark.depth! - before.depth;
      travelled += Math.hypot(dx, dy, dz);
      assert.ok(shark.depth! <= creatureSeafloorLimit(species, shark.size, shark.x, shark.y) + 1e-7, 'both uphill and downhill approaches keep the complete shark above the floor');
      assert.ok(Math.abs(dz) <= 70 * .05 + 1e-7, 'following the slope cannot teleport the shark to another depth');
      if (crab.lastHitAt !== undefined && crab.lastHitAt !== previousHit) {
        actualCrabHit = true;
        const lengthSquared = dx * dx + dy * dy + dz * dz;
        const t = lengthSquared ? Math.max(0, Math.min(1, ((crab.x - before.x) * dx + (crab.y - before.y) * dy + (crab.depth! - before.depth) * dz) / lengthSquared)) : 0;
        const contactDistance = Math.hypot(crab.x - before.x - dx * t, crab.y - before.y - dy * t, crab.depth! - before.depth - dz * t);
        assert.ok(contactDistance <= shark.size * .65 + crab.size * .55 + 1e-7, 'the crab is hurt only after the actual shark sweep reaches it');
        assert.equal(crabHp! - crab.hp!, 12, 'the natural bite is nonlethal and leaves the crab able to defend');
      }
      if (shark.hp! < oldHp) {
        assert.ok(actualCrabHit, 'defensive damage follows the real provocation');
        assert.ok(Math.hypot(shark.x - crab.x, shark.y - crab.y, shark.depth! - crab.depth!) < crab.size + shark.size + 5, 'the crab counter reaches the actual attacker rather than dealing remote damage');
      }
    }
    assert.ok(actualCrabHit); assert.equal(sim.predators.includes(shark), false);
    assert.ok(travelled > 40, 'the legal shark actually approaches instead of remaining stuck at the slope');
    for (let i = 0; i < 30; i++) sim.step(.05);
    assert.equal(sim.foods.filter(food => food.kind === 'meat' && food.sourceId === shark.id).length, 1);
    assert.deepEqual(sim.drainRewards(), []);
  }
});

test('NPC squid hunting consumes its prey only after the synchronized club sweep really hits', () => {
  const sim = ocean(), squid = prey('hunter-squid', 'giant-squid', 14000, 1800, 180), lantern = prey('lantern', 'lanternfish', 14400, 1800, 20);
  sim.foods.push(squid, lantern);
  let sawAim = false, sawExtension = false;
  for (let i = 0; i < 70 && sim.foods.includes(lantern); i++) {
    sim.step(0.05);
    if (squid.tentacleAttack?.phase === 'aiming') { sawAim = true; assert.equal(squid.tentacleAttack.targetKind, 'food'); assert.equal(lantern.hp, lantern.maxHp); }
    if (squid.tentacleAttack?.phase === 'extending') sawExtension = true;
  }
  assert.ok(sawAim && sawExtension); assert.equal(squid.tentacleAttack?.hit, true);
  assert.equal(sim.foods.includes(lantern), false); assert.equal(squid.huntState?.phase, 'sated');
  assert.equal(sim.foods.some(food => food.sourceId === lantern.id), false); assert.deepEqual(sim.drainRewards(), []);
});
