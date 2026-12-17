import { PLAYABLE_FISH } from '../shared/playable-fish';
import { SPECIES } from '../shared/ecology';
import { singlePlayer as solo, standalone } from './game-mode';
import { readBest } from './progress';
import type { ProfileClient } from './profile-client';
import './lagoon.css';

const paths = {
  book: '<path d="M12 6Q7 2 2 5v14q5-3 10 0 5-3 10 0V5q-5-3-10 1v13"/><path d="M5.5 9q2-1 3.5 0m6 0q2-1 3.5 0"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9 9a3 3 0 1 1 4.4 2.6q-1.4.7-1.4 2.2m0 2.9v.1"/>',
  adjust: '<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2.6"/><circle cx="15" cy="17" r="2.6"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  sound: '<path d="m3 9 4 0 5-4v14l-5-4H3z"/><path class="on-wave" d="M16 8q4 4 0 8m3-11q7 7 0 14"/><path class="off-wave" d="m16 10 5 5m0-5-5 5"/>',
  dice: '<g transform="rotate(16 12 12)"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path stroke-width="3.1" d="M8 8h.01M12 12h.01m4 4h.01"/></g>',
  user: '<circle cx="12" cy="7.5" r="4"/><path d="M4.5 21v-1.5a7.5 6 0 0 1 15 0V21"/>',
  friends:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7m1.5 3q4 1 4 5.5"/>',
  join:'<path d="M14 4h5q2 0 2 2v12q0 2-2 2h-5M3 12h12m-5-5 5 5-5 5"/>',
  left:'<path fill="currentColor" stroke-width="3" d="M16 3 5 12l11 9-2-9z"/>',
  right:'<path fill="currentColor" stroke-width="3" d="m8 3 11 9-11 9 2-9z"/>',
  rotate:'<path d="M4 10c4-3 17-2.5 17 2s-14 5-18 1m4 0-4-1-1 4"/>',
  switch:'<path d="M4 8h15l-4-4M20 16H5l4 4"/>',
  dive:'<path fill="currentColor" stroke-width="1" d="M5 5.5Q5 2 8 3.8l12 6.4q3 1.8 0 3.6L8 20.2q-3 1.8-3-1.7Z"/>',
  trophy:'<path d="M6 4h12v5a6 6 0 0 1-12 0zM6 6H2q0 6 5 6m11-6h4q0 6-5 6m-5 3v5m-4 1h8"/>',
  coin:'<circle cx="12" cy="13" r="10" fill="#ef7711" stroke="#713700"/><circle cx="12" cy="11" r="9.5" fill="#ffab08" stroke="#ffe859" stroke-width="2.5"/><path d="m12 4 5 7-5 7-5-7z" fill="#ffe732" stroke="#fff7ab" stroke-width=".9"/><path d="M4.8 6.5 7 4.4" stroke="white"/>',
};
const icon = (name: keyof typeof paths) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
const mark = `<svg viewBox="0 0 60 46" aria-hidden="true" fill="currentColor">
  <g transform="rotate(-12 30 25)">
    <path d="M16 24C27 10 47 10 58 25 45 43 27 41 16 29L2 38l4-12-4-12Z"/>
    <path d="M23 19Q24 13 20 9q11 0 16 6M29 34l-4 9q10-1 14-7"/>
    <circle cx="46" cy="24" r="3.3" fill="#07346f"/>
    <path d="M18 26q12-9 22-8-12 3-22 8" fill="#fff9c4"/>
  </g>
  <circle cx="50" cy="6" r="3.3" fill="#fff"/><circle cx="40" cy="2" r="1.7" fill="#8cf3ff"/>
</svg>`;

// The small particles and groups of bubbles float independently of the WebGL portrait.
const bubbles = Array.from({length:28}, (_,i) => {
  const size = i % 4 ? 2 + i%3 : 10 + i%9;
  return `<i style="left:${(i*29+5)%99}%;--size:${size}px;animation-delay:-${i*3.7}s;animation-duration:${11+(i*3)%13}s"></i>`;
}).join('');

