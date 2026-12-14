// 業務流程：存檔、送出、審核、停工、交換檔、備份（組合 model 與 db）
import { db } from './db.js';
import * as M from './model.js';
import { imageSize } from './photo.js';
import * as RP from './report.js';
import * as X7 from './export07.js';

const JSZip = globalThis.JSZip;

export async function deviceUser() {
  return db.getMeta('userName', '');
}

// ---------- 案件 ----------
export async function listCases() {
  const cs = await db.all('cases');
  return cs.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}
export async function getCase(id) {
  return db.get('cases', id);
}
export async function saveCase(c) {
  M.syncItemVersion(c);
  c.updatedAt = new Date().toISOString();
  await db.put('cases', c);
  return c;
}
export async function versionsOf(caseId) {
  return db.byCase('versions', caseId);
}
export async function changesOf(caseId) {
  return db.byCase('changes', caseId);
}

// 確保日誌的列與案件工項同步（案件設定新增工項後）
export function normalizeData(c, data, date) {
  const items = M.logItems(c, date).map((it) => data.items.find((r) => r.itemId === it.id) || { itemId: it.id, today: '', remark: '' });
  const materials = c.materials.map((m) => (data.materials || []).find((r) => r.materialId === m.id) || { materialId: m.id, today: '', remark: '' });
  return { ...data, items, materials };
}

// ---------- 日誌存檔（每次存檔都寫變更紀錄） ----------
export async function saveDraft(c, date, data) {
  const all = await versionsOf(c.id);
  const ofDay = all.filter((v) => v.date === date);
  const latest = ofDay.reduce((a, b) => (!a || b.version > a.version ? b : a), null);
  const prevData = latest ? latest.data : null;
  let target;
  if (!latest) {
    target = M.newVersion(c.id, date, 1, data);
  } else if (latest.status === 'draft') {
    target = { ...latest, data, savedAt: new Date().toISOString() };
  } else if (latest.status === 'returned') {
    target = M.newVersion(c.id, date, latest.version + 1, data); // 退回重送：版次 +1，舊版保留
  } else {
    throw new Error('這一天已送出鎖定，不能修改');
  }
  const by = (await deviceUser()) || '廠商';
  const changes = M.diffData(prevData, data).map((ch) => ({
    id: M.uid(), caseId: c.id, date, version: target.version, at: new Date().toISOString(), by,
    field: ch.field, label: M.fieldLabel(c, data, ch.field), old: ch.old, new: ch.new,
  }));
  // 第一版送出前屬於初次填寫，不記；退回後的修正版（第 2 版起）每次存檔都記
  const meaningful = target.version > 1 ? changes : [];
  await db.putMany([['versions', target], ...meaningful.map((ch) => ['changes', ch])]);
  await refreshRecalc(c);
  return target;
}

// ---------- 送出 ----------
export async function submit(c, date, signatureImage, today) {
  const all = await versionsOf(c.id);
  const { errs } = M.submitBlockers(c, all, date, today);
  if (errs.length) throw new Error(errs.join('；'));
  const ofDay = all.filter((v) => v.date === date);
  const latest = ofDay.reduce((a, b) => (!a || b.version > a.version ? b : a), null);
  if (!latest || latest.status !== 'draft') throw new Error('沒有可送出的填寫中版本');
  const v = { ...latest };
  v.signature = { image: signatureImage, signedAt: new Date().toISOString(), signer: c.siteManager || (await deviceUser()), version: v.version };
  v.status = 'submitted';
  v.submittedAt = new Date().toISOString();
  v.hash = await M.versionHash(v);
  v.snapshot = M.cumulativeForDay(c, all.map((x) => (x.id === v.id ? v : x)), date, v.data);
  v.lastCum = v.snapshot;
  await db.put('versions', v);
  return v;
}

