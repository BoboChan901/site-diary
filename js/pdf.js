// 施工日誌 PDF（官方格式：B14-4／附表四）
import * as M from './model.js';

const MM = 72 / 25.4;
const PAGE = { w: 595.28, h: 841.89 };
const MARGIN = { left: 20 * MM, right: 15 * MM, top: 15 * MM, bottom: 15 * MM, footer: 10 * MM };
const CONTENT_W = PAGE.w - MARGIN.left - MARGIN.right;

const NOTES = {
  B144: [
    '註：1.依營造業法第三十二條第一項第二款規定，工地主任應按日填報施工日誌；本表檢送地方主管建築機關備查。',
    '2.本施工日誌格式僅供參考，原則應包含上開欄位，各主管建築機關得依工程性質及實際需要增訂之。',
    '3.施工前檢查事項所列工作應由依職業安全衛生管理辦法第三條規定所置職業安全衛生管理人員於每日施工前辦理並製作工地職業安全衛生施工前檢查紀錄表，工地主任負責督導及確認該事項完成後於施工日誌填載。',
    '4.重要事項紀錄包含：（1）起造人及監造人指示。（2）工地遇緊急異常狀況之通報處理情形。（3）本日是否由專任工程人員督察按圖施工、解決施工技術問題等。',
    '5.本工程依營造業法第三十條第一項規定須置工地主任者，由工地主任簽章；免置工地主任者，則由營造業法第三十二條第二項所定之人員簽章。',
  ],
  PCC4: [
    '註：1.依營造業法第32條第1項第2款規定，工地主任應按日填報施工日誌',
    '2.本施工日誌格式僅供參考，惟原則應包含上開欄位，各機關亦得依工程性質及契約約定事項自行增訂之。',
    '3.本工程依營造業法第30條規定須置工地主任者，由工地主任簽章；依上開規定免置工地主任者，則由營造業法第32條第2項所定之人員簽章。廠商非屬營造業者，由工地負責人簽章。',
    '4.契約工期如有修正，應填修正後之契約工期，含展延工期及不計工期天數；如有依契約變更設計，預定進度及實際進度應填變更設計後計算之進度。',
    '5.上開重要事項記錄包含（1）主辦機關及監造單位指示（2）工地遇緊急異常狀況之通報處理情形（3）本日是否由專任工程人員督察按圖施工、解決施工技術問題等。',
    '6.上開施工前檢查事項所列工作應由職業安全衛生管理辦法第3條規定所置職業安全衛生人員於每日施工前辦理(檢查紀錄參考範例如附工地職業安全衛生施工前檢查紀錄表)，工地主任負責督導及確認該事項完成後於施工日誌填載。',
    '7.公共工程屬建築物者，請依內政部最新訂頒之「建築物施工日誌」填寫。',
  ],
};

let fontBytesP = null;
function loadFont() {
  if (!fontBytesP) {
    fontBytesP = fetch(new URL('../fonts/NotoSansTC-Regular.ttf', import.meta.url)).then((r) => {
      if (!r.ok) throw new Error('字型載入失敗，請連上網路後重新開啟一次');
      return r.arrayBuffer();
    });
  }
  return fontBytesP;
}

const box = (v) => (v ? '■' : '□');
const fmtNum = (n) => {
  if (n === '' || n === null || n === undefined) return '';
  const x = Number(n);
  if (!Number.isFinite(x)) return String(n);
  return String(Math.round(x * 10000) / 10000);
};
function rocParts(s) {
  if (!s) return ['', '', ''];
  const [y, m, d] = s.split('-').map(Number);
  return [y - 1911, m, d];
}
function rocFull(s) {
  if (!s) return '　　年　　月　　日';
  const [y, m, d] = rocParts(s);
  return `${y} 年 ${m} 月 ${d} 日`;
}

