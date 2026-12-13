// 監造報表（工程會「公共工程施工品質管理作業要點」附表五）：資料、帶入施工日誌、版面
import * as M from './model.js';
import { rocParts, fmtNum, box, dataUrlBytes } from './render.js';

export const REPORT_SECTIONS = [
  { key: 's1', label: '一、工程進行情況（含約定之重要施工項目及數量）' },
  { key: 's2', label: '二、監督依照設計圖說及核定施工圖說施工（含約定之檢驗停留點及施工抽查等情形）' },
  { key: 's3', label: '三、查核材料規格及品質（含約定之檢驗停留點、材料設備管制及檢（試）驗等抽驗情形）' },
  { key: 's4b', label: '四、（二）其他工地安全衛生督導事項' },
  { key: 's5', label: '五、其他約定監造事項（含重要事項紀錄、主辦機關指示及通知廠商辦理事項等）' },
];
export const SEE_DIARY = '參詳施工日誌。';

export const REPORT_NOTES = [
  '註：1.監造報告表原則應包含上述欄位；惟若上述欄位之內容業詳載於廠商填報之施工日誌，並按時陳報監造單位核備者，則監造報表之該等欄位可載明參詳施工日誌。',
  '2.本表原則應按日填寫，機關另有規定者，從其規定；若屬委外監造之工程，則一律按日填寫。未達新臺幣五千萬元或工期為九十日曆天以下之工程，得由機關統一訂定內部稽查程序及監造報告表之填報方式與周期。',
  '3.本監造報告表格式僅供參考，各機關亦得依契約約定事項，自行增訂之。',
  '4.契約工期如有修正，應填修正後之契約工期，含展延工期及不計工期天數；如有依契約變更設計，預定進度及實際進度應填變更設計後計算之進度。',
  '5.公共工程屬建築物者，仍應依本表辦理。惟該工程之監造人（建築師），應另依內政部最新訂頒之「建築物（監督、查核）報告表」填報。',
];

const unitOf = (it) => (it.lumpSum ? '%' : ` ${it.unit}`);

// 表頭（工期、金額、變更次數）：草稿即時計算，簽名時存進報表
export function reportHeader(c, diaryVersions, date) {
  const du = M.durationInfo(c, diaryVersions, date);
  let contractDays = du.total;
  if (!(M.num(c.approvedDuration) > 0) && c.startDate && c.plannedEndDate) {
    contractDays = M.daysBetween(c.startDate, c.plannedEndDate) + 1 + du.extension;
  }
  return {
    reportNo: M.reportNo(c, date),
    name: c.name,
    contractDays,
    extension: du.extension,
    startDate: c.startDate || '',
    plannedEndDate: c.plannedEndDate || '',
    actualEndDate: c.actualEndDate || '',
    changeCount: Math.max(0, (c.itemVersions || []).length - 1),
    contractAmount: c.contractAmount || '',
    changedContractAmount: c.changedContractAmount || '',
  };
}

// 這一天施工日誌的最新版（監造報表帶入用；沒有則 null）
export function diaryFor(diaryVersions, date) {
  return M.latestByDate(diaryVersions.filter((v) => v.date === date)).get(date) || null;
}

// 從施工日誌帶入的欄位
export function fromDiary(c, diaryVersions, date) {
  const v = diaryFor(diaryVersions, date);
  if (!v) return { diaryRef: null };
  const d = v.data;
  const out = {
    weatherAM: d.weatherAM || '',
    weatherPM: d.weatherPM || '',
    plannedProgress: d.plannedProgress ?? '',
    actualProgress: d.actualProgress ?? '',
    diaryRef: { versionId: v.id, version: v.version, hash: v.hash || null, status: v.status },
  };
  // 一、工程進行情況
  const lines = [];
  if (d.type === 'stop') {
    lines.push(`本日停工：${d.stop?.reason || ''}`);
  } else {
    const cum = M.cumulativeForDay(c, diaryVersions, date, d);
    for (const it of M.logItems(c, date)) {
      const r = (d.items || []).find((x) => x.itemId === it.id);
      if (!r || !M.num(r.today)) continue;
      const q = cum.items[it.id] ?? 0;
      const pct = it.lumpSum ? '' : (M.num(it.contractQty) ? `（${fmtNum((q / it.contractQty) * 100).replace(/(\.\d{1})\d+/, '$1')}%）` : '');
      lines.push(`${it.name}：本日 ${fmtNum(r.today)}${unitOf(it)}，累計 ${fmtNum(q)}${unitOf(it)}${pct}`);
    }
    if (!lines.length) lines.push('本日無約定施工項目完成數量。');
    const ws = (d.workers || []).filter((w) => w.name && M.num(w.today));
    if (ws.length) lines.push(`出工：${ws.map((w) => `${w.name} ${fmtNum(w.today)} 人`).join('、')}（共 ${ws.reduce((s, w) => s + M.num(w.today), 0)} 人）`);
    const es = (d.equipment || []).filter((w) => w.name && M.num(w.today));
    if (es.length) lines.push(`機具：${es.map((w) => `${w.name} ${fmtNum(w.today)}`).join('、')}`);
  }
  out.s1 = lines.join('\n');
  // 三、廠商取樣試驗（供參考）
  out.s3 = d.sampling ? `施工日誌取樣試驗紀錄：${d.sampling}` : '';
  // 四、（一）施工前檢查
  const sf = d.safety || {};
  out.s4a = d.type === 'stop' ? '' : (sf.briefing === '有' && sf.ppe === '有' && sf.newWorker !== '無' ? '完成' : '未完成');
  // 五、審核結果、重要事項
  const s5 = [];
  if (v.review) {
    s5.push(`審核施工日誌第 ${v.version} 版：${v.review.overall === 'approved' ? '同意' : '退回'}${v.review.comment ? `，${v.review.comment}` : ''}`);
    for (const [k, r] of Object.entries(v.review.sections || {})) {
      if (r.result !== '不符') continue;
      s5.push(`　${M.SECTIONS.find((x) => x.key === k)?.label || k}：${r.comment || '不符'}`);
    }
  }
  if (d.important) s5.push(`施工日誌重要事項：${d.important}`);
  out.s5 = s5.join('\n');
  return out;
}

