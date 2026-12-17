import './style.css';
import './playtest-notice.css';
import { OceanRenderer } from './renderer';
import { SwimControls } from './swim-controls';
import { surfaceAbility } from './surface-abilities';
import { HuntAssist, type HuntView } from './hunt-assist';
import { feedingMarkup, FeedingFeedback } from './feeding-feedback';
import { combatMarkup, CombatFeedback } from './combat-feedback';
import { challengesMarkup, challengeSummaryMarkup, ChallengesHud } from './challenges';
import { AdaptationPicker } from './adaptations';
import { canChooseAdaptation, getAdaptation } from '../shared/adaptations';
import { KaijuHud } from './kaiju-hud';
import { KaijuControls } from './kaiju-controls';
import { getPlayerMaxHp } from '../shared/kaiju';
import { MobileControls } from './mobile-controls';
import { MOBILE_CONTROLS_QUERY, mobileControlInstruction } from './control-instructions';
import { ProfileClient, type ProfileState } from './profile-client';
import { FishSelection, fishSelectionDialogMarkup } from './fish-selection';
import { MarineCatalog, marineCatalogMarkup } from './marine-catalog';
import { CatalogPreview } from './catalog-preview';
import { catalogShortcut } from './catalog-shortcut';
import { getPlayableFish } from '../shared/playable-fish';
import { OceanAudio } from './audio';
import { remember, saved, saveRun } from './progress';
import { PALETTE, STAGES, FISHING_CAUGHT_ANIMATION_SECONDS, SEAGULL_CARRY_ANIMATION_SECONDS, NET_CAUGHT_ANIMATION_SECONDS, type ClientMessage, type Player, type RoomSnapshot, type ServerMessage } from '../shared/types';

import { depthToMeters, getSpecies } from '../shared/ecology';
import { explorationMarkup, ExplorationHud } from './exploration';
import './mobile.css';
import { bindLagoon, lagoonMarkup, playLabel, updateLagoon } from './lagoon';
import { singlePlayer } from './game-mode';
import './tide.css';

const solo = singlePlayer ? await import('./solo') : null;
let soloSession: import('./solo').SoloSession | null = null;
document.body.classList.toggle('solo', !!solo);

const fishIcon = `<svg viewBox="0 0 40 28" fill="none" aria-hidden="true"><path d="M29 14c-5-10-18-10-25 0 7 10 20 10 25 0Zm0 0 8-8v16l-8-8Z" fill="currentColor"/><circle cx="11" cy="12" r="1.7" fill="#092b32"/></svg>`;
const arrow = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const publicPlaytestNotice = !solo && import.meta.env.VITE_PUBLIC_PLAYTEST === 'true'
  ? '<p class="playtest-notice"><strong>免費試玩海域</strong>閒置後可能休眠；服務重啟／更新時金幣、解鎖與圖鑑會重置。</p>'
  : '';