class Layout {
  constructor(pdf, font, { watermark, footerText }) {
    this.pdf = pdf;
    this.font = font;
    this.watermark = watermark;
    this.footerText = footerText;
    this.pages = [];
    this.onBreak = null;
    this.newPage();
  }
  newPage() {
    this.page = this.pdf.addPage([PAGE.w, PAGE.h]);
    this.pages.push(this.page);
    this.y = PAGE.h - MARGIN.top;
    if (this.watermark) this.drawWatermark(this.page);
  }
  drawWatermark(page) {
    const { rgb, degrees } = globalThis.PDFLib;
    const size = 150;
    const t = '草稿';
    const w = this.font.widthOfTextAtSize(t, size);
    const k = Math.SQRT1_2;
    // 以頁面中心為中心旋轉 45 度
    const cx = PAGE.w / 2 - (w / 2) * k + (size * 0.35) * k;
    const cy = PAGE.h / 2 - (w / 2) * k - (size * 0.35) * k;
    page.drawText(t, { x: cx, y: cy, size, font: this.font,
      color: rgb(0.75, 0.75, 0.75), opacity: 0.35, rotate: degrees(45) });
  }
  wrap(text, width, size) {
    const out = [];
    for (const para of String(text ?? '').split('\n')) {
      let line = '';
      for (const ch of [...para]) {
        if (this.font.widthOfTextAtSize(line + ch, size) > width && line) { out.push(line); line = ch; }
        else line += ch;
      }
      out.push(line);
    }
    return out;
  }
  ensure(h) {
    if (this.y - h < MARGIN.bottom) {
      this.newPage();
      if (this.onBreak) this.onBreak();
    }
  }
  text(str, { size = 10, align = 'left', x = MARGIN.left, w = CONTENT_W, gap = 2 } = {}) {
    const { rgb } = globalThis.PDFLib;
    const lines = this.wrap(str, w, size);
    for (const ln of lines) {
      this.ensure(size + gap);
      const tw = this.font.widthOfTextAtSize(ln, size);
      const tx = align === 'center' ? x + (w - tw) / 2 : align === 'right' ? x + w - tw : x;
      this.page.drawText(ln, { x: tx, y: this.y - size, size, font: this.font, color: rgb(0, 0, 0) });
      this.y -= size + gap;
    }
  }
  // cells: [{ t, f(寬度比例), align, size, img:{image,h}, minLines }]
  row(cells, { minH = 0, pad = 2.2, size = 10, noBreak = false } = {}) {
    const { rgb } = globalThis.PDFLib;
    const total = cells.reduce((s, c) => s + (c.f || 1), 0);
    const widths = cells.map((c) => (CONTENT_W * (c.f || 1)) / total);
    const lh = (s) => s * 1.25;
    const prepared = cells.map((c, i) => {
      const s = c.size || size;
      const lines = this.wrap(c.t ?? '', widths[i] - pad * 2, s);
      let h = lines.length * lh(s) + pad * 2;
      if (c.img) h = Math.max(h, c.img.h + pad * 2 + (c.t ? lines.length * lh(s) : 0));
      if (c.minLines) h = Math.max(h, c.minLines * lh(s) + pad * 2);
      return { ...c, s, lines, h };
    });
    const h = Math.max(minH, ...prepared.map((p) => p.h));
    if (!noBreak) this.ensure(h);
    let x = MARGIN.left;
    prepared.forEach((p, i) => {
      const w = widths[i];
      this.page.drawRectangle({ x, y: this.y - h, width: w, height: h, borderColor: rgb(0, 0, 0), borderWidth: 0.6 });
      let ty = this.y - pad;
      const valign = p.valign || (p.lines.length === 1 && !p.img ? 'middle' : 'top');
      if (valign === 'middle') ty = this.y - (h - p.lines.length * lh(p.s)) / 2;
      for (const ln of p.lines) {
        const tw = this.font.widthOfTextAtSize(ln, p.s);
        const align = p.align || 'left';
        const tx = align === 'center' ? x + (w - tw) / 2 : align === 'right' ? x + w - pad - tw : x + pad;
        this.page.drawText(ln, { x: tx, y: ty - p.s * 1.0, size: p.s, font: this.font, color: rgb(0, 0, 0) });
        ty -= lh(p.s);
      }
      if (p.img) {
        const iw = (p.img.image.width / p.img.image.height) * p.img.h;
        this.page.drawImage(p.img.image, { x: x + pad + (p.img.dx || 0), y: ty - p.img.h, width: iw, height: p.img.h });
      }
      x += w;
    });
    this.y -= h;
  }
  signRow(label, image, note) {
    const { rgb } = globalThis.PDFLib;
    const h = 46;
    this.ensure(h);
    const top = this.y;
    this.page.drawRectangle({ x: MARGIN.left, y: top - h, width: CONTENT_W, height: h, borderColor: rgb(0, 0, 0), borderWidth: 0.6 });
    this.page.drawText(label, { x: MARGIN.left + 3, y: top - 14, size: 10, font: this.font, color: rgb(0, 0, 0) });
    const lx = MARGIN.left + 6 + this.font.widthOfTextAtSize(label, 10);
    if (image) {
      const ih = 36;
      const iw = Math.min((image.width / image.height) * ih, CONTENT_W - (lx - MARGIN.left) - 10);
      this.page.drawImage(image, { x: lx, y: top - 4 - ih, width: iw, height: (iw / image.width) * image.height });
    }
    if (note) {
      const s = 8;
      this.page.drawText(note, { x: MARGIN.left + CONTENT_W - 4 - this.font.widthOfTextAtSize(note, s), y: top - h + 4, size: s, font: this.font, color: rgb(0.2, 0.2, 0.2) });
    }
    this.y -= h;
  }
  footers() {
    const { rgb } = globalThis.PDFLib;
    const n = this.pages.length;
    this.pages.forEach((pg, i) => {
      const t = `第 ${i + 1} 頁／共 ${n} 頁`;
      const s = 8;
      pg.drawText(t, { x: PAGE.w - MARGIN.right - this.font.widthOfTextAtSize(t, s), y: MARGIN.footer - s / 2, size: s, font: this.font, color: rgb(0.3, 0.3, 0.3) });
      if (this.footerText) pg.drawText(this.footerText, { x: MARGIN.left, y: MARGIN.footer - s / 2, size: s, font: this.font, color: rgb(0.3, 0.3, 0.3) });
    });
  }
}

