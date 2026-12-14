// 匯出給 Excel 監造報表流程（日報、週報、月報在 Excel 產生）：每天一個 JSON，格式對應 daily_report.py 的輸入
import * as M from './model.js';
import * as RP from './report.js';

const roc = (s) => { const [y, m, d] = s.split('-').map(Number); return `${y - 1911}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`; };
const num = (x) => (x === '' || x === null || x === undefined || !Number.isFinite(Number(x)) ? null : Number(x));
const round = (n) => Math.round(n * 10000) / 10000;

// 工項在 Excel 的鍵：有項次用項次，沒有就用名稱（匯入 Excel 前要對照）
export function itemKey(it) {
  return (it.code && String(it.code).trim()) || `?${it.name}`;
}

export function buildExcelExport(c, diaries, reports, from, to) {
  const warnings = [];
  const days = [];
  const excluded = [];
  const latestDiary = M.latestByDate(diaries);
  const latestRep = new Map();
  const latestAny = new Map();
  for (const r of reports) {
    const cur = latestAny.get(r.date); if (!cur || r.version > cur.version) latestAny.set(r.date, r);
    if (r.status !== 'signed') continue; // 只用已簽名的版本
    const s = latestRep.get(r.date); if (!s || r.version > s.version) latestRep.set(r.date, r);
  }

  for (const date of M.dateRange(from, to)) {
    const v = latestDiary.get(date);
    if (!v) { excluded.push([date, '沒有施工日誌']); continue; }
    if (v.status !== 'approved') { excluded.push([date, `施工日誌${M.STATUS_LABEL[v.status]}（第 ${v.version} 版），未同意不匯出`]); continue; }
    const d = v.data;
    const rep = latestRep.get(date);
    const repOk = rep && rep.status === 'signed';
    const day = { date: roc(date), report_no: String(M.reportNo(c, date)).padStart(3, '0') };
    const src = repOk ? rep.data : d;
    day.weather_am = src.weatherAM || '';
    day.weather_pm = src.weatherPM || '';
    const quantities = {};
    const lumpCum = {};
    const contractorCum = {};
    const detail = [];
    if (d.type !== 'stop') {
      const cum = M.cumulativeForDay(c, diaries, date, d);
      for (const it of M.logItems(c, date)) {
        const r = (d.items || []).find((x) => x.itemId === it.id) || {};
        const key = itemKey(it);
        const today = num(r.today);
        const q = round(cum.items[it.id] ?? 0);
        if (it.lumpSum) {
          if (today) lumpCum[key] = q; // 一式：累計百分比
        } else if (today) {
          quantities[key] = today;
        }
        if (today || q) contractorCum[key] = it.lumpSum ? round(q / 100) : q; // Excel 以「式」計：20% → 0.2 式
        if (today || q) detail.push({ key, name: it.name, unit: it.lumpSum ? '式' : it.unit, contract_qty: it.lumpSum ? 1 : Number(it.contractQty), today: today ?? 0, cum: q, lump_pct: !!it.lumpSum });
      }
    }
    day.quantities = quantities;
    if (Object.keys(lumpCum).length) day.lump_cum_pct = lumpCum;
    day.contractor_cum = contractorCum;
    if (num(d.plannedProgress) !== null) day.contractor_planned_pct = num(d.plannedProgress);
    if (num(d.actualProgress) !== null) day.contractor_actual_pct = num(d.actualProgress);
    // 監造報表一～五項（已簽名才帶）
    if (repOk) {
      const r = rep.data;
      Object.assign(day, { s1: r.s1 || '', s2: r.s2 || '', s3: r.s3 || '', s4_other: r.s4b || '', s5: r.s5 || '' });
      if (num(r.actualProgress) !== null) day.contractor_actual_pct = num(r.actualProgress);
      if (num(r.plannedProgress) !== null) day.contractor_planned_pct = num(r.plannedProgress);
    }
    if (d.type === 'stop') {
      day.s4_precheck = null;
      day.s4_precheck_note = '本日停工';
      if (!repOk) day.s1 = `本日停工：${d.stop?.reason || ''}`;
    } else {
      const a = repOk ? rep.data.s4a : RP.fromDiary(c, diaries, date).s4a;
      day.s4_precheck = a === '完成' ? true : a === '未完成' ? false : null;
    }
    const app = {
      diary: { version: v.version, status: v.status, hash: v.hash, type: d.type, stop_reason: d.stop?.reason || '', important: d.important || '', notify_subs: d.notifySubs || '', sampling: d.sampling || '' },
      report: rep ? { version: rep.version, status: rep.status, signed_at: rep.signature?.signedAt || null } : null,
      items: detail,
      workers: (d.workers || []).filter((w) => w.name && M.num(w.today)).map((w) => ({ name: w.name, today: M.num(w.today) })),
      equipment: (d.equipment || []).filter((w) => w.name && M.num(w.today)).map((w) => ({ name: w.name, today: M.num(w.today) })),
      photos: (d.photos || []).length,
    };
    const newest = latestAny.get(date);
    if (!repOk) warnings.push(`${date}：監造報表${newest ? '尚未簽名' : '未建立'}，一～五項未匯出（Excel 端需自行撰寫）`);
    else if (newest.version > rep.version) warnings.push(`${date}：監造報表第 ${newest.version} 版修改中，匯出的是已簽名的第 ${rep.version} 版`);
    if (repOk && RP.diaryChanged(rep, diaries)) warnings.push(`${date}：監造報表簽名後施工日誌有變動，請確認`);
    days.push({ date, file: `days/${M.rocDate7(date)}.json`, json: { day, app } });
  }

  const pend = excluded.filter(([dd, why]) => !why.startsWith('沒有') && days.some((x) => x.date > dd)).map(([dd]) => dd);
  if (pend.length) warnings.push(`${pend.join('、')} 的施工日誌尚未同意而未匯出，但之後各天日誌的累計數量已含這幾天，Excel 核對累計時會出現差異；同意後請再匯出這幾天`);
  const H = RP.reportHeader(c, diaries, to);
  const project = {
    name: c.name,
    contractor: c.contractor,
    supervisor: c.supervisorOrg || '',
    contract_days: H.contractDays,
    start_date: c.startDate ? roc(c.startDate) : '',
    planned_finish: c.plannedEndDate ? roc(c.plannedEndDate) : '',
    actual_finish: c.actualEndDate ? roc(c.actualEndDate) : null,
    extension_days: H.extension,
    change_count: H.changeCount,
    amount_original: num(c.contractAmount),
    amount_changed: num(c.changedContractAmount),
  };
  for (const k of Object.keys(project)) if (project[k] === null || project[k] === '') delete project[k];

  const seen = new Map();
  const items = [];
  for (const iv of (c.itemVersions && c.itemVersions.length ? c.itemVersions : [{ no: 1, effectiveDate: '', items: c.items }])) {
    for (const it of iv.items.filter((i) => i.selected !== false)) {
      const key = itemKey(it);
      items.push({ version: iv.no, effective_date: iv.effectiveDate ? roc(iv.effectiveDate) : '', key, code: it.code || '', name: it.name, unit: it.lumpSum ? '式' : it.unit, contract_qty: it.lumpSum ? 1 : Number(it.contractQty), lump: !!it.lumpSum });
      const prev = seen.get(`${iv.no}|${key}`);
      if (prev && prev !== it.id) warnings.push(`工項鍵重複：「${key}」（第 ${iv.no} 版），Excel 對照時請確認`);
      seen.set(`${iv.no}|${key}`, it.id);
    }
  }
  const noCode = [...new Set(items.filter((i) => !i.code).map((i) => i.name))];
  if (noCode.length) warnings.push(`有 ${noCode.length} 個工項沒有項次（手動新增），以「?名稱」標示，匯入 Excel 前要對照價目表項次：${noCode.slice(0, 5).join('、')}${noCode.length > 5 ? '…' : ''}`);
  if (!project.amount_original) warnings.push('案件設定未填原契約金額');

  return { project, items, days, excluded, warnings };
}

