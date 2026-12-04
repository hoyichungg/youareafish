export const MOBILE_CONTROLS_QUERY = '(max-width: 760px), (max-width: 1100px) and (max-height: 500px), (pointer: coarse) and (max-width: 1100px)';

// A MediaQueryList keeps its current matches value after rotation/resizing.
// Reuse it instead of constructing a new query for every HUD/render update.
const mobileControlsMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia(MOBILE_CONTROLS_QUERY)
  : null;

/** Adapt only control instructions; retain target health and hazard warnings. */
export function mobileControlInstruction(text: string, enabled = mobileControlsMedia?.matches ?? false): string {
  if (!enabled) return text;
  return text
    .replaceAll('靠近並對準，或按住 F 追咬', '點「追咬」')
    .replaceAll('對準並靠近中 · 放開 F 停止', '追咬中 · 再點停止')
    .replaceAll('正在收取這份肉 · 放開 F 停止', '收肉中 · 再點停止')
    .replaceAll('正在咬住 · 放開 F 停止', '咬擊中 · 再點停止')
    .replace(/(?:短按 )?F 咬一口 · 按住 F 追咬/g, '點「追咬」')
    .replace(/(?:短按 )?F 吃肉 · 按住 F 靠近收取/g, '點「追咬」靠近收肉')
    .replaceAll('短按 F 咬餌；長按 F 幫你靠近', '點「追咬」靠近並咬餌')
    .replaceAll('放開 F 再按住，才會重新追咬', '點「追咬」重新選目標')
    .replace(/放開 F 再選(?:下一個目標|目標)/g, '點「追咬」選下一隻')
    .replaceAll('放開 F 再選', '點「追咬」重新選目標')
    .replaceAll('放開 F 再按', '點「追咬」重新開始')
    .replaceAll('放開 F 停止', '再點「停止追咬」取消')
    .replaceAll('續按 F 收取這份普通肉，或自己靠近', '追咬會接著收取這份普通肉，也能自己靠近')
    .replaceAll('按住 F 繼續追咬', '追咬會繼續；再點「停止追咬」取消')
    .replaceAll('接近海鷗時按 F 咬擊', '接近海鷗時點「咬海鷗」')
    .replaceAll('按 F 咬擊', '點「追咬」咬擊')
    .replaceAll('F 捕鳥', '點「咬海鷗」捕鳥')
    .replaceAll('F 咬面前的海鷗', '點「咬海鷗」')
    .replaceAll('F 咬海鷗', '點「咬海鷗」')
    .replaceAll('F 收肉', '點「追咬」收肉')
    .replaceAll('F 吃肉', '點「追咬」收肉')
    .replaceAll('按住 F 追咬', '點「追咬」自動追蹤')
    .replace(/(?:按住|長按|短按) F\s*/g, '點「追咬」')
    .replaceAll('F 追咬', '點「追咬」')
    .replaceAll('空白鍵／Shift 或下方按鈕', '下方按鈕')
    .replaceAll('空白鍵／Shift', '「衝刺」')
    .replace(/SPACE\s*\/\s*SHIFT|SPACE|SHIFT/g, '衝刺');
}
