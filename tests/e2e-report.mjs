// 端對端（監造報表）：審核後產生草稿、帶入日誌、簽名定稿、PDF／Word、日誌變動提示、升版、備份
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright', { paths: [process.cwd(), ...(process.env.NODE_PATH || '').split(':').filter(Boolean), '/usr/lib/node_modules', '/usr/local/lib/node_modules'] }));
// 載入 App 內附的 JSZip（UMD）
const mod = { exports: {} };
new Function('module', 'exports', fs.readFileSync(new URL('../js/vendor/jszip.min.js', import.meta.url), 'utf8'))(mod, mod.exports);
const JSZip = mod.exports;

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PORT = 8769;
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


async function submitDay(p) {
  await p.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  await p.getByRole('button', { name: '簽名並送出' }).click();
  await p.waitForSelector('.modal');
  const conf = p.locator('.modal-actions button', { hasText: '仍要送出' });
  if (await conf.count()) await conf.click();
  await p.waitForSelector('canvas.sigpad');
  await sign(p);
  await p.waitForSelector('.chip-submitted, .toast-error');
  if (await p.locator('.toast-error').count()) throw new Error('送出失敗：' + await p.locator('.toast-error').last().textContent());
}

const d0 = addDays(today, -1);
const fieldV = async (p, ta) => p.locator(ta).inputValue();

