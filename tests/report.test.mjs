import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';
import * as RP from '../js/report.js';

const c = M.newCase({ name: '測試', shortName: '測', contractor: '營造', startDate: '2026-12-01', plannedEndDate: '2027-05-29', approvedDuration: 180,
  items: [{ id: 'a', name: '鋼筋', unit: 'T', contractQty: 100 }, { id: 'b', name: '假設工程', unit: '式', contractQty: 1, lumpSum: true }],
  itemVersions: [{ no: 1, items: [] }, { no: 2, effectiveDate: '2026-12-10', items: [] }],
  extensions: [{ id: 'e', days: 10, effectiveDate: '2026-12-01' }] });
c.itemVersions = [{ no: 1, effectiveDate: '', items: c.items }];

function diary(date, ver, patch = {}, extra = {}) {
  const d = { ...M.emptyLogData(c, date), ...patch };
  return { ...M.newVersion(c.id, date, ver, d), status: 'approved', hash: `h${ver}`, ...extra };
}

test('監造報表帶入施工日誌', () => {
  const d1 = diary('2026-12-01', 1);
  d1.data.items[0].today = '10';
  d1.data.workers = [{ name: '鋼筋工', today: 5 }];
  const d2 = diary('2026-12-02', 1, { sampling: '試體 6 顆', important: '業主會勘', safety: { briefing: '有', newWorker: '無', ppe: '有', other: '' } },
    { review: { overall: 'returned', comment: '請補照片', sections: { s5: { result: '不符', comment: '未戴安全帽' } } } });
  d2.data.items[0].today = '2.5';
  d2.data.items[1].today = '20';
  const r = RP.emptyReportData(c, [d1, d2], '2026-12-02');
  assert.match(r.s1, /鋼筋：本日 2\.5 T，累計 12\.5 T（12\.5%）/);
  assert.match(r.s1, /假設工程：本日 20%，累計 20%/);
  assert.equal(r.s3, '施工日誌取樣試驗紀錄：試體 6 顆');
  assert.equal(r.s4a, '未完成'); // 新進勞工未辦保險
  assert.match(r.s5, /退回，請補照片/);
  assert.match(r.s5, /五、職業安全衛生：未戴安全帽/);
  assert.match(r.s5, /業主會勘/);
  assert.deepEqual(r.diaryRef, { versionId: d2.id, version: 1, hash: 'h1', status: 'approved' });
  // 停工日
  const st = diary('2026-12-03', 1, { type: 'stop', stop: { reason: '豪雨' } });
  assert.equal(RP.emptyReportData(c, [st], '2026-12-03').s1, '本日停工：豪雨');
  // 沒有日誌
  assert.equal(RP.emptyReportData(c, [], '2026-12-04').diaryRef, null);
});

test('日誌變動偵測與表頭', () => {
  const d1 = diary('2026-12-01', 1);
  const rep = { date: '2026-12-01', data: RP.emptyReportData(c, [d1], '2026-12-01') };
  assert.equal(RP.diaryChanged(rep, [d1]), false);
  assert.equal(RP.diaryChanged(rep, [d1, diary('2026-12-01', 2, {}, { status: 'submitted' })]), true);
  assert.equal(RP.diaryChanged(rep, [{ ...d1, status: 'returned' }]), true);
  const H = RP.reportHeader({ ...c, contractAmount: '1000' }, [d1], '2026-12-05');
  assert.equal(H.contractDays, 190); // 180＋展延 10
  assert.equal(H.extension, 10);
  assert.equal(H.reportNo, 5);
  assert.equal(H.changeCount, 0);
  assert.equal(M.exportFileName('2026-12-05', '測', 1, true, 'pdf', '監造報表'), '1151205_監造報表_測_定稿.pdf');
});
