import './challenges.css';
import { CHALLENGES, challengeProgress, type ChallengeId, type RunChallenges } from '../shared/challenges';
import type { Player } from '../shared/types';
import { adaptationMarkup, adaptationSummaryMarkup } from './adaptations';

export const challengesMarkup = `
  <aside id="challenge-card" class="glass" aria-label="本次海洋挑戰" hidden>
    <button id="challenge-toggle" type="button" aria-expanded="false" aria-controls="challenge-list">
      <span class="challenge-symbol" aria-hidden="true">✧</span>
      <span><small>每條命，新的冒險</small><b>海洋挑戰 <strong id="challenge-count">0 / 3</strong></b></span>
      <span class="challenge-chevron" aria-hidden="true">⌄</span>
    </button>
    ${adaptationMarkup}
    <div id="challenge-preview"><div><b id="challenge-next-title"></b><span id="challenge-next-count"></span></div><div class="challenge-track" aria-hidden="true"><i id="challenge-next-bar"></i></div><small id="challenge-next-detail"></small></div>
    <div id="challenge-list" hidden>
      <p class="challenge-intro">完成自動領金幣；每條命各領一次。</p>
      <ol>${CHALLENGES.map(challenge => `
        <li id="challenge-${challenge.id}"><div class="challenge-row"><b>${challenge.title}</b><span class="challenge-reward">+${challenge.rewardCoins} ◈</span></div>
        <p>${challenge.description}</p><div class="challenge-progress-label"><span id="challenge-${challenge.id}-detail"></span><b id="challenge-${challenge.id}-value"></b></div>
        <div class="challenge-track" id="challenge-${challenge.id}-meter" role="progressbar" aria-label="${challenge.title}" aria-valuemin="0" aria-valuemax="${challenge.target}" aria-valuenow="0"><i id="challenge-${challenge.id}-bar"></i></div></li>`).join('')}
      </ol><p class="challenge-footnote">挑戰金幣已包含在「本局金幣」中。死亡後進度重新開始，金幣保留。</p>
    </div>
    <div id="challenge-notice" hidden role="status" aria-live="polite" aria-atomic="true"></div>
  </aside>`;

export const challengeSummaryMarkup = `<div id="end-challenges" hidden><span>海洋挑戰 <b id="end-challenge-count">0 / 3</b></span><span>挑戰獎勵 <b id="end-challenge-coins">+0 ◈</b></span><small>已計入本局金幣；下一條命可重新挑戰。</small></div>${adaptationSummaryMarkup}`;

const element = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const setText = (id: string, text: string): void => { const target = element(id); if (target.textContent !== text) target.textContent = text; };

export class ChallengesHud {
  private runId: string | null = null;
  private seen = new Set<ChallengeId>();
  private expanded = false;
  private dismissTimer: ReturnType<typeof setTimeout> | undefined;
  private roomObserver: ResizeObserver | undefined;
  private roomStyles: { maxHeight: string; overflowY: string; pointerEvents: string } | undefined;
  private restoreRoom(): void {
    const room = document.querySelector<HTMLElement>('.room-card');
    if (room && this.roomStyles) Object.assign(room.style, this.roomStyles);
  }
  private readonly layout = (): void => {
    const room = document.querySelector<HTMLElement>('.room-card');
    if (!room) return;
    const card = element('challenge-card');
    if (card.hidden) { this.restoreRoom(); return; }
    // Share the right column when a tall ranking would push challenges offscreen.
    // The room remains scrollable, including its invite code and leave button.
    const touch = window.innerWidth <= 760 || window.matchMedia?.('(pointer: coarse)').matches;
    const reserve = touch ? 220 : 110;
    const bottomReserve = Math.min(reserve, Math.max(0, window.innerHeight - room.offsetTop - 100));
    const columnHeight = Math.max(90, window.innerHeight - room.offsetTop - bottomReserve - 10);
    const challengeSpace = Math.min(160, columnHeight / 2);
    const roomLimit = Math.max(40, columnHeight - challengeSpace);
    room.style.maxHeight = `${roomLimit}px`;
    room.style.overflowY = 'auto';
    room.style.pointerEvents = 'auto';
    const top = room.offsetTop + Math.min(room.offsetHeight, roomLimit) + 10;
    card.style.top = `${top}px`;
    const available = Math.max(45, window.innerHeight - top - bottomReserve);
    card.style.maxHeight = `${available}px`;
    element('challenge-list').style.maxHeight = `${Math.max(64, available - 115)}px`;
  };

