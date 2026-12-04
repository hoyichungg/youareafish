import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import * as THREE from 'three';
import { createSimulation, creatureSeafloorLimit } from '../server/simulation.ts';
import { getSpecies, seafloorDepth } from '../shared/ecology.ts';
import { WORLD, type Food, type Predator, type RoomSnapshot } from '../shared/types.ts';
import { CreatureMotionTracker } from '../src/creature-motion.ts';
import { MarineSpeciesRenderer } from '../src/species-renderer.ts';
import { createShark } from '../src/shark-shapes.ts';
import { SharkMotionTracker, animateSharkRig, limitSharkOrientation } from '../src/shark-motion.ts';
import { createPlayableFish } from '../src/player-fish-models.ts';
import { attachHookTip, HOOK_TIP } from '../src/hook-geometry.ts';
import { getInjuryResponseProfile } from '../shared/injury-response.ts';
import { KAIJU_RULES, atomicOrigin } from '../shared/kaiju.ts';
import { KaijuBattleRenderer } from '../src/kaiju-renderer.ts';
import { aimAt } from './qa-combat-support.ts';

// Exercise the production renderer without constructing a WebGL context. Only
// CSS and unrelated effects are omitted; model creation, poses and disposal run.
if (typeof nodeModule.registerHooks === 'function') nodeModule.registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: 'export default {}', shortCircuit: true } : next(url, context); } });
else nodeModule.register('data:text/javascript,' + encodeURIComponent("export async function load(url,context,next){if(url.endsWith('.css'))return {format:'module',source:'export default {}',shortCircuit:true};return next(url,context)}"), import.meta.url);

type Rig = ReturnType<typeof createShark> & { species?: string };
class RendererTestElement {
  style: Record<string, unknown> = {}; hidden = false; textContent = ''; parent: RendererTestElement | null = null;
  children: RendererTestElement[] = [];
  append(...children: RendererTestElement[]) { for (const child of children) { child.parent = this; this.children.push(child); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; }
}
const npcIds = ['shark', 'blue-shark', 'scalloped-hammerhead', 'tiger-shark', 'shortfin-mako', 'goblin-shark', 'bluntnose-sixgill-shark'];
const position = (entity: Predator) => new THREE.Vector3(entity.x - WORLD.width / 2, 700 - (entity.depth ?? 260), entity.y - WORLD.height / 2);
const makeShark = (species: string, id = species): Predator => ({ id, species, kind: 'shark', x: 14000, y: 10800, depth: Math.max(600, getSpecies(species)!.minDepth + 100), size: getSpecies(species)!.sizeRange[1], angle: 0, hp: 200, maxHp: 200 });

async function rendererHarness() {
  const { OceanRenderer } = await import('../src/renderer.ts');
  const actors = new THREE.Group(), camera = new THREE.PerspectiveCamera(48, 1, 5, 9000);
  camera.position.set(-2000, -1500, 300);
  const marineLife = new MarineSpeciesRenderer(actors);
  const labels = new RendererTestElement();
  const kaijuBattle = new KaijuBattleRenderer(actors, labels as unknown as HTMLElement);
  const none = () => {};
  const effect = () => ({ update: none, clear: none });
  const harness = Object.assign(Object.create(OceanRenderer.prototype), {
    actors, camera, marineLife, fishModels: new Map<string, Rig>(), playerId: null,
    snapshot: null as RoomSnapshot | null, visualTime: 0, width: 1280, height: 720, weatherStrength: 0,
    predatorMotion: new CreatureMotionTracker(), sharkMotion: new SharkMotionTracker(),
    birdModels: new Map(), waterEffects: new Map(), hazardModels: new Map(), fishingEffects: new Map(),
    lastFishingResults: new Map(), lastAirborneResults: new Map(),
    attractGroup: new THREE.Group(), labels, surfaceViewBlend: 0, surfaceViewTarget: new THREE.Vector3(),
    lookAt: new THREE.Vector3(), chaseHeading: 0, snapCamera: true, kaijuBattle,
    renderer: { getPixelRatio: () => 1 }, npcHunts: effect(), wounds: effect(), ink: effect(),
    bioluminescence: effect(), surfaceActors: effect(),
    updateBirds: none, updateHazards: none, updateFishingEffects: none, updateWaterEffects: none,
    updateBreachEffects: none,
  }) as {
    snapshot: RoomSnapshot | null; visualTime: number; fishModels: Map<string, Rig>; playerId: string | null;
    updateWorld(time: number, dt: number): void; setState(state: RoomSnapshot | null, playerId: string | null): void;
  };
  const render = (snapshot: RoomSnapshot, dt = .05) => {
    harness.snapshot = structuredClone(snapshot); harness.visualTime = snapshot.time;
    harness.updateWorld(snapshot.time, dt); actors.updateMatrixWorld(true);
  };
  const dispose = () => { harness.setState(null, null); kaijuBattle.dispose(); marineLife.dispose(); disposeObject(actors); };
  return { harness, actors, camera, labels, marineLife, render, dispose };
}

function disposeObject(group: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
  group.traverse(node => { if (node instanceof THREE.Mesh) { geometries.add(node.geometry); for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material); } });
  for (const geometry of geometries) geometry.dispose(); for (const material of materials) material.dispose();
}

