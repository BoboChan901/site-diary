import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';
import { buildExcelExport, summaryText } from '../js/export07.js';

const items = [{ id: 'a', code: '壹.一.1', name: '鋼筋', unit: 'T', contractQty: 100 }, { id: 'b', code: '壹.一.2', name: '假設工程', unit: '式', contractQty: 1, lumpSum: true },
  { id: 'c', code: '', name: '手動工項', unit: 'm', contractQty: 10 }];
const c = M.newCase({ name: '測試工程', shortName: '測', contractor: '營造', supervisorOrg: '某建築師事務所', startDate: '2026-12-01', plannedEndDate: '2027-05-29',
  approvedDuration: 180, contractAmount: '1000000', items, itemVersions: [{ no: 1, effectiveDate: '', items }] });
const mk = (date, ver, status, set, patch = {}) => {
  const d = { ...M.emptyLogData(c, date), plannedProgress: '1.5', actualProgress: '1.2', ...patch };
  for (const [id, q] of Object.entries(set)) d.items.find((r) => r.itemId === id).today = q;
  return { ...M.newVersion(c.id, date, ver, d), status, hash: 'h' + date };
};

test('匯出給 Excel：只含已同意的日誌，格式對應 daily_report', () => {
  const diaries = [mk('2026-12-01', 1, 'approved', { a: '2.5', b: '10' }), mk('2026-12-02', 1, 'returned', { a: '1' }),
    mk('2026-12-03', 1, 'approved', { a: '3', b: '5', c: '2' }), mk('2026-12-04', 1, 'approved', {}, { type: 'stop', stop: { reason: '豪雨' } })];
  const reports = [{ date: '2026-12-01', version: 1, status: 'signed', signature: { signedAt: 'x' },
    data: { weatherAM: '雨', weatherPM: '陰', s1: '甲', s2: '乙', s3: '丙', s4a: '未完成', s4b: '丁', s5: '戊', actualProgress: '1.1', diaryRef: { versionId: diaries[0].id, hash: diaries[0].hash, status: 'approved' } } }];
  reports.push({ ...reports[0], version: 2, status: 'draft', signature: null, data: { ...reports[0].data, s2: '修改中' } });
  const r = buildExcelExport(c, diaries, reports, '2026-12-01', '2026-12-05');
  assert.ok(r.warnings.some((w) => w.includes('第 2 版修改中')));
  assert.deepEqual(r.days.map((d) => d.date), ['2026-12-01', '2026-12-03', '2026-12-04']);
  assert.deepEqual(r.excluded.map((x) => x[0]), ['2026-12-02', '2026-12-05']);
  const d1 = r.days[0].json.day;
  assert.equal(d1.date, '115/12/01');
  assert.equal(d1.report_no, '001');
  assert.deepEqual(d1.quantities, { '壹.一.1': 2.5 });
  assert.deepEqual(d1.lump_cum_pct, { '壹.一.2': 10 });
  assert.equal(d1.weather_am, '雨'); // 已簽監造報表優先
  assert.equal(d1.s4_precheck, false);
  assert.equal(d1.s4_other, '丁');
  assert.equal(d1.s2, '乙'); // 用已簽名的第 1 版
  assert.equal(d1.contractor_actual_pct, 1.1);
  const d3 = r.days[1].json.day;
  assert.deepEqual(d3.quantities, { '壹.一.1': 3, '?手動工項': 2 });
  assert.deepEqual(d3.lump_cum_pct, { '壹.一.2': 15 });
  assert.equal(d3.contractor_cum['壹.一.2'], 0.15); // 一式累計換成式數
  assert.equal(d3.contractor_cum['壹.一.1'], 6.5); // 日誌累計含退回中的 12/02（依 App 規則），另有提醒
  assert.ok(r.warnings.some((w) => w.startsWith('2026-12-02') && w.includes('累計')));
  assert.equal(d3.s1, undefined); // 沒有已簽監造報表
  const d4 = r.days[2].json.day;
  assert.equal(d4.s4_precheck, null);
  assert.equal(d4.s1, '本日停工：豪雨');
  assert.equal(r.project.start_date, '115/12/01');
  assert.equal(r.project.amount_original, 1000000);
  assert.equal(r.project.contract_days, 180);
  assert.ok(r.warnings.some((w) => w.includes('沒有項次')));
  assert.ok(summaryText(c, '2026-12-01', '2026-12-05', r).includes('未匯出 2 天'));
});
