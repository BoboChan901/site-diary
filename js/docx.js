// 施工日誌 Word（.docx）：與 PDF 同一份排版，產生可編輯的表格；正式紀錄以 PDF 為準
import * as M from './model.js';
import { renderLog, logMeta } from './render.js';
import { renderReport } from './report.js';
import { imageSize } from './photo.js';

const TW = 1440 / 72; // 1pt = 20 twips
const EMU_PER_TW = 635;
const cm = (x) => Math.round((x / 2.54) * 1440);
const PAGE_W = 11906;
const PAGE_H = 16838;
const MARGIN = { left: cm(2), right: cm(1.5), top: cm(1.5), bottom: cm(1.5), header: cm(1), footer: cm(1) };
const CONTENT_W = PAGE_W - MARGIN.left - MARGIN.right;
const FONT = 'Microsoft JhengHei'; // 微軟正黑體（不嵌入，由開啟的電腦提供）

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // 去掉 XML 不允許的控制字元
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

function runs(text, { size = 10, color } = {}) {
  const rPr = `<w:rPr><w:sz w:val="${Math.round(size * 2)}"/><w:szCs w:val="${Math.round(size * 2)}"/>${color ? `<w:color w:val="${color}"/>` : ''}</w:rPr>`;
  return String(text ?? '').split('\n').map((ln, i) =>
    `${i ? `<w:r>${rPr}<w:br/></w:r>` : ''}<w:r>${rPr}<w:t xml:space="preserve">${esc(ln)}</w:t></w:r>`).join('');
}
function para(inner, { align = 'left', indent = 0, after = 0, keepNext = false } = {}) {
  const jc = align === 'center' ? '<w:jc w:val="center"/>' : align === 'right' ? '<w:jc w:val="right"/>' : '';
  return `<w:p><w:pPr>${keepNext ? '<w:keepNext/>' : ''}<w:spacing w:before="0" w:after="${Math.round(after * TW)}" w:line="240" w:lineRule="auto"/>${indent ? `<w:ind w:left="${Math.round(indent * TW)}"/>` : ''}${jc}</w:pPr>${inner}</w:p>`;
}