function floorGap(group: THREE.Object3D): number {
  group.updateMatrixWorld(true);
  const point = new THREE.Vector3(); let gap = Infinity;
  group.traverse(node => {
    if (!(node instanceof THREE.Mesh) || !node.visible) return;
    const coordinates = node.geometry.getAttribute('position');
    for (let i = 0; i < coordinates.count; i++) {
      point.fromBufferAttribute(coordinates, i).applyMatrix4(node.matrixWorld);
      assert.ok(point.toArray().every(Number.isFinite), 'real deformed vertices and their world transforms stay finite');
      gap = Math.min(gap, point.y - (700 - seafloorDepth(point.x + WORLD.width / 2, point.z + WORLD.height / 2)));
    }
  });
  assert.ok(Number.isFinite(gap), 'the real rig contains rendered mesh vertices');
  return gap;
}

function observeDisposal(group: THREE.Object3D) {
  const counts = new Map<THREE.BufferGeometry | THREE.Material, number>();
  group.traverse(node => { if (node instanceof THREE.Mesh) { counts.set(node.geometry, 0); for (const material of Array.isArray(node.material) ? node.material : [node.material]) counts.set(material, 0); } });
  for (const resource of counts.keys()) resource.addEventListener('dispose', () => counts.set(resource, counts.get(resource)! + 1));
  return () => { assert.ok(counts.size > 0); for (const count of counts.values()) assert.equal(count, 1, 'each removed rig resource is disposed exactly once'); };
}

function legalSites(speciesId: string) {
  const species = getSpecies(speciesId)!, size = species.sizeRange[1];
  const sites: { x: number; y: number; limit: number; slope: number }[] = [];
  for (let x = 300; x < WORLD.width - 300; x += 800) for (let y = 400; y < WORLD.height - 400; y += 1600) {
    const limit = creatureSeafloorLimit(species, size, x, y);
    if (limit < species.minDepth + 1 || limit > species.maxDepth) continue;
    const slope = Math.max(...[0, 1, 2, 3].map(side => Math.abs(seafloorDepth(x + Math.cos(side * Math.PI / 2) * size * 2, y + Math.sin(side * Math.PI / 2) * size * 2) - seafloorDepth(x, y))));
    sites.push({ x, y, limit, slope });
  }
  assert.ok(sites.length >= 2, `${speciesId} has legal shallow and sloped test habitat`);
  return sites.sort((a, b) => a.slope - b.slope);
}

