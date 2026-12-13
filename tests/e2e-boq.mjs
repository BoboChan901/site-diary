// 端對端：監造建案 → 廠商填寫送出 → 監造退回/同意 → 廠商修正重送 → 累計重算加註
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright', { paths: [process.cwd(), ...(process.env.NODE_PATH || '').split(':').filter(Boolean), '/usr/lib/node_modules', '/usr/local/lib/node_modules'] }));
// 載入 App 內附的 JSZip（UMD）
const mod = { exports: {} };
new Function('module', 'exports', fs.readFileSync(new URL('../js/vendor/jszip.min.js', import.meta.url), 'utf8'))(mod, mod.exports);
const JSZip = mod.exports;

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PORT = 8765;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const URL0 = `http://127.0.0.1:${PORT}/`;
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'sd-'));
const shot = process.env.SHOTS;

const fmt = (d) => d.toISOString().slice(0, 10);
const now = new Date();
const today = fmt(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
const d1 = addDays(today, -2), d2 = addDays(today, -1), d3 = today;

const browser = await chromium.launch();
const errors = [];
async function newPage() {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  p.on('console', (m) => { if (process.env.DEBUG || m.type() === 'error') console.log('console:', m.type(), m.text()); });
  await p.goto(URL0);
  return p;
}
const ok = (cond, msg) => { if (!cond) throw new Error('檢查失敗：' + msg); console.log('✓', msg); };
async function modalBtn(p, label) { await p.locator('.modal-actions button', { hasText: label }).click(); }
async function prompt(p, value) { await p.locator('.modal input').fill(value); await modalBtn(p, '確定'); }
async function sign(p) {
  const box = await p.locator('canvas.sigpad').boundingBox();
  await p.mouse.move(box.x + 30, box.y + 40); await p.mouse.down();
  await p.mouse.move(box.x + 120, box.y + 90, { steps: 8 }); await p.mouse.move(box.x + 200, box.y + 30, { steps: 8 });
  await p.mouse.up();
  await modalBtn(p, '確認簽名');
}
async function download(p, action) {
  const [dl] = await Promise.all([p.waitForEvent('download'), action()]);
  const file = path.join(tmp, await p.evaluate(() => window.__lastDownloadName));
  await dl.saveAs(file);
  return file;
}
async function importFile(p, file) {
  await p.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: '匯入檔案' }).first().click()]);
  const ascii = path.join(tmp, 'upload-' + Math.random().toString(36).slice(2) + '.zip');
  fs.copyFileSync(file, ascii);
  await fc.setFiles(ascii);
  await p.waitForSelector('.modal, .toast-error');
  const t = p.locator('.toast-error');
  if (await t.count()) console.log('  （提示）', await t.last().textContent());
}
const field = (p, label) => p.locator('.field', { has: p.locator('label', { hasText: new RegExp('^' + label) }) }).locator('input,select').first();
const toastText = async (p) => (await p.locator('.toast').last().textContent());

// 產生仿 PCCES 的 Excel 標單
const xmod = { exports: {} };
new Function('module', 'exports', fs.readFileSync(new URL('../js/vendor/xlsx.full.min.js', import.meta.url), 'utf8'))(xmod, xmod.exports);
const XLSX = xmod.exports;
const { sampleRows } = await import('./fixtures.mjs');
function writeXls(rows, name) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['總表']]), '預算總表');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '預算詳細表');
  const f = path.join(tmp, name);
  fs.writeFileSync(f, XLSX.write(wb, { type: 'buffer', bookType: 'xls' }));
  return f;
}
const v1 = writeXls(sampleRows(1), 'v1.xls');
const v2 = writeXls(sampleRows(2), 'v2.xls');
async function choose(p, button, file) {
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: button }).click()]);
  await fc.setFiles(file);
}

