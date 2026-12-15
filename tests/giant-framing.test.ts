import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import test, { type TestContext } from 'node:test';
import { seafloorDepth } from '../shared/ecology.ts';
import { GIANT_SOLE_HEIGHT, giantFloorDepth, giantMouth, idleGiant } from '../shared/giant-locomotion.ts';
import { WORLD, type Vec } from '../shared/types.ts';
import { KaijuBattleRenderer } from '../src/kaiju-renderer.ts';
import * as THREE from 'three';
import { KAIJU_RULES, atomicOrigin } from '../shared/kaiju.ts';
import type { KaijuModel } from '../src/kaiju-model.ts';

// Exercise the real camera without a WebGL context or the unrelated HUD styles.
if (typeof nodeModule.registerHooks === 'function') {
  nodeModule.registerHooks({ load(url, context, next) {
    return url.endsWith('.css') ? { format: 'module', source: 'export default {}', shortCircuit: true } : next(url, context);
  } });
} else {
  nodeModule.register('data:text/javascript,' + encodeURIComponent(
    "export async function load(url,ctx,next){return url.endsWith('.css')?{format:'module',source:'export default {}',shortCircuit:true}:next(url,ctx)}"
  ), import.meta.url);
}

async function harness(t: TestContext) {
  const { OceanRenderer } = await import('../src/renderer.ts');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({style:{}}) } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'document', previous); else Reflect.deleteProperty(globalThis, 'document'); });

  const noop = () => {};
  const effect = {update: noop, retain: noop};
  const camera = new THREE.PerspectiveCamera(48, 1, 5, 9000);
  const fishModels = new Map<string, KaijuModel>();
  const player = { id: 'giant', alive: true, size: KAIJU_RULES.size, x: 14000, y: 10800, depth: 40,
    angle: 0, pitch: 0, kaiju: { startedAt: 0, kills: 0, atomicReadyAt: 0, atomicUntil: 0, locomotion: idleGiant() } };
  const view = Object.assign(Object.create(OceanRenderer.prototype), {
    snapshot: {players: [player], foods: [], predators: [], time: 1}, playerId: player.id, visualTime: 1,
    actors: new THREE.Group(), camera, lookAt: new THREE.Vector3(), fishModels, surfaceViewBlend: 0,
    labels: {append: noop}, renderer: {getPixelRatio: () => 1}, marineLife: effect, npcHunts: effect,
    predatorMotion: effect, sharkMotion: effect, surfaceActors: effect, kaijuBattle: effect, wounds: effect, ink: effect,
    updateBirds: noop, updateHazards: noop, updateFishingEffects: noop, updateWaterEffects: noop, updateBreachEffects: noop,
  });
  const frame = (dt = .05) => {
    view.visualTime += dt;
    view.updateWorld(view.visualTime, dt);
    const rig = fishModels.get(player.id)!;
    rig.group.updateMatrixWorld(true);
    return rig;
  };
  const resize = (width: number, height: number) => {
    Object.assign(view, {width, height, snapCamera: true});
    view.updateProjection();
  };
  resize(1440, 900);
  t.after(() => view.disposeObject(view.actors));
  return {view, player, camera, resize, frame};
}

test('giant head and torso stay inside the chase view at the larger survival scale', async t => {
  const { player, camera, resize, frame } = await harness(t);
  for (const [width, height] of [[1440,900], [390,844], [844,390]]) {
    for (const [swim, lift] of [[0,0], [1,-1], [1,0], [1,1]]) {
      Object.assign(player.kaiju.locomotion, { mode: swim ? 'swimming' : 'treading', swim, lift, speed: swim });
      player.depth = swim ? 530 : 40;
      player.pitch = lift * Math.PI / 3;
      for (let i = 0; i < 20; i++) frame();
      resize(width, height);
      const rig = frame();
      assert.equal(camera.position.y < 700, Boolean(swim));
      assert.equal(rig.group.scale.x, KAIJU_RULES.size);
      const current = new THREE.Box3(), previousSize = new THREE.Box3();
      // Keep lens, pose and target fixed when comparing with the former size 110.
      const p = new THREE.Vector3();
      for (const part of [rig.body, rig.kaijuRig.head]) part.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        const vertices = node.geometry.getAttribute('position');
        for (let i = 0; i < vertices.count; i++) {
          p.fromBufferAttribute(vertices, i).applyMatrix4(node.matrixWorld);
          current.expandByPoint(p.clone().project(camera));
          previousSize.expandByPoint(p.lerp(rig.group.position, 1 - 110 / KAIJU_RULES.size).project(camera));
        }
      });
      const message = `${width}×${height}, swim ${swim}, lift ${lift}`;
      assert.ok(current.min.x > -1 && current.max.x < 1 && current.min.y > -1 && current.max.y < 1, message);
      assert.ok(current.min.z > -1 && current.max.z < 1, message);
      const fraction = (current.max.y - current.min.y) / 2;
      assert.ok(fraction > (width < height ? .18 : .40) * (swim ? .52 : 1), message);
      const originalFraction = (previousSize.max.y - previousSize.min.y) / 2;
      assert.ok(fraction > 1.4 * originalFraction, message);
    }
  }

});