document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <canvas id="ocean" aria-label="海洋遊戲場景" tabindex="0"></canvas>
  ${lagoonMarkup(publicPlaytestNotice)}
  <section id="hud" hidden aria-label="遊戲資訊"><div class="player-card glass"><div class="player-top"><span class="player-avatar">${fishIcon}</span><div><b id="hud-name"></b><span id="hud-stage"></span></div><span id="hud-level">01</span></div><div class="health-row"><b>生命 <span id="health-value">100 / 100</span></b><small id="food-count"></small></div><div id="health-meter" class="health-track" role="progressbar" aria-label="生命值" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"><i id="health-bar"></i></div><div id="poison-status" hidden role="status"></div><div class="progress-track"><i id="growth-bar"></i></div><div class="progress-label"><span>成長進度</span><span id="growth-label"></span></div><div class="player-wallet"><span>本局 <b id="hud-run-coins">+0 ◈</b></span><span>金幣 <b id="hud-coins">—</b></span><small id="hud-lifetime-xp">累積經驗 —</small></div></div>
    <div class="event-card glass" id="ocean-event"><span class="event-dot"></span><div><b id="event-title">寧靜海域</b><small id="event-description"></small></div><span id="event-time"></span></div>
    <button id="mobile-info-toggle" type="button" aria-expanded="false" aria-controls="mobile-details">海域資訊</button>
    <button id="mobile-details-shade" type="button" aria-label="收起海域資訊" tabindex="-1" hidden></button>
    <div id="mobile-details" aria-label="海域與本命進度"><button id="mobile-info-close" type="button">收起資訊，繼續游動 ↓</button><p class="mobile-panel-note">海洋仍會繼續運作，留意附近的危險。</p>
    <div class="room-card glass"><div class="room-top"><span id="connection-status"><i class="status-dot"></i>已連線</span><button id="leave-button" title="離開海域">離開 ↗</button></div><button id="copy-room" title="複製海域邀請碼"><small>海域邀請碼</small><b id="room-code">—</b><span>⧉</span></button><div class="ranking-title"><span>成長排行</span><b id="player-count">1 / 12</b></div><ol id="leaderboard"></ol></div>
    ${challengesMarkup}
    ${explorationMarkup}
    </div>
    ${feedingMarkup}
    ${combatMarkup}
    <div class="bottom-hud"><div class="survival-time"><small>本次存活</small><b id="survival-time">00:00</b></div><div class="boost-meter" id="boost-meter"><div><b id="boost-label" aria-live="polite">加速游動</b><span><kbd>SPACE</kbd> / <kbd>SHIFT</kbd></span></div><div class="stamina-track"><i id="stamina-bar"></i></div></div><div class="control-tip">
      <span><kbd>W</kbd> 前進　<span class="fish-only"><kbd>S</kbd> 慢退　</span><kbd>A</kbd><kbd>D</kbd> 轉向</span>
      <span class="fish-only">長按 <kbd>F</kbd> 追咬／收肉</span>
      <span class="kaiju-only"><kbd>F</kbd> 揮擊　<kbd>E</kbd> 原子吐息</span>
    </div><div class="depth-control"><small id="depth-label">目前深度</small><b id="swim-depth">26.0 m</b></div></div>
    <div id="surface-status" hidden role="status"><span class="surface-status-icon">↟</span><div><b id="surface-status-title"></b><small id="surface-status-description"></small></div><strong id="surface-status-value"></strong></div>
    <div id="fishing-panel" class="glass" hidden aria-label="魚鉤拉扯狀態"><div class="fishing-heading"><span class="fishing-icon">⌁</span><div><small id="fishing-mode-caption">HOOKED / 咬鉤了</small><h2 id="fishing-phase-title">漁夫正在收線</h2></div><b id="fishing-phase-time"></b></div><p id="fishing-advice"></p><div id="fishing-hook-details"><div class="fishing-meter-label"><span>魚線張力</span><b id="line-tension-value">0%</b></div><div class="fishing-track"><i id="line-tension-bar"></i></div><div class="fishing-meter-label"><span>魚線磨損 <small>100% 拉斷</small></span><b id="line-strain-value">0%</b></div><div class="fishing-track strain-track"><i id="line-strain-bar"></i></div><div class="fishing-distance"><span>被拉到水面就會被釣走</span><b id="fishing-depth"></b></div><button id="fishing-pull" aria-label="按住沿魚頭方向衝刺反拉"><span>按住衝刺反拉</span><kbd>SPACE</kbd></button><small class="fishing-steering-tip">拖曳低頭、遠離魚線，鬆線時衝刺最有效</small></div><div id="net-capture-details" hidden><div class="net-capture-depth"><span>距離水面</span><b id="net-capture-depth">—</b></div><p>轉身仍可觀察四周；收緊後無法游出網袋。</p></div></div>
    <div id="fishing-vignette"></div>
    <div id="seagull-panel" class="glass" hidden aria-label="海鷗掙扎狀態"><div class="seagull-heading"><span aria-hidden="true">↟</span><div><small>還有機會逃回海裡</small><h2>被海鷗叼住了！</h2></div><b id="seagull-time"></b></div><p id="seagull-advice" role="status"></p><div class="fishing-meter-label"><span>掙脫進度 <small>100% 鬆爪</small></span><b id="seagull-progress-value">0%</b></div><div class="fishing-track" role="progressbar" aria-label="掙脫進度" aria-valuemin="0" aria-valuemax="100" id="seagull-progress"><i id="seagull-progress-bar"></i></div><div class="fishing-meter-label"><span>體力 <small>放開可恢復</small></span><b id="seagull-stamina-value"></b></div><div class="fishing-track seagull-stamina-track"><i id="seagull-stamina-bar"></i></div><button id="seagull-struggle" aria-label="按住掙扎，放開恢復體力"><span>按住掙扎</span><kbd>SPACE / SHIFT</kbd></button></div>
    <div id="toast" role="status"></div>
    <div id="touch-controls" aria-label="觸控操作"><button id="touch-move" type="button" aria-label="游動搖桿：上推前進，下拉慢退，左右轉向，放開停止"><i class="touch-stick-knob" aria-hidden="true"></i><span class="touch-stick-label">推動游動</span></button><div class="touch-actions"><button id="touch-bite" type="button" aria-label="點一下自動追咬，再點取消" aria-pressed="false">⌁<span>追咬</span></button><button id="touch-boost" type="button" aria-label="按住加速">↑<span>衝刺</span></button></div><p id="touch-look-tip">左手游動 · 右側拖曳抬頭／下潛</p></div>
  </section>
  ${marineCatalogMarkup}
  ${fishSelectionDialogMarkup}
  <dialog id="settings-dialog"><button class="close-dialog" aria-label="關閉">×</button><span class="dialog-eyebrow">FIND YOUR OCEAN</span><h2>連到同一片海</h2><p class="dialog-intro">與朋友填入相同的伺服器網址，再用邀請碼會合。留空使用目前的本機海域。</p><form id="settings-form"><label class="field-label" for="server-input">遊戲伺服器網址</label><input id="server-input" type="url" placeholder="wss://your-server.example/ws" autocomplete="off"/><p id="settings-error" class="error" role="alert"></p><p class="guide-note">變更連線設定會離開目前海域，回到首頁。網際網路連線請使用 wss:// 加密網址。</p><button type="submit" class="primary-button">儲存設定 ${arrow}</button></form></dialog>
  <dialog id="help-dialog"><button class="close-dialog" aria-label="關閉">×</button><span class="dialog-eyebrow">SURVIVAL GUIDE</span><h2>小魚的生存指南</h2><p class="dialog-intro">不用成為海裡最大的一條，先活過這一刻。</p><div class="guide-grid"><details open><summary><span>01</span>自由游動</summary><p>W／↑ 沿魚頭方向前進，S／↓ 慢慢後退；一起按會煞停。A/D／←→ 原地左右轉頭。按住滑鼠拖曳只調整朝向：往上抬頭、往下低頭；再按 W 才會游動。手機用左下搖桿：上推前進、下拉慢退、左右轉向，放開停止；右側海景拖曳只調整朝向，往上抬頭、往下低頭。</p></details><details><summary><span>02</span>吃飽就長大</summary><p>短按 F 或滑鼠左鍵咬一口；長按 F，或手機點一下「追咬」，會鎖定前方的活物、肉塊或已入水的鉤餌，幫你對準、靠近並減速咬住。鍵盤放開立即停；手機再點「停止追咬」取消，吃完也會自動停止。WASD、搖桿、方向鍵或手動拖曳會接管，想再追咬先放開 F 再按。打敗後繼續按住可吃原目標的肉，場上的肉也能直接按住 F 收取，吃完就停；毒肉不會自動追收。任何大小都能挑戰，大魚也可能反擊；選中鉤餌時會標明上鉤風險，咬下就會上鉤。</p></details><details><summary><span>03</span>吃掉人類，化身哥吉拉</summary><p>長大到能撞船後，從船底向上衝刺撞翻漁船，咬倒落水船員並吃下肉塊，就會突變成哥吉拉。軍方每 45 秒升級：船艦 → 直升機 → 坦克車 → 戰鬥機 → 潛水艇，之後持續增援直到你死亡。按 F／點手機「揮擊」攻擊近處目標；按 E／點「原子吐息」向面朝方向發射範圍攻擊，冷卻 8 秒。拖曳抬頭攻擊空中單位、低頭攻擊海中單位。砲火與巨獸攻擊會波及附近所有玩家，普通魚也要閃避！</p></details><details><summary><span>04</span>留點力氣逃命</summary><p>空白鍵／Shift 沿魚頭方向衝刺；耗盡後鬆開並恢復至少 20% 體力。朝水面衝刺能躍出海面。被海鷗叼住時有 8 秒掙扎：按住衝刺累積進度，放開恢復體力；滿 100% 就能掉回海裡！咬鉤後朝遠離魚線的方向游，收線時省力、鬆線時衝刺，磨損 100% 就能掙脫。</p></details><details><summary><span>05</span>有些東西別碰</summary><p>觀察漁夫拋投、網具入水與下沉的動作。下沉時離開網的外緣；開始收口後，向下穿過尚開的底口。網口收緊後會連魚帶網拉向水面。鯊魚靠近會咬傷；咬鉤後若被拖到水面，就會被釣走。章魚噴出的墨霧可干擾遠距追蹤，趁機拉開距離；近身仍會被咬傷。</p></details></div><p class="guide-note">任何體型都能往東側陸坡與裂谷下潛；深海的敵對生物會主動攻擊，小魚尤其危險。暴風使淺層水流增強，夜間會有生物上浮覓食。平常玩家不互相傷害；一旦有人突變，軍方砲火與巨獸攻擊會波及附近所有玩家。右側「海洋挑戰」會記錄本命的覓食、飲食多樣性與深潛往返，完成自動獲得金幣；重生後可再次挑戰。吃滿 3 餐無毒戰利品後，可在同一卡片選擇生存專長：省力尾鰭、銳利咬擊或高效消化。每條命只能選一種；選擇時海洋仍繼續運作，先找到安全位置。</p><button class="primary-button close-help">準備好出發了 ${arrow}</button></dialog>
  <dialog id="room-dialog"><button class="close-dialog" aria-label="關閉">×</button><span class="dialog-eyebrow">SWIM TOGETHER</span><h2>找到朋友的那片海</h2><p class="dialog-intro">輸入朋友分享的海域邀請碼。</p><form id="room-form"><label class="field-label" for="room-input">海域邀請碼</label><input id="room-input" maxlength="5" minlength="5" required placeholder="例如 CORAL" autocomplete="off"/><button class="primary-button" type="submit">加入好友 ${arrow}</button><p class="error" id="room-error" role="alert"></p></form></dialog>
  <dialog id="death-dialog"><span class="dialog-eyebrow">EVERY END IS A NEW TIDE</span><div class="end-fish">${fishIcon}</div><h2>這趟冒險，告一段落。</h2><p class="dialog-intro" id="death-reason"></p><div class="run-stats"><div><b id="end-time"></b><span>存活時間</span></div><div><b id="end-food"></b><span>成長點數</span></div><div><b id="end-best"></b><span>本機最佳成長</span></div></div><p id="end-kaiju" class="guide-note" hidden></p><div class="end-currency"><div><b id="end-run-coins">+0</b><small>本局金幣</small></div><div><b id="end-coins">—</b><small>可用金幣</small></div><div><b id="end-xp">—</b><small>累積經驗</small></div></div>${challengeSummaryMarkup}${publicPlaytestNotice}<button class="primary-button" id="respawn-button">再次出發 ${arrow}</button><button class="text-button" id="change-fish-after-death">換一種魚再出發</button><button class="text-button" id="home-button">回到海面</button></dialog>
  <dialog id="disconnect-dialog"><span class="dialog-eyebrow">CONNECTION LOST</span><h2>暫時迷失在洋流裡。</h2><p class="dialog-intro" id="disconnect-message">與海域的連線中斷了。重新加入將從新的小魚開始。</p><button class="primary-button" id="reconnect-button">重新加入 ${arrow}</button><button class="text-button" id="disconnect-home">回到海面</button></dialog>