test('QA shark renderer: species changes, removal and disconnect release real rig resources without deleting neighbours', async () => {
  const view = await rendererHarness(), sim = createSimulation('SHARKRENDERQA', false, () => .99);
  sim.foods.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  sim.predators.length = 0;
  sim.predators.push(makeShark('blue-shark', 'replace'), makeShark('tiger-shark', 'keep'));
  try {
    view.render(sim.snapshot());
    const old = view.harness.fishModels.get('replace')!, neighbour = view.harness.fishModels.get('keep')!;
    const oldDisposed = observeDisposal(old.group), neighbourDisposed = observeDisposal(neighbour.group);
    sim.predators[0] = makeShark('scalloped-hammerhead', 'replace'); sim.time += .1; view.render(sim.snapshot());
    const replacement = view.harness.fishModels.get('replace')!;
    assert.notEqual(replacement.group, old.group); assert.equal(old.group.parent, null); oldDisposed();
    assert.equal(view.harness.fishModels.get('keep')!.group, neighbour.group);
    const replacedDisposed = observeDisposal(replacement.group);
    sim.predators.splice(0, 1); sim.time += .1; view.render(sim.snapshot());
    assert.equal(replacement.group.parent, null); replacedDisposed();
    assert.equal(view.harness.fishModels.size, 1);
    view.harness.setState(null, null); neighbourDisposed();
    assert.equal(view.harness.fishModels.size, 0);
    view.harness.setState(null, null); oldDisposed(); replacedDisposed(); neighbourDisposed();
  } finally { view.dispose(); }
});

test('QA shark renderer: an actual wounded shark dives or climbs with its rendered nose, not a horizontal sliding body', async () => {
  const view = await rendererHarness(), sim = createSimulation('SHARKPITCHQA', false, () => .99);
  const player = sim.addPlayer('attacker', 'attacker', '#aaccbb');
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  const shark = makeShark('shortfin-mako'); shark.depth = 700; sim.predators.push(shark);
  Object.assign(player, { x: shark.x + shark.size + 24, y: shark.y, depth: 760, invulnerable: 0 });
  try {
    // Keep the attack and all resulting movement authoritative; the harness only
    // renders the NPC because player labels are unrelated browser DOM.
    view.render({ ...sim.snapshot(), players: [] });
    sim.setInput(player.id, { ...aimAt(player, shark, false), biteTargetId: shark.id }); sim.step(.05);
    assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(player.lastAttack.targetId, shark.id);
    sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false, bite: false });
    let pitchedFrames = 0, travelled = 0;
    for (let step = 0; step < 45; step++) {
      const before = position(shark); sim.step(.05);
      view.render({ ...sim.snapshot(), players: [], foods: [], hazards: [], boats: [], seagulls: [] });
      const displacement = position(shark).sub(before), rig = view.harness.fishModels.get(shark.id)!;
      travelled += displacement.length();
      const facing = new THREE.Vector3(1, 0, 0).transformDirection(rig.group.matrixWorld);
      if (step > 12 && Math.abs(displacement.y) > .7 && Math.hypot(displacement.x, displacement.z) > 1) {
        assert.ok(facing.y * displacement.y > 0, 'the visible nose faces the same vertical direction as actual travel');
        assert.ok(Math.abs(facing.y) > .05, 'a meaningful vertical trajectory is not rendered flat'); pitchedFrames++;
      }
      assert.ok(floorGap(rig.group) >= -.01, 'the live deformed rig remains outside the shared seabed');
    }
    assert.ok(travelled > 80 && pitchedFrames >= 5, 'a genuine nonzero injury response exercised multiple pitching snapshots');
  } finally { view.dispose(); }
});