// ---------- 停工批次登記（一次簽名，逐日送出） ----------
export async function registerStops(c, from, to, reason, signatureImage, today) {
  const all = await versionsOf(c.id);
  const byDay = M.groupByDate(all);
  const dates = M.dateRange(from, to).filter((d) => !byDay.has(d));
  if (!dates.length) throw new Error('所選日期都已有日誌');
  const first = dates[0];
  const { errs } = M.submitBlockers(c, all, first, today);
  if (errs.length) throw new Error(errs.join('；'));
  if (to > today) throw new Error('不能登記未來的日期');
  // 中間如果有已存在的日子沒送出，會在 submit 被擋下
  const signedAt = new Date().toISOString();
  const signer = c.siteManager || (await deviceUser());
  const work = [...all];
  const out = [];
  for (const d of dates) {
    const data = { ...M.emptyLogData(c, d), type: 'stop', stop: { reason }, items: [], materials: [] };
    const v = M.newVersion(c.id, d, 1, data);
    const blk = M.submitBlockers(c, work, d, today);
    if (blk.errs.length) throw new Error(`${d}：${blk.errs.join('；')}`);
    v.signature = { image: signatureImage, signedAt, signer, version: 1 };
    v.status = 'submitted';
    v.submittedAt = signedAt;
    v.hash = await M.versionHash(v);
    v.snapshot = M.cumulativeForDay(c, [...work, v], d, v.data);
    v.lastCum = v.snapshot;
    work.push(v);
    out.push(v);
  }
  await db.putMany(out.map((v) => ['versions', v]));
  return out;
}

// ---------- 監造審核 ----------
export async function review(c, versionId, reviewData, signatureImage) {
  const v = await db.get('versions', versionId);
  if (!v || v.status !== 'submitted') throw new Error('這一版不是待審狀態');
  const check = await M.versionHash(v);
  if (check !== v.hash) throw new Error('內容雜湊不符，資料可能被改動');
  v.review = {
    ...reviewData,
    signature: { image: signatureImage, signedAt: new Date().toISOString(), signer: (await deviceUser()) || '監造' },
    reviewedAt: new Date().toISOString(),
    versionHash: v.hash,
  };
  v.status = reviewData.overall; // approved｜returned
  if (v.data.type === 'stop') v.stopCountsInDuration = reviewData.stopCountsInDuration ?? true;
  await db.put('versions', v);
  await refreshRecalc(c);
  return v;
}

export async function batchApproveStops(c, versionIds, countsInDuration, signatureImage) {
  const out = [];
  const signedAt = new Date().toISOString();
  const signer = (await deviceUser()) || '監造';
  for (const id of versionIds) {
    const v = await db.get('versions', id);
    if (!v || v.status !== 'submitted' || v.data.type !== 'stop') continue;
    if ((await M.versionHash(v)) !== v.hash) throw new Error(`${v.date} 內容雜湊不符`);
    v.review = {
      sections: {}, overall: 'approved', comment: '停工登記批次同意',
      signature: { image: signatureImage, signedAt, signer }, reviewedAt: signedAt, versionHash: v.hash,
    };
    v.status = 'approved';
    v.stopCountsInDuration = countsInDuration;
    out.push(v);
  }
  await db.putMany(out.map((v) => ['versions', v]));
  return out;
}

// ---------- 累計重算後加註 ----------
export async function refreshRecalc(c) {
  const all = await versionsOf(c.id);
  const latest = M.latestByDate(all);
  const today = M.localToday();
  const updates = [];
  for (const v of latest.values()) {
    if (!v.snapshot) continue;
    const cur = M.cumulativeForDay(c, all, v.date, v.data);
    if (M.canonical(cur) !== M.canonical(v.lastCum || v.snapshot)) {
      const u = { ...v, lastCum: cur };
      if (v.status === 'approved') u.recalcAt = today;
      updates.push(['versions', u]);
    }
  }
  if (updates.length) await db.putMany(updates);
}

// ---------- 交換檔 ----------
const MAX_SCHEMA = 2; // 1：交換檔（含照片也相容）；2：含照片的備份檔

async function buildZip(payload, extraName, photos = []) {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  const zip = new JSZip();
  zip.file('data.json', bytes);
  // 照片檔名＝內容雜湊，匯入時逐張驗證；JPEG 已壓縮，不再壓
  for (const p of photos) zip.file(`photos/${p.id}.jpg`, p.bytes, { compression: 'STORE' });
  zip.file('checksum.sha256', await M.sha256Hex(bytes));
  zip.file('說明.txt', `施工日誌交換檔\n請用施工日誌 App 的「匯入檔案」開啟，不要解壓縮修改。\n${extraName || ''}\n`);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/zip' });
}