`;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('ocean'), audio = new OceanAudio();
// Nearby prey and danger hints must remain visible while the information drawer is closed.
$('hud').append($('prey-hint'));
const compactLayout = window.matchMedia(MOBILE_CONTROLS_QUERY);
const depthMap = $<HTMLDetailsElement>('exploration-card');
// On phones the map is already inside a drawer. Keep its content visible there.
const resetMapLayout = () => { depthMap.open = compactLayout.matches; };
resetMapLayout();
compactLayout.addEventListener('change', resetMapLayout);
depthMap.addEventListener('keydown', event => {
  if (event.code === 'Space' || event.code === 'Enter' || event.code.startsWith('Arrow')) event.stopPropagation();
});
function createRenderer(): OceanRenderer {
  try { return new OceanRenderer(canvas); }
  catch (error) {
    document.body.innerHTML = '<main class="webgl-error"><h1>這片海需要 3D 加速。</h1><p>目前裝置無法啟動 WebGL。請開啟瀏覽器的圖形加速，或使用支援 WebGL 的瀏覽器重新開啟。</p><button onclick="location.reload()">重新嘗試</button></main>';
    throw error;
  }
}
const renderer = createRenderer();
const controls = new SwimControls();
const hunt = new HuntAssist();
const kaijuControls = new KaijuControls();
const kaijuHud = new KaijuHud($('hud'), requestAtomicBreath);
let huntView: HuntView = {phase:'idle'};
let lastSnapshotReceivedAt = -Infinity;
const exploration = new ExplorationHud();
const feeding = new FeedingFeedback();
const combat = new CombatFeedback();
const challenges = new ChallengesHud();
const adaptations = new AdaptationPicker((adaptation, runId) => {
  if (!active || (!soloSession && socket?.readyState !== WebSocket.OPEN)) { adaptations.reject(); return; }
  resetInput();
  send({ type: 'adapt', adaptation, runId });
  canvas.focus();
});
let lastHurtSound = -10;
let color: string = PALETTE.includes(saved('color') as typeof PALETTE[number]) ? saved('color') : PALETTE[0];
let socket: WebSocket | null = null, snapshot: RoomSnapshot | null = null, playerId: string | null = null;
let connecting = false, active = false, intentionalClose = false, ended = false, joinTimeout: ReturnType<typeof setTimeout> | undefined;
let recovering = false, ownsPrivateRoom = false;
let respawning = false, respawnTimeout: ReturnType<typeof setTimeout> | undefined;
let previousPlayer: Player | null = null, toastTimeout: ReturnType<typeof setTimeout> | undefined;
let lastJoin: Extract<ClientMessage, {type:'join'}> = { type:'join', name:'小魚', color, mode:'quick' };
let pointer: {x:number;y:number;id:number;originX:number;originY:number;touch:boolean;dragged:boolean} | null = null, touchBoost = false;
let mobileControls: MobileControls | undefined;
let mobileHunt = false;
let resettingInput = false;
const dialogs = () => Array.from(document.querySelectorAll('dialog')) as HTMLDialogElement[];
const anyDialog = () => dialogs().some(d => d.open) || document.body.classList.contains('mobile-details-open');
const showDialog = (id: string) => { setMobileDetails(false, false); resetInput(); $<HTMLDialogElement>(id).showModal(); };
const closeDialogs = () => dialogs().forEach(d => d.close());
function setMobileDetails(open: boolean, focus = true): void {
  open = open && compactLayout.matches && active;
  document.body.classList.toggle('mobile-details-open', open);
  $('mobile-info-toggle').setAttribute('aria-expanded', String(open));
  $('mobile-details-shade').hidden = !open;
  $('mobile-details').inert = compactLayout.matches && !open;
  if (open) resetInput();
  if (focus && active) (open ? $('mobile-info-close') : canvas).focus();
}
setMobileDetails(false, false);
compactLayout.addEventListener('change', () => { setMobileDetails(false); resetInput(); });
$('mobile-info-toggle').onclick = () => setMobileDetails(!document.body.classList.contains('mobile-details-open'));
$('mobile-info-close').onclick = () => setMobileDetails(false);
$('mobile-details-shade').onclick = () => setMobileDetails(false);
const catalogPreview = new CatalogPreview($('catalog-preview'));
const catalog = new MarineCatalog({
  beforeOpen: () => { setMobileDetails(false, false); resetInput(); }, isPlaying: () => active,
  onSelect: species => catalogPreview.show(species),
  onHidePreview: () => catalogPreview.hide(),
  onRetry: () => { void profileClient.load(); },
  onClose: () => { catalogPreview.hide(); resetInput(); if (active && !anyDialog()) canvas.focus(); },
});
function profileWebsocketUrl(): string {try{return websocketUrl();}catch{return saved('server')||new URLSearchParams(location.search).get('server')||'invalid';}}
let profileClient = solo ? solo.createSoloProfile() : new ProfileClient(profileWebsocketUrl());
bindLagoon(() => profileClient);
let discoveryProfile = '', knownDiscoveries = new Set<string>();
const selection = new FishSelection(profileClient, {
  beforeOpen:()=>resetInput(),
  onSelect:species=>renderer.setPreviewFish(species,color),
  onState:state=>{syncProfileControls();updateProfileDisplays(state);},
  onClose:(context,confirmed)=>{
    if(context==='death'&&active&&snapshot?.players.some(player=>player.id===playerId&&!player.alive)) {
      showDialog('death-dialog');if(confirmed)respawnSelected();
    }
  },
});
function profileReady(): boolean {const state=profileClient.getState();return state.status==='ready'&&!state.busySpecies&&!!state.token&&!!state.profile?.unlockedSpecies.includes(state.selected);}
function syncProfileControls(): void {
  updateLagoon(profileClient, connecting);
  const disabled=connecting||!profileReady();
  for(const id of ['play-button','create-room','join-room','respawn-button'])$<HTMLButtonElement>(id).disabled=disabled;
  $<HTMLButtonElement>('respawn-button').disabled=disabled||respawning;
  $<HTMLButtonElement>('choose-fish').disabled=connecting;
  $<HTMLButtonElement>('change-fish-after-death').disabled=connecting;
}
function updateProfileDisplays(state:Readonly<ProfileState>): void {
  const ready=state.status==='ready';
  const discoveries = ready ? state.profile?.discoveredSpecies ?? [] : [];
  catalog.setDiscoveryState({status:ready?'ready':state.status==='error'?'error':'loading',discoveredSpecies:discoveries,error:state.error});
  if (ready && state.profile) {
    const identity = `${state.serverId}:${state.profile.id}`;
    const found = identity === discoveryProfile ? discoveries.filter(id => !knownDiscoveries.has(id)) : [];
    discoveryProfile = identity; knownDiscoveries = new Set(discoveries);
    if (active && found.length) toast(`新發現：${found.slice(0, 2).map(id => getSpecies(id)?.name ?? '海洋生物').join('、')}${found.length > 2 ? `等 ${found.length} 種` : ''} · 圖鑑已更新`);
  } else { discoveryProfile = ''; knownDiscoveries.clear(); }
  for(const id of ['hud-coins','end-coins'])$(id).textContent=ready?String(state.profile?.coins??0):'—';
  $('hud-lifetime-xp').textContent=`累積經驗 ${ready?state.profile?.lifetimeXp??0:'—'}`;
  $('end-xp').textContent=ready?String(state.profile?.lifetimeXp??0):'—';
  $('respawn-button').textContent=respawning?'正在準備新的冒險…':`以${getPlayableFish(state.selected)?.name??'海鱸'}再次出發 ↗`;
}
function respawnSelected(): void {
  if(!profileReady()||respawning)return;
  resetInput();feeding.reset();combat.reset();
  respawning=true;syncProfileControls();updateProfileDisplays(profileClient.getState());
  clearTimeout(respawnTimeout);respawnTimeout=setTimeout(()=>{respawning=false;syncProfileControls();updateProfileDisplays(profileClient.getState());if(active)toast('重生尚未收到回應，請再試一次。');},6000);
  send({type:'respawn',species:profileClient.getState().selected});
}
if (solo) {
  $('connection-status').textContent = '單人海域';
  $('copy-room').hidden = true;
  $('app').insertAdjacentHTML('beforeend', `
    <dialog id="pause-dialog" aria-labelledby="pause-title">
      <span class="dialog-eyebrow">單人海域</span><h2 id="pause-title">遊戲已暫停</h2>
      <p class="dialog-intro">整片海域已暫停。按 P 或點「繼續游動」回到遊戲。</p>
      <button id="resume-button" class="primary-button" autofocus>繼續游動</button>
      <button id="pause-home">結束這一局，回到首頁</button>
    </dialog>`);
  const pause = $<HTMLDialogElement>('pause-dialog');
  const pauseGame = () => {
    if (!active || !soloSession || anyDialog() || !snapshot?.players.find(p => p.id === playerId)?.alive) return;
    showDialog('pause-dialog');
    soloSession.setPaused(true);
    audio.update(false, 0, false);
  };
  $('pause-button').onclick = pauseGame;
  $('pause-home').onclick = goHome;
  $('resume-button').onclick = () => pause.close();
  pause.addEventListener('close', () => {
    if (pause.open || !soloSession?.paused) return;
    soloSession.setPaused(false);
    canvas.focus();
  });
  window.addEventListener('keydown', event => {
    if (event.code !== 'KeyP' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || !active) return;
    if (pause.open) pause.close();
    else pauseGame();
  });
  $('help-dialog').querySelector('.dialog-intro')!.textContent = '按 P 或點上方暫停鍵，就可以讓整片單人海域停下來。';
  document.querySelector<HTMLElement>('.ranking-title > span')!.textContent = '本局成長';
}
void profileClient.load();

const timeText = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
const send = (message: ClientMessage) => {
  if (soloSession) soloSession.send(message);
  else if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};
function resetInput(player = snapshot?.players.find(p => p.id === playerId),preserveAirBite=false) {
  resettingInput = true;
  kaijuControls.reset();
  const capturedId = pointer?.id; pointer = null; touchBoost = false;
  mobileHunt = false; controls.clearBite('TouchBite'); mobileControls?.reset();
  if (capturedId !== undefined && canvas.hasPointerCapture(capturedId)) canvas.releasePointerCapture(capturedId);
  if(preserveAirBite)controls.enterAirborne(player?.angle??0,player?.pitch??0);else controls.reset(player?.angle ?? 0, player?.pitch ?? 0);
  clearHunt();
  $('touch-bite').classList.remove('held'); $('touch-bite').setAttribute('aria-pressed','false'); $('touch-bite').setAttribute('aria-label','點一下自動追咬，再點取消'); $('fishing-pull').classList.remove('held'); $('seagull-struggle').classList.remove('held');
  let input=controls.step(0);
  if(preserveAirBite&&player&&snapshot&&performance.now()-lastSnapshotReceivedAt<=350) {
    const result=hunt.update(player,snapshot,input,controls.getHuntIntent(),0);
    input=result.input;huntView=result.view;renderer.setHuntView(huntView);
  }
  resettingInput = false;
  send({ type:'input', input });
}
function clearHunt(phase: 'idle'|'manual'='idle'): void {
  hunt.reset();huntView={phase};renderer.setHuntView(huntView);
  $('touch-bite').querySelector('span')!.textContent='追咬';
}
function stopMobileHunt(): void {
  if (!mobileHunt) return;
  mobileHunt = false; controls.clearBite('TouchBite'); clearHunt();
  $('touch-bite').classList.remove('held');
  $('touch-bite').setAttribute('aria-pressed', 'false');
  $('touch-bite').setAttribute('aria-label', '點一下自動追咬，再點取消');
}
function sendCurrentInput(): void {
  if (!resettingInput) sendControlledInput(0);
}
function releaseBiteControl(code: string): void {
  const wasHeld=controls.getHuntIntent().held;controls.release(code);
  if(wasHeld&&!controls.getHuntIntent().held) {
    clearHunt();
    if(active&&!anyDialog()) {
      let input=controls.step(0,touchBoost);
      const player=snapshot?.players.find(candidate=>candidate.id===playerId);
      if(player&&!player.kaiju&&snapshot&&performance.now()-lastSnapshotReceivedAt<=350) {
        const result=hunt.update(player,snapshot,input,controls.getHuntIntent(),0);
        input=result.input;huntView=result.view;renderer.setHuntView(huntView);
        exploration.updateNearby(player,snapshot,huntView);
      }
      send({type:'input',input});
    }
  }
}
function takeManualControl(): void {
  if (mobileHunt) { stopMobileHunt(); sendCurrentInput(); }
  if(controls.getHuntIntent().cancelled&&huntView.phase!=='idle'&&huntView.phase!=='manual') {
    clearHunt('manual');
    if(active&&!anyDialog())send({type:'input',input:controls.step(0,touchBoost)});
  }
}
function toast(text: string) { $('toast').textContent = text; $('toast').classList.add('visible'); clearTimeout(toastTimeout); toastTimeout = setTimeout(() => $('toast').classList.remove('visible'), 3300); }
function drawColors() {
  $('colors').innerHTML = '';
  for (const [i, value] of PALETTE.entries()) {
    const button = document.createElement('button'); button.type = 'button'; button.className = `color-choice${color === value ? ' selected' : ''}`;
    button.style.setProperty('--fish-color', value); button.setAttribute('aria-label', ['日光金', '海沫綠', '珊瑚紫', '夕照粉', '浪花藍', '海草綠'][i]); button.setAttribute('aria-pressed', String(color === value));
    button.onclick = () => {
      color = value; remember('color', color);
      for (const choice of $('colors').children) {
        choice.classList.toggle('selected', choice === button);
        choice.setAttribute('aria-pressed', String(choice === button));
      }
      renderer.setPreviewFish(profileClient.getState().selected,color);
    }; $('colors').append(button);
  }
}
drawColors(); $<HTMLInputElement>('player-name').value = saved('name');
function setLoading(value: boolean) {
  connecting = value;
  syncProfileControls();
  $('play-button').innerHTML = value ? '<span class="spinner"></span><span>正在尋找你的海…</span>' : playLabel;
}
function websocketUrl(): string {
  const configured = saved('server') || new URLSearchParams(location.search).get('server') || import.meta.env.VITE_GAME_SERVER_URL;
  if (configured) { const u = new URL(configured); if (!['ws:', 'wss:'].includes(u.protocol)) throw new Error('伺服器網址需使用 ws:// 或 wss://。'); return u.href; }
  return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;
}
function join(mode: 'quick'|'create'|'join', room?: string) {
  if (connecting || (solo && mode !== 'quick')) return;
  const profile=profileClient.getState();
  if(!profileReady()) { $('connection-error').textContent='請先讀取海洋紀錄，再選擇已解鎖的魚種。'; return; }
  if (!recovering) ownsPrivateRoom = mode === 'create';
  closeDialogs(); $('connection-error').textContent = ''; setLoading(true); previousPlayer = null; ended = false; lastHurtSound = -10; exploration.reset(); resetMapLayout(); feeding.reset(); combat.reset(); challenges.reset(); adaptations.reset(); kaijuHud.reset(); resetInput();
  const name = $<HTMLInputElement>('player-name').value.trim() || '無名小魚'; remember('name', name);
  lastJoin = {type:'join',name,color,mode,room,profileToken:profile.token,species:profile.selected};
  const oldSocket = socket; socket = null; oldSocket?.close();
  intentionalClose = false;
  if (solo) {
    soloSession?.close();
    soloSession = new solo.SoloSession(profileClient,receive);
    soloSession.send(lastJoin);
    return;
  }
  try { socket = new WebSocket(websocketUrl()); } catch (e) { showJoinError(e instanceof Error ? e.message : '連線設定有誤。'); return; }
  const current = socket;
  joinTimeout = setTimeout(() => { if (connecting && socket === current) { showJoinError('海域沒有回應，請確認遊戲伺服器已啟動後重試。'); socket = null; current.close(); } }, 9000);
  current.onopen = () => { if(socket === current) send(lastJoin); };
  current.onmessage = event => {
    if (socket !== current) return;
    let message: ServerMessage; try { message = JSON.parse(event.data); } catch { return; }
    receive(message);
  };
  current.onclose = () => {
    if(socket !== current || intentionalClose) return;
    clearTimeout(joinTimeout); audio.update(false,0,false); adaptations.reset(); resetInput();
    if(connecting) showJoinError('暫時連不上這片海。請確認伺服器已啟動，再試一次。');
    else if(active) { active = false; closeDialogs(); showDialog('disconnect-dialog'); }
  };
  current.onerror = () => { /* Close event provides the actionable connection state. */ };
}
function receive(message:ServerMessage) {
    if(message.type === 'welcome') {
      clearTimeout(joinTimeout); setLoading(false); recovering = false; active = true; playerId = message.id; $('room-code').textContent = message.room;
      // The catalog can already be open while the join request is in flight.
      $('catalog-live-notice').hidden = false;
      $('landing').hidden = true; $('hud').hidden = false; document.body.classList.add('playing'); canvas.focus(); toast(compactLayout.matches?'左搖桿游動，右側拖曳調頭；點一下追咬，再點就停。':'長按 F 對準追咬或收肉，放開就停；W 游動、拖曳調頭。');
    } else if(message.type === 'profile') {
      profileClient.applyProfile(message.profile);
    } else if(message.type === 'snapshot') {
      snapshot = message.snapshot; lastSnapshotReceivedAt=performance.now(); const me = snapshot.players.find(p => p.id === playerId); if(me && (!previousPlayer || (!previousPlayer.alive && me.alive))) {respawning=false;clearTimeout(respawnTimeout);syncProfileControls();updateProfileDisplays(profileClient.getState());resetInput(me);} renderer.setState(snapshot, playerId); updateHud();
    } else if(message.type === 'error') {
      adaptations.reject();
      if(connecting) { if(recovering && ownsPrivateRoom && message.message.includes('找不到')) { socket?.close(); socket = null; setLoading(false); recovering = false; join('create'); toast('原海域已關閉，已為你建立新海域；請分享新的邀請碼。'); return; } showJoinError(message.message); socket?.close(); socket = null; } else {if(respawning){respawning=false;clearTimeout(respawnTimeout);syncProfileControls();updateProfileDisplays(profileClient.getState());}toast(message.message);}
    }
}
function showJoinError(message: string) { clearTimeout(joinTimeout); setLoading(false); $('connection-error').textContent = message; if(document.body.classList.contains('playing')) { closeDialogs(); $('disconnect-message').textContent = message; showDialog('disconnect-dialog'); } }
function goHome() {
  soloSession?.close(); soloSession = null;
  audio.update(false,0,false);
  clearTimeout(toastTimeout);
  $('toast').classList.remove('visible');
  if (!solo) void profileClient.refreshPopulation();
  setMobileDetails(false, false);
  respawning=false;clearTimeout(respawnTimeout);
  intentionalClose = true; recovering = false; ownsPrivateRoom = false; clearTimeout(joinTimeout); feeding.reset(); combat.reset(); challenges.reset(); adaptations.reset(); kaijuHud.reset(); resetInput(); socket?.close(); socket = null; active = false; snapshot = null; playerId = null; previousPlayer = null; ended = false;
  setLoading(false); closeDialogs(); renderer.setState(null,null); $('landing').hidden = false; $('hud').hidden = true; document.body.classList.remove('playing', 'hooked', 'fishing-urgent', 'surface-near', 'gull-carried', 'poisoned', 'netted'); exploration.reset(); resetMapLayout(); $('fishing-panel').hidden = true; $('seagull-panel').hidden = true; $('surface-status').hidden = true; $('connection-error').textContent = '';
}
function updateSeagullHud(player: Player) {
  const struggle = player.alive ? player.seagullStruggle : null;
  $('seagull-panel').hidden = !struggle;
  document.body.classList.toggle('gull-carried', !!struggle);
  if(struggle) {
    const progress = Math.round(Math.max(0, Math.min(100, struggle.progress)));
    const stamina = Math.round(Math.max(0, Math.min(100, player.stamina)));
    $('seagull-time').textContent = `${Math.max(0, struggle.remaining).toFixed(1)}s`;
    $('seagull-panel').classList.toggle('urgent', struggle.remaining < 3);
    $('seagull-panel').classList.toggle('exhausted', struggle.exhausted);
    $('seagull-advice').textContent = struggle.exhausted ? '沒力了！先放開，體力回到 20% 再掙扎。' : struggle.struggling ? '繼續扭動！留意體力，累了就放開喘口氣。' : '按住空白鍵／Shift 或下方按鈕，掙脫就能掉回海裡。';
    $('seagull-progress-value').textContent = `${progress}%`; $('seagull-progress-bar').style.width = `${progress}%`;
    $('seagull-progress').setAttribute('aria-valuenow', String(progress));
    $('seagull-stamina-value').textContent = `${stamina}%`; $('seagull-stamina-bar').style.width = `${stamina}%`;
    $('seagull-struggle').classList.toggle('held', struggle.struggling);
    $('seagull-struggle').querySelector('span')!.textContent = struggle.exhausted ? '先放開恢復體力' : struggle.struggling ? '正在掙扎！' : '按住掙扎';
  }
  if(struggle && !previousPlayer?.seagullStruggle) audio.note('gull');
  if(player.seagullEscape && player.seagullEscape.at !== previousPlayer?.seagullEscape?.at) {
    resetInput(); audio.note('escape'); toast('掙脫了！正在掉回海裡。');
  }
  if(player.airborneResult?.kind === 'landed' && player.airborneResult.at !== previousPlayer?.airborneResult?.at && player.seagullEscape) toast('安全落水，繼續活下去！');
}
function updateFishingHud(player: Player) {
  const fishing = player.alive ? player.fishing : null;
  const netLift=!player.alive&&player.netResult?.kind==='caught'&&!!snapshot&&snapshot.time-player.netResult.at<NET_CAUGHT_ANIMATION_SECONDS;
  const netted=!!(player.alive&&player.netCapture)||netLift;
  $('fishing-panel').hidden = !fishing&&!netted;
  $('fishing-panel').classList.toggle('net-mode',netted);
  $('fishing-panel').classList.toggle('slack',!netted&&fishing?.phase==='slack');
  $('fishing-panel').setAttribute('aria-label',netted?'被漁網捕獲的狀態':'魚鉤拉扯狀態');
  $('fishing-mode-caption').textContent=netted?'NETTED / 被漁網困住':'HOOKED / 咬鉤了';
  $('fishing-hook-details').hidden=netted;$('net-capture-details').hidden=!netted;
  document.body.classList.toggle('netted',netted);
  if(netted) {
    $('fishing-phase-title').textContent=netLift?'正在被撈出水面':'漁夫正在收網';
    $('fishing-phase-time').textContent=netLift?'已離水':'上升中';
    $('fishing-advice').textContent='網口已收緊，魚正被連同網袋拉向水面。';
    $('net-capture-depth').textContent=`${Math.max(0,depthToMeters(player.depth??0)).toFixed(1)} m`;
  }
  if(player.netCapture&&!previousPlayer?.netCapture)audio.note('hook');
  if(player.netResult?.kind==='released'&&player.netResult.at!==previousPlayer?.netResult?.at) {resetInput(player);toast('離開漁網了，可以繼續游動。');}
  document.body.classList.toggle('hooked', !!fishing);
  document.body.classList.toggle('fishing-urgent', !!fishing && (player.depth ?? 260) < 90);
  if(fishing) {
    const slack = fishing.phase === 'slack';
    $('fishing-panel').classList.toggle('slack', slack);
    $('fishing-phase-title').textContent = slack ? '魚線鬆了，現在反拉！' : '漁夫正在收線';
    $('fishing-phase-time').textContent = `${Math.max(0,fishing.phaseRemaining).toFixed(1)}s`;
    $('fishing-advice').textContent = slack ? '朝遠離魚線的方向衝刺，拉斷魚線！' : '先放開衝刺、恢復體力，準備下一次反拉。';
    const tension = Math.round(Math.max(0,Math.min(100,fishing.tension)));
    const strain = Math.round(Math.max(0,Math.min(100,fishing.strain)));
    $('line-tension-value').textContent = `${tension}%`; $('line-tension-bar').style.width = `${tension}%`;
    $('line-strain-value').textContent = `${strain}%`; $('line-strain-bar').style.width = `${strain}%`;
    $('fishing-depth').textContent = `剩 ${Math.max(0,depthToMeters(player.depth ?? 0)).toFixed(1)} m`;
  }
  if(player.fishing && !previousPlayer?.fishing) { audio.note('hook'); toast('咬鉤了！先低頭轉向，等鬆線時衝刺。'); }
  if(player.fishingResult?.kind === 'escaped' && (player.fishingResult.at !== previousPlayer?.fishingResult?.at || previousPlayer?.fishingResult?.kind !== 'escaped')) {
    audio.note('snap'); toast('啪！魚線斷了，你自由了。');
  }
  updateSurfaceStatus(player);
}
function updateSurfaceStatus(player:Player): void {
  const fishing=player.alive&&player.fishing;
  const carried=player.alive&&!!player.seagullStruggle;
  const airborne = player.alive && player.airborne;
  const fallingFromGull = airborne && !!player.seagullEscape;
  const birds=surfaceAbility(player,'bird'),boats=surfaceAbility(player,'boat');
  const rammedBoat=snapshot?.boats?.find(boat=>boat.rammedBy===player.id&&(boat.state==='rocking'||boat.state==='capsizing'||boat.state==='capsized'&&boat.age<1.1));
  const nearSurface = player.alive && !player.netCapture && !fishing && !airborne && !carried && (player.depth ?? 260) < 100;
  const showStatus = !player.netCapture&&!!(airborne || nearSurface);
  $('surface-status').hidden = !showStatus; document.body.classList.toggle('surface-near', showStatus);
  $('surface-status').classList.toggle('gull-danger', !!airborne && airborne.threatened);
  if(airborne) {
    $('surface-status-title').textContent = fallingFromGull ? '掙脫了，正在落海！' : airborne.threatened ? '海鷗發現你了！' : birds.unlocked?'空中捕食！':'躍出海面！';
    $('surface-status-description').textContent = fallingFromGull ? '等落回水裡，就能繼續游動。' : airborne.threatened ? '海鷗正在俯衝；被抓住時還能按住衝刺掙扎！' : birds.unlocked?'接近海鷗時按 F 咬擊；拖曳可調頭，飛行方向不會改變。':`${birds.label}；先留意海鷗，落水後再跳。`;
    $('surface-status-value').textContent = `${Math.max(0,-(player.depth ?? 0)/10).toFixed(1)}m`;
  } else if(nearSurface) {
    $('surface-status-title').textContent = rammedBoat?'撞中了，漁船正在翻覆！':'海面就在上方';
    $('surface-status-description').textContent = rammedBoat?'乘員落水後，按 F 咬擊，擊敗再靠近吃肉。':`${birds.unlocked?'抬頭衝刺躍出，F 捕鳥':birds.label} · ${boats.unlocked?'向船底衝刺可翻船':boats.label}`;
    $('surface-status-value').textContent = (player.leapCooldown ?? 0) > 0 ? `${player.leapCooldown!.toFixed(1)}s` : 'SPACE';
  }
  if (compactLayout.matches) {
    $('surface-status-description').textContent=mobileControlInstruction($('surface-status-description').textContent??'',true);
    if ($('surface-status-value').textContent==='SPACE') $('surface-status-value').textContent='衝刺';
  }
  if(player.airborne && !previousPlayer?.airborne && !fallingFromGull) audio.note('splash');
  if(player.airborne?.threatened && !previousPlayer?.airborne?.threatened) audio.note('gull');
  if(player.airborneResult?.kind === 'landed' && player.airborneResult.at !== previousPlayer?.airborneResult?.at) audio.note('splash');
}
function updateHud() {
  const player = snapshot?.players.find(p => p.id === playerId); if(!player || !snapshot) return;
  if(player.kaiju&&!previousPlayer?.kaiju) { resetInput(player); audio.note('grow'); toast('哥吉拉覺醒！軍方已出動，原子吐息也會波及其他玩家。'); }
  kaijuHud.update(player, snapshot);
  $('touch-look-tip').textContent = player.kaiju ? '左手游動 · 右側拖曳瞄準 · 吐息會波及其他玩家' : '左手游動 · 右側拖曳抬頭／下潛';
  if((previousPlayer?.alive&&!player.alive)||(player.fishing&&!previousPlayer?.fishing)||(player.netCapture&&!previousPlayer?.netCapture)||(player.seagullStruggle&&!previousPlayer?.seagullStruggle))resetInput(player);
  else if(player.airborne&&!previousPlayer?.airborne)resetInput(player,!player.seagullEscape);
  $('hud-name').textContent = player.name; $('hud-stage').textContent = player.kaiju ? '哥吉拉 · 巨獸突變' : `${getPlayableFish(player.species)?.name??'海鱸'} · ${STAGES[player.stage].name}`; $('hud-level').textContent = String(player.stage + 1).padStart(2,'0');
  document.documentElement.style.setProperty('--player-color', player.color);
  const maxHp = getPlayerMaxHp(player), hp=Math.max(0,Math.min(maxHp,player.hp));
  $('health-value').textContent = `${Math.ceil(hp)} / ${maxHp}`; $('health-bar').style.width=`${hp/maxHp*100}%`;
  $('health-meter').setAttribute('aria-valuenow',String(Math.round(hp))); $('health-meter').setAttribute('aria-valuemax',String(maxHp)); $('health-meter').classList.toggle('low',hp<maxHp*.3);
  $('food-count').textContent = `${player.food} 成長點數`;
  $('hud-run-coins').textContent=`+${player.runCoins??0} ◈`; $('end-run-coins').textContent=`+${player.runCoins??0}`;
  $('poison-status').hidden=!player.poison; document.body.classList.toggle('poisoned',!!player.poison);
  if(player.poison) $('poison-status').textContent=`中毒 · 每秒 −${player.poison.damagePerSecond} 生命 · ${Math.ceil(player.poison.remaining)}s`;
  if(player.poison&&!previousPlayer?.poison) toast('吃到有毒河魨了！毒素正在持續扣血。');
  const base = STAGES[player.stage].min, next = STAGES[player.stage + 1]?.min;
  $('growth-bar').style.width = `${next ? Math.min(100, (player.food-base)/(next-base)*100) : 100}%`;
  $('growth-label').textContent = player.kaiju ? '巨獸覺醒 · 持續生存直到死亡' : next ? `${player.food-base} / ${next-base}` : '已成為海洋傳說';
  $('stamina-bar').style.width = `${player.stamina}%`; $('stamina-bar').classList.toggle('low',player.stamina < 20);
  const boostExhausted=!!player.boostExhausted&&!player.fishing&&!player.netCapture&&!player.seagullStruggle;
  const boostText=boostExhausted?'鬆開衝刺並恢復體力':'加速游動';
  if($('boost-label').textContent!==boostText)$('boost-label').textContent=boostText;
  $('boost-meter').classList.toggle('exhausted',boostExhausted);$('touch-boost').classList.toggle('exhausted',boostExhausted);
  $('touch-boost').querySelector('span')!.textContent=boostExhausted?'先鬆開':player.seagullStruggle?'掙扎':player.fishing?'反拉':'衝刺';
  $('touch-boost').setAttribute('aria-label',boostExhausted?'鬆開衝刺並恢復體力':player.seagullStruggle?'按住掙扎，放開恢復體力':player.fishing?'按住衝刺反拉':'按住加速');
  $('survival-time').textContent = timeText(player.survived); $('depth-label').textContent = player.airborne || player.seagullStruggle ? '離水高度' : (player.depth ?? 260) < 100 ? '靠近海面' : '目前深度'; $('swim-depth').textContent = `${Math.abs(depthToMeters(player.depth ?? 260)).toFixed(1)} m`; const weather = snapshot.weather;
  const displayedEvent = snapshot.event.kind === 'calm' && weather?.kind === 'storm'
    ? { title: '暴風海域', description: '水面風浪強烈，往較深處游可避開強流。', remaining: weather.remaining }
    : snapshot.event.kind === 'calm' && weather?.kind === 'overcast' && weather.remaining <= 12
      ? { title: '暴風將至', description: '烏雲正在聚集，準備往較深處避開風浪。', remaining: weather.remaining }
      : snapshot.event;
  $('ocean-event').hidden=snapshot.event.kind==='fishing'||!!snapshot.emergency;
  $('event-title').textContent = displayedEvent.title;
  $('event-description').textContent = displayedEvent.description;
  $('event-time').textContent = `${Math.ceil(displayedEvent.remaining)}s`;
  audio.update(player.alive, player.depth ?? 260, player.boosting);
  exploration.update(player, snapshot, huntView);
  challenges.update(player);
  adaptations.update(player);
  const adaptationReady = canChooseAdaptation(player);
  $('mobile-info-toggle').classList.toggle('ready', adaptationReady);
  $('mobile-info-toggle').textContent = adaptationReady ? '選擇專長 ✦' : '海域資訊';
  if (compactLayout.matches && adaptationReady && previousPlayer && !canChooseAdaptation(previousPlayer)) toast('三餐完成！點右上「選擇專長」，挑選這條命的能力。');
  if (player.alive && player.adaptation && !previousPlayer?.adaptation && previousPlayer?.challenges?.runId === player.challenges?.runId) {
    const chosen = getAdaptation(player.adaptation);
    if (chosen) { audio.note('grow'); toast(`生存專長：${chosen.title} · 這條命持續生效`); }
  }
  feeding.update(player, snapshot);
  combat.update(player, snapshot);
  if((huntView.phase==='approaching'||huntView.phase==='collecting')&&player.lastAttack?.kind==='miss')$('combat-feedback').hidden=true;
  updateSeagullHud(player);
  updateFishingHud(player);
  $('player-count').textContent = solo ? '單人' : `${snapshot.players.length} / 12`;
  const ranking = [...snapshot.players].sort((a,b)=>b.food-a.food).slice(0,5);
  const leaderboardKey=JSON.stringify(ranking.map(p=>[p.id,p.name,p.food,p.alive]));
  if ($('leaderboard').dataset.ranking !== leaderboardKey) {
    $('leaderboard').dataset.ranking=leaderboardKey;
    $('leaderboard').replaceChildren(...ranking.map((p,i) => { const li = document.createElement('li'); if(p.id === playerId) li.classList.add('self'); const index = document.createElement('span'); index.textContent = String(i+1).padStart(2,'0'); const name = document.createElement('b'); name.textContent = p.name + (p.id === playerId ? '（你）' : '') + (!p.alive ? ' · 休息中' : ''); const score = document.createElement('small'); score.textContent = `${p.food}`; li.append(index,name,score); return li; }));
  }
  if(previousPlayer) { if(player.food > previousPlayer.food) audio.note('eat'); if(player.hp < previousPlayer.hp - 1 && snapshot.time-lastHurtSound>.4) { lastHurtSound=snapshot.time; audio.note('hurt'); document.body.classList.add('hurt'); setTimeout(()=>document.body.classList.remove('hurt'),350); } if(player.stage > previousPlayer.stage) { audio.note('grow'); toast(`長大了！${STAGES[player.stage].name} · 體型與咬擊力量提升`); } }
  const captureAnimation = (player.netResult?.kind==='caught'&&snapshot.time-player.netResult.at<NET_CAUGHT_ANIMATION_SECONDS) || (player.fishingResult?.kind === 'caught' && snapshot.time - player.fishingResult.at < FISHING_CAUGHT_ANIMATION_SECONDS) || (player.airborneResult?.kind === 'seagull' && snapshot.time - player.airborneResult.at < SEAGULL_CARRY_ANIMATION_SECONDS);
  if(!player.alive && !ended && !captureAnimation) { ended = true; resetInput(); const best = saveRun(player.food,player.survived); $('death-reason').textContent = player.deathReason || '大海記得你的冒險，再試一次吧。'; $('end-time').textContent = timeText(player.survived); $('end-food').textContent = `${player.food}`; $('end-kaiju').hidden = !player.kaiju; if(player.kaiju) $('end-kaiju').textContent = `巨獸生存 ${timeText(player.survived - (player.kaiju.startedAt - player.joinedAt))} · 擊毀軍備 ${player.kaiju.kills}`; $('end-best').textContent = `${best.food}`; closeDialogs(); showDialog('death-dialog'); }
  if(player.alive && ended) { ended = false; closeDialogs(); canvas.focus(); toast('新的小魚，新的冒險。'); }
  previousPlayer = {...player};
}
$('join-form').addEventListener('submit', event => { event.preventDefault(); join('quick'); });
$('create-room').onclick = () => join('create');
$('join-room').onclick = () => { $('room-error').textContent = ''; showDialog('room-dialog'); $<HTMLInputElement>('room-input').focus(); };
$('room-form').addEventListener('submit', event => { event.preventDefault(); const room = $<HTMLInputElement>('room-input').value.trim().toUpperCase(); if(!/^[A-Z2-9]{5}$/.test(room)) { $('room-error').textContent = '請輸入 5 碼英文字母或數字 2–9。'; return; } join('join',room); });
$('help-button').onclick = () => showDialog('help-dialog');
$('catalog-button').onclick = () => catalog.open();
document.querySelectorAll('.close-dialog,.close-help').forEach(button => button.addEventListener('click',()=>{ (button.closest('dialog') as HTMLDialogElement).close(); if(active) canvas.focus(); }));
$('sound').onclick = async () => { try { const enabled = await audio.toggle(); $('sound').classList.toggle('enabled',enabled); $('sound').setAttribute('aria-label',enabled ? '關閉音效' : '開啟音效'); $('sound').title = enabled ? '關閉音效' : '開啟音效'; if(enabled) audio.note('grow'); } catch { toast('此裝置暫時無法播放音效。'); } };
$('leave-button').onclick = goHome; $('home-button').onclick = goHome; $('disconnect-home').onclick = goHome;
$('reconnect-button').onclick = () => { recovering = true; const mode = snapshot && !snapshot.public ? 'join' : 'quick'; join(mode,snapshot?.room || lastJoin.room); };
$('respawn-button').onclick = respawnSelected;
$('change-fish-after-death').onclick=()=>{closeDialogs();selection.open('death');};
$('copy-room').onclick = async () => { if(!snapshot) return; try { await navigator.clipboard.writeText(snapshot.room); toast(`已複製邀請碼 ${snapshot.room}，分享給同伺服器的朋友。`); } catch { toast(`海域邀請碼：${snapshot.room}`); } };
for(const id of ['death-dialog','disconnect-dialog']) $(id).addEventListener('cancel', e => e.preventDefault());
window.addEventListener('keydown', event => {
  if (document.body.classList.contains('mobile-details-open')) {
    if (event.code === 'Escape') { event.preventDefault(); setMobileDetails(false); }
    return;
  }
  const editable = event.target instanceof Element && !!event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])');
  const action = catalogShortcut(event, editable, $<HTMLDialogElement>('catalog-dialog').open, dialogs().some(dialog => dialog.open && dialog.id !== 'catalog-dialog'));
  if (action) { event.preventDefault(); if (action === 'open') catalog.open(); else catalog.close(); return; }
  if(!active || anyDialog() || editable) return;
  if(event.code === 'KeyE') { event.preventDefault(); if(!event.repeat) requestAtomicBreath(); return; }
  if(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','ShiftLeft','ShiftRight','KeyF'].includes(event.code)) { event.preventDefault(); if (!event.repeat) {if(event.code!=='Space'&&!event.code.startsWith('Shift'))stopMobileHunt();controls.press(event.code);if(event.code!=='Space'&&!event.code.startsWith('Shift'))takeManualControl();} }
  if(event.code === 'Escape') showDialog('help-dialog');
});
window.addEventListener('keyup',event=>{if(event.code==='KeyF')releaseBiteControl(event.code);else controls.release(event.code);}); window.addEventListener('blur',()=>resetInput()); document.addEventListener('visibilitychange',()=>{if(document.hidden) resetInput();});
canvas.addEventListener('pointerdown', event => {
  if(!active || anyDialog() || event.button !== 0 || pointer) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  pointer = {x:event.clientX,y:event.clientY,id:event.pointerId,originX:event.clientX,originY:event.clientY,touch:event.pointerType==='touch',dragged:false};
  if(!pointer.touch) controls.beginMouse(event.clientX,event.clientY);
});
canvas.addEventListener('pointermove', event => {
  if(pointer?.id !== event.pointerId) return;
  if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
  event.preventDefault();
  if(pointer.touch) {
    const wasDragged = pointer.dragged;
    pointer.dragged ||= Math.hypot(event.clientX-pointer.originX,event.clientY-pointer.originY)>6;
    if (pointer.dragged) controls.drag(event.clientX-(wasDragged?pointer.x:pointer.originX),event.clientY-(wasDragged?pointer.y:pointer.originY));
  } else controls.moveMouse(event.clientX,event.clientY);
  pointer.x = event.clientX; pointer.y = event.clientY;
  if (!pointer.touch || pointer.dragged) takeManualControl();
});
const clearPointer = (event: PointerEvent) => { if(pointer?.id === event.pointerId){if(!pointer.touch) {if(event.type==='pointerup')controls.moveMouse(event.clientX,event.clientY);controls.endMouse(event.type!=='pointerup');}pointer=null;} };
canvas.addEventListener('pointerup',clearPointer);canvas.addEventListener('pointercancel',clearPointer);canvas.addEventListener('lostpointercapture',clearPointer);
const canUseMobileControls = () => active && !anyDialog() && !document.hidden && !!snapshot?.players.find(p=>p.id===playerId)?.alive;
mobileControls = new MobileControls({
  stick: $('touch-move'), knob: $('touch-move').querySelector<HTMLElement>('.touch-stick-knob')!,
  boostButtons: ['touch-boost','fishing-pull','seagull-struggle'].map(id=>$(id)),
}, {
  enabled: canUseMobileControls,
  steer: (x,y,enabled) => controls.setJoystick(x,y,enabled),
  manual: () => { stopMobileHunt(); controls.cancelHunt(); takeManualControl(); },
  boost: enabled => { touchBoost=enabled; },
  stop: sendCurrentInput,
});
$('touch-bite').onclick = () => {
  if (!canUseMobileControls()) return;
  const player=snapshot?.players.find(p=>p.id===playerId);
  if (player?.kaiju || player?.airborne) { stopMobileHunt(); controls.press('TouchBite'); controls.release('TouchBite'); sendCurrentInput(); return; }
  if (mobileHunt) { stopMobileHunt(); sendCurrentInput(); return; }
  mobileControls!.suspendSteering(); controls.setTouch(0,0,false);
  clearHunt(); controls.clearBite('TouchBite'); controls.press('TouchBite'); mobileHunt=true;
  $('touch-bite').classList.add('held'); $('touch-bite').setAttribute('aria-pressed','true');
  $('touch-bite').setAttribute('aria-label','停止自動追咬');
  canvas.focus(); sendCurrentInput();
};
function requestAtomicBreath(): void {
  const player = snapshot?.players.find(p => p.id === playerId);
  if (!active || anyDialog() || document.hidden || !player || !snapshot || performance.now()-lastSnapshotReceivedAt>350) return;
  if (kaijuControls.requestAtomic(player, snapshot.time)) { canvas.focus(); sendControlledInput(0); }
}
function sendControlledInput(dt: number): void {
  if(!active || anyDialog() || document.hidden) return;
  const player = snapshot?.players.find(p => p.id === playerId);
  if(!player?.alive) return;
  const stale=performance.now()-lastSnapshotReceivedAt>350;
  if(stale)stopMobileHunt();
  const base=controls.step(dt,touchBoost);
  if(stale||player.kaiju||player.fishing||player.netCapture||player.seagullStruggle||player.airborne)controls.cancelHunt();
  const result=stale||player.kaiju?{input:base,view:{phase:'idle'} as HuntView,steering:false}:hunt.update(player,snapshot!,base,controls.getHuntIntent(),dt);
  if(stale||player.kaiju)hunt.reset();
  if(result.steering)controls.adoptHeading(result.input.heading);
  if (mobileHunt && ['finished','lost','manual'].includes(result.view.phase)) {
    stopMobileHunt();
    result.input=controls.step(0,touchBoost);
    if (result.view.reason === 'no-target') toast('前方沒有可追的獵物，轉向再試一次。');
  }
  huntView=result.view;renderer.setHuntView(huntView);
  exploration.updateNearby(player,snapshot!,huntView);
  $('touch-bite').querySelector('span')!.textContent=player.kaiju?'揮擊':mobileHunt?'停止追咬':player.airborne?'咬海鷗':'追咬';
  $('touch-bite').setAttribute('aria-label',player.kaiju?'揮擊前方軍備與玩家':mobileHunt?'停止自動追咬':'點一下自動追咬，再點取消');
  if((huntView.phase==='approaching'||huntView.phase==='collecting')&&player.lastAttack?.kind==='miss')$('combat-feedback').hidden=true;
  send({type:'input',input:kaijuControls.apply(result.input,player,dt,stale)});
}
window.addEventListener('pagehide', () => { soloSession?.close(); audio.update(false,0,false); });
let previousInputTime = performance.now();
setInterval(()=>{const now=performance.now(),dt=(now-previousInputTime)/1000;previousInputTime=now;sendControlledInput(dt);},50);
let frame = 0;
function animate(now: number) {
  if (!soloSession?.paused) renderer.render(now);
  frame = requestAnimationFrame(animate);
}
frame = requestAnimationFrame(animate);
let lastControlWidth=window.innerWidth;
window.addEventListener('resize',()=>{renderer.resize();if(window.innerWidth!==lastControlWidth){lastControlWidth=window.innerWidth;resetInput();}});
window.addEventListener('pagehide',()=>{mobileControls?.destroy();cancelAnimationFrame(frame);socket?.close();catalog.destroy();catalogPreview.destroy();challenges.destroy();adaptations.destroy();kaijuHud.destroy();renderer.destroy();});
const invite = new URLSearchParams(location.search).get('room'); if(invite) $<HTMLInputElement>('room-input').value = invite.toUpperCase();
$('settings-button').onclick = () => { $<HTMLInputElement>('server-input').value = saved('server'); $('settings-error').textContent = ''; showDialog('settings-dialog'); };
$('settings-form').addEventListener('submit', event => {
  event.preventDefault(); const value = $<HTMLInputElement>('server-input').value.trim();
  if(solo)return;
  if(value) { try { const url = new URL(value); if(!['wss:', 'ws:'].includes(url.protocol) || url.username || url.password || (location.protocol === 'https:' && url.protocol !== 'wss:')) throw new Error(); } catch { $('settings-error').textContent = '請輸入有效的 ws:// 或 wss:// 連線網址；加密網頁需使用 wss://。'; return; } }
  remember('server',value); goHome(); profileClient=new ProfileClient(profileWebsocketUrl()); selection.bind(profileClient); void profileClient.load();
});
