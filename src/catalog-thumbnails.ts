import * as THREE from 'three';
import type { Species } from '../shared/ecology';
import { CatalogSpecimen, specimenBounds } from './catalog-specimen';

export const CATALOG_THUMBNAIL_SIZE = { width: 360, height: 200 } as const;

/** Fit the actual visible specimen, including arms and fins, rather than its nominal fish size. */
export function frameCatalogThumbnail(group: THREE.Object3D, species: Species, aspect = 1.8): THREE.OrthographicCamera {
  group.traverseVisible(node => { if (node instanceof THREE.Mesh) node.geometry.computeBoundingBox(); });
  group.updateWorldMatrix(true, true);
  const bounds = specimenBounds(group).applyMatrix4(group.matrixWorld);
  if (bounds.isEmpty() || ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)) throw new Error('物種模型無法取景。');
  const bottom = ['crab', 'starfish', 'urchin', 'cucumber', 'ray', 'turtle'].includes(species.kind);
  const elevation = bottom ? .9 : species.kind === 'octopus' ? .5 : species.kind === 'shrimp' ? .42 : .2;
  const direction = new THREE.Vector3(species.kind === 'octopus' ? .45 : .18, elevation, 1).normalize();
  const center = bounds.getCenter(new THREE.Vector3()), diagonal = Math.max(.01, bounds.getSize(new THREE.Vector3()).length());
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, diagonal * 6);
  camera.position.copy(center).addScaledVector(direction, diagonal * 3);
  camera.lookAt(center); camera.updateMatrixWorld(true);
  const projected = new THREE.Box3();
  for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
    projected.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse));
  }
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 1.8;
  const halfHeight = Math.max(.01, (projected.max.y-projected.min.y)/2, (projected.max.x-projected.min.x)/2/ratio) * 1.12;
  camera.left = -halfHeight*ratio; camera.right = halfHeight*ratio; camera.top = halfHeight; camera.bottom = -halfHeight;
  camera.near = Math.max(.001, -projected.max.z-diagonal*.2); camera.far = -projected.min.z+diagonal*.2;
  camera.updateProjectionMatrix();
  return camera;
}

export type ThumbnailRenderer = Pick<THREE.WebGLRenderer, 'domElement' | 'setSize' | 'setPixelRatio' | 'setClearColor' | 'render' | 'dispose' | 'forceContextLoss' | 'getContext' | 'outputColorSpace' | 'toneMapping' | 'toneMappingExposure'> & { renderLists: Pick<THREE.WebGLRenderLists, 'dispose'> };
type ThumbnailOptions = {
  createRenderer?: () => ThumbnailRenderer;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  isHidden?: () => boolean;
};
type Job = { species: Species; generation: number; promise: Promise<string>; resolve: (url: string) => void; reject: (error: Error) => void };
const cancelled = () => Object.assign(new Error('縮圖產生已暫停。'), { name: 'AbortError' });
class RenderingUnavailable extends Error {}

/** One detached WebGL context, one disposable specimen and at most one thumbnail per frame. */
export class CatalogThumbnails {
  private readonly cache = new Map<string, string>();
  private readonly pending = new Map<string, Job>();
  private queue: Job[] = [];
  private renderer?: ThumbnailRenderer;
  private frame: number | null = null;
  private generation = 0;
  private destroyed = false;
  private readonly createRenderer: () => ThumbnailRenderer;
  private readonly requestFrame: (callback: FrameRequestCallback) => number;
  private readonly cancelFrame: (id: number) => void;
  private readonly isHidden: () => boolean;
  private readonly visibilityChanged = () => {
    if (this.isHidden()) { this.cancelScheduled(); this.releaseRenderer(); }
    else this.schedule();
  };