async function readZip(file) {
  let zip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error('不是有效的 .zip 檔');
  }
  const dataFile = zip.file('data.json');
  const sumFile = zip.file('checksum.sha256');
  if (!dataFile || !sumFile) throw new Error('檔案內容不完整（缺 data.json 或檢查碼）');
  const bytes = await dataFile.async('uint8array');
  const sum = (await sumFile.async('string')).trim();
  if ((await M.sha256Hex(bytes)) !== sum) throw new Error('檢查碼不符：檔案在傳送過程中損毀或被修改');
  const payload = JSON.parse(new TextDecoder().decode(bytes));
  if (payload.schema > MAX_SCHEMA) throw new Error('這個檔案由較新版的 App 產生，請先更新 App（重新整理頁面）');
  // 照片：每張的內容雜湊必須和檔名相同，否則整個檔案拒絕
  const photos = [];
  for (const f of Object.values(zip.files)) {
    const m = f.name.match(/^photos\/([0-9a-f]{64})\.jpg$/);
    if (f.dir || !m) continue;
    const pb = await f.async('arraybuffer');
    if ((await M.sha256Hex(pb)) !== m[1]) throw new Error('檔案裡的照片被修改過，整個檔案拒絕匯入');
    photos.push({ id: m[1], bytes: pb });
  }
  return { payload, photos };
}

const SETTINGS_FIELDS = ['format', 'name', 'shortName', 'contractor', 'owner', 'supervisorOrg', 'siteManager', 'permitWord', 'permitNo',
  'startDate', 'plannedEndDate', 'approvedDuration', 'durationType', 'extensions', 'items', 'materials',
  'workerPresets', 'equipmentPresets', 'itemVersions', 'settingsVersion', 'lockedAt'];

function pickSettings(c) {
  return Object.fromEntries(SETTINGS_FIELDS.map((k) => [k, c[k]]));
}

function sentKey(caseId) {
  return `sent|${caseId}`;
}

// 匯出交換檔。預設只放上次匯出之後新增或有變動的；full＝全部重傳
// 回傳 { blob, name, count, photoCount, commit }：檔案確定傳出後呼叫 commit() 記下已傳
export async function exportExchange(c, { full = false } = {}) {
  const all = await versionsOf(c.id);
  const from = c.role;
  const sent = full ? {} : ((await db.getMeta(sentKey(c.id), null))?.map || {});
  const versions = M.pendingForExchange(all, from, sent); // 廠商：送出過的（草稿不外傳）；監造：已審核的
  // 照片：廠商一律附上這些版本用到的照片；監造只在全部重傳時附上（廠商本來就有）
  let photos = [];
  if (from === 'vendor' || full) {
    const got = await getPhotos([...M.photoIdsOf(versions)]);
    photos = [...got.values()];
  }
  const prevMeta = await db.getMeta(sentKey(c.id), null);
  const changesAll = from === 'vendor' ? await changesOf(c.id) : [];
  const since = full ? '' : (prevMeta?.changesAt || '');
  const changes = changesAll.filter((ch) => ch.at > since);
  const payload = {
    format: 'site-diary-exchange',
    schema: 1,
    app: M.APP_VERSION,
    from,
    full,
    createdAt: new Date().toISOString(),
    caseId: c.id,
    settings: from === 'supervisor' ? pickSettings(c) : { settingsVersion: c.settingsVersion },
    versions,
    changes,
  };
  const blob = await buildZip(payload, `${c.name}（${from === 'vendor' ? '廠商→監造' : '監造→廠商'}）`, photos);
  const who = from === 'vendor' ? '廠商' : '監造';
  const name = M.safeFileName(`${M.rocDate7(M.localToday())}_施工日誌交換檔_${c.shortName}_${who}`) + '.zip';
  const commit = async () => {
    const cur = (await db.getMeta(sentKey(c.id), null)) || { map: {}, changesAt: '' };
    for (const v of versions) cur.map[v.id] = M.exchangeFingerprint(v, from);
    const lastCh = changesAll.reduce((m, ch) => (ch.at > m ? ch.at : m), cur.changesAt || '');
    await db.setMeta(sentKey(c.id), { map: cur.map, changesAt: lastCh, at: new Date().toISOString(), count: versions.length });
  };
  return { blob, name, count: versions.length, photoCount: photos.length, size: blob.size, commit };
}

export async function lastSent(caseId) {
  return db.getMeta(sentKey(caseId), null);
}

