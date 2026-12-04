import './combat-feedback.css';
import { type Player, type RoomSnapshot } from '../shared/types';
import { getPlayerMaxHp, MILITARY_LABELS } from '../shared/kaiju';
import { getSpecies } from '../shared/ecology';
import { npcHitResponse } from './npc-hit-response';
import { lowHealthNotice } from './blood-scent-feedback';
import { mobileControlInstruction } from './control-instructions';

export const combatMarkup = `<div id="combat-feedback" hidden role="status" aria-live="polite" aria-atomic="true"><b id="combat-result"></b><span id="combat-detail"></span><div id="target-health" role="progressbar" aria-label="對手生命" aria-valuemin="0" aria-valuemax="100"><i id="target-health-fill"></i></div></div><div id="wound-warning" hidden role="status"></div>`;

export class CombatFeedback {
  private lastAttackId = -1;
  private lastAttackAt = -1;
  private hideAt = -1;

  reset(): void {
    this.lastAttackId = -1;
    this.lastAttackAt = -1;
    this.hideAt = -1;
    document.getElementById('combat-feedback')!.hidden = true;
    document.getElementById('wound-warning')!.hidden = true;
    document.body.classList.remove('wounded');
  }

  update(player: Player, state: RoomSnapshot): void {
    const feedback = document.getElementById('combat-feedback')!;
    const wound = document.getElementById('wound-warning')!;
    const lowHealth = player.alive && player.hp <= getPlayerMaxHp(player) * .3;
    wound.hidden = !lowHealth;
    document.body.classList.toggle('wounded', lowHealth);
    if (lowHealth) wound.textContent = player.kaiju ? '巨獸生命危急 · 擊毀軍備可恢復少量生命' : lowHealthNotice(player,state.time);
    const attack = player.lastAttack;
    if (attack && (attack.id !== this.lastAttackId || attack.at !== this.lastAttackAt)) {
      this.lastAttackId = attack.id;
      this.lastAttackAt = attack.at;
      if (attack.kind === 'eat') {
        // The authoritative meal event owns successful food/bait feedback.
        // Do not leave a previous miss or a zero-damage combat card on screen.
        this.hideAt = -1;
      } else if (player.alive && state.time - attack.at < 1.8) {
        this.hideAt = state.time + 1.5;
        const species = getSpecies(attack.species);
        const name = attack.targetKind === 'seagull' ? '海鷗' : attack.targetKind === 'castaway' ? '落水漁夫' : species?.name ?? '獵物';
        feedback.classList.toggle('kill', attack.kind === 'kill');
        feedback.classList.toggle('miss', attack.kind === 'miss');
        const bird = attack.targetKind === 'seagull';
        const currentTarget=[...state.foods,...state.predators].find(target=>target.id===attack.targetId);
        const hitDetail=species||currentTarget?npcHitResponse(currentTarget,{kind:species?.kind??'fish',species:species?.id}):'按住 F 繼續追咬，觀察對手的動作。';
        document.getElementById('combat-result')!.textContent = attack.kind === 'kill' ? bird ? '空中捕食成功！海鷗' : `擊敗了！${name}` : attack.kind === 'hit' ? `咬中${name} · −${attack.damage ?? 0} 生命` : '沒咬中';
        document.getElementById('combat-detail')!.textContent = mobileControlInstruction(attack.kind === 'kill' ? bird ? '已在空中吞食，準備落回海裡。' : '續按 F 收取這份普通肉，或自己靠近。' : player.airborne ? '靠近前方飛鳥再咬；跳躍仍沿原來的軌跡。' : attack.kind === 'miss' ? '朝向目標圈，按住 F 幫你對準並追近。' : hitDetail);
        if (player.kaiju) {
          const unit = state.military?.find(target => target.id === attack.targetId);
          const victim = state.players.find(target => target.id === attack.targetId);
          const targetName = unit ? MILITARY_LABELS[unit.kind] : victim ? victim.name : '目標';
          document.getElementById('combat-result')!.textContent = attack.kind === 'kill' ? `擊倒${targetName}` : attack.kind === 'hit' ? `揮擊${targetName} · −${attack.damage ?? 0}` : '揮擊落空';
          document.getElementById('combat-detail')!.textContent = attack.kind === 'miss' ? '靠近前方目標再揮擊，遠處可用原子吐息。' : '軍方砲火持續逼近，留意下一波增援。';
        }
      }
    }
    feedback.hidden = !player.alive || state.time >= this.hideAt;
    if (!feedback.hidden && attack) {
      const meter = document.getElementById('target-health')!;
      meter.hidden = attack.kind !== 'hit';
      const current = [...state.foods, ...state.predators, ...(state.seagulls ?? []), ...(state.castaways ?? []), ...(state.military ?? [])].find(target => target.id === attack.targetId);
      const hp = current?.hp ?? attack.targetHp ?? 0, maxHp = current?.maxHp ?? attack.targetMaxHp ?? 1;
      const percent = Math.max(0, Math.min(100, hp / maxHp * 100));
      meter.setAttribute('aria-valuenow', String(Math.round(percent)));
      meter.setAttribute('aria-valuetext', `${Math.ceil(hp)} / ${maxHp}`);
      document.getElementById('target-health-fill')!.style.width = `${percent}%`;
    }
  }
}
