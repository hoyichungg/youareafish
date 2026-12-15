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
  left:'<path stroke-width="2.6" d="m15 6-6 6 6 6"/>',
  right:'<path stroke-width="2.6" d="m9 6 6 6-6 6"/>',
  switch:'<path d="M4 8h15l-4-4M20 16H5l4 4"/>',
  dive:'<path fill="currentColor" stroke-width="1" d="M5 5.5Q5 2 8 3.8l12 6.4q3 1.8 0 3.6L8 20.2q-3 1.8-3-1.7Z"/>',
  trophy:'<path d="M6 4h12v5a6 6 0 0 1-12 0zM6 6H2q0 6 5 6m11-6h4q0 6-5 6m-5 3v5m-4 1h8"/>',
  coin:'<circle cx="12" cy="12" r="10" fill="#ffb423" stroke="#ffda62"/><path d="m12 5 5 7-5 7-5-7z" fill="#ffeb90" stroke="none"/>',
};
const icon = (name: keyof typeof paths) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
const mark = `<svg viewBox="0 0 64 50" aria-hidden="true" fill="currentColor">
  <path d="M0 37C23 32 23 11 49 3c-6 8-7 18-3 27Q30 26 0 37Zm4 5c25-11 43-12 58-8L33 46l6-7Z"/>
  <path fill="#06131e" d="M26 27q6-12 16-17l-4 8Z"/>
</svg>`;

// Sparse bathymetric contours sit behind the transparent menu canvas.
const contours = `<svg aria-hidden="true" viewBox="0 0 1600 950" preserveAspectRatio="xMidYMid slice">
  ${Array.from({length:18}, (_,i) => `<path transform="translate(${i*17} ${-i*11})"
    d="M-530 380Q-160 270 -180 610T90 1010Q340 1000 220 1320
       M1170 1280Q970 800 1210 820T1430 610Q1410 430 1750 465"/>`).join('')}
</svg>`;

const dial = `<svg class="preview-dial" aria-hidden="true" viewBox="-210 -210 420 420" fill="none" stroke="currentColor">
  <circle r="174" opacity=".17"/>
  <circle r="191" stroke-dasharray="1 9" stroke-width="6" opacity=".4"/>
  <circle r="191" stroke-dasharray="2 98" stroke-width="12" opacity=".56"/>
  <circle r="203" stroke-dasharray="76 164 54 344" transform="rotate(-64)" opacity=".6"/>
  <circle r="151" stroke-dasharray="125 350" transform="rotate(-117)" stroke-width="2" opacity=".45"/>
  <path d="m-5-177 5 7 5-7zM-5 177l5-7 5 7z" fill="currentColor" stroke="none"/>
</svg>`;

export const playLabel = `${icon('dive')}<span>潛入海裡</span>`;
export function lagoonMarkup(notice: string): string {
  const modeUrl = new URL(location.href);
  if (solo) modeUrl.searchParams.delete('solo');
  else modeUrl.searchParams.set('solo','1');
  const modeLink = standalone ? '' :
    `<a id="mode-link" href="?${modeUrl.searchParams}">${solo ? '返回多人海域' : '切換單人模式'}</a>`;
  return `
  <div class="lagoon-water" aria-hidden="true">${contours}${Array.from({length:36},(_,i)=>
    `<i style="left:${(i*29+5)%99}%;--size:${1+(i*11)%3}px;animation-delay:-${i*3.7}s;animation-duration:${11+(i*3)%13}s"></i>`).join('')}</div>
  <header class="topbar">
    <a class="brand" href="#" aria-label="你是一條魚，返回首頁">${mark}<span>YOU ARE<br><b>A FISH</b></span></a>
    <nav aria-label="遊戲選單">
      <span class="wallet" title="可用金幣">${icon('coin')}<b id="landing-coins">—</b></span>
      <button class="nav-button" id="catalog-button" aria-label="海洋圖鑑" aria-haspopup="dialog" aria-controls="catalog-dialog" title="海洋圖鑑（B）">${icon('book')}<span>圖鑑</span></button>
      <button class="nav-button" id="help-button" aria-label="怎麼玩" title="怎麼玩">${icon('help')}<span>怎麼玩</span></button>
      <button class="nav-button round" id="settings-button" aria-label="連線設定" title="連線設定" ${solo?'hidden':''}>${icon('adjust')}</button>
      ${solo ? `<button class="nav-button round" id="pause-button" aria-label="暫停遊戲" title="暫停遊戲（P）" aria-haspopup="dialog">${icon('pause')}</button>` : ''}
      <button class="sound-button round" id="sound" aria-label="開啟音效" title="開啟音效">${icon('sound')}</button>
    </nav>
  </header>
  <main id="landing">
    <div class="launch">
      <section class="welcome">
        <div class="ocean-label" aria-hidden="true">OCEAN SURVIVAL</div>
        <h1 aria-label="你是一條魚"><span>你是</span><span>一條魚</span></h1>
        <p>從小魚出發，躲開天敵，捕食成長。</p>
      </section>
      <section class="showcase" aria-label="選擇魚種與外觀">
        <div id="preview-stage" title="拖曳旋轉小魚">
          ${dial}
          <button id="prev-fish" type="button" aria-label="上一種已解鎖的魚">${icon('left')}</button>
          <button id="next-fish" type="button" aria-label="下一種已解鎖的魚">${icon('right')}</button>
        </div>
        <div class="fish-custom">
          <button id="choose-fish" type="button" aria-haspopup="dialog" title="選擇或解鎖魚種"><b id="selected-fish-name">海鱸</b><span>${icon('switch')}選擇魚種</span></button>
          <div id="colors" role="group" aria-label="選擇魚的顏色"></div>
        </div>
      </section>
      <form id="join-form">
        <div class="nickname">${icon('user')}<input id="player-name" maxlength="16" placeholder="輸入暱稱" autocomplete="nickname" aria-label="小魚的名字"/>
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
        <div class="sea-status"><span id="population" aria-live="polite"></span>${modeLink}</div>
      </form>
    </div>
    <footer class="logbook"><span>${icon('trophy')}最佳成長 <b id="best-score"></b></span><span>${icon('book')}已發現 <b id="species-count">—</b></span></footer>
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
