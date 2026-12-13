// 回歸測試：PDF 內嵌字型子集不可缺字（fontkit 子集化在字數少時會讓字形資料錯位）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const load = (f) => {
  const code = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  const module = { exports: {} };
  new Function('module', 'exports', 'self', 'window', code)(module, module.exports, globalThis, globalThis);
  return module.exports;
};
const fontkit = load('../js/vendor/fontkit.umd.min.js');
const font = fontkit.create(fs.readFileSync(new URL('../fonts/NotoSansTC-Regular.ttf', import.meta.url)));

function encode(sub) {
  return new Promise((resolve, reject) => {
    const parts = [];
    sub.encodeStream().on('data', (d) => parts.push(Buffer.from(d))).on('end', () => resolve(Buffer.concat(parts))).on('error', reject);
  });
}

test('字型子集每個字的字形都正確', async () => {
  const samples = ['工程名稱', '公共工程監造報表', '公共工程施工日誌', '表報編號：天氣晴雨', '監造單位簽章鋼筋模板混凝土'];
  for (const text of samples) {
    const sub = font.createSubset();
    const gids = [...text].map((ch) => font.glyphForCodePoint(ch.codePointAt(0)).id);
    const map = gids.map((g) => sub.includeGlyph(g));
    const out = fontkit.create(await encode(sub));
    gids.forEach((g, i) => {
      const a = font.getGlyph(g)._decode();
      const b = out.getGlyph(map[i])._decode();
      assert.equal(b?.numberOfContours, a?.numberOfContours, `「${text[i]}」字形錯位（${text}）`);
      assert.deepEqual([b.xMin, b.yMin, b.xMax, b.yMax], [a.xMin, a.yMin, a.xMax, a.yMax], `「${text[i]}」外框不符`);
    });
  }
});