try {
  const sup = await newPage();
  await sup.getByRole('button', { name: '切換監造模式' }).click();
  await prompt(sup, '1234'); await prompt(sup, '1234');
  await sup.getByRole('button', { name: '＋ 建立案件' }).click();
  await field(sup, '工程名稱').fill('測試集會所新建工程');
  await field(sup, '工程簡稱').fill('測試集會所');
  await sup.locator('.field', { hasText: '承攬廠商' }).locator('input').fill('測試營造');
  await field(sup, '工地主任').fill('王工地');
  await field(sup, '開工日期').fill(d1);
  await field(sup, '核定工期').fill('120');
  await sup.getByRole('button', { name: '匯入標單（Excel）' }).click();
  await choose(sup, '選擇 Excel 檔', v1);
  await sup.waitForSelector('text=已勾選');
  ok((await sup.locator('main').textContent()).includes('已勾選 5／6 項'), '匯入 6 項，職安衛預設不勾');
  if (shot) await sup.screenshot({ path: `${shot}/11-import.png`, fullPage: true });
  await sup.getByRole('button', { name: '套用' }).click();
  await sup.waitForSelector('.item-row');
  ok((await sup.locator('main').textContent()).includes('列入日誌 5 項／標單共 6 項'), '案件設定顯示勾選數');
  const names = await sup.locator('.item-row input.grow').evaluateAll((els) => els.map((x) => x.value));
  ok(names.includes('電錶箱 KWH PANEL／CASE 600Wx1600H'), '子項名稱帶上層名稱');
  await sup.getByRole('button', { name: '鎖定並產生設定包' }).click();
  const set1 = await download(sup, () => modalBtn(sup, '鎖定並產生'));

  const ven = await newPage();
  await importFile(ven, set1); await modalBtn(ven, '好');
  const cid = await caseId(ven);
  await ven.goto(`${URL0}#/case/${cid}/day/${d1}`); await ven.waitForSelector('.line');
  ok(await ven.locator('.line', { hasText: '職業安全衛生管理費' }).count() === 0, '未勾選工項不出現在日誌');
  await ven.locator('.line', { hasText: '普通模板組立' }).locator('input[type=number]').fill('100');
  await ven.getByRole('button', { name: '簽名並送出' }).click();
  await ven.waitForSelector('.modal');
  if (await ven.locator('.modal-actions button', { hasText: '仍要送出' }).count()) await modalBtn(ven, '仍要送出');
  await sign(ven); await ven.waitForSelector('.chip-submitted');
  await ven.goto(`${URL0}#/case/${cid}`); await ven.waitForSelector('.days');
  const vz = await download(ven, async () => { await ven.getByRole('button', { name: '傳給監造' }).click(); await modalBtn(ven, '只傳新增的'); });
  await importFile(sup, vz); await modalBtn(sup, '好');

  // ---- 變更設計 ----
  await sup.goto(`${URL0}#/case/${cid}/edit`); await sup.waitForSelector('.item-row');
  await sup.getByRole('button', { name: '變更設計換版' }).click();
  await sup.locator('.field', { hasText: '變更生效日' }).locator('input').fill(d2);
  await sup.locator('.field', { hasText: '核定文號' }).locator('input').fill('府工字第1號');
  await choose(sup, '選擇新版 Excel 檔', v2);
  await sup.waitForSelector('text=自動配對');
  const t = await sup.locator('main').textContent();
  ok(t.includes('自動配對 6 項') && t.includes('全部已自動配對'), '項次重編仍自動配對');
  await sup.locator('details', { hasText: '清水模板' }).locator('summary').click();
  await sup.locator('.sel-row', { hasText: '清水模板' }).locator('input').check();
  if (shot) await sup.screenshot({ path: `${shot}/12-change.png`, fullPage: true });
  await sup.getByRole('button', { name: '確認換版' }).click();
  await sup.waitForSelector('.item-row');
  ok((await sup.locator('main').textContent()).includes('第 2 版'), '換成第 2 版');
  await sup.getByRole('button', { name: '升版並產生設定包' }).click();
  const set2 = await download(sup, () => modalBtn(sup, '鎖定並產生'));

  await ven.goto(URL0 + '#/');
  await importFile(ven, set2);
  ok((await ven.locator('.modal').textContent()).includes('第 2 版'), '廠商收到新版設定');
  await modalBtn(ven, '好');
  await ven.goto(`${URL0}#/case/${cid}/day/${d2}`); await ven.waitForSelector('.line');
  const mold = ven.locator('.line', { hasText: '普通模板組立' });
  ok((await mold.textContent()).includes('契約 1600'), '生效日起用新版契約數量');
  await mold.locator('input[type=number]').fill('20');
  ok((await mold.textContent()).includes('120'), '累計接續 100+20=120');
  ok(await ven.locator('.line', { hasText: '清水模板' }).count() === 1, '新增工項出現');
  await ven.goto(`${URL0}#/case/${cid}/day/${d1}`); await ven.waitForSelector('main table');
  const t1 = await ven.locator('main table').first().textContent();
  ok(t1.includes('1502.67') && !t1.includes('清水模板'), '生效日前的日誌維持舊版');
  ok(errors.length === 0, '沒有頁面錯誤 ' + errors.join(' | '));
  console.log('全部通過');
} catch (e) {
  console.error(e.message);
  for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: path.join(tmp, `fail-${i}.png`), fullPage: true }).catch(() => {});
  console.error('失敗截圖：', tmp);
  console.error('頁面錯誤：', errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  srv.kill();
}

async function caseId(p, fromHash) {
  const h = await p.evaluate(() => location.hash);
  const m = h.match(/#\/case\/([^/]+)/);
  if (m) return m[1];
  return p.evaluate(async () => {
    const req = indexedDB.open('site-diary');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    const all = await new Promise((r) => { const q = db.transaction('cases').objectStore('cases').getAll(); q.onsuccess = () => r(q.result); });
    return all[0].id;
  });
}
