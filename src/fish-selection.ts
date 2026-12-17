import * as THREE from 'three';
import './fish-selection.css';
import { PLAYABLE_FISH, getPlayableFish, type PlayableFish } from '../shared/playable-fish';
import { PALETTE } from '../shared/types';
import { createPlayableFish } from './player-fish-models';
import type { ProfileClient, ProfileState } from './profile-client';

export const fishSelectionDialogMarkup = `
  <dialog id="fish-selection-dialog" aria-labelledby="fish-selection-title">
    <div class="fish-selection-heading">
      <h2 id="fish-selection-title">選擇魚種</h2>
      <div class="fish-wallet">
        <small>可用金幣</small>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#ffac18" stroke="#ffe964" stroke-width="2"/>
          <path d="M12 5 17 12 12 19 7 12Z" fill="#ffec8c"/>
        </svg>
        <b id="selection-coins">—</b>
      </div>
      <button type="button" id="fish-selection-close" class="fish-modal-close" aria-label="關閉選魚視窗">×</button>
    </div>
    <div class="fish-selection-info">
      <div id="selection-status" role="status" aria-live="polite"></div>
      <button type="button" id="selection-retry" class="selection-retry" hidden>重新讀取紀錄</button>
    </div>
    <div id="fish-selection-grid" tabindex="0" role="region" aria-label="魚種能力比較"></div>
    <div class="fish-selection-footer">
      <div>
        <span id="selection-experience">累積經驗 —</span>
        <small id="selection-storage-note"></small>
      </div>
      <button type="button" id="selection-confirm" class="primary-button" disabled>使用這條魚</button>
    </div>
  </dialog>`;

type Context = 'home' | 'death';
type Options = {
  beforeOpen: () => void;
  onClose: (context: Context, confirmed: boolean) => void;
  onState: (state: ProfileState) => void;
  onSelect: (species: string) => void;
};
const el = (id: string) => document.getElementById(id)!;

// Species silhouettes stay visible if the device cannot allocate another WebGL context.
const silhouettes: Record<string, string> = {
  'sea-bass': 'M21 55Q30 33 62 29Q73 14 104 22L97 35L121 50Q132 47 150 33L144 53L151 74L121 58L92 71L80 80L70 75Q36 77 21 55Z',
  mackerel: 'M13 52Q42 33 70 37L85 27L82 39L119 48L151 27L138 52L151 75L119 55Q59 76 13 52Z',
  barracuda: 'M7 54L33 46L80 40L95 30L94 41L125 49L162 32L148 53L162 70L125 56L72 64L24 60Z',
  'reef-shark': 'M8 55Q34 37 66 40L78 16L86 39L118 45L153 18L138 52L151 69L119 60L92 60L80 78L73 60Q40 69 8 55Z',
  grouper: 'M20 55Q21 31 59 25L74 15Q102 17 120 40L119 48L143 34Q156 55 144 76L116 61Q86 87 51 79Q34 77 20 55Z',
};
function stat(label: string, value: number, lowerIsBetter = false) {
  const change = Math.round((value - 1) * 100);
  const trend = !change || label === '體型' ? '' : (change < 0) === lowerIsBetter ? 'better' : 'worse';
  return `<div><dt>${label}</dt><dd class="${trend}">${change ? (change > 0 ? '+' : '') + change + '%' : '標準'}</dd></div>`;
}
function card(fish: PlayableFish): HTMLElement {
  const article = document.createElement('article');
  article.className = `fish-select-card fish-${fish.id}`;
  article.dataset.species = fish.id;
  article.innerHTML = `
    <div class="fish-card-visual" aria-hidden="true">
      <canvas width="360" height="200" hidden></canvas>
      <svg viewBox="0 0 170 105"><path d="${silhouettes[fish.id]}" fill="currentColor"/></svg>
    </div>
    <div class="fish-card-heading">
      <h3>${fish.name}</h3>
      <span class="fish-ownership"></span>
    </div>
    <p id="fish-info-${fish.id}">${fish.description}</p>
    <dl>
      ${stat('游速', fish.speedMultiplier)}
      ${stat('咬力', fish.attackMultiplier)}
      ${stat('衝刺耗力', fish.boostCostMultiplier, true)}
      ${stat('體型', fish.sizeMultiplier)}
    </dl>
    <button type="button" class="fish-card-action" aria-describedby="fish-info-${fish.id}"></button>`;
  return article;
}