test('QA whale-shark integration: a real continuous rig becomes meat, culls at distance and clears without ghost geometry', async () => {
  const view = await rendererHarness(), sim = createSimulation('WHALESHARKRENDERQA', false, () => .99);
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  const whale: Food = { id: 'filter-feeder', species: 'whale-shark', kind: 'fish', x: 14000, y: 10800, depth: 900, angle: 0, size: 180, value: 30, hp: 100, maxHp: 100 };
  try {
    sim.foods.push(whale); view.render(sim.snapshot());
    const group = view.actors.getObjectByName(`whale-shark:${whale.id}`);
    assert.ok(group, 'the official MarineSpeciesRenderer uses the continuous shark rig');
    assert.ok(view.marineLife.getMatrix(whale.id)?.elements.every(Number.isFinite));
    const disposed = observeDisposal(group);
    sim.foods[0] = { ...whale, kind: 'meat', sourceId: 'old-whale', sourceKind: 'fish', expiresAt: 25 }; sim.time += .1; view.render(sim.snapshot());
    assert.equal(view.actors.getObjectByName(group.name), undefined); disposed();
    assert.equal(view.marineLife.getMatrix(whale.id), undefined, 'meat cannot keep a live fish pose or glow anchor');
    assert.ok(view.actors.children.some(node => node instanceof THREE.InstancedMesh && node.count === 1), 'the source-labelled carcass renders through actual meat batches');
    sim.foods[0] = { ...whale }; sim.time += .1; view.render(sim.snapshot());
    const replacement = view.actors.getObjectByName(group.name)!; assert.notEqual(replacement, group);
    const replacementDisposed = observeDisposal(replacement);
    sim.foods[0].x = WORLD.width - 500; sim.time += .1; view.render(sim.snapshot());
    assert.equal(view.actors.getObjectByName(group.name), undefined); replacementDisposed();
    assert.equal(view.marineLife.getPosition(whale.id), undefined, 'distance culling removes the prior live pose too');
    view.harness.setState(null, null); disposed(); replacementDisposed();
  } finally { view.dispose(); }
});

test('QA shark geometry: all real animated vertices stay above legal sloping seabeds through turning, pitching and jaw poses', () => {
  let tested = 0;
  for (const speciesId of [...npcIds, 'whale-shark']) {
    const species = getSpecies(speciesId)!, size = species.sizeRange[1], rig = createShark(speciesId, species.color);
    const sites = legalSites(speciesId);
    const motion = new SharkMotionTracker(), moving = makeShark(speciesId);
    let pose = motion.update(moving, 0, 0);
    for (let step = 1; step <= 40; step++) { moving.x += 25; moving.angle += .1; pose = motion.update(moving, step * .05, .05); }
    try {
      for (const site of [sites[0], sites.at(-1)!]) for (const pitch of [-Math.PI / 3, 0, Math.PI / 3]) for (const angle of [0, 1.2, 2.7]) for (let phase = 0; phase < 8; phase++) {
        const entity = { x: site.x, y: site.y, depth: site.limit - .25, size, angle };
        const orientation = limitSharkOrientation(entity, { pitch, bank: phase % 2 ? -.28 : .28 });
        rig.group.position.set(entity.x - WORLD.width / 2, 700 - entity.depth, entity.y - WORLD.height / 2);
        rig.group.scale.setScalar(size); rig.group.rotation.set(orientation.bank, -angle, orientation.pitch, 'YXZ');
        assert.ok('deform' in rig && 'setJawPose' in rig, 'the geometry matrix uses the real continuous swimming rig');
        animateSharkRig(rig as Parameters<typeof animateSharkRig>[0], { ...pose, phase: .37 + phase * Math.PI / 4, turn: phase % 2 ? -1 : 1 }, phase % 2);
        const gap = floorGap(rig.group);
        assert.ok(gap >= -.01, `${speciesId}: deformed mesh crossed actual floor by ${-gap}; site ${site.x}/${site.y}, pitch ${pitch}, yaw ${angle}, phase ${phase}`);
        tested++;
      }
    } finally { disposeObject(rig.group); }
  }
  assert.equal(tested, 1152, 'eight NPC/filter-feeder rigs exercise all phase, turn and physical-ground combinations');
});