// ---------- 照片 ----------
export async function addPhoto(c, { bytes, w, h }) {
  const id = await M.sha256Hex(bytes);
  const exists = await db.get('photos', id);
  if (!exists) await db.put('photos', { id, caseId: c.id, bytes, type: 'image/jpeg', w, h, createdAt: new Date().toISOString() });
  return id;
}
export async function getPhotos(ids) {
  const m = new Map();
  for (const id of ids) {
    const p = await db.get('photos', id);
    if (p) m.set(id, p);
  }
  return m;
}
async function storePhotos(caseId, list, wanted) {
  const puts = [];
  for (const p of list) {
    if (wanted && !wanted.has(p.id)) continue;
    if (await db.get('photos', p.id)) continue;
    const sz = imageSize(p.bytes) || {};
    puts.push(['photos', { id: p.id, caseId, bytes: p.bytes, type: 'image/jpeg', w: sz.w, h: sz.h, createdAt: new Date().toISOString() }]);
  }
  await db.putMany(puts);
  return puts.length;
}
// 清掉沒有任何日誌用到的照片（只清 1 天前加入的，避免清到正在填寫的）
export async function gcPhotos() {
  const used = M.photoIdsOf(await db.all('versions'));
  const before = new Date(Date.now() - 86400000).toISOString();
  const old = await db.photoKeysBefore(before);
  const drop = old.filter((k) => !used.has(k));
  await db.delMany('photos', drop);
  return drop.length;
}

export async function importExchange(file) {
  const { payload: p, photos: zipPhotos } = await readZip(file);
  if (p.format !== 'site-diary-exchange') throw new Error('不是施工日誌交換檔');
  const report = { caseName: '', added: 0, same: 0, conflicts: [], reviewsApplied: 0, settings: '', created: false, photos: 0, missingPhotos: 0, missingDates: [] };
  // 任何一筆內容與雜湊不符 → 視為被竄改，整個檔案拒絕
  for (const inc of p.versions || []) {
    if ((await M.versionHash(inc)) !== inc.hash) {
      throw new Error(`檔案內容被修改過（${inc.date} 第${inc.version}版與簽署時不符），整個檔案拒絕匯入`);
    }
  }
  let c = await getCase(p.caseId);

  if (p.from === 'supervisor') {
    // 收到監造的設定包／審核結果
    const s = p.settings;
    if (!c) {
      c = M.newCase({ ...s, id: p.caseId, role: 'vendor' });
      await saveCase(c);
      report.created = true;
      report.settings = '已建立案件（廠商模式）';
    } else if (c.role === 'supervisor') {
      throw new Error('這是本機自己建立的案件（監造），不需要匯入監造的檔案');
    } else if (s.settingsVersion > c.settingsVersion) {
      Object.assign(c, s);
      await saveCase(c);
      report.settings = `案件設定已更新為第 ${s.settingsVersion} 版`;
    } else if (s.settingsVersion < c.settingsVersion) {
      report.settings = `檔案的案件設定（第 ${s.settingsVersion} 版）比本機舊，已略過設定`;
    } else {
      report.settings = '案件設定相同';
    }
    report.caseName = c.name;
    const puts = [];
    const addedVersions = [];
    for (const inc of p.versions) {
      if ((await M.versionHash(inc)) !== inc.hash) {
        report.conflicts.push(`${inc.date} 第${inc.version}版：內容與雜湊不符，已拒絕`);
        continue;
      }
      if (!inc.review || inc.review.versionHash !== inc.hash) {
        report.conflicts.push(`${inc.date} 第${inc.version}版：審核未綁定此版內容，已拒絕`);
        continue;
      }
      const local = await db.get('versions', inc.id);
      if (!local) {
        puts.push(['versions', inc]); // 本機遺失時以監造資料補回
        report.added++;
        addedVersions.push(inc);
      } else if (local.hash !== inc.hash) {
        report.conflicts.push(`${inc.date} 第${inc.version}版：與本機送出內容不同，未覆蓋`);
      } else if (local.review) {
        if (M.canonical(local.review) === M.canonical(inc.review)) report.same++;
        else report.conflicts.push(`${inc.date} 第${inc.version}版：本機已有不同的審核結果，未覆蓋`);
      } else {
        puts.push(['versions', { ...local, review: inc.review, status: inc.status, stopCountsInDuration: inc.stopCountsInDuration }]);
        report.reviewsApplied++;
      }
    }
    await db.putMany(puts);
    report.photos = await storePhotos(c.id, zipPhotos, M.photoIdsOf(addedVersions));
  } else if (p.from === 'vendor') {
    // 監造收到廠商送出的日誌
    if (!c) throw new Error('本機沒有這個案件。廠商的檔案只能匯入到建立案件的監造手機');
    if (c.role !== 'supervisor') throw new Error('本機是廠商模式，不能匯入廠商的檔案');
    if (p.settings.settingsVersion !== c.settingsVersion) {
      report.settings = `注意：廠商使用的案件設定是第 ${p.settings.settingsVersion} 版，本機是第 ${c.settingsVersion} 版，請重發設定包`;
    }
    report.caseName = c.name;
    const puts = [];
    const addedVersions = [];
    for (const inc0 of p.versions) {
      const inc = { ...inc0, review: null, status: 'submitted', stopCountsInDuration: null, recalcAt: null };
      if (!inc.submittedAt || !inc.signature) continue;
      if ((await M.versionHash(inc)) !== inc.hash) {
        report.conflicts.push(`${inc.date} 第${inc.version}版：內容與雜湊不符，已拒絕`);
        continue;
      }
      const local = await db.get('versions', inc.id);
      const d = M.decideIncomingVersion(local, inc);
      if (d === 'add') { puts.push(['versions', inc]); report.added++; addedVersions.push(inc); }
      else if (d === 'same') report.same++;
      else report.conflicts.push(`${inc.date} 第${inc.version}版：本機已有不同內容，未覆蓋`);
    }
    const existingChanges = new Set((await changesOf(c.id)).map((x) => x.id));
    for (const ch of p.changes || []) if (!existingChanges.has(ch.id) && ch.caseId === c.id) puts.push(['changes', ch]);
    await db.putMany(puts);
    report.photos = await storePhotos(c.id, zipPhotos, M.photoIdsOf(addedVersions));
    // 檢查：有沒有缺照片、缺日期（廠商漏傳時請對方「全部重傳」）
    const nowAll = await versionsOf(c.id);
    const need = [...M.photoIdsOf(nowAll)];
    const have = await getPhotos(need);
    report.missingPhotos = need.length - have.size;
    report.missingDates = M.missingDates(c, nowAll);
  } else {
    throw new Error('無法辨識檔案來源');
  }
  if (c) await refreshRecalc(await getCase(c.id));
  return report;
}

