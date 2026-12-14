import { db } from './db.js';
import * as M from './model.js';
import * as S from './services.js';
import { buildLogPdf, buildReportPdf } from './pdf.js';
import { buildLogDocx, buildReportDocx } from './docx.js';
import * as RP from './report.js';
import { compressPhoto } from './photo.js';
import * as B from './boq.js';
import { h, toast, modal, confirmBox, promptBox, signaturePad, shareOrDownload, pickFile, statusChip } from './ui.js';

const app = document.getElementById('app');
const state = { mode: 'vendor', unlocked: false };

// ---------- 路由 ----------
const routes = [
  [/^#?\/?$/, viewHome],
  [/^#\/settings$/, viewSettings],
  [/^#\/case\/new$/, () => viewCaseEdit(null)],
  [/^#\/case\/([^/]+)\/edit$/, (id) => viewCaseEdit(id)],
  [/^#\/case\/([^/]+)\/stop$/, (id) => viewStop(id)],
  [/^#\/case\/([^/]+)\/boq$/, (id) => viewBoqImport(id)],
  [/^#\/case\/([^/]+)\/items$/, (id) => viewItemSelect(id)],
  [/^#\/case\/([^/]+)\/change$/, (id) => viewChange(id)],
  [/^#\/case\/([^/]+)\/changes$/, (id) => viewChanges(id)],
  [/^#\/case\/([^/]+)\/reports$/, (id) => viewReports(id)],
  [/^#\/case\/([^/]+)\/report\/(\d{4}-\d{2}-\d{2})(?:\/v(\d+))?$/, (id, d, v) => viewReport(id, d, v ? Number(v) : null)],
  [/^#\/case\/([^/]+)\/day\/(\d{4}-\d{2}-\d{2})(?:\/v(\d+))?$/, (id, d, v) => viewDay(id, d, v ? Number(v) : null)],
  [/^#\/case\/([^/]+)$/, (id) => viewCase(id)],
];

async function render() {
  const hash = location.hash || '#/';
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (m) {
      try {
        app.replaceChildren(h('p', { class: 'muted pad' }, '載入中…'));
        const node = await fn(...m.slice(1).map((x) => (x ? decodeURIComponent(x) : x)));
        app.replaceChildren(node);
        window.scrollTo(0, 0);
      } catch (e) {
        console.error(e);
        app.replaceChildren(page('錯誤', h('p', { class: 'error' }, e.message), h('a', { href: '#/', class: 'btn' }, '回首頁')));
      }
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', render);

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function page(title, ...children) {
  return h('div', { class: 'page' },
    h('header', { class: 'topbar' },
      location.hash && location.hash !== '#/' ? h('button', { class: 'back', onclick: () => history.back(), 'aria-label': '返回' }, '‹') : null,
      h('h1', {}, title),
      h('span', { class: `mode mode-${state.mode}` }, state.mode === 'supervisor' ? '監造模式' : '廠商模式')),
    h('main', {}, children));
}

async function requireSupervisor() {
  if (state.mode === 'supervisor' && state.unlocked) return true;
  if (!(await S.hasPin())) {
    const p1 = await promptBox('設定監造 PIN', '第一次使用監造模式，請設定 4～8 位數字 PIN', { type: 'password' });
    if (!p1) return false;
    if (!/^\d{4,8}$/.test(p1)) { toast('PIN 要 4～8 位數字', 'error'); return false; }
    const p2 = await promptBox('再輸入一次', '確認 PIN', { type: 'password' });
    if (p1 !== p2) { toast('兩次輸入不同', 'error'); return false; }
    await S.setPin(p1);
  } else {
    const p = await promptBox('監造模式', '請輸入 PIN', { type: 'password' });
    if (p === null) return false;
    if (!(await S.checkPin(p))) { toast('PIN 錯誤', 'error'); return false; }
  }
  state.mode = 'supervisor';
  state.unlocked = true;
  return true;
}

async function openCase(c) {
  if (c.role === 'supervisor' && !(state.mode === 'supervisor' && state.unlocked)) {
    if (!(await requireSupervisor())) return;
  }
  go(`#/case/${c.id}`);
}

async function guardCase(id) {
  const c = await S.getCase(id);
  if (!c) throw new Error('找不到這個案件');
  if (c.role === 'supervisor' && !(state.mode === 'supervisor' && state.unlocked)) {
    throw new Error('這是監造案件，請回首頁切換到監造模式');
  }
  return c;
}

// ---------- 首頁 ----------
async function viewHome() {
  const cases = await S.listCases();
  const lastBackup = await db.getMeta('lastBackupAt');
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const backupAge = lastBackup ? Math.floor((Date.now() - new Date(lastBackup)) / 86400000) : null;

  const mine = cases.filter((c) => c.role === (state.mode === 'supervisor' ? 'supervisor' : 'vendor'));
  const others = cases.filter((c) => !mine.includes(c));

  const warn = [];
  if (!persisted) warn.push(h('div', { class: 'warn' }, '瀏覽器尚未同意「長期保存資料」。請先把本頁「加到主畫面」再從主畫面開啟；iPhone 必須這樣做資料才不會被自動清除。'));
  if (cases.length && (backupAge === null || backupAge >= 7)) {
    warn.push(h('div', { class: 'warn' }, backupAge === null ? '這支手機還沒有備份過。' : `已經 ${backupAge} 天沒有備份。`, ' 手機遺失或重置時，沒有備份的資料救不回來。',
      h('a', { href: '#/settings' }, '前往備份')));
  }

  return page('施工日誌',
    warn,
    h('div', { class: 'row gap' },
      state.mode === 'supervisor'
        ? [h('button', { class: 'btn btn-primary', onclick: () => go('#/case/new') }, '＋ 建立案件'),
          h('button', { class: 'btn', onclick: () => { state.mode = 'vendor'; state.unlocked = false; render(); } }, '離開監造模式')]
        : h('button', { class: 'btn', onclick: async () => { if (await requireSupervisor()) render(); } }, '切換監造模式'),
      h('button', { class: 'btn', onclick: doImport }, '匯入檔案'),
      h('a', { class: 'btn', href: '#/settings' }, '設定與備份')),
    h('h2', {}, state.mode === 'supervisor' ? '監造案件' : '廠商案件'),
    mine.length ? h('ul', { class: 'list' }, mine.map((c) => caseItem(c))) :
      h('p', { class: 'muted' }, state.mode === 'supervisor' ? '還沒有案件，按「建立案件」開始。' : '還沒有案件。請向監造索取「案件設定包」(.zip)，再按「匯入檔案」。'),
    others.length ? [h('h2', { class: 'muted' }, state.mode === 'supervisor' ? '本機的廠商案件' : '本機的監造案件（需 PIN）'),
      h('ul', { class: 'list' }, others.map((c) => caseItem(c)))] : null);
}

function caseItem(c) {
  return h('li', { class: 'card clickable', onclick: () => openCase(c) },
    h('div', { class: 'card-title' }, c.name || '（未命名）'),
    h('div', { class: 'muted small' }, `${M.FORMATS[c.format].label}｜${c.contractor}｜開工 ${c.startDate || '—'}`),
    h('div', { class: 'small' }, c.role === 'supervisor' ? (c.lockedAt ? `已鎖定・設定第 ${c.settingsVersion} 版` : '尚未鎖定發出') : `設定第 ${c.settingsVersion} 版`));
}

async function doImport() {
  const f = await pickFile('.zip,application/zip');
  if (!f) return;
  try {
    const r = await S.importExchange(f);
    const lines = [
      r.caseName && `案件：${r.caseName}`,
      r.settings,
      r.added && `新增 ${r.added} 筆日誌版本`,
      r.reviewsApplied && `套用 ${r.reviewsApplied} 筆審核結果`,
      r.same && `${r.same} 筆與本機相同，略過`,
      r.photos && `收到 ${r.photos} 張照片`,
    ].filter(Boolean);
    const warns = [
      r.missingDates?.length && `還沒收到 ${r.missingDates.length} 天的日誌（${r.missingDates.slice(0, 5).join('、')}${r.missingDates.length > 5 ? '…' : ''}），請廠商按「傳給監造」→「全部重傳」。`,
      r.missingPhotos && `有 ${r.missingPhotos} 張照片沒收到，請廠商按「傳給監造」→「全部重傳」。`,
    ].filter(Boolean);
    await modal('匯入完成', h('div', {},
      lines.map((l) => h('p', {}, l)),
      warns.map((l) => h('p', { class: 'warn small' }, l)),
      r.conflicts.length ? [h('p', { class: 'error' }, `有 ${r.conflicts.length} 筆未匯入：`), h('ul', {}, r.conflicts.map((x) => h('li', { class: 'small' }, x)))] : null),
    [{ label: '好', value: true, class: 'btn-primary' }]);
    render();
  } catch (e) {
    toast(e.message, 'error');
  }
}

// ---------- 設定 ----------
async function viewSettings() {
  const name = h('input', { class: 'input', value: await S.deviceUser(), placeholder: '例：王小明' });
  const lastBackup = await db.getMeta('lastBackupAt');
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  return page('設定與備份',
    h('section', { class: 'card' },
      h('h2', {}, '使用者'),
      h('label', {}, '姓名（寫入變更紀錄與審核簽名）'), name,
      h('button', { class: 'btn btn-primary', onclick: async () => { await db.setMeta('userName', name.value.trim()); toast('已儲存'); } }, '儲存')),
    h('section', { class: 'card' },
      h('h2', {}, '備份'),
      h('p', { class: 'small' }, `上次備份：${lastBackup ? new Date(lastBackup).toLocaleString('zh-TW') : '從未備份'}`),
      h('p', { class: 'small muted' }, '備份檔包含這支手機上的所有案件、日誌與照片。請存到雲端硬碟或電腦，不要只存在手機上。照片多時檔案會很大。'),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn btn-primary', onclick: async () => {
          const { blob, name: fn } = await S.exportBackup();
          await shareOrDownload(blob, fn);
          toast('備份檔已產生');
        } }, '產生備份檔'),
        h('button', { class: 'btn btn-danger', onclick: async () => {
          const f = await pickFile('.zip,application/zip');
          if (!f) return;
          const t = await promptBox('還原備份', '還原會「清除這支手機目前所有資料」並換成備份檔內容。確定請輸入「還原」', {});
          if (t !== '還原') { toast('已取消'); return; }
          try {
            const r = await S.restoreBackup(f);
            toast(`已還原：${r.cases} 個案件、${r.versions} 筆日誌版本、${r.photos} 張照片`);
            render();
          } catch (e) { toast(e.message, 'error'); }
        } }, '從備份還原'))),
    h('section', { class: 'card' },
      h('h2', {}, '儲存狀態'),
      h('p', { class: 'small' }, `長期保存：${persisted ? '已同意' : '未同意（請加到主畫面後從主畫面開啟）'}`),
      est ? h('p', { class: 'small' }, `已使用約 ${(est.usage / 1048576).toFixed(1)} MB`) : null,
      h('button', { class: 'btn', onclick: async () => {
        const ok = navigator.storage?.persist ? await navigator.storage.persist() : false;
        toast(ok ? '已同意長期保存' : '瀏覽器未同意，請先加到主畫面', ok ? 'info' : 'error');
        render();
      } }, '再次要求長期保存')),
    h('section', { class: 'card' },
      h('h2', {}, '監造 PIN'),
      h('button', { class: 'btn', onclick: async () => {
        if (await S.hasPin()) {
          const old = await promptBox('變更 PIN', '請輸入目前的 PIN', { type: 'password' });
          if (old === null) return;
          if (!(await S.checkPin(old))) { toast('PIN 錯誤', 'error'); return; }
        }
        const p1 = await promptBox('新 PIN', '4～8 位數字', { type: 'password' });
        if (!p1 || !/^\d{4,8}$/.test(p1)) { if (p1 !== null) toast('PIN 要 4～8 位數字', 'error'); return; }
        await S.setPin(p1);
        toast('PIN 已更新');
      } }, '設定／變更 PIN')),
    h('p', { class: 'small muted' }, `版本 ${M.APP_VERSION}`));
}

// ---------- 案件設定（監造） ----------
async function viewCaseEdit(id) {
  if (!(state.mode === 'supervisor' && state.unlocked)) throw new Error('建立或修改案件需要監造模式');
  const c = id ? await guardCase(id) : M.newCase({});
  if (c.role !== 'supervisor') throw new Error('廠商不能修改案件設定');
  const used = id ? await usedIds(c.id) : new Set();
  const locked = !!c.lockedAt;

  const f = {};
  const field = (key, label, attrs = {}) => {
    const input = h('input', { class: 'input', value: c[key] ?? '', ...attrs });
    if (locked && attrs.lockable) input.disabled = true;
    f[key] = input;
    return h('div', { class: 'field' }, h('label', {}, label), input);
  };
  const fmt = h('select', { class: 'input', disabled: locked },
    Object.values(M.FORMATS).map((x) => h('option', { value: x.code, selected: c.format === x.code }, x.label)));
  const durType = h('select', { class: 'input' },
    h('option', { value: 'calendar', selected: c.durationType === 'calendar' }, '日曆天'),
    h('option', { value: 'working', selected: c.durationType === 'working' }, '工作天'));

  const b144 = h('div', {},
    h('div', { class: 'row gap' }, h('div', { class: 'grow' }, field('permitWord', '建照／雜照號碼：○○字（例：（115）屏府建管）')), h('div', { style: { width: '8em' } }, field('permitNo', '第○○號'))),
    field('plannedEndDate', '核定竣工日期', { type: 'date' }));
  const pcc4 = h('div', {},
    field('approvedDuration', '核定工期（天）', { type: 'number', inputmode: 'numeric', min: 0 }),
    h('div', { class: 'field' }, h('label', {}, '工期計算方式'), durType),
    field('plannedEndDate', '預定完工日期', { type: 'date' }));
  const syncFmt = () => {
    b144.style.display = fmt.value === 'B144' ? '' : 'none';
    pcc4.style.display = fmt.value === 'PCC4' ? '' : 'none';
    contractorLabel.textContent = fmt.value === 'B144' ? '承造人' : '承攬廠商';
  };
  // 兩種格式共用 plannedEndDate：只保留顯示中的那一個
  const contractorLabel = h('label', {}, '承攬廠商');
  const contractor = h('input', { class: 'input', value: c.contractor });
  fmt.addEventListener('change', syncFmt);

  // 工項清單
  const items = c.items.map((x) => ({ ...x }));
  const itemsBox = h('div', {});
  const hasLogs = id ? (await S.versionsOf(c.id)).length > 0 : false;
  const imported = items.some((x) => x.code);
  const drawItems = () => {
    const vis = items.filter((x) => x.selected !== false);
    const visIdx = vis.map((x) => items.indexOf(x));
    itemsBox.replaceChildren(
      h('p', { class: 'small muted' }, `列入日誌 ${vis.length} 項${items.length > vis.length ? `／標單共 ${items.length} 項` : ''}${c.itemVersions?.length > 1 ? `｜第 ${c.itemVersions.length} 版（${c.itemVersions[c.itemVersions.length - 1].effectiveDate} 生效）` : ''}`),
      vis.length ? h('div', { class: 'item-rows' }, vis.map((it, k) => {
        const i = visIdx[k];
        const isUsed = used.has(it.id);
        return h('div', { class: 'item-row card' },
          it.code ? h('div', { class: 'small muted' }, `${it.code}｜${it.sectionName || ''}`) : null,
          h('div', { class: 'row gap' },
            h('input', { class: 'input grow', value: it.name, placeholder: '工項名稱', oninput: (e) => { it.name = e.target.value; } }),
            isUsed ? h('span', { class: 'small muted' }, '已使用') : it.code
              ? h('button', { class: 'btn btn-small', onclick: () => { it.selected = false; drawItems(); } }, '不列入')
              : h('button', { class: 'btn btn-small btn-danger', onclick: () => { items.splice(i, 1); drawItems(); } }, '刪除')),
          h('div', { class: 'row gap' },
            h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: it.lumpSum, onchange: (e) => { it.lumpSum = e.target.checked; if (it.lumpSum) { it.unit = '式'; it.contractQty = 1; } drawItems(); } }), '一式（填百分比）'),
            h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: it.specialty, onchange: (e) => { it.specialty = e.target.checked; } }), '營造業專業工程特定施工項目')),
          it.lumpSum ? null : h('div', { class: 'row gap' },
            h('input', { class: 'input', style: { width: '6em' }, value: it.unit, placeholder: '單位', oninput: (e) => { it.unit = e.target.value; } }),
            h('input', { class: 'input grow', type: 'number', inputmode: 'decimal', value: it.contractQty, placeholder: '契約數量', oninput: (e) => { it.contractQty = Number(e.target.value); } })),
          it.code ? null : h('div', { class: 'row gap' },
            h('button', { class: 'btn btn-small', disabled: k === 0, onclick: () => { const j = visIdx[k - 1]; [items[j], items[i]] = [items[i], items[j]]; drawItems(); } }, '上移'),
            h('button', { class: 'btn btn-small', disabled: k === vis.length - 1, onclick: () => { const j = visIdx[k + 1]; [items[j], items[i]] = [items[i], items[j]]; drawItems(); } }, '下移')));
      })) : h('p', { class: 'muted' }, '尚無工項'),
      h('div', { class: 'row gap wrap' },
        h('button', { class: 'btn', onclick: () => { items.push({ id: M.uid(), name: '', unit: '', contractQty: '', lumpSum: false, specialty: false, selected: true }); drawItems(); } }, '＋ 手動新增'),
        hasLogs ? null : h('button', { class: 'btn', onclick: () => saveAndGo('boq') }, '匯入標單（Excel）'),
        imported ? h('button', { class: 'btn', onclick: () => saveAndGo('items') }, '選擇列入日誌的工項') : null,
        hasLogs ? h('button', { class: 'btn', onclick: () => saveAndGo('change') }, '變更設計換版') : null));
  };
  const saveAndGo = async (where) => {
    collect();
    await S.saveCase(c);
    go(`#/case/${c.id}/${where}`);
  };
  drawItems();

  // 材料清單
  const mats = c.materials.map((x) => ({ ...x }));
  const matsBox = h('div', {});
  const drawMats = () => {
    matsBox.replaceChildren(
      ...mats.map((m, i) => h('div', { class: 'row gap item-row' },
        h('input', { class: 'input grow', value: m.name, placeholder: '材料名稱', oninput: (e) => { m.name = e.target.value; } }),
        h('input', { class: 'input', style: { width: '4.5em' }, value: m.unit, placeholder: '單位', oninput: (e) => { m.unit = e.target.value; } }),
        h('input', { class: 'input', style: { width: '6em' }, type: 'number', inputmode: 'decimal', value: m.contractQty, placeholder: '契約數量', oninput: (e) => { m.contractQty = Number(e.target.value); } }),
        used.has(m.id) ? h('span', { class: 'small muted' }, '已使用') : h('button', { class: 'btn btn-small btn-danger', onclick: () => { mats.splice(i, 1); drawMats(); } }, '刪'))),
      h('button', { class: 'btn', onclick: () => { mats.push({ id: M.uid(), name: '', unit: '', contractQty: '' }); drawMats(); } }, '＋ 新增材料'));
  };
  drawMats();

  // 工期展延
  const exts = c.extensions.map((x) => ({ ...x }));
  const extBox = h('div', {});
  const drawExt = () => {
    extBox.replaceChildren(
      ...exts.map((e, i) => h('div', { class: 'row gap item-row' },
        h('input', { class: 'input', style: { width: '5em' }, type: 'number', inputmode: 'numeric', value: e.days, placeholder: '天數', oninput: (ev) => { e.days = Number(ev.target.value); } }),
        h('input', { class: 'input grow', value: e.docNo, placeholder: '核定文號', oninput: (ev) => { e.docNo = ev.target.value; } }),
        h('input', { class: 'input', type: 'date', value: e.effectiveDate, title: '生效日', oninput: (ev) => { e.effectiveDate = ev.target.value; } }),
        h('button', { class: 'btn btn-small btn-danger', onclick: () => { exts.splice(i, 1); drawExt(); } }, '刪'))),
      h('button', { class: 'btn', onclick: () => { exts.push({ id: M.uid(), days: '', docNo: '', effectiveDate: '' }); drawExt(); } }, '＋ 新增展延'));
  };
  drawExt();

  const collect = () => {
    for (const k of Object.keys(f)) {
      if (k === 'plannedEndDate') continue;
      c[k] = f[k].type === 'number' ? Number(f[k].value) : f[k].value.trim();
      if (k === 'contractAmount' || k === 'changedContractAmount') c[k] = c[k].replace(/[,，\s元]/g, '');
    }
    c.format = fmt.value;
    c.durationType = durType.value;
    c.contractor = contractor.value.trim();
    const pe = (fmt.value === 'B144' ? b144 : pcc4).querySelector('input[type=date]');
    c.plannedEndDate = pe.value;
    c.items = items.map((x) => ({ ...x, name: x.name.trim(), contractQty: x.lumpSum ? 1 : Number(x.contractQty) }));
    c.materials = mats.filter((m) => m.name.trim()).map((m) => ({ ...m, name: m.name.trim(), contractQty: Number(m.contractQty) || 0 }));
    c.extensions = exts.filter((e) => e.days);
    return c;
  };

  const saveBtn = h('button', { class: 'btn', onclick: async () => {
    collect();
    await S.saveCase(c);
    toast('已儲存（尚未發出）');
    go(`#/case/${c.id}`);
  } }, '儲存');
  const lockBtn = h('button', { class: 'btn btn-primary', onclick: async () => {
    collect();
    const errs = M.validateCase(c);
    if (errs.length) { await modal('還有欄位未完成', h('ul', {}, errs.map((e) => h('li', {}, e))), [{ label: '好', value: true }]); return; }
    const ok = await confirmBox('鎖定並產生設定包', locked
      ? `設定將升為第 ${c.settingsVersion + 1} 版，請把新的設定包傳給廠商。`
      : '鎖定後格式與開工日期不能再改。設定包產生後請用 LINE 傳給廠商。', '鎖定並產生');
    if (!ok) return;
    await S.lockAndBumpSettings(c);
    const ex = await S.exportExchange(c);
    if ((await shareOrDownload(ex.blob, ex.name)) !== 'cancelled') await ex.commit();
    toast('設定包已產生');
    go(`#/case/${c.id}`);
  } }, locked ? '升版並產生設定包' : '鎖定並產生設定包');

  const startInput = field('startDate', '開工日期', { type: 'date', lockable: true });
  const view = page(id ? '案件設定' : '建立案件',
    locked ? h('div', { class: 'info' }, `已鎖定（設定第 ${c.settingsVersion} 版）。格式與開工日期不能修改；已用過的工項不能刪除。`) : null,
    h('section', { class: 'card' },
      h('div', { class: 'field' }, h('label', {}, '日誌格式'), fmt),
      h('p', { class: 'small muted' }, '公共工程屬建築物者，應使用 B14-4。'),
      field('name', '工程名稱'),
      field('shortName', '工程簡稱（用於檔名，例：林邊集會所）'),
      h('div', { class: 'field' }, contractorLabel, contractor),
      field('siteManager', '工地主任'),
      field('owner', '業主／起造人'),
      field('supervisorOrg', '監造單位'),
      startInput,
      b144, pcc4),
    h('section', { class: 'card' }, h('h2', {}, '施工項目'), itemsBox),
    h('section', { class: 'card' }, h('h2', {}, '材料'), matsBox),
    h('section', { class: 'card' }, h('h2', {}, '工期展延'), h('p', { class: 'small muted' }, '依核定公文輸入，生效日起計入。'), extBox),
    h('section', { class: 'card' }, h('h2', {}, '監造報表用'),
      h('p', { class: 'small muted' }, '只用在監造報表，不會傳給廠商，修改後不必升版。'),
      field('contractAmount', '原契約金額（元）', { inputmode: 'numeric' }),
      field('changedContractAmount', '變更後契約金額（元，沒有變更免填）', { inputmode: 'numeric' }),
      field('actualEndDate', '實際完工日期（完工後再填）', { type: 'date' })),
    h('div', { class: 'row gap sticky-actions' }, saveBtn, lockBtn));
  syncFmt();
  return view;
}

async function usedIds(caseId) {
  const s = new Set();
  for (const v of await S.versionsOf(caseId)) {
    for (const r of v.data.items || []) if (M.num(r.today) || r.remark) s.add(r.itemId);
    for (const r of v.data.materials || []) if (M.num(r.today) || r.remark) s.add(r.materialId);
  }
  return s;
}

// ---------- 標單匯入／工項勾選／變更設計（監造） ----------
async function loadXlsx() {
  if (globalThis.XLSX) return globalThis.XLSX;
  await new Promise((resolve, reject) => {
    const sc = h('script', { src: 'js/vendor/xlsx.full.min.js' });
    sc.onload = resolve;
    sc.onerror = () => reject(new Error('Excel 讀取程式載入失敗，請連網後再試'));
    document.head.append(sc);
  });
  return globalThis.XLSX;
}

// 選檔並解析標單；找不到表頭時讓使用者指定欄位
async function pickBoq() {
  const f = await pickFile('.xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  if (!f) return null;
  const XLSX = await loadXlsx();
  let wb;
  try {
    wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
  } catch {
    toast('無法讀取這個 Excel 檔', 'error');
    return null;
  }
  const sheets = wb.SheetNames.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: true }) }));
  const ordered = [...sheets.filter((x) => x.name.includes('詳細')), ...sheets.filter((x) => !x.name.includes('詳細'))];
  for (const sh of ordered) {
    const r = B.parseBoq(sh.rows);
    if (r.ok && r.items.length) return { ...r, sheet: sh.name, file: f.name, projectName: B.findProjectName(sh.rows) };
  }
  // 手動指定欄位
  const sheetSel = h('select', { class: 'input' }, sheets.map((x, i) => h('option', { value: i }, x.name)));
  const letters = Array.from({ length: 12 }, (_, i) => B.colLetter(i));
  const colSel = (def) => h('select', { class: 'input' }, letters.map((l, i) => h('option', { value: i, selected: i === def }, l)));
  const cCode = colSel(0), cName = colSel(1), cUnit = colSel(2), cQty = colSel(3);
  const startRow = h('input', { class: 'input', type: 'number', value: 1, min: 1 });
  const ok = await modal('指定欄位', h('div', {},
    h('p', { class: 'small' }, '找不到「項次、項目及說明、單位、數量」表頭，請指定：'),
    h('label', {}, '工作表'), sheetSel,
    h('label', {}, '表頭在第幾列'), startRow,
    h('div', { class: 'grid2' }, h('label', {}, '項次欄', cCode), h('label', {}, '名稱欄', cName), h('label', {}, '單位欄', cUnit), h('label', {}, '數量欄', cQty))),
  [{ label: '取消', value: false }, { label: '解析', value: true, class: 'btn-primary' }]);
  if (!ok) return null;
  const sh = sheets[Number(sheetSel.value)];
  const r = B.parseBoq(sh.rows, { headerRow: Number(startRow.value) - 1, cols: { code: +cCode.value, name: +cName.value, unit: +cUnit.value, qty: +cQty.value } });
  if (!r.ok || !r.items.length) { toast('仍然解析不到工項，請確認欄位', 'error'); return null; }
  return { ...r, sheet: sh.name, file: f.name, projectName: B.findProjectName(sh.rows) };
}

// 依大項分組的勾選清單。entries: [{ key, code, name, unit, qty, sectionCode, sectionName, checked, locked, note }]
function selectionList(entries) {
  const search = h('input', { class: 'input', placeholder: '搜尋項次或名稱' });
  const counter = h('span', { class: 'small' });
  const groups = new Map();
  for (const e of entries) {
    const k = e.sectionCode || '其他';
    if (!groups.has(k)) groups.set(k, { name: e.sectionName || '手動新增', list: [] });
    groups.get(k).list.push(e);
  }
  const updateCount = () => { counter.textContent = `已勾選 ${entries.filter((e) => e.checked).length}／${entries.length} 項`; };
  const blocks = [...groups.entries()].map(([code, g]) => {
    const head = h('input', { type: 'checkbox' });
    const sync = () => {
      const n = g.list.filter((e) => e.checked).length;
      head.checked = n === g.list.length;
      head.indeterminate = n > 0 && n < g.list.length;
      cnt.textContent = `${n}／${g.list.length}`;
    };
    const cnt = h('span', { class: 'small muted' });
    const rows = g.list.map((e) => {
      const cb = h('input', { type: 'checkbox', checked: e.checked, disabled: e.locked, onchange: () => { e.checked = cb.checked; sync(); updateCount(); } });
      e.cb = cb;
      e.el = h('label', { class: 'check block sel-row' }, cb,
        h('span', { class: 'grow' }, h('span', { class: 'small muted' }, e.code ? e.code + ' ' : ''), e.name,
          h('span', { class: 'small muted' }, `（${e.unit} ${e.qty}）`), e.locked ? h('span', { class: 'small warn-text' }, ' 已使用') : null,
          e.note ? h('span', { class: 'small warn-text' }, ' ' + e.note) : null));
      return e.el;
    });
    head.addEventListener('change', () => {
      for (const e of g.list) if (!e.locked) { e.checked = head.checked; e.cb.checked = head.checked; }
      sync(); updateCount();
    });
    sync();
    const det = h('details', { class: 'card' }, h('summary', {}, h('span', { onclick: (ev) => ev.stopPropagation() }, head), ` ${code} ${g.name} `, cnt), rows);
    return { det, g };
  });
  search.addEventListener('input', () => {
    const q = search.value.trim();
    for (const { det, g } of blocks) {
      let any = false;
      for (const e of g.list) {
        const hit = !q || (e.code + e.name).includes(q);
        e.el.style.display = hit ? '' : 'none';
        any = any || hit;
      }
      det.style.display = any ? '' : 'none';
      if (q && any) det.open = true;
    }
  });
  updateCount();
  return h('div', {}, search, h('div', { class: 'row gap' }, counter), blocks.map((b) => b.det));
}

async function requireSupCase(id) {
  if (!(state.mode === 'supervisor' && state.unlocked)) throw new Error('需要監造模式');
  const c = await guardCase(id);
  if (c.role !== 'supervisor') throw new Error('只有監造可以修改工項');
  return c;
}

async function viewBoqImport(id) {
  const c = await requireSupCase(id);
  if ((await S.versionsOf(c.id)).length) throw new Error('已有日誌，請改用「變更設計換版」');
  const box = h('div', {});
  const start = async () => {
    const r = await pickBoq();
    if (!r) return;
    const entries = r.items.map((b, i) => ({ key: i, ...b, checked: b.defaultSelected }));
    box.replaceChildren(...[
      h('div', { class: 'info small' }, `${r.file}｜工作表「${r.sheet}」｜${r.projectName}`, h('br'),
        `共 ${r.items.length} 項（已排除非發包項目 ${r.excludedCount} 項）；職安衛、品管、利潤、保險、稅等預設不勾。`),
      r.projectName && c.name && r.projectName !== c.name ? h('div', { class: 'warn small' }, `標單工程名稱與案件不同：「${r.projectName}」`) : null,
      selectionList(entries),
      h('div', { class: 'row gap sticky-actions' },
        h('button', { class: 'btn', onclick: start }, '重選檔案'),
        h('button', { class: 'btn btn-primary', onclick: async () => {
          if (c.items.length && !(await confirmBox('取代工項', `會取代目前的 ${c.items.length} 個工項，確定嗎？`, '取代'))) return;
          const items = r.items.map((b, i) => B.toCaseItem(b, M.uid(), entries[i].checked));
          c.items = items;
          c.itemVersions = [{ no: 1, effectiveDate: '', docNo: '', source: r.file, importedAt: new Date().toISOString(), items }];
          if (!c.name && r.projectName) c.name = r.projectName;
          await S.saveCase(c);
          toast(`已匯入 ${items.length} 項，列入日誌 ${items.filter((x) => x.selected).length} 項`);
          go(`#/case/${c.id}/edit`);
        } }, '套用'))].filter(Boolean));
  };
  box.append(h('p', { class: 'small muted' }, '支援 PCCES 匯出的 Excel（.xls／.xlsx）詳細表。請用契約（決標）版本。'),
    h('button', { class: 'btn btn-primary', onclick: start }, '選擇 Excel 檔'));
  return page('匯入標單', box);
}

async function viewItemSelect(id) {
  const c = await requireSupCase(id);
  const used = await usedIds(c.id);
  const entries = c.items.map((it) => ({ key: it.id, code: it.code || '', name: it.name, unit: it.unit, qty: it.contractQty,
    sectionCode: it.sectionCode, sectionName: it.sectionName, checked: it.selected !== false, locked: used.has(it.id) && it.selected !== false }));
  return page('選擇列入日誌的工項',
    h('p', { class: 'small muted' }, '只有勾選的工項會出現在每日日誌與 PDF。已在日誌填過數量的工項不能取消。'),
    selectionList(entries),
    h('div', { class: 'row gap sticky-actions' },
      h('button', { class: 'btn btn-primary', onclick: async () => {
        c.items.forEach((it, i) => { it.selected = entries[i].checked; });
        await S.saveCase(c);
        toast('已更新；記得到案件設定「升版並產生設定包」');
        go(`#/case/${c.id}/edit`);
      } }, '儲存')));
}

async function viewChange(id) {
  const c = await requireSupCase(id);
  const all = await S.versionsOf(c.id);
  const lastEff = (c.itemVersions || []).reduce((m, v) => (v.effectiveDate > m ? v.effectiveDate : m), c.startDate);
  const eff = h('input', { class: 'input', type: 'date', min: M.addDays(lastEff, 1) });
  const doc = h('input', { class: 'input', placeholder: '例：屏府○○字第○○號' });
  const box = h('div', {});
  const start = async () => {
    if (!eff.value || eff.value <= lastEff) { toast(`請先填變更生效日（須晚於 ${lastEff}）`, 'error'); return; }
    if (!doc.value.trim()) { toast('請填核定文號', 'error'); return; }
    const r = await pickBoq();
    if (!r) return;
    const old = c.items;
    const { pairs, unmatchedOld, unmatchedNew } = B.matchVersions(old, r.items);
    const used = await usedIds(c.id);
    const oldSel = unmatchedOld.filter((o) => o.selected !== false || used.has(o.id));
    const label = (b) => `${b.code} ${b.name}（${b.unit} ${b.qty}）`;
    const manual = new Map();
    const selects = oldSel.map((o) => {
      const sel = h('select', { class: 'input', onchange: () => { manual.set(o.id, sel.value === '' ? null : Number(sel.value)); drawNew(); } },
        h('option', { value: '' }, '（已刪除，不再列入）'),
        unmatchedNew.map((i) => h('option', { value: i }, label(r.items[i]))));
      return h('div', { class: 'line' }, h('div', {}, h('b', {}, o.code || '手動'), ' ', o.name, h('span', { class: 'small muted' }, `（${o.unit} ${o.contractQty}）`),
        used.has(o.id) ? h('span', { class: 'small warn-text' }, ' 已有累計') : null), sel);
    });
    const changed = [...pairs.entries()].map(([oid, i]) => [old.find((o) => o.id === oid), r.items[i]])
      .filter(([o, n]) => Number(o.contractQty) !== Number(n.lumpSum ? 1 : n.qty) || o.name !== n.name);
    const newBox = h('div', {});
    let newEntries = [];
    const drawNew = () => {
      const taken = new Set([...manual.values()].filter((x) => x !== null));
      const prev = new Map(newEntries.map((e) => [e.key, e.checked]));
      newEntries = unmatchedNew.filter((i) => !taken.has(i)).map((i) => ({ key: i, ...r.items[i], checked: prev.has(i) ? prev.get(i) : r.items[i].defaultSelected, note: '新增' }));
      newBox.replaceChildren(newEntries.length ? selectionList(newEntries) : h('p', { class: 'muted small' }, '沒有新增工項'));
    };
    drawNew();
    const afterEff = all.filter((v) => v.date >= eff.value);
    box.replaceChildren(...[
      h('div', { class: 'info small' }, `${r.file}｜共 ${r.items.length} 項；自動配對 ${pairs.size} 項。生效日 ${eff.value} 起改用新版。`),
      afterEff.length ? h('div', { class: 'warn small' }, `生效日之後已有 ${new Set(afterEff.map((v) => v.date)).size} 天日誌，這些日誌會改列新版工項與契約數量（已填的數量與累計不變）。`) : null,
      h('section', { class: 'card' }, h('h2', {}, `舊工項未配對（${oldSel.length}）`),
        oldSel.length ? [h('p', { class: 'small muted' }, '請指定新版對應項目，累計會接續；不指定視為刪除。'), selects] : h('p', { class: 'small muted' }, '全部已自動配對')),
      h('details', { class: 'card' }, h('summary', {}, `已配對且數量或名稱有變（${changed.length}）`),
        h('table', { class: 'tbl small' }, h('tbody', {}, changed.map(([o, n]) => h('tr', {}, h('td', {}, n.code), h('td', {}, n.name), h('td', { class: 'num' }, `${o.contractQty} → ${n.lumpSum ? 1 : n.qty}`)))))),
      h('section', { class: 'card' }, h('h2', {}, '新版新增工項'), h('p', { class: 'small muted' }, '勾選要列入日誌的新增工項。'), newBox),
      h('div', { class: 'row gap sticky-actions' },
        h('button', { class: 'btn btn-primary', onclick: async () => {
          const chosen = [...manual.values()].filter((x) => x !== null);
          if (new Set(chosen).size !== chosen.length) { toast('有兩個舊工項指定到同一個新項目', 'error'); return; }
          const lostUsed = oldSel.filter((o) => used.has(o.id) && (manual.get(o.id) ?? null) === null);
          if (lostUsed.length && !(await confirmBox('有累計的工項被刪除', `${lostUsed.map((o) => o.name).join('、')} 已有累計，刪除後生效日起不再列入日誌，確定嗎？`, '確定'))) return;
          const idOf = new Map();
          for (const [oid, i] of pairs) idOf.set(i, old.find((o) => o.id === oid));
          for (const [oid, i] of manual) if (i !== null) idOf.set(i, old.find((o) => o.id === oid));
          const newSel = new Map(newEntries.map((e) => [e.key, e.checked]));
          const items = r.items.map((b, i) => {
            const o = idOf.get(i);
            if (o) return { ...B.toCaseItem(b, o.id, o.selected !== false || used.has(o.id)), specialty: !!o.specialty };
            return B.toCaseItem(b, M.uid(), !!newSel.get(i));
          });
          if (!c.itemVersions || !c.itemVersions.length) c.itemVersions = [{ no: 1, effectiveDate: '', docNo: '', source: '手動', items: c.items }];
          c.itemVersions.push({ no: c.itemVersions.length + 1, effectiveDate: eff.value, docNo: doc.value.trim(), source: r.file, importedAt: new Date().toISOString(), items });
          c.items = items;
          await S.saveCase(c);
          await S.refreshRecalc(c);
          toast(`已換成第 ${c.itemVersions.length} 版工項`);
          go(`#/case/${c.id}/edit`);
        } }, '確認換版'))].filter(Boolean));
  };
  return page('變更設計換版',
    h('section', { class: 'card' },
      h('div', { class: 'field' }, h('label', {}, '變更生效日'), eff),
      h('div', { class: 'field' }, h('label', {}, '核定文號'), doc),
      h('button', { class: 'btn btn-primary', onclick: start }, '選擇新版 Excel 檔')),
    box);
}

// ---------- 案件首頁（每日清單） ----------
// 傳交換檔：預設只傳上次之後新增或有變動的；可選全部重傳
async function sendExchange(c) {
  const isSup = c.role === 'supervisor';
  const last = await S.lastSent(c.id);
  const inc = await S.exportExchange(c);
  const mb = (n) => (n / 1048576).toFixed(1);
  const what = isSup ? '審核結果' : '日誌版本';
  const choice = await modal(isSup ? '傳給廠商' : '傳給監造', h('div', {},
    h('p', { class: 'small' }, `上次傳出：${last?.at ? new Date(last.at).toLocaleString('zh-TW', { hour12: false }) : '從未'}`),
    h('p', {}, `新增或有變動：${inc.count} 筆${what}${inc.photoCount ? `、${inc.photoCount} 張照片` : ''}（約 ${mb(inc.size)} MB）`),
    isSup ? h('p', { class: 'small muted' }, '一定會附上最新的案件設定。') : null,
    h('p', { class: 'small muted' }, '對方說漏收或檔案遺失時，再用「全部重傳」。')), [
    { label: '取消', value: null },
    { label: '全部重傳', value: 'full' },
    { label: '只傳新增的', value: 'inc', class: 'btn-primary' },
  ]);
  if (!choice) return;
  if (choice === 'inc' && !inc.count && !isSup) { toast('沒有新的日誌要傳；對方漏收請用「全部重傳」', 'error'); return; }
  try {
    const ex = choice === 'full' ? await S.exportExchange(c, { full: true }) : inc;
    if (!isSup && !ex.count) { toast('還沒有送出的日誌', 'error'); return; }
    const r = await shareOrDownload(ex.blob, ex.name);
    if (r === 'cancelled') return;
    await ex.commit();
    toast(`已產生（${ex.count} 筆${what}${ex.photoCount ? `、${ex.photoCount} 張照片` : ''}）`);
  } catch (e) { toast(e.message, 'error'); }
}

async function viewCase(id) {
  const c = await guardCase(id);
  const vs = await S.versionsOf(c.id);
  const byDay = M.groupByDate(vs);
  const today = M.localToday();
  const isSup = c.role === 'supervisor';
  const endDay = today < c.startDate ? c.startDate : today;
  const days = c.startDate ? M.dateRange(c.startDate, endDay).reverse() : [];
  const filter = sessionStorage.getItem('filter') || 'all';

  const counts = { pending: 0, unsent: 0 };
  for (const d of days) {
    const st = M.dayStatus(byDay.get(d));
    if (st === 'submitted') counts.pending++;
    if (!M.everSubmitted(byDay.get(d))) counts.unsent++;
  }

  const cum = M.computeCumulative(c, vs, today);
  const dur = c.format === 'PCC4' && c.startDate ? M.durationInfo(c, vs, today) : null;

  const shown = days.filter((d) => {
    const st = M.dayStatus(byDay.get(d));
    if (filter === 'pending') return st === 'submitted';
    if (filter === 'todo') return ['none', 'draft', 'revising', 'returned'].includes(st);
    return true;
  });

  const pendingStops = vs.filter((v) => v.status === 'submitted' && v.data.type === 'stop');

  return page(c.shortName || c.name,
    !c.lockedAt && isSup ? h('div', { class: 'warn' }, '案件尚未鎖定，廠商還無法使用。請到「案件設定」鎖定並產生設定包。') : null,
    h('section', { class: 'card' },
      h('div', { class: 'card-title' }, c.name),
      h('div', { class: 'small muted' }, `${M.FORMATS[c.format].label}｜設定第 ${c.settingsVersion} 版`),
      h('div', { class: 'small' }, `${c.format === 'B144' ? '承造人' : '承攬廠商'}：${c.contractor}｜開工：${c.startDate}`),
      dur ? h('div', { class: 'small' }, `核定工期 ${dur.total} 天（原 ${dur.approved}＋展延 ${dur.extension}${dur.nonCount ? `＋不計工期 ${dur.nonCount}` : ''}）｜累計 ${dur.used} 天｜剩餘 ${dur.remaining} 天`) : null,
      h('div', { class: 'small' }, `未送出 ${counts.unsent} 天｜待審 ${counts.pending} 天`)),
    h('div', { class: 'row gap wrap' },
      isSup ? [
        h('a', { class: 'btn', href: `#/case/${c.id}/edit` }, '案件設定'),
        h('button', { class: 'btn btn-primary', onclick: async () => {
          if (!c.lockedAt) { toast('請先在案件設定鎖定', 'error'); return; }
          await sendExchange(c);
        } }, '傳給廠商（設定＋審核結果）'),
        pendingStops.length ? h('button', { class: 'btn', onclick: () => batchStops(c, pendingStops) }, `批次審核停工（${pendingStops.length}）`) : null,
        h('a', { class: 'btn', href: `#/case/${c.id}/reports` }, '監造報表'),
      ] : [
        h('button', { class: 'btn btn-primary', onclick: () => go(`#/case/${c.id}/day/${today}`) }, '填寫今天'),
        h('a', { class: 'btn', href: `#/case/${c.id}/stop` }, '停工登記'),
        h('button', { class: 'btn', onclick: () => sendExchange(c) }, '傳給監造'),
      ],
      h('button', { class: 'btn', onclick: doImport }, '匯入檔案'),
      h('a', { class: 'btn', href: `#/case/${c.id}/changes` }, '變更紀錄')),
    h('details', { class: 'card' },
      h('summary', {}, '工項累計'),
      h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {}, h('th', {}, '項目'), h('th', {}, '契約'), h('th', {}, '累計'), h('th', {}, '%'))),
        h('tbody', {}, M.logItems(c, today).map((it) => {
          const q = cum.items[it.id] || 0;
          const pct = it.lumpSum ? q : (it.contractQty ? (q / it.contractQty) * 100 : 0);
          return h('tr', {}, h('td', {}, it.name), h('td', { class: 'num' }, it.lumpSum ? '1式' : `${it.contractQty} ${it.unit}`),
            h('td', { class: 'num' }, it.lumpSum ? `${q}%` : q), h('td', { class: 'num' }, pct.toFixed(1)));
        })))),
    h('div', { class: 'row gap tabs' },
      [['all', '全部'], ['todo', isSup ? '未完成' : '待處理'], ['pending', '待審']].map(([k, l]) =>
        h('button', { class: `tab ${filter === k ? 'active' : ''}`, onclick: () => { sessionStorage.setItem('filter', k); render(); } }, l))),
    h('ul', { class: 'list days' }, shown.map((d) => {
      const ofDay = byDay.get(d) || [];
      const st = M.dayStatus(ofDay);
      const latest = ofDay.reduce((a, b) => (!a || b.version > a.version ? b : a), null);
      return h('li', { class: 'day clickable', onclick: () => go(`#/case/${c.id}/day/${d}`) },
        h('span', { class: 'day-date' }, `${d.slice(5)}（${M.weekday(d)}）`),
        latest?.data.type === 'stop' ? h('span', { class: 'chip chip-stop' }, '停工') : null,
        latest ? h('span', { class: 'small muted' }, `v${latest.version}`) : null,
        statusChip(st, M.STATUS_LABEL[st]),
        latest?.recalcAt ? h('span', { class: 'small warn-text' }, '累計已重算') : null);
    })),
    !shown.length ? h('p', { class: 'muted' }, '沒有符合的日子') : null);
}