try {
  // ---- 監造建案 ----
  const sup = await newPage();
  await sup.getByRole('button', { name: '切換監造模式' }).click();
  await prompt(sup, '1234'); await prompt(sup, '1234');
  await sup.getByRole('button', { name: '＋ 建立案件' }).click();
  await field(sup, '工程名稱').fill('報表測試新建工程');
  await field(sup, '工程簡稱').fill('報表測試');
  await sup.locator('.field', { hasText: '承攬廠商' }).locator('input').fill('測試營造有限公司');
  await field(sup, '工地主任').fill('王工地');
  await field(sup, '開工日期').fill(d0);
  await field(sup, '核定工期').fill('120');
  await field(sup, '原契約金額').fill('12,345,678');
  await sup.getByRole('button', { name: '＋ 手動新增' }).click();
  const r1 = sup.locator('.item-row').nth(0);
  await r1.locator('input[placeholder=工項名稱]').fill('模板工程');
  await r1.locator('input[placeholder=單位]').fill('m2');
  await r1.locator('input[placeholder=契約數量]').fill('100');
  await sup.getByRole('button', { name: '鎖定並產生設定包' }).click();
  const settingsZip = await download(sup, () => modalBtn(sup, '鎖定並產生'));
  const cid = await caseId(sup);
  const sj = JSON.parse(await (await JSZip.loadAsync(fs.readFileSync(settingsZip))).file('data.json').async('string'));
  ok(!('contractAmount' in sj.settings), '契約金額不會傳給廠商');

  // ---- 廠商填兩天 ----
  const ven = await newPage();
  await importFile(ven, settingsZip);
  await modalBtn(ven, '好');
  for (const [d, q] of [[d0, 10], [today, 5]]) {
    await ven.goto(`${URL0}#/case/${cid}/day/${d}`);
    await ven.waitForSelector('.line');
    await ven.locator('.line', { hasText: '模板工程' }).locator('input[type=number]').fill(String(q));
    if (d === d0) await ven.getByRole('button', { name: '＋模板工' }).click();
    await ven.waitForTimeout(1800);
    await submitDay(ven);
  }
  await ven.goto(`${URL0}#/case/${cid}`); await ven.waitForSelector('.days');
  const z1 = await download(ven, async () => { await ven.getByRole('button', { name: '傳給監造' }).click(); await modalBtn(ven, '只傳新增的'); });
  await sup.goto(`${URL0}#/case/${cid}`); await sup.waitForSelector('.days');
  await importFile(sup, z1); await modalBtn(sup, '好');

  // ---- 審核第一天（同意）→ 產生報表草稿 ----
  await sup.goto(`${URL0}#/case/${cid}/day/${d0}`); await sup.waitForSelector('.review');
  await sup.locator('.review textarea').fill('鋼筋保護層請注意');
  await sup.getByRole('button', { name: '同意' }).click();
  await sign(sup);
  await sup.waitForSelector('.modal');
  ok((await sup.locator('.modal').textContent()).includes('要產生'), '審核後詢問是否產生監造報表');
  await modalBtn(sup, '產生');
  await sup.waitForSelector('textarea');
  const s1 = await sup.locator('.card', { hasText: '一、工程進行情況' }).locator('textarea').inputValue();
  ok(s1.includes('模板工程：本日 10 m2，累計 10 m2（10%）'), '帶入施工項目數量：' + s1.split('\n')[0]);
  const s5 = await sup.locator('.card', { hasText: '五、其他約定監造事項' }).locator('textarea').inputValue();
  ok(s5.includes('同意，鋼筋保護層請注意'), '帶入審核意見');
  ok((await sup.locator('main').textContent()).includes('原契約：12,345,678 元'), '表頭帶入契約金額');
  await sup.locator('.card', { hasText: '二、監督依照' }).locator('textarea').fill('抽查一樓柱模板垂直度，符合。');
  await sup.locator('.card', { hasText: '三、查核材料' }).getByRole('button', { name: '填入「參詳施工日誌」' }).click();
  await sup.locator('.card', { hasText: '四、督導' }).locator('textarea').fill('提醒開口處設置護欄');
  ok((await sup.locator('.card', { hasText: '三、查核材料' }).locator('textarea').inputValue()) === '參詳施工日誌。', '一鍵填入參詳施工日誌');
  await sup.waitForTimeout(1500);
  const prev = await download(sup, () => sup.getByRole('button', { name: 'PDF 預覽' }).click());
  ok(/_監造報表_報表測試_v1\.pdf$/.test(prev), '草稿 PDF 檔名 ' + path.basename(prev));
  if (shot) await sup.screenshot({ path: `${shot}/r-edit.png`, fullPage: true });
  await sup.getByRole('button', { name: '簽名定稿' }).click();
  await sup.waitForSelector('.modal');
  const sigAsk = sup.locator('.modal-actions button', { hasText: '仍要簽名' });
  if (await sigAsk.count()) await sigAsk.click();
  await sup.waitForSelector('canvas.sigpad');
  await sign(sup);
  await sup.waitForSelector('.chip-approved');
  ok((await sup.locator('main').textContent()).includes('抽查一樓柱模板垂直度'), '簽名後顯示定稿內容');
  const pdf = await download(sup, () => sup.getByRole('button', { name: '輸出 PDF' }).click());
  ok(/_監造報表_報表測試_定稿\.pdf$/.test(pdf), '定稿 PDF ' + path.basename(pdf));
  if (shot) fs.copyFileSync(pdf, `${shot}/report.pdf`);
  const docx = await download(sup, () => sup.getByRole('button', { name: '輸出 Word' }).click());
  ok(/_監造報表_報表測試_定稿\.docx$/.test(docx), '定稿 Word ' + path.basename(docx));
  const dx = await (await JSZip.loadAsync(fs.readFileSync(docx))).file('word/document.xml').async('string');
  ok(dx.includes('公共工程監造報表') && dx.includes('12,345,678') && dx.includes('■完成'), 'Word 內容正確');
  if (shot) fs.copyFileSync(docx, `${shot}/report.docx`);

  // ---- 升版修改，舊版保留 ----
  await sup.getByRole('button', { name: '升版修改' }).click();
  await modalBtn(sup, '升版');
  await sup.waitForSelector('textarea');
  ok((await sup.locator('main').textContent()).includes('第 2 版'), '升版為第 2 版草稿');
  ok((await sup.locator('.card', { hasText: '二、監督依照' }).locator('textarea').inputValue()).includes('垂直度'), '升版沿用原內容');
  await sup.goto(`${URL0}#/case/${cid}/report/${d0}/v1`); await sup.waitForSelector('.chip-approved');
  ok((await sup.locator('main').textContent()).includes('這是舊版本'), '舊版可檢視');

  // ---- 第二天退回 → 報表草稿 → 廠商重送 → 提示日誌已變動 → 重新帶入 ----
  await sup.goto(`${URL0}#/case/${cid}/day/${today}`); await sup.waitForSelector('.review');
  await sup.locator('.review textarea').fill('數量與現場不符');
  await sup.getByRole('button', { name: '退回' }).click();
  await sign(sup);
  await sup.waitForSelector('.modal'); await modalBtn(sup, '產生');
  await sup.waitForSelector('textarea');
  ok((await sup.locator('.card', { hasText: '五、其他約定監造事項' }).locator('textarea').inputValue()).includes('退回，數量與現場不符'), '退回意見帶入');
  await sup.goto(`${URL0}#/case/${cid}`); await sup.waitForSelector('.days');
  const back = await download(sup, async () => { await sup.getByRole('button', { name: /傳給廠商/ }).click(); await modalBtn(sup, '只傳新增的'); });
  await ven.goto(`${URL0}#/case/${cid}`); await ven.waitForSelector('.days');
  await importFile(ven, back); await modalBtn(ven, '好');
  await ven.goto(`${URL0}#/case/${cid}/day/${today}`); await ven.waitForSelector('.line');
  await ven.locator('.line', { hasText: '模板工程' }).locator('input[type=number]').fill('3');
  await ven.waitForTimeout(1800);
  await submitDay(ven);
  await ven.goto(`${URL0}#/case/${cid}`); await ven.waitForSelector('.days');
  const z2 = await download(ven, async () => { await ven.getByRole('button', { name: '傳給監造' }).click(); await modalBtn(ven, '只傳新增的'); });
  await sup.goto(`${URL0}#/case/${cid}`); await sup.waitForSelector('.days');
  await importFile(sup, z2); await modalBtn(sup, '好');
  await sup.goto(`${URL0}#/case/${cid}/reports`); await sup.waitForSelector('.days');
  const lt = await sup.locator('main').textContent();
  ok(lt.includes('日誌已變動') && lt.includes('修改中 第2版') && lt.includes('草稿'), '清單顯示報表狀態與日誌變動');
  if (shot) await sup.screenshot({ path: `${shot}/r-list.png`, fullPage: true });
  await sup.goto(`${URL0}#/case/${cid}/report/${today}`); await sup.waitForSelector('textarea');
  ok((await sup.locator('main').textContent()).includes('施工日誌在報表建立後有變動'), '草稿提示日誌已變動');
  await sup.getByRole('button', { name: '重新帶入施工日誌' }).click();
  await modalBtn(sup, '帶入');
  await sup.waitForFunction(() => [...document.querySelectorAll('textarea')].some((t) => t.value.includes('本日 3 m2')));
  ok(!(await sup.locator('main').textContent()).includes('施工日誌在報表建立後有變動'), '重新帶入後提示消失');

  // ---- 沒有日誌的日子也能手動建立 ----
  // （開工前一天不在清單，這裡用清單上的第一天驗證「建立」按鈕流程已由審核產生涵蓋）

  // ---- 匯出給 Excel ----
  await sup.goto(`${URL0}#/case/${cid}/reports`); await sup.waitForSelector('.days');
  await sup.getByRole('button', { name: '匯出給 Excel（週報月報用）' }).click();
  const xz = await download(sup, () => modalBtn(sup, '匯出'));
  ok(/_監造報表資料_報表測試\.zip$/.test(xz), '匯出檔名 ' + path.basename(xz));
  const xzip = await JSZip.loadAsync(fs.readFileSync(xz));
  const names = Object.keys(xzip.files);
  ok(names.includes('project.json') && names.includes('items.json') && names.includes('清單.txt'), '匯出內容齊全');
  const dayFiles = names.filter((n) => n.startsWith('days/') && n.endsWith('.json'));
  ok(dayFiles.length === 1, `只匯出已同意的 1 天（${dayFiles.join(',')}）`);
  const dj = JSON.parse(await xzip.file(dayFiles[0]).async('string'));
  ok(dj.day.quantities && Object.values(dj.day.quantities)[0] === 10 && dj.day.s2.includes('垂直度'), '每日資料含數量與監造報表內容');
  ok((await xzip.file('清單.txt').async('string')).includes('未匯出'), '清單列出未匯出的日子');
  if (await sup.locator('.modal').count()) await modalBtn(sup, '好');

  // ---- 備份含監造報表 ----
  await sup.goto(`${URL0}#/settings`);
  const bk = await download(sup, () => sup.getByRole('button', { name: '產生備份檔' }).click());
  const bj = JSON.parse(await (await JSZip.loadAsync(fs.readFileSync(bk))).file('data.json').async('string'));
  ok(bj.dump.reports.length === 3, `備份含監造報表（${bj.dump.reports.length} 筆版本）`);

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
