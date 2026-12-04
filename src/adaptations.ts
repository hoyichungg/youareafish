import './adaptations.css';
import { ADAPTATIONS, ADAPTATION_UNLOCK_MEALS, canChooseAdaptation, getAdaptation, type AdaptationId } from '../shared/adaptations';
import type { Player } from '../shared/types';

export const adaptationMarkup = `
  <section id="adaptation-panel" aria-label="本次生存專長" hidden>
    <button id="adaptation-toggle" type="button" aria-expanded="false" aria-controls="adaptation-options" disabled>
      <span><small>每條命，選一種活法</small><b id="adaptation-title">生存專長</b></span><span id="adaptation-action">三選一</span>
    </button>
    <p id="adaptation-status" role="status" aria-live="polite"></p>
    <div id="adaptation-options" role="group" aria-label="選擇一項生存專長" hidden>
      <p class="adaptation-intro">免費選一項，這條命不能更換。海洋仍在流動，先找安全的位置。</p>
      ${ADAPTATIONS.map(adaptation => `<button id="adaptation-${adaptation.id}" class="adaptation-option" type="button"><strong>${adaptation.title}</strong><span>${adaptation.description}</span><small>選擇這項專長 <span aria-hidden="true">↗</span></small></button>`).join('')}
    </div>
  </section>`;

export const adaptationSummaryMarkup = `<div id="end-adaptation" hidden><span>本次生存專長</span><b id="end-adaptation-name"></b></div>`;

const element = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const text = (id: string, value: string): void => { const target = element(id); if (target.textContent !== value) target.textContent = value; };
const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'Space', 'ShiftLeft', 'ShiftRight', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

/** Only a server snapshot confirms a choice. No client-side stat or reward changes. */
export class AdaptationPicker {
  private player: Player | null = null;
  private runId: string | null = null;
  private expanded = false;
  private pending: AdaptationId | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | undefined;
  private retryNotice = false;
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (GAME_KEYS.has(event.code)) event.stopPropagation();
    if (event.code === 'Escape' && this.expanded) {
      event.preventDefault(); event.stopPropagation();
      this.expanded = false; this.render(); element('adaptation-toggle').focus();
    }
  };

  constructor(private readonly onChoose: (id: AdaptationId, runId: string) => void) {
    element('adaptation-toggle').onclick = () => {
      if (!this.player || !canChooseAdaptation(this.player) || this.pending) return;
      this.expanded = !this.expanded; this.retryNotice = false; this.render();
    };
    for (const adaptation of ADAPTATIONS) element(`adaptation-${adaptation.id}`).onclick = () => this.choose(adaptation.id);
    element('adaptation-panel').addEventListener('keydown', this.onKeyDown);
    this.reset();
  }

  private clearPending(): void {
    clearTimeout(this.pendingTimer); this.pendingTimer = undefined; this.pending = null;
  }

  private choose(id: AdaptationId): void {
    if (!this.player || !this.runId || !this.expanded || this.pending || !canChooseAdaptation(this.player)) return;
    this.pending = id; this.retryNotice = false; this.render();
    // A dropped response cannot permanently lock the controls. A retry still
    // carries this life's run ID and is checked by the authoritative server.
    this.pendingTimer = setTimeout(() => this.reject(), 3000);
    this.onChoose(id, this.runId);
  }

  update(player: Player): void {
    const runId = player.challenges?.runId;
    if (!runId) { this.reset(); return; }
    if (runId !== this.runId) { this.reset(); this.runId = runId; }
    this.player = player;
    if (!canChooseAdaptation(player)) {
      this.clearPending(); this.expanded = false; this.retryNotice = false;
    }
    this.render();
  }

  reject(): void {
    if (!this.pending) return;
    this.clearPending(); this.retryNotice = true; this.render();
  }

  reset(): void {
    this.clearPending(); this.player = null; this.runId = null;
    this.expanded = false; this.retryNotice = false; this.render();
  }

  private render(): void {
    const player = this.player, selected = getAdaptation(player?.adaptation);
    const available = !!player && canChooseAdaptation(player);
    const panel = element('adaptation-panel');
    panel.hidden = !player?.alive || !player.challenges;
    panel.classList.toggle('adaptation-ready', available && !this.pending);
    panel.classList.toggle('adaptation-selected', !!selected);
    element('challenge-card').classList.toggle('choosing-adaptation', this.expanded && available);
    const toggle = element<HTMLButtonElement>('adaptation-toggle');
    toggle.disabled = !available || !!this.pending;
    toggle.setAttribute('aria-expanded', String(this.expanded && available));
    element('adaptation-options').hidden = !this.expanded || !available;
    for (const adaptation of ADAPTATIONS) {
      const option = element<HTMLButtonElement>(`adaptation-${adaptation.id}`);
      option.disabled = !available || !!this.pending;
      option.setAttribute('aria-busy', String(this.pending === adaptation.id));
    }
    text('adaptation-title', selected?.title ?? '生存專長');
    text('adaptation-action', selected ? '已選定' : this.pending ? '確認中' : available ? this.expanded ? '收合 ⌃' : '選擇專長 ↗' : '待解鎖');
    let status = '';
    if (selected) status = selected.description;
    else if (player) {
      const meals = Math.max(0, ADAPTATION_UNLOCK_MEALS - (player.challenges?.safeMeals ?? 0));
      if (!player.alive) status = '下一條命可以重新選擇。';
      else if (meals > 0) status = `再吃 ${meals} 餐無毒戰利品，解鎖生存專長。`;
      else if (player.fishing || player.netCapture || player.seagullStruggle) status = '專長已解鎖，先脫困再選擇。';
      else if (player.airborne) status = '專長已解鎖，回到水中就能選擇。';
      else if (this.pending) status = `正在確認「${getAdaptation(this.pending)!.title}」，收到海域回應後生效。`;
      else if (this.retryNotice) status = '尚未確認選擇，請稍後再試。';
      else status = '三選一，只對這條命生效；選定後不能更換。';
    }
    text('adaptation-status', status);
    element('end-adaptation').hidden = !player?.challenges;
    text('end-adaptation-name', selected?.title ?? '尚未選擇');
  }

  destroy(): void {
    this.reset();
    element('adaptation-toggle').onclick = null;
    for (const adaptation of ADAPTATIONS) element(`adaptation-${adaptation.id}`).onclick = null;
    element('adaptation-panel').removeEventListener('keydown', this.onKeyDown);
  }
}
