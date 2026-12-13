// 施工日誌：資料模型與規則（純邏輯，不碰畫面與儲存，方便測試與日後改接主機）
export const SCHEMA_VERSION = 1;
export const APP_VERSION = '0.5.0';
export const MAX_PHOTOS_PER_DAY = 20;

export const FORMATS = {
  B144: { code: 'B144', label: '建築物施工日誌（B14-4，內政部）' },
  PCC4: { code: 'PCC4', label: '公共工程施工日誌（附表四，工程會）' },
};

export const SECTIONS = [
  { key: 's1', label: '一、施工項目' },
  { key: 's2', label: '二、材料' },
  { key: 's3', label: '三、人員機具' },
  { key: 's4', label: '四、技術士' },
  { key: 's5', label: '五、職業安全衛生' },
  { key: 's6', label: '六、取樣試驗' },
  { key: 's7', label: '七、通知協力廠商' },
  { key: 's8', label: '八、重要事項' },
  { key: 'att', label: '附頁（明日預定、照片）' },
];

export const WORKER_PRESETS = ['模板工', '鋼筋工', '混凝土工', '泥作工', '水電工', '鐵工', '木工', '油漆工', '防水工', '磁磚工', '焊接工', '雜工', '機具操作手', '技術士'];
export const EQUIPMENT_PRESETS = ['挖土機', '吊車', '混凝土泵浦車', '預拌車', '傾卸卡車', '發電機', '振動機', '高空作業車', '推土機', '壓路機', '空壓機', '電焊機'];

export const STATUS_LABEL = {
  none: '未填寫',
  draft: '填寫中',
  revising: '退回修正中',
  submitted: '已送出',
  approved: '同意',
  returned: '退回',
};