test('QA shark simulation: default and six species swim continuously along real slopes without re-entering the old centre-only floor clamp', async () => {
  const view = await rendererHarness();
  try {
    for (const speciesId of npcIds) {
      view.harness.setState(null, null);
      const sim = createSimulation('SHARKSLOPEQA', false, () => .99), species = getSpecies(speciesId)!;
      sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
      const shark = makeShark(speciesId), site = legalSites(speciesId).at(-1)!;
      const ascentDirections = Array.from({ length: 16 }, (_, i) => i * Math.PI / 8)
        .sort((a, b) => creatureSeafloorLimit(species, shark.size, site.x + Math.cos(a) * 100, site.y + Math.sin(a) * 100) - creatureSeafloorLimit(species, shark.size, site.x + Math.cos(b) * 100, site.y + Math.sin(b) * 100));
      Object.assign(shark, { x: site.x, y: site.y, depth: site.limit - .25, angle: ascentDirections[0] });
      sim.predators.push(shark); view.render(sim.snapshot());
      let travelled = 0;
      for (let step = 0; step < 100; step++) {
        const before = position(shark); sim.step(.05); view.render({ ...sim.snapshot(), foods: [], hazards: [], boats: [], seagulls: [] });
        const distance = position(shark).distanceTo(before); travelled += distance;
        assert.ok(distance <= Math.hypot(getInjuryResponseProfile(shark).cruiseSpeed, 32) * .05 + .01, `${speciesId} near-floor swimming cannot jump to a corrected depth`);
        assert.ok(shark.depth! <= creatureSeafloorLimit(species, shark.size, shark.x, shark.y) + 1e-5, `${speciesId} normal movement obeys the complete animal footprint`);
        if (step % 4 === 0) assert.ok(floorGap(view.harness.fishModels.get(shark.id)!.group) >= -.01, `${speciesId} interpolated visible fins and tail stay above the actual slope`);
      }
      assert.ok(travelled > getInjuryResponseProfile(shark).cruiseSpeed, `${speciesId} cannot get pinned to a legal slope throughout five seconds`);
    }
  } finally { view.dispose(); }
});

test('QA shark swimming: the actual rendered mako beats its tail faster while both species keep pectorals from generic flapping', async () => {
  const view = await rendererHarness(), sim = createSimulation('SHARKSWIMQA', false, () => .99);
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  const sharks = ['shortfin-mako', 'goblin-shark'].map(id => makeShark(id));
  sim.predators.push(...sharks);
  const tracks = new Map(sharks.map(shark => [shark.id, [] as number[]]));
  try {
    view.render(sim.snapshot());
    for (let step = 1; step <= 100; step++) {
      sim.time = step * .05;
      for (const shark of sharks) shark.x += 6; // Equal received speed isolates the visual swimming style.
      view.render(sim.snapshot());
      for (const shark of sharks) {
        const rig = view.harness.fishModels.get(shark.id)!;
        const tail = rig.group.getObjectByName('caudal-upper') as THREE.Mesh;
        assert.ok(tail, 'sample the rendered fin vertices, not the motion profile');
        const vertices = tail.geometry.getAttribute('position'); let offset = 0;
        for (let vertex = 0; vertex < vertices.count; vertex++) offset += vertices.getZ(vertex);
        tracks.get(shark.id)!.push(offset / vertices.count);
        for (const fin of rig.fins) assert.ok(Math.abs(fin.rotation.x) < 1e-9 && Math.abs(fin.rotation.y) < 1e-9, 'the old generic flapping path must not run after continuous shark deformation');
        assert.ok(rig.tail.rotation.toArray().slice(0, 3).every(value => value === 0), 'the tail must not receive a second hinge rotation');
      }
    }
    const crossings = (samples: number[]) => {
      const warm = samples.slice(15), centre = (Math.min(...warm) + Math.max(...warm)) / 2;
      assert.ok(Math.max(...warm) - Math.min(...warm) > .015, 'the rendered caudal fin actually sweeps laterally');
      return warm.slice(1).filter((sample, i) => (sample - centre) * (warm[i] - centre) < 0).length;
    };
    assert.ok(crossings(tracks.get('shortfin-mako')!) > crossings(tracks.get('goblin-shark')!) * 2, 'equal actual travel still produces meaningfully distinct fast mako and slower goblin strokes');
  } finally { view.dispose(); }
});

