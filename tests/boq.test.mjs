import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../js/boq.js';
import * as M from '../js/model.js';

import { sampleRows } from './fixtures.mjs';

test('解析 PCCES 詳細表：續行、小計、非發包、上層名稱', () => {
  const r = B.parseBoq(sampleRows());
  assert.ok(r.ok);
  assert.equal(B.findProjectName(sampleRows()), '測試集會所新建工程');
  assert.equal(r.items.length, 6);
  assert.equal(r.excludedCount, 1);
  assert.equal(r.items[0].name, '施工圍籬，組合式圍籬H=2.4m(含防溢座)');
  assert.equal(r.items[1].lumpSum, true);
  assert.equal(r.items[4].name, '電錶箱 KWH PANEL／CASE 600Wx1600H');
  assert.equal(r.items.find((i) => i.sectionName === '職業安全衛生管理費').defaultSelected, false);
  assert.equal(r.items[0].defaultSelected, true);
});

test('找不到表頭時可手動指定欄位', () => {
  const rows = [['x'], ['A1', '甲項', 'M', 3], ['壹.一.1', '乙項', 'M', 5]];
  assert.equal(B.parseBoq(rows).ok, false);
  const r = B.parseBoq(rows, { headerRow: 0, cols: { code: 0, name: 1, unit: 2, qty: 3 } });
  assert.equal(r.items.length, 1);
  assert.equal(B.colLetter(0), 'A');
  assert.equal(B.colLetter(27), 'AB');
});

test('變更設計配對：項次重編仍可用名稱＋單位配上', () => {
  const v1 = B.parseBoq(sampleRows(1)).items.map((b) => B.toCaseItem(b, 'id-' + b.code, true));
  const v2 = B.parseBoq(sampleRows(2)).items;
  const { pairs, unmatchedOld, unmatchedNew } = B.matchVersions(v1, v2);
  const mold = v1.find((i) => i.name === '普通模板組立');
  assert.equal(v2[pairs.get(mold.id)].code, '壹.二.2');
  assert.equal(unmatchedOld.length, 0);
  assert.deepEqual(unmatchedNew.map((i) => v2[i].name), ['清水模板']);
});

test('依生效日取工項版本', () => {
  const a = { id: 'a', name: 'A', selected: true };
  const b = { id: 'b', name: 'B', selected: true };
  const off = { id: 'x', name: 'X', selected: false };
  const c = { items: [a, b], itemVersions: [{ no: 1, effectiveDate: '', items: [a, off] }, { no: 2, effectiveDate: '2026-12-05', items: [a, b] }] };
  assert.deepEqual(M.logItems(c, '2026-12-04').map((i) => i.id), ['a']);
  assert.deepEqual(M.logItems(c, '2026-12-05').map((i) => i.id), ['a', 'b']);
  assert.equal(M.allItems(c).length, 3);
});