// ---------- 日期工具（一律用 YYYY-MM-DD 字串，避免時區問題） ----------
export function toDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export function fmtDate(dt) {
  return dt.toISOString().slice(0, 10);
}
export function addDays(s, n) {
  const dt = toDate(s);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmtDate(dt);
}
export function daysBetween(a, b) {
  return Math.round((toDate(b) - toDate(a)) / 86400000);
}
export function dateRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
export function localToday(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
export function rocDate7(s) {
  const [y, m, d] = s.split('-');
  return String(Number(y) - 1911).padStart(3, '0') + m + d;
}
export function rocDateText(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `${y - 1911}年${m}月${d}日`;
}
export const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
export function weekday(s) {
  return WEEKDAY[toDate(s).getUTCDay()];
}

// ---------- ID 與雜湊 ----------
export function uid() {
  return globalThis.crypto.randomUUID();
}
export function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  }
  return JSON.stringify(v ?? null);
}
export async function sha256Hex(input) {
  const buf = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const h = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- 檔名 ----------
export function safeFileName(s) {
  return String(s).replace(/[\/\\:*?"<>|\r\n\t]/g, '').trim();
}
export function exportFileName(logDate, shortName, versionNo, isFinal, ext, kind = '施工日誌') {
  const tag = isFinal ? '定稿' : `v${versionNo}`;
  return safeFileName(`${rocDate7(logDate)}_${kind}_${shortName}_${tag}`) + '.' + ext;
}

// ---------- 案件 ----------
export function newCase(fields) {
  const now = new Date().toISOString();
  return {
    id: uid(),
    schema: SCHEMA_VERSION,
    role: 'supervisor', // 本機身分：supervisor 自建；vendor 由設定包匯入
    format: 'PCC4',
    name: '',
    shortName: '',
    contractor: '',
    owner: '',
    supervisorOrg: '',
    siteManager: '',
    permitWord: '', // B14-4 建照/雜照號碼：○○字
    permitNo: '', // 第○○號
    startDate: '',
    plannedEndDate: '', // B14-4 核定竣工日期／附表四 預定完工日期
    approvedDuration: 0, // 附表四 核定工期（天）
    durationType: 'calendar', // calendar 日曆天｜working 工作天
    extensions: [], // {id, days, docNo, effectiveDate}
    items: [], // 目前版本工項 {id, code, name, unit, contractQty, lumpSum, specialty, selected}
    itemVersions: [], // 變更設計歷次版本 {no, effectiveDate, docNo, source, items}
    materials: [], // {id, name, unit, contractQty}
    workerPresets: [...WORKER_PRESETS],
    equipmentPresets: [...EQUIPMENT_PRESETS],
    settingsVersion: 0,
    lockedAt: null,
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
}

export function validateCase(c) {
  const errs = [];
  if (!c.name.trim()) errs.push('工程名稱未填');
  if (!c.shortName.trim()) errs.push('工程簡稱未填（檔名會用到）');
  if (/[\/\\:*?"<>|]/.test(c.shortName)) errs.push('工程簡稱不能有 / \\ : * ? " < > | 等符號');
  if (!c.contractor.trim()) errs.push(c.format === 'B144' ? '承造人未填' : '承攬廠商未填');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.startDate)) errs.push('開工日期未填');
  if (c.format === 'B144') {
    if (!(c.permitWord || '').trim() || !c.permitNo.trim()) errs.push('建照／雜照號碼（字、號）未填');
    if (!c.plannedEndDate) errs.push('核定竣工日期未填');
  } else if (!(c.approvedDuration > 0)) {
    errs.push('核定工期未填');
  }
  const sel = c.items.filter((i) => i.selected !== false);
  if (!sel.length) errs.push('至少要勾選一個列入日誌的施工項目');
  for (const it of sel) {
    if (!it.name.trim()) errs.push('有施工項目沒有名稱');
    if (!it.lumpSum && !(Number(it.contractQty) > 0)) errs.push(`「${it.name}」契約數量未填`);
  }
  return errs;
}

// ---------- 工項版本（變更設計） ----------
// 某天適用的工項版本：生效日（含）之後用新版
export function itemVersionFor(c, date) {
  const vs = c.itemVersions || [];
  let pick = null;
  for (const v of vs) if (!v.effectiveDate || !date || v.effectiveDate <= date) pick = v;
  return pick;
}
// 某天列入日誌的工項
export function logItems(c, date) {
  const v = itemVersionFor(c, date);
  return (v ? v.items : c.items).filter((i) => i.selected !== false);
}
// 所有版本出現過的工項（同一 id 取最新）
export function allItems(c) {
  const m = new Map();
  for (const v of c.itemVersions || []) for (const i of v.items) m.set(i.id, i);
  for (const i of c.items) m.set(i.id, i);
  return [...m.values()];
}
// 目前版本工項同步回版本紀錄
export function syncItemVersion(c) {
  if (c.itemVersions && c.itemVersions.length) c.itemVersions[c.itemVersions.length - 1].items = c.items;
  return c;
}

// ---------- 日誌版本 ----------
export function emptyLogData(c, date) {
  return {
    type: 'work', // work｜stop
    reportNo: '',
    weatherAM: '晴',
    weatherPM: '晴',
    fillDate: date,
    plannedProgress: '',
    actualProgress: '',
    items: logItems(c, date).map((it) => ({ itemId: it.id, today: '', remark: '' })),
    materials: c.materials.map((m) => ({ materialId: m.id, today: '', remark: '' })),
    workers: [], // {name, today}
    equipment: [], // {name, today}
    skilled: '無', // 技術士 有｜無
    safety: { briefing: '有', newWorker: '無新進勞工', ppe: '有', other: '' },
    sampling: '',
    notifySubs: '',
    important: '',
    tomorrow: '',
    photos: [], // 附頁照片 {id(內容雜湊), caption, takenAt}
    stop: null, // {reason}
  };
}

export function newVersion(caseId, date, versionNo, data) {
  return {
    id: `${caseId}|${date}|${versionNo}`,
    caseId,
    date,
    version: versionNo,
    data,
    status: 'draft', // draft｜submitted｜approved｜returned
    signature: null, // {image, signedAt, signer}
    submittedAt: null,
    hash: null, // 送出時的內容雜湊，審核綁定用
    snapshot: null, // 送出時累計值快照
    review: null, // {sections:{key:{result,comment}}, overall, comment, signature, reviewedAt, versionHash}
    stopCountsInDuration: null, // 停工日是否計入工期（監造決定）
    savedAt: new Date().toISOString(),
  };
}

// 送出內容的雜湊（審核綁定此值）
export async function versionHash(v) {
  return sha256Hex(canonical({ caseId: v.caseId, date: v.date, version: v.version, data: v.data, signature: v.signature }));
}

// 某天的最新版本
export function latestByDate(versions) {
  const m = new Map();
  for (const v of versions) {
    const cur = m.get(v.date);
    if (!cur || v.version > cur.version) m.set(v.date, v);
  }
  return m;
}

export function dayStatus(versionsOfDay) {
  if (!versionsOfDay || !versionsOfDay.length) return 'none';
  const latest = versionsOfDay.reduce((a, b) => (b.version > a.version ? b : a));
  if (latest.status === 'draft') return latest.version > 1 ? 'revising' : 'draft';
  return latest.status;
}

export function everSubmitted(versionsOfDay) {
  return (versionsOfDay || []).some((v) => v.submittedAt);
}

// 規則：從開工日起，前面每一天都至少送出過一次，才能送出這一天
export function submitBlockers(c, versions, date, today) {
  const errs = [];
  if (date < c.startDate) errs.push('早於開工日期');
  if (today && date > today) errs.push('不能送出未來的日期');
  const byDay = groupByDate(versions);
  const missing = [];
  for (const d of dateRange(c.startDate, addDays(date, -1))) {
    if (!everSubmitted(byDay.get(d))) missing.push(d);
  }
  if (missing.length) {
    errs.push(`前面還有 ${missing.length} 天未送出（最早：${missing[0]}）`);
  }
  return { errs, missing };
}

export function groupByDate(versions) {
  const m = new Map();
  for (const v of versions) {
    if (!m.has(v.date)) m.set(v.date, []);
    m.get(v.date).push(v);
  }
  return m;
}

// ---------- 累計（一律重新計算：每天取最新版本，含修正中的） ----------
export function num(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}
function round(n) {
  return Math.round(n * 10000) / 10000;
}

export function computeCumulative(c, versions, uptoDate) {
  const latest = latestByDate(versions);
  const dates = [...latest.keys()].filter((d) => d <= uptoDate).sort();
  const items = {};
  const materials = {};
  const workers = {};
  const equipment = {};
  for (const d of dates) {
    const data = latest.get(d).data;
    if (data.type === 'stop') continue;
    for (const r of data.items || []) items[r.itemId] = round((items[r.itemId] || 0) + num(r.today));
    for (const r of data.materials || []) materials[r.materialId] = round((materials[r.materialId] || 0) + num(r.today));
    for (const r of data.workers || []) if (r.name) workers[r.name] = (workers[r.name] || 0) + num(r.today);
    for (const r of data.equipment || []) if (r.name) equipment[r.name] = (equipment[r.name] || 0) + num(r.today);
  }
  return { items, materials, workers, equipment };
}

// 只取這一天會列在表上的累計值（給快照與重算比對用）
export function cumulativeForDay(c, versions, date, data) {
  const all = computeCumulative(c, versions, date);
  const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k] || 0]));
  return {
    items: pick(all.items, logItems(c, date).map((i) => i.id)),
    materials: pick(all.materials, c.materials.map((m) => m.id)),
    workers: pick(all.workers, (data.workers || []).map((w) => w.name).filter(Boolean)),
    equipment: pick(all.equipment, (data.equipment || []).map((w) => w.name).filter(Boolean)),
  };
}

