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

// 審核後會詢問是否產生監造報表；這個測試不需要，按取消
async function skipReport(p) {
  await p.waitForSelector('.modal, .chip-approved, .chip-returned');
  const m = p.locator('.modal', { hasText: '監造報表' });
  if (await m.count()) await m.locator('.modal-actions button', { hasText: '取消' }).click();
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

try {
  // ---- 監造建案 ----
  const sup = await newPage();
  await sup.getByRole('button', { name: '切換監造模式' }).click();
  await prompt(sup, '1234'); await prompt(sup, '1234');
  await sup.getByRole('button', { name: '＋ 建立案件' }).click();
  await field(sup, '工程名稱').fill('屏東縣林邊鄉集會所新建工程');
  await field(sup, '工程簡稱').fill('林邊集會所');
  await sup.locator('.field', { hasText: '承攬廠商' }).locator('input').fill('測試營造有限公司');
  await field(sup, '工地主任').fill('王工地');
  await field(sup, '開工日期').fill(d1);
  await field(sup, '核定工期').fill('120');
  await sup.getByRole('button', { name: '＋ 手動新增' }).click();
  const r1 = sup.locator('.item-row').nth(0);
  await r1.locator('input[placeholder=工項名稱]').fill('模板工程');
  await r1.locator('input[placeholder=單位]').fill('m2');
  await r1.locator('input[placeholder=契約數量]').fill('100');
  await sup.getByRole('button', { name: '＋ 手動新增' }).click();
  const r2 = sup.locator('.item-row').nth(1);
  await r2.locator('input[placeholder=工項名稱]').fill('假設工程');
  await r2.getByText('一式（填百分比）').click();
  await sup.getByRole('button', { name: '＋ 新增材料' }).click();
  await sup.locator('input[placeholder=材料名稱]').fill('預拌混凝土');
  await sup.locator('input[placeholder=單位]').last().fill('m3');
  await sup.locator('input[placeholder=契約數量]').last().fill('50');
  if (shot) await sup.screenshot({ path: `${shot}/01-case.png`, fullPage: true });
  await sup.getByRole('button', { name: '鎖定並產生設定包' }).click();
  const settingsZip = await download(sup, () => modalBtn(sup, '鎖定並產生'));
  ok(/^\d{7}_施工日誌交換檔_林邊集會所_監造\.zip$/.test(path.basename(settingsZip)), '設定包檔名 ' + path.basename(settingsZip));

  // ---- 廠商匯入 ----
  const ven = await newPage();
  await importFile(ven, settingsZip);
  await modalBtn(ven, '好');
  await ven.locator('.card.clickable').first().click();
  await ven.waitForSelector('.days');
  ok((await ven.locator('main').textContent()).includes('未送出 3 天'), '廠商看到 3 天未送出');

  async function fillDay(date, qty, lump, opts = {}) {
    await ven.goto(`${URL0}#/case/${await caseId(ven)}/day/${date}`);
    await ven.waitForSelector('.line');
    await ven.locator('.line', { hasText: '模板工程' }).locator('input[type=number]').fill(String(qty));
    if (lump !== undefined) await ven.locator('.line', { hasText: '假設工程' }).locator('input[type=number]').fill(String(lump));
    if (opts.progress) { await ven.locator('label', { hasText: '預定進度' }).locator('input').fill('5'); await ven.locator('label', { hasText: '實際進度' }).locator('input').fill('4'); }
    if (opts.worker) await ven.getByRole('button', { name: '＋模板工' }).click();
  }
  async function submitDay(expectBlocked) {
    await ven.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    await ven.getByRole('button', { name: '簽名並送出' }).click();
    if (expectBlocked) { await ven.waitForSelector('.toast-error'); return toastText(ven); }
    await ven.waitForSelector('.modal');
    const conf = ven.locator('.modal-actions button', { hasText: '仍要送出' });
    if (await conf.count()) await conf.click();
    await ven.waitForSelector('canvas.sigpad');
    await sign(ven);
    await ven.waitForSelector('.chip-submitted, .toast-error');
    if (await ven.locator('.toast-error').count()) throw new Error('送出失敗：' + await toastText(ven));
  }
  // 先填今天 → 被擋
  await fillDay(d3, 5);
  const blocked = await submitDay(true);
  ok(blocked.includes('前面還有 2 天未送出'), '前一天未送出時擋下：' + blocked);
  await fillDay(d1, 10, 30, { progress: true, worker: true });
  if (shot) await ven.screenshot({ path: `${shot}/02-vendor-fill.png`, fullPage: true });
  await submitDay();
  await fillDay(d2, 20, 20);
  await submitDay();
  await fillDay(d3, 5);
  await submitDay();
  ok((await ven.locator('main').textContent()).includes('35'), '第三天累計 10+20+5=35');
  await ven.goto(`${URL0}#/case/${await caseId(ven)}`);
  const venZip = await download(ven, async () => { await ven.getByRole('button', { name: '傳給監造' }).click(); await modalBtn(ven, '只傳新增的'); });

  // ---- 竄改檔案應被拒 ----
  const z = await JSZip.loadAsync(fs.readFileSync(venZip));
  const j = JSON.parse(await z.file('data.json').async('string'));
  j.versions[0].data.items[0].today = '999';
  z.file('data.json', JSON.stringify(j));
  const bad = path.join(tmp, 'tampered.zip');
  fs.writeFileSync(bad, await z.generateAsync({ type: 'nodebuffer' }));
  await importFile(sup, bad);
  await sup.waitForSelector('.toast-error');
  ok((await toastText(sup)).includes('檢查碼不符'), '竄改後檢查碼不符被拒');
  // 竄改後連檢查碼一起重算 → 雜湊不符被拒
  const bytes = new TextEncoder().encode(JSON.stringify(j));
  const crypto = await import('node:crypto');
  z.file('checksum.sha256', crypto.createHash('sha256').update(bytes).digest('hex'));
  z.file('data.json', bytes);
  fs.writeFileSync(bad, await z.generateAsync({ type: 'nodebuffer' }));
  await importFile(sup, bad);
  ok((await toastText(sup)).includes('整個檔案拒絕匯入'), '重算檢查碼的竄改仍被雜湊擋下，整檔拒絕');

  // ---- 監造匯入、審核 ----
  await importFile(sup, venZip);
  const rep = await sup.locator('.modal').textContent();
  ok(rep.includes('新增 3 筆'), '監造匯入 3 筆：' + rep.replace(/\s+/g, ' '));
  await modalBtn(sup, '好');
  // 再匯入一次 → 全部相同略過
  await importFile(sup, venZip);
  const rep2 = await sup.locator('.modal').textContent();
  ok(!rep2.includes('新增') && rep2.includes('3 筆與本機相同'), '重複匯入不覆蓋：' + rep2.replace(/\s+/g, ' '));
  await modalBtn(sup, '好');
  const cid = await caseId(sup, true);
  await sup.goto(`${URL0}#/case/${cid}/day/${d1}`); await sup.waitForSelector('main .card, main table, main p');
  const s1 = sup.locator('.review .line', { hasText: '一、施工項目' });
  await s1.getByText('不符').click();
  await s1.locator('input.input').fill('模板數量與現場不符，請核實');
  if (shot) await sup.screenshot({ path: `${shot}/03-review.png`, fullPage: true });
  await sup.getByRole('button', { name: '退回' }).click();
  await sign(sup);
  await skipReport(sup);
  await sup.waitForSelector('.chip-returned');
  for (const d of [d2, d3]) {
    await sup.goto(`${URL0}#/case/${cid}/day/${d}`); await sup.waitForSelector('main .card, main table, main p');
    await sup.getByRole('button', { name: '同意' }).click();
    await sign(sup);
    await skipReport(sup);
    await sup.waitForSelector('.chip-approved');
  }
  await sup.goto(`${URL0}#/case/${cid}`); await sup.waitForSelector('main .card, main table, main p');
  const supZip = await download(sup, async () => { await sup.getByRole('button', { name: /傳給廠商/ }).click(); await modalBtn(sup, '只傳新增的'); });

  // ---- 廠商收到審核，修正第一天 ----
  await ven.goto(URL0);
  await importFile(ven, supZip);
  ok((await ven.locator('.modal').textContent()).includes('套用 3 筆審核結果'), '廠商套用 3 筆審核');
  await modalBtn(ven, '好');
  await ven.goto(`${URL0}#/case/${cid}/day/${d1}`);
  await ven.waitForFunction(() => document.querySelector('main')?.textContent.includes('第 1 版已被退回'), null, { timeout: 10000 }).catch(() => {});
  ok((await ven.locator('main').textContent()).includes('第 1 版已被退回'), '廠商看到退回說明');
  await ven.locator('.line', { hasText: '模板工程' }).locator('input[type=number]').fill('12');
  await ven.waitForTimeout(1800);
  await submitDay();
  await ven.goto(`${URL0}#/case/${cid}/day/${d3}`); await ven.waitForSelector('main .card, main table, main p');
  const t3 = await ven.locator('main').textContent();
  ok(t3.includes('累計值已於') && t3.includes('重新計算'), '已同意日誌加註累計重算');
  ok(/模板工程.*?37/.test(t3.replace(/\s+/g, '')), '第三天累計更新為 12+20+5=37');
  const pdfOk = await download(ven, async () => { await ven.getByRole('button', { name: '輸出 PDF' }).click(); await modalBtn(ven, '含附頁'); });
  ok(path.basename(pdfOk).endsWith('_施工日誌_林邊集會所_定稿.pdf'), '已同意日誌 PDF 標定稿 ' + path.basename(pdfOk));
  ok(fs.statSync(pdfOk).size < 600000, `PDF 只嵌入用到的字（${Math.round(fs.statSync(pdfOk).size / 1024)} KB）`);
  if (shot) fs.copyFileSync(pdfOk, `${shot}/final.pdf`);
  await ven.goto(`${URL0}#/case/${cid}/day/${d1}`); await ven.waitForSelector('main .card');
  const pdfDraft = await download(ven, async () => { await ven.getByRole('button', { name: '輸出 PDF' }).click(); await modalBtn(ven, '只有官方格式'); });
  ok(/_v2\.pdf$/.test(pdfDraft), '未同意日誌 PDF 標版次 ' + path.basename(pdfDraft));
  if (shot) fs.copyFileSync(pdfDraft, `${shot}/draft.pdf`);
  await ven.goto(`${URL0}#/case/${cid}/day/${d1}/v1`); await ven.waitForSelector('main .card, main table, main p');
  ok((await ven.locator('main').textContent()).includes('這是舊版本'), '舊版保留可檢視');
  await ven.goto(`${URL0}#/case/${cid}/changes`); await ven.waitForSelector('main .card, main table, main p');
  const ch = await ven.locator('main').textContent();
  ok(ch.includes('施工項目／模板工程／本日') && ch.includes('10 → 12'), '變更紀錄有舊值→新值');
  if (shot) await ven.screenshot({ path: `${shot}/04-changes.png`, fullPage: true });

  // ---- 停工批次登記（明天之後不能登記；這裡用重送驗證已足，另測未來日期被擋） ----
  await ven.goto(`${URL0}#/case/${cid}`); await ven.waitForSelector('main .card, main table, main p');
  const v2zip = await download(ven, async () => { await ven.getByRole('button', { name: '傳給監造' }).click(); await modalBtn(ven, '只傳新增的'); });
  const v2j = JSON.parse(await (await JSZip.loadAsync(fs.readFileSync(v2zip))).file('data.json').async('string'));
  ok(v2j.versions.length === 1 && v2j.versions[0].version === 2, `增量交換只含新的第 2 版（${v2j.versions.length} 筆）`);
  await sup.goto(URL0 + "#/");
  await importFile(sup, v2zip);
  ok((await sup.locator('.modal').textContent()).includes('新增 1 筆'), '監造收到第 2 版');
  await modalBtn(sup, '好');
  await sup.goto(`${URL0}#/case/${cid}/changes`); await sup.waitForSelector('main .card, main table, main p');
  ok((await sup.locator('main').textContent()).includes('10 → 12'), '監造也看得到變更紀錄');

  // ---- 備份 ----
  await sup.goto(`${URL0}#/settings`);
  const bk = await download(sup, () => sup.getByRole('button', { name: '產生備份檔' }).click());
  ok(/_施工日誌備份\.zip$/.test(bk), '備份檔產生 ' + path.basename(bk));
  if (shot) { await sup.goto(`${URL0}#/case/${cid}`); await sup.waitForSelector('main .card, main table, main p'); await sup.screenshot({ path: `${shot}/05-case-sup.png`, fullPage: true }); }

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
