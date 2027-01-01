/* ===== 家当管理 belonging-mgr · 数据存储层 =====
 * localStorage 即时写兜底；宿主模式（window.XJ 存在，../../js/sync.js 提供 XJSync）
 * seq 分区协议同步三分区：bel.cats（分类）/ bel.items（家当记录）。
 * 角色：2026-12-28 起升级为宿主全局角色（../../js/roles.js 提供 XJRoles，sys.roles 分区），
 *   本模块只引用不存储/不管理；bel.roles 私有分区退役，旧数据由 roles.js 迁移并入全局。
 * 独立运行（直接打开模块页）为纯 localStorage，无服务器配置。
 * 设计文档：.doc/家当管理与迁移设计方案 → .doc/家当管理与健康中心设计方案.md 第 3.2 节。
 * 数据模型：
 *   cat   = { id, key, name, icon, color, sort, on:1, sys, quick, createdAt, updatedAt }
 *   item  = { id, catId, key(分类key 冗余，随分类改key修正), name, member(角色ID，全局角色), code, place,
 *             mode:'end'|'dur', start, durN, durUnit, end, remindDays,
 *             done, tags[], note, files[{id,relPath,name,size,mime,ts,up,note}],
 *             ext{account|cert|contract|medicine|ticket...}, qty, batch, balance, flows[],
 *             createdAt, updatedAt, deviceId, del, delTs, migrate }
 * 附件经宿主 XJFiles 统一文件服务，JSON 不存 Base64。
 * 迁移：首次打开把 ex_items_v1（到期管家）/ av_vault_v1+av_roles_v1（账号管家）
 *   只读复制为本模块数据（源数据不动，bl_migrated_v1 幂等标记）。
 * 删除：逻辑删除（del/delTs），合并时删除态胜出，防多端"复活"。
 * 分类（v1.7.0 墓碑 / v1.8.0 放开权限）：内置分类 sys=1 与自定义分类均可删除（sys 标记
 *   保留仅用于展示区分）；分类删除同为逻辑删除墓碑（del/delTs），unionDelWin 删除态胜出
 *   防多端复活；normCat 按 key 兜底修复内置标记（旧数据/导入丢失 sys 时自动归位，自定义
 *   key 恒为 'x'+随机 不会与内置 key 撞车）；ensureSysCats 在加载/同步/导入后补齐缺失的
 *   内置分类（catByKey 命中墓碑不补，已删内置分类不会被自动复活）。
 * 分类扩展字段（v1.7.0）：珠宝首饰 ext.jewelry = { weight 克重(g), price 单价(元) }，
 *   白名单校验随同步/导出透传。
 */
window.BL = window.BL || {};
window.BL.version = '1.8.1';

