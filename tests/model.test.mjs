import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';

const c = M.newCase({ name: '測試工程', shortName: '林邊集會所', contractor: '某營造', startDate: '2026-12-01',
  approvedDuration: 100, items: [{ id: 'i1', name: '模板', unit: 'm2', contractQty: 100 }, { id: 'i2', name: '假設工程', unit: '式', contractQty: 1, lumpSum: true }] });

function v(date, version, status, today = {}, extra = {}) {
  const data = M.emptyLogData(c, date);
  data.items = data.items.map((r) => ({ ...r, today: today[r.itemId] ?? '' }));
  return { ...M.newVersion(c.id, date, version, data), status, submittedAt: status === 'draft' ? null : 'x', ...extra };
}

test('民國日期與檔名', () => {
  assert.equal(M.rocDate7('2026-12-12'), '1151212');
  assert.equal(M.exportFileName('2026-12-12', '林邊集會所', 1, false, 'pdf'), '1151212_施工日誌_林邊集會所_v1.pdf');
  assert.equal(M.exportFileName('2026-12-12', '林邊/集會:所', 3, true, 'pdf'), '1151212_施工日誌_林邊集會所_定稿.pdf');
});

test('前一天未送出不能送出後一天；退回修正中不擋', () => {
  const vs = [v('2026-12-01', 1, 'submitted'), v('2026-12-02', 1, 'draft')];
  assert.equal(M.submitBlockers(c, vs, '2026-12-03', '2026-12-10').errs.length, 1);
  assert.equal(M.submitBlockers(c, vs, '2026-12-02', '2026-12-10').errs.length, 0);
  // 12/02 第1版退回、第2版修正中 → 不擋 12/03
  const vs2 = [v('2026-12-01', 1, 'approved'), v('2026-12-02', 1, 'returned'), v('2026-12-02', 2, 'draft')];
  assert.equal(M.submitBlockers(c, vs2, '2026-12-03', '2026-12-10').errs.length, 0);
  assert.equal(M.dayStatus(vs2.filter((x) => x.date === '2026-12-02')), 'revising');
  // 缺一天沒填
  assert.equal(M.submitBlockers(c, [v('2026-12-01', 1, 'submitted')], '2026-12-04', '2026-12-10').missing.length, 2);
  // 未來日期
  assert.ok(M.submitBlockers(c, [], '2026-12-01', '2026-11-30').errs.length);
});

test('累計取每天最新版（含修正中）', () => {
  const vs = [
    v('2026-12-01', 1, 'approved', { i1: 10, i2: 5 }),
    v('2026-12-02', 1, 'returned', { i1: 20 }),
    v('2026-12-02', 2, 'draft', { i1: 15 }),
    v('2026-12-03', 1, 'submitted', { i1: 7.5 }),
  ];
  const cum = M.computeCumulative(c, vs, '2026-12-03');
  assert.equal(cum.items.i1, 32.5);
  assert.equal(cum.items.i2, 5);
  assert.equal(M.computeCumulative(c, vs, '2026-12-01').items.i1, 10);
});

test('停工日不計數量；工作天扣除不計工期的停工', () => {
  const stop = v('2026-12-02', 1, 'approved', { i1: 99 });
  stop.data.type = 'stop';
  stop.stopCountsInDuration = false;
  const vs = [v('2026-12-01', 1, 'approved', { i1: 1 }), stop];
  assert.equal(M.computeCumulative(c, vs, '2026-12-02').items.i1, 1);
  const cal = M.durationInfo(c, vs, '2026-12-02');
  assert.equal(cal.used, 2);
  assert.equal(cal.total, 100);
  // 工作天：核定工期＝原工期＋展延＋不計工期天數；累計工期為日曆天
  const wk = M.durationInfo({ ...c, durationType: 'working', extensions: [{ days: 10, effectiveDate: '2026-12-02' }] }, vs, '2026-12-02');
  assert.equal(wk.used, 2);
  assert.equal(wk.extension, 10);
  assert.equal(wk.nonCount, 1);
  assert.equal(wk.total, 111);
  assert.equal(wk.remaining, 109);
  // 生效日前的展延不算
  assert.equal(M.durationInfo({ ...c, extensions: [{ days: 10, effectiveDate: '2026-12-05' }] }, vs, '2026-12-02').extension, 0);
});

test('變更紀錄比對', () => {
  const a = M.emptyLogData(c, '2026-12-01');
  const b = structuredClone(a);
  b.items[0].today = '12';
  b.safety.ppe = '無';
  const d = M.diffData(a, b);
  assert.equal(d.length, 2);
  assert.equal(M.fieldLabel(c, b, 'items[0].today'), '施工項目／模板／本日');
});

test('雜湊與匯入決定', async () => {
  const x = v('2026-12-01', 1, 'submitted', { i1: 3 });
  x.hash = await M.versionHash(x);
  const y = { ...x, review: { overall: 'approved' } };
  assert.equal(await M.versionHash(y), x.hash); // 審核不影響內容雜湊
  assert.equal(M.decideIncomingVersion(null, x), 'add');
  assert.equal(M.decideIncomingVersion(x, y), 'same');
  const z = structuredClone(x); z.data.items[0].today = 4; z.hash = await M.versionHash(z);
  assert.equal(M.decideIncomingVersion(x, z), 'conflict');
});

test('表報編號依報表製作天數', () => {
  assert.equal(M.reportNo(c, '2026-12-01'), 1);
  assert.equal(M.reportNo(c, '2026-12-31'), 31);
});

test('案件驗證', () => {
  assert.deepEqual(M.validateCase(c), []);
  assert.ok(M.validateCase({ ...c, shortName: 'a/b' }).length);
});