/** One temporary renderer for the entire set. Only the 2D copies live with the cards. */
function portraits(cards: Map<string, HTMLElement>): () => void {
  const color = el('colors').querySelector<HTMLElement>('[aria-pressed="true"]')?.style.getPropertyValue('--fish-color') || PALETTE[0];
  const queue = Array.from(cards, ([species, node]) => ({ species, canvas: node.querySelector('canvas')! }))
    .filter(({ canvas }) => canvas.dataset.color !== color);
  for (const { canvas } of queue) canvas.hidden = true;
  let renderer: THREE.WebGLRenderer | undefined;
  let frame = 0;
  function release() {
    cancelAnimationFrame(frame);
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = undefined;
  }
  function next() {
    const job = queue.shift();
    if (!job) return release();
    try {
      if (!renderer) {
        renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
        renderer.setSize(job.canvas.width, job.canvas.height, false);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.2;
      }
      const { canvas, species } = job;
      const context = canvas.getContext('2d');
      if (!context || renderer.getContext().isContextLost()) return release();
      renderPortrait(renderer, species, color);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(renderer.domElement, 0, 0);
      canvas.dataset.color = color;
      canvas.hidden = false;
    } catch {
      // Portraits are optional. Never interrupt selection, purchases or respawning.
      return release();
    }
    if (queue.length) frame = requestAnimationFrame(next);
    else release();
  }
  if (queue.length) frame = requestAnimationFrame(next);
  return release;
}

function renderPortrait(renderer: THREE.WebGLRenderer, species: string, color: string) {
  const scene = new THREE.Scene();
  const key = new THREE.DirectionalLight('#fff5de', 2.4);
  const rim = new THREE.DirectionalLight('#71edff', 4.3);
  key.position.set(-4, 6, 4);
  rim.position.set(3, 5, -3);
  const { group } = createPlayableFish(species, color, 'preview');
  scene.add(group, new THREE.HemisphereLight('#ceefff', '#5887b0', 1.25), key, rim);
  try {
    group.rotation.set(.04, Math.PI + .32, .06, 'YXZ');
    const bounds = new THREE.Box3().setFromObject(group, true);
    const size = bounds.getSize(new THREE.Vector3());
    bounds.getCenter(group.position).negate();
    const aspect = renderer.domElement.width / renderer.domElement.height;
    const h = Math.max(size.y, size.x / aspect) * .54;
    const camera = new THREE.OrthographicCamera(-h * aspect, h * aspect, h, -h, .1, 20);
    camera.position.z = 5;
    renderer.render(scene, camera);
  } finally {
    const materials = new Set<THREE.Material>();
    group.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      node.geometry.dispose();
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
    });
    materials.forEach(material => material.dispose());
  }
}