async function batchStops(c, pending) {
  const checks = pending.map((v) => ({ v, cb: h('input', { type: 'checkbox', checked: true }) }));
  const counts = h('select', { class: 'input' },
    h('option', { value: 'yes' }, '計入工期'),
    h('option', { value: 'no' }, '不計入工期'));
  const body = h('div', {},
    h('p', { class: 'small' }, '勾選要同意的停工日：'),
    checks.map(({ v, cb }) => h('label', { class: 'check block' }, cb, `${v.date}（${M.weekday(v.date)}）${v.data.stop?.reason || ''}`)),
    c.durationType === 'working' ? [h('label', {}, '工期計算'), counts] : h('p', { class: 'small muted' }, '本案為日曆天，停工日一律計入工期。'));
  const ok = await modal('批次審核停工', body, [{ label: '取消', value: false }, { label: '簽名並同意', value: true, class: 'btn-primary' }]);
  if (!ok) return;
  const ids = checks.filter((x) => x.cb.checked).map((x) => x.v.id);
  if (!ids.length) return;
  const sig = await signaturePad('監造簽名', `同意 ${ids.length} 天停工登記`);
  if (!sig) return;
  await S.batchApproveStops(c, ids, c.durationType === 'working' ? counts.value === 'yes' : true, sig);
  toast(`已同意 ${ids.length} 天`);
  render();
}

