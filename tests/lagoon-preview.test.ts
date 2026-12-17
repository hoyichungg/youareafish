import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PLAYABLE_FISH } from '../shared/playable-fish.ts';
import { PALETTE } from '../shared/types.ts';
import { LagoonPreview } from '../src/lagoon-preview.ts';

const desktop = { viewport: [1440, 900], left: 696, top: 195, width: 622, height: 378 };
const portrait = { viewport: [390, 844], left: 17, top: 205, width: 356, height: 186 };
const smallPhone = { viewport: [320, 568], left: 14, top: 145, width: 292, height: 125 };
const landscape = { viewport: [844, 390], left: 407, top: 78, width: 386, height: 164 };

function setup(t: TestContext) {
  let rect = desktop;
  const media = { matches: false }, captured: number[] = [], disposed: THREE.Object3D[] = [];
  const stage = Object.assign(new EventTarget(), {
    closest: () => null, clientWidth: rect.width, getBoundingClientRect: () => rect,
    setPointerCapture: (id: number) => captured.push(id),
  });
  const mocks = { document: { getElementById: () => stage }, matchMedia: () => media };
  for (const [name, value] of Object.entries(mocks)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (old) Object.defineProperty(globalThis, name, old); else Reflect.deleteProperty(globalThis, name); });
  }
  const preview = new LagoonPreview(object => disposed.push(object));
  const renderer = { render(scene: THREE.Scene, camera: THREE.Camera) {
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
  } } as THREE.WebGLRenderer;
  const render = (time: number, dimensions = desktop) => {
    rect = dimensions;
    stage.clientWidth = rect.width;
    const [w, h] = rect.viewport;
    preview.resize(w, h);
    preview.render(renderer, time, .08);
    const bounds = new THREE.Box3(), point = new THREE.Vector3();
    preview.scene.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      const vertices = node.geometry.getAttribute('position');
      for (let i = 0; i < vertices.count; i++) {
        point.fromBufferAttribute(vertices, i).applyMatrix4(node.matrixWorld).project(preview.camera);
        point.set((1 + point.x) * w / 2 - rect.left, (1 - point.y) * h / 2 - rect.top, point.z);
        bounds.expandByPoint(point);
      }
    });
    return bounds;
  };
  const pointer = (type: string, clientX: number) =>
    stage.dispatchEvent(Object.assign(new Event(type), { pointerId: 2, button: 0, clientX }));
  return { preview, media, captured, disposed, pointer, render };
}

test('the camera keeps each animated 3D fish inside its stage after a viewport change', t => {
  const { preview, render } = setup(t);
  for (const { id } of PLAYABLE_FISH) {
    preview.select(id, PALETTE[0]);
    for (const layout of [desktop, portrait, smallPhone, landscape]) {
      // Include the tail's lowest positions when roll and vertical bob align.
      for (const time of [0, 10, 12, 15, 18, 20.64, 20.88]) {
        const { min, max } = render(time, layout);
        assert.ok(min.x > 0 && min.y > 0 && max.x < layout.width && max.y < layout.height,
          `${id} ${layout.viewport} at ${time}s: ${min.toArray()} to ${max.toArray()}`);
        assert.ok(min.z > -1 && max.z < 1 && max.x - min.x > layout.width * .4);
      }
    }
  }
  preview.dispose();
});

test('reduced motion keeps a still portrait, supports manual rotation and releases replaced rigs and listeners', t => {
  const { preview, media, captured, disposed, pointer, render } = setup(t);
  media.matches = true;
  preview.select('sea-bass', PALETTE[0]);
  const start = render(0);
  preview.select('sea-bass', PALETTE[0]);
  assert.deepEqual(render(12), start);
  assert.equal(disposed.length, 0);
  pointer('pointerdown', 100);
  pointer('pointermove', 200);
  assert.notDeepEqual(render(13), start);
  pointer('lostpointercapture', 200);
  preview.select('mackerel', PALETTE[1]);
  assert.equal(disposed.length, 1);
  assert.equal(disposed[0].parent, null);
  preview.dispose();
  assert.equal(disposed[1], preview.scene);
  pointer('pointerdown', 100);
  assert.deepEqual(captured, [2]);
});