test('QA player reef-shark: real bite animation retains input pitch, an unscaled body and the fishing mouth anchor', async () => {
  const view = await rendererHarness(), sim = createSimulation('REEFSHARKRENDERQA', false, () => .99);
  const player = sim.addPlayer('reef-player', 'reef', '#accbcb', 'reef-shark');
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  Object.assign(player, { x: 14000, y: 10800, depth: 600, invulnerable: 0 });
  const rig = createPlayableFish('reef-shark', player.color) as Rig; rig.species = 'reef-shark';
  view.harness.fishModels.set(player.id, rig); view.actors.add(rig.group);
  const shrimp: Food = { id: 'meal', species: 'prawn', kind: 'shrimp', x: player.x + 50, y: player.y, depth: player.depth, size: 6, value: 2, angle: 0 };
  sim.foods.push(shrimp);
  const bodyScale = rig.body.scale.clone(), mouthScale = rig.mouth.scale.clone(), hook = new THREE.Group();
  hook.rotation.set(.2, .7, -.4); hook.scale.set(1.2, .8, 1.1); view.actors.add(hook);
  try {
    sim.setInput(player.id, { ...aimAt(player, shrimp, false), biteTargetId: shrimp.id }); sim.step(.05);
    assert.equal(player.lastAttack?.kind, 'kill', 'the rendered bite event is produced by a real legal attack');
    for (let step = 0; step < 15; step++) {
      const pitch = step < 5 ? .6 : step < 10 ? -.6 : 0;
      const heading = { x: Math.cos(pitch), y: 0, depth: -Math.sin(pitch) };
      sim.setInput(player.id, { x: 0, y: 0, dive: 0, heading, boost: false, bite: false }); sim.step(.05);
      view.render({ ...sim.snapshot(), foods: [], hazards: [], boats: [], seagulls: [] });
      assert.equal(rig.group.rotation.z, player.pitch, 'independent player pitch survives the shark animation path');
      assert.ok(rig.body.scale.distanceTo(bodyScale) < 1e-8, 'the continuous body must not inherit generic fish puff/stretch');
      assert.ok(rig.mouth.scale.distanceTo(mouthScale) < 1e-8, 'jaw articulation must not scale the fishing anchor');
      assert.ok(Math.abs(rig.mouth.position.x - 1.105) < 1e-6, 'the playable bite/hook nose remains at its agreed coordinate');
      const mouth = rig.mouth.getWorldPosition(new THREE.Vector3()); attachHookTip(hook, mouth); hook.updateMatrixWorld(true);
      assert.ok(hook.localToWorld(new THREE.Vector3(...HOOK_TIP)).distanceTo(mouth) < 1e-6, 'the actual jaw pose still accepts the hook-tip attachment');
      assert.ok(floorGap(rig.group) >= -.01);
    }
  } finally { hook.removeFromParent(); view.dispose(); }
});

test('QA whale-shark hit feedback: real marine material uses the snapshot clock rather than browser uptime', () => {
  const parent = new THREE.Group(), marine = new MarineSpeciesRenderer(parent);
  const whale: Food = { id: 'hit-whale', species: 'whale-shark', kind: 'fish', x: 14000, y: 10800, depth: 900, size: 180, value: 30, angle: 0, hp: 100, maxHp: 100 };
  try {
    marine.update([whale], 1000, .05, undefined, 0, 10);
    const body = parent.getObjectByName('continuous-body') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    assert.ok(body?.material instanceof THREE.MeshStandardMaterial);
    const normal = body.material.color.clone();
    whale.lastHitAt = 10;
    marine.update([whale], 1000, .05, undefined, 0, 10);
    const hit = body.material.color.clone();
    const difference = (a: THREE.Color, b: THREE.Color) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
    assert.ok(difference(hit, normal) > .15 && hit.r > hit.g && hit.r > hit.b, 'a current server hit remains visible even after a long browser session');
    marine.update([whale], 1000.3, .05, undefined, .3, 10);
    assert.ok(difference(body.material.color, normal) < 1e-7, 'snapshot interpolation age removes the brief tint without waiting for another damage event');
  } finally { marine.clear(); marine.dispose(); disposeObject(parent); }
});