// ---------- 停工登記（廠商） ----------
async function viewStop(id) {
  const c = await guardCase(id);
  if (c.role !== 'vendor') throw new Error('停工登記由廠商填寫');
  const today = M.localToday();
  const from = h('input', { class: 'input', type: 'date', value: today, min: c.startDate, max: today });
  const to = h('input', { class: 'input', type: 'date', value: today, min: c.startDate, max: today });
  const reason = h('select', { class: 'input' }, ['例假日', '國定假日', '雨天', '颱風', '配合機關停工', '其他'].map((r) => h('option', {}, r)));
  const other = h('input', { class: 'input', placeholder: '原因說明（選填）' });
  return page('停工登記',
    h('section', { class: 'card' },
      h('p', { class: 'small muted' }, '連續假日可一次登記。已有日誌的日子會自動略過。登記即送出（需簽名），由監造審核。'),
      h('div', { class: 'field' }, h('label', {}, '起日'), from),
      h('div', { class: 'field' }, h('label', {}, '迄日'), to),
      h('div', { class: 'field' }, h('label', {}, '原因'), reason),
      other,
      h('button', { class: 'btn btn-primary', onclick: async () => {
        if (!from.value || !to.value || from.value > to.value) { toast('日期範圍不正確', 'error'); return; }
        const n = M.daysBetween(from.value, to.value) + 1;
        const sig = await signaturePad('工地主任簽名', `登記 ${from.value} 至 ${to.value} 共 ${n} 天停工`);
        if (!sig) return;
        try {
          const out = await S.registerStops(c, from.value, to.value, [reason.value, other.value.trim()].filter(Boolean).join('：'), sig, today);
          toast(`已登記並送出 ${out.length} 天`);
          go(`#/case/${c.id}`);
        } catch (e) { toast(e.message, 'error'); }
      } }, '簽名並送出')));
}

