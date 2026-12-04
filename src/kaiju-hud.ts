import { KAIJU_RULES, MILITARY_LABELS, MILITARY_ORDER } from '../shared/kaiju';
import { canCapsizeBoats } from '../shared/surface-hunt';
import type { Player, RoomSnapshot, Vec } from '../shared/types';
import './kaiju.css';

export type KaijuHudView = {
  mode: 'hidden' | 'objective' | 'observer' | 'kaiju';
  title: string;
  detail: string;
  stats: string;
  atomicReady: boolean;
  atomicLabel: string;
  atomicDescription: string;
  cooldownFraction: number;
};

const duration = (seconds: number): string => {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60).toString().padStart(2, '0')}:${(total % 60).toString().padStart(2, '0')}`;
};
const nearby = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y) < 900;
const hiddenView = (): KaijuHudView => ({ mode: 'hidden', title: '', detail: '', stats: '', atomicReady: false, atomicLabel: '', atomicDescription: '', cooldownFraction: 0 });

/** Keep the view derived from server time, including ability availability. */
export function getKaijuHudView(player: Player, snapshot: RoomSnapshot): KaijuHudView {
  if (!player.alive) return hiddenView();
  const emergency = snapshot.emergency;
  if (!player.kaiju && !emergency) {
    if ((player.depth ?? 260) > 180 || player.fishing || player.netCapture || player.seagullStruggle) return hiddenView();
    const humanNearby = snapshot.castaways?.some(human => nearby(player, human))
      || snapshot.foods.some(food => food.kind === 'meat' && food.sourceKind === 'castaway' && nearby(player, food));
    const boatNearby = canCapsizeBoats(player) && snapshot.boats?.some(boat => boat.state === 'floating' && nearby(player, boat));
    if (!humanNearby && !boatNearby) return hiddenView();
    return { ...hiddenView(), mode: 'objective', title: '禁忌的一餐', detail: humanNearby ? '咬倒船員並吃下肉塊 → 哥吉拉突變' : '向上衝撞漁船 → 吃掉船員 → 哥吉拉突變' };
  }
  const level = Math.max(1, Math.floor(emergency?.level ?? 1));
  const seconds = Math.max(0, Math.ceil((emergency?.nextEscalationAt ?? snapshot.time) - snapshot.time));
  const nextKind = MILITARY_ORDER[level];
  const detail = nextKind ? `${seconds} 秒後：${MILITARY_LABELS[nextKind]}增援` : `${seconds} 秒後：火力再升級`;
  if (!player.kaiju) return { ...hiddenView(), mode: 'observer', title: `緊急 Lv.${level} · ${detail}`, detail: '砲火與原子吐息會波及所有玩家' };
  const kaiju = player.kaiju;
  const firing = kaiju.atomicUntil > snapshot.time;
  const cooldown = Math.max(0, kaiju.atomicReadyAt - snapshot.time);
  const ready = !firing && cooldown <= 0;
  return {
    mode: 'kaiju',
    title: `哥吉拉 · 警戒 Lv.${level}`,
    detail,
    stats: `存活 ${duration(snapshot.time - kaiju.startedAt)} · 擊破 ${kaiju.kills}`,
    atomicReady: ready,
    atomicLabel: firing ? '原子吐息釋放中' : ready ? '原子吐息' : `原子吐息 ${Math.ceil(cooldown)}s`,
    atomicDescription: firing ? '正在釋放原子吐息' : ready ? '釋放原子吐息，對準前方造成範圍傷害，也會波及其他玩家，快捷鍵 E' : `原子吐息冷卻中，${Math.ceil(cooldown)} 秒後可使用`,
    cooldownFraction: ready ? 1 : Math.max(0, Math.min(1, 1 - cooldown / KAIJU_RULES.atomicCooldown)),
  };
}

export class KaijuHud {
  readonly element: HTMLDivElement;
  private readonly title: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly stats: HTMLElement;
  private readonly announcement: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly buttonLabel: HTMLElement;
  private enabled = false;
  private destroyed = false;
  private readonly activate = () => {
    if (this.destroyed || !this.enabled || this.element.hidden) return;
    this.onAtomic();
  };

  constructor(container: HTMLElement, private readonly onAtomic: () => void) {
    this.element = document.createElement('div');
    this.element.id = 'kaiju-hud';
    this.element.hidden = true;
    this.element.innerHTML = `<div class="kaiju-alert"><span class="kaiju-alert-mark" aria-hidden="true">!</span><div><b class="kaiju-title"></b><span class="kaiju-detail"></span></div><small class="kaiju-stats"></small></div><span class="kaiju-announcement" role="status" aria-live="polite" aria-atomic="true"></span><button id="kaiju-atomic" type="button" disabled aria-keyshortcuts="E"><span class="kaiju-atomic-symbol" aria-hidden="true">✦</span><span class="kaiju-atomic-label"></span><kbd>E</kbd><i class="kaiju-cooldown" aria-hidden="true"></i></button>`;
    this.title = this.element.querySelector('.kaiju-title')!;
    this.detail = this.element.querySelector('.kaiju-detail')!;
    this.stats = this.element.querySelector('.kaiju-stats')!;
    this.announcement = this.element.querySelector('.kaiju-announcement')!;
    this.button = this.element.querySelector('#kaiju-atomic')!;
    this.buttonLabel = this.element.querySelector('.kaiju-atomic-label')!;
    this.button.addEventListener('click', this.activate);
    container.append(this.element);
  }

  update(player: Player, snapshot: RoomSnapshot): void {
    if (this.destroyed) return;
    const view = getKaijuHudView(player, snapshot);
    this.enabled = view.mode === 'kaiju' && view.atomicReady;
    this.element.hidden = view.mode === 'hidden';
    this.element.dataset.mode = view.mode;
    this.title.textContent = view.title;
    this.detail.textContent = view.detail;
    this.stats.textContent = view.stats;
    this.stats.hidden = !view.stats;
    this.button.hidden = view.mode !== 'kaiju';
    this.button.disabled = !this.enabled;
    this.button.classList.toggle('ready', this.enabled);
    this.button.style.setProperty('--kaiju-charge', String(view.cooldownFraction));
    this.button.setAttribute('aria-label', view.atomicDescription);
    this.buttonLabel.textContent = view.atomicLabel;
    const announcement = view.mode === 'kaiju' || view.mode === 'observer'
      ? `${view.mode === 'kaiju' ? '你已突變成哥吉拉。' : ''}世界進入緊急狀態，警戒等級 ${snapshot.emergency?.level ?? 1}。砲火與原子吐息會波及所有玩家。`
      : view.mode === 'objective' ? view.detail : '';
    // Announce changes in state, not every second of the cooldown or survival clock.
    if (this.announcement.textContent !== announcement) this.announcement.textContent = announcement;
    const body = this.element.ownerDocument.body;
    body.classList.toggle('world-emergency', !!snapshot.emergency);
    body.classList.toggle('kaiju-active', view.mode === 'kaiju');
    body.classList.toggle('kaiju-objective-visible', view.mode === 'objective');
  }

  reset(): void {
    this.enabled = false;
    this.element.hidden = true;
    this.button.disabled = true;
    this.announcement.textContent = '';
    for (const name of ['world-emergency', 'kaiju-active', 'kaiju-objective-visible']) this.element.ownerDocument.body.classList.remove(name);
  }

  destroy(): void {
    this.reset();
    this.destroyed = true;
    this.button.removeEventListener('click', this.activate);
    this.element.remove();
  }
}
