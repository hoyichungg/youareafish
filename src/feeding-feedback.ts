import './feeding-feedback.css';
import { PLAYER_MAX_HP, type Player, type RoomSnapshot, type MealEvent } from '../shared/types';
import { getSpecies } from '../shared/ecology';

export const feedingMarkup = `<div id="feeding-feedback" hidden role="status" aria-live="polite" aria-atomic="true"><span class="feeding-mark" aria-hidden="true">✦</span><div><b id="feeding-title"></b><strong id="feeding-gain"></strong><small id="feeding-detail"></small></div></div>`;

const names: Record<MealEvent['kind'], string> = {
  fish: '小魚', shrimp: '小蝦', starfish: '海星', squid: '魷魚',
  jellyfish: '水母', pufferfish: '河魨', crab: '螃蟹', octopus: '章魚', whale: '鯨魚', ray: '鰩魚', turtle: '海龜', urchin: '海膽', cucumber: '海參', meat: '肉塊', bait: '魚餌', seagull: '海鷗', castaway: '落水者',
};

export class FeedingFeedback {
  private lastMealId = -1;
  private dismissTimer: ReturnType<typeof setTimeout> | undefined;

  reset(): void {
    this.lastMealId = -1;
    clearTimeout(this.dismissTimer);
    document.getElementById('feeding-feedback')!.hidden = true;
    document.body.classList.remove('fed');
  }

  update(player: Player, state: RoomSnapshot): void {
    const meals = (player.recentMeals ?? []).filter(meal => meal.id > this.lastMealId);
    if (!meals.length) return;
    this.lastMealId = Math.max(this.lastMealId, ...meals.map(meal => meal.id));
    const fresh = meals.filter(meal => state.time - meal.at <= 2 && meal.at <= state.time);
    if (!player.alive || !fresh.length) return;

    const toxic = fresh.some(meal => meal.toxic);
    const bait = fresh.some(meal => meal.kind === 'bait');
    const growth = fresh.reduce((total, meal) => total + meal.growth, 0);
    const healed = fresh.reduce((total, meal) => total + meal.healed, 0);
    const first = fresh[0], speciesName = getSpecies(first.species)?.name;
    const mealName = first.kind === 'bait' ? '魚餌' : first.kind === 'seagull' ? '海鷗' : first.kind === 'castaway' ? '落水者的肉塊' : speciesName ? `${speciesName}肉` : first.kind === 'meat' ? '肉塊' : `${names[first.kind]}肉`;
    const label = fresh.length === 1 ? mealName : `${fresh.length} 口食物`;
    const feedback = document.getElementById('feeding-feedback')!;
    feedback.classList.toggle('toxic', toxic);
    feedback.classList.toggle('bait', bait && !toxic);
    document.getElementById('feeding-title')!.textContent = toxic ? `吃到毒食：${label}` : bait ? '吃到魚餌，咬鉤了！' : `吃到了！${label}`;
    document.getElementById('feeding-gain')!.textContent = `+${growth} 成長${healed > 0 ? ` · +${Number(healed.toFixed(1))} 生命` : ''}`;
    document.getElementById('feeding-detail')!.textContent = toxic ? '毒素正在扣血，暫時無法回血。' : bait ? '準備掙扎，等魚線鬆開時反拉。' : player.poison ? '中毒期間暫停回血。' : fresh.length === 1 && first.kind === 'seagull' ? '已在空中吞食，成長點數已增加。' : player.hp >= PLAYER_MAX_HP && healed === 0 ? '生命已滿，繼續吃肉長大。' : '肉塊已吃下，成長點數已增加。';
    feedback.hidden = false;
    document.body.classList.add('fed');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      feedback.getAnimations().forEach(animation => animation.cancel());
      feedback.animate([{ opacity: 0, scale: '0.94' }, { opacity: 1, scale: '1' }], { duration: 180, easing: 'ease-out' });
    }
    clearTimeout(this.dismissTimer);
    this.dismissTimer = setTimeout(() => {
      feedback.hidden = true;
      document.body.classList.remove('fed');
    }, 2400);
  }
}