// ---------- 變更紀錄 ----------
async function viewChanges(id) {
  const c = await guardCase(id);
  const list = (await S.changesOf(c.id)).sort((a, b) => b.at.localeCompare(a.at));
  return page('變更紀錄',
    h('p', { class: 'small muted' }, '記錄退回後修正版（第 2 版起）的每一次修改。'),
    list.length ? h('table', { class: 'tbl small' },
      h('thead', {}, h('tr', {}, h('th', {}, '時間'), h('th', {}, '日誌'), h('th', {}, '欄位'), h('th', {}, '舊值→新值'), h('th', {}, '修改人'))),
      h('tbody', {}, list.map((x) => h('tr', {},
        h('td', {}, new Date(x.at).toLocaleString('zh-TW', { hour12: false })),
        h('td', {}, `${x.date} v${x.version}`),
        h('td', {}, x.label),
        h('td', {}, `${x.old === '' ? '（空）' : x.old} → ${x.new === '' ? '（空）' : x.new}`),
        h('td', {}, x.by))))) : h('p', { class: 'muted' }, '目前沒有變更紀錄'));
}

// ---------- 單日日誌 ----------
async function viewDay(id, date, wantVersion) {
  const c = await guardCase(id);
  const all = await S.versionsOf(c.id);
  const ofDay = all.filter((v) => v.date === date).sort((a, b) => a.version - b.version);
  const latest = ofDay[ofDay.length - 1] || null;
  const today = M.localToday();
  const isVendor = c.role === 'vendor';

  const editable = isVendor && (!latest || latest.status === 'draft' || latest.status === 'returned') && !wantVersion;
  if (editable) return dayEditor(c, all, date, latest);
  if (!latest) return page(`${date} 日誌`, h('p', { class: 'muted' }, '廠商尚未送出這一天的日誌。'));
  const v = wantVersion ? ofDay.find((x) => x.version === wantVersion) : latest;
  if (!v) throw new Error('找不到這個版次');
  return dayViewer(c, all, date, v, ofDay);
}