(function () {
  'use strict';

  var SEC_CATS = 'bel.cats', SEC_ITEMS = 'bel.items';
  var KEY_CATS = 'bl_cats_v1', KEY_ITEMS = 'bl_items_v1';
  var KEY_MC = 'bl_meta_cats_v1', KEY_MI = 'bl_meta_items_v1';
  var KEY_MIG = 'bl_migrated_v1', KEY_DEV = 'xj_device';

  /* ---------- 系统内置分类（sys=1 展示区分用；v1.8.0 起可停用可删除） ---------- */
  var SYS_CATS = [
    { key: 'cert',     name: '证件',        icon: '🪪', color: '#4C8DFF', quick: 1 },
    { key: 'contract', name: '合同',        icon: '📄', color: '#8A6CF0', quick: 1 },
    { key: 'invoice',  name: '发票',        icon: '🧾', color: '#E8A23D', quick: 0 },
    { key: 'ticket',   name: '票据',        icon: '🎫', color: '#D97BA6', quick: 0 },
    { key: 'policy',   name: '保单',        icon: '🛡️', color: '#3DAF8B', quick: 0 },
    { key: 'account',  name: '账号密码',    icon: '🔑', color: '#E86452', quick: 1 },
    { key: 'medicine', name: '药品',        icon: '💊', color: '#52B788', quick: 1 },
    { key: 'jewelry',  name: '珠宝首饰',    icon: '💎', color: '#C9A227', quick: 1 },
    { key: 'car',      name: '车辆资料',    icon: '🚗', color: '#5B8DEF', quick: 0 },
    { key: 'house',    name: '房产资料',    icon: '🏠', color: '#C4885B', quick: 0 },
    { key: 'pay',      name: '银行卡/支付', icon: '💳', color: '#E8B93D', quick: 0 },
    { key: 'other',    name: '其他',        icon: '📦', color: '#8A94A6', quick: 0 }
  ];
  /* 内置 key 集合：normCat 按此兜底修复 sys 标记（旧数据/导入丢失 sys 的内置分类自动归位；
   * 自定义分类 key 恒为 'x'+随机段，与内置 key 无撞车可能） */
  var SYS_KEYS = SYS_CATS.map(function (c) { return c.key; });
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
    // 随机段 1e12（≈base36 6-7 位）：多端同毫秒新建时旧 1e6 段碰撞概率偏高，id 撞车会被并集合并吞记录
    return (p || 'b') + Date.now().toString(36) + Math.floor(Math.random() * 1e12).toString(36);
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
      mime: String(f.mime || ''), ts: +f.ts || 0, up: f.up ? 1 : 0,
      /* v1.6.0 附件备注：可选字段，旧数据/旧备份缺失时归 ''，normFile 白名单需显式透传 */
      note: String(f.note || '').slice(0, 60)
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
    /* v1.7.0 珠宝首饰专属字段：weight 克重（克，3 位小数）、price 单价（元，2 位小数）；
     * 白名单透传 → 同步/导出备份自动携带，其他分类不产生该组字段 */
    if (ext.jewelry) o.jewelry = {
      weight: (ext.jewelry.weight === '' || ext.jewelry.weight == null) ? null : Math.max(0, Math.round((+ext.jewelry.weight || 0) * 1000) / 1000),
      price: (ext.jewelry.price === '' || ext.jewelry.price == null) ? null : Math.max(0, Math.round((+ext.jewelry.price || 0) * 100) / 100)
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
      /* v1.8.0 购买时间（通用字段，2027-01-01 需求二）：YYYY-MM-DD 或 ''（留空）；
       * 旧数据缺失归 '' 不破坏记录，白名单透传 → 同步/导入/导出自动携带 */
      buy: isDate(it.buy) ? it.buy : '',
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
    var key = String(c.key || '').replace(/[^a-z0-9]/gi, '').slice(0, 16) || 'other';
    return {
      id: String(c.id || ''),
      key: key,
      name: String(c.name || '').trim().slice(0, 12) || '分类',
      icon: String(c.icon || '📦').slice(0, 4),
      color: /^#[0-9a-fA-F]{6}$/.test(c.color || '') ? c.color : '#8A94A6',
      sort: Math.round(+c.sort || 99),
      on: c.on === 0 ? 0 : 1,
      /* sys 标记按 key 兜底——内置 key 丢失 sys（旧版本数据/导入备份/同步链路）时
       * 强制归位为内置；v1.8.0 起该标记仅用于展示区分（【内置】徽标），
       * 删除权限已放开；自定义 key 不在集合内不受影响 */
      sys: (c.sys || SYS_KEYS.indexOf(key) >= 0) ? 1 : 0,
      quick: c.quick ? 1 : 0,
      /* v1.7.0 分类逻辑删除墓碑：合并时删除态胜出（unionDelWin），防多端"复活" */
      del: c.del ? 1 : 0,
      delTs: +c.delTs || 0,
      createdAt: +c.createdAt || 0,
      updatedAt: +c.updatedAt || 0
    };
  }
  /* ---------- 主体 ---------- */
  var store = {
    cats: [], items: [],
    metaCats: emptyMeta(), metaItems: emptyMeta(),
    onChange: null, onQuota: null,
    SYS_CATS: SYS_CATS, PALETTE: PALETTE, ICONS: ICONS,
    todayStr: todayStr, addDuration: addDuration, diffDays: diffDays,
    genVer: genVer, newId: newId, deviceId: deviceId
  };
  window.BL.store = store;

  function persistCats() { saveJSON(KEY_CATS, store.cats); saveJSON(KEY_MC, store.metaCats); }
  function persistItems() { saveJSON(KEY_ITEMS, store.items); saveJSON(KEY_MI, store.metaItems); }

  function bump(which) {
    var meta = { ver: genVer(), ts: Date.now(), dirty: true };
    if (which === 'cats') { store.metaCats = meta; persistCats(); }
    else { store.metaItems = meta; persistItems(); }
    if (window.XJSync) {
      window.XJSync.markDirty(which === 'cats' ? SEC_CATS : SEC_ITEMS);
    }
    if (store.onChange) store.onChange();
  }

  function adoptCats(data, ts, ver) {
    store.cats = (Array.isArray(data) ? data : []).map(normCat).filter(function (r) { return r.id; });
    store.metaCats = { ver: ver || genVer(), ts: ts || 0, dirty: false };
    ensureSysCats(); // 远端缺内置分类（旧版本端推送）时本端补齐并回推
    persistCats(); refreshItemKeys();
    if (store.onChange) store.onChange();
  }
  function adoptItems(data, ts, ver) {
    store.items = (Array.isArray(data) ? data : []).map(normItem).filter(function (r) { return r.id; });
    store.metaItems = { ver: ver || genVer(), ts: ts || 0, dirty: false };
    persistItems();
    /* 同步汇聚点归一化（v1.6.0）：远端推来的名称/失效 id 引用落地即修复，
     * 修复产生变更会重新标脏，下轮把修正后的 id 推回，多端自动收敛 */
    if (store.normalizeMembers) store.normalizeMembers();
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

    var ri = loadJSON(KEY_ITEMS, []);
    store.items = (Array.isArray(ri) ? ri : []).map(normItem).filter(function (r) { return r.id; });
    var mi = loadJSON(KEY_MI, null);
    store.metaItems = (mi && typeof mi.ts === 'number') ? mi : emptyMeta();
    if (store.metaItems.dirty === undefined) store.metaItems.dirty = false;
    if (!store.metaItems.ver) { store.metaItems = { ver: genVer(), ts: Date.now(), dirty: store.items.length > 0 }; persistItems(); }
    /* v1.7.0 老数据自动补齐新增内置分类（如珠宝首饰）：有补充才标脏推送，多端收敛 */
    if (ensureSysCats()) bump('cats');
  };

  /* v1.7.0：补齐缺失的内置分类（按 key 判定，id 固定 'c-<key>' 多端合并天然收敛）。
   * 调用时机：load / adoptCats（远端旧版本推送缺内置分类时本端补齐并回推）/ importJSON。
   * 返回新增数量，0 表示无补充。
   * v1.8.0 注意：catByKey 含删除墓碑 → 用户已删的内置分类（墓碑在）不会被本函数复活，
   * 多端经墓碑 unionDelWin 收敛，删除意图跨端保持 */
  function ensureSysCats() {
    var added = 0;
    SYS_CATS.forEach(function (sc) {
      if (store.catByKey(sc.key)) return;
      var now = Date.now();
      store.cats.push(normCat({ id: 'c-' + sc.key, key: sc.key, name: sc.name, icon: sc.icon,
        color: sc.color, sort: store.cats.length + 1, on: 1, sys: 1, quick: sc.quick,
        createdAt: now, updatedAt: now }));
      added++;
    });
    return added;
  }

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
    /* v1.7.0：过滤已删除墓碑，所有表单/宫格/列表入口不出现已删分类 */
    return store.cats.filter(function (c) { return c.on && !c.del; }).sort(function (a, b) { return a.sort - b.sort || a.createdAt - b.createdAt; });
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
  /* v1.7.0 删除分类改为逻辑删除墓碑（del/delTs）：
   * 旧实现 splice 硬删，多端同步合并（unionById 并集）会把远端副本合并回来，
   * 分类十几秒内"复活"，表现为"自定义分类删不掉"。墓碑 + unionDelWin 删除态胜出
   * 后删除可跨端收敛；名下记录由前端先引导迁移（catMoveItems）再删。
   * v1.8.0 放开删除权限：内置分类（sys=1）与自定义分类均可删除（2027-01-01 需求二），
   * 多端收敛天然成立——内置分类 id 固定 'c-<key>'，墓碑同 id 合并 unionDelWin 删除态
   * 胜出；catByKey 命中墓碑 → ensureSysCats 不会把已删内置分类重新补回。 */
  store.catRemove = function (id) {
    var c = store.cat(id);
    if (!c) return false;
    if (store.catCount(id) > 0) return false; // 防御：前端应先迁移名下记录
    if (c.del) return true; // 幂等
    c.del = 1; c.delTs = Date.now(); c.updatedAt = Date.now();
    bump('cats');
    return true;
  };
  /* v1.7.0：删除分类前的记录迁移——src 分类下全部未删除记录改挂 dst 分类，
   * 冗余 key 同步修正（refreshItemKeys 语义）；返回迁移条数 */
  store.catMoveItems = function (srcId, dstId) {
    var dst = store.cat(dstId);
    if (!dst || dst.del || !dst.on || dstId === srcId) return 0;
    var n = 0;
    store.items.forEach(function (it) {
      if (it.del || it.catId !== srcId) return;
      it.catId = dstId;
      it.key = dst.key;
      it.updatedAt = Date.now();
      n++;
    });
    if (n) bump('items');
    return n;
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

  /* ---------- 角色（全局角色体系，2026-12-28 起） ---------- */
  // 药品为家庭共享数据：member 视为历史遗留，不参与角色体系（自动补片/占用检查均跳过）
  function isMedItem(it) { return (it.key || catKeyOf(it.catId)) === 'medicine'; }
  // 角色ID形态（r + base36 时间戳起头，≥7 位字母数字）：失效 id 引用不能当名称补片，
  // 否则会在全局角色表建出「rxxxxxx」垃圾角色（v1.6.0 修复）
  function isRoleIdShape(v) { return /^r[0-9a-z]{6,}$/i.test(v); }
  // 角色数据源 = XJRoles（全局，sys.roles 分区）；同步来的记录若挂着未知成员
  // （旧端名称引用/其他端新成员），按名称补片进全局角色，保证筛选与展示不缺项
  store.roleList = function () {
    store.items.forEach(function (it) {
      if (it.del || isMedItem(it)) return;
      var v = String(it.member || '').trim();
      if (!v || window.XJRoles.byId(v) || window.XJRoles.byName(v)) return;
      if (isRoleIdShape(v)) return; // 失效 id：保留原值进「未定义」，待 normalizeMembers/手动修复
      window.XJRoles.ensure(v);
    });
    return window.XJRoles.list(true);
  };
  store.roleAdd = function (name) { return window.XJRoles.add(name); };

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
  /* 附件上传成功后回写 up=1（v1.6.0）：只改文件标记不改 updatedAt（记录不跳位），
   * bump 产生新 ver 随同步分发，其他设备即可经 NAS 直链显示附件 */
  store.fileMarkUp = function (id, fid) {
    var it = store.item(id);
    if (!it) return;
    var hit = false;
    (it.files || []).forEach(function (f) { if (f.id === fid && !f.up) { f.up = 1; hit = true; } });
    if (!hit) return;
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
      var dl = store.daysLeft(it);
      // remindDays=0 表示不提前提醒，仅到期当天/已过期计入（2026-12-31 修复·复测 C2，与小组件同口径）
      if (it.remindDays > 0 ? dl <= it.remindDays : (it.remindDays === 0 ? dl <= 0 : dl <= 7)) n++;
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
      /* v1.6.0：角色关系直写 ID（ensure 按名查重/新建并返回 id），
       * 不再落角色名称字符串——名称引用是账号角色筛选为 0 的数据层根因 */
      var role = a.role && a.role !== '通用' ? (window.XJRoles.ensure(String(a.role).trim().slice(0, 20)) || '') : '';
      var it = normItem({
        id: a.id, catId: cat ? cat.id : '', key: 'account',
        name: a.title, member: role,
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

    // 账号管家自建角色并入全局（同名跳过；ensure 含停用按名称查重）
    (Array.isArray(srcRoles) ? srcRoles : []).forEach(function (name) {
      name = String(name || '').trim().slice(0, 20);
      if (name) window.XJRoles.ensure(name);
    });

    bump('items');
    store.normalizeMembers(); // 兜底：历史强制迁移重跑/异常名称引用一次归一（幂等）
    var info = { ts: now, exp: added.exp, av: added.av, cats: cats,
      src: { exp: Array.isArray(srcExp) ? srcExp.length : 0, av: Array.isArray(srcAv) ? srcAv.length : 0 } };
    try { localStorage.setItem(KEY_MIG, JSON.stringify(info)); } catch (e) { /* 忽略 */ }
    privacyFollowup(); // 加密启用时对刚迁移进来的明文账号密码立即补加密
    return { ok: true, info: info };
  };

  /* 加密联动（2026-12-31 体检）：迁移/导入的账号密码以明文入库；加密已启用且已解锁时
   * 立即批量补加密（BLP.migrateAll 幂等），锁定时补不了——加密面板有「存量迁移」入口可手动补 */
  function privacyFollowup() {
    var p = window.BLP;
    if (!p || !p.enabled || !p.enabled()) return;
    if (p.unlocked && p.unlocked()) p.migrateAll().catch(function () { /* 失败静默 */ });
  }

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
      sections: { cats: store.cats, roles: window.XJRoles.list(true), items: store.items }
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
      ensureSysCats(); // 备份缺内置分类（旧版本导出）时补齐
      bump('cats');
    }
    if (Array.isArray(sec.roles)) {
      window.XJRoles.merge(sec.roles); // 全局角色导入（id 并集 + 删除胜出，同名跳过）
    }
    if (Array.isArray(sec.items)) {
      store.items = mergeItems(sec.items);
      bump('items');
    }
    store.normalizeMembers(); // 导入完成后统一归一（角色导入/合并也可能补齐名称引用的解析目标）
    privacyFollowup(); // 加密启用时对刚导入的明文账号密码立即补加密
    return true;
  };
  store.clearAll = function () {
    store.items = [];
    bump('items');
  };
  /* 隐私加密批量改写后统一落盘 + 标脏（js/priv.js 的存量迁移/改密重加密/关闭解密用，
   * 单次 bump 保持同步协议不变：一次脏标记一次推送） */
  store.persistPrivacy = function () { bump('items'); };

  /* ---------- 同步接入（角色分区已上提全局 sys.roles，见 roles.js） ---------- */
  if (window.XJSync) {
    window.XJSync.register(SEC_CATS, {
      read: function () { return { ver: store.metaCats.ver, ts: store.metaCats.ts, data: store.cats }; },
      write: function (data, ts, ver) { adoptCats(data, ts, ver); },
      isDirty: function () { return store.metaCats.dirty === true; },
      setDirty: function (v) { store.metaCats.dirty = !!v; saveJSON(KEY_MC, store.metaCats); },
      isEmpty: function (d) { return !Array.isArray(d) || d.length === 0; },
      merge: function (remote) { return mergeCats(remote); }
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
  /* 角色引用归一化（v1.4.0 起，v1.6.0 强化，均幂等）：
   * ① 旧 id 引用改写：roles.js 同名归一改写角色 id 后，xj_roles_map_v1 记录
   *    {旧id: 保留id}，这里把 member 引用一次改写到现 id；
   * ② 名称→ID 归一：member 存角色「名称」的旧数据归一化为角色 ID；
   * ③ 已删除角色不再被 byId 短路（v1.6.0 修复）：指向已删除角色的引用若存在
   *    同名在用角色则改写，否则保留原值进「未定义」桶，数据不丢可手动改归属。
   * 调用时机：脚本加载 / 迁移后 / 同步 adoptItems / 导入 importJSON（全覆盖）。
   * 返回统计 {total, byMap, byName, kept} 供「我的·数据迁移」展示修复结果。 */
  store.normalizeMembers = function () {
    var stat = { total: 0, byMap: 0, byName: 0, kept: 0 };
    var changed = false;
    var lmap = window.XJRoles ? window.XJRoles.legacyMap() : {};
    store.items.forEach(function (it) {
      if (it.del || !it.member) return;
      stat.total++;
      if (lmap[it.member]) { it.member = lmap[it.member]; stat.byMap++; changed = true; }
      var cur = it.member;
      var r = window.XJRoles.byId(cur);
      if (r && !r.del) return;
      var hit = window.XJRoles.byName(cur);
      if (hit) { it.member = hit.id; stat.byName++; changed = true; return; }
      stat.kept++; // 无此 id（或已删除）且无同名角色：保留原值，「未定义」桶待修复
    });
    if (changed) { bump('items'); }
    store.lastNormStat = stat; // 「我的·数据迁移」展示修复结果与校验数量（需求 1.2.3）
    return stat;
  };
  store.normalizeMembers();
  // 全局角色被其他端/首页设置改动（改名/停用/删除/排序）→ 通知页面刷新
  if (window.XJRoles) {
    window.XJRoles.addListener(function () {
      if (store.onChange) store.onChange();
    });
  }
})();
