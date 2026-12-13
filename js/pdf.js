// 施工日誌 PDF（官方格式：B14-4／附表四）
import * as M from './model.js';
import { renderLog, logMeta } from './render.js';
import { renderReport } from './report.js';

const MM = 72 / 25.4;
const PAGE = { w: 595.28, h: 841.89 };
const MARGIN = { left: 20 * MM, right: 15 * MM, top: 15 * MM, bottom: 15 * MM, footer: 10 * MM };
const CONTENT_W = PAGE.w - MARGIN.left - MARGIN.right;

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
  text(str, { size = 10, align = 'left', indent = 0, x = MARGIN.left + indent, w = CONTENT_W - indent, gap = 2 } = {}) {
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
  // ---- 共用排版介面 ----
  title(t, formLabel) {
    this.text(t, { size: 16, align: 'center' });
    this.y += 18;
    this.text(formLabel, { size: 11, align: 'right' });
    this.y -= 2;
  }
  space(pt) {
    this.y -= pt;
  }
  repeat(fn) {
    this.onBreak = fn;
  }
  async embed(bytes) {
    const b = new Uint8Array(bytes);
    return b[0] === 0x89 ? this.pdf.embedPng(b) : this.pdf.embedJpg(b);
  }
  async sign(label, bytes, note) {
    this.signRow(label, bytes ? await this.embed(bytes) : null, note);
  }
  // 照片：每列 2 張，圖下印說明
  async photos(list) {
    const { rgb } = globalThis.PDFLib;
    const pad = 4;
    const colW = CONTENT_W / 2;
    const boxH = 205;
    const size = 9;
    for (let i = 0; i < list.length; i += 2) {
      const pair = list.slice(i, i + 2);
      const caps = pair.map((p) => this.wrap(p.caption, colW - pad * 2, size));
      const capH = Math.max(...caps.map((x) => x.length)) * size * 1.25;
      const h = boxH + capH + pad * 3;
      this.ensure(h);
      for (let j = 0; j < pair.length; j++) {
        const x = MARGIN.left + j * colW;
        this.page.drawRectangle({ x, y: this.y - h, width: colW, height: h, borderColor: rgb(0, 0, 0), borderWidth: 0.6 });
        const p = pair[j];
        const bw = colW - pad * 2;
        if (p.bytes) {
          let img = null;
          try { img = await this.embed(p.bytes); } catch { img = null; }
          if (img) {
            const k = Math.min(bw / img.width, boxH / img.height);
            const iw = img.width * k;
            const ih = img.height * k;
            this.page.drawImage(img, { x: x + pad + (bw - iw) / 2, y: this.y - pad - boxH + (boxH - ih) / 2, width: iw, height: ih });
          }
        } else {
          const t = '（照片檔不在這支手機）';
          this.page.drawText(t, { x: x + pad + (bw - this.font.widthOfTextAtSize(t, size)) / 2, y: this.y - pad - boxH / 2, size, font: this.font, color: rgb(0.4, 0.4, 0.4) });
        }
        let ty = this.y - pad * 2 - boxH;
        for (const ln of caps[j]) {
          this.page.drawText(ln, { x: x + pad, y: ty - size, size, font: this.font, color: rgb(0, 0, 0) });
          ty -= size * 1.25;
        }
      }
      if (pair.length === 1) {
        this.page.drawRectangle({ x: MARGIN.left + colW, y: this.y - h, width: colW, height: h, borderColor: rgb(0, 0, 0), borderWidth: 0.6 });
      }
      this.y -= h;
    }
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

// 產生 PDF。opts.withAttachment：含附頁；opts.photos：Map(id → {bytes})；回傳 { bytes, name }
export async function buildLogPdf(c, allVersions, v, opts = {}) {
  const { PDFDocument } = globalThis.PDFLib;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(globalThis.fontkit);
  const font = await pdf.embedFont(await loadFont(), { subset: true });
  const meta = logMeta(c, v);
  pdf.setTitle(`${meta.title} ${v.date} 第${v.version}版`);
  pdf.setAuthor(c.contractor || '');
  pdf.setCreator('施工日誌 App');
  const L = new Layout(pdf, font, { watermark: !meta.isFinal, footerText: meta.footerText });
  await renderLog(L, c, allVersions, v, opts);
  L.footers();
  const bytes = await pdf.save();
  return { bytes, name: M.exportFileName(v.date, c.shortName, v.version, meta.isFinal, 'pdf') };
}

// 監造報表 PDF（附表五）。header：簽名時存下的表頭，草稿傳即時計算值
export async function buildReportPdf(c, rep, header) {
  const { PDFDocument } = globalThis.PDFLib;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(globalThis.fontkit);
  const font = await pdf.embedFont(await loadFont(), { subset: true });
  const isFinal = rep.status === 'signed';
  pdf.setTitle(`公共工程監造報表 ${rep.date} 第${rep.version}版`);
  pdf.setAuthor(c.supervisorOrg || '');
  pdf.setCreator('施工日誌 App');
  const L = new Layout(pdf, font, { watermark: !isFinal, footerText: `${c.shortName}｜監造報表｜${rep.date}｜第 ${rep.version} 版${isFinal ? '' : '｜草稿'}` });
  await renderReport(L, c, rep, header);
  L.footers();
  const bytes = await pdf.save();
  return { bytes, name: M.exportFileName(rep.date, c.shortName, rep.version, isFinal, 'pdf', '監造報表') };
}