// 產生 PDF。opts.withAttachment：含附頁；回傳 { bytes, name }
export async function buildLogPdf(c, allVersions, v, opts = {}) {
  const { PDFDocument } = globalThis.PDFLib;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(globalThis.fontkit);
  const font = await pdf.embedFont(await loadFont(), { subset: true });
  const isFinal = v.status === 'approved';
  const title = c.format === 'B144' ? '建築物施工日誌' : '公共工程施工日誌';
  pdf.setTitle(`${title} ${v.date} 第${v.version}版`);
  pdf.setAuthor(c.contractor || '');
  pdf.setCreator('施工日誌 App');

  const ofDay = allVersions.filter((x) => x.date === v.date);
  const isLatest = v.version === Math.max(...ofDay.map((x) => x.version));
  const d = v.data;
  const cum = isLatest ? M.cumulativeForDay(c, allVersions, v.date, d) : (v.snapshot || M.cumulativeForDay(c, allVersions, v.date, d));
  const L = new Layout(pdf, font, { watermark: !isFinal, footerText: `${c.shortName}｜${v.date}｜第 ${v.version} 版${isFinal ? '' : '｜草稿'}` });
  const reportNo = M.reportNo(c, v.date);

  // ---- 表頭 ----
  L.text(title, { size: 16, align: 'center' });
  L.y += 18;
  L.text(c.format === 'B144' ? 'B14-4' : '附表四', { size: 11, align: 'right' });
  L.y -= 2;
  L.text(`表報編號：${reportNo}`, { size: 10 });
  const [ry, rm, rd] = rocParts(d.fillDate || v.date);
  L.text(`本日天氣：上午：${d.weatherAM || ''}　　下午：${d.weatherPM || ''}　　　　填表日期：${ry} 年 ${rm} 月 ${rd} 日（星期${M.weekday(d.fillDate || v.date)}）`, { size: 10 });
  L.y -= 2;

  if (c.format === 'B144') {
    L.row([{ t: '工程名稱', f: 2.2, align: 'center' }, { t: c.name, f: 2.6 }, { t: '承造人', f: 2.2, align: 'center' }, { t: c.contractor, f: 2.6 }]);
    L.row([{ t: '建照／雜照號碼', f: 2.2, align: 'center' }, { t: `${c.permitWord || '　　　　'} 字第 ${c.permitNo || '　　　　'} 號`, f: 7.4, align: 'center' }]);
    L.row([{ t: '開工日期', f: 2.2, align: 'center' }, { t: rocFull(c.startDate), f: 2.6, align: 'center' }, { t: '核定竣工日期', f: 2.2, align: 'center' }, { t: rocFull(c.plannedEndDate), f: 2.6, align: 'center' }]);
  } else {
    const du = M.durationInfo(c, allVersions, v.date);
    L.row([{ t: '工程名稱', f: 2.5, align: 'center' }, { t: c.name, f: 2.4 }, { t: '承攬廠商名稱', f: 2.3, align: 'center' }, { t: c.contractor, f: 2.8 }]);
    L.row([
      { t: '核定工期', f: 1.2, align: 'center' }, { t: `${du.total} 天`, f: 1.3, align: 'right' },
      { t: '累計工期', f: 1.2, align: 'center' }, { t: `${du.used} 天`, f: 1.2, align: 'right' },
      { t: '剩餘工期', f: 1.2, align: 'center' }, { t: `${du.remaining} 天`, f: 1.1, align: 'right' },
      { t: '工期展延天數', f: 1.6, align: 'center', size: 9 }, { t: `${du.extension} 天`, f: 1.2, align: 'right' }]);
    L.row([{ t: '開工日期', f: 2.5, align: 'center' }, { t: rocFull(c.startDate), f: 2.4, align: 'center' }, { t: '完工日期', f: 2.3, align: 'center' }, { t: rocFull(c.plannedEndDate), f: 2.8, align: 'center' }]);
  }
  const progF = c.format === 'B144' ? [2.2, 2.6, 2.2, 2.6] : [2.5, 2.4, 2.3, 2.8];
  L.row([{ t: '預定進度(%)', f: progF[0], align: 'center' }, { t: fmtNum(d.plannedProgress), f: progF[1], align: 'center' },
    { t: '實際進度(%)', f: progF[2], align: 'center' }, { t: fmtNum(d.actualProgress), f: progF[3], align: 'center' }]);

  const isStop = d.type === 'stop';

  // ---- 一、施工項目 ----
  const itemCols = [2.8, 0.8, 1.2, 1.7, 1.7, 1.8];
  const itemHead = () => L.row(['施工項目', '單位', '契約數量', '本日完成數量', '累計完成數量', '備註'].map((t, i) => ({ t, f: itemCols[i], align: 'center' })));
  const itemRow = (it, label) => {
    const r = (d.items || []).find((x) => x.itemId === it.id) || {};
    const today = isStop ? '' : r.today;
    const q = cum.items[it.id] ?? 0;
    L.row([
      { t: label, f: itemCols[0] }, { t: it.lumpSum ? '式' : it.unit, f: itemCols[1], align: 'center' },
      { t: it.lumpSum ? '1' : fmtNum(it.contractQty), f: itemCols[2], align: 'right' },
      { t: today === '' || today === undefined ? '' : (it.lumpSum ? `${fmtNum(today)}%` : fmtNum(today)), f: itemCols[3], align: 'right' },
      { t: it.lumpSum ? `${fmtNum(q)}%` : fmtNum(q), f: itemCols[4], align: 'right' },
      { t: isStop ? '' : (r.remark || ''), f: itemCols[5] }]);
  };
  L.row([{ t: '一、依施工計畫書執行按圖施工概況（含約定之重要施工項目及完成數量等）：', f: 1 }]);
  L.onBreak = () => { L.row([{ t: '一、（續）', f: 1 }]); itemHead(); };
  itemHead();
  const dayItems = M.logItems(c, v.date);
  const normal = dayItems.filter((i) => !i.specialty);
  const special = dayItems.filter((i) => i.specialty);
  normal.forEach((it) => itemRow(it, it.name));
  for (let i = normal.length; i < 2; i++) L.row(itemCols.map((f) => ({ t: '', f })));
  L.row([{ t: '營造業專業工程特定施工項目', f: itemCols[0], size: 8 }, ...itemCols.slice(1).map((f) => ({ t: '', f }))]);
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  special.forEach((it, i) => itemRow(it, `${abc[i] || i + 1}.${it.name}`));
  for (let i = special.length; i < 2; i++) L.row([{ t: `${abc[i]}.`, f: itemCols[0] }, ...itemCols.slice(1).map((f) => ({ t: '', f }))]);

  // ---- 二、材料 ----
  const matHead = () => L.row(['材料名稱', '單位', '契約數量', '本日使用數量', '累計使用數量', '備註'].map((t, i) => ({ t, f: itemCols[i], align: 'center' })));
  L.onBreak = null;
  L.row([{ t: '二、工地材料管理概況（含約定之重要材料使用狀況及數量等）：', f: 1 }]);
  L.onBreak = () => { L.row([{ t: '二、（續）', f: 1 }]); matHead(); };
  matHead();
  c.materials.forEach((m) => {
    const r = (d.materials || []).find((x) => x.materialId === m.id) || {};
    L.row([{ t: m.name, f: itemCols[0] }, { t: m.unit, f: itemCols[1], align: 'center' }, { t: fmtNum(m.contractQty), f: itemCols[2], align: 'right' },
      { t: isStop ? '' : fmtNum(r.today), f: itemCols[3], align: 'right' }, { t: fmtNum(cum.materials[m.id] ?? 0), f: itemCols[4], align: 'right' },
      { t: isStop ? '' : (r.remark || ''), f: itemCols[5] }]);
  });
  for (let i = c.materials.length; i < 2; i++) L.row(itemCols.map((f) => ({ t: '', f })));

  // ---- 三、人員機具 ----
  const peCols = [1.4, 1.2, 1.4, 2.4, 1.5, 1.5];
  const peHead = () => L.row(['工別', '本日人數', '累計人數', '機具名稱', '本日使用數量', '累計使用數量'].map((t, i) => ({ t, f: peCols[i], align: 'center', size: i >= 4 ? 9 : 10 })));
  L.onBreak = null;
  L.row([{ t: '三、工地人員及機具管理（含約定之出工人數及機具使用情形及數量）：', f: 1 }]);
  L.onBreak = () => { L.row([{ t: '三、（續）', f: 1 }]); peHead(); };
  peHead();
  const ws = isStop ? [] : (d.workers || []).filter((w) => w.name);
  const es = isStop ? [] : (d.equipment || []).filter((w) => w.name);
  const n = Math.max(2, ws.length, es.length);
  for (let i = 0; i < n; i++) {
    const w = ws[i];
    const e = es[i];
    L.row([
      { t: w?.name || '', f: peCols[0] }, { t: w ? fmtNum(w.today || 0) : '', f: peCols[1], align: 'right' }, { t: w ? fmtNum(cum.workers[w.name] ?? 0) : '', f: peCols[2], align: 'right' },
      { t: e?.name || '', f: peCols[3] }, { t: e ? fmtNum(e.today || 0) : '', f: peCols[4], align: 'right' }, { t: e ? fmtNum(cum.equipment[e.name] ?? 0) : '', f: peCols[5], align: 'right' }]);
  }
  L.onBreak = null;

  // ---- 四～八 ----
  const sheetName = c.format === 'B144' ? '建築物施工日誌之技術士簽章表' : '公共工程施工日誌之技術士簽章表';
  L.row([{ t: `四、本日施工項目是否有須依「營造業專業工程特定施工項目應置之技術士種類、比率或人數標準表」規定應設置技術士之專業工程：${box(d.skilled === '有')}有 ${box(d.skilled !== '有')}無（此項如勾選"有"，則應填寫後附「${sheetName}」）`, f: 1 }]);
  const s = d.safety || {};
  L.row([{ t: [
    `五、工地職業安全衛生事項之督導、公共環境與安全之維護及其他工地行政事務${c.format === 'B144' ? '(註3)' : ''}：`,
    '(一)施工前檢查事項：',
    `　1.實施勤前教育(含工地預防災變及危害告知)：${box(s.briefing === '有')}有 ${box(s.briefing === '無')}無`,
    `　2.確認新進勞工是否提報勞工保險(或其他商業保險)資料及安全衛生教育訓練紀錄：${box(s.newWorker === '有')}有 ${box(s.newWorker === '無')}無 ${box(s.newWorker === '無新進勞工')}無新進勞工`,
    `　3.檢查勞工個人防護具：${box(s.ppe === '有')}有 ${box(s.ppe === '無')}無`,
    `(二)其他事項：${s.other || ''}`,
  ].join('\n'), f: 1 }]);
  L.row([{ t: `六、施工取樣試驗紀錄：${d.sampling || ''}`, f: 1 }]);
  L.row([{ t: `七、通知協力廠商辦理事項：${d.notifySubs || ''}`, f: 1 }]);
  const important = [isStop ? `【本日停工】${d.stop?.reason || ''}` : '', d.important || ''].filter(Boolean).join('\n');
  L.row([{ t: `八、重要事項${c.format === 'B144' ? '紀錄(註4)' : '記錄'}：${important}`, f: 1, minLines: 2 }]);

  // ---- 簽章 ----
  const signLabel = `簽章：【工地主任】${c.format === 'B144' ? '(註5)' : '（註3）'}：`;
  if (v.signature?.image) {
    const img = await pdf.embedPng(v.signature.image);
    const signedAt = new Date(v.signature.signedAt).toLocaleString('zh-TW', { hour12: false });
    L.signRow(signLabel, img, `${v.signature.signer || ''}　第 ${v.signature.version} 版　簽署時間 ${signedAt}`);
  } else {
    L.signRow(signLabel, null, '尚未簽署');
  }

  // ---- 加註與註 ----
  if (isLatest && v.recalcAt && v.status === 'approved') {
    const [, m2, d2] = rocParts(v.recalcAt);
    L.y -= 3;
    L.text(`※ 累計值已於${m2}月${d2}日重新計算`, { size: 9 });
  }
  L.y -= 3;
  for (const note of NOTES[c.format]) L.text(note, { size: 7, gap: 1.2, x: MARGIN.left + (note.startsWith('註') ? 0 : 12), w: CONTENT_W - (note.startsWith('註') ? 0 : 12) });

  // ---- 附頁 ----
  if (opts.withAttachment) {
    L.newPage();
    L.text(`${title}　附頁`, { size: 14, align: 'center' });
    L.text(`表報編號：${reportNo}　　日期：${rocFull(v.date)}（星期${M.weekday(v.date)}）　　工程名稱：${c.name}`, { size: 10 });
    L.y -= 2;
    L.row([{ t: '明日預定施工項目', f: 1, align: 'center' }]);
    L.row([{ t: d.tomorrow || '', f: 1, minLines: 6 }]);
    L.row([{ t: '施工照片', f: 1, align: 'center' }]);
    L.row([{ t: '（照片功能於第三階段提供）', f: 1, minLines: 4 }]);
  }

  L.footers();
  const bytes = await pdf.save();
  return { bytes, name: M.exportFileName(v.date, c.shortName, v.version, isFinal, 'pdf') };
}