  constructor(options: ThumbnailOptions = {}) {
    this.createRenderer = options.createRenderer ?? (() => new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true, powerPreference: 'low-power' }));
    this.requestFrame = options.requestFrame ?? (callback => requestAnimationFrame(callback));
    this.cancelFrame = options.cancelFrame ?? (id => cancelAnimationFrame(id));
    this.isHidden = options.isHidden ?? (() => typeof document !== 'undefined' && document.hidden);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.visibilityChanged);
  }

  get(species: Species): Promise<string> {
    if (this.destroyed) return this.rejected(cancelled());
    const cached = this.cache.get(species.id);
    if (cached) return Promise.resolve(cached);
    const existing = this.pending.get(species.id);
    if (existing) return existing.promise;
    let resolve!: Job['resolve'], reject!: Job['reject'];
    const promise = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
    // Consumers still receive rejection; cancellation is safe even if a card was removed before it awaited.
    void promise.catch(() => undefined);
    const job = { species, generation: this.generation, promise, resolve, reject };
    this.pending.set(species.id, job); this.queue.push(job); this.schedule();
    return promise;
  }

  pause(): void {
    this.generation++; this.cancelScheduled();
    this.rejectPending(cancelled()); this.releaseRenderer();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true; this.pause(); this.cache.clear();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.visibilityChanged);
  }

  private rejected(error: Error): Promise<string> {
    const promise = Promise.reject<string>(error); void promise.catch(() => undefined); return promise;
  }
  private rejectPending(error: Error): void {
    for (const job of this.pending.values()) job.reject(error);
    this.pending.clear(); this.queue = [];
  }
  private cancelScheduled(): void {
    if (this.frame !== null) { this.cancelFrame(this.frame); this.frame = null; }
  }
  private schedule(): void {
    if (this.destroyed || this.frame !== null || !this.queue.length || this.isHidden()) return;
    try { this.frame = this.requestFrame(() => this.generateNext()); }
    catch (error) { this.rejectPending(error instanceof Error ? error : new Error('無法排程縮圖。')); this.releaseRenderer(); }
  }
  private generateNext(): void {
    this.frame = null;
    if (this.destroyed || this.isHidden()) return;
    const job = this.queue.shift();
    if (!job) return;
    try {
      const url = this.render(job.species);
      if (this.destroyed || job.generation !== this.generation) job.reject(cancelled());
      else { this.cache.set(job.species.id, url); job.resolve(url); }
    } catch (error) {
      const cause = error instanceof Error ? error : new Error('無法產生物種縮圖。');
      job.reject(cause);
      // Do not repeatedly create failing GPU contexts for every queued card.
      if (cause instanceof RenderingUnavailable) { this.rejectPending(cause); this.releaseRenderer(); }
    } finally {
      if (this.pending.get(job.species.id) === job) this.pending.delete(job.species.id);
      this.schedule();
    }
  }
  private getRenderer(): ThumbnailRenderer {
    if (this.renderer) return this.renderer;
    const generation = this.generation;
    let renderer: ThumbnailRenderer | undefined;
    try {
      renderer = this.createRenderer();
      renderer.setPixelRatio(1); renderer.setSize(CATALOG_THUMBNAIL_SIZE.width, CATALOG_THUMBNAIL_SIZE.height, false);
      renderer.setClearColor(0x000000, 0); renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
      if (this.destroyed || generation !== this.generation) throw cancelled();
      this.renderer = renderer; return renderer;
    } catch (error) {
      if (renderer) { try { renderer.dispose(); } catch {} try { renderer.forceContextLoss(); } catch {} }
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new RenderingUnavailable('無法啟用物種縮圖，請稍後重試。');
    }
  }
  private render(species: Species): string {
    const renderer = this.getRenderer();
    if (renderer.getContext().isContextLost()) throw new RenderingUnavailable('縮圖繪圖已中斷，請重試。');
    const scene = new THREE.Scene();
    let specimen: CatalogSpecimen | undefined;
    try {
      specimen = new CatalogSpecimen(species); specimen.update(.3, .05); scene.add(specimen.group);
      scene.add(new THREE.HemisphereLight('#e6f8ff', '#355866', 2));
      const key = new THREE.DirectionalLight('#fff5df', 3.5); key.position.set(3, 5, 5); scene.add(key);
      const fill = new THREE.DirectionalLight('#b7dfef', 1.4); fill.position.set(-3, 1, -4); scene.add(fill);
      const camera = frameCatalogThumbnail(specimen.group, species, CATALOG_THUMBNAIL_SIZE.width / CATALOG_THUMBNAIL_SIZE.height);
      renderer.render(scene, camera);
      if (renderer.getContext().isContextLost()) throw new RenderingUnavailable('縮圖繪圖已中斷，請重試。');
      const url = renderer.domElement.toDataURL('image/png');
      if (!url.startsWith('data:image/png;base64,')) throw new Error('縮圖輸出不完整，請重試。');
      return url;
    } finally {
      specimen?.dispose(); scene.clear(); renderer.renderLists.dispose();
    }
  }
  private releaseRenderer(): void {
    const renderer = this.renderer; this.renderer = undefined;
    if (!renderer) return;
    try { renderer.renderLists.dispose(); } catch {}
    try { renderer.dispose(); } catch {}
    try { renderer.forceContextLoss(); } catch {}
  }
}