test('QA kaiju renderer: mutation replaces the fish, renders combat, and respawn clears every old actor', async t => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => new RendererTestElement() } });
  t.after(() => { if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument); else Reflect.deleteProperty(globalThis, 'document'); });
  const view = await rendererHarness(), sim = createSimulation('KAIJURENDERQA', false, () => .99);
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  const player = sim.addPlayer('monster', 'monster', '#accbcb');
  Object.assign(player, { x: 14000, y: 10800, depth: 40, invulnerable: 0 });
  sim.foods.length = 0;
  view.harness.playerId = player.id;
  try {
    view.render(sim.snapshot());
    const fish = view.harness.fishModels.get(player.id)!, fishDisposed = observeDisposal(fish.group);
    player.kaiju = { startedAt: 0, kills: 0, atomicReadyAt: 8, atomicUntil: 1, atomicOrigin: atomicOrigin(player), atomicHeading: { x: 1, y: 0, depth: 0 } };
    player.size = KAIJU_RULES.size; player.hp = KAIJU_RULES.maxHp;
    const snapshot: RoomSnapshot = { ...sim.snapshot(), time: .2,
      military: [{ id: 'enemy', kind: 'helicopter', x: player.x + 500, y: player.y, depth: -260, angle: Math.PI, size: 45, hp: 100, maxHp: 100, targetId: player.id, fireAt: 1 }],
      projectiles: [{ id: 'shell', kind: 'missile', sourceId: 'enemy', targetId: player.id, x: player.x + 300, y: player.y, depth: -120, velocity: { x: -100, y: 0, depth: 0 }, damage: 10, radius: 30, expiresAt: 2 }],
      kaijuBlasts: [{ id: 'blast', x: player.x + 200, y: player.y, depth: 0, at: .1, radius: 90, kind: 'impact' }],
      emergency: { startedAt: 0, level: 2, nextEscalationAt: 90, activePlayerIds: [player.id] },
    };
    view.harness.setState(snapshot, player.id); view.render(snapshot);
    const monster = view.harness.fishModels.get(player.id)!;
    assert.notEqual(monster.group, fish.group); fishDisposed();
    assert.equal(monster.group.name, 'kaiju-godzilla');
    assert.ok(view.camera.position.y > 700, 'giant camera rises above the sea surface');
    assert.ok(view.actors.getObjectByName('military-helicopter'));
    assert.ok(view.actors.getObjectByName('atomic-breath'));
    assert.ok(view.actors.getObjectByName('military-explosion'));
    const projectiles = view.actors.getObjectByName('military-projectiles') as THREE.InstancedMesh;
    assert.equal(projectiles.count, 1);
    const monsterDisposed = observeDisposal(monster.group), vehicle = view.actors.getObjectByName('military-helicopter')!, vehicleDisposed = observeDisposal(vehicle);
    const breath = view.actors.getObjectByName('atomic-breath')!, breathDisposed = observeDisposal(breath);
    const explosion = view.actors.getObjectByName('military-explosion')!, explosionDisposed = observeDisposal(explosion);
    player.alive = false; sim.respawn(player.id); sim.time = 3;
    const respawn = { ...sim.snapshot(), foods: [], military: [], projectiles: [], kaijuBlasts: [], emergency: undefined };
    view.harness.setState(respawn, player.id); view.render(respawn);
    assert.notEqual(view.harness.fishModels.get(player.id)!.group.name, 'kaiju-godzilla');
    monsterDisposed(); vehicleDisposed(); breathDisposed(); explosionDisposed();
    assert.equal(projectiles.count, 0);
    assert.equal(view.actors.getObjectByName('military-helicopter'), undefined);
    assert.equal(view.actors.getObjectByName('atomic-breath'), undefined);
    view.harness.setState(null, null);
    assert.equal(view.labels.children.length, 0, 'disconnect removes monster and military labels');
    monsterDisposed(); vehicleDisposed(); breathDisposed(); explosionDisposed();
  } finally { view.dispose(); }
});