function cumBefore(c, all, date) {
  return M.computeCumulative(c, all, M.addDays(date, -1));
}

async function dayEditor(c, all, date, latest) {
  const today = M.localToday();
  const base = latest ? structuredClone(latest.data) : M.emptyLogData(c, date);
  const data = S.normalizeData(c, base, date);
  const dayItems = M.logItems(c, date);
  const prev = cumBefore(c, all, date);
  const prevLatest = M.latestByDate(all.filter((v) => v.date < date));
  const isRevision = latest && latest.status === 'returned';

  let dirty = false;
  let timer;
  let closed = false;
  const save = async (silent) => {
    clearTimeout(timer);
    if (closed) return false;
    try {
      await S.saveDraft(c, date, data);
      dirty = false;
      if (!silent) toast('已儲存');
      return true;
    } catch (e) { toast(e.message, 'error'); return false; }
  };
  const changed = () => { dirty = true; clearTimeout(timer); timer = setTimeout(() => save(true), 1500); };
  // 離開畫面前把未存的內容存起來，並停止自動存檔
  window.addEventListener('hashchange', async function leave() {
    window.removeEventListener('hashchange', leave);
    if (dirty && !closed) await save(true);
    closed = true;
    clearTimeout(timer);
  });
  const bind = (obj, key, { tag = 'input', after, ...attrs } = {}) => {
    const el = h(tag, { class: 'input', ...attrs, value: obj[key] ?? '' });
    el.addEventListener('input', () => { obj[key] = el.value; changed(); after?.(); });
    return el;
  };
  const radio = (obj, key, options) => h('div', { class: 'row gap' }, options.map((o) =>
    h('label', { class: 'check' }, h('input', { type: 'radio', name: key + Math.random(), checked: obj[key] === o, onchange: () => { obj[key] = o; changed(); } }), o)));

  const weatherOpts = ['晴', '陰', '雨', '颱風', '其他'];
  const weatherSel = (key) => h('select', { class: 'input', onchange: (e) => { data[key] = e.target.value; changed(); } },
    weatherOpts.map((w) => h('option', { selected: data[key] === w }, w)));

  // 一、施工項目
  const itemRows = dayItems.map((it) => {
    const r = data.items.find((x) => x.itemId === it.id);
    const cumCell = h('span', { class: 'num' });
    const upd = () => { const q = Math.round(((prev.items[it.id] || 0) + M.num(r.today)) * 10000) / 10000; cumCell.textContent = it.lumpSum ? `${q}%` : `${q}`; cumCell.classList.toggle('over', it.lumpSum ? q > 100 : q > it.contractQty); };
    upd();
    return h('div', { class: 'line' },
      h('div', { class: 'line-title' }, it.name, it.specialty ? h('span', { class: 'chip chip-sp' }, '專業工程') : null),
      h('div', { class: 'small muted' }, it.lumpSum ? '一式（填百分比）' : `契約 ${it.contractQty} ${it.unit}`),
      h('div', { class: 'row gap' },
        h('label', { class: 'mini' }, it.lumpSum ? '本日 %' : '本日', bind(r, 'today', { type: 'number', inputmode: 'decimal', after: upd })),
        h('label', { class: 'mini' }, '累計', cumCell)),
      bind(r, 'remark', { placeholder: '備註' }));
  });

  // 二、材料
  const matRows = c.materials.map((m) => {
    const r = data.materials.find((x) => x.materialId === m.id);
    const cumCell = h('span', { class: 'num' });
    const upd = () => { cumCell.textContent = Math.round(((prev.materials[m.id] || 0) + M.num(r.today)) * 10000) / 10000; };
    upd();
    return h('div', { class: 'line' },
      h('div', { class: 'line-title' }, m.name),
      h('div', { class: 'small muted' }, `契約 ${m.contractQty} ${m.unit}`),
      h('div', { class: 'row gap' },
        h('label', { class: 'mini' }, '本日使用', bind(r, 'today', { type: 'number', inputmode: 'decimal', after: upd })),
        h('label', { class: 'mini' }, '累計', cumCell)),
      bind(r, 'remark', { placeholder: '備註' }));
  });

  // 三、人員機具（快速點選）
  const listEditor = (arr, presets, cumMap, label) => {
    const box = h('div', {});
    const draw = () => {
      box.replaceChildren(
        ...arr.map((r, i) => {
          const cumCell = h('span', { class: 'num' });
          const upd = () => { cumCell.textContent = (cumMap[r.name] || 0) + M.num(r.today); };
          upd();
          return h('div', { class: 'row gap item-row' },
            h('span', { class: 'grow' }, r.name),
            h('input', { class: 'input', style: { width: '5em' }, type: 'number', inputmode: 'numeric', value: r.today, oninput: (e) => { r.today = e.target.value; upd(); changed(); } }),
            h('span', { class: 'small muted' }, '累計'), cumCell,
            h('button', { class: 'btn btn-small', onclick: () => { arr.splice(i, 1); changed(); draw(); } }, '×'));
        }),
        h('div', { class: 'quick' },
          presets.filter((p) => !arr.some((r) => r.name === p)).map((p) =>
            h('button', { class: 'pill', onclick: () => { arr.push({ name: p, today: '' }); changed(); draw(); } }, '＋' + p)),
          h('button', { class: 'pill', onclick: async () => {
            const n = await promptBox(`自訂${label}`, '名稱');
            if (n && n.trim() && !arr.some((r) => r.name === n.trim())) { arr.push({ name: n.trim(), today: '' }); changed(); draw(); }
          } }, '＋其他')));
    };
    draw();
    return box;
  };
  // 帶入前一天的工種機具，減少重複點選
  const lastPrev = [...prevLatest.values()].filter((v) => v.data.type !== 'stop').sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!latest && lastPrev) {
    data.workers = lastPrev.data.workers.map((w) => ({ name: w.name, today: '' }));
    data.equipment = lastPrev.data.equipment.map((w) => ({ name: w.name, today: '' }));
  }

  const skilledNote = h('div', { class: 'warn small', style: { display: data.skilled === '有' ? '' : 'none' } }, '請另附紙本「技術士簽章表」。');
  const skilled = h('div', { class: 'row gap' }, ['有', '無'].map((o) =>
    h('label', { class: 'check' }, h('input', { type: 'radio', name: 'skilled', checked: data.skilled === o, onchange: () => { data.skilled = o; skilledNote.style.display = o === '有' ? '' : 'none'; changed(); } }), o)));

  const submitBtn = h('button', { class: 'btn btn-primary', onclick: async () => {
    if (data.type === 'stop' && !data.stop?.reason) { toast('請填停工原因', 'error'); return; }
    if (!(await save(true))) return;
    const fresh = await S.versionsOf(c.id);
    const { errs } = M.submitBlockers(c, fresh, date, today);
    if (errs.length) { toast(errs.join('；'), 'error'); return; }
    const miss = [];
    if (data.type !== 'stop' && data.actualProgress === '') miss.push('實際進度');
    if (data.type !== 'stop' && data.plannedProgress === '') miss.push('預定進度');
    if (miss.length && !(await confirmBox('有欄位未填', `${miss.join('、')}未填，仍要送出嗎？`, '仍要送出'))) return;
    const sig = await signaturePad('工地主任簽名', `送出 ${date} 日誌（第 ${isRevision ? latest.version + 1 : (latest?.version || 1)} 版）；送出後鎖定不能修改`);
    if (!sig) return;
    try {
      clearTimeout(timer);
      closed = true;
      await S.submit(c, date, sig, today);
      toast('已送出');
      go(`#/case/${c.id}/day/${date}`);
    } catch (e) { closed = false; toast(e.message, 'error'); }
  } }, '簽名並送出');

  const blockers = M.submitBlockers(c, all, date, today);
  const workParts = [];
  const stopReason = h('input', { class: 'input', placeholder: '停工原因', value: data.stop?.reason || '',
    oninput: (e) => { data.stop = { reason: e.target.value }; changed(); } });
  const stopBox = h('div', { style: { display: data.type === 'stop' ? '' : 'none' } }, stopReason);
  const typeSel = h('div', { class: 'row gap' }, [['work', '施工'], ['stop', '停工']].map(([k, l]) =>
    h('label', { class: 'check' }, h('input', { type: 'radio', name: 'daytype', checked: data.type === k, onchange: () => {
      data.type = k;
      if (k === 'stop' && !data.stop) data.stop = { reason: '' };
      if (k === 'work') data.stop = null;
      stopBox.style.display = k === 'stop' ? '' : 'none';
      workParts.forEach((el) => { el.style.display = k === 'stop' ? 'none' : ''; });
      changed();
    } }), l)));
  const W = (el) => { workParts.push(el); if (data.type === 'stop') el.style.display = 'none'; return el; };
  const view = page(`${date}（${M.weekday(date)}）`,
    isRevision ? h('div', { class: 'warn' }, `第 ${latest.version} 版已被退回，修改後會以第 ${latest.version + 1} 版重送（舊版保留）。`,
      latest.review?.comment ? h('div', {}, `監造意見：${latest.review.comment}`) : null,
      Object.entries(latest.review?.sections || {}).filter(([, s]) => s.result === '不符').map(([k, s]) =>
        h('div', { class: 'small' }, `${M.SECTIONS.find((x) => x.key === k)?.label}：${s.comment || '不符'}`))) : null,
    blockers.errs.length ? h('div', { class: 'info small' }, `目前還不能送出：${blockers.errs.join('；')}（可以先填寫存檔）`) : null,
    h('section', { class: 'card' }, h('h2', {}, '本日'), typeSel, stopBox),
    h('section', { class: 'card' },
      h('div', { class: 'grid2' },
        h('label', {}, '表報編號（自動）', h('input', { class: 'input', value: M.reportNo(c, date), disabled: true })),
        h('label', {}, '填表日期', bind(data, 'fillDate', { type: 'date' })),
        h('label', {}, '天氣（上午）', weatherSel('weatherAM')),
        h('label', {}, '天氣（下午）', weatherSel('weatherPM')),
        h('label', {}, '預定進度 %', bind(data, 'plannedProgress', { type: 'number', inputmode: 'decimal' })),
        h('label', {}, '實際進度 %', bind(data, 'actualProgress', { type: 'number', inputmode: 'decimal' })))),
    W(h('section', { class: 'card' }, h('h2', {}, '一、施工項目'),
      itemRows.filter((_, i) => !dayItems[i].specialty),
      dayItems.some((i) => i.specialty) ? [h('h3', {}, '營造業專業工程特定施工項目'), itemRows.filter((_, i) => dayItems[i].specialty)] : null)),
    W(c.materials.length ? h('section', { class: 'card' }, h('h2', {}, '二、材料'), matRows) : h('section', { class: 'card' }, h('h2', {}, '二、材料'), h('p', { class: 'muted small' }, '案件設定沒有材料項目'))),
    W(h('section', { class: 'card' }, h('h2', {}, '三、人員'), listEditor(data.workers, c.workerPresets, prev.workers, '工別'),
      h('h2', {}, '機具'), listEditor(data.equipment, c.equipmentPresets, prev.equipment, '機具'))),
    W(h('section', { class: 'card' }, h('h2', {}, '四、技術士'), skilled, skilledNote)),
    W(h('section', { class: 'card' }, h('h2', {}, '五、職業安全衛生'),
      h('label', {}, '施工前勤前教育（含工地預防災變及危害告知）'), radio(data.safety, 'briefing', ['有', '無']),
      h('label', {}, '新進勞工辦理勞工保險及職業安全衛生教育訓練'), radio(data.safety, 'newWorker', ['有', '無', '無新進勞工']),
      h('label', {}, '檢查勞工個人防護具'), radio(data.safety, 'ppe', ['有', '無']),
      h('label', {}, '其他事項'), bind(data.safety, 'other', { tag: 'textarea', rows: 2 }))),
    W(h('section', { class: 'card' }, h('h2', {}, '六、取樣試驗'), bind(data, 'sampling', { tag: 'textarea', rows: 2 }))),
    W(h('section', { class: 'card' }, h('h2', {}, '七、通知協力廠商'), bind(data, 'notifySubs', { tag: 'textarea', rows: 2 }))),
    h('section', { class: 'card' }, h('h2', {}, '八、重要事項'), bind(data, 'important', { tag: 'textarea', rows: 3 })),
    h('section', { class: 'card' }, h('h2', {}, '附頁：明日預定'), bind(data, 'tomorrow', { tag: 'textarea', rows: 3 })),
    h('section', { class: 'card' }, h('h2', {}, '附頁：施工照片'), photoEditor(c, date, data, changed)),
    h('div', { class: 'row gap sticky-actions' },
      h('button', { class: 'btn', onclick: async () => {
        if (!(await save(true))) return;
        const fresh = await S.versionsOf(c.id);
        const cur = fresh.filter((x) => x.date === date).sort((a, b) => b.version - a.version)[0];
        await exportDoc(c, fresh, cur, 'pdf');
      } }, 'PDF 預覽'),
      h('button', { class: 'btn', onclick: () => save(false) }, '儲存'),
      submitBtn));
  window.onbeforeunload = () => (dirty ? true : undefined);
  return view;
}

