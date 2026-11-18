import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SPECIES, getSpecies } from '../shared/ecology.ts';
import { CatalogSpecimen } from '../src/catalog-specimen.ts';
import { CATALOG_THUMBNAIL_SIZE, CatalogThumbnails, frameCatalogThumbnail, type ThumbnailRenderer } from '../src/catalog-thumbnails.ts';

function projectedVertices(root: THREE.Object3D, camera: THREE.Camera) {
  root.updateWorldMatrix(true, true); camera.updateMatrixWorld(true);
  const point = new THREE.Vector3(), instance = new THREE.Matrix4(), transform = new THREE.Matrix4();
  const projected = new THREE.Box3(); let count = 0;
  root.traverseVisible(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const positions = node.geometry.getAttribute('position');
    for (let index = 0; index < (node instanceof THREE.InstancedMesh ? node.count : 1); index++) {
      transform.copy(node.matrixWorld);
      if (node instanceof THREE.InstancedMesh) { node.getMatrixAt(index, instance); transform.multiply(instance); }
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(transform).project(camera);
        assert.ok(point.toArray().every(Number.isFinite)); projected.expandByPoint(point); count++;
      }
    }
  });
  return { projected, count };
}

test('QA catalog thumbnails: actual 70-species fins, arms and bodies remain inside the rendered card with useful framing', t => {
  const before = JSON.stringify(SPECIES); let vertices = 0, smallestSpan = Infinity, smallestSpecies = '';
  for (const species of SPECIES) {
    const specimen = new CatalogSpecimen(species);
    try {
      specimen.update(.3, .05);
      const camera = frameCatalogThumbnail(specimen.group, species, CATALOG_THUMBNAIL_SIZE.width / CATALOG_THUMBNAIL_SIZE.height);
      const { projected: bounds, count } = projectedVertices(specimen.group, camera);
      assert.ok(count > 0, `${species.id}: real visible model`); vertices += count;
      assert.ok(bounds.min.x > -.98 && bounds.max.x < .98 && bounds.min.y > -.98 && bounds.max.y < .98, `${species.id}: complete appendages remain inside card edges`);
      assert.ok(bounds.min.z > -1 && bounds.max.z < 1, `${species.id}: front and back clipping planes contain the whole model`);
      const span = Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y);
      assert.ok(span > .9, `${species.id}: longest visible direction occupies at least 45% of the image`);
      if (span < smallestSpan) { smallestSpan = span; smallestSpecies = species.id; }
    } finally { specimen.dispose(); }
  }
  assert.equal(JSON.stringify(SPECIES), before);
  t.diagnostic(`${vertices} real projected vertices; smallest dominant image span ${(smallestSpan * 50).toFixed(1)}% (${smallestSpecies}).`);
});

function harness() {
  let nextFrame = 0, created = 0, renders = 0, hidden = false, failCreation = false, failOutput = false;
  const scheduled = new Map<number, FrameRequestCallback>();
  const instances: Array<{ disposed: number; contextLost: number; listsCleared: number }> = [];
  const resources = new Map<THREE.BufferGeometry | THREE.Material, number>();
  const thumbnails = new CatalogThumbnails({
    requestFrame: callback => { const id = ++nextFrame; scheduled.set(id, callback); return id; },
    cancelFrame: id => { scheduled.delete(id); },
    isHidden: () => hidden,
    createRenderer: () => {
      created++; if (failCreation) throw new Error('GPU unavailable');
      const state = { disposed: 0, contextLost: 0, listsCleared: 0 }; instances.push(state);
      return {
        domElement: { toDataURL: () => failOutput ? 'data:,' : `data:image/png;base64,${Buffer.from(`frame-${renders}`).toString('base64')}` } as HTMLCanvasElement,
        setSize: (width: number, height: number) => { assert.equal(width, 360); assert.equal(height, 200); },
        setPixelRatio: (ratio: number) => assert.equal(ratio, 1), setClearColor() {},
        outputColorSpace: THREE.SRGBColorSpace, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1,
        render(scene: THREE.Scene) {
          renders++;
          scene.traverseVisible(node => {
            if (!(node instanceof THREE.Mesh)) return;
            for (const resource of [node.geometry, ...(Array.isArray(node.material) ? node.material : [node.material])]) {
              if (resources.has(resource)) continue;
              resources.set(resource, 0);
              resource.addEventListener('dispose', () => resources.set(resource, resources.get(resource)! + 1));
            }
          });
        },
        getContext: () => ({ isContextLost: () => false }) as WebGLRenderingContext,
        renderLists: { dispose: () => { state.listsCleared++; } },
        dispose: () => { state.disposed++; }, forceContextLoss: () => { state.contextLost++; },
      } as ThumbnailRenderer;
    },
  });
  return {
    thumbnails, scheduled, instances, resources,
    get created() { return created; }, get renders() { return renders; },
    hide(value: boolean) { hidden = value; }, failCreation(value: boolean) { failCreation = value; }, failOutput(value: boolean) { failOutput = value; },
    frame() { assert.equal(scheduled.size, 1); const [id, callback] = scheduled.entries().next().value!; scheduled.delete(id); callback(nextFrame * 16.7); },
  };
}