// 監造建立設定包：鎖定並升版
export async function lockAndBumpSettings(c) {
  c.settingsVersion = (c.settingsVersion || 0) + 1;
  c.lockedAt = c.lockedAt || new Date().toISOString();
  await saveCase(c);
  return c;
}

// ---------- 整機備份／還原 ----------
export async function exportBackup() {
  const dump = await db.dumpAll();
  dump.meta = dump.meta.filter((m) => m.key !== 'lastBackupAt');
  const photos = await db.all('photos');
  const photoIndex = photos.map(({ bytes, ...rest }) => rest);
  const payload = { format: 'site-diary-backup', schema: 2, app: M.APP_VERSION, createdAt: new Date().toISOString(), dump, photoIndex };
  const blob = await buildZip(payload, '整機備份（含所有案件與照片）', photos);
  await db.setMeta('lastBackupAt', new Date().toISOString());
  const name = `${M.rocDate7(M.localToday())}_施工日誌備份.zip`;
  return { blob, name };
}

export async function restoreBackup(file) {
  const { payload: p, photos } = await readZip(file);
  if (p.format !== 'site-diary-backup') throw new Error('不是施工日誌備份檔');
  const info = new Map((p.photoIndex || []).map((x) => [x.id, x]));
  const records = photos.map((ph) => ({ type: 'image/jpeg', createdAt: p.createdAt, ...(info.get(ph.id) || {}), id: ph.id, bytes: ph.bytes }));
  await db.replaceAll({ ...p.dump, photos: records });
  await db.setMeta('lastBackupAt', p.createdAt);
  return { cases: p.dump.cases.length, versions: p.dump.versions.length, photos: records.length, createdAt: p.createdAt };
}

