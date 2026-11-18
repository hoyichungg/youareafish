import * as THREE from 'three';
import type { Species } from '../shared/ecology';
import { CatalogSpecimen, specimenBounds } from './catalog-specimen';
import './catalog-preview.css';

/** One lazy WebGL view, active only while the catalog is open. */
export class CatalogPreview {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(38, 1, .1, 40);
  private renderer?: THREE.WebGLRenderer;
  private specimen?: CatalogSpecimen;
  private species?: Species;
  private visible = false;
  private destroyed = false;
  private failed = false;
  private paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private time = 0;
  private previous = 0;
  private frame = 0;
  private width = 0;
  private height = 0;
  private framing = '';
  private yaw = -.35;
  private pitch = .08;
  private drag?: {id: number; x: number; y: number};
  private readonly status = document.createElement('p');
  private readonly toolbar = document.createElement('div');
  private readonly play = document.createElement('button');
  private readonly retry = document.createElement('button');
  private readonly resizeObserver: ResizeObserver;
  private readonly events = new AbortController();

  constructor(private readonly host: HTMLElement) {
    host.classList.add('catalog-model-view');
    this.status.className = 'catalog-preview-status'; this.status.setAttribute('role', 'status');
    this.toolbar.className = 'catalog-preview-tools'; this.toolbar.setAttribute('aria-label', '模型檢視控制');
    const button = (text: string, label: string, action: () => void) => {
      const el = document.createElement('button'); el.type = 'button'; el.textContent = text; el.setAttribute('aria-label', label);
      el.addEventListener('click', action, {signal: this.events.signal}); this.toolbar.append(el); return el;
    };
    button('↶', '向左旋轉模型', () => { this.yaw -= .4; this.requestFrame(); });
    button('↷', '向右旋轉模型', () => { this.yaw += .4; this.requestFrame(); });
    button('復位', '恢復模型視角', () => { this.yaw = -.35; this.pitch = .08; this.requestFrame(); });
    this.play.type = 'button'; this.play.addEventListener('click', () => { this.paused = !this.paused; this.updatePlayButton(); this.previous = 0; this.requestFrame(); }, {signal: this.events.signal});
    this.updatePlayButton(); this.toolbar.append(this.play);
    this.retry.type = 'button'; this.retry.className = 'catalog-preview-retry'; this.retry.textContent = '重試模型'; this.retry.hidden = true;
    this.retry.addEventListener('click', () => { this.releaseRenderer(); if (this.species) this.show(this.species); }, {signal: this.events.signal});
    host.append(this.status, this.retry, this.toolbar);
    this.scene.add(new THREE.HemisphereLight('#e1f8ed', '#304550', 2.5));
    const key = new THREE.DirectionalLight('#fff2d5', 3.2); key.position.set(4, 5, 7); this.scene.add(key);
    const rim = new THREE.DirectionalLight('#78cbe9', 2); rim.position.set(-4, 2, -5); this.scene.add(rim);
    this.resizeObserver = new ResizeObserver(() => this.requestFrame()); this.resizeObserver.observe(host);
    document.addEventListener('visibilitychange', () => { this.previous = 0; if (!document.hidden) this.requestFrame(); }, {signal: this.events.signal});
  }

  show(species: Species): void {
    if (this.destroyed) return;
    this.hide(); this.visible = true; this.species = species; this.failed = false;
    this.status.hidden = false; this.status.textContent = '正在準備模型…'; this.retry.hidden = true; this.toolbar.hidden = false;
    this.time = 0; this.yaw = -.35; this.pitch = .08; this.framing = '';
    try {
      if (this.renderer?.getContext().isContextLost()) this.releaseRenderer();
      if (!this.renderer) this.createRenderer();
      this.renderer!.domElement.setAttribute('aria-label', `${species.name}的 3D 模型，可拖曳旋轉`);
      this.specimen = new CatalogSpecimen(species); this.scene.add(this.specimen.group); this.requestFrame();
    } catch { this.showError(); }
  }

