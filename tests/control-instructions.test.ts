import test from 'node:test';
import assert from 'node:assert/strict';
import { mobileControlInstruction } from '../src/control-instructions.ts';

test('desktop and non-browser callers retain the original keyboard instructions', () => {
  const text = '短按 F 咬一口 · 按住 F 追咬 · HP 6 / 6 · 肉有毒，打敗後也別吃';
  assert.equal(mobileControlInstruction(text, false), text);
  assert.equal(mobileControlInstruction(text), text);
});

test('mobile attack and bait instructions preserve health and every danger warning', () => {
  const healthAndWarning = ' · HP 6 / 6 · 肉有毒，打敗後也別吃 · 正在追你！留好退路';
  const prey = mobileControlInstruction(`短按 F 咬一口 · 按住 F 追咬${healthAndWarning}`, true);
  assert.equal(prey, `點「追咬」${healthAndWarning}`);
  assert.equal(mobileControlInstruction(`靠近並對準，或按住 F 追咬${healthAndWarning}`, true), `點「追咬」${healthAndWarning}`);
  const danger = ' · 咬下會上鉤！ · 附近有生物正在攻擊，先閃避';
  const bait = mobileControlInstruction(`短按 F 咬餌；長按 F 幫你靠近${danger}`, true);
  assert.equal(bait, `點「追咬」靠近並咬餌${danger}`);
  assert.equal(mobileControlInstruction('這份肉有毒，不會自動追收 · 有毒！不要吃', true), '這份肉有毒，不會自動追收 · 有毒！不要吃');
});

test('active touch pursuit tells players how to cancel while finished or interrupted pursuit tells them how to restart', () => {
  assert.equal(mobileControlInstruction('正在咬住 · 放開 F 停止', true), '咬擊中 · 再點停止');
  assert.equal(mobileControlInstruction('對準並靠近中 · 放開 F 停止 · HP 6 / 6', true), '追咬中 · 再點停止 · HP 6 / 6');
  assert.equal(mobileControlInstruction('正在收取這份肉 · 放開 F 停止', true), '收肉中 · 再點停止');
  assert.equal(mobileControlInstruction('這次追咬已結束；放開 F 再選下一個目標。', true), '這次追咬已結束；點「追咬」選下一隻。');
  assert.equal(mobileControlInstruction('你已手動接管；放開 F 再按住，才會重新追咬。', true), '你已手動接管；點「追咬」重新選目標。');
  assert.equal(mobileControlInstruction('這份肉有毒，已停止收取；放開 F 再選目標。', true), '這份肉有毒，已停止收取；點「追咬」選下一隻。');
  assert.equal(mobileControlInstruction('墨霧或海床擋住視線，追咬已停止；放開 F 再選。', true), '墨霧或海床擋住視線，追咬已停止；點「追咬」重新選目標。');
});

test('mobile reticles and combat feedback use the corresponding touch action', () => {
  assert.equal(mobileControlInstruction('F 追咬', true), '點「追咬」');
  assert.equal(mobileControlInstruction('F 收肉', true), '點「追咬」收肉');
  assert.equal(mobileControlInstruction('F 吃肉', true), '點「追咬」收肉');
  assert.equal(mobileControlInstruction('F 咬面前的海鷗 · 空中不會自動追飛', true), '點「咬海鷗」 · 空中不會自動追飛');
  assert.equal(mobileControlInstruction('鉤餌 · 咬下會上鉤', true), '鉤餌 · 咬下會上鉤');
  assert.equal(mobileControlInstruction('朝向目標圈，按住 F 幫你對準並追近。', true), '朝向目標圈，點「追咬」幫你對準並追近。');
  assert.equal(mobileControlInstruction('續按 F 收取這份普通肉，或自己靠近。', true), '追咬會接著收取這份普通肉，也能自己靠近。');
  assert.equal(mobileControlInstruction('SPACE / SHIFT', true), '衝刺');
});

test('surface instructions distinguish airborne bird bites from castaway pursuit', () => {
  assert.equal(mobileControlInstruction('接近海鷗時按 F 咬擊；拖曳可調頭，飛行方向不會改變。', true), '接近海鷗時點「咬海鷗」；拖曳可調頭，飛行方向不會改變。');
  assert.equal(mobileControlInstruction('乘員落水後，按 F 咬擊，擊敗再靠近吃肉。', true), '乘員落水後，點「追咬」咬擊，擊敗再靠近吃肉。');
  assert.equal(mobileControlInstruction('抬頭衝刺躍出，F 捕鳥 · 向船底衝刺可翻船', true), '抬頭衝刺躍出，點「咬海鷗」捕鳥 · 向船底衝刺可翻船');
});
