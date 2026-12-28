/* ===== 家当管理 belonging-mgr · 数据存储层 =====
 * localStorage 即时写兜底；宿主模式（window.XJ 存在，../../js/sync.js 提供 XJSync）
 * seq 分区协议同步三分区：bel.cats（分类）/ bel.roles（角色）/ bel.items（家当记录）。
 * 独立运行（直接打开模块页）为纯 localStorage，无服务器配置。
 * 设计文档：.doc/家当管理与迁移设计方案 → .doc/家当管理与健康中心设计方案.md 第 3.2 节。
 * 数据模型：
 *   cat   = { id, key, name, icon, color, sort, on:1, sys, quick, createdAt, updatedAt }
 *   role  = { id, name, on:1, sort }
 *   item  = { id, catId, key(分类key 冗余，随分类改key修正), name, member, code, place,
 *             mode:'end'|'dur', start, durN, durUnit, end, remindDays,
 *             done, tags[], note, files[{id,relPath,name,size,mime,ts,up}],
 *             ext{account|cert|contract|medicine|ticket...}, qty, batch, balance, flows[],
 *             createdAt, updatedAt, deviceId, del, delTs, migrate }
 * 附件经宿主 XJFiles 统一文件服务，JSON 不存 Base64。
 * 迁移：首次打开把 ex_items_v1（到期管家）/ av_vault_v1+av_roles_v1（账号管家）
 *   只读复制为本模块数据（源数据不动，bl_migrated_v1 幂等标记）。
 * 删除：逻辑删除（del/delTs），合并时删除态胜出，防多端"复活"。
 */
window.BL = window.BL || {};
window.BL.version = '1.3.0';

