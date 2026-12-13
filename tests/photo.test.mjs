import test from 'node:test';
import assert from 'node:assert/strict';
import { readExifDate, imageSize } from '../js/photo.js';
import * as M from '../js/model.js';

// 做一個最小的 JPEG：APP1(EXIF, DateTimeOriginal) + SOF0(寬高)
function fakeJpeg(dateStr, le = true, w = 1600, h = 1200) {
  const tiff = [];
  const u16 = (n) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n) => (le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24] : [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  tiff.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
  // IFD0 @8：1 筆 ExifIFD 指標
  tiff.push(...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(26), ...u32(0));
  // Exif IFD @26：1 筆 DateTimeOriginal，字串放 @44
  tiff.push(...u16(1), ...u16(0x9003), ...u16(2), ...u32(20), ...u32(44), ...u32(0));
  tiff.push(...[...dateStr].map((ch) => ch.charCodeAt(0)), 0);
  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = app1.length + 2;
  const sof = [0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...app1, ...sof, 0xff, 0xda, 0, 2, 0xff, 0xd9]).buffer;
}

test('讀 EXIF 拍攝時間（little / big endian）', () => {
  assert.equal(readExifDate(fakeJpeg('2026:12:02 09:15:30')), '2026-12-02 09:15');
  assert.equal(readExifDate(fakeJpeg('2026:12:02 09:15:30', false)), '2026-12-02 09:15');
  assert.equal(readExifDate(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer), '');
  assert.equal(readExifDate(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer), '');
});

test('讀圖片寬高', () => {
  assert.deepEqual(imageSize(fakeJpeg('2026:12:02 09:15:30', true, 1600, 900)), { w: 1600, h: 900, type: 'jpeg' });
});

test('增量交換：只挑新的或有變動的', () => {
  const v1 = { id: 'a', submittedAt: 'x', hash: 'h1' };
  const v2 = { id: 'b', submittedAt: 'x', hash: 'h2' };
  const draft = { id: 'c', submittedAt: null, hash: null };
  const sent = { a: 'h1' };
  assert.deepEqual(M.pendingForExchange([v1, v2, draft], 'vendor', sent).map((v) => v.id), ['b']);
  // 監造：審核後才傳；審核內容改變（例如重審）要再傳
  const r1 = { id: 'a', hash: 'h1', status: 'approved', review: { reviewedAt: 't1' } };
  const r2 = { id: 'b', hash: 'h2', status: 'submitted', review: null };
  const sentSup = { a: M.exchangeFingerprint(r1, 'supervisor') };
  assert.deepEqual(M.pendingForExchange([r1, r2], 'supervisor', sentSup), []);
  assert.deepEqual(M.pendingForExchange([{ ...r1, review: { reviewedAt: 't2' } }], 'supervisor', sentSup).length, 1);
  assert.equal(M.pendingForExchange([v1, v2], 'vendor', {}).length, 2);
});

test('缺漏日期與照片引用', () => {
  const c = { startDate: '2026-12-01' };
  const vs = [{ date: '2026-12-01' }, { date: '2026-12-04' }];
  assert.deepEqual(M.missingDates(c, vs), ['2026-12-02', '2026-12-03']);
  assert.deepEqual(M.missingDates(c, []), []);
  const ids = M.photoIdsOf([{ data: { photos: [{ id: 'p1' }, { id: 'p2' }] } }, { data: {} }, { data: { photos: [{ id: 'p1' }] } }]);
  assert.deepEqual([...ids].sort(), ['p1', 'p2']);
  assert.equal(M.fieldLabel({ items: [], itemVersions: [], materials: [] }, {}, 'photos[1].caption'), '照片2／說明');
});