function sectionResult(v, key) {
  const s = v.review?.sections?.[key];
  if (!s) return null;
  return h('div', { class: `review-note ${s.result === '不符' ? 'bad' : 'ok'}` }, `監造：${s.result}${s.comment ? '｜' + s.comment : ''}`);
}

async function dayViewer(c, all, date, v, ofDay) {
  const isLatest = v.version === ofDay[ofDay.length - 1].version;
  const d = v.data;
  // 最新版顯示重新計算的累計；舊版顯示送出當時的快照
  const cur = isLatest ? M.cumulativeForDay(c, all, date, d) : (v.snapshot || M.cumulativeForDay(c, all, date, d));
  const isSup = c.role === 'supervisor';
  const dur = c.format === 'PCC4' ? M.durationInfo(c, all, date) : null;

  const reviewForm = isSup && v.status === 'submitted' && isLatest ? buildReviewForm(c, v) : null;

  const tbl = (head, rows) => h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, head.map((x) => h('th', {}, x)))), h('tbody', {}, rows));

  return page(`${date}（${M.weekday(date)}）`,
    h('div', { class: 'row gap wrap' },
      statusChip(M.dayStatus(ofDay), M.STATUS_LABEL[v.status === 'draft' ? 'draft' : v.status]),
      h('span', {}, `第 ${v.version} 版`),
      ofDay.length > 1 ? h('select', { class: 'input', style: { width: 'auto' }, onchange: (e) => go(`#/case/${c.id}/day/${date}/v${e.target.value}`) },
        ofDay.map((x) => h('option', { value: x.version, selected: x.version === v.version }, `第 ${x.version} 版（${M.STATUS_LABEL[x.status]}）`))) : null),
    !isLatest ? h('div', { class: 'info small' }, '這是舊版本，累計值為送出當時的快照。') : null,
    v.recalcAt && isLatest ? h('div', { class: 'warn small' }, `累計值已於${M.rocDateText(v.recalcAt).replace(/^\d+年/, '')}重新計算（與送出時快照不同）`) : null,
    v.status === 'draft' ? h('div', { class: 'info small' }, '填寫中（尚未送出）') : null,
    h('section', { class: 'card' },
      h('div', { class: 'grid2 small' },
        h('div', {}, `表報編號：${M.reportNo(c, date)}`), h('div', {}, `填表日期：${d.fillDate}`),
        h('div', {}, `天氣：上午 ${d.weatherAM}／下午 ${d.weatherPM}`),
        d.type === 'stop' ? h('div', {}, h('b', {}, `停工：${d.stop?.reason || ''}`)) : h('div', {}, `進度：預定 ${d.plannedProgress || '—'}%／實際 ${d.actualProgress || '—'}%`),
        dur ? h('div', {}, `工期：核定 ${dur.total}｜展延 ${dur.extension}｜累計 ${dur.used}｜剩餘 ${dur.remaining}`) : null,
        d.type === 'stop' && v.stopCountsInDuration !== null ? h('div', {}, `停工日${v.stopCountsInDuration ? '計入' : '不計入'}工期`) : null)),
    d.type === 'stop' ? null : [
      h('section', { class: 'card' }, h('h2', {}, '一、施工項目'),
        tbl(['項目', '單位', '契約', '本日', '累計', '備註'], M.logItems(c, date).map((it) => {
          const r = d.items.find((x) => x.itemId === it.id) || {};
          return h('tr', {}, h('td', {}, it.name, it.specialty ? '（專）' : ''), h('td', {}, it.lumpSum ? '式' : it.unit), h('td', { class: 'num' }, it.lumpSum ? 1 : it.contractQty),
            h('td', { class: 'num' }, r.today ? (it.lumpSum ? r.today + '%' : r.today) : ''), h('td', { class: 'num' }, (cur.items[it.id] ?? 0) + (it.lumpSum ? '%' : '')), h('td', {}, r.remark || ''));
        })), sectionResult(v, 's1')),
      h('section', { class: 'card' }, h('h2', {}, '二、材料'),
        c.materials.length ? tbl(['材料', '單位', '契約', '本日', '累計', '備註'], c.materials.map((m) => {
          const r = d.materials.find((x) => x.materialId === m.id) || {};
          return h('tr', {}, h('td', {}, m.name), h('td', {}, m.unit), h('td', { class: 'num' }, m.contractQty), h('td', { class: 'num' }, r.today || ''), h('td', { class: 'num' }, cur.materials[m.id] ?? 0), h('td', {}, r.remark || ''));
        })) : h('p', { class: 'muted small' }, '無'), sectionResult(v, 's2')),
      h('section', { class: 'card' }, h('h2', {}, '三、人員機具'),
        tbl(['工別', '本日', '累計'], d.workers.map((w) => h('tr', {}, h('td', {}, w.name), h('td', { class: 'num' }, w.today || 0), h('td', { class: 'num' }, cur.workers[w.name] ?? 0)))),
        tbl(['機具', '本日', '累計'], d.equipment.map((w) => h('tr', {}, h('td', {}, w.name), h('td', { class: 'num' }, w.today || 0), h('td', { class: 'num' }, cur.equipment[w.name] ?? 0)))),
        sectionResult(v, 's3')),
      h('section', { class: 'card' }, h('h2', {}, '四、技術士'), h('p', {}, d.skilled, d.skilled === '有' ? '（另附紙本技術士簽章表）' : ''), sectionResult(v, 's4')),
      h('section', { class: 'card' }, h('h2', {}, '五、職業安全衛生'),
        h('p', { class: 'small' }, `勤前教育：${d.safety.briefing}｜新進勞工保險及教育訓練：${d.safety.newWorker}｜個人防護具：${d.safety.ppe}`),
        d.safety.other ? h('p', { class: 'small pre' }, d.safety.other) : null, sectionResult(v, 's5')),
      [['s6', '六、取樣試驗', d.sampling], ['s7', '七、通知協力廠商', d.notifySubs], ['s8', '八、重要事項', d.important]]
        .map(([k, label, text]) => h('section', { class: 'card' }, h('h2', {}, label), h('p', { class: 'pre' }, text || '—'), sectionResult(v, k))),
      h('section', { class: 'card' }, h('h2', {}, '附頁'),
        h('h3', {}, '明日預定'), h('p', { class: 'pre' }, d.tomorrow || '—'),
        h('h3', {}, `施工照片（${(d.photos || []).length} 張）`), await photoGallery(d.photos || [], date),
        sectionResult(v, 'att')),
    ],
    v.signature ? h('section', { class: 'card' }, h('h2', {}, '工地主任簽名'),
      h('img', { class: 'sig', src: v.signature.image, alt: '簽名' }),
      h('div', { class: 'small muted' }, `${v.signature.signer || ''}｜第 ${v.signature.version} 版｜簽署時間 ${new Date(v.signature.signedAt).toLocaleString('zh-TW', { hour12: false })}`)) : null,
    v.review ? h('section', { class: 'card' }, h('h2', {}, '監造審核'),
      h('p', {}, h('b', {}, v.review.overall === 'approved' ? '同意' : '退回'), v.review.comment ? `｜${v.review.comment}` : ''),
      h('img', { class: 'sig', src: v.review.signature.image, alt: '監造簽名' }),
      h('div', { class: 'small muted' }, `${v.review.signature.signer}｜${new Date(v.review.reviewedAt).toLocaleString('zh-TW', { hour12: false })}`)) : null,
    reviewForm,
    h('div', { class: 'row gap sticky-actions' },
      h('button', { class: 'btn', onclick: () => exportDoc(c, all, v, 'docx') }, '輸出 Word'),
      h('button', { class: 'btn btn-primary', onclick: () => exportDoc(c, all, v, 'pdf') }, '輸出 PDF')),
    c.role === 'vendor' && v.status === 'submitted' ? h('div', { class: 'info small' }, '已送出鎖定，等待監造審核。記得按案件頁的「傳給監造」。') : null);
}

// ---------- 監造報表（附表五） ----------
async function supCase(id) {
  const c = await guardCase(id);
  if (c.role !== 'supervisor') throw new Error('監造報表只在監造手機使用');
  return c;
}

