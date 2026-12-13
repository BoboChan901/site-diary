// 標單（PCCES 匯出的 Excel 詳細表）解析與變更設計配對（純邏輯）
const KEY_RE = /^[壹貳參肆伍陸柒捌玖拾]/;
const SKIP_NAME_RE = /小\s*計|合\s*計|總\s*價|總\s*計/;
// 預設不列入日誌的大項（管理費、稅等非施工項目）
const NON_WORK_RE = /管理費|管理什費|品質管制|品質管理|品管|保險|稅|利潤|環境保護|職業安全/;

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const compact = (s) => String(s ?? '').replace(/\s+/g, '');

export function colLetter(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// 找表頭：同一列有「項次」「項目」「單位」「數量」
export function findHeader(rows) {
  for (let r = 0; r < Math.min(rows.length, 60); r++) {
    const cells = rows[r].map(compact);
    const code = cells.findIndex((x) => x === '項次');
    const name = cells.findIndex((x) => x.startsWith('項目') || x.startsWith('工作項目'));
    const unit = cells.findIndex((x) => x === '單位');
    const qty = cells.findIndex((x) => x === '數量');
    if (code >= 0 && name >= 0 && unit >= 0 && qty >= 0) return { headerRow: r, cols: { code, name, unit, qty } };
  }
  return null;
}

export function findProjectName(rows) {
  for (const row of rows.slice(0, 30)) {
    const i = row.findIndex((x) => compact(x) === '工程名稱');
    if (i >= 0) {
      const v = row.slice(i + 1).find((x) => norm(x));
      if (v) return norm(v);
    }
  }
  return '';
}

function toNum(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// rows：二維陣列（每列一個陣列）。mapping 可手動指定 { headerRow, cols:{code,name,unit,qty} }
export function parseBoq(rows, mapping) {
  const hdr = mapping || findHeader(rows);
  if (!hdr) return { ok: false, error: '找不到表頭（項次、項目及說明、單位、數量）' };
  const { cols } = hdr;
  const nodes = [];
  let last = null;
  for (let r = hdr.headerRow + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const code = norm(row[cols.code]);
    const name = norm(row[cols.name]);
    const unit = norm(row[cols.unit]);
    const qty = toNum(row[cols.qty]);
    if (compact(code) === '項次') continue; // 分頁重複表頭
    if (KEY_RE.test(code)) {
      last = { code, name, unit, qty, row: r + 1 };
      nodes.push(last);
    } else if (!code && name) {
      if (SKIP_NAME_RE.test(name)) { last = null; continue; }
      if (last && !unit && qty === null) last.name = (last.name + name).trim(); // 續行
    } else if (!code && !name) {
      // 空白列：續行可能跨過空白列，保留 last
    }
  }
  const byCode = new Map(nodes.map((n) => [n.code, n]));
  const parentOf = (code) => {
    const i = code.lastIndexOf('.');
    return i > 0 ? byCode.get(code.slice(0, i)) : null;
  };
  const items = [];
  for (const n of nodes) {
    if (n.qty === null) continue; // 群組列
    const parts = n.code.split('.');
    const top = parts[0];
    const sectionCode = parts.slice(0, 2).join('.');
    const section = byCode.get(sectionCode);
    const parent = parentOf(n.code);
    const prefix = parent && parts.length > 3 ? parent.name + '／' : '';
    items.push({
      code: n.code,
      rawName: n.name,
      name: prefix + n.name,
      unit: n.unit,
      qty: n.qty,
      lumpSum: n.unit === '式' && n.qty === 1,
      sectionCode,
      sectionName: section ? section.name : '',
      excluded: top !== '壹', // 非發包工程費等
      defaultSelected: top === '壹' && !NON_WORK_RE.test(section ? section.name : ''),
      row: n.row,
    });
  }
  return { ok: true, items: items.filter((i) => !i.excluded), excludedCount: items.filter((i) => i.excluded).length, header: hdr };
}

// 轉成案件工項
export function toCaseItem(b, id, selected) {
  return {
    id,
    code: b.code,
    name: b.name,
    unit: b.lumpSum ? '式' : b.unit,
    contractQty: b.lumpSum ? 1 : b.qty,
    lumpSum: b.lumpSum,
    specialty: false,
    sectionCode: b.sectionCode,
    sectionName: b.sectionName,
    selected,
  };
}

// 變更設計配對：先「項次＋名稱」，再「名稱＋單位」（雙方都唯一才配）
export function matchVersions(oldItems, newItems) {
  const key1 = (x) => `${x.code}|${compact(x.name)}`;
  const key2 = (x) => `${compact(x.name)}|${x.unit}`;
  const pairs = new Map(); // oldId -> newIndex
  const usedNew = new Set();
  const newIdx1 = new Map(newItems.map((n, i) => [key1(n), i]));
  for (const o of oldItems) {
    const i = newIdx1.get(key1(o));
    if (i !== undefined && !usedNew.has(i)) { pairs.set(o.id, i); usedNew.add(i); }
  }
  const count = (arr, k) => arr.reduce((m, x) => m.set(k(x), (m.get(k(x)) || 0) + 1), new Map());
  const oldLeft = oldItems.filter((o) => !pairs.has(o.id));
  const newLeftIdx = newItems.map((_, i) => i).filter((i) => !usedNew.has(i));
  const oc = count(oldLeft, key2);
  const nc = count(newLeftIdx.map((i) => newItems[i]), key2);
  const newIdx2 = new Map(newLeftIdx.map((i) => [key2(newItems[i]), i]));
  for (const o of oldLeft) {
    const k = key2(o);
    if (oc.get(k) === 1 && nc.get(k) === 1) { const i = newIdx2.get(k); pairs.set(o.id, i); usedNew.add(i); }
  }
  return { pairs, unmatchedOld: oldItems.filter((o) => !pairs.has(o.id)), unmatchedNew: newItems.map((_, i) => i).filter((i) => !usedNew.has(i)) };
}
