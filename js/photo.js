// 照片：讀拍攝時間、壓縮、取尺寸（readExifDate／imageSize 為純函式，可在 node 測試）

const LONG_EDGE = 1600;
const QUALITY = 0.82;

// 從 JPEG 的 EXIF 讀拍攝時間，回傳 'YYYY-MM-DD HH:mm' 或 ''
export function readExifDate(buf) {
  const b = new Uint8Array(buf);
  if (b[0] !== 0xff || b[1] !== 0xd8) return '';
  let p = 2;
  while (p + 4 < b.length) {
    if (b[p] !== 0xff) return '';
    const marker = b[p + 1];
    const len = (b[p + 2] << 8) | b[p + 3];
    if (marker === 0xda) return ''; // 影像資料開始，沒有 EXIF
    if (marker === 0xe1 && String.fromCharCode(...b.subarray(p + 4, p + 8)) === 'Exif') {
      return parseTiffDate(b, p + 10, Math.min(b.length, p + 2 + len));
    }
    p += 2 + len;
  }
  return '';
}

function parseTiffDate(b, start, end) {
  const le = b[start] === 0x49;
  const u16 = (o) => (le ? b[start + o] | (b[start + o + 1] << 8) : (b[start + o] << 8) | b[start + o + 1]);
  const u32 = (o) => (le
    ? (b[start + o] | (b[start + o + 1] << 8) | (b[start + o + 2] << 16) | (b[start + o + 3] << 24)) >>> 0
    : ((b[start + o] << 24) | (b[start + o + 1] << 16) | (b[start + o + 2] << 8) | b[start + o + 3]) >>> 0);
  const inRange = (o, n) => start + o + n <= end;
  const readIfd = (off) => {
    const tags = {};
    if (!inRange(off, 2)) return tags;
    const n = u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      if (!inRange(e, 12)) break;
      tags[u16(e)] = { type: u16(e + 2), count: u32(e + 4), value: u32(e + 8) };
    }
    return tags;
  };
  const ascii = (t) => {
    if (!t || t.type !== 2 || t.count < 19 || !inRange(t.value, 19)) return '';
    return String.fromCharCode(...b.subarray(start + t.value, start + t.value + 19));
  };
  try {
    const ifd0 = readIfd(u32(4));
    let s = '';
    if (ifd0[0x8769]) {
      const ex = readIfd(ifd0[0x8769].value);
      s = ascii(ex[0x9003]) || ascii(ex[0x9004]);
    }
    s = s || ascii(ifd0[0x0132]);
    const m = s.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/);
    return m && m[1] !== '0000' ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : '';
  } catch {
    return '';
  }
}

// 讀 PNG／JPEG 的寬高
export function imageSize(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0x89 && b[1] === 0x50) {
    const dv = new DataView(b.buffer, b.byteOffset);
    return { w: dv.getUint32(16), h: dv.getUint32(20), type: 'png' };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let p = 2;
    while (p + 9 < b.length) {
      if (b[p] !== 0xff) { p++; continue; }
      const m = b[p + 1];
      const len = (b[p + 2] << 8) | b[p + 3];
      if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) {
        return { h: (b[p + 5] << 8) | b[p + 6], w: (b[p + 7] << 8) | b[p + 8], type: 'jpeg' };
      }
      p += 2 + len;
    }
  }
  return null;
}

function localStamp(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function decode(file) {
  if (globalThis.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* 改用 img */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 壓縮成長邊 1600px 的 JPEG（同時去除 GPS 等 EXIF 資訊）
// 回傳 { bytes(ArrayBuffer), w, h, takenAt, dateSource: 'exif'|'file' }
export async function compressPhoto(file) {
  const raw = await file.arrayBuffer();
  let takenAt = readExifDate(raw);
  const dateSource = takenAt ? 'exif' : 'file';
  if (!takenAt) takenAt = localStamp(file.lastModified || Date.now());
  let img;
  try {
    img = await decode(file);
  } catch {
    throw new Error(`「${file.name}」無法讀取，請改用 JPG 或 PNG 照片`);
  }
  const sw = img.width;
  const sh = img.height;
  const k = Math.min(1, LONG_EDGE / Math.max(sw, sh));
  const w = Math.round(sw * k);
  const h = Math.round(sh * k);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  if (img.close) img.close();
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', QUALITY));
  if (!blob) throw new Error('照片壓縮失敗');
  return { bytes: await blob.arrayBuffer(), w, h, takenAt, dateSource };
}