(function () {
  'use strict';

  var SEC_CATS = 'bel.cats', SEC_ROLES = 'bel.roles', SEC_ITEMS = 'bel.items';
  var KEY_CATS = 'bl_cats_v1', KEY_ROLES = 'bl_roles_v1', KEY_ITEMS = 'bl_items_v1';
  var KEY_MC = 'bl_meta_cats_v1', KEY_MR = 'bl_meta_roles_v1', KEY_MI = 'bl_meta_items_v1';
  var KEY_MIG = 'bl_migrated_v1', KEY_DEV = 'xj_device';

  /* ---------- 系统内置分类（sys=1 可停用不可删） ---------- */
  var SYS_CATS = [
    { key: 'cert',     name: '证件',        icon: '🪪', color: '#4C8DFF', quick: 1 },
    { key: 'contract', name: '合同',        icon: '📄', color: '#8A6CF0', quick: 1 },
    { key: 'invoice',  name: '发票',        icon: '🧾', color: '#E8A23D', quick: 0 },
    { key: 'ticket',   name: '票据',        icon: '🎫', color: '#D97BA6', quick: 0 },
    { key: 'policy',   name: '保单',        icon: '🛡️', color: '#3DAF8B', quick: 0 },
    { key: 'account',  name: '账号密码',    icon: '🔑', color: '#E86452', quick: 1 },
    { key: 'medicine', name: '药品',        icon: '💊', color: '#52B788', quick: 1 },
    { key: 'car',      name: '车辆资料',    icon: '🚗', color: '#5B8DEF', quick: 0 },
    { key: 'house',    name: '房产资料',    icon: '🏠', color: '#C4885B', quick: 0 },
    { key: 'pay',      name: '银行卡/支付', icon: '💳', color: '#E8B93D', quick: 0 },
    { key: 'other',    name: '其他',        icon: '📦', color: '#8A94A6', quick: 0 }
  ];
  var PALETTE = ['#4C8DFF', '#8A6CF0', '#E8A23D', '#D97BA6', '#3DAF8B', '#E86452',
    '#52B788', '#5B8DEF', '#C4885B', '#E8B93D', '#8A94A6', '#6FC3DF'];
  var ICONS = ['🪪', '📄', '🧾', '🎫', '🛡️', '🔑', '💊', '🚗', '🏠', '💳', '📦',
    '📱', '💻', '🔌', '🎁', '📚', '🎸', '🚲', '🧰', '💳', '💎', '🗂️', '🩺', '🐾'];

  /* 到期管家分类 → 家当分类 key 映射（迁移用） */
  var EXP_CAT_MAP = {
    '家电': 'other', '数码': 'other', '会员卡': 'pay', '药品': 'medicine',
    '食品': 'other', '证件': 'cert', '其他': 'other'
  };

  function emptyMeta() { return { ver: '', ts: 0, dirty: false }; }

  function loadJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (raw != null) return JSON.parse(raw);
    } catch (e) { /* 忽略损坏数据 */ }
    return fallback;
  }
  function saveJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); }
    catch (e) { if (store.onQuota) store.onQuota(); }
  }
  function genVer() {
    var n = new Date();
    function p(x) { x = String(x); return x.length < 2 ? '0' + x : x; }
    return 'v' + n.getFullYear() + p(n.getMonth() + 1) + p(n.getDate()) +
      p(n.getHours()) + p(n.getMinutes()) + p(n.getSeconds()) +
      Math.random().toString(36).slice(2, 6);
  }
  function newId(p) {
    return (p || 'b') + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  }
  function deviceId() {
    try {
      var v = localStorage.getItem(KEY_DEV);
      if (!v) { v = 'dev-' + Math.random().toString(36).slice(2, 8); localStorage.setItem(KEY_DEV, v); }
      return v;
    } catch (e) { return 'dev-unknown'; }
  }
  function pad2(x) { x = String(x); return x.length < 2 ? '0' + x : x; }
  function todayStr() {
    var n = new Date();
    return n.getFullYear() + '-' + pad2(n.getMonth() + 1) + '-' + pad2(n.getDate());
  }
  function addDuration(dateStr, n, unit) {
    var parts = dateStr.split('-');
    var d = new Date(+parts[0], +parts[1] - 1, +parts[2]);
    var day = d.getDate();
    if (unit === 'y') d.setFullYear(d.getFullYear() + n);
    else if (unit === 'm') d.setMonth(d.getMonth() + n);
    else d.setDate(d.getDate() + n);
    if (unit !== 'd' && d.getDate() < day) d.setDate(0);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function diffDays(fromStr, toStr) {
    var a = fromStr.split('-'), b = toStr.split('-');
    var da = new Date(+a[0], +a[1] - 1, +a[2]);
    var db = new Date(+b[0], +b[1] - 1, +b[2]);
    return Math.round((db - da) / 86400000);
  }
  function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); }

  /* ---------- 规范化 ---------- */
  function normFile(f) {
    f = f || {};
    if (!f.id || !f.relPath) return null;
    return {
      id: String(f.id), relPath: String(f.relPath),
      name: String(f.name || '').slice(0, 120),
      size: Math.max(0, Math.round(+f.size || 0)),
      mime: String(f.mime || ''), ts: +f.ts || 0, up: f.up ? 1 : 0
    };
  }
  function normFlows(flows) {
    if (!Array.isArray(flows)) return [];
    var out = [];
    flows.forEach(function (f) {
      if (!f || !isDate(f.date)) return;
      out.push({
        date: f.date,
        amount: Math.round((+f.amount || 0) * 100) / 100,
        balance: (f.balance === '' || f.balance == null) ? null : Math.max(0, Math.round((+f.balance || 0) * 100) / 100)
      });
    });
    out.sort(function (a, b) { return b.date.localeCompare(a.date); });
    return out.slice(0, 100);
  }
  /* 隐私加密兼容（js/priv.js）：账号密码类敏感字段启用加密后存 'enc:v1:' 前缀密文，
   * 密文（iv+GCM 密文的 base64）比明文长数倍，截断上限需放宽到 600，防止密文被
   * slice 截坏导致永久不可解密；明文仍按原上限截断。 */
  function encSafe(s, max) {
    s = String(s == null ? '' : s);
    return s.indexOf('enc:v1:') === 0 ? s.slice(0, 600) : s.slice(0, max);
  }
  function normExt(ext) {
    ext = ext && typeof ext === 'object' && !Array.isArray(ext) ? ext : {};
    var o = {};
    if (ext.account) o.account = {
      account: encSafe(ext.account.account, 60),
      password: encSafe(ext.account.password, 60),
      url: String(ext.account.url || '').slice(0, 120),
      role: String(ext.account.role || '').slice(0, 10),
      hint: encSafe(ext.account.hint, 60),
      mfa: encSafe(ext.account.mfa, 40),
      relatedId: String(ext.account.relatedId || '')
    };
    if (ext.cert) o.cert = {
      type: String(ext.cert.type || '').slice(0, 20),
      no: String(ext.cert.no || '').slice(0, 40),
      holder: String(ext.cert.holder || '').slice(0, 20),
      issuer: String(ext.cert.issuer || '').slice(0, 60),
      issueDate: isDate(ext.cert.issueDate) ? ext.cert.issueDate : ''
    };
    if (ext.contract) o.contract = {
      no: String(ext.contract.no || '').slice(0, 40),
      party: String(ext.contract.party || '').slice(0, 60),
      amount: (ext.contract.amount === '' || ext.contract.amount == null) ? null : Math.round((+ext.contract.amount || 0) * 100) / 100,
      begin: isDate(ext.contract.begin) ? ext.contract.begin : '',
      finish: isDate(ext.contract.finish) ? ext.contract.finish : '',
      renew: ext.contract.renew ? 1 : 0
    };
    if (ext.medicine) o.medicine = {
      spec: String(ext.medicine.spec || '').slice(0, 40),
      usage: String(ext.medicine.usage || '').slice(0, 120),
      stock: (ext.medicine.stock === '' || ext.medicine.stock == null) ? null : Math.max(0, Math.round(+ext.medicine.stock || 0)),
      cycle: String(ext.medicine.cycle || '').slice(0, 40)
    };
    if (ext.ticket) o.ticket = {
      type: String(ext.ticket.type || '').slice(0, 20),
      no: String(ext.ticket.no || '').slice(0, 40),
      amount: (ext.ticket.amount === '' || ext.ticket.amount == null) ? null : Math.round((+ext.ticket.amount || 0) * 100) / 100,
      date: isDate(ext.ticket.date) ? ext.ticket.date : '',
      reimburse: ext.ticket.reimburse ? 1 : 0
    };
    return o;
  }
  function catKeyOf(catId) {
    var c = store.cat(catId);
    return c ? c.key : '';
  }
  function normItem(it) {
    it = it || {};
    var mode = it.mode === 'dur' ? 'dur' : 'end';
    var end = isDate(it.end) ? it.end : '';
    var start = isDate(it.start) ? it.start : '';
    var durN = Math.round(+it.durN || 0);
    var durUnit = ['y', 'm', 'd'].indexOf(it.durUnit) >= 0 ? it.durUnit : 'y';
    if (mode === 'dur' && start && durN > 0) end = addDuration(start, durN, durUnit);
    return {
      id: String(it.id || ''),
      catId: String(it.catId || ''),
      key: String(it.key || '') || catKeyOf(it.catId),
      name: String(it.name || '').trim().slice(0, 60) || '未命名',
      member: String(it.member || '').trim().slice(0, 20),
      code: String(it.code || '').trim().slice(0, 60),
      place: String(it.place || '').trim().slice(0, 60),
      mode: mode, start: start, durN: durN, durUnit: durUnit, end: end,
      remindDays: Math.max(0, Math.min(365, Math.round(+it.remindDays || 0))),
      done: it.done ? 1 : 0,
      tags: Array.isArray(it.tags) ? it.tags.map(function (t) { return String(t).trim().slice(0, 12); }).filter(function (t, i, a) { return t && a.indexOf(t) === i; }).slice(0, 6) : [],
      note: String(it.note || '').slice(0, 500),
      files: (Array.isArray(it.files) ? it.files : []).map(normFile).filter(Boolean),
      ext: normExt(it.ext),
      qty: (it.qty === '' || it.qty == null) ? null : Math.max(0, Math.round(+it.qty || 0)),
      batch: String(it.batch || '').trim().slice(0, 40),
      balance: (it.balance === '' || it.balance == null) ? null : Math.max(0, Math.round((+it.balance || 0) * 100) / 100),
      flows: normFlows(it.flows),
      createdAt: +it.createdAt || 0,
      updatedAt: +it.updatedAt || 0,
      deviceId: String(it.deviceId || ''),
      del: it.del ? 1 : 0,
      delTs: +it.delTs || 0,
      migrate: String(it.migrate || '')
    };
  }
  function normCat(c) {
    c = c || {};
    return {
      id: String(c.id || ''),
      key: String(c.key || '').replace(/[^a-z0-9]/gi, '').slice(0, 16) || 'other',
      name: String(c.name || '').trim().slice(0, 12) || '分类',
      icon: String(c.icon || '📦').slice(0, 4),
      color: /^#[0-9a-fA-F]{6}$/.test(c.color || '') ? c.color : '#8A94A6',
      sort: Math.round(+c.sort || 99),
      on: c.on === 0 ? 0 : 1,
      sys: c.sys ? 1 : 0,
      quick: c.quick ? 1 : 0,
      createdAt: +c.createdAt || 0,
      updatedAt: +c.updatedAt || 0
    };
  }
  function normRole(r) {
    r = r || {};
    return {
      id: String(r.id || ''),
      name: String(r.name || '').trim().slice(0, 20),
      on: r.on === 0 ? 0 : 1,
      sort: Math.round(+r.sort || 99)
    };
  }

  /* ---------- 主体 ---------- */
  var store = {
    cats: [], roles: [], items: [],
    metaCats: emptyMeta(), metaRoles: emptyMeta(), metaItems: emptyMeta(),
    onChange: null, onQuota: null,
    SYS_CATS: SYS_CATS, PALETTE: PALETTE, ICONS: ICONS,
    todayStr: todayStr, addDuration: addDuration, diffDays: diffDays,
    genVer: genVer, newId: newId, deviceId: deviceId
  };
  window.BL.store = store;

  function persistCats() { saveJSON(KEY_CATS, store.cats); saveJSON(KEY_MC, store.metaCats); }
  function persistRoles() { saveJSON(KEY_ROLES, store.roles); saveJSON(KEY_MR, store.metaRoles); }
  function persistItems() { saveJSON(KEY_ITEMS, store.items); saveJSON(KEY_MI, store.metaItems); }

  function bump(which) {
    var meta = { ver: genVer(), ts: Date.now(), dirty: true };
    if (which === 'cats') { store.metaCats = meta; persistCats(); }
    else if (which === 'roles') { store.metaRoles = meta; persistRoles(); }
    else { store.metaItems = meta; persistItems(); }
    if (window.XJSync) {
      window.XJSync.markDirty(which === 'cats' ? SEC_CATS : which === 'roles' ? SEC_ROLES : SEC_ITEMS);
    }
    if (store.onChange) store.onChange();
  }

  function adoptCats(data, ts, ver) {
    store.cats = (Array.isArray(data) ? data : []).map(normCat).filter(function (r) { return r.id; });
    store.metaCats = { ver: ver || genVer(), ts: ts || 0, dirty: false };
    persistCats(); refreshItemKeys();
    if (store.onChange) store.onChange();
  }
  function adoptRoles(data, ts, ver) {
    store.roles = (Array.isArray(data) ? data : []).map(normRole).filter(function (r) { return r.id && r.name; });
    store.metaRoles = { ver: ver || genVer(), ts: ts || 0, dirty: false };
    persistRoles();
    if (store.onChange) store.onChange();
  }
  function adoptItems(data, ts, ver) {
    store.items = (Array.isArray(data) ? data : []).map(normItem).filter(function (r) { return r.id; });
    store.metaItems = { ver: ver || genVer(), ts: ts || 0, dirty: false };
    persistItems();
    if (store.onChange) store.onChange();
  }
  // 分类 key 变更后修正记录冗余 key（无 schema 升级需求，纯展示冗余）
  function refreshItemKeys() {
    var fixed = false;
    store.items.forEach(function (it) {
      var k = catKeyOf(it.catId);
      if (k && it.key !== k) { it.key = k; fixed = true; }
    });
    if (fixed) { persistItems(); }
  }

  store.load = function () {
    var rc = loadJSON(KEY_CATS, null);
    if (Array.isArray(rc) && rc.length) {
      store.cats = rc.map(normCat).filter(function (r) { return r.id; });
    } else {
      store.cats = defaultCats();
    }
    var m = loadJSON(KEY_MC, null);
    store.metaCats = (m && typeof m.ts === 'number') ? m : emptyMeta();
    if (store.metaCats.dirty === undefined) store.metaCats.dirty = false;
    if (!store.metaCats.ver) { store.metaCats = { ver: genVer(), ts: Date.now(), dirty: true }; persistCats(); }

    var rr = loadJSON(KEY_ROLES, []);
    store.roles = (Array.isArray(rr) ? rr : []).map(normRole).filter(function (r) { return r.id && r.name; });
    var mr = loadJSON(KEY_MR, null);
    store.metaRoles = (mr && typeof mr.ts === 'number') ? mr : emptyMeta();
    if (store.metaRoles.dirty === undefined) store.metaRoles.dirty = false;
    if (!store.metaRoles.ver) { store.metaRoles = { ver: genVer(), ts: Date.now(), dirty: store.roles.length > 0 }; persistRoles(); }

    var ri = loadJSON(KEY_ITEMS, []);
    store.items = (Array.isArray(ri) ? ri : []).map(normItem).filter(function (r) { return r.id; });
    var mi = loadJSON(KEY_MI, null);
    store.metaItems = (mi && typeof mi.ts === 'number') ? mi : emptyMeta();
    if (store.metaItems.dirty === undefined) store.metaItems.dirty = false;
    if (!store.metaItems.ver) { store.metaItems = { ver: genVer(), ts: Date.now(), dirty: store.items.length > 0 }; persistItems(); }
  };

  function defaultCats() {
    var now = Date.now();
    return SYS_CATS.map(function (c, i) {
      return normCat({ id: 'c-' + c.key, key: c.key, name: c.name, icon: c.icon,
        color: c.color, sort: i + 1, on: 1, sys: 1, quick: c.quick,
        createdAt: now, updatedAt: now });
    });
  }

  /* ---------- 合并（删除态胜出的 unionById） ---------- */
  function unionDelWin(localArr, remoteArr, norm) {
    var L = (Array.isArray(localArr) ? localArr : []).map(norm);
    var R = (Array.isArray(remoteArr) ? remoteArr : []).map(norm);
    var idx = {};
    L.forEach(function (x, i) { if (x.id) idx[x.id] = i; });
    var out = L.slice();
    R.forEach(function (r) {
      if (!r.id) return;
      var i = idx[r.id];
      if (i === undefined) { idx[r.id] = out.length; out.push(r); return; }
      var l = out[i];
      // 删除态胜出：一方已逻辑删除则保留删除侧（防旧端复活）
      if ((l.del ? 1 : 0) !== (r.del ? 1 : 0)) { out[i] = l.del ? l : r; return; }
      out[i] = l; // 本地优先（其余冲突维持 unionById 语义）
    });
    return out;
  }
  function mergeItems(remote) { return unionDelWin(store.items, remote, normItem); }
  function mergeCats(remote) { return unionDelWin(store.cats, remote, normCat); }
  function mergeRoles(remote) { return unionDelWin(store.roles, remote, normRole); }

  /* ---------- 分类 CRUD ---------- */
  store.cat = function (id) {
    for (var i = 0; i < store.cats.length; i++) if (store.cats[i].id === id) return store.cats[i];
    return null;
  };
  store.catByKey = function (key) {
    for (var i = 0; i < store.cats.length; i++) if (store.cats[i].key === key) return store.cats[i];
    return null;
  };
  store.activeCats = function () {
    return store.cats.filter(function (c) { return c.on; }).sort(function (a, b) { return a.sort - b.sort || a.createdAt - b.createdAt; });
  };
  store.quickCats = function () {
    return store.activeCats().filter(function (c) { return c.quick; });
  };
  store.catCount = function (catId) {
    var n = 0;
    store.items.forEach(function (it) { if (it.catId === catId && !it.del) n++; });
    return n;
  };
  store.catAdd = function (patch) {
    var c = normCat({ id: newId('c'), key: patch.key || ('x' + Math.random().toString(36).slice(2, 6)),
      name: patch.name, icon: patch.icon, color: patch.color,
      sort: store.cats.length + 1, on: 1, sys: 0,
      quick: patch.quick, createdAt: Date.now(), updatedAt: Date.now() });
    if (store.catByKey(c.key)) return null; // key 查重
    store.cats.push(c);
    bump('cats');
    return c.id;
  };
  store.catUpdate = function (id, patch) {
    var c = store.cat(id);
    if (!c) return;
    if (patch.name !== undefined) c.name = normCat({ name: patch.name }).name;
    if (patch.icon !== undefined) c.icon = String(patch.icon).slice(0, 4) || '📦';
    if (patch.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(patch.color)) c.color = patch.color;
    if (patch.quick !== undefined) c.quick = patch.quick ? 1 : 0;
    if (patch.on !== undefined && !(c.sys && patch.on === 0 && store.catCount(id) > 0)) c.on = patch.on ? 1 : 0;
    if (patch.sort !== undefined) c.sort = Math.round(+patch.sort || 99);
    c.updatedAt = Date.now();
    bump('cats');
  };
  // 删除分类：仅自定义分类可删，且名下必须无记录（前端先引导迁移）
  store.catRemove = function (id) {
    var c = store.cat(id);
    if (!c || c.sys || store.catCount(id) > 0) return false;
    store.cats = store.cats.filter(function (x) { return x.id !== id; });
    bump('cats');
    return true;
  };
  store.catMove = function (id, dir) {
    var list = store.cats.slice().sort(function (a, b) { return a.sort - b.sort || a.createdAt - b.createdAt; });
    var i = list.findIndex(function (c) { return c.id === id; });
    var j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    var tmp = list[i].sort; list[i].sort = list[j].sort; list[j].sort = tmp;
    list.forEach(function (c) { c.updatedAt = Date.now(); });
    store.cats = list;
    bump('cats');
  };

  /* ---------- 角色 CRUD ---------- */
  // 药品为家庭共享数据：member 视为历史遗留，不参与角色体系（自动补片/占用检查均跳过）
  function isMedItem(it) { return (it.key || catKeyOf(it.catId)) === 'medicine'; }
  store.roleList = function () {
    // 自建角色 ∪ 记录里出现过的成员（跨端自动补片；药品记录不补片）
    var out = store.roles.slice().sort(function (a, b) { return a.sort - b.sort || 0; });
    var names = out.map(function (r) { return r.name; });
    store.items.forEach(function (it) {
      if (it.del || isMedItem(it)) return;
      var v = String(it.member || '').trim();
      if (v && names.indexOf(v) < 0) {
        var r = normRole({ id: newId('r'), name: v, on: 1, sort: 99 });
        out.push(r); names.push(v);
        store.roles.push(r);
      }
    });
    return out;
  };
  store.roleAdd = function (name) {
    name = String(name || '').trim().slice(0, 20);
    if (!name) return null;
    var exists = store.roles.some(function (r) { return r.name === name; });
    if (exists) return null;
    var r = normRole({ id: newId('r'), name: name, on: 1, sort: store.roles.length + 1 });
    store.roles.push(r);
    bump('roles');
    return r.id;
  };
  store.roleUpdate = function (id, patch) {
    var r = store.roles.find(function (x) { return x.id === id; });
    if (!r) return;
    if (patch.name !== undefined) r.name = normRole({ name: patch.name }).name;
    if (patch.on !== undefined) r.on = patch.on ? 1 : 0;
    r.sort = patch.sort !== undefined ? Math.round(+patch.sort || r.sort) : r.sort;
    bump('roles');
  };
  // 角色排序（上下移交换 sort，与分类 catMove 同款交互；roleUpdate 本就支持 sort，此前缺 UI 入口）
  store.roleMove = function (id, dir) {
    var list = store.roles.slice().sort(function (a, b) { return a.sort - b.sort; });
    var i = -1, k;
    for (k = 0; k < list.length; k++) { if (list[k].id === id) { i = k; break; } }
    var j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    var tmp = list[i].sort; list[i].sort = list[j].sort; list[j].sort = tmp;
    bump('roles');
  };
  // 删除角色：关联检查 — 该成员名下仍有家当记录时禁止删除（返回 false；药品不算占用）
  store.roleRemove = function (id) {
    var r = store.roles.find(function (x) { return x.id === id; });
    if (!r) return false;
    var used = store.items.some(function (it) { return !it.del && !isMedItem(it) && it.member === r.name; });
    if (used) return false;
    store.roles = store.roles.filter(function (x) { return x.id !== id; });
    bump('roles');
    return true;
  };

  /* ---------- 记录 CRUD ---------- */
  store.item = function (id) {
    for (var i = 0; i < store.items.length; i++) if (store.items[i].id === id) return store.items[i];
    return null;
  };
  store.itemAdd = function (patch) {
    var now = Date.now();
    var it = normItem(Object.assign({}, patch, {
      id: newId('e'), createdAt: now, updatedAt: now, deviceId: deviceId()
    }));
    if (!it.name) return null;
    store.items.push(it);
    store.roleList(); // member 补片进角色列表
    bump('items');
    return it.id;
  };
  store.itemUpdate = function (id, patch) {
    var it = store.item(id);
    if (!it) return;
    var p = Object.assign({}, patch, { updatedAt: Date.now() });
    var merged = normItem(Object.assign({}, it, p));
    store.items[store.items.indexOf(it)] = merged;
    bump('items');
  };
  // 逻辑删除（保留历史与同步记录）；物理清理由阶段五孤儿清理工具统一处理
  store.itemRemove = function (id) {
    var it = store.item(id);
    if (!it) return;
    it.del = 1; it.delTs = Date.now(); it.updatedAt = Date.now();
    bump('items');
  };
  store.itemRestore = function (id) {
    var it = store.item(id);
    if (!it) return;
    it.del = 0; it.delTs = 0; it.updatedAt = Date.now();
    bump('items');
  };
  store.purgeItem = function (id) {
    store.items = store.items.filter(function (it) { return it.id !== id; });
    bump('items');
  };

  /* 续期：以原到期日为基准加 n 单位；清处理标记；flows 保持不变 */
  store.renewItem = function (id, n, unit) {
    var it = store.item(id);
    if (!it) return null;
    var nn = n > 0 ? Math.round(n) : 1;
    var uu = ['y', 'm', 'd'].indexOf(unit) >= 0 ? unit : 'y';
    var base = it.end || todayStr();
    var newEnd = addDuration(base, nn, uu);
    store.itemUpdate(id, { start: base, mode: 'dur', durN: nn, durUnit: uu, end: newEnd, done: 0 });
    return newEnd;
  };
  store.renewItemForever = function (id) {
    var it = store.item(id);
    if (!it) return false;
    store.itemUpdate(id, { mode: 'end', end: '', done: 0 });
    return true;
  };
  /* 会员卡流水（balance/flows 通用字段沿用到期管家） */
  store.addFlow = function (id, date, amount, balance) {
    var it = store.item(id);
    if (!it) return;
    it.flows = normFlows(it.flows.concat([{
      date: isDate(date) ? date : todayStr(),
      amount: amount,
      balance: balance === '' || balance == null ? null : balance
    }]));
    if (balance !== '' && balance != null) it.balance = Math.max(0, Math.round((+balance || 0) * 100) / 100);
    it.updatedAt = Date.now();
    bump('items');
  };
  /* 删除第 idx 笔流水（详情弹层「流水维护」入口，idx 为 flows 数组下标） */
  store.removeFlow = function (id, idx) {
    var it = store.item(id);
    if (!it || idx < 0 || idx >= it.flows.length) return;
    it.flows.splice(idx, 1);
    it.updatedAt = Date.now();
    bump('items');
  };
  /* 药品库存扣减/回补（药箱视图用，ext.medicine.stock） */
  function medStock(it) {
    return it.ext && it.ext.medicine ? it.ext.medicine.stock : null;
  }
  store.medAdjust = function (id, delta) {
    var it = store.item(id);
    if (!it || !it.ext.medicine) return null;
    var cur = medStock(it);
    var v = Math.max(0, (cur === null ? 0 : cur) + delta);
    it.ext.medicine.stock = v;
    it.updatedAt = Date.now();
    bump('items');
    return v;
  };

  /* ---------- 状态与聚合 ---------- */
  store.status = function (it) {
    if (it.done) return 'done';
    if (!it.end) return 'ok';
    var left = store.diffDays(todayStr(), it.end);
    if (left < 0) return 'expired';
    if (left <= 7) return 's7';
    if (left <= 30) return 's30';
    return 'ok';
  };
  store.daysLeft = function (it) {
    return it.end ? store.diffDays(todayStr(), it.end) : null;
  };
  store.live = function () { return store.items.filter(function (it) { return !it.del; }); };
  store.sorted = function () {
    return store.live().slice().sort(function (a, b) {
      if (!!a.done !== !!b.done) return a.done ? 1 : -1;
      var da = a.end ? store.daysLeft(a) : 9e9;
      var db = b.end ? store.daysLeft(b) : 9e9;
      return da - db || (a.end || '').localeCompare(b.end || '') || a.name.localeCompare(b.name);
    });
  };
  store.byUpdated = function () {
    return store.live().slice().sort(function (a, b) { return b.updatedAt - a.updatedAt; });
  };
  // 主页角标：未处理 且 已过期或 提醒线内到期。提醒线 = 记录自身 remindDays（0 = 缺省 7 天），
  // 「提前 N 天提醒」自此真实生效（旧版固定 7 天，表单里选的 remindDays 不参与计算）。
  store.badgeCount = function () {
    var n = 0;
    store.live().forEach(function (it) {
      if (it.done || !it.end) return;
      if (store.daysLeft(it) <= (it.remindDays > 0 ? it.remindDays : 7)) n++;
    });
    return n;
  };
  store.stats = function () {
    var st = { over: 0, s7: 0, s30: 0, all: 0, done: 0 };
    store.live().forEach(function (it) {
      st.all++;
      var s = store.status(it);
      if (s === 'expired') st.over++;
      else if (s === 's7') st.s7++;
      else if (s === 's30') st.s30++;
      else if (s === 'done') st.done++;
    });
    return st;
  };
  store.catCounts = function () {
    var out = {};
    store.cats.forEach(function (c) { out[c.id] = 0; });
    store.live().forEach(function (it) { if (out[it.catId] !== undefined) out[it.catId]++; });
    return out;
  };
  // 药箱视图：药品分类的未删除记录（同源数据，仅过滤视图）
  store.meds = function () {
    var c = store.catByKey('medicine');
    if (!c) return [];
    return store.live().filter(function (it) { return it.catId === c.id; })
      .sort(function (a, b) {
        var da = a.end ? store.daysLeft(a) : 9e9;
        var db = b.end ? store.daysLeft(b) : 9e9;
        return da - db || a.name.localeCompare(b.name);
      });
  };

  /* ---------- 迁移（到期管家 + 账号管家 → 家当管理，只读复制） ---------- */
  store.migrationInfo = function () { return loadJSON(KEY_MIG, null); };
  store.runMigration = function (force) {
    var prev = loadJSON(KEY_MIG, null);
    if (prev && !force) return { skipped: true, prev: prev };
    var srcExp = loadJSON('ex_items_v1', []);
    var srcAv = loadJSON('av_vault_v1', []);
    if (srcAv && !Array.isArray(srcAv)) {
      srcAv = Array.isArray(srcAv.records) ? srcAv.records : (Array.isArray(srcAv.items) ? srcAv.items : []);
    }
    var srcRoles = loadJSON('av_roles_v1', []);
    var dev = deviceId();
    var now = Date.now();
    var added = { exp: 0, av: 0 }, cats = { exp: {}, av: {} };
    var existingIds = {};
    store.items.forEach(function (it) { existingIds[it.id] = 1; });

    (Array.isArray(srcExp) ? srcExp : []).forEach(function (e) {
      if (!e || !e.id || existingIds[e.id]) return;
      var key = EXP_CAT_MAP[e.cat] || 'other';
      var cat = store.catByKey(key);
      var it = normItem({
        id: e.id, catId: cat ? cat.id : '', key: key,
        name: e.name, member: '', code: e.batch || '', place: '',
        mode: e.mode === 'dur' ? 'dur' : 'end',
        start: e.start, durN: e.durN, durUnit: e.durUnit, end: e.end,
        remindDays: 30, done: e.done ? 1 : 0,
        note: e.note || '', qty: e.qty, batch: e.batch, balance: e.balance, flows: e.flows,
        createdAt: +e.ts || now, updatedAt: +e.ts || now,
        deviceId: dev, migrate: 'exp'
      });
      store.items.push(it);
      existingIds[it.id] = 1;
      added.exp++; cats.exp[key] = (cats.exp[key] || 0) + 1;
    });

    (Array.isArray(srcAv) ? srcAv : []).forEach(function (a) {
      if (!a || !a.id || existingIds[a.id]) return;
      var cat = store.catByKey('account');
      var it = normItem({
        id: a.id, catId: cat ? cat.id : '', key: 'account',
        name: a.title, member: a.role && a.role !== '通用' ? a.role : '',
        place: '', mode: 'end', end: '', remindDays: 0, done: 0,
        tags: a.fav ? ['常用'] : [],
        note: a.note || '',
        ext: { account: { account: a.account || '', password: a.password || '', url: a.url || '', role: a.role || '', hint: '', mfa: '', relatedId: '' } },
        createdAt: +a.ts || now, updatedAt: +a.ts || now,
        deviceId: dev, migrate: 'av'
      });
      store.items.push(it);
      existingIds[it.id] = 1;
      added.av++; cats.av.account = (cats.av.account || 0) + 1;
    });

    // 账号管家自建角色并入（同名跳过）
    var roleNames = store.roles.map(function (r) { return r.name; });
    (Array.isArray(srcRoles) ? srcRoles : []).forEach(function (name, i) {
      name = String(name || '').trim().slice(0, 20);
      if (!name || roleNames.indexOf(name) >= 0) return;
      store.roles.push(normRole({ id: newId('r'), name: name, on: 1, sort: store.roles.length + 1 }));
      roleNames.push(name);
    });

    bump('items');
    bump('roles');
    var info = { ts: now, exp: added.exp, av: added.av, cats: cats,
      src: { exp: Array.isArray(srcExp) ? srcExp.length : 0, av: Array.isArray(srcAv) ? srcAv.length : 0 } };
    try { localStorage.setItem(KEY_MIG, JSON.stringify(info)); } catch (e) { /* 忽略 */ }
    return { ok: true, info: info };
  };

  /* ---------- 备份 / 导入 ---------- */
  store.exportJSON = function () {
    var p = window.BLP;
    return JSON.stringify({
      app: window.XJ ? window.XJ.APP : 'mini-family',
      type: 'belonging-mgr',
      version: window.BL.version,
      exportedAt: new Date().toISOString(),
      /* 隐私加密：导出保持密文原样（不解密），备份文件不含口令与密钥 */
      note: (p && p.enabled && p.enabled()) ? '敏感字段已加密（enc:v1: 前缀），备份保持密文原样，需原口令解锁查看' : '',
      sections: { cats: store.cats, roles: store.roles, items: store.items }
    }, null, 2);
  };
  store.importJSON = function (text) {
    var obj = JSON.parse(text);
    var sec = obj && obj.sections && typeof obj.sections === 'object' ? obj.sections : obj;
    if (!sec || typeof sec !== 'object') throw new Error('文件中没有家当管理数据');
    var hasAny = Array.isArray(sec.cats) || Array.isArray(sec.roles) || Array.isArray(sec.items);
    if (!hasAny) throw new Error('文件中没有家当管理数据');
    if (Array.isArray(sec.cats)) {
      store.cats = unionDelWin(store.cats, sec.cats, normCat);
      bump('cats');
    }
    if (Array.isArray(sec.roles)) {
      store.roles = unionDelWin(store.roles, sec.roles, normRole);
      bump('roles');
    }
    if (Array.isArray(sec.items)) {
      store.items = mergeItems(sec.items);
      bump('items');
    }
    return true;
  };
  store.clearAll = function () {
    store.items = [];
    bump('items');
  };
  /* 隐私加密批量改写后统一落盘 + 标脏（js/priv.js 的存量迁移/改密重加密/关闭解密用，
   * 单次 bump 保持同步协议不变：一次脏标记一次推送） */
  store.persistPrivacy = function () { bump('items'); };

  /* ---------- 同步接入 ---------- */
  if (window.XJSync) {
    window.XJSync.register(SEC_CATS, {
      read: function () { return { ver: store.metaCats.ver, ts: store.metaCats.ts, data: store.cats }; },
      write: function (data, ts, ver) { adoptCats(data, ts, ver); },
      isDirty: function () { return store.metaCats.dirty === true; },
      setDirty: function (v) { store.metaCats.dirty = !!v; saveJSON(KEY_MC, store.metaCats); },
      isEmpty: function (d) { return !Array.isArray(d) || d.length === 0; },
      merge: function (remote) { return mergeCats(remote); }
    });
    window.XJSync.register(SEC_ROLES, {
      read: function () { return { ver: store.metaRoles.ver, ts: store.metaRoles.ts, data: store.roles }; },
      write: function (data, ts, ver) { adoptRoles(data, ts, ver); },
      isDirty: function () { return store.metaRoles.dirty === true; },
      setDirty: function (v) { store.metaRoles.dirty = !!v; saveJSON(KEY_MR, store.metaRoles); },
      isEmpty: function (d) { return !Array.isArray(d) || d.length === 0; },
      merge: function (remote) { return mergeRoles(remote); }
    });
    window.XJSync.register(SEC_ITEMS, {
      read: function () { return { ver: store.metaItems.ver, ts: store.metaItems.ts, data: store.items }; },
      write: function (data, ts, ver) { adoptItems(data, ts, ver); },
      isDirty: function () { return store.metaItems.dirty === true; },
      setDirty: function (v) { store.metaItems.dirty = !!v; saveJSON(KEY_MI, store.metaItems); },
      isEmpty: function (d) { return !Array.isArray(d) || d.length === 0; },
      merge: function (remote) { return mergeItems(remote); }
    });
  }

  store.load();
})();