// ---------- 表報編號：依報表製作天數（開工日為第 1 號） ----------
export function reportNo(c, date) {
  return daysBetween(c.startDate, date) + 1;
}

// ---------- 工期（附表四註4：核定工期填修正後工期，含展延及不計工期天數） ----------
export function durationInfo(c, versions, date) {
  const ext = c.extensions.filter((e) => e.effectiveDate && e.effectiveDate <= date)
    .reduce((s, e) => s + num(e.days), 0);
  let nonCount = 0;
  if (c.durationType === 'working') {
    const latest = latestByDate(versions);
    for (const [d, v] of latest) {
      if (d < c.startDate || d > date) continue;
      if (v.data.type === 'stop' && v.status === 'approved' && v.stopCountsInDuration === false) nonCount += 1;
    }
  }
  const used = Math.max(0, daysBetween(c.startDate, date) + 1);
  const total = num(c.approvedDuration) + ext + nonCount;
  return { approved: num(c.approvedDuration), extension: ext, nonCount, total, used, remaining: total - used };
}

// ---------- 變更紀錄 ----------
export function flatten(obj, prefix = '', out = {}) {
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out));
  } else if (obj && typeof obj === 'object') {
    for (const k of Object.keys(obj)) flatten(obj[k], prefix ? `${prefix}.${k}` : k, out);
  } else {
    out[prefix] = obj ?? '';
  }
  return out;
}