async function viewReports(id) {
  const c = await supCase(id);
  const reps = await S.reportsOf(c.id);
  const diaries = await S.versionsOf(c.id);
  const byDiary = M.groupByDate(diaries);
  const today = M.localToday();
  const endDay = today < c.startDate ? c.startDate : today;
  const days = c.startDate ? M.dateRange(c.startDate, endDay).reverse() : [];
  const latestOf = (d) => reps.filter((r) => r.date === d).sort((a, b) => b.version - a.version)[0];
  const counts = { none: 0, draft: 0 };
  for (const d of days) { const r = latestOf(d); if (!r) counts.none++; else if (r.status === 'draft') counts.draft++; }
  return page('監造報表',
    h('div', { class: 'info small' }, '依附表五「公共工程監造報表」。只存在這支手機，會一起備份，不會傳給廠商。'),
    h('div', { class: 'row gap' }, h('button', { class: 'btn', onclick: () => excelExport(c) }, '匯出給 Excel（週報月報用）')),
    h('div', { class: 'small' }, `未建立 ${counts.none} 天｜草稿 ${counts.draft} 天`),
    h('ul', { class: 'list days' }, days.map((d) => {
      const r = latestOf(d);
      const changed = r && RP.diaryChanged(r, diaries);
      const dst = M.dayStatus(byDiary.get(d));
      return h('li', { class: 'card clickable row gap', onclick: () => go(`#/case/${c.id}/report/${d}`) },
        h('span', { class: 'grow' }, `${d}（${M.weekday(d)}）`),
        h('span', { class: 'small muted' }, `日誌：${M.STATUS_LABEL[dst]}`),
        changed ? h('span', { class: 'chip chip-returned' }, '日誌已變動') : null,
        r ? statusChip(r.status === 'signed' ? 'approved' : 'draft', r.status === 'signed' ? `已簽 第${r.version}版` : (r.version > 1 ? `修改中 第${r.version}版` : '草稿'))
          : statusChip('none', '未建立'));
    })));
}

async function excelExport(c) {
  const last = await S.lastExcelExport(c.id);
  const today = M.localToday();
  const defFrom = last?.to && last.to < today ? M.addDays(last.to, 1) : c.startDate;
  const fromI = h('input', { class: 'input', type: 'date', value: defFrom, min: c.startDate, max: today });
  const toI = h('input', { class: 'input', type: 'date', value: today, min: c.startDate, max: today });
  const ok = await modal('匯出給 Excel', h('div', {},
    h('p', { class: 'small' }, '產生 zip 檔，內含每天的資料（格式對應 Excel 監造報表流程），交給 Excel 產生日報、週報、月報。'),
    h('p', { class: 'small muted' }, `只匯出監造已同意的施工日誌；單價、預定進度以 Excel 為準，不匯出。${last ? `上次匯出：${last.from}～${last.to}` : ''}`),
    h('label', {}, '起'), fromI, h('label', {}, '迄'), toI), [
    { label: '取消', value: false },
    { label: '匯出', value: true, class: 'btn-primary' },
  ]);
  if (!ok) return;
  try {
    const r = await S.exportForExcel(c, fromI.value, toI.value);
    if (!r.days) { toast(`這段期間沒有可匯出的日子（${r.excluded} 天未同意或沒有日誌）`, 'error'); return; }
    await shareOrDownload(r.blob, r.name);
    toast(`已匯出 ${r.days} 天${r.excluded ? `，${r.excluded} 天未匯出（見清單.txt）` : ''}`);
    if (r.warnings.length) await modal('匯出提醒', h('ul', {}, r.warnings.slice(0, 12).map((w) => h('li', { class: 'small' }, w)), r.warnings.length > 12 ? h('li', { class: 'small' }, `…共 ${r.warnings.length} 則，詳見清單.txt`) : null), [{ label: '好', value: true }]);
  } catch (e) { toast(e.message, 'error'); }
}

async function viewReport(id, date, verNo) {
  const c = await supCase(id);
  const all = (await S.reportsOf(c.id)).filter((r) => r.date === date).sort((a, b) => a.version - b.version);
  const diaries = await S.versionsOf(c.id);
  if (!all.length) {
    const dv = RP.diaryFor(diaries, date);
    return page(`監造報表 ${date}`,
      h('p', {}, dv ? `這一天有施工日誌（第 ${dv.version} 版，${M.STATUS_LABEL[dv.status]}），建立時會自動帶入。` : '這一天沒有收到施工日誌，可以先建立空白報表。'),
      h('button', { class: 'btn btn-primary', onclick: async () => { await S.createReport(c, date); render(); } }, '建立監造報表'));
  }
  const rep = verNo ? all.find((r) => r.version === verNo) : all[all.length - 1];
  if (!rep) throw new Error('找不到這一版');
  const isLatest = rep.version === all[all.length - 1].version;
  const header = rep.header || RP.reportHeader(c, diaries, date);
  const changed = isLatest && RP.diaryChanged(rep, diaries);
  const dv = RP.diaryFor(diaries, date);
  const verSel = all.length > 1 ? h('select', { class: 'input', style: { width: 'auto' }, onchange: (e) => go(`#/case/${c.id}/report/${date}/v${e.target.value}`) },
    all.map((x) => h('option', { value: x.version, selected: x.version === rep.version }, `第 ${x.version} 版（${x.status === 'signed' ? '已簽' : '草稿'}）`))) : null;
  const amt = (x) => (x ? `${Number(x).toLocaleString('zh-TW')} 元` : '未填');
  const headInfo = h('section', { class: 'card small' },
    h('div', { class: 'grid2' },
      h('div', {}, `表報編號：${header.reportNo}`), h('div', {}, `契約工期：${header.contractDays} 天`),
      h('div', {}, `開工：${header.startDate}`), h('div', {}, `預定完工：${header.plannedEndDate || '—'}`),
      h('div', {}, `實際完工：${header.actualEndDate || '—'}`), h('div', {}, `契約變更 ${header.changeCount} 次｜展延 ${header.extension} 天`),
      h('div', {}, `原契約：${amt(header.contractAmount)}`), h('div', {}, `變更後：${header.changedContractAmount ? amt(header.changedContractAmount) : '—'}`)),
    rep.status === 'draft' ? h('div', { class: 'muted' }, '表頭依案件設定即時計算，簽名時固定。金額、實際完工日期請到「案件設定」→「監造報表用」填寫。') : null);
  const exportBtns = h('div', { class: 'row gap' },
    h('button', { class: 'btn', onclick: () => exportReport(c, rep, header, 'docx') }, '輸出 Word'),
    h('button', { class: 'btn btn-primary', onclick: () => exportReport(c, rep, header, 'pdf') }, rep.status === 'signed' ? '輸出 PDF' : 'PDF 預覽'));
  const diaryLink = dv ? h('a', { href: `#/case/${c.id}/day/${date}`, class: 'small' }, `查看施工日誌（第 ${dv.version} 版，${M.STATUS_LABEL[dv.status]}）`) : h('span', { class: 'small muted' }, '這一天沒有施工日誌');

  if (rep.status === 'signed' || !isLatest) {
    const d = rep.data;
    const block = (label, text) => h('section', { class: 'card' }, h('h2', {}, label), h('p', { class: 'pre' }, text || '—'));
    return page(`監造報表 ${date}（${M.weekday(date)}）`,
      h('div', { class: 'row gap wrap' }, statusChip(rep.status === 'signed' ? 'approved' : 'draft', rep.status === 'signed' ? '已簽名定稿' : '草稿'), h('span', {}, `第 ${rep.version} 版`), verSel),
      !isLatest ? h('div', { class: 'info small' }, '這是舊版本。') : null,
      changed ? h('div', { class: 'warn' }, `施工日誌在報表簽名後有變動（目前第 ${dv.version} 版，${M.STATUS_LABEL[dv.status]}），請確認報表內容是否需要修改。`) : null,
      diaryLink, headInfo,
      h('section', { class: 'card small' }, `天氣：上午 ${d.weatherAM}／下午 ${d.weatherPM}｜填報日期 ${d.fillDate}｜預定進度 ${d.plannedProgress || '—'}%｜實際進度 ${d.actualProgress || '—'}%`),
      block(RP.REPORT_SECTIONS[0].label, d.s1), block(RP.REPORT_SECTIONS[1].label, d.s2), block(RP.REPORT_SECTIONS[2].label, d.s3),
      block('四、督導工地職業安全衛生事項', `（一）施工前檢查事項：${d.s4a || '—'}\n（二）${d.s4b || '—'}`),
      block(RP.REPORT_SECTIONS[4].label, d.s5),
      rep.signature ? h('section', { class: 'card' }, h('h2', {}, '監造單位簽章'), h('img', { class: 'sig', src: rep.signature.image, alt: '簽名' }),
        h('div', { class: 'small muted' }, `${rep.signature.signer}｜簽署時間 ${new Date(rep.signature.signedAt).toLocaleString('zh-TW', { hour12: false })}`)) : null,
      h('div', { class: 'row gap sticky-actions' },
        isLatest && rep.status === 'signed' ? h('button', { class: 'btn', onclick: async () => {
          if (!(await confirmBox('升版修改', `會建立第 ${rep.version + 1} 版草稿，第 ${rep.version} 版保留。`, '升版'))) return;
          await S.reviseReport(c, date); render();
        } }, '升版修改') : null,
        exportBtns));
  }

  // ---- 草稿編輯 ----
  const data = rep.data;
  let timer;
  let closed = false;
  const save = async (silent) => {
    clearTimeout(timer);
    if (closed) return false;
    try { await S.saveReport(rep); if (!silent) toast('已儲存'); return true; } catch (e) { toast(e.message, 'error'); return false; }
  };
  const changedFn = () => { clearTimeout(timer); timer = setTimeout(() => save(true), 1200); };
  window.addEventListener('hashchange', async function leave() {
    window.removeEventListener('hashchange', leave);
    if (!closed) await save(true);
    closed = true;
  });
  const input = (key, attrs = {}) => {
    const el = h(attrs.tag || 'input', { class: 'input', ...attrs, tag: undefined, value: data[key] ?? '' });
    el.addEventListener('input', () => { data[key] = el.value; changedFn(); });
    return el;
  };
  const weatherOpts = ['晴', '陰', '雨', '颱風', '其他'];
  const wsel = (key) => h('select', { class: 'input', onchange: (e) => { data[key] = e.target.value; changedFn(); } },
    [...new Set([...weatherOpts, data[key]].filter(Boolean))].map((w) => h('option', { selected: data[key] === w }, w)));
  const area = (key, label) => {
    const ta = input(key, { tag: 'textarea', rows: key === 's1' || key === 's5' ? 5 : 3 });
    return h('section', { class: 'card' }, h('h2', {}, label), ta,
      h('button', { class: 'btn btn-small', onclick: () => {
        ta.value = ta.value.trim() ? `${ta.value.trim()}\n${RP.SEE_DIARY}` : RP.SEE_DIARY;
        data[key] = ta.value; changedFn();
      } }, '填入「參詳施工日誌」'));
  };
  const s4a = h('div', { class: 'row gap' }, ['完成', '未完成'].map((o) =>
    h('label', { class: 'check' }, h('input', { type: 'radio', name: 's4a', checked: data.s4a === o, onchange: () => { data.s4a = o; changedFn(); } }), o)));
  return page(`監造報表 ${date}（${M.weekday(date)}）`,
    h('div', { class: 'row gap wrap' }, statusChip('draft', rep.version > 1 ? '修改中' : '草稿'), h('span', {}, `第 ${rep.version} 版`), verSel),
    changed ? h('div', { class: 'warn' }, `施工日誌在報表建立後有變動（目前第 ${dv.version} 版，${M.STATUS_LABEL[dv.status]}）。`) : null,
    h('div', { class: 'row gap wrap' }, diaryLink,
      dv ? h('button', { class: 'btn btn-small', onclick: async () => {
        if (!(await confirmBox('重新帶入施工日誌', '會用施工日誌的最新內容覆蓋：天氣、進度、一、四（一）、五。二、三、四（二）不變。', '帶入'))) return;
        clearTimeout(timer);
        await S.refillReport(c, rep); toast('已帶入'); render();
      } }, '重新帶入施工日誌') : null),
    headInfo,
    h('section', { class: 'card' }, h('div', { class: 'grid2' },
      h('label', {}, '天氣（上午）', wsel('weatherAM')), h('label', {}, '天氣（下午）', wsel('weatherPM')),
      h('label', {}, '填報日期', input('fillDate', { type: 'date' })), h('span', {}),
      h('label', {}, '預定進度 %', input('plannedProgress', { type: 'number', inputmode: 'decimal' })),
      h('label', {}, '實際進度 %', input('actualProgress', { type: 'number', inputmode: 'decimal' })))),
    area('s1', RP.REPORT_SECTIONS[0].label),
    area('s2', RP.REPORT_SECTIONS[1].label),
    area('s3', RP.REPORT_SECTIONS[2].label),
    h('section', { class: 'card' }, h('h2', {}, '四、督導工地職業安全衛生事項'),
      h('label', {}, '（一）施工廠商施工前檢查事項辦理情形'), s4a,
      h('label', {}, '（二）其他工地安全衛生督導事項'), input('s4b', { tag: 'textarea', rows: 3 })),
    area('s5', RP.REPORT_SECTIONS[4].label),
    h('div', { class: 'row gap sticky-actions' },
      h('button', { class: 'btn', onclick: () => save(false) }, '儲存'),
      h('button', { class: 'btn', onclick: async () => { if (await save(true)) exportReport(c, rep, RP.reportHeader(c, await S.versionsOf(c.id), date), 'pdf'); } }, 'PDF 預覽'),
      h('button', { class: 'btn btn-primary', onclick: async () => {
        if (!(await save(true))) return;
        const empty = RP.REPORT_SECTIONS.filter((x) => !String(data[x.key] || '').trim()).map((x) => x.label.slice(0, 2));
        if (empty.length && !(await confirmBox('有欄位空白', `${empty.join('、')} 空白，仍要簽名嗎？（可按「填入參詳施工日誌」）`, '仍要簽名'))) return;
        const sig = await signaturePad('監造簽名', `${date} 監造報表第 ${rep.version} 版；簽名後鎖定，要修改需升版`);
        if (!sig) return;
        try { clearTimeout(timer); closed = true; await S.signReport(c, date, sig); toast('已簽名定稿'); render(); } catch (e) { closed = false; toast(e.message, 'error'); }
      } }, '簽名定稿')));
}