export function summaryText(c, from, to, r) {
  const L = [];
  L.push(`施工日誌 App 匯出：${c.name}`);
  L.push(`期間：${from}～${to}（${M.dateRange(from, to).length} 天）　匯出時間：${new Date().toLocaleString('zh-TW', { hour12: false })}`);
  L.push('');
  L.push(`已匯出 ${r.days.length} 天：`);
  for (const d of r.days) L.push(`  ${d.date}　${d.file}${d.json.app.report?.status === 'signed' ? '' : '（無已簽監造報表）'}`);
  if (r.excluded.length) {
    L.push('', `未匯出 ${r.excluded.length} 天：`);
    for (const [d, why] of r.excluded) L.push(`  ${d}　${why}`);
  }
  if (r.warnings.length) {
    L.push('', '注意：');
    for (const w of r.warnings) L.push(`  ・${w}`);
  }
  L.push('', '用法：',
    '  days/*.json 的 day 區塊即 daily_report.py 的 day 輸入；quantities、lump_cum_pct 以 items.json 的 key（項次）為鍵。',
    '  app 區塊是 App 端的原始資料（日誌版本、工項明細、出工、機具），供核對，不會寫入 Excel。',
    '  project.json 不含單價與預定進度，請以 Excel 既有的價目表、預定進度表為準。',
    '  施工日誌只匯出監造已同意的版本。');
  return L.join('\n');
}