export const playLabel = `${icon('dive')}<span>開始遊戲</span>`;
export function lagoonMarkup(notice: string): string {
  const modeUrl = new URL(location.href);
  if (solo) modeUrl.searchParams.delete('solo');
  else modeUrl.searchParams.set('solo','1');
  const modeLink = standalone ? '' :
    `<a id="mode-link" href="?${modeUrl.searchParams}">${solo ? '返回多人海域' : '切換單人模式'}</a>`;
  return `
  <div class="lagoon-water" aria-hidden="true">${bubbles}</div>
  <header class="topbar">
    <div class="brand" aria-hidden="true">${mark}<span>你是一條魚</span></div>
    <nav aria-label="遊戲選單">
      <span class="wallet" title="可用金幣">${icon('coin')}<b id="landing-coins">—</b></span>
      <button class="nav-button" id="catalog-button" aria-label="海洋圖鑑" aria-haspopup="dialog" aria-controls="catalog-dialog" title="海洋圖鑑（B）">${icon('book')}<span>海洋圖鑑</span></button>
      <button class="nav-button" id="help-button" aria-label="怎麼玩" title="怎麼玩">${icon('help')}<span>怎麼玩</span></button>
      <button class="nav-button round" id="settings-button" aria-label="連線設定" title="連線設定" ${solo?'hidden':''}>${icon('adjust')}</button>
      ${solo ? `<button class="nav-button round" id="pause-button" aria-label="暫停遊戲" title="暫停遊戲（P）" aria-haspopup="dialog">${icon('pause')}</button>` : ''}
      <button class="sound-button round" id="sound" aria-label="開啟音效" title="開啟音效">${icon('sound')}</button>
    </nav>
  </header>
  <main id="landing">
    <div class="launch">
      <section class="welcome">
        <h1 aria-label="你是一條魚 · You Are a Fish"></h1>
      </section>
      <section class="showcase" aria-label="選擇魚種與外觀">
        <div id="preview-stage" title="拖曳旋轉小魚">
          <span class="turn-tip" aria-hidden="true">${icon('rotate')}拖曳旋轉</span>
          <button id="prev-fish" type="button" aria-label="上一種已解鎖的魚">${icon('left')}</button>
          <button id="next-fish" type="button" aria-label="下一種已解鎖的魚">${icon('right')}</button>
        </div>
        <div class="fish-custom">
          <button id="choose-fish" type="button" aria-haspopup="dialog" aria-controls="fish-selection-dialog" title="選擇或解鎖魚種"><b id="selected-fish-name" aria-live="polite">海鱸</b><span>${icon('switch')}選擇魚種</span></button>
          <div id="colors" role="group" aria-label="選擇魚的顏色"></div>
        </div>
      </section>
      <form id="join-form">
        <div class="nickname">${icon('user')}<input id="player-name" maxlength="16" placeholder="輸入你的暱稱" autocomplete="nickname" aria-label="小魚的名字"/>
          <button type="button" id="roll-name" title="隨機取名" aria-label="隨機取名">${icon('dice')}</button>
        </div>
        <button type="submit" class="primary-button" id="play-button" disabled>${playLabel}</button>
        <div class="play-together" ${solo?'hidden':''}>
          <button type="button" id="create-room" disabled>${icon('friends')}建立好友海域</button>
          <button type="button" id="join-room" disabled>${icon('join')}邀請碼加入</button>
        </div>
        <div id="profile-status" role="status"><span id="profile-status-text">正在讀取海洋紀錄…</span><button type="button" id="profile-retry" hidden>重新讀取</button></div>
        <p id="connection-error" class="error" role="alert"></p>
        ${notice}
      </form>
    </div>
    <footer class="logbook">
      <div class="records">
        <span>${icon('trophy')}最佳成長 <b id="best-score"></b></span>
        <span>${icon('book')}已發現 <b id="species-count">—</b></span>
      </div>
      <div class="sea-status"><span id="population" aria-live="polite"></span>${modeLink}</div>
    </footer>
  </main>`;
}

const names = ['浪花', '泡泡', '海鹽', '珊瑚', '星光', '熱帶', '深海', '檸檬', '飛天', '迷路的'];
const tails = ['布丁', '阿福', '小霸王', '丸子', '船長', '麻糬', '小旋風', '豆花', '勇者', '大隊長'];

export function bindLagoon(client: () => ProfileClient): void {
  const name = document.querySelector<HTMLInputElement>('#player-name')!;
  document.getElementById('roll-name')!.onclick = () => {
    const pick = (items: string[]) => items[Math.floor(Math.random()*items.length)];
    const candidate = pick(names) + pick(tails);
    name.value = candidate === name.value ? candidate + '二世' : candidate;
  };
  function cycle(step: number) {
    const current = client(), state = current.getState();
    const choices = PLAYABLE_FISH.filter(f => state.profile?.unlockedSpecies.includes(f.id));
    if (choices.length > 1) {
      const index = choices.findIndex(f => f.id === state.selected);
      current.select(choices[(index + choices.length + step) % choices.length].id);
    }
  }
  document.getElementById('prev-fish')!.onclick = () => cycle(-1);
  document.getElementById('next-fish')!.onclick = () => cycle(1);
  if (!solo) {
    const refresh = () => {
      if (!document.hidden && !document.getElementById('landing')!.hidden) void client().refreshPopulation();
    };
    setInterval(refresh,30000);
    document.addEventListener('visibilitychange',refresh);
  }
}

export function updateLagoon(client: ProfileClient, connecting: boolean) {
  const {status, profile, busySpecies, population, storageWarning} = client.getState();
  const ready = status === 'ready';
  const count = document.getElementById('population')!;
  count.textContent = solo ? (storageWarning ? '單人模式 · 本次紀錄無法保存' : '單人模式 · 進度存在此瀏覽器')
    : !ready ? (status === 'error' ? '尚未連線' : '連線中…')
    : population === undefined ? '多人海域' : `${population} 人在線`;
  count.classList.toggle('connected',ready);
  document.getElementById('best-score')!.textContent = String(readBest().food);
  document.getElementById('species-count')!.textContent = ready ? `${profile?.discoveredSpecies?.length ?? 0} / ${SPECIES.length}` : '—';
  document.getElementById('profile-status')!.hidden = ready && !busySpecies;
  for (const id of ['prev-fish','next-fish']) {
    (document.getElementById(id) as HTMLButtonElement).disabled = connecting || !ready || !!busySpecies || (profile?.unlockedSpecies.length ?? 0) < 2;
  }
}