class DocxWriter {
  constructor({ footerText, draft }) {
    this.body = [];
    this.rows = []; // 連續的列合成同一個表格
    this.media = [];
    this.footerText = footerText;
    this.draft = draft;
    this.picId = 0;
  }
  flush() {
    if (!this.rows.length) return;
    // 各列的欄位邊界取聯集，當作表格格線；每格用 gridSpan 跨欄
    const edges = new Set([0, CONTENT_W]);
    const rows = this.rows.map((r) => {
      const total = r.cells.reduce((s, c) => s + (c.f || 1), 0);
      let acc = 0;
      const cells = r.cells.map((c) => {
        const a = Math.round((CONTENT_W * acc) / total);
        acc += c.f || 1;
        const b = Math.round((CONTENT_W * acc) / total);
        edges.add(a); edges.add(b);
        return { ...c, a, b };
      });
      return { ...r, cells };
    });
    const grid = [...edges].sort((x, y) => x - y);
    const idx = new Map(grid.map((g, i) => [g, i]));
    const gridXml = grid.slice(1).map((g, i) => `<w:gridCol w:w="${g - grid[i]}"/>`).join('');
    const rowXml = rows.map((r) => {
      const trH = r.minH ? `<w:trHeight w:val="${Math.round(r.minH * TW)}" w:hRule="atLeast"/>` : '';
      const cells = r.cells.map((c) => {
        const span = idx.get(c.b) - idx.get(c.a);
        const lines = String(c.t ?? '').split('\n').length;
        const valign = c.valign || (lines === 1 && !c.xml ? 'center' : 'top');
        let content = c.xml || para(runs(c.t, { size: c.size || 10 }), { align: c.align });
        if (c.minLines && lines < c.minLines) content += para('').repeat(c.minLines - lines);
        return `<w:tc><w:tcPr><w:tcW w:w="${c.b - c.a}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}<w:vAlign w:val="${valign}"/></w:tcPr>${content}</w:tc>`;
      }).join('');
      return `<w:tr><w:trPr><w:cantSplit/>${trH}</w:trPr>${cells}</w:tr>`;
    }).join('');
    const border = (k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`;
    this.body.push(`<w:tbl><w:tblPr><w:tblW w:w="${CONTENT_W}" w:type="dxa"/><w:tblLayout w:type="fixed"/>`
      + `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders>`
      + `<w:tblCellMar><w:top w:w="28" w:type="dxa"/><w:left w:w="57" w:type="dxa"/><w:bottom w:w="28" w:type="dxa"/><w:right w:w="57" w:type="dxa"/></w:tblCellMar>`
      + `</w:tblPr><w:tblGrid>${gridXml}</w:tblGrid>${rowXml}</w:tbl>`);
    this.rows = [];
  }
  push(xml) {
    this.flush();
    this.body.push(xml);
  }
  // ---- 共用排版介面 ----
  title(t, formLabel) {
    this.push(para(runs(formLabel, { size: 11 }), { align: 'right' }));
    this.push(para(runs(t, { size: 16 }), { align: 'center', after: 4 }));
  }
  text(str, { size = 10, align = 'left', indent = 0 } = {}) {
    this.push(para(runs(str, { size }), { align, indent }));
  }
  space(pt) {
    this.push(`<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${Math.max(20, Math.round(pt * TW))}" w:lineRule="exact"/></w:pPr></w:p>`);
  }
  row(cells, opts = {}) {
    this.rows.push({ cells, minH: opts.minH });
  }
  repeat() { /* Word 自行分頁 */ }
  newPage() {
    this.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  }
  image(bytes, maxW, maxH) {
    const sz = imageSize(bytes);
    if (!sz) return '';
    const ext = sz.type === 'png' ? 'png' : 'jpeg';
    this.media.push({ name: `image${this.media.length + 1}.${ext}`, bytes });
    const rid = `rIdImg${this.media.length}`;
    const k = Math.min(maxW / sz.w, maxH / sz.h);
    const cx = Math.round(sz.w * k * EMU_PER_TW);
    const cy = Math.round(sz.h * k * EMU_PER_TW);
    const id = ++this.picId;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="圖片 ${id}"/>`
      + '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
      + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>'
      + `<pic:nvPicPr><pic:cNvPr id="${id}" name="${this.media[this.media.length - 1].name}"/><pic:cNvPicPr/></pic:nvPicPr>`
      + `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`
      + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  }
  async sign(label, bytes, note) {
    const img = bytes ? this.image(bytes, CONTENT_W * 0.5, 36 * TW) : '';
    const xml = para(runs(label) + img) + (note ? para(runs(note, { size: 8, color: '333333' }), { align: 'right' }) : '');
    this.rows.push({ cells: [{ f: 1, xml, valign: 'top' }], minH: 46 });
  }
  async photos(list) {
    const colW = CONTENT_W / 2 - 114;
    for (let i = 0; i < list.length; i += 2) {
      const pair = list.slice(i, i + 2);
      const cells = pair.map((p) => {
        const img = p.bytes ? this.image(p.bytes, colW, cm(6.5)) : '';
        const pic = img ? para(img, { align: 'center' }) : para(runs('（照片檔不在這支手機）', { size: 9, color: '666666' }), { align: 'center' });
        return { f: 1, xml: pic + para(runs(p.caption, { size: 9 })), valign: 'top' };
      });
      if (cells.length === 1) cells.push({ f: 1, t: '' });
      this.rows.push({ cells });
    }
  }
  // ---- 組檔 ----
  async build() {
    this.flush();
    const JSZip = globalThis.JSZip;
    const zip = new JSZip();
    const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
    const sect = '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/>'
      + `<w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/><w:pgMar w:top="${MARGIN.top}" w:right="${MARGIN.right}" w:bottom="${MARGIN.bottom}" w:left="${MARGIN.left}" w:header="${MARGIN.header}" w:footer="${MARGIN.footer}" w:gutter="0"/></w:sectPr>`;
    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}><w:body>${this.body.join('')}${sect}</w:body></w:document>`);
    const header = this.draft ? para(runs('草稿（尚未核定）', { size: 14, color: 'C00000' }), { align: 'right' }) : para('');
    zip.file('word/header1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr ${NS}>${header}</w:hdr>`);
    const fld = (instr) => `<w:fldSimple w:instr=" ${instr} "><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r></w:fldSimple>`;
    const small = (t) => runs(t, { size: 8, color: '444444' });
    const footer = para(small('編輯參考用，正式紀錄以 PDF 為準'), { align: 'center' })
      + `<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="${CONTENT_W}"/></w:tabs><w:spacing w:before="0" w:after="0"/></w:pPr>${small(this.footerText)}<w:r><w:tab/></w:r>${small('第 ')}${fld('PAGE')}${small(' 頁／共 ')}${fld('NUMPAGES')}${small(' 頁')}</w:p>`;
    zip.file('word/footer1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr ${NS}>${footer}</w:ftr>`);
    zip.file('word/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults>'
      + `<w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:eastAsia="${FONT}" w:cs="${FONT}"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US" w:eastAsia="zh-TW"/></w:rPr></w:rPrDefault>`
      + '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
      + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
      + '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:left w:w="57" w:type="dxa"/><w:right w:w="57" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
      + '</w:styles>');
    const rels = ['<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
      '<Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>',
      '<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>'];
    this.media.forEach((m, i) => {
      zip.file(`word/media/${m.name}`, m.bytes, { compression: 'STORE' });
      rels.push(`<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`);
    });
    zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>'
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
      + '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>'
      + '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
      + '</Types>');
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }
}

// 產生 Word。opts 同 PDF；回傳 { bytes, name }
export async function buildLogDocx(c, allVersions, v, opts = {}) {
  const meta = logMeta(c, v);
  const W = new DocxWriter({ footerText: meta.footerText, draft: !meta.isFinal });
  await renderLog(W, c, allVersions, v, opts);
  const bytes = await W.build();
  return { bytes, name: M.exportFileName(v.date, c.shortName, v.version, meta.isFinal, 'docx') };
}

// 監造報表 Word（附表五）
export async function buildReportDocx(c, rep, header) {
  const isFinal = rep.status === 'signed';
  const W = new DocxWriter({ footerText: `${c.shortName}｜監造報表｜${rep.date}｜第 ${rep.version} 版${isFinal ? '' : '｜草稿'}`, draft: !isFinal });
  await renderReport(W, c, rep, header);
  const bytes = await W.build();
  return { bytes, name: M.exportFileName(rep.date, c.shortName, rep.version, isFinal, 'docx', '監造報表') };
}