export function emptyReportData(c, diaryVersions, date) {
  return {
    weatherAM: '晴', weatherPM: '晴', fillDate: date, plannedProgress: '', actualProgress: '',
    s1: '', s2: '', s3: '', s4a: '完成', s4b: '', s5: '',
    diaryRef: null,
    ...fromDiary(c, diaryVersions, date),
  };
}

// 施工日誌在報表建立／簽名後是否又變了（退回重送、審核結果改變）
export function diaryChanged(rep, diaryVersions) {
  const v = diaryFor(diaryVersions, rep.date);
  const ref = rep.data.diaryRef;
  if (!v) return false;
  if (!ref) return true;
  return v.id !== ref.versionId || (v.hash || null) !== ref.hash || v.status !== ref.status;
}

export async function reportHash(r) {
  return M.sha256Hex(M.canonical({ caseId: r.caseId, date: r.date, version: r.version, data: r.data, header: r.header, signature: r.signature }));
}

// ---------- 版面（PDF、Word 共用） ----------
export async function renderReport(L, c, rep, header) {
  const d = rep.data;
  const H = header;
  L.title('公共工程監造報表', '附表五');
  L.text(`表報編號：${H.reportNo}`, { size: 10 });
  const [ry, rm, rd] = rocParts(d.fillDate || rep.date);
  L.text(`本日天氣：上午：${d.weatherAM || ''}　　下午：${d.weatherPM || ''}　　　　填報日期：${ry} 年 ${rm} 月 ${rd} 日（星期${M.weekday(d.fillDate || rep.date)}）`, { size: 10 });
  L.space(2);
  const s = 8;
  const dt = (x) => { if (!x) return '　年　月　日'; const [y, m, dd] = rocParts(x); return `${y}年${m}月${dd}日`; };
  L.row([{ t: '工程名稱', f: 1.6, align: 'center' }, { t: H.name, f: 9.4 }]);
  L.row([
    { t: '契約工期', f: 1.6, align: 'center' }, { t: `${H.contractDays} 天`, f: 1, align: 'right', size: s },
    { t: '開工日期', f: 1.25, align: 'center', size: s }, { t: dt(H.startDate), f: 1.55, align: 'center', size: s },
    { t: '預定完工日期', f: 1.25, align: 'center', size: s }, { t: dt(H.plannedEndDate), f: 1.55, align: 'center', size: s },
    { t: '實際完工日期', f: 1.25, align: 'center', size: s }, { t: H.actualEndDate ? dt(H.actualEndDate) : '', f: 1.55, align: 'center', size: s }]);
  const amt = (x) => (x === '' || x === null || x === undefined ? '' : `${Number(x).toLocaleString('zh-TW')} 元`);
  L.row([
    { t: '契約變更次數', f: 1.6, align: 'center' }, { t: `${H.changeCount} 次`, f: 1, align: 'right', size: s },
    { t: '工期展延天數', f: 1.25, align: 'center', size: s }, { t: `${H.extension} 天`, f: 1.55, align: 'right', size: s },
    { t: '契約金額', f: 1.25, align: 'center', size: s },
    { t: `原契約：${amt(H.contractAmount)}\n變更後契約：${amt(H.changedContractAmount)}`, f: 4.35, size: s }]);
  L.row([{ t: '預定進度(%)', f: 1.6, align: 'center' }, { t: fmtNum(d.plannedProgress), f: 3.8, align: 'center' },
    { t: '實際進度(%)', f: 2.8, align: 'center' }, { t: fmtNum(d.actualProgress), f: 2.8, align: 'center' }]);
  L.row([{ t: `${REPORT_SECTIONS[0].label}：\n${d.s1 || ''}`, f: 1, minLines: 5 }]);
  L.row([{ t: `${REPORT_SECTIONS[1].label}：\n${d.s2 || ''}`, f: 1, minLines: 4 }]);
  L.row([{ t: `${REPORT_SECTIONS[2].label}：\n${d.s3 || ''}`, f: 1, minLines: 4 }]);
  L.row([{ t: [
    '四、督導工地職業安全衛生事項：',
    `（一）施工廠商施工前檢查事項辦理情形：${box(d.s4a === '完成')}完成 ${box(d.s4a === '未完成')}未完成`,
    `（二）其他工地安全衛生督導事項：\n${d.s4b || ''}`,
  ].join('\n'), f: 1, minLines: 5 }]);
  L.row([{ t: `${REPORT_SECTIONS[4].label}：\n${d.s5 || ''}`, f: 1, minLines: 4 }]);
  if (rep.signature?.image) {
    const at = new Date(rep.signature.signedAt).toLocaleString('zh-TW', { hour12: false });
    await L.sign('監造單位簽章：', dataUrlBytes(rep.signature.image), `${rep.signature.signer || ''}　第 ${rep.version} 版　簽署時間 ${at}`);
  } else {
    await L.sign('監造單位簽章：', null, '尚未簽署');
  }
  L.space(3);
  for (const note of REPORT_NOTES) L.text(note, { size: 7, gap: 1.2, indent: note.startsWith('註') ? 0 : 12 });
}