export function diffData(oldData, newData) {
  const a = flatten(oldData || {});
  const b = flatten(newData || {});
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const changes = [];
  for (const k of keys) {
    const ov = a[k] ?? '';
    const nv = b[k] ?? '';
    if (String(ov) !== String(nv)) changes.push({ field: k, old: ov, new: nv });
  }
  return changes;
}

// 把欄位路徑轉成看得懂的名稱
export function fieldLabel(c, data, path) {
  const pm = path.match(/^photos\[(\d+)\]\.(\w+)$/);
  if (pm) return `照片${Number(pm[1]) + 1}／${{ caption: '說明', id: '照片檔', takenAt: '拍攝時間' }[pm[2]] || pm[2]}`;
  const m = path.match(/^(items|materials|workers|equipment)\[(\d+)\]\.(\w+)$/);
  const colName = { today: '本日', remark: '備註', name: '名稱' };
  if (m) {
    const [, group, idx, col] = m;
    const row = data?.[group]?.[Number(idx)];
    let name = `第${Number(idx) + 1}列`;
    if (group === 'items') name = allItems(c).find((i) => i.id === row?.itemId)?.name || name;
    if (group === 'materials') name = c.materials.find((i) => i.id === row?.materialId)?.name || name;
    if (group === 'workers' || group === 'equipment') name = row?.name || name;
    const g = { items: '施工項目', materials: '材料', workers: '工別', equipment: '機具' }[group];
    return `${g}／${name}／${colName[col] || col}`;
  }
  const simple = {
weatherAM: '天氣（上午）', weatherPM: '天氣（下午）', fillDate: '填表日期',
    plannedProgress: '預定進度', actualProgress: '實際進度', skilled: '技術士', 'safety.briefing': '勤前教育',
    'safety.newWorker': '新進勞工保險及教育訓練', 'safety.ppe': '個人防護具', 'safety.other': '職安衛其他事項',
    sampling: '取樣試驗', notifySubs: '通知協力廠商', important: '重要事項', tomorrow: '明日預定',
    'stop.reason': '停工原因', type: '類型',
  };
  return simple[path] || path;
}

// ---------- 照片 ----------
export function photoIdsOf(versions) {
  const s = new Set();
  for (const v of versions) for (const p of v.data?.photos || []) if (p.id) s.add(p.id);
  return s;
}

// ---------- 增量交換：這一版目前的「指紋」，與上次匯出時不同才需要再傳 ----------
export function exchangeFingerprint(v, role) {
  if (role === 'vendor') return v.hash || '';
  return v.review ? `${v.hash}|${v.review.reviewedAt}|${v.status}` : '';
}
export function pendingForExchange(versions, role, sent = {}) {
  const eligible = versions.filter((v) => (role === 'vendor' ? v.submittedAt : v.review));
  return eligible.filter((v) => sent[v.id] !== exchangeFingerprint(v, role));
}

// 監造端：從開工日到已收到的最後一天之間，有哪些日期完全沒收到
export function missingDates(c, versions) {
  if (!c.startDate || !versions.length) return [];
  const have = new Set(versions.map((v) => v.date));
  const last = [...have].sort().pop();
  return dateRange(c.startDate, last).filter((d) => !have.has(d));
}

// ---------- 交換檔驗證規則 ----------
// 匯入一筆版本時的決定：add 新增｜same 相同略過｜conflict 衝突拒絕
export function decideIncomingVersion(existing, incoming) {
  if (!existing) return 'add';
  if (existing.hash && existing.hash === incoming.hash) return 'same';
  return 'conflict';
}