test('QA catalog thumbnails: seventy requests share one renderer, same-species requests coalesce, and closing cancels the remaining work', async () => {
  const h = harness();
  const jobs = SPECIES.map(species => h.thumbnails.get(species));
  assert.equal(h.thumbnails.get(SPECIES[0]), jobs[0], 'one in-flight generation per species');
  assert.equal(h.created, 0, 'opening does not allocate a context per card'); assert.equal(h.scheduled.size, 1);
  h.frame(); const first = await jobs[0];
  assert.match(first, /^data:image\/png;base64,/); assert.equal(h.renders, 1); assert.equal(h.created, 1);
  h.frame(); await jobs[1]; assert.equal(h.renders, 2); assert.equal(h.created, 1);
  h.thumbnails.pause();
  const remaining = await Promise.allSettled(jobs.slice(2));
  assert.ok(remaining.every(result => result.status === 'rejected' && result.reason.name === 'AbortError'));
  assert.equal(h.scheduled.size, 0); assert.equal(h.renders, 2); assert.equal(h.instances[0].disposed, 1); assert.equal(h.instances[0].contextLost, 1);
  assert.equal(await h.thumbnails.get(SPECIES[0]), first, 'completed static image survives a close and avoids another WebGL context');
  assert.equal(h.created, 1); assert.equal(h.scheduled.size, 0);
  const reopened = h.thumbnails.get(SPECIES[2]); h.frame(); await reopened;
  assert.equal(h.created, 2); assert.equal(h.renders, 3, 'a cancelled image is regenerated on demand');
  h.thumbnails.destroy(); h.thumbnails.destroy();
  await assert.rejects(h.thumbnails.get(SPECIES[0]), { name: 'AbortError' });
  assert.ok(h.instances.every(renderer => renderer.disposed === 1 && renderer.contextLost === 1));
  assert.ok(h.resources.size > 0); assert.ok([...h.resources.values()].every(count => count === 1), 'each generated real specimen releases its owned resources exactly once');
});

test('QA catalog thumbnails: a suspended or cancelled generation cannot finish later, and renderer failure does not fan out into seventy attempts', async () => {
  const h = harness(); h.hide(true);
  const hidden = h.thumbnails.get(getSpecies('giant-squid')!);
  assert.equal(h.scheduled.size, 0); assert.equal(h.created, 0);
  h.thumbnails.pause(); await assert.rejects(hidden, { name: 'AbortError' });
  h.hide(false); h.failCreation(true);
  const jobs = SPECIES.map(species => h.thumbnails.get(species)); h.frame();
  assert.ok((await Promise.allSettled(jobs)).every(result => result.status === 'rejected'));
  assert.equal(h.created, 1); assert.equal(h.scheduled.size, 0, 'unavailable GPU fails the batch instead of churning through all cards');
  h.failCreation(false); const retry = h.thumbnails.get(getSpecies('giant-squid')!); h.frame();
  assert.match(await retry, /^data:image\/png;base64,/); assert.equal(h.created, 2); assert.equal(h.renders, 1);
  h.thumbnails.destroy();
});

test('QA catalog thumbnails: an invalid image is not cached and a real specimen is cleaned before retry', async () => {
  const h = harness(); h.failOutput(true);
  const failure = h.thumbnails.get(getSpecies('whale-shark')!); h.frame();
  await assert.rejects(failure, /縮圖輸出不完整/);
  assert.ok(h.resources.size > 0); assert.ok([...h.resources.values()].every(count => count === 1));
  h.failOutput(false); const retry = h.thumbnails.get(getSpecies('whale-shark')!); h.frame();
  assert.match(await retry, /^data:image\/png;base64,/); assert.equal(h.renders, 2); assert.equal(h.created, 1);
  h.thumbnails.destroy(); assert.ok([...h.resources.values()].every(count => count === 1));
});