  hide(): void {
    this.visible = false; cancelAnimationFrame(this.frame); this.frame = 0; this.previous = 0; this.drag = undefined;
    this.specimen?.dispose(); this.specimen = undefined;
    this.species = undefined;
    this.renderer?.domElement.setAttribute('aria-label', '海洋生物模型');
    this.status.textContent = ''; this.status.hidden = true; this.retry.hidden = true; this.toolbar.hidden = true;
    // Prevent the renderer's last frame list from retaining the previously selected meshes.
    this.renderer?.renderLists.dispose(); this.renderer?.clear();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true; this.hide(); this.resizeObserver.disconnect(); this.events.abort(); this.releaseRenderer();
    this.status.remove(); this.retry.remove(); this.toolbar.remove();
  }

  private updatePlayButton(): void {
    this.play.textContent = this.paused ? '播放游動' : '暫停游動';
    this.play.setAttribute('aria-label', this.paused ? '播放模型游動動畫' : '暫停模型游動動畫');
  }

  private readonly contextLost = (event: Event) => { event.preventDefault(); if (this.visible) this.showError(); };
  private createRenderer(): void {
    const renderer = new THREE.WebGLRenderer({alpha: true, antialias: true}); this.renderer = renderer;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6)); renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.2;
    const canvas = renderer.domElement; canvas.className = 'catalog-preview-canvas'; canvas.setAttribute('role', 'img');
    canvas.addEventListener('webglcontextlost', this.contextLost);
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      this.drag = {id: event.pointerId, x: event.clientX, y: event.clientY}; canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      if (this.drag?.id !== event.pointerId) return;
      this.yaw += (event.clientX - this.drag.x) * .012; this.pitch = THREE.MathUtils.clamp(this.pitch + (event.clientY - this.drag.y) * .008, -.9, .9);
      this.drag.x = event.clientX; this.drag.y = event.clientY; this.requestFrame();
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, () => { this.drag = undefined; });
    this.host.prepend(canvas);
  }

  private releaseRenderer(): void {
    if (!this.renderer) return;
    const canvas = this.renderer.domElement; canvas.removeEventListener('webglcontextlost', this.contextLost);
    this.renderer.dispose(); this.renderer.forceContextLoss(); canvas.remove(); this.renderer = undefined;
    this.width = 0; this.height = 0;
  }

  private showError(): void {
    this.failed = true; cancelAnimationFrame(this.frame); this.frame = 0;
    this.specimen?.dispose(); this.specimen = undefined;
    this.status.hidden = false; this.status.textContent = '模型暫時無法顯示，仍可閱讀物種資料。'; this.retry.hidden = false; this.toolbar.hidden = true;
  }

  private requestFrame(): void {
    if (this.destroyed || !this.visible || this.failed || this.frame || document.hidden) return;
    this.frame = requestAnimationFrame(this.render);
  }

  private readonly render = (now: number) => {
    this.frame = 0;
    if (!this.visible || !this.specimen || !this.renderer || document.hidden) return;
    const width = this.host.clientWidth, height = this.host.clientHeight;
    if (!width || !height) return;
    try {
      const dt = this.previous ? Math.min(.05, (now - this.previous) / 1000) : 0; this.previous = now;
      if (!this.paused) { this.time += dt; this.specimen.update(this.time, dt); }
      this.specimen.group.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
      this.camera.aspect = width / height;
      const framing = `${width}:${height}:${this.yaw}:${this.pitch}`;
      if (framing !== this.framing) {
        const size = specimenBounds(this.scene).getSize(new THREE.Vector3());
        const distance = Math.max(size.y, size.x / this.camera.aspect) / (2 * Math.tan(THREE.MathUtils.degToRad(19))) * 1.28 + size.z / 2;
        this.camera.position.set(0, .02, Math.max(1.2, distance)); this.framing = framing;
      }
      this.camera.lookAt(0, 0, 0); this.camera.updateProjectionMatrix();
      if (width !== this.width || height !== this.height) { this.renderer.setSize(width, height, false); this.width = width; this.height = height; }
      this.renderer.render(this.scene, this.camera);
      this.status.hidden = true;
      if (!this.paused) this.requestFrame();
    } catch { this.showError(); }
  };
}