async function exportReport(c, rep, header, kind) {
  try {
    toast('產生中…');
    const isPdf = kind === 'pdf';
    const { bytes, name } = await (isPdf ? buildReportPdf : buildReportDocx)(c, rep, header);
    const type = isPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    await shareOrDownload(new Blob([bytes], { type }), name);
  } catch (e) { console.error(e); toast(e.message, 'error'); }
}

async function exportDoc(c, all, v, kind) {
  const isPdf = kind === 'pdf';
  const choice = await modal(isPdf ? '輸出 PDF' : '輸出 Word', h('div', {},
    h('p', { class: 'small' }, v.status === 'approved' ? '已同意，檔名標「定稿」。' : `尚未同意，會加「草稿」${isPdf ? '浮水印' : '字樣'}。`),
    isPdf ? h('p', { class: 'small muted' }, '第一次輸出需要連網下載字型（約 7MB），之後離線也能用。')
      : h('p', { class: 'small muted' }, 'Word 檔僅供編輯參考，正式紀錄以 PDF 為準。字型為微軟正黑體，用手機開啟時可能以其他字型顯示。')), [
    { label: '取消', value: null },
    { label: '只有官方格式', value: 'official' },
    { label: '含附頁', value: 'full', class: 'btn-primary' },
  ]);
  if (!choice) return;
  try {
    toast('產生中…');
    const withAttachment = choice === 'full';
    const photos = withAttachment ? await S.getPhotos((v.data.photos || []).map((p) => p.id)) : new Map();
    const { bytes, name } = await (isPdf ? buildLogPdf : buildLogDocx)(c, all, v, { withAttachment, photos });
    const type = isPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    await shareOrDownload(new Blob([bytes], { type }), name);
  } catch (e) {
    console.error(e);
    toast(e.message, 'error');
  }
}

// ---------- 照片 ----------
const photoUrls = [];
window.addEventListener('hashchange', () => { while (photoUrls.length) URL.revokeObjectURL(photoUrls.pop()); });
function photoUrl(rec) {
  const u = URL.createObjectURL(new Blob([rec.bytes], { type: rec.type || 'image/jpeg' }));
  photoUrls.push(u);
  return u;
}
function viewPhoto(src, caption) {
  modal(caption || '照片', h('img', { src, class: 'photo-full', alt: caption || '照片' }), [{ label: '關閉', value: true }]);
}

async function photoGallery(list, date) {
  if (!list.length) return h('p', { class: 'muted small' }, '無');
  const recs = await S.getPhotos(list.map((p) => p.id));
  return h('div', { class: 'photos' }, list.map((p, i) => {
    const rec = recs.get(p.id);
    const cap = `照片${i + 1}：${p.caption || ''}`;
    const src = rec ? photoUrl(rec) : null;
    return h('figure', { class: 'photo' },
      src ? h('img', { src, alt: cap, onclick: () => viewPhoto(src, cap) }) : h('div', { class: 'photo-missing' }, '照片檔不在這支手機'),
      h('figcaption', { class: 'small' }, cap,
        p.takenAt ? h('span', { class: `muted${p.takenAt.slice(0, 10) !== date ? ' error' : ''}` }, `（拍攝 ${p.takenAt}）`) : null));
  }));
}

function photoEditor(c, date, data, changed) {
  if (!data.photos) data.photos = [];
  const box = h('div', {});
  const draw = async () => {
    const recs = await S.getPhotos(data.photos.map((p) => p.id));
    box.replaceChildren(
      h('div', { class: 'photos' }, data.photos.map((p, i) => {
        const rec = recs.get(p.id);
        const src = rec ? photoUrl(rec) : null;
        const cap = h('textarea', { class: 'input', rows: 2, placeholder: '照片說明（例：2F 柱鋼筋綁紮）', value: p.caption || '' });
        cap.addEventListener('input', () => { p.caption = cap.value; changed(); });
        const move = (k) => { const j = i + k; if (j < 0 || j >= data.photos.length) return; [data.photos[i], data.photos[j]] = [data.photos[j], data.photos[i]]; changed(); draw(); };
        return h('figure', { class: 'photo' },
          src ? h('img', { src, alt: `照片${i + 1}`, onclick: () => viewPhoto(src, `照片${i + 1}`) }) : h('div', { class: 'photo-missing' }, '照片檔不在這支手機'),
          h('div', { class: `small ${p.takenAt && p.takenAt.slice(0, 10) !== date ? 'error' : 'muted'}` }, `照片${i + 1}｜拍攝 ${p.takenAt || '不明'}`),
          cap,
          h('div', { class: 'row gap' },
            h('button', { class: 'btn btn-small', onclick: () => move(-1) }, '↑'),
            h('button', { class: 'btn btn-small', onclick: () => move(1) }, '↓'),
            h('button', { class: 'btn btn-small btn-danger', onclick: async () => {
              if (!(await confirmBox('刪除照片', `確定刪除照片${i + 1}？`, '刪除'))) return;
              data.photos.splice(i, 1); changed(); draw();
            } }, '刪除')));
      })),
      h('div', { class: 'small muted' }, `${data.photos.length}／${M.MAX_PHOTOS_PER_DAY} 張。照片會自動縮小（長邊 1600 像素），並移除定位等資訊。`),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn', onclick: () => pick(true) }, '拍照'),
        h('button', { class: 'btn', onclick: () => pick(false) }, '從相簿選')));
  };
  const pick = (camera) => {
    const input = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, ...(camera ? { capture: 'environment' } : { multiple: true }) });
    input.addEventListener('change', async () => {
      const files = [...input.files];
      input.remove();
      if (!files.length) return;
      const room = M.MAX_PHOTOS_PER_DAY - data.photos.length;
      if (files.length > room) toast(`每天最多 ${M.MAX_PHOTOS_PER_DAY} 張，只加入前 ${Math.max(0, room)} 張`, 'error');
      const done = [];
      toast('照片處理中…');
      for (const f of files.slice(0, Math.max(0, room))) {
        try {
          const r = await compressPhoto(f);
          const id = await S.addPhoto(c, r);
          if (data.photos.some((p) => p.id === id) || done.some((p) => p.id === id)) continue;
          done.push({ id, caption: '', takenAt: r.takenAt });
        } catch (e) { toast(e.message, 'error'); }
      }
      const off = done.filter((p) => p.takenAt.slice(0, 10) !== date);
      if (off.length && !(await confirmBox('照片日期和日誌不同',
        `有 ${off.length} 張照片的拍攝日期不是 ${date}（${[...new Set(off.map((p) => p.takenAt.slice(0, 10)))].join('、')}）。仍要加入嗎？`, '仍要加入'))) {
        const keep = done.filter((p) => !off.includes(p));
        done.length = 0; done.push(...keep);
      }
      if (!done.length) return;
      data.photos.push(...done);
      changed();
      draw();
    });
    document.body.append(input);
    input.click();
  };
  draw();
  return box;
}

function buildReviewForm(c, v) {
  const res = {};
  const isStop = v.data.type === 'stop';
  const sections = isStop ? [] : M.SECTIONS;
  const rows = sections.map((s) => {
    res[s.key] = { result: '符合', comment: '' };
    const cm = h('input', { class: 'input', placeholder: '意見（不符時必填）', oninput: (e) => { res[s.key].comment = e.target.value; } });
    return h('div', { class: 'line' },
      h('div', { class: 'row gap' }, h('span', { class: 'grow' }, s.label),
        ['符合', '不符'].map((o) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'rv' + s.key, checked: o === '符合', onchange: () => { res[s.key].result = o; } }), o))),
      cm);
  });
  const comment = h('textarea', { class: 'input', rows: 2, placeholder: '整體意見' });
  const counts = h('select', { class: 'input' }, h('option', { value: 'yes' }, '計入工期'), h('option', { value: 'no' }, '不計入工期'));
  const act = async (overall) => {
    const bad = Object.entries(res).filter(([, r]) => r.result === '不符');
    if (bad.some(([, r]) => !r.comment.trim())) { toast('「不符」的項目請填意見', 'error'); return; }
    if (overall === 'approved' && bad.length && !(await confirmBox('有不符項目', `有 ${bad.length} 項不符，仍要同意嗎？`, '仍要同意'))) return;
    if (overall === 'returned' && !bad.length && !comment.value.trim()) { toast('退回請至少標示不符項目或填整體意見', 'error'); return; }
    const sig = await signaturePad('監造簽名', `${overall === 'approved' ? '同意' : '退回'} ${v.date} 第 ${v.version} 版`);
    if (!sig) return;
    try {
      await S.review(c, v.id, { sections: res, overall, comment: comment.value.trim(), stopCountsInDuration: isStop && c.durationType === 'working' ? counts.value === 'yes' : (isStop ? true : null) }, sig);
      toast(overall === 'approved' ? '已同意' : '已退回');
      const reps = await S.reportsOf(c.id);
      const has = reps.find((r) => r.date === v.date);
      if (!has && await confirmBox('監造報表', `要產生 ${v.date} 的監造報表草稿嗎？（會帶入這份施工日誌與審核意見）`, '產生')) {
        await S.createReport(c, v.date);
        go(`#/case/${c.id}/report/${v.date}`);
        return;
      }
      if (has && has.status === 'draft') toast('這一天已有監造報表草稿，可到報表按「重新帶入施工日誌」');
      render();
    } catch (e) { toast(e.message, 'error'); }
  };
  return h('section', { class: 'card review' },
    h('h2', {}, '監造審核'),
    rows,
    isStop && c.durationType === 'working' ? [h('label', {}, '工期計算'), counts] : null,
    h('label', {}, '整體意見'), comment,
    h('div', { class: 'row gap' },
      h('button', { class: 'btn btn-danger', onclick: () => act('returned') }, '退回'),
      h('button', { class: 'btn btn-primary', onclick: () => act('approved') }, '同意')));
}

// ---------- 啟動 ----------
async function boot() {
  if (navigator.storage?.persist) {
    try { await navigator.storage.persist(); } catch { /* 部分瀏覽器不支援 */ }
  }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW 註冊失敗', e));
  }
  window.addEventListener('hashchange', () => { window.onbeforeunload = null; });
  render();
  // 清掉沒有日誌用到的照片（背景執行）
  setTimeout(() => S.gcPhotos().catch((e) => console.warn('照片清理失敗', e)), 3000);
}
boot();