// ---------- 監造報表（只在監造手機） ----------
export async function reportsOf(caseId) {
  return db.byCase('reports', caseId);
}
function latestReport(list, date) {
  return list.filter((r) => r.date === date).reduce((a, b) => (!a || b.version > a.version ? b : a), null);
}
export async function createReport(c, date) {
  if (c.role !== 'supervisor') throw new Error('只有監造可以建立監造報表');
  if (latestReport(await reportsOf(c.id), date)) throw new Error('這一天已經有監造報表');
  const now = new Date().toISOString();
  const r = {
    id: `${c.id}|${date}|1`, caseId: c.id, date, version: 1, status: 'draft',
    data: RP.emptyReportData(c, await versionsOf(c.id), date),
    header: null, signature: null, hash: null, createdAt: now, savedAt: now,
  };
  await db.put('reports', r);
  return r;
}
export async function saveReport(rep) {
  const cur = await db.get('reports', rep.id);
  if (cur && cur.status !== 'draft') throw new Error('這一版已簽名定稿，不能修改');
  rep.savedAt = new Date().toISOString();
  await db.put('reports', rep);
  return rep;
}
// 重新帶入施工日誌（覆蓋天氣、進度、一、四（一）、五；三只在空白時帶入）
export async function refillReport(c, rep) {
  const f = RP.fromDiary(c, await versionsOf(c.id), rep.date);
  if (!f.diaryRef) throw new Error('這一天沒有施工日誌');
  const { s3, ...rest } = f;
  rep.data = { ...rep.data, ...rest, s3: rep.data.s3 || s3 };
  return saveReport(rep);
}
export async function signReport(c, date, signatureImage) {
  const rep = latestReport(await reportsOf(c.id), date);
  if (!rep || rep.status !== 'draft') throw new Error('沒有可簽名的草稿');
  rep.header = RP.reportHeader(c, await versionsOf(c.id), date);
  rep.signature = { image: signatureImage, signedAt: new Date().toISOString(), signer: (await deviceUser()) || '監造' };
  rep.status = 'signed';
  rep.hash = await RP.reportHash(rep);
  await db.put('reports', rep);
  return rep;
}
// 已簽名的報表要修改：升一版（舊版保留）
export async function reviseReport(c, date) {
  const cur = latestReport(await reportsOf(c.id), date);
  if (!cur || cur.status !== 'signed') throw new Error('只有已簽名的報表需要升版');
  const now = new Date().toISOString();
  const r = { ...structuredClone(cur), id: `${c.id}|${date}|${cur.version + 1}`, version: cur.version + 1, status: 'draft',
    header: null, signature: null, hash: null, createdAt: now, savedAt: now };
  await db.put('reports', r);
  return r;
}

// ---------- 匯出給 Excel（週報、月報在 Excel 產生） ----------
export async function exportForExcel(c, from, to) {
  if (c.role !== 'supervisor') throw new Error('只有監造可以匯出');
  if (!from || !to || from > to) throw new Error('日期區間不正確');
  const r = X7.buildExcelExport(c, await versionsOf(c.id), await reportsOf(c.id), from, to);
  const zip = new JSZip();
  const j = (o) => JSON.stringify(o, null, 1);
  zip.file('project.json', j({ project: r.project }));
  zip.file('items.json', j({ items: r.items }));
  for (const d of r.days) zip.file(d.file, j(d.json));
  zip.file('清單.txt', X7.summaryText(c, from, to, r));
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/zip' });
  await db.setMeta(`excel|${c.id}`, { from, to, at: new Date().toISOString() });
  const name = M.safeFileName(`${M.rocDate7(to)}_監造報表資料_${c.shortName}`) + '.zip';
  return { blob, name, days: r.days.length, excluded: r.excluded.length, warnings: r.warnings };
}
export async function lastExcelExport(caseId) {
  return db.getMeta(`excel|${caseId}`, null);
}

// ---------- PIN ----------
export async function setPin(pin) {
  const salt = M.uid();
  await db.setMeta('pin', { salt, hash: await M.sha256Hex(salt + pin) });
}
export async function hasPin() {
  return !!(await db.getMeta('pin'));
}
export async function checkPin(pin) {
  const p = await db.getMeta('pin');
  if (!p) return false;
  return (await M.sha256Hex(p.salt + pin)) === p.hash;
}
