// 端對端（第三階段）：附頁照片、Word 輸出、增量交換與漏收補傳、照片防竄改、備份還原含照片、資料庫升級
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
const PORT = 8767;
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

// 產生測試照片（PIL），EXIF 拍攝時間分別是 d1 與 d1 前 10 天
const d0 = addDays(today, -1);
const dOld = addDays(today, -11);
function makeJpeg(file, date, color) {
  const py = `from PIL import Image\nim=Image.new('RGB',(2400,1800),'${color}')\nex=Image.Exif()\nex[0x0132]='${date.replace(/-/g, ':')} 09:30:00'\nim.save('${file}',quality=90,exif=ex)`;
  const r = spawnSync('python3', ['-c', py]);
  if (r.status) throw new Error(String(r.stderr));
}
const img1 = path.join(tmp, 'a.jpg');
const img2 = path.join(tmp, 'b.jpg');

try {
  makeJpeg(img1, d0, '#5a8');
  makeJpeg(img2, dOld, '#a85');
  // ---- 舊版資料庫（v1）升級 ----
  const old = await newPage();
  await old.goto(URL0 + 'manifest.webmanifest');
  await old.evaluate(async () => {
    const req = indexedDB.open('site-diary', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('cases', { keyPath: 'id' });
      db.createObjectStore('versions', { keyPath: 'id' }).createIndex('caseId', 'caseId');
      db.createObjectStore('changes', { keyPath: 'id' }).createIndex('caseId', 'caseId');
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    await new Promise((r) => { const t = db.transaction('cases', 'readwrite'); t.objectStore('cases').put({ id: 'old1', role: 'vendor', format: 'PCC4', name: '舊資料工程', shortName: '舊', contractor: '舊營造', startDate: '2026-01-01', items: [], itemVersions: [], materials: [], extensions: [], settingsVersion: 1, updatedAt: '2026-01-01' }); t.oncomplete = r; });
    db.close();
  });
  await old.goto(URL0);
  await old.waitForSelector('.card.clickable');
  ok((await old.locator('main').textContent()).includes('舊資料工程'), '舊版資料庫升級後資料還在');
  ok(await old.evaluate(async () => { const r = indexedDB.open('site-diary'); const db = await new Promise((x) => { r.onsuccess = () => x(r.result); }); const v = db.version; const has = db.objectStoreNames.contains('photos'); db.close(); return v === 3 && has; }), '資料庫升到最新版並有照片區');

  // ---- 監造建案（開工 d0） ----
  const sup = await newPage();
  await sup.getByRole('button', { name: '切換監造模式' }).click();
  await prompt(sup, '1234'); await prompt(sup, '1234');
  await sup.getByRole('button', { name: '＋ 建立案件' }).click();
  await field(sup, '工程名稱').fill('照片測試新建工程');
  await field(sup, '工程簡稱').fill('照片測試');
  await sup.locator('.field', { hasText: '承攬廠商' }).locator('input').fill('測試營造有限公司');
  await field(sup, '工地主任').fill('王工地');
  await field(sup, '開工日期').fill(d0);
  await field(sup, '核定工期').fill('120');
  await sup.getByRole('button', { name: '＋ 手動新增' }).click();
  const r1 = sup.locator('.item-row').nth(0);
  await r1.locator('input[placeholder=工項名稱]').fill('模板工程');
  await r1.locator('input[placeholder=單位]').fill('m2');
  await r1.locator('input[placeholder=契約數量]').fill('100');
  await sup.getByRole('button', { name: '鎖定並產生設定包' }).click();
  const settingsZip = await download(sup, () => modalBtn(sup, '鎖定並產生'));
  const cid = await caseId(sup);

  // ---- 廠商：第一天加照片 ----
  const ven = await newPage();
  await importFile(ven, settingsZip);
  await modalBtn(ven, '好');
  await ven.goto(`${URL0}#/case/${cid}/day/${d0}`);
  await ven.waitForSelector('.line');
  await ven.locator('.line', { hasText: '模板工程' }).locator('input[type=number]').fill('10');
  const [fc] = await Promise.all([ven.waitForEvent('filechooser'), ven.getByRole('button', { name: '從相簿選' }).click()]);
  await fc.setFiles([img1, img2]);
  await ven.waitForSelector('.modal');
  ok((await ven.locator('.modal').textContent()).includes(dOld), '拍攝日期不同時提醒（' + dOld + '）');
  await modalBtn(ven, '仍要加入');
  await ven.waitForFunction(() => document.querySelectorAll('.photo img').length === 2);
  ok(true, '加入 2 張照片並顯示縮圖');
  await ven.locator('.photo textarea').nth(0).fill('一樓柱模板組立');
  await ven.locator('.photo textarea').nth(1).fill('材料進場');
  await ven.locator('.photo').nth(1).getByRole('button', { name: '↑' }).click();
  await ven.waitForFunction(() => document.querySelectorAll('.photo textarea')[0]?.value === '材料進場');
  ok(true, '照片可以調整順序');
  const sizes = await ven.evaluate(async () => {
    const r = indexedDB.open('site-diary'); const db = await new Promise((x) => { r.onsuccess = () => x(r.result); });
    const all = await new Promise((x) => { const q = db.transaction('photos').objectStore('photos').getAll(); q.onsuccess = () => x(q.result); });
    db.close();
    return all.map((p) => [p.w, p.h, p.bytes.byteLength]);
  });
  ok(sizes.length === 2 && sizes.every(([w, h]) => Math.max(w, h) === 1600), '照片縮到長邊 1600（' + JSON.stringify(sizes) + '）');
  if (shot) await ven.screenshot({ path: `${shot}/s3-photos-edit.png`, fullPage: true });
  await ven.waitForTimeout(1800);
  await submitDay(ven);

  // 檢視畫面
  await ven.waitForFunction(() => document.querySelectorAll('.photo img').length === 2);
  ok((await ven.locator('main').textContent()).includes('照片1：材料進場'), '檢視畫面顯示照片與說明');

  // ---- Word 輸出 ----
  const docx = await download(ven, async () => { await ven.getByRole('button', { name: '輸出 Word' }).click(); await modalBtn(ven, '含附頁'); });
  ok(/_施工日誌_照片測試_v1\.docx$/.test(docx), 'Word 檔名 ' + path.basename(docx));
  const dz = await JSZip.loadAsync(fs.readFileSync(docx));
  const media = Object.keys(dz.files).filter((n) => n.startsWith('word/media/'));
  ok(media.filter((n) => n.endsWith('.jpeg')).length === 2 && media.some((n) => n.endsWith('.png')), 'Word 內含 2 張照片與簽名（' + media.join(',') + '）');
  const docXml = await dz.file('word/document.xml').async('string');
  ok(docXml.includes('一樓柱模板組立') && docXml.includes('公共工程施工日誌'), 'Word 內容含照片說明與表頭');
  ok((await dz.file('word/footer1.xml').async('string')).includes('編輯參考用，正式紀錄以 PDF 為準'), 'Word 頁尾註記');
  ok((await dz.file('word/styles.xml').async('string')).includes('Microsoft JhengHei'), 'Word 字型為微軟正黑體');
  ok((await dz.file('word/header1.xml').async('string')).includes('草稿'), '未核定 Word 標草稿');
  if (shot) fs.copyFileSync(docx, `${shot}/s3.docx`);
  const pdf = await download(ven, async () => { await ven.getByRole('button', { name: '輸出 PDF' }).click(); await modalBtn(ven, '含附頁'); });
  const imgCount = (fs.readFileSync(pdf, 'latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  ok(imgCount === 4, `PDF 含 2 張照片＋簽名（簽名透明度另佔 1 張）（${imgCount} 張圖，${Math.round(fs.statSync(pdf).size / 1024)} KB）`);
  if (shot) fs.copyFileSync(pdf, `${shot}/s3.pdf`);

  // ---- 交換：第一包監造沒收到 ----
  await ven.goto(`${URL0}#/case/${cid}`); await ven.waitForSelector('.days');
  const z1 = await download(ven, async () => { await ven.getByRole('button', { name: '傳給監造' }).click(); await modalBtn(ven, '只傳新增的'); });
  const z1z = await JSZip.loadAsync(fs.readFileSync(z1));
  ok(Object.keys(z1z.files).filter((n) => /^photos\/[0-9a-f]{64}\.jpg$/.test(n)).length === 2, '交換檔附上 2 張照片');
  // 第二天，不加照片
  await ven.goto(`${URL0}#/case/${cid}/day/${today}`);
  await ven.waitForSelector('.line');
  await ven.locator('.line', { hasText: '模板工程' }).locator('input[type=number]').fill('5');
  await ven.waitForTimeout(1800);
  await submitDay(ven);
  await ven.goto(`${URL0}#/case/${cid}`); await ven.waitForSelector('.days');
  await ven.getByRole('button', { name: '傳給監造' }).click();
  await ven.waitForSelector('.modal');
  ok((await ven.locator('.modal').textContent()).includes('新增或有變動：1 筆'), '只算上次之後新增的 1 筆');
  const z2 = await download(ven, () => modalBtn(ven, '只傳新增的'));
  const z2j = JSON.parse(await (await JSZip.loadAsync(fs.readFileSync(z2))).file('data.json').async('string'));
  ok(z2j.versions.length === 1 && z2j.versions[0].date === today, '第二包只有第二天');

  await sup.goto(`${URL0}#/case/${cid}`); await sup.waitForSelector('.days');
  await importFile(sup, z2);
  const rep = await sup.locator('.modal').textContent();
  ok(rep.includes('還沒收到 1 天的日誌') && rep.includes(d0), '監造匯入時發現漏收的日期');
  await modalBtn(sup, '好');

  // ---- 全部重傳 ----
  await ven.getByRole('button', { name: '傳給監造' }).click();
  const z3 = await download(ven, () => modalBtn(ven, '全部重傳'));
  const z3z = await JSZip.loadAsync(fs.readFileSync(z3));
  const z3j = JSON.parse(await z3z.file('data.json').async('string'));
  ok(z3j.versions.length === 2, '全部重傳含 2 天');
  // 竄改照片 → 整個檔案拒絕
  const pname = Object.keys(z3z.files).find((n) => n.startsWith('photos/') && n.endsWith('.jpg'));
  const tz = await JSZip.loadAsync(fs.readFileSync(z3));
  const pb = await tz.file(pname).async('uint8array'); pb[pb.length - 10] ^= 0xff;
  tz.file(pname, pb);
  const bad = path.join(tmp, 'tamper-photo.zip');
  fs.writeFileSync(bad, await tz.generateAsync({ type: 'nodebuffer' }));
  await importFile(sup, bad);
  await sup.waitForSelector('.toast-error');
  ok((await sup.locator('.toast-error').last().textContent()).includes('照片被修改過'), '照片被改過整個檔案拒絕');
  await importFile(sup, z3);
  const rep3 = await sup.locator('.modal').textContent();
  ok(rep3.includes('新增 1 筆') && rep3.includes('收到 2 張照片') && !rep3.includes('還沒收到'), '補傳後收齊（' + rep3.replace(/\s+/g, ' ') + '）');
  await modalBtn(sup, '好');
  await sup.goto(`${URL0}#/case/${cid}/day/${d0}`);
  await sup.waitForFunction(() => document.querySelectorAll('.photo img').length === 2);
  ok(true, '監造看得到照片');
  if (shot) await sup.screenshot({ path: `${shot}/s3-photos-sup.png`, fullPage: true });

  // ---- 監造同意 → Word 定稿 ----
  await sup.getByRole('button', { name: '同意' }).click();
  await sign(sup);
  await skipReport(sup);
  await sup.waitForSelector('.chip-approved');
  const fin = await download(sup, async () => { await sup.getByRole('button', { name: '輸出 Word' }).click(); await modalBtn(sup, '只有官方格式'); });
  ok(/_定稿\.docx$/.test(fin), '核定後 Word 標定稿 ' + path.basename(fin));
  const fz = await JSZip.loadAsync(fs.readFileSync(fin));
  ok(!(await fz.file('word/header1.xml').async('string')).includes('草稿'), '定稿 Word 沒有草稿字樣');
  ok(!Object.keys(fz.files).some((n) => n.endsWith('.jpeg')), '只有官方格式時不放照片');

  // ---- 備份還原含照片 ----
  await sup.goto(`${URL0}#/settings`);
  const bk = await download(sup, () => sup.getByRole('button', { name: '產生備份檔' }).click());
  const bz = await JSZip.loadAsync(fs.readFileSync(bk));
  ok(Object.keys(bz.files).filter((n) => n.startsWith('photos/') && n.endsWith('.jpg')).length === 2, '備份檔含照片');
  const fresh = await newPage();
  await fresh.goto(`${URL0}#/settings`);
  await fresh.waitForSelector('main .card');
  const [fc2] = await Promise.all([fresh.waitForEvent('filechooser'), fresh.getByRole('button', { name: '從備份還原' }).click()]);
  const bkA = path.join(tmp, 'bk.zip'); fs.copyFileSync(bk, bkA);
  await fc2.setFiles(bkA);
  await prompt(fresh, '還原');
  await fresh.waitForSelector('.toast');
  ok((await fresh.locator('.toast').last().textContent()).includes('2 張照片'), '還原後照片數正確');
  await fresh.goto(URL0); await fresh.waitForSelector('.card.clickable');
  await fresh.getByRole('button', { name: '切換監造模式' }).click();
  await prompt(fresh, '1234');
  await fresh.goto(`${URL0}#/case/${cid}/day/${d0}`);
  await fresh.waitForFunction(() => document.querySelectorAll('.photo img').length === 2);
  ok(true, '還原後照片可以顯示');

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
