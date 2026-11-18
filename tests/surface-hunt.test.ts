import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, COMBAT_RULES } from '../server/simulation.ts';
import { PALETTE, WORLD, type Boat } from '../shared/types.ts';
import { SURFACE_HUNT_RULES, getBoatRoll, getBoatCrewPosition, getBoatCrewLaunchVelocity, intersectsBoatUnderside, getAirborneBiteHeading } from '../shared/surface-hunt.ts';

test('boat roll and the thrown chest anchor use the same rotated 3D pose', () => {
  const boat: Boat = { id: 'geometry', x: 1000, y: 1000, depth: 0, angle: Math.PI / 2, kind: 'net', state: 'capsizing', age: SURFACE_HUNT_RULES.capsizingSeconds / 2, crewReleased: false, rollDirection: 1 };
  assert.equal(getBoatRoll(boat), Math.PI / 2);
  const chest = getBoatCrewPosition(boat);
  assert.ok(Math.abs(chest.x - 941) < 1e-8); assert.ok(Math.abs(chest.y - 993) < 1e-8); assert.ok(Math.abs(chest.depth!) < 1e-8);
  const velocity = getBoatCrewLaunchVelocity(boat);
  assert.ok(Math.abs(velocity.x + SURFACE_HUNT_RULES.castawayLaunchSpeed) < 1e-8); assert.equal(velocity.depth, -SURFACE_HUNT_RULES.castawayLaunchUp);
  assert.equal(intersectsBoatUnderside(boat, { x: 1000, y: 1080, depth: 70 }, { x: 1000, y: 1080, depth: 20 }, 46), true);
  assert.equal(intersectsBoatUnderside(boat, { x: 1080, y: 1000, depth: 70 }, { x: 1080, y: 1000, depth: 20 }, 46), false);
  assert.equal(intersectsBoatUnderside(boat, { x: 1000, y: 1000, depth: 20 }, { x: 1000, y: 1000, depth: 70 }, 46), false);
});

test('airborne head aiming stays in its 60 degree cone without altering flight momentum', () => {
  for (const velocity of [{ x: 140, y: 0, depth: -100 }, { x: 0, y: 0, depth: -260 }, { x: 0, y: 160, depth: 100 }]) {
    const original = { ...velocity };
    for (const requested of [{ x: -1, y: 0, depth: 1 }, { x: 0, y: 1, depth: 0 }, { x: 0, y: 0, depth: 0 }]) {
      const heading = getAirborneBiteHeading(velocity, requested), length = Math.hypot(velocity.x, velocity.y, velocity.depth);
      assert.ok(Math.abs(Math.hypot(heading.x, heading.y, heading.depth!) - 1) < 1e-8);
      const dot = (heading.x * velocity.x + heading.y * velocity.y + heading.depth! * velocity.depth) / length;
      assert.ok(dot >= Math.cos(SURFACE_HUNT_RULES.airborneHeadAngle) - 1e-8);
      assert.deepEqual(velocity, original);
    }
  }
});

test('natural fishing casts reference bounded stable boats and reserve each crew before launch', () => {
  let seed = 42; const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const sim = createSimulation('FLEET', false, random);
  const player = sim.addPlayer('watcher', '觀察魚', PALETTE[0]); player.x = 90; player.y = 90; player.invulnerable = 1000;
  const positions = new Map<string, { x: number; y: number }>(); let sawReuse = false;
  for (let i = 0; i < 320; i++) {
    sim.step(0.25);
    assert.ok(sim.boats.length <= SURFACE_HUNT_RULES.maximumBoats); assert.ok(sim.populationCount <= COMBAT_RULES.creatureBudget);
    assert.equal(sim.populationCount, sim.foods.length + sim.predators.length + sim.castaways.length + sim.boats.filter(boat => !boat.crewReleased).length);
    for (const boat of sim.boats) {
      if (positions.has(boat.id)) assert.deepEqual({ x: boat.x, y: boat.y }, positions.get(boat.id));
      else positions.set(boat.id, { x: boat.x, y: boat.y });
      const extentX = Math.abs(Math.cos(boat.angle)) * 100 + Math.abs(Math.sin(boat.angle)) * 37;
      const extentY = Math.abs(Math.sin(boat.angle)) * 100 + Math.abs(Math.cos(boat.angle)) * 37;
      assert.ok(boat.x >= extentX && boat.x <= WORLD.width - extentX);
      assert.ok(boat.y >= extentY && boat.y <= WORLD.height - extentY);
      if (sim.hazards.filter(hazard => hazard.boatId === boat.id).length > 1) sawReuse = true;
    }
    for (const hazard of sim.hazards) {
      const boat = sim.boats.find(boat => boat.id === hazard.boatId);
      assert.ok(boat); assert.equal(hazard.origin!.x, boat.x); assert.equal(hazard.origin!.y, boat.y);
    }
  }
  assert.ok(positions.size > 0); assert.ok(sawReuse, 'multiple casts reuse a stable fishing boat');
});