  constructor() {
    element('challenge-toggle').onclick = () => this.setExpanded(!this.expanded);
    // Let focused buttons and the scrollable list use their native keyboard controls.
    // Otherwise the game's global Space / arrow bindings would consume these keys.
    element('challenge-card').addEventListener('keydown', event => {
      if (['Space', 'Enter', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.code)) event.stopPropagation();
    });
    const room = document.querySelector<HTMLElement>('.room-card');
    if (room) this.roomStyles = { maxHeight: room.style.maxHeight, overflowY: room.style.overflowY, pointerEvents: room.style.pointerEvents };
    if (room && typeof ResizeObserver !== 'undefined') {
      this.roomObserver = new ResizeObserver(this.layout);
      this.roomObserver.observe(room);
    }
    window.addEventListener('resize', this.layout);
    this.reset();
  }

  reset(): void {
    this.runId = null;
    this.seen.clear();
    clearTimeout(this.dismissTimer);
    element('challenge-notice').hidden = true;
    element('challenge-notice').textContent = '';
    element('challenge-card').hidden = true;
    element('end-challenges').hidden = true;
    this.setExpanded(window.innerWidth > 1000 && window.innerHeight > 820);
  }

  private setExpanded(expanded: boolean): void {
    this.expanded = expanded;
    element('challenge-toggle').setAttribute('aria-expanded', String(expanded));
    element('challenge-list').hidden = !expanded;
    element('challenge-list').tabIndex = expanded ? 0 : -1;
    element('challenge-preview').hidden = expanded;
    element('challenge-card').classList.toggle('expanded', expanded);
    this.layout();
  }

  update(player: Player): void {
    const state = player.challenges;
    if (!state) { this.reset(); return; }
    const firstSnapshot = this.runId !== state.runId;
    if (firstSnapshot) {
      this.reset();
      this.runId = state.runId;
      // A reconnect or the first snapshot may already contain completed objectives.
      // Render those rewards without replaying a celebration from an earlier state.
      this.seen = new Set(state.completed);
    }
    const completed = CHALLENGES.filter(challenge => state.completed.includes(challenge.id));
    const fresh = completed.filter(challenge => !this.seen.has(challenge.id));
    for (const challenge of completed) this.seen.add(challenge.id);
    element('challenge-card').hidden = !player.alive;
    element('end-challenges').hidden = false;
    const count = `${completed.length} / ${CHALLENGES.length}`;
    setText('challenge-count', count);
    setText('end-challenge-count', count);
    setText('end-challenge-coins', `+${state.bonusCoins} ◈`);
    element('challenge-toggle').setAttribute('aria-label', `海洋挑戰，已完成 ${completed.length} 項，共 ${CHALLENGES.length} 項；${this.expanded ? '收合' : '展開'}詳情`);
    for (const challenge of CHALLENGES) this.updateChallenge(state, challenge.id);

    const next = CHALLENGES.find(challenge => !state.completed.includes(challenge.id));
    element('challenge-card').classList.toggle('all-complete', !next);
    if (next) {
      const progress = challengeProgress(state, next.id);
      setText('challenge-next-title', next.title);
      setText('challenge-next-count', `${progress.current} / ${progress.target}`);
      setText('challenge-next-detail', progress.detail);
      element('challenge-next-bar').style.width = `${Math.min(100, progress.current / progress.target * 100)}%`;
    } else {
      setText('challenge-next-title', '這條命的挑戰全完成！');
      setText('challenge-next-count', '✓');
      setText('challenge-next-detail', `已取得 ${state.bonusCoins} 挑戰金幣，繼續探索大海。`);
      element('challenge-next-bar').style.width = '100%';
    }
    if (fresh.length && player.alive) {
      const names = fresh.map(challenge => challenge.title).join('、');
      const coins = fresh.reduce((sum, challenge) => sum + challenge.rewardCoins, 0);
      setText('challenge-notice', `✓ ${names}完成！ +${coins} 金幣`);
      element('challenge-notice').hidden = false;
      clearTimeout(this.dismissTimer);
      this.dismissTimer = setTimeout(() => { element('challenge-notice').hidden = true; }, 4500);
    }
    if (!player.alive) { clearTimeout(this.dismissTimer); element('challenge-notice').hidden = true; }
    if (firstSnapshot || !player.alive) this.layout();
  }

  private updateChallenge(state: RunChallenges, id: ChallengeId): void {
    const done = state.completed.includes(id);
    const progress = challengeProgress(state, id);
    const current = Math.max(0, Math.min(progress.target, progress.current));
    element(`challenge-${id}`).classList.toggle('complete', done);
    setText(`challenge-${id}-detail`, done ? '✓ 已完成，獎勵已計入' : progress.detail);
    setText(`challenge-${id}-value`, `${current} / ${progress.target}`);
    element(`challenge-${id}-bar`).style.width = `${current / progress.target * 100}%`;
    element(`challenge-${id}-meter`).setAttribute('aria-valuenow', String(current));
    element(`challenge-${id}-meter`).setAttribute('aria-valuetext', done ? '已完成' : progress.detail);
  }

  destroy(): void {
    clearTimeout(this.dismissTimer);
    this.roomObserver?.disconnect();
    this.restoreRoom();
    window.removeEventListener('resize', this.layout);
  }
}