function footClearance(leg: THREE.Group): number {
  const p = new THREE.Vector3();
  let gap = Infinity;
  leg.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const vertices = node.geometry.getAttribute('position');
    for (let i = 0; i < vertices.count; i++) {
      p.fromBufferAttribute(vertices, i).applyMatrix4(node.matrixWorld);
      gap = Math.min(gap, p.y - 700 + seafloorDepth(p.x + WORLD.width / 2, p.z + WORLD.height / 2));
    }
  });
  return gap;
}

test('standing feet conform to slopes and alternate lifting only while moving', async t => {
  const { player, frame } = await harness(t);
  Object.assign(player, {x: 900, y: 1300});
  player.depth = giantFloorDepth(player) - GIANT_SOLE_HEIGHT;
  player.kaiju.locomotion.mode = 'grounded';
  const { legs } = frame().kaijuRig;
  for (let i = 0; i < 8; i++) {
    frame();
    assert.ok(legs.every(leg => Math.abs(footClearance(leg)) < .01 && leg.rotation.z === 0));
  }
  const raised = new Set<number>();
  Object.assign(player.kaiju.locomotion, { speed: .8, stride: .8 });
  for (let i = 0; i < 40; i++) {
    player.x += KAIJU_RULES.speed * .8 * .05;
    player.depth = giantFloorDepth(player) - GIANT_SOLE_HEIGHT;
    frame();
    const gaps = legs.map(footClearance);
    assert.ok(Math.abs(Math.min(...gaps)) < .01, 'one foot remains planted on the slope');
    gaps.forEach((gap, index) => { if (gap > 6) raised.add(index); });
  }
  assert.equal(raised.size, 2);
});

const world = (p: Vec) => new THREE.Vector3(p.x - WORLD.width / 2, 700 - (p.depth ?? 0), p.y - WORLD.height / 2);

test('floating and swimming use smooth pitch, a trailing tail and a consistent mouth origin', async t => {
  const { player, frame, view } = await harness(t);
  player.angle = .75;
  const rig = frame();
  const heights = [];
  for (let i = 0; i < 60; i++) {
    frame();
    heights.push(rig.group.position.y);
    assert.ok(rig.kaijuRig.legs.every(leg => leg.rotation.z > .09));
    assert.equal(rig.kaijuRig.phase, 0);
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > 4);
  Object.assign(player.kaiju.locomotion, { mode: 'swimming', speed: 1, stride: 1 });
  for (let i = 1; i <= 40; i++) {
    player.kaiju.locomotion.swim = Math.min(i / 10, 1);
    const before = rig.group.rotation.z;
    frame();
    assert.ok(Math.abs(rig.group.rotation.z - before) < .16);
    assert.equal(rig.kaijuRig.phase, 0);
  }
  assert.ok(Math.abs(rig.group.rotation.z + 1.17) < .001);
  const tail = rig.kaijuRig.tailSegments;
  const delta = tail.at(-1)!.getWorldPosition(new THREE.Vector3()).sub(tail[0].getWorldPosition(new THREE.Vector3()));
  assert.ok(Math.abs(delta.y) < delta.length() * .15);
  assert.ok(world(giantMouth(player)).distanceTo(rig.mouth.getWorldPosition(new THREE.Vector3())) < .001);
  view.kaijuBattle = new KaijuBattleRenderer(view.actors, view.labels);
  const origin = atomicOrigin(player), heading = { x: Math.cos(player.angle), y: Math.sin(player.angle) };
  Object.assign(player.kaiju, { atomicOrigin: origin, atomicHeading: heading, atomicUntil: view.visualTime + 1 });
  player.y += 20;
  frame();
  const beam = view.actors.getObjectByName('atomic-breath')!;
  assert.ok(beam.position.distanceTo(rig.mouth.getWorldPosition(new THREE.Vector3())) < .001);
  const tip = world(origin).addScaledVector(new THREE.Vector3(heading.x, 0, heading.y), KAIJU_RULES.atomicRange);
  assert.ok(beam.localToWorld(new THREE.Vector3(KAIJU_RULES.atomicRange, 0, 0)).distanceTo(tip) < .001);
  const path = new THREE.Line3(world(origin), tip);
  for (const part of beam.children) {
    if (!(part instanceof THREE.Mesh) || !(part.geometry instanceof THREE.CylinderGeometry)) continue;
    const vertices = part.geometry.getAttribute('position');
    const { radialSegments, heightSegments } = part.geometry.parameters;
    for (let row = 0; row <= heightSegments; row++) {
      const index = (heightSegments - row) * (radialSegments + 1);
      const center = new THREE.Vector3().fromBufferAttribute(vertices, index)
        .lerp(new THREE.Vector3().fromBufferAttribute(vertices, index + radialSegments / 2), .5);
      part.localToWorld(center);
      if (row === 0) assert.ok(center.distanceTo(beam.position) < .001, 'starts at the animated mouth');
      if (row >= heightSegments * .2) {
        assert.ok(path.closestPointToPoint(center, true, new THREE.Vector3()).distanceTo(center) < .001, 'follows the cast line');
      }
    }
  }
  view.kaijuBattle.dispose();
});
