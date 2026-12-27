/* 家当管理 → 日历 到期事项桥接（v1.0）
 * 原理：家当管理与日历同处宿主小家庭，共享 localStorage；
 *   1) 把「未完成且有到期日」的家当对账写入 calendar-notes-v1，
 *      事项 id 固定为 blc-<家当id>，refId 固定为 bl:<家当id> —— 更新覆盖、删除撤销、幂等可重跑；
 *   2) 改写后把 calendar-meta-v1 标 dirty 并 XJSync.markDirty('cal.notes')，由宿主同步引擎推送；
 *   3) 独立运行（无宿主）时仅本地生效，等价旧「到期管家」的日历联动。
 * 注意：事项文本以家当名称为准（改名后强制覆盖）；在日历里勾选完成不会反向修改家当状态。
 */
window.BL = window.BL || {};

(function () {
  'use strict';

  var NOTES_KEY = 'calendar-notes-v1';
  var META_KEY = 'calendar-meta-v1';
  var REF_PREFIX = 'bl:';   // 家当生成事项的 refId 前缀
  var ID_PREFIX = 'blc-';   // 家当生成事项的固定 id 前缀

  function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ''); }
  function pad2(x) { x = String(x); return x.length < 2 ? '0' + x : x; }
  function genVer() {
    var n = new Date();
    return 'v' + n.getFullYear() + pad2(n.getMonth() + 1) + pad2(n.getDate()) +
      pad2(n.getHours()) + pad2(n.getMinutes()) + pad2(n.getSeconds()) +
      Math.random().toString(36).slice(2, 6);
  }

  function readNotes() {
    try {
      var o = JSON.parse(localStorage.getItem(NOTES_KEY));
      return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    } catch (e) { return {}; }
  }
  function writeNotes(data) {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(data)); } catch (e) { /* 配额满：忽略 */ }
  }
  function markCalDirty() {
    try {
      localStorage.setItem(META_KEY, JSON.stringify({ ver: genVer(), ts: Date.now(), dirty: true }));
    } catch (e) { /* 忽略 */ }
    if (window.XJSync) window.XJSync.markDirty('cal.notes');
  }

  // 上次对账签名：家当相关字段没变就跳过重活（避免每次渲染都全量解析日历数据）
  var lastSig = null;
  function signature(items) {
    return items.map(function (it) {
      return it.id + '|' + it.end + '|' + it.done + '|' + it.del + '|' + it.name;
    }).join('\n');
  }

  /* 全量对账：把家当到期条目映射为日历事项（幂等） */
  function sync(force) {
    var store = window.BL.store;
    if (!store) return;
    var items = (store.items || []).filter(function (it) {
      return !it.del && !it.done && isDate(it.end);
    });
    var sig = signature(items);
    if (!force && sig === lastSig) return;
    lastSig = sig;

    // 期望集合：date -> {refId -> entry}
    var want = {};
    items.forEach(function (it) {
      var ref = REF_PREFIX + it.id;
      if (!want[it.end]) want[it.end] = {};
      want[it.end][ref] = { id: ID_PREFIX + it.id, text: '📌 ' + it.name + ' 到期', refId: ref };
    });

    var notes = readNotes();
    var changed = false;
    var have = {}; // ref -> date（清理/挪窝后仍存在的家当事项）

    // 1) 清理失效与挪窝事项；在期望位置的事项强制刷新文本（改名同步）
    Object.keys(notes).forEach(function (ds) {
      var list = notes[ds];
      if (!Array.isArray(list)) return;
      var kept = list.filter(function (e) {
        if (!(e && typeof e.refId === 'string' && e.refId.indexOf(REF_PREFIX) === 0)) return true;
        var w = want[ds] && want[ds][e.refId];
        if (!w) return false; // 已删除/完成/改期：旧位置移除
        if (e.text !== w.text) { e.text = w.text; changed = true; } // 家当改名：覆盖
        have[e.refId] = ds;
        return true;
      });
      if (kept.length !== list.length) { changed = true; }
      if (kept.length) notes[ds] = kept; else delete notes[ds];
    });

    // 2) 补缺失事项
    Object.keys(want).forEach(function (ds) {
      Object.keys(want[ds]).forEach(function (ref) {
        if (have[ref] === ds) return;
        if (!notes[ds]) notes[ds] = [];
        notes[ds].push(want[ds][ref]);
        changed = true;
      });
    });

    if (changed) {
      writeNotes(notes);
      markCalDirty();
    }
  }

  window.BL.syncCalendar = function () { sync(false); };
  window.BL.syncCalendarForce = function () { sync(true); };
})();