export class FishSelection {
  private client: ProfileClient;
  private unsubscribe: () => void = () => {};
  private cancelPortraits?: () => void;
  private context: Context = 'home';
  private confirmed = false;
  private notice = '';
  private readonly cards = new Map<string, HTMLElement>();
  private readonly dialog = el('fish-selection-dialog') as HTMLDialogElement;
  constructor(client: ProfileClient, private readonly options: Options) {
    this.client = client;
    for (const fish of PLAYABLE_FISH) {
      const node = card(fish);
      this.cards.set(fish.id, node);
      el('fish-selection-grid').append(node);
      node.querySelector('button')!.addEventListener('click', () => { void this.choose(fish.id); });
    }
    el('choose-fish').onclick = () => this.open('home');
    el('fish-selection-close').onclick = () => this.dialog.close();
    el('selection-confirm').onclick = () => {
      if (!this.ready()) return;
      this.confirmed = true;
      this.dialog.close();
    };
    for (const id of ['profile-retry', 'selection-retry']) {
      el(id).onclick = () => { this.notice = ''; void this.client.load(); };
    }
    this.dialog.addEventListener('close', () => {
      this.cancelPortraits?.();
      const confirmed = this.confirmed;
      this.confirmed = false;
      this.options.onClose(this.context, confirmed);
    });
    this.bind(client);
  }
  bind(client: ProfileClient): void {
    this.unsubscribe();
    this.client = client;
    this.notice = '';
    this.unsubscribe = client.subscribe(state => {
      this.render(state);
      this.options.onState(state);
      this.options.onSelect(state.selected);
    });
  }
  open(context: Context): void {
    this.context = context;
    this.confirmed = false;
    this.options.beforeOpen();
    this.render(this.client.getState());
    if (!this.dialog.open) {
      this.dialog.showModal();
      el('fish-selection-grid').scrollTop = 0;
      this.cancelPortraits = portraits(this.cards);
    }
  }
  private ready(): boolean {
    const state = this.client.getState();
    return state.status === 'ready' && !state.busySpecies && !!state.profile?.unlockedSpecies.includes(state.selected);
  }
  private async choose(species: string): Promise<void> {
    const client = this.client, state = client.getState();
    if (state.status !== 'ready' || state.busySpecies) return;
    this.notice = '';
    if (state.profile?.unlockedSpecies.includes(species)) {
      client.select(species);
      return;
    }
    const success = await client.unlock(species);
    if (client !== this.client) return;
    if (success) {
      client.select(species);
      this.notice = `已永久解鎖${getPlayableFish(species)?.name ?? '新魚種'}，這次就用牠出發。`;
      this.render(client.getState());
    }
  }
  private render(state: Readonly<ProfileState>): void {
    const loaded = state.status === 'ready', profile = state.profile, selected = getPlayableFish(state.selected);
    el('selected-fish-name').textContent = loaded ? (selected?.name ?? '請選魚種') : state.status === 'error' ? '紀錄尚未讀取' : '正在讀取…';
    for (const id of ['landing-coins', 'selection-coins']) el(id).textContent = loaded ? String(profile?.coins ?? 0) : '—';
    el('profile-status-text').textContent = state.error || (!loaded ? '正在讀取你的海洋紀錄…' : state.busySpecies ? '正在確認永久解鎖…' : `累積 ${profile?.lifetimeXp ?? 0} 經驗 · 解鎖魚種不會因死亡消失`);
    el('profile-status').classList.toggle('failed', !!state.error);
    el('profile-retry').hidden = state.status !== 'error';
    el('selection-status').textContent = state.error || this.notice || (!loaded ? '正在讀取金幣與魚種…' : state.busySpecies ? '正在確認解鎖，請稍候。' : '各項數值與海鱸相比。用金幣可永久解鎖魚種。');
    el('selection-status').classList.toggle('failed', !!state.error);
    el('selection-retry').hidden = state.status !== 'error';
    el('selection-experience').textContent = `累積經驗 ${loaded ? profile?.lifetimeXp ?? 0 : '—'}`;
    el('selection-storage-note').textContent = state.storageWarning ? '此瀏覽器無法保存識別，關閉後可能無法取回紀錄。' : document.body.classList.contains('solo') ? '單人進度存在此瀏覽器，與多人進度分開。' : '金幣與解鎖保存在這個海域伺服器。';
    for (const fish of PLAYABLE_FISH) {
      const node = this.cards.get(fish.id)!;
      const owned = loaded && !!profile?.unlockedSpecies.includes(fish.id);
      const chosen = owned && state.selected === fish.id;
      const remaining = fish.cost - (profile?.coins ?? 0);
      node.classList.toggle('selected', chosen);
      node.classList.toggle('locked', loaded && !owned);
      node.querySelector('.fish-ownership')!.textContent = !loaded ? '讀取中' : chosen ? '✓ 已選' : owned ? (fish.cost === 0 ? '免費' : '已解鎖') : `◈ ${fish.cost}`;
      const button = node.querySelector('button')!;
      button.disabled = !loaded || !!state.busySpecies || chosen || (!owned && remaining > 0);
      button.textContent = state.busySpecies === fish.id ? '正在解鎖…' : !loaded ? '等待讀取' : chosen ? '已選擇' : owned ? '選擇這條魚' : remaining > 0 ? `還差 ${remaining} 金幣` : `◈ ${fish.cost} 永久解鎖`;
      button.setAttribute('aria-label', `${fish.name}：${button.textContent}`);
    }
    const confirm = el('selection-confirm') as HTMLButtonElement;
    confirm.disabled = !this.ready();
    confirm.textContent = this.context === 'death' ? `以${selected?.name ?? '這條魚'}重生` : `使用${selected?.name ?? '這條魚'}`;
  }
}
