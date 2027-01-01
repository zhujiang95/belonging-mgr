/* ===== 家当管理 · 界面与交互 ===== */
/* 视图：到期（临期列表）/ 家当（分类宫格+全量列表+批量）/ 药箱（药品分类同源视图）/ 我的 */
(function () {
  'use strict';

  var S = window.BL.store;
  var F = window.XJFiles || null;
  var VERSION = window.BL.version;
  var hosted = !!window.XJ;

  /* ---------- 小工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtMoney(n) {
    n = +n || 0;
    return n % 1 === 0 ? String(n) : n.toFixed(2);
  }
  function daysText(left) {
    if (left === null) return '长期有效';
    if (left < 0) return '已过 ' + Math.abs(left) + ' 天';
    if (left === 0) return '今天到期';
    if (left <= 30) return '剩 ' + left + ' 天';
    if (left <= 365) return '剩 ' + Math.ceil(left / 30) + ' 个月';
    return '剩 ' + (left / 365).toFixed(1) + ' 年';
  }
  var toastTimer = null;
  /* 登录地址只允许 http(s)：esc 不校验协议，javascript: 等伪协议链接（可经同步来自其他设备）
   * 渲染成 <a> 后点击即执行脚本 → 非法协议只输出纯文本 */
  function safeUrlHtml(u) {
    u = String(u || '').trim();
    if (!/^https?:\/\//i.test(u)) return esc(u);
    return '<a href="' + esc(u) + '" target="_blank" rel="noopener" style="color:var(--primary)">' + esc(u) + '</a>';
  }

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }
  var modalCb = null;
  function confirmDo(title, msg, danger, cb) {
    $('modalTitle').textContent = title;
    $('modalMsg').textContent = msg;
    $('modalOk').className = danger ? 'danger' : 'primary';
    modalCb = cb;
    $('modalMask').classList.add('show');
  }
  function closeModal() { $('modalMask').classList.remove('show'); modalCb = null; }
  function openSheet(html) {
    $('sheetBody').innerHTML = html;
    $('sheetMask').classList.add('show');
    $('sheetBody').scrollTop = 0;
  }
  function closeSheet() { $('sheetMask').classList.remove('show'); }

  /* ---------- 剪贴板 / 密码生成器（自旧账号管家平移） ---------- */
  function copyText(txt, tip) {
    txt = String(txt == null ? '' : txt);
    if (!txt) { toast('内容为空'); return; }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast(tip || '已复制'); } catch (e) { toast('复制失败'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { toast(tip || '已复制'); }, fallback);
    } else fallback();
  }
  // 12 位随机密码：大小写/数字/符号每类至少 1，其余洗牌（与旧账号管家同规格，去掉易混字符）
  function genPassword() {
    var U = 'ABCDEFGHJKLMNPQRSTUVWXYZ', L = 'abcdefghijkmnpqrstuvwxyz', D = '23456789', S = '!@#$%&*?';
    var sets = [U, L, D, S];
    var out = sets.map(function (set) { return set[Math.floor(Math.random() * set.length)]; });
    var all = U + L + D + S;
    while (out.length < 12) out.push(all[Math.floor(Math.random() * all.length)]);
    for (var i = out.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return out.join('');
  }

  /* ======================================================================
   * 账号密码分类（旧账号管家 account-vault v1.3.1 UI 平移）
   * 数据仍存 bel.items + ext.account；「常用」标签 = 旧 fav 置顶。
   * 卡片：⭐置顶 + 名称 / 账号密码同行（密码默认 ●●●●●● 打码，眼睛单行显隐）/
   * 🔗网址 / 备注 / 操作行（显示·复制账号·复制密码·复制全部）；点卡片其余区域 = 编辑。
   * 成员筛选片（全部/成员/通用/＋新增成员）；「全部」视图按成员分组。
   * ====================================================================== */
  function hl(text, q) {
    text = String(text == null ? '' : text);
    if (!q) return esc(text);
    var lt = text.toLowerCase(), lq = q.toLowerCase(), out = '', i = 0, idx;
    while ((idx = lt.indexOf(lq, i)) >= 0) {
      out += esc(text.slice(i, idx)) + '<mark>' + esc(text.slice(idx, idx + q.length)) + '</mark>';
      i = idx + q.length;
    }
    return out + esc(text.slice(i));
  }
  // 账号归属成员：以 item.member 为准（通用角色体系），ext.account.role 为迁移副本不参与判断
  function accRoleOf(it) { return String(it.member || '').trim(); }
  /* v1.4.0 关联约定：member 存角色 ID，展示层解析名称；旧数据存名称的按名称兼容归一。
   * 解析不到（如被同步顶掉的角色 ID）→ 统一显示「未定义」，数据仍按原 ID 保留可修复 */
  function roleById(v) { var rs = S.roleList(); for (var i = 0; i < rs.length; i++) if (rs[i].id === v) return rs[i]; return null; }
  function roleByName(v) { var rs = S.roleList(); for (var i = 0; i < rs.length; i++) if (rs[i].name === v) return rs[i]; return null; }
  function roleNameOf(v) { if (!v) return ''; var r = roleById(v) || roleByName(v); return r ? r.name : '未定义'; }
  function roleKeyOf(v) { if (!v) return ''; var r = roleById(v) || roleByName(v); return r ? r.id : 'raw:' + v; }
  function isUndefKey(k) { return String(k).indexOf('raw:') === 0; }
  // 当前所选分类是否账号密码分类
  function inAccCat() {
    if (!state.cat) return false;
    var c = S.cat(state.cat);
    return !!(c && c.key === 'account');
  }
  function accToggleFav(it) {
    var on = !isFav(it);
    var tags = (it.tags || []).filter(function (t) { return t !== '常用'; });
    if (on) tags = ['常用'].concat(tags);
    S.itemUpdate(it.id, { tags: tags.slice(0, 6) });
  }
  // 账号搜索命中（名称/账号/网址）+ 待处理状态；与角色无关，构成片计数的稳定基数
  function accSearchOk(it, q) {
    if (state.status === 'todo' && it.done) return false;
    if (!q) return true;
    var a = (it.ext && it.ext.account) || {};
    var hay = (it.name + '\n' + (a.account || '') + '\n' + (a.url || '')).toLowerCase();
    return hay.indexOf(q) >= 0;
  }
  function accMatches(it, q) {
    /* v1.6.0 修复：与片计数同口径——member 经 roleKeyOf 解析（id/名称/失效值）后比较。
     * 旧逻辑拿 member 原值直接比角色 ID，名称遗留/失效 id 数据恒不匹配，
     * 且计数条基于已过滤列表 → 切角色后列表与计数全部归 0 */
    var m = accRoleOf(it), k = roleKeyOf(m);
    if (state.accRole === '__undef') { if (!m || !isUndefKey(k)) return false; }
    else if (state.accRole !== null && k !== state.accRole) return false;
    return accSearchOk(it, q);
  }
  // 取密码明文：密文且已解密过 → accPlain（对象或字符串）；未解密返回 null（卡片保持打码）
  function accPlainPw(it) {
    var pw = it.ext && it.ext.account ? it.ext.account.password : '';
    if (!pw) return '';
    if (!isEncStr(pw)) return pw;
    var v = accPlain[it.id];
    if (typeof v === 'string') return v;
    if (v && typeof v === 'object' && typeof v.password === 'string') return v.password;
    return null;
  }
  function accCardHtml(it, q) {
    var a = (it.ext && it.ext.account) || {};
    var vis = state.revealId === it.id;
    var pwShow = accPlainPw(it);
    var html = '<div class="acc-card" data-aid="' + esc(it.id) + '">';
    html += '<div class="ac-title-row">' +
      '<button class="fav-btn' + (isFav(it) ? '' : ' off') + '" data-accfav="' + esc(it.id) + '" title="收藏置顶">⭐</button>' +
      '<span class="ac-title">' + hl(it.name, q) + '</span></div>';
    // 账号+密码同行压缩：账号占余宽（超长省略），密码不超半排，明文时允许换行
    html += '<div class="ac-duo">' +
      '<span class="ac-cell acc"><i class="ac-label">账号</i>' +
      '<span class="ac-val' + (a.account ? '' : ' dim') + '">' +
      (a.account ? (isEncStr(a.account) ? (privUn() && accPlain[it.id] && accPlain[it.id].account ? esc(accPlain[it.id].account) : '🔒 已加密') : hl(a.account, q)) : '未填写') + '</span></span>' +
      '<span class="ac-cell pw' + (vis && pwShow ? ' open' : '') + '"><i class="ac-label">密码</i>' +
      '<span class="ac-val' + (!a.password ? ' dim' : (vis && pwShow ? '' : ' mask')) + '">' +
      (!a.password ? '未填写' : (vis && pwShow ? hl(pwShow, q) : (isEncStr(a.password) ? '🔒 已加密' : '●●●●●●'))) + '</span></span></div>';
    if (a.url) html += '<div class="ac-url">🔗 ' + esc(a.url) + '</div>';
    if (it.note) html += '<div class="ac-note">' + hl(it.note, q) + '</div>';
    if (a.account || a.password) {
      html += '<div class="act-row">';
      if (a.password) html += '<button class="act-btn' + (vis && pwShow ? ' on' : '') + '" data-acceye="' + esc(it.id) + '">' +
        (vis && pwShow ? '🙈 隐藏' : '👁 显示') + '</button>';
      if (a.account) html += '<button class="act-btn" data-acccopy="' + esc(it.id) + '" data-ct="acc">📋 复制账号</button>';
      if (a.password) html += '<button class="act-btn" data-acccopy="' + esc(it.id) + '" data-ct="pw">🔑 复制密码</button>';
      html += '<button class="act-btn" data-acccopy="' + esc(it.id) + '" data-ct="all">📑 复制全部</button>';
      html += '</div>';
    }
    html += '</div>';
    return html;
  }
  // 复制全部：名称/成员/账号/密码/网址/备注，逐行拼接（空项跳过），密码自动解密
  function accAllText(it) {
    var a = (it.ext && it.ext.account) || {};
    var lines = [];
    if (it.name) lines.push('名称：' + it.name);
    if (it.member) lines.push('成员：' + roleNameOf(it.member));
    if (a.account) lines.push('账号：' + a.account);
    if (a.password) {
      var pw = accPlainPw(it);
      if (pw === null) { toast('密码已加密，请先解锁再复制全部'); return null; }
      lines.push('密码：' + pw);
    }
    if (a.url) lines.push('网址：' + a.url);
    if (it.note) lines.push('备注：' + it.note);
    return lines.join('\n');
  }
  function accDoCopy(it, ct) {
    var a = (it.ext && it.ext.account) || {};
    if (ct === 'acc') {
      if (isEncStr(a.account)) {
        if (!privUn()) { toast('已加密，请先解锁'); return; }
        copyText(accPlain[it.id] && accPlain[it.id].account || '', '已复制');
        return;
      }
      copyText(a.account, '已复制');
      return;
    }
    if (ct === 'pw') {
      if (isEncStr(a.password)) {
        if (!privUn()) { toast('已加密，请先解锁'); return; }
        var pw = accPlainPw(it);
        if (pw === null) { P.decryptItem(it).then(function (vals) {
          if (!vals || vals.password === undefined) { toast('解密失败'); return; }
          accPlain[it.id] = vals; copyText(vals.password, '已复制');
        }); return; }
        copyText(pw, '已复制');
        return;
      }
      copyText(a.password, '已复制');
      return;
    }
    var all = accAllText(it);
    if (all !== null) copyText(all, '已复制全部信息');
  }
  function accDoEye(it) {
    var a = (it.ext && it.ext.account) || {};
    if (!a.password) return;
    if (isEncStr(a.password)) {
      if (!privUn()) { openUnlockSheet(); return; }
      if (accPlain[it.id] === undefined) { // 首次点眼睛才解密（一次解密暂存，隐藏即清除）
        P.decryptItem(it).then(function (vals) {
          accPlain[it.id] = vals || {};
          if (state.revealId === it.id) refresh();
        });
      }
    }
    // 单行明文：切换新行时自动打码旧行（revealId 单值；隐藏即清除暂存明文）
    if (state.revealId === it.id) { state.revealId = null; delete accPlain[it.id]; }
    else state.revealId = it.id;
    refresh();
  }
  /* 成员筛选片（账号分类专用；「全部」= null，「＋」新建成员，「通用」= 无归属）
   * 入参 base = 状态+搜索过滤后、角色过滤前的全集：片计数稳定，不随选中角色清零（v1.6.0） */
  var ACC_ADD_CHIP = '<button class="role-chip role-add" data-accaddrole="1">＋ 新增成员</button>';
  function accRoleBarHtml(base) {
    var roles = S.roleList().filter(function (r) { return r.on; });
    var chips = [{ v: null, n: '全部' }];
    roles.forEach(function (r) { chips.push({ v: r.id, n: r.name }); });
    var cntAll = 0, cntUni = 0, cntUndef = 0;
    base.forEach(function (it) {
      cntAll++;
      var m = accRoleOf(it);
      if (!m) { cntUni++; return; }
      if (isUndefKey(roleKeyOf(m))) cntUndef++;
    });
    var html = '<div class="role-bar" id="accRoleBar">';
    chips.forEach(function (c) {
      var cnt = c.v === null ? cntAll : base.filter(function (it) { return roleKeyOf(accRoleOf(it)) === c.v; }).length;
      html += '<button class="role-chip' + (state.accRole === c.v ? ' on' : '') +
        '" data-accrole="' + esc(c.v === null ? '__all' : c.v) + '">' + esc(c.n) + '<i>' + cnt + '</i></button>';
    });
    /* 通用（未分配）片常驻：即使 0 条也提供稳定入口（未分配数据可随时查看） */
    html += '<button class="role-chip' + (state.accRole === '' ? ' on' : '') +
      '" data-accrole="">通用<i>' + cntUni + '</i></button>';
    if (cntUndef) html += '<button class="role-chip' + (state.accRole === '__undef' ? ' on' : '') +
      '" data-accrole="__undef">未定义<i>' + cntUndef + '</i></button>';
    html += ACC_ADD_CHIP + '</div>';
    return html;
  }
  function accListHtml() {
    var q = state.search.trim().toLowerCase();
    var base = S.live().filter(function (it) { return it.key === 'account'; }).filter(function (it) { return accSearchOk(it, q); });
    var list = base.filter(function (it) { return accMatches(it, q); });
    var html = accRoleBarHtml(base);
    if (!list.length) {
      html += '<div class="empty-tip"><div class="empty-art">🔐</div>' +
        (S.live().some(function (it) { return it.key === 'account'; })
          ? '没有符合条件的账号记录'
          : '还没有账号记录<br>点右下角「＋ 添加」开始') + '</div>';
      return html;
    }
    list.sort(function (a, b) {
      if (isFav(a) !== isFav(b)) return isFav(a) ? -1 : 1; // 常用置顶
      return b.updatedAt - a.updatedAt;
    });
    if (state.accRole === null) {
      // 「全部」视图：按成员分组（启用成员 → 通用兜底 → 未定义兜底）
      var groups = S.roleList().filter(function (r) { return r.on; }).map(function (r) { return { key: r.id, label: r.name }; });
      groups.push({ key: '', label: '通用' });
      groups.push({ key: '__undef', label: '未定义' });
      groups.forEach(function (g) {
        var sub = list.filter(function (it) {
          var m = accRoleOf(it);
          if (g.key === '__undef') return !!m && isUndefKey(roleKeyOf(m));
          return roleKeyOf(m) === g.key;
        });
        if (!sub.length) return;
        html += '<div class="group-h"><span>' + esc(g.label) + '</span><i>' + sub.length + '</i></div>';
        sub.forEach(function (it) { html += accCardHtml(it, q); });
      });
    } else {
      list.forEach(function (it) { html += accCardHtml(it, q); });
    }
    return html;
  }
  /* 新增成员弹层（账号筛选片「＋」，与旧账号管家同款） */
  function openAccRoleSheet() {
    openSheet(
      '<div class="f-row"><label class="f-label">新增成员</label>' +
      '<input id="ar_name" maxlength="10" placeholder="比如：我、老婆、儿子、爸爸（10 字以内）"></div>' +
      '<div class="sheet-actions"><button class="btn" id="ar_cancel">取消</button>' +
      '<button class="btn primary" id="ar_save">保存</button></div>'
    );
    $('ar_cancel').addEventListener('click', closeSheet);
    $('ar_save').addEventListener('click', function () {
      var name = $('ar_name').value.trim();
      if (!name) { toast('请输入成员名称'); return; }
      var nid = S.roleAdd(name);
      if (!nid) { toast('该成员已存在'); return; }
      closeSheet();
      state.accRole = nid; // 保存后自动切到新成员筛选（按 ID 关联）
      refresh();
      toast('已新增成员「' + name + '」');
    });
    setTimeout(function () { var el = $('ar_name'); if (el) el.focus(); }, 60);
  }
  /* 表单保存前的加密写路径（账号表单用；与通用表单 openForm 同一套规则） */
  function accSubmitPatch(patch, done) {
    if (privOn() && patch.ext && patch.ext.account) {
      var SF = P.SENSITIVE_FIELDS;
      if (!privUn()) {
        var orig = state.editId && S.item(state.editId) ? (S.item(state.editId).ext.account || {}) : {};
        for (var si = 0; si < SF.length; si++) {
          var fName = SF[si], fVal = patch.ext.account[fName], oVal = orig[fName];
          if (fVal && !isEncStr(fVal)) { toast('已锁定：请先解锁再录入敏感内容'); return; }
          if (!fVal && isEncStr(oVal)) patch.ext.account[fName] = oVal; // 未改动：保留原密文
        }
      }
      $('af_save').disabled = true;
      P.encryptPatch(patch).then(function (enc) { done(enc); }).catch(function () {
        $('af_save').disabled = false;
        toast('加密失败，未保存');
      });
      return;
    }
    done(patch);
  }
  /* 账号新增/编辑表单（旧账号管家 sheetForm 平移；字段顺序与层级一致） */
  function openAccountForm(id) {
    state.editId = id || null;
    var it = id ? S.item(id) : null;
    var a = (it && it.ext && it.ext.account) || {};
    var roles = S.roleList().filter(function (r) { return r.on; });
    var ae = isEncStr(a.account), pe = isEncStr(a.password), he = isEncStr(a.hint), fe = isEncStr(a.mfa);
    var lockPh = '🔒 已加密（解锁后可编辑）';
    var html = '<div class="f-row"><label class="f-label">名称 *</label>' +
      '<input id="af_title" value="' + esc(it ? it.name : '') + '" maxlength="60" placeholder="例如：宽带账号、路由器后台"></div>';
    html += '<div class="f-row"><label class="f-label">所属成员</label><select id="af_role"><option value="">通用</option>' +
      roles.map(function (r) { return '<option value="' + esc(r.id) + '"' + (it && it.member && roleKeyOf(it.member) === r.id ? ' selected' : '') + '>' + esc(r.name) + '</option>'; }).join('') +
      '</select></div>';
    html += '<div class="f-row"><label class="f-label">账号 / 手机号 / 邮箱</label>' +
      '<input id="af_acct" maxlength="60" autocomplete="off" value="' + (ae ? '' : esc(a.account || '')) + '"' + (ae ? ' placeholder="' + lockPh + '"' : '') + '></div>';
    html += '<div class="f-row"><div class="f-label-row"><label class="f-label">密码</label>' +
      '<button type="button" id="af_gen" class="gen-btn">🎲 生成密码</button></div>' +
      '<div class="pw-wrap"><input id="af_pw" type="password" maxlength="60" autocomplete="new-password" value="' + (pe ? '' : esc(a.password || '')) + '"' + (pe ? ' placeholder="' + lockPh + '"' : '') + '>' +
      '<button type="button" class="pw-eye" id="af_eye" title="显示/隐藏">👁</button></div></div>';
    html += '<div class="f-row"><label class="f-label">网址（可选）</label>' +
      '<input id="af_url" maxlength="120" inputmode="url" placeholder="https://" value="' + esc(a.url || '') + '"></div>';
    html += '<div class="f-row"><label class="f-label">密码提示（可选）</label>' +
      '<input id="af_hint" maxlength="60" value="' + (he ? '' : esc(a.hint || '')) + '"' + (he ? ' placeholder="' + lockPh + '"' : '') + '></div>';
    html += '<div class="f-row"><label class="f-label">二次验证方式（可选）</label>' +
      '<input id="af_mfa" maxlength="40" placeholder="' + (fe ? lockPh : '如：手机验证码 / Authenticator') + '" value="' + (fe ? '' : esc(a.mfa || '')) + '"></div>';
    html += '<div class="f-row"><label class="f-label">备注（可选）</label>' +
      '<textarea id="af_note" maxlength="500" placeholder="办理渠道、续费日期、客服电话…">' + esc(it ? it.note : '') + '</textarea></div>';
    html += '<div class="sheet-actions">' +
      (it ? '<button class="btn danger" id="af_del">删除</button>' : '') +
      '<button class="btn primary" id="af_save">' + (it ? '保存' : '添加') + '</button></div>';
    openSheet(html);

    var pwShown = false;
    $('af_eye').addEventListener('click', function () {
      pwShown = !pwShown;
      $('af_pw').setAttribute('type', pwShown ? 'text' : 'password');
      this.textContent = pwShown ? '🙈' : '👁';
    });
    $('af_gen').addEventListener('click', function () {
      pwShown = true;
      $('af_pw').setAttribute('type', 'text');
      $('af_eye').textContent = '🙈';
      $('af_pw').value = genPassword();
      toast('已生成 12 位密码');
    });
    /* 已解锁 → 密文字段解密回填表单 */
    if (it && privUn() && itemHasEnc(it)) {
      P.decryptItem(it).then(function (vals) {
        if (!vals) return;
        if (vals.account !== undefined && $('af_acct')) $('af_acct').value = vals.account;
        if (vals.password !== undefined && $('af_pw')) $('af_pw').value = vals.password;
        if (vals.hint !== undefined && $('af_hint')) $('af_hint').value = vals.hint;
        if (vals.mfa !== undefined && $('af_mfa')) $('af_mfa').value = vals.mfa;
      });
    }
    if (it) {
      $('af_del').addEventListener('click', function () {
        confirmDo('删除账号', '将删除「' + it.name + '」并同步到其他设备，确定？', true, function () {
          if (state.revealId === it.id) { state.revealId = null; delete accPlain[it.id]; }
          S.itemRemove(it.id);
          closeSheet();
          toast('已删除');
        });
      });
    }
    $('af_save').addEventListener('click', function () {
      var title = $('af_title').value.trim();
      if (!title) { toast('请输入名称'); return; }
      var member = $('af_role').value;
      /* ext 整体替换前保留其他子对象；relatedId 未在表单出现 → 原值保留 */
      var extNew = {};
      if (it && it.ext) for (var ek in it.ext) extNew[ek] = it.ext[ek];
      extNew.account = {
        account: $('af_acct').value.trim(),
        password: $('af_pw').value,
        url: $('af_url').value.trim(),
        role: member,
        hint: $('af_hint').value.trim(),
        mfa: $('af_mfa').value.trim(),
        relatedId: a.relatedId || ''
      };
      var patch = {
        name: title,
        member: member,
        note: $('af_note').value.trim(),
        ext: extNew
      };
      accSubmitPatch(patch, function (pp) {
        if (state.editId) S.itemUpdate(state.editId, pp);
        else S.itemAdd(pp);
        closeSheet();
        toast(state.editId ? '已保存' : '已添加');
      });
    });
    setTimeout(function () { var el = $('af_title'); if (el) el.focus(); }, 60);
  }

  /* ---------- 隐私加密（核心在 js/priv.js，暴露 window.BLP） ----------
   * 敏感字段 = 「账号密码」分类记录的 ext.account.{account,password,hint,mfa}。
   * 启用加密后：store/同步/备份里都是 'enc:v1:' 密文；未解锁时界面显示 🔒 已加密。
   * 搜索匹配不到已加密字段是预期行为（弹层文案已说明）。 */
  var P = window.BLP || null;
  function privAvail() { return !!(P && P.available && P.available()); }
  function privOn() { return !!(P && P.enabled && P.enabled()); }
  function privUn() { return !!(P && P.unlocked && P.unlocked()); }
  function isEncStr(v) { return typeof v === 'string' && v.indexOf('enc:v1:') === 0; }
  function itemHasEnc(it) {
    return !!(P && P.isEnc && P.isSensitiveItem && P.isSensitiveItem(it) &&
      P.SENSITIVE_FIELDS.some(function (f) { return isEncStr(it.ext.account[f]); }));
  }

  /* ---------- 全局状态 ---------- */
  var state = {
    tab: 'due',
    cat: '', member: '', status: 'todo', search: '', searchOpen: false,
    sort: 'due',            // due=到期优先 updated=最近更新 name=名称
    batch: false, selected: {},
    detailId: '', editId: null, mgCatId: null, editRoleId: null,
    /* 账号密码分类（旧账号管家 UI 平移）：accRole null=全部 / ''=通用 / 成员名；
     * revealId 单值打码行；accPlain 暂存已解密明文（隐藏即清除） */
    accRole: null, revealId: null
  };
  var accPlain = {};
  var SORTS = [['due', '到期优先'], ['updated', '最近更新'], ['name', '名称']];

  /* ---------- 顶部栏 ---------- */
  function renderHeader() {
    var badge = S.badgeCount();
    var n = S.live().length;
    var sub;
    if (!n) sub = '证件合同账号药品，一处打理';
    else if (badge > 0) sub = n + ' 项家当 · ' + badge + ' 项需要处理';
    else sub = n + ' 项家当 · 暂无临期';
    $('hdrSub').textContent = sub;
    $('btnHome').style.display = hosted ? '' : 'none';
    $('searchRow').style.display = state.searchOpen ? '' : 'none';
    $('fabCol').style.display = state.batch ? 'none' : '';
    $('batchBar').classList.toggle('hidden', !state.batch);
    if (state.searchOpen) $('searchInput').focus();
    /* 隐私加密：已启用且本会话未解锁 → 顶部横幅提示（点击解锁） */
    $('privBanner').classList.toggle('hidden', !(privOn() && privAvail() && !privUn()));
  }

  /* ---------- 通用列表渲染 ---------- */
  function matches(it) {
    if (state.cat && it.catId !== state.cat) return false;
    if (state.member === '__undef') {
      // 「未定义」片只决定成员维度，不得绕过状态/搜索等其他条件（原实现提前 return 放进了已处理记录）
      if (!(it.member && isUndefKey(roleKeyOf(it.member)))) return false;
    } else if (state.member && roleKeyOf(it.member) !== state.member) {
      return false;
    }
    if (state.status === 'todo' && it.done) return false;
    if (state.status === 'done' && !it.done) return false;
    if (state.search) {
      var q = state.search.toLowerCase();
      var ext = it.ext || {};
      var hay = (it.name + ' ' + (it.note || '') + ' ' + (it.code || '') + ' ' + (it.batch || '') +
        ' ' + (it.place || '') + ' ' + it.tags.join(' ') +
        (ext.account ? ' ' + ext.account.account + ' ' + ext.account.url : '') +
        /* v1.7.0 珠宝首饰：克重/单价纳入搜索 */
        (ext.jewelry && (ext.jewelry.weight !== null || ext.jewelry.price !== null)
          ? ' ' + (ext.jewelry.weight === null ? '' : ext.jewelry.weight) + ' ' + (ext.jewelry.price === null ? '' : ext.jewelry.price)
          : '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }
  // 药箱过滤：与 matches 相同但不看成员（药品为家庭共享数据，不再按角色区分）
  function matchesMeds(it) {
    if (state.status === 'todo' && it.done) return false;
    if (state.search) {
      var q = state.search.toLowerCase();
      var ext = it.ext || {};
      var hay = (it.name + ' ' + (it.note || '') + ' ' + (it.code || '') + ' ' + (it.batch || '') +
        ' ' + (it.place || '') + ' ' + it.tags.join(' ') +
        (ext.medicine ? ' ' + ext.medicine.spec + ' ' + ext.medicine.usage : '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }
  function sortList(list) {
    if (state.sort === 'updated') return favFirst(list.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt; }));
    if (state.sort === 'name') return favFirst(list.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }));
    return favFirst(S.sorted().filter(function (x) { return list.indexOf(x) >= 0; }));
  }
  function catOf(it) { return S.cat(it.catId); }
  // 「常用」标签 = 旧账号管家 fav 平移（迁移时写入 tags['常用']），列表置顶恢复旧排序习惯
  function isFav(it) { return !!(it.tags && it.tags.indexOf('常用') >= 0); }
  function favFirst(arr) {
    return arr.slice().sort(function (a, b) { return (isFav(b) ? 1 : 0) - (isFav(a) ? 1 : 0); });
  }
  function daysClass(it) {
    if (it.done) return 'done';
    if (!it.end) return 'forever';
    var st = S.status(it);
    return st === 'expired' ? 'over' : st === 's7' ? 's7' : st === 's30' ? 's30' : 'ok';
  }
  function itemTags(it) {
    var tags = [];
    var c = catOf(it);
    if (c) tags.push('<span class="it-cat" style="background:' + c.color + '22;color:' + c.color + '">' + esc(c.name) + '</span>');
    if (it.member && it.key !== 'medicine') tags.push('<span class="it-tag">' + esc(roleNameOf(it.member)) + '</span>'); // 药品家庭共享，不再展示成员
    if (it.balance !== null) tags.push('<span class="it-tag balance">余额 ¥' + fmtMoney(it.balance) + '</span>');
    if (it.qty !== null) tags.push('<span class="it-tag">数量 ' + it.qty + '</span>');
    if (it.batch) tags.push('<span class="it-tag">批号 ' + esc(it.batch) + '</span>');
    /* v1.8.0 购买时间：列表卡片标签展示 */
    if (it.buy) tags.push('<span class="it-tag">🛒 购于 ' + esc(it.buy) + '</span>');
    if (it.files && it.files.length) tags.push('<span class="it-tag">📎 ' + it.files.length + '</span>');
    if (it.ext && it.ext.medicine && it.ext.medicine.stock !== null) tags.push('<span class="it-tag">库存 ' + it.ext.medicine.stock + '</span>');
    /* v1.7.0 珠宝首饰：列表卡片展示克重标签 */
    if (it.ext && it.ext.jewelry && it.ext.jewelry.weight !== null) tags.push('<span class="it-tag">💎 ' + it.ext.jewelry.weight + 'g</span>');
    it.tags.forEach(function (t) { tags.push('<span class="it-tag">' + esc(t) + '</span>'); });
    if (it.note) tags.push('<span class="it-tag">' + esc(it.note.length > 14 ? it.note.slice(0, 14) + '…' : it.note) + '</span>');
    return tags;
  }
  function cardHTML(it) {
    var c = catOf(it);
    var cls = daysClass(it);
    var left = S.daysLeft(it);
    return '<div class="item-card' + (it.done ? ' is-done' : '') + (state.selected[it.id] ? ' selected' : '') + '" data-id="' + it.id + '">' +
      '<div class="it-top">' +
      '<span class="it-icon">' + (c ? c.icon : '📦') + '</span>' +
      '<div class="it-main"><div class="it-name">' + (isFav(it) ? '<span style="color:#E8B93D">★</span> ' : '') + esc(it.name) + '</div>' +
      '<div class="it-sub">' + (it.end ? '到期 ' + it.end : '长期有效') + (it.place ? ' · ' + esc(it.place) : '') + '</div></div>' +
      '<div class="it-right"><div class="it-days ' + cls + '">' +
      (it.done ? '已处理' : it.end ? daysText(left) : '长期') + '</div>' +
      '<div class="it-end">' + (!it.done && left !== null && left < 0 ? '请尽快处理' : '&nbsp;') + '</div></div>' +
      '</div>' +
      (state.batch ? '<span class="batch-check">' + (state.selected[it.id] ? '✓' : '') + '</span>' : '') +
      (itemTags(it).length ? '<div class="it-extra">' + itemTags(it).join('') + '</div>' : '') +
      '</div>';
  }

  /* ---------- 到期视图 ---------- */
  function renderDue() {
    var wrap = $('dueWrap');
    var st = S.stats();
    var html =
      '<div class="stat-line">' +
      '<div class="stat-box over"><b>' + st.over + '</b><span>已过期</span></div>' +
      '<div class="stat-box s7"><b>' + st.s7 + '</b><span>7天内</span></div>' +
      '<div class="stat-box s30"><b>' + st.s30 + '</b><span>30天内</span></div>' +
      '<div class="stat-box all"><b>' + st.all + '</b><span>全部家当</span></div>' +
      '</div>' +
      '<div class="filter-chips status" id="dueStatus">' +
      [['todo', '待处理'], ['all', '全部'], ['done', '已处理']].map(function (p) {
        return '<button data-s="' + p[0] + '" class="' + (state.status === p[0] ? 'on' : '') + '">' + p[1] + '</button>';
      }).join('') + '</div>' +
      memberChips();
    var list = sortList(S.sorted().filter(matches));
    if (!list.length) {
      html += '<div class="empty-tip"><div class="empty-art">🗄️</div>' +
        (S.live().length ? '没有符合条件的家当' : '还没有家当记录<br>点右下角「+ 添加」登记第一件') + '</div>';
    } else {
      html += list.map(cardHTML).join('');
    }
    wrap.innerHTML = html;
  }
  function memberChips() {
    var roles = S.roleList().filter(function (r) { return r.on; });
    var html = '<div class="filter-chips" id="memberChips">' +
      '<button data-m="" class="' + (state.member === '' ? 'on' : '') + '">全部成员</button>';
    roles.forEach(function (r) {
      html += '<button data-m="' + esc(r.id) + '" class="' + (state.member === r.id ? 'on' : '') + '">' + esc(r.name) + '</button>';
    });
    var cntUndef = S.live().filter(function (it) { return it.member && it.key !== 'medicine' && isUndefKey(roleKeyOf(it.member)); }).length;
    if (cntUndef) html += '<button data-m="__undef" class="' + (state.member === '__undef' ? 'on' : '') + '">未定义<i>' + cntUndef + '</i></button>';
    return html + '</div>';
  }

  /* ---------- 家当视图 ---------- */
  function renderAll() {
    var wrap = $('allWrap');
    var quick = S.quickCats();
    var cats = S.activeCats();
    var cc = S.catCounts();
    var html = '';
    if (quick.length && !state.cat && !state.batch) {
      html += '<div class="sec-title">快捷入口（长按想置顶的分类，可在「我的·分类管理」里设置）</div>' +
        '<div class="quick-grid">' + quick.map(function (c) {
          return '<button class="quick-item" data-c="' + c.id + '"><span class="q-n">' + (cc[c.id] || 0) + '</span>' +
            '<span class="q-ic">' + c.icon + '</span><span class="q-name">' + esc(c.name) + '</span></button>';
        }).join('') + '</div>';
    }
    if (!state.cat) {
      html += '<div class="sec-title">全部分类</div>' +
        '<div class="cat-grid">' + cats.map(function (c) {
          return '<button class="cat-item' + (c.on ? '' : ' off') + '" data-c="' + c.id + '">' +
            '<span class="c-dot" style="background:' + c.color + '"></span>' +
            '<span class="c-ic">' + c.icon + '</span>' +
            '<span class="c-name">' + esc(c.name) + '</span>' +
            '<span class="c-n">' + (cc[c.id] || 0) + ' 项</span></button>';
        }).join('') + '</div>';
    } else if (inAccCat()) {
      /* 账号密码分类：还原旧账号管家列表（成员筛选片 + 打码卡片），批量/排序/成员条不出现 */
      if (state.batch) { state.batch = false; state.selected = {}; renderHeader(); }
      var ca = S.cat(state.cat);
      html += '<div class="filter-chips"><button data-back="1" class="on">‹ ' + (ca ? esc(ca.name) : '') + '（返回全部）</button></div>' + accListHtml();
      wrap.innerHTML = html;
      return;
    } else {
      var c = S.cat(state.cat);
      html += '<div class="filter-chips"><button data-back="1" class="on">‹ ' + (c ? esc(c.name) : '') + '（返回全部）</button></div>';
    }
    var isMedCat = state.cat && (function () { var cm = S.cat(state.cat); return !!(cm && cm.key === 'medicine'); })();
    html += '<div class="filter-chips status" style="margin-top:10px">' +
      '<button data-sort="1">↕ ' + (SORTS.filter(function (p) { return p[0] === state.sort; })[0] || [''])[1] + '</button>' +
      '<button data-batch="1" class="' + (state.batch ? 'on' : '') + '">☑ 批量</button>' +
      '</div>' + (isMedCat ? '' : memberChips()); // 药品家庭共享，不再按成员筛选
    var list = sortList(S.live().filter(isMedCat ? matchesMeds : matches));
    if (!list.length) {
      html += '<div class="empty-tip"><div class="empty-art">📦</div>' +
        (S.live().length ? '没有符合条件的家当' : '还没有家当记录<br>点右下角「+ 添加」登记第一件') + '</div>';
    } else {
      html += list.map(cardHTML).join('');
    }
    wrap.innerHTML = html;
  }

  /* ---------- 药箱视图（药品分类同源；家庭共享数据，不再按成员区分） ---------- */
  function renderMeds() {
    var wrap = $('medsWrap');
    var meds = S.meds().filter(matchesMeds);
    var html = '';
    var out = 0, soon = 0;
    S.meds().forEach(function (m) {
      var left = S.daysLeft(m);
      if (!m.done && left !== null && left < 0) out++;
      var stock = m.ext && m.ext.medicine ? m.ext.medicine.stock : null;
      if (stock !== null && stock <= 0) soon++;
    });
    html += '<div class="stat-line">' +
      '<div class="stat-box all"><b>' + S.meds().length + '</b><span>药品总数</span></div>' +
      '<div class="stat-box over"><b>' + out + '</b><span>已过期</span></div>' +
      '<div class="stat-box s7"><b>' + soon + '</b><span>库存为空</span></div>' +
      '<div class="stat-box s30"><b>' + S.meds().filter(function (m) { return !m.done; }).length + '</b><span>在管</span></div>' +
      '</div>';
    if (!meds.length) {
      html += '<div class="empty-tip"><div class="empty-art">💊</div>药箱是空的<br>添加家当时选「药品」分类即可入库</div>';
    } else {
      html += meds.map(function (m) {
        var med = (m.ext && m.ext.medicine) || {};
        var stock = med.stock === null || med.stock === undefined ? '-' : med.stock;
        var left = S.daysLeft(m);
        var cls = daysClass(m);
        return '<div class="item-card med-card' + (m.done ? ' is-done' : '') + '" data-id="' + m.id + '">' +
          '<div class="it-top">' +
          '<span class="it-icon">💊</span>' +
          '<div class="it-main"><div class="it-name">' + esc(m.name) + '</div>' +
          '<div class="it-sub">' + (med.spec ? esc(med.spec) + ' · ' : '') + (m.end ? '保质期至 ' + m.end : '未设保质期') + '</div></div>' +
          '<div class="it-right"><div class="it-days ' + cls + '">' + (m.end ? daysText(left) : '—') + '</div></div>' +
          '</div>' +
          (med.usage ? '<div class="it-sub" style="margin-top:6px">用法：' + esc(med.usage) + (med.cycle ? ' · ' + esc(med.cycle) : '') + '</div>' : '') +
          '<div class="med-stock"><span class="ms-label">库存</span>' +
          '<button class="ms-btn" data-medminus="' + m.id + '">−</button>' +
          '<span class="ms-num' + (stock === 0 ? ' zero' : '') + '">' + stock + '</span>' +
          '<button class="ms-btn" data-medplus="' + m.id + '">＋</button>' +
          (isFav(m) ? '<span class="it-tag" style="margin-left:auto">⭐ 常用</span>' : '') +
          '</div></div>';
      }).join('');
    }
    wrap.innerHTML = html;
  }

  /* ---------- 我的视图 ---------- */
  function renderMe() {
    var wrap = $('meWrap');
    /* v1.7.0：过滤已删除墓碑分类（del 分类不再展示）；标识区分内置/自定义 */
    var cats = S.cats.filter(function (c) { return !c.del; }).sort(function (a, b) { return a.sort - b.sort || a.createdAt - b.createdAt; });
    var cc = S.catCounts();
    var roles = S.roleList();
    var mig = S.migrationInfo();
    var html = '<div class="me-card"><div class="me-title">分类管理（内置/自定义分类均可删除，有数据先迁移）</div>';
    cats.forEach(function (c) {
      html += '<div class="mg-row" data-catrow="' + c.id + '">' +
        '<span class="mg-ic" style="background:' + c.color + '22">' + c.icon + '</span>' +
        '<div class="mg-main"><div class="mg-name">' + esc(c.name) +
        (c.sys ? ' <span class="m-sub">【内置】</span>' : ' <span class="m-sub">【自定义】</span>') +
        (c.quick ? ' <span class="m-sub">· 快捷</span>' : '') + (c.on ? '' : ' <span class="m-sub">· 已停用</span>') + '</div>' +
        '<div class="mg-sub">' + (cc[c.id] || 0) + ' 项' + (c.sys ? ' · 内置' : '') + '</div></div>' +
        '<div class="mg-ops">' +
        '<button data-catup="' + c.id + '" title="上移">↑</button>' +
        '<button data-catdown="' + c.id + '" title="下移">↓</button>' +
        '<button data-catedit="' + c.id + '">✎</button>' +
        '<button data-catdel="' + c.id + '" class="off-op">✕</button>' +
        '</div></div>';
    });
    html += '<div class="me-row" id="opAddCat"><span class="m-ic">➕</span><span class="m-name">新增分类</span><span class="m-arrow">›</span></div></div>';

    html += '<div class="me-card"><div class="me-title">成员 / 角色（全局成员，账号、证件等家当的归属）</div>';
    roles.forEach(function (r) {
      html += '<div class="mg-row">' +
        '<span class="mg-ic">👤</span>' +
        '<div class="mg-main"><div class="mg-name">' + esc(r.name) + (r.on ? '' : ' <span class="m-sub">· 已停用</span>') + '</div></div>' +
        '</div>';
    });
    html += '<div class="me-note">成员已升级为全局角色：在<b>首页 → 设置 → 角色管理</b>中新增、改名、停用与排序，所有模块同步生效；账号页筛选片的「＋新增成员」仍可快捷添加。</div></div>';

    html += '<div class="me-card"><div class="me-title">数据迁移（到期管家 / 账号管家 → 家当管理）</div>';
    if (mig) {
      html += '<div class="mig-summary">' + new Date(mig.ts).toLocaleString() + ' 迁移：到期管家 ' + mig.exp + ' 条，账号管家 ' + mig.av + ' 条。<br>原模块数据保留未动，可重复迁移（同 ID 自动跳过）。</div>' +
        '<div class="me-row" id="opMigrate"><span class="m-ic">🔄</span><span class="m-name">重新执行迁移（合并新增）</span><span class="m-arrow">›</span></div>';
    } else {
      html += '<div class="me-row" id="opMigrate"><span class="m-ic">📥</span><span class="m-name">立即迁移旧模块数据</span><span class="m-arrow">›</span></div>';
    }
    /* v1.6.0：角色引用修复结果与校验数量（需求：历史数据兼容输出修复统计） */
    var ns = S.lastNormStat;
    if (ns && (ns.byMap || ns.byName || ns.kept)) {
      html += '<div class="mig-summary">角色引用修复：按 ID 映射改写 ' + ns.byMap + ' 处、按名称匹配补 ID ' + ns.byName +
        ' 处；无法匹配保留原值 ' + ns.kept + ' 处（列表显示「未定义」，编辑即可改归属）。共校验有成员记录 ' + ns.total + ' 条。</div>';
    }
    html += '</div>';

    html += '<div class="me-card"><div class="me-title">隐私与安全（账号密码类敏感字段加密）</div>' +
      '<div class="me-row' + (privAvail() ? '' : ' is-off') + '" id="opPriv">' +
      '<span class="m-ic">' + (privOn() ? '🔒' : '🔓') + '</span>' +
      '<span class="m-name">隐私加密</span><span class="m-sub">' + privText() + '</span>' +
      '<span class="m-arrow">›</span></div></div>';

    html += '<div class="me-card"><div class="me-title">备份与恢复</div>' +
      '<div class="me-row" id="opExport"><span class="m-ic">📤</span><span class="m-name">导出备份（JSON，含分类/角色/记录）</span><span class="m-arrow">›</span></div>' +
      '<div class="me-row" id="opImport"><span class="m-ic">📥</span><span class="m-name">导入备份（按 ID 并集合并）</span><span class="m-arrow">›</span></div></div>';

    html += '<div class="me-card"><div class="me-title">数据管理</div>' +
      '<div class="me-row" id="opClearDone"><span class="m-ic">🧹</span><span class="m-name">清除已处理记录</span><span class="m-arrow">›</span></div>' +
      '<div class="me-row" id="opSync"><span class="m-ic">☁️</span><span class="m-name">同步状态</span><span class="m-sub">' + syncText() + '</span></div></div>';

    html += '<div class="me-card"><div class="me-about" style="padding:12px 14px;font-size:12px;color:var(--muted);line-height:1.8">家当管理 v' + VERSION +
      '<br>证件 / 合同 / 发票 / 票据 / 保单 / 账号密码 / 药品 / 珠宝首饰 / 车辆 / 房产 / 银行卡<br>红＝已过期 · 橙＝7 天内 · 黄＝30 天内 · 附件原样保存不压缩</div></div>';
    wrap.innerHTML = html;
  }
  function syncText() {
    if (!window.XJSync) return '独立运行（未接入小家庭）';
    return window.XJSync.state.on ? '已连接数据中心' : '本地模式（NAS 不可达时自动降级）';
  }
  function privText() {
    if (!privAvail()) return '当前环境不支持加密';
    if (!privOn()) return '未启用';
    return privUn() ? '已启用 · 已解锁' : '已启用 · 已锁定';
  }

  /* ---------- 隐私加密弹层 ---------- */
  function privSheetNote() {
    return '<div class="priv-note">启用后「账号密码」分类记录的 账号 / 密码 / 密码提示 / 二次验证 ' +
      '字段将以 AES-GCM 加密存储，同步到 NAS 与导出备份均为密文（enc:v1: 前缀）。' +
      '注意：<b>启用后搜索不覆盖已加密字段</b>；口令仅存本机内存（sessionStorage），' +
      '关闭页面后需重新输入解锁；口令遗失无法找回解密，请务必牢记。</div>';
  }
  function openPrivSheet() {
    if (!privAvail()) { toast('当前环境不支持加密'); return; }
    if (!privOn()) {
      var html = '<div class="f-row"><label class="f-label">设置口令（至少 6 位）</label>' +
        '<input id="pv_p1" type="password" maxlength="64" autocomplete="new-password" placeholder="口令 ≥ 6 位"></div>' +
        '<div class="f-row"><label class="f-label">确认口令</label>' +
        '<input id="pv_p2" type="password" maxlength="64" autocomplete="new-password"></div>' +
        privSheetNote() +
        '<div class="sheet-actions"><button class="btn" id="pv_cancel">取消</button>' +
        '<button class="btn primary" id="pv_ok">启用加密</button></div>';
      openSheet(html);
      $('pv_cancel').addEventListener('click', closeSheet);
      $('pv_ok').addEventListener('click', function () {
        var p1 = $('pv_p1').value, p2 = $('pv_p2').value;
        if (p1.length < 6) { toast('口令至少 6 位'); return; }
        if (p1 !== p2) { toast('两次输入不一致'); return; }
        $('pv_ok').disabled = true;
        P.enable(p1).then(function () { return P.migrateAll(); }).then(function (n) {
          closeSheet();
          refresh();
          toast('已启用加密' + (n > 0 ? '，已加密存量敏感字段 ' + n + ' 处' : ''));
        }).catch(function (e) {
          $('pv_ok').disabled = false;
          toast((e && e.message) || '启用失败');
        });
      });
      return;
    }
    /* 已启用：状态 + 解锁 / 锁定 / 改密 / 关闭 */
    var h2 = '<div class="priv-note">当前状态：' + (privUn()
      ? '已解锁（本会话内可查看敏感字段，关闭页面后自动回到锁定）'
      : '已锁定（敏感字段显示为 🔒 已加密）') + '。</div>';
    if (!privUn()) {
      h2 += '<div class="sheet-actions"><button class="btn" id="pv_cancel">取消</button>' +
        '<button class="btn primary" id="pv_unlock">输入口令解锁</button></div>';
    } else {
      h2 += '<div class="sheet-actions"><button class="btn" id="pv_cancel">取消</button>' +
        '<button class="btn primary" id="pv_lock">锁定</button>' +
        '<button class="btn" id="pv_change">修改口令</button></div>' +
        '<div class="sheet-actions"><button class="btn danger" id="pv_off">关闭加密（解密回明文）</button></div>';
    }
    openSheet(h2);
    $('pv_cancel').addEventListener('click', closeSheet);
    if ($('pv_unlock')) $('pv_unlock').addEventListener('click', function () { openUnlockSheet(function () { openPrivSheet(); }); });
    if ($('pv_lock')) $('pv_lock').addEventListener('click', function () { P.lock(); closeSheet(); refresh(); toast('已锁定'); });
    if ($('pv_change')) $('pv_change').addEventListener('click', openChangeSheet);
    if ($('pv_off')) $('pv_off').addEventListener('click', openDisableSheet);
  }
  function openUnlockSheet(after, onCancel) {
    var html = '<div class="f-row"><label class="f-label">输入口令解锁敏感字段</label>' +
      '<input id="pv_up" type="password" maxlength="64" autocomplete="current-password"></div>' +
      '<div class="sheet-actions"><button class="btn" id="pv_ucancel">取消</button>' +
      '<button class="btn primary" id="pv_uok">解锁</button></div>';
    openSheet(html);
    try { $('pv_up').focus(); } catch (e) { /* 忽略 */ }
    function tryUnlock() {
      var pass = $('pv_up').value;
      if (!pass) { toast('请输入口令'); return; }
      $('pv_uok').disabled = true;
      P.unlock(pass).then(function (ok) {
        if (!ok) { $('pv_uok').disabled = false; toast('口令不正确'); return; }
        closeSheet();
        toast('已解锁');
        refresh();
        if (state.detailId) {
          var cur = S.item(state.detailId);
          if (cur) openDetail(cur.id);
        }
        if (after) after();
      });
    }
    $('pv_uok').addEventListener('click', tryUnlock);
    $('pv_up').addEventListener('keydown', function (e) { if (e.key === 'Enter') tryUnlock(); });
    $('pv_ucancel').addEventListener('click', function () { closeSheet(); if (onCancel) onCancel(); });
  }
  function openChangeSheet() {
    var html = '<div class="f-row"><label class="f-label">旧口令</label>' +
      '<input id="pv_o" type="password" maxlength="64" autocomplete="current-password"></div>' +
      '<div class="f-row"><label class="f-label">新口令（至少 6 位）</label>' +
      '<input id="pv_n1" type="password" maxlength="64" autocomplete="new-password"></div>' +
      '<div class="f-row"><label class="f-label">确认新口令</label>' +
      '<input id="pv_n2" type="password" maxlength="64" autocomplete="new-password"></div>' +
      '<div class="priv-note">修改口令将用新口令批量重加密全部敏感字段（先解密再加密），请耐心等待。</div>' +
      '<div class="sheet-actions"><button class="btn" id="pv_ccancel">取消</button>' +
      '<button class="btn primary" id="pv_cok">确认修改</button></div>';
    openSheet(html);
    $('pv_ccancel').addEventListener('click', closeSheet);
    $('pv_cok').addEventListener('click', function () {
      var o = $('pv_o').value, n1 = $('pv_n1').value, n2 = $('pv_n2').value;
      if (n1.length < 6) { toast('新口令至少 6 位'); return; }
      if (n1 !== n2) { toast('两次新口令不一致'); return; }
      $('pv_cok').disabled = true;
      P.changePass(o, n1).then(function (n) {
        closeSheet();
        refresh();
        toast('口令已修改' + (n > 0 ? '，重加密 ' + n + ' 处' : ''));
      }).catch(function (e) {
        $('pv_cok').disabled = false;
        toast((e && e.message) || '修改失败，原口令仍有效');
      });
    });
  }
  function openDisableSheet() {
    var html = '<div class="priv-note">关闭加密将把所有敏感字段<b>解密回明文</b>并删除口令配置，' +
      '同步与备份恢复为明文。确定要继续吗？</div>' +
      '<div class="f-row"><label class="f-label">输入口令确认</label>' +
      '<input id="pv_dp" type="password" maxlength="64" autocomplete="current-password"></div>' +
      '<div class="sheet-actions"><button class="btn" id="pv_dcancel">取消</button>' +
      '<button class="btn danger" id="pv_dok">关闭加密</button></div>';
    openSheet(html);
    $('pv_dcancel').addEventListener('click', closeSheet);
    $('pv_dok').addEventListener('click', function () {
      var pass = $('pv_dp').value;
      if (!pass) { toast('请输入口令'); return; }
      $('pv_dok').disabled = true;
      P.disable(pass).then(function (n) {
        closeSheet();
        refresh();
        toast('已关闭加密，解密回明文 ' + n + ' 处');
      }).catch(function (e) {
        $('pv_dok').disabled = false;
        toast((e && e.message) || '关闭失败');
      });
    });
  }

  /* ---------- 详情弹层 ---------- */
  /* v1.6.0：附件格增加上传状态角标（待上传/上传中/失败+原因）、单张重试、备注展示；
   * 失败汇总提供一键全部重试。状态来源 F.stateOf（fileservice 本次会话上传状态） */
  function renderFiles(files, catKey) {
    var html = '<div class="att-grid">';
    var fails = 0;
    (files || []).forEach(function (f) {
      var isPdf = /\.pdf$/i.test(f.relPath) || f.mime === 'application/pdf';
      var st = F ? F.stateOf(f.id) : null;
      var stHtml = f.up ? '' :
        (st && st.st === 'uping' ? '<div class="att-up uping">上传中…</div>' :
          (st && st.st === 'fail' ? '<div class="att-up fail" title="' + esc(st.err || '') + '">失败 ' + esc(st.err || '') + '</div>' :
            '<div class="att-up">待上传</div>'));
      if (!f.up && st && st.st === 'fail') fails++;
      html += '<div class="att" data-f="' + esc(f.id) + '">' +
        (isPdf ? '<div class="att-pdf">📄</div>' : '<img class="att-img" data-fid="' + esc(f.id) + '" alt="">') +
        '<button class="att-del" data-fdel="' + esc(f.id) + '" title="删除附件">✕</button>' +
        (!f.up && F ? '<button class="att-retry" data-fretry="' + esc(f.id) + '" title="重新上传">↻</button>' : '') +
        '<div class="att-name">' + esc(f.name) + '</div>' +
        (f.note ? '<div class="att-note">' + esc(f.note) + '</div>' : '') +
        stHtml +
        '</div>';
    });
    html += '<button class="att-add" id="attAdd"><span class="plus">＋</span>添加附件</button></div>';
    if (fails && F) html += '<button class="btn att-retry-all" id="attRetryAll">↻ 重试全部失败上传（' + fails + '）</button>';
    return html;
  }
  function wireAttachImgs(rootEl, it) {
    if (!F) return;
    rootEl.querySelectorAll('img[data-fid]').forEach(function (img) {
      var meta = (it.files || []).filter(function (f) { return f.id === img.getAttribute('data-fid'); })[0];
      if (meta) F.attach(img, meta);
    });
  }

  function openDetail(id) {
    var it = S.item(id);
    if (!it) return;
    state.detailId = id;
    var c = catOf(it);
    var ext = it.ext || {};
    var left = S.daysLeft(it);
    var cls = daysClass(it);
    var html = '<div class="d-head">' +
      '<span class="it-icon">' + (c ? c.icon : '📦') + '</span>' +
      '<div><div class="d-name">' + esc(it.name) + '</div>' +
      '<div class="d-sub">' + (c ? esc(c.name) : '未分类') + (it.member && it.key !== 'medicine' ? ' · ' + esc(roleNameOf(it.member)) : '') + '</div></div>' +
      '<div class="d-days"><div class="it-days ' + cls + '" style="font-size:15px">' + (it.done ? '已处理' : it.end ? daysText(left) : '长期有效') + '</div></div>' +
      '</div>';

    html += '<div class="d-sec">';
    function kv(k, v, mono) {
      if (v === '' || v === null || v === undefined) return '';
      return '<div class="kv"><span class="k">' + k + '</span><span class="v' + (mono ? ' mono' : '') + '">' + v + '</span></div>';
    }
    html += kv('编号', esc(it.code) || (it.batch ? esc(it.batch) : ''), true);
    html += kv('存放位置', esc(it.place));
    html += kv('购买时间', it.buy ? esc(it.buy) : ''); // v1.8.0：有值才展示（kv 空行隐藏）
    html += kv('到期', it.end ? esc(it.end) + '（' + daysText(left) + '）' : '长期有效');
    if (it.mode === 'dur' && it.start) html += kv('起算', esc(it.start) + ' + ' + it.durN + ({ y: '年', m: '月', d: '天' }[it.durUnit] || ''));
    html += kv('提醒', it.remindDays > 0 ? '提前 ' + it.remindDays + ' 天' : '不提醒');
    if (it.qty !== null) html += kv('数量', it.qty);
    if (it.tags.length) html += kv('标签', it.tags.map(esc).join(' · '));
    if (it.note) html += kv('备注', esc(it.note));
    html += '</div>';

    if (ext.account) {
      var a = ext.account;
      /* 隐私加密：密文字段未解锁时显示 🔒 已加密；已解锁则先占位、异步解密回填（见下方） */
      var pwEnc = isEncStr(a.password);
      var pwLocked = pwEnc && !privUn();
      html += '<div class="d-sec"><div class="d-sec-t">账号信息</div>' +
        kv('账号', isEncStr(a.account) ? '<span id="d_acct">🔒 已加密</span>' : (esc(a.account) || '—'), true) +
        kv('密码', a.password
          ? (pwLocked
            ? '🔒 已加密'
            : '<span id="pwText" data-pw="' + (pwEnc ? '' : esc(a.password)) + '">••••••</span> <button class="mini-btn" id="pwToggle" style="padding:3px 10px;border-radius:999px;font-size:11px;background:var(--primary-soft);color:var(--primary)">显示</button>')
          : '—', false) +
        kv('登录地址', a.url ? safeUrlHtml(a.url) : '') +
        kv('提示', isEncStr(a.hint) ? '<span id="d_hint">🔒 已加密</span>' : esc(a.hint)) +
        kv('二次验证', isEncStr(a.mfa) ? '<span id="d_mfa">🔒 已加密</span>' : esc(a.mfa)) +
        '<div style="display:flex;gap:8px;margin-top:10px">' +
        '<button class="btn" id="cpAcct" style="flex:1">📋 复制账号</button>' +
        '<button class="btn" id="cpPw" style="flex:1">📋 复制密码</button></div></div>';
    }
    if (ext.cert) {
      html += '<div class="d-sec"><div class="d-sec-t">证件信息</div>' +
        kv('证件类型', esc(ext.cert.type)) + kv('证件号码', esc(ext.cert.no), true) +
        kv('持有人', esc(ext.cert.holder)) + kv('签发机关', esc(ext.cert.issuer)) +
        kv('签发日期', esc(ext.cert.issueDate)) + '</div>';
    }
    if (ext.contract) {
      html += '<div class="d-sec"><div class="d-sec-t">合同信息</div>' +
        kv('合同编号', esc(ext.contract.no), true) + kv('签约方', esc(ext.contract.party)) +
        kv('金额', ext.contract.amount !== null ? '¥' + fmtMoney(ext.contract.amount) : '') +
        kv('起止', (ext.contract.begin ? esc(ext.contract.begin) : '') + (ext.contract.finish ? ' ~ ' + esc(ext.contract.finish) : '')) +
        kv('自动续费', ext.contract.renew ? '是' : '否') + '</div>';
    }
    if (ext.medicine) {
      html += '<div class="d-sec"><div class="d-sec-t">药品信息</div>' +
        kv('规格', esc(ext.medicine.spec)) + kv('用法用量', esc(ext.medicine.usage)) +
        kv('库存', ext.medicine.stock !== null ? ext.medicine.stock : '') +
        kv('服用周期', esc(ext.medicine.cycle)) + '</div>';
    }
    if (ext.ticket) {
      html += '<div class="d-sec"><div class="d-sec-t">票据信息</div>' +
        kv('类型', esc(ext.ticket.type)) + kv('票据号', esc(ext.ticket.no), true) +
        kv('金额', ext.ticket.amount !== null ? '¥' + fmtMoney(ext.ticket.amount) : '') +
        kv('开票日期', esc(ext.ticket.date)) + kv('报销', ext.ticket.reimburse ? '需报销' : '') + '</div>';
    }
    /* v1.7.0 珠宝信息分区：克重/单价/参考价值（克重×单价，两项都有才算） */
    if (ext.jewelry && (ext.jewelry.weight !== null || ext.jewelry.price !== null)) {
      var jv = ext.jewelry;
      html += '<div class="d-sec"><div class="d-sec-t">珠宝信息</div>' +
        kv('克重', jv.weight !== null ? jv.weight + ' g' : '') +
        kv('单价', jv.price !== null ? '¥' + fmtMoney(jv.price) + '/克' : '') +
        (jv.weight !== null && jv.price !== null ? kv('参考价值', '≈ ¥' + fmtMoney(Math.round(jv.weight * jv.price * 100) / 100)) : '') + '</div>';
    }

    if ((it.flows && it.flows.length) || it.key === 'pay') {
      html += '<div class="d-sec"><div class="d-sec-t">充值 / 消费流水（余额按最后一笔）</div>';
      (it.flows || []).slice(0, 12).forEach(function (f, i) {
        html += '<div class="flow-row"><span class="f-date">' + esc(f.date) + '</span>' +
          '<span class="f-amt ' + (f.amount >= 0 ? 'pos' : 'neg') + '">' + (f.amount >= 0 ? '+' : '') + fmtMoney(f.amount) + '</span>' +
          '<span class="f-bal">' + (f.balance !== null ? '余 ' + fmtMoney(f.balance) : '') + '</span>' +
          '<button class="mini-btn" data-flowdel="' + i + '" style="margin-left:auto;padding:2px 8px">✕</button></div>';
      });
      if (!(it.flows && it.flows.length)) {
        html += '<div class="kv"><span class="k">提示</span><span class="v">暂无流水，点下方「记一笔」开始</span></div>';
      }
      html += '<button class="btn" id="flowAdd" style="margin-top:10px">＋ 记一笔</button></div>';
    }

    html += '<div class="d-sec"><div class="d-sec-t">附件（' + (it.files ? it.files.length : 0) + '）原样保存不压缩</div>' +
      renderFiles(it.files, it.key) + '</div>';

    html += '<div class="d-ops">' +
      '<button class="btn primary" id="dEdit">✎ 编辑</button>' +
      '<button class="btn" id="dRenew">⏳ 续期</button>' +
      '<button class="btn" id="dForever">♾ 转长期</button>' +
      '<button class="btn" id="dDone">' + (it.done ? '↩ 恢复待处理' : '✓ 标记处理') + '</button>' +
      '<button class="btn danger" id="dDel">🗑 删除</button>' +
      '</div>';
    openSheet(html);
    wireAttachImgs($('sheetBody'), it);

    /* 隐私加密：已解锁 → 异步解密回填敏感字段；未解锁且存在密文 → 弹解锁（成功/取消后重开详情） */
    if (itemHasEnc(it)) {
      if (privUn()) {
        P.decryptItem(it).then(function (vals) {
          if (!vals || state.detailId !== it.id) return;
          var el;
          el = $('d_acct'); if (el && vals.account !== undefined) el.textContent = vals.account;
          el = $('d_hint'); if (el && vals.hint !== undefined) el.textContent = vals.hint;
          el = $('d_mfa'); if (el && vals.mfa !== undefined) el.textContent = vals.mfa;
          el = $('pwText'); if (el && vals.password !== undefined) el.setAttribute('data-pw', vals.password);
        });
      } else {
        openUnlockSheet(null, function () { openDetail(it.id); });
      }
    }

    $('pwToggle') && $('pwToggle').addEventListener('click', function () {
      var t = $('pwText');
      if (!t.getAttribute('data-pw')) return; // 解密回填前不响应（避免显示空）
      var showing = t.textContent !== '••••••';
      t.textContent = showing ? '••••••' : t.getAttribute('data-pw');
      this.textContent = showing ? '显示' : '隐藏';
    });
    // 复制账号 / 复制密码（旧账号管家核心交互平移；密文未解锁时提示先解锁，绝不复制密文）
    var cpA = $('cpAcct');
    if (cpA) cpA.addEventListener('click', function () {
      if (isEncStr(a.account)) { toast('已加密，请先解锁'); return; }
      copyText(a.account, '账号已复制');
    });
    var cpP = $('cpPw');
    if (cpP) cpP.addEventListener('click', function () {
      var t = $('pwText');
      var pw = t ? (t.getAttribute('data-pw') || '') : a.password;
      if (!pw) { toast('已加密，请先解锁'); return; }
      copyText(pw, '密码已复制');
    });
    // 流水维护（旧到期管家会员卡流水能力平移：删除 + 记一笔）
    $('sheetBody').querySelectorAll('[data-flowdel]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        S.removeFlow(it.id, +btn.getAttribute('data-flowdel'));
        var cur = S.item(it.id);
        if (cur) openDetail(cur.id); else closeSheet();
      });
    });
    var flowBtn = $('flowAdd');
    if (flowBtn) flowBtn.addEventListener('click', function () { openFlowForm(it.id); });
    $('dEdit').addEventListener('click', function () { closeSheet(); openForm(it.id); });
    $('dRenew').addEventListener('click', function () { openRenew(it); });
    $('dForever').addEventListener('click', function () {
      S.renewItemForever(it.id);
      toast('已转为长期有效');
      openDetail(it.id);
    });
    $('dDone').addEventListener('click', function () {
      S.itemUpdate(it.id, { done: it.done ? 0 : 1 });
      openDetail(it.id);
    });
    $('dDel').addEventListener('click', function () {
      confirmDo('删除家当', '「' + it.name + '」将逻辑删除并同步到其他设备，可从备份恢复。确定？', true, function () {
        S.itemRemove(it.id);
        closeSheet();
        toast('已删除（可在备份中找回）');
      });
    });
    $('attAdd').addEventListener('click', function () { attachTarget = 'detail'; $('fileInput').click(); });
    // 单张重试（v1.6.0）：F.retry(id) 重新上传本地副本，成功后 fileMarkUp 回写并重开详情
    $('sheetBody').querySelectorAll('[data-fretry]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (!F) return;
        var fid = btn.getAttribute('data-fretry');
        btn.disabled = true;
        F.retry(fid).then(function (res) {
          if (res && res.ok) { toast('上传成功'); openDetail(state.detailId); }
          else { btn.disabled = false; toast('重试失败：' + ((res && res.err) || '网络错误')); }
        });
      });
    });
    var retryAllBtn = $('attRetryAll');
    if (retryAllBtn) retryAllBtn.addEventListener('click', function () {
      if (!F) return;
      retryAllBtn.disabled = true;
      toast('正在重新上传…');
      F.uploadPending().then(function () {
        toast('重试完成');
        openDetail(state.detailId);
      });
    });
    $('sheetBody').querySelectorAll('[data-fdel]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var fid = btn.getAttribute('data-fdel');
        var cur = S.item(state.detailId);
        if (!cur) return;
        var meta = (cur.files || []).filter(function (f) { return f.id === fid; })[0];
        confirmDo('删除附件', '从记录中移除附件「' + (meta ? meta.name : '') + '」？服务器物理文件稍后由清理工具统一回收。', true, function () {
          S.itemUpdate(cur.id, { files: (cur.files || []).filter(function (f) { return f.id !== fid; }) });
          if (F) F.removeLocal(fid);
          var after = S.item(state.detailId);
          if (after) openDetail(after.id);
          toast('已移除附件');
        });
      });
    });
    $('sheetBody').querySelectorAll('.att[data-f]').forEach(function (el) {
      el.addEventListener('click', function (ev) {
        if (ev.target.closest('.att-del')) return;
        previewFile(it, el.getAttribute('data-f'));
      });
    });
  }

  function previewFile(it, fid) {
    var meta = (it.files || []).filter(function (f) { return f.id === fid; })[0];
    if (!meta) return;
    var isPdf = /\.pdf$/i.test(meta.relPath) || meta.mime === 'application/pdf';
    if (isPdf) {
      if (F) F.url(meta).then(function (u) { window.open(u, '_blank'); }).catch(function () { toast('文件仅在本地，联网上传后可查看'); });
      return;
    }
    if (!F) return;
    /* 图片：整组附件（除 PDF）统一进预览组件，从被点那张开始 */
    var imgs = (it.files || []).filter(function (f) {
      return !(/\.pdf$/i.test(f.relPath) || f.mime === 'application/pdf');
    });
    var start = 0;
    for (var j = 0; j < imgs.length; j++) { if (imgs[j].id === fid) { start = j; break; } }
    var cat = S.cat(it.catId);
    var items = imgs.map(function (f) {
      return { meta: f, note: f.note || '', category: (cat && cat.name) || it.name || '' };
    });
    if (!window.XJImgViewer || !XJImgViewer.open(items, start)) toast('图片加载失败');
  }

  /* 流水记一笔（充值/消费，正负金额；余额选填=覆盖当前余额） */
  function openFlowForm(id) {
    var html = '<div class="f-grid3">' +
      '<div class="f-row"><label class="f-label">日期</label><input id="fl_d" type="date" value="' + S.todayStr() + '"></div>' +
      '<div class="f-row"><label class="f-label">变动（+充 / −消）</label><input id="fl_a" type="number" step="0.01" placeholder="如 -12.5"></div>' +
      '<div class="f-row"><label class="f-label">余额（选填）</label><input id="fl_b" type="number" step="0.01"></div></div>' +
      '<div class="sheet-actions"><button class="btn" id="fl_cancel">取消</button>' +
      '<button class="btn primary" id="fl_ok">记一笔</button></div>';
    openSheet(html);
    $('fl_cancel').addEventListener('click', function () {
      var cur = S.item(id);
      if (cur) openDetail(id); else closeSheet();
    });
    $('fl_ok').addEventListener('click', function () {
      var amt = parseFloat($('fl_a').value);
      if (isNaN(amt)) { toast('请输入变动金额（充值正数 / 消费负数）'); return; }
      var bal = $('fl_b').value === '' ? null : Math.max(0, Math.round(parseFloat($('fl_b').value) * 100) / 100);
      S.addFlow(id, $('fl_d').value, Math.round(amt * 100) / 100, bal);
      toast('已记录');
      openDetail(id);
    });
  }

  /* ---------- 添加/编辑表单 ---------- */
  function extFormHTML(key, ext) {
    ext = ext || {};
    function fr(label, inner) {
      return '<div class="f-row"><label class="f-label">' + label + '</label>' + inner + '</div>';
    }
    var h = '';
    if (key === 'account') {
      var a = ext.account || {};
      /* 隐私加密：密文字段在表单里显示为空 + 🔒 占位（明文原样回显；已解锁时由 openForm 异步解密回填） */
      var ae = isEncStr(a.account), pe = isEncStr(a.password), he = isEncStr(a.hint), fe = isEncStr(a.mfa);
      var lockPh = '🔒 已加密（解锁后可编辑）';
      h += fr('账号', '<input id="f_acct" value="' + (ae ? '' : esc(a.account || '')) + '" maxlength="60" autocomplete="off"' + (ae ? ' placeholder="' + lockPh + '"' : '') + '>');
      h += fr('密码', '<div style="display:flex;gap:8px">' +
        '<input id="f_pw" type="password" value="' + (pe ? '' : esc(a.password || '')) + '" maxlength="60" autocomplete="new-password" style="flex:1;min-width:0"' + (pe ? ' placeholder="' + lockPh + '"' : '') + '>' +
        '<button type="button" id="f_pwgen" style="padding:6px 14px;border:0;border-radius:999px;font-size:12px;background:var(--primary-soft,#e8ecff);color:var(--primary,#4c6fff);white-space:nowrap">随机</button></div>');
      h += fr('登录地址', '<input id="f_url" value="' + esc(a.url || '') + '" maxlength="120" placeholder="https://…">');
      h += fr('密码提示', '<input id="f_hint" value="' + (he ? '' : esc(a.hint || '')) + '" maxlength="60"' + (he ? ' placeholder="' + lockPh + '"' : '') + '>');
      h += fr('二次验证方式', '<input id="f_mfa" value="' + (fe ? '' : esc(a.mfa || '')) + '" maxlength="40" placeholder="' + (fe ? lockPh : '如：手机验证码 / Authenticator') + '">');
    } else if (key === 'cert') {
      var t = ext.cert || {};
      h += fr('证件类型', '<input id="f_ct" value="' + esc(t.type || '') + '" maxlength="20" placeholder="身份证/护照/驾驶证…">');
      h += fr('证件号码', '<input id="f_cn" value="' + esc(t.no || '') + '" maxlength="40">');
      h += '<div class="f-grid">';
      h += fr('持有人', '<input id="f_ch" value="' + esc(t.holder || '') + '" maxlength="20">');
      h += fr('签发日期', '<input id="f_cd" type="date" value="' + esc(t.issueDate || '') + '">');
      h += '</div>';
      h += fr('签发机关', '<input id="f_ci" value="' + esc(t.issuer || '') + '" maxlength="60">');
    } else if (key === 'contract') {
      var ct = ext.contract || {};
      h += fr('合同编号', '<input id="f_cno" value="' + esc(ct.no || '') + '" maxlength="40">');
      h += fr('签约方', '<input id="f_cparty" value="' + esc(ct.party || '') + '" maxlength="60">');
      h += fr('金额（元）', '<input id="f_camt" type="number" step="0.01" value="' + (ct.amount === null || ct.amount === undefined ? '' : ct.amount) + '">');
      h += '<div class="f-grid">';
      h += fr('开始日期', '<input id="f_cb" type="date" value="' + esc(ct.begin || '') + '">');
      h += fr('结束日期', '<input id="f_cf" type="date" value="' + esc(ct.finish || '') + '">');
      h += '</div>';
      h += fr('到期自动提醒续费', '<select id="f_crenew"><option value="1"' + (ct.renew ? ' selected' : '') + '>是</option><option value="0"' + (ct.renew ? '' : ' selected') + '>否</option></select>');
    } else if (key === 'medicine') {
      var m = ext.medicine || {};
      h += fr('规格', '<input id="f_mspec" value="' + esc(m.spec || '') + '" maxlength="40" placeholder="如 0.25g×24片">');
      h += fr('用法用量', '<input id="f_musage" value="' + esc(m.usage || '') + '" maxlength="120" placeholder="如 每日2次，每次1片">');
      h += '<div class="f-grid">';
      h += fr('库存', '<input id="f_mstock" type="number" min="0" step="1" value="' + (m.stock === null || m.stock === undefined ? '' : m.stock) + '">');
      h += fr('服用周期', '<input id="f_mcycle" value="' + esc(m.cycle || '') + '" maxlength="40" placeholder="如 感冒期间 5 天">');
      h += '</div>';
    } else if (key === 'ticket' || key === 'invoice' || key === 'policy') {
      var tk = ext.ticket || {};
      h += fr('票据类型', '<input id="f_tt" value="' + esc(tk.type || '') + '" maxlength="20" placeholder="增值税发票/收据/保单…">');
      h += fr('票据号码', '<input id="f_tn" value="' + esc(tk.no || '') + '" maxlength="40">');
      h += '<div class="f-grid">';
      h += fr('金额（元）', '<input id="f_tamt" type="number" step="0.01" value="' + (tk.amount === null || tk.amount === undefined ? '' : tk.amount) + '">');
      h += fr('开票日期', '<input id="f_tdate" type="date" value="' + esc(tk.date || '') + '">');
      h += '</div>';
      h += fr('报销状态', '<select id="f_treim"><option value="0"' + (tk.reimburse ? '' : ' selected') + '>不需要</option><option value="1"' + (tk.reimburse ? ' selected' : '') + '>需报销</option></select>');
    } else if (key === 'jewelry') {
      /* v1.7.0 珠宝首饰专属字段：克重 + 单价（仅珠宝首饰分类展示，其他分类不出现在表单） */
      var jw = ext.jewelry || {};
      h += '<div class="f-grid">';
      h += fr('克重（克）', '<input id="f_jw" type="number" min="0" step="0.001" value="' + (jw.weight === null || jw.weight === undefined ? '' : jw.weight) + '" placeholder="如 52.360">');
      h += fr('单价（元/克）', '<input id="f_jp" type="number" min="0" step="0.01" value="' + (jw.price === null || jw.price === undefined ? '' : jw.price) + '" placeholder="如 568.00">');
      h += '</div>';
    }
    return h;
  }
  function readExtForm(key) {
    function v(id) { var el = $(id); return el ? el.value : undefined; }
    var ext = {};
    if (key === 'account') {
      ext.account = { account: v('f_acct') || '', password: v('f_pw') || '', url: v('f_url') || '', role: '', hint: v('f_hint') || '', mfa: v('f_mfa') || '', relatedId: '' };
    } else if (key === 'cert') {
      ext.cert = { type: v('f_ct') || '', no: v('f_cn') || '', holder: v('f_ch') || '', issuer: v('f_ci') || '', issueDate: v('f_cd') || '' };
    } else if (key === 'contract') {
      ext.contract = { no: v('f_cno') || '', party: v('f_cparty') || '', amount: v('f_camt') === '' || v('f_camt') === undefined ? null : +v('f_camt'), begin: v('f_cb') || '', finish: v('f_cf') || '', renew: v('f_crenew') === '1' };
    } else if (key === 'medicine') {
      ext.medicine = { spec: v('f_mspec') || '', usage: v('f_musage') || '', stock: v('f_mstock') === '' || v('f_mstock') === undefined ? null : +v('f_mstock'), cycle: v('f_mcycle') || '' };
    } else if (key === 'ticket' || key === 'invoice' || key === 'policy') {
      ext.ticket = { type: v('f_tt') || '', no: v('f_tn') || '', amount: v('f_tamt') === '' || v('f_tamt') === undefined ? null : +v('f_tamt'), date: v('f_tdate') || '', reimburse: v('f_treim') === '1' };
    } else if (key === 'jewelry') {
      ext.jewelry = {
        weight: v('f_jw') === '' || v('f_jw') === undefined ? null : +v('f_jw'),
        price: v('f_jp') === '' || v('f_jp') === undefined ? null : +v('f_jp')
      };
    }
    return ext;
  }

  function openForm(id) {
    disposeFormFiles(); // 开表单即清草稿附件：遮罩关闭路径不清理，残留会被误挂到下一条记录
    /* 账号密码分类：还原旧账号管家表单（字段层级/交互一致），详情页编辑也走这里 */
    var probe = id ? S.item(id) : null;
    var probeKey = probe ? probe.key
      : (state.cat && S.cat(state.cat) ? S.cat(state.cat).key : 'other');
    if (probeKey === 'account') { openAccountForm(id); return; }
    state.editId = id || null;
    var it = id ? S.item(id) : null;
    var cats = S.activeCats();
    var roles = S.roleList().filter(function (r) { return r.on; });
    var defCat = cats.length ? cats[0].id : '';
    var catId = it ? it.catId : (state.cat || defCat);
    var cat = S.cat(catId) || cats[0];
    var key = it ? it.key : (cat ? cat.key : 'other');
    var ext = it ? it.ext : {};
    var mode = it ? (it.end ? (it.mode === 'dur' ? 'dur' : 'end') : 'none') : 'end';

    var html = '<div class="f-row"><label class="f-label">名称 *</label>' +
      '<input id="f_name" value="' + esc(it ? it.name : '') + '" maxlength="60" placeholder="如：身份证（朱将）/ 人保车险保单"></div>';
    /* 药品为家庭共享数据：不显示所属成员选择（历史 member 保留不清空；编辑时原值原样保留） */
    if (key === 'medicine') {
      html += '<div class="f-row"><label class="f-label">分类</label>' +
        '<select id="f_cat">' + cats.map(function (c) {
          return '<option value="' + c.id + '"' + (c.id === catId ? ' selected' : '') + '>' + c.icon + ' ' + esc(c.name) + '</option>';
        }).join('') + '</select></div>';
    } else {
      html += '<div class="f-grid"><div class="f-row"><label class="f-label">分类</label>' +
        '<select id="f_cat">' + cats.map(function (c) {
          return '<option value="' + c.id + '"' + (c.id === catId ? ' selected' : '') + '>' + c.icon + ' ' + esc(c.name) + '</option>';
        }).join('') + '</select></div>' +
        '<div class="f-row"><label class="f-label">所属成员</label><select id="f_member"><option value="">不指定</option>' +
        roles.map(function (r) { return '<option value="' + esc(r.id) + '"' + (it && it.member && roleKeyOf(it.member) === r.id ? ' selected' : '') + '>' + esc(r.name) + '</option>'; }).join('') +
        '</select></div></div>';
    }
    html += '<div class="f-grid"><div class="f-row"><label class="f-label">编号</label>' +
      '<input id="f_code" value="' + esc(it ? it.code : '') + '" maxlength="60"></div>' +
      '<div class="f-row"><label class="f-label">存放位置</label>' +
      '<input id="f_place" value="' + esc(it ? it.place : '') + '" maxlength="60" placeholder="如 书房保险柜"></div></div>';
    /* v1.8.0 购买时间（2027-01-01 需求二）：通用字段，账号密码类无购买语义不展示（同数量/批号口径） */
    if (key !== 'account') {
      html += '<div class="f-row"><label class="f-label">购买时间（留空 = 未记录）</label>' +
        '<input id="f_buy" type="date" value="' + esc(it && it.buy || '') + '"></div>';
    }
    /* 数量 / 批号 / 余额维护入口（旧到期管家能力平移：会员卡余额、药品批号、数量；
     * 账号密码类无此需求，隐藏以保持表单紧凑） */
    if (key !== 'account') {
      html += '<div class="f-grid3"><div class="f-row"><label class="f-label">数量</label>' +
        '<input id="f_qty" type="number" min="0" step="1" value="' + (it && it.qty !== null && it.qty !== undefined ? it.qty : '') + '"></div>' +
        '<div class="f-row"><label class="f-label">批号</label>' +
        '<input id="f_batch" value="' + esc(it ? it.batch : '') + '" maxlength="40" placeholder="药品/食品批号"></div>' +
        '<div class="f-row"><label class="f-label">' + (key === 'pay' ? '余额（元）' : '余额') + '</label>' +
        '<input id="f_balance" type="number" min="0" step="0.01" value="' + (it && it.balance !== null && it.balance !== undefined ? it.balance : '') + '" placeholder="会员卡/银行卡余额"></div></div>';
    }

    html += '<div class="f-row"><label class="f-label">到期方式</label><div class="seg" id="f_modeSeg">' +
      [['end', '固定到期日'], ['dur', '起始+时长'], ['none', '长期有效']].map(function (p) {
        return '<button data-m="' + p[0] + '" class="' + (mode === p[0] ? 'on' : '') + '">' + p[1] + '</button>';
      }).join('') + '</div></div>';
    html += '<div id="f_endWrap" style="display:' + (mode === 'end' ? '' : 'none') + '"><div class="f-row"><label class="f-label">到期日期（留空 = 长期）</label>' +
      '<input id="f_end" type="date" value="' + esc(it && it.end || '') + '"></div></div>';
    html += '<div id="f_durWrap" style="display:' + (mode === 'dur' ? '' : 'none') + '"><div class="f-grid3">' +
      '<div class="f-row"><label class="f-label">起始日</label><input id="f_start" type="date" value="' + esc(it && it.start || S.todayStr()) + '"></div>' +
      '<div class="f-row"><label class="f-label">时长</label><input id="f_durn" type="number" min="1" value="' + (it && it.durN || 1) + '"></div>' +
      '<div class="f-row"><label class="f-label">单位</label><select id="f_durunit">' +
      [['y', '年'], ['m', '月'], ['d', '天']].map(function (u) {
        return '<option value="' + u[0] + '"' + (it && it.durUnit === u[0] ? ' selected' : '') + '>' + u[1] + '</option>';
      }).join('') + '</select></div></div></div>';
    html += '<div class="f-row"><label class="f-label">到期提醒</label><select id="f_remind">' +
      [[0, '不提醒'], [3, '提前 3 天'], [7, '提前 7 天'], [15, '提前 15 天'], [30, '提前 30 天'], [60, '提前 60 天'], [90, '提前 90 天']].map(function (p) {
        var rd = it ? it.remindDays : 30;
        return '<option value="' + p[0] + '"' + (rd === p[0] ? ' selected' : '') + '>' + p[1] + '</option>';
      }).join('') + '</select></div>';

    html += '<div id="f_extWrap">' + extFormHTML(key, ext) + '</div>';
    html += '<div class="f-row"><label class="f-label">标签（逗号分隔）</label>' +
      '<input id="f_tags" value="' + esc(it ? it.tags.join(',') : '') + '" maxlength="80" placeholder="如 常用,家庭"></div>';
    html += '<div class="f-row"><label class="f-label">备注</label>' +
      '<textarea id="f_note" maxlength="500">' + esc(it ? it.note : '') + '</textarea></div>';
    /* v1.6.0 表单内图片附件（需求：新增/编辑家当时上传）：相册/拍照双入口，
     * 本地暂存预览（objectURL）+ 单张删除 + 查看大图 + 附件备注；
     * 保存时统一落盘（IndexedDB + NAS 后台补传），取消表单零残留。
     * 已有附件仍在详情页管理，表单只负责新增，避免误删 */
    html += '<div class="f-row"><label class="f-label">添加图片附件（原样保存不压缩）</label>' +
      '<div class="att-grid att-grid-form" id="f_attGrid"></div>' +
      '<div class="f-att-ops">' +
      '<button type="button" class="mini-btn" id="f_attGallery">🖼 相册选择</button>' +
      '<button type="button" class="mini-btn" id="f_attCamera">📷 拍照</button>' +
      '<span class="f-att-tip">支持多选，可填备注</span></div></div>';
    html += '<div class="sheet-actions">' +
      '<button class="btn" id="fCancel">取消</button>' +
      '<button class="btn primary" id="fSave">' + (it ? '保存修改' : '添加家当') + '</button></div>';
    openSheet(html);

    var curMode = mode;
    $('sheetBody').querySelectorAll('#f_modeSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        curMode = b.getAttribute('data-m');
        $('sheetBody').querySelectorAll('#f_modeSeg button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        $('f_endWrap').style.display = curMode === 'end' ? '' : 'none';
        $('f_durWrap').style.display = curMode === 'dur' ? '' : 'none';
      });
    });
    $('f_cat').addEventListener('change', function () {
      var c = S.cat(this.value);
      $('f_extWrap').innerHTML = extFormHTML(c ? c.key : 'other', {});
    });
    // 密码随机生成器（12 位，旧账号管家同规格）
    var pwgen = $('f_pwgen');
    if (pwgen) pwgen.addEventListener('click', function () {
      var pw = $('f_pw');
      if (pw) pw.value = genPassword();
    });
    /* 隐私加密：已解锁时把密文解密回填到表单（仅回填解密成功的字段） */
    if (it && privUn() && itemHasEnc(it)) {
      P.decryptItem(it).then(function (vals) {
        if (!vals) return;
        if (vals.account !== undefined && $('f_acct')) $('f_acct').value = vals.account;
        if (vals.password !== undefined && $('f_pw')) $('f_pw').value = vals.password;
        if (vals.hint !== undefined && $('f_hint')) $('f_hint').value = vals.hint;
        if (vals.mfa !== undefined && $('f_mfa')) $('f_mfa').value = vals.mfa;
      });
    }
    /* v1.6.0 表单附件事件：相册/拍照 → 暂存预览；缩略图删除/备注/大图预览 */
    renderFormFiles();
    $('f_attGallery').addEventListener('click', function () { attachTarget = 'form'; $('fileInput').click(); });
    $('f_attCamera').addEventListener('click', function () { attachTarget = 'form'; $('cameraInput').click(); });
    $('f_attGrid').addEventListener('click', function (ev) {
      var del = ev.target.closest('[data-fdeli]');
      if (del) {
        var di = +del.getAttribute('data-fdeli');
        if (formFiles[di] && formFiles[di].url) { try { URL.revokeObjectURL(formFiles[di].url); } catch (e) { /* 忽略 */ } }
        formFiles.splice(di, 1);
        renderFormFiles();
        return;
      }
      var img = ev.target.closest('img.att-img');
      if (img && img.src) { // 查看大图（草稿 objectURL；PDF 草稿无预览图不受影响）
        var drafts = [];
        formFiles.forEach(function (f) {
          if (f.url) drafts.push({ url: f.url, name: f.name, size: f.size, note: f.note || '', category: '待保存草稿' });
        });
        var di2 = 0;
        for (var k = 0; k < drafts.length; k++) { if (drafts[k].url === img.src) { di2 = k; break; } }
        if (window.XJImgViewer) XJImgViewer.open(drafts, di2);
      }
    });
    $('f_attGrid').addEventListener('input', function (ev) {
      var ni = ev.target.closest('[data-fnotei]');
      if (ni && formFiles[+ni.getAttribute('data-fnotei')]) formFiles[+ni.getAttribute('data-fnotei')].note = ni.value;
    });
    $('fCancel').addEventListener('click', function () { disposeFormFiles(); closeSheet(); });
    $('fSave').addEventListener('click', function () {
      var name = $('f_name').value.trim();
      if (!name) { toast('请填写名称'); return; }
      var cid = $('f_cat').value;
      var c = S.cat(cid);
      var patch = {
        name: name, catId: cid, key: c ? c.key : 'other',
        code: $('f_code').value.trim(), place: $('f_place').value.trim(),
        remindDays: +$('f_remind').value || 0,
        qty: key === 'account' || !$('f_qty') || $('f_qty').value === '' ? null : +$('f_qty').value,
        batch: key === 'account' || !$('f_batch') ? '' : $('f_batch').value.trim(),
        balance: key === 'account' || !$('f_balance') || $('f_balance').value === '' ? null : +$('f_balance').value,
        tags: $('f_tags').value.split(/[,，]/).map(function (t) { return t.trim(); }).filter(Boolean),
        note: $('f_note').value.trim(),
        ext: readExtForm(c ? c.key : 'other')
      };
      /* v1.8.0 购买时间：patch 不带该键 → 编辑保留原值（账号表单无此输入不覆盖旧数据） */
      if (key !== 'account' && $('f_buy')) patch.buy = $('f_buy').value;
      /* 药品不写 member：patch 不带该键 → 编辑保留原值，新增落默认 ''（家庭共享，历史值不清空） */
      if (!c || c.key !== 'medicine') patch.member = $('f_member') ? $('f_member').value : '';
      if (curMode === 'end') {
        patch.mode = 'end'; patch.end = $('f_end').value; patch.start = ''; patch.durN = 0;
      } else if (curMode === 'dur') {
        patch.mode = 'dur'; patch.start = $('f_start').value;
        patch.durN = Math.max(1, +$('f_durn').value || 1); patch.durUnit = $('f_durunit').value;
        patch.end = patch.start ? S.addDuration(patch.start, patch.durN, patch.durUnit) : '';
      } else {
        patch.mode = 'end'; patch.end = ''; patch.start = ''; patch.durN = 0;
      }
      /* v1.6.0：暂存附件统一落盘拿元数据，与记录一次写入（单次 bump）；
       * 落盘失败中止提交（防出现"记录在、附件丢"），保存按钮恢复可重试 */
      function commitFormFiles(pp, done) {
        if (!formFiles.length) { done(pp); return; }
        if (!F) { toast('当前环境不支持附件存储，本次未保存附件'); done(pp); return; }
        var catKey = c ? c.key : 'other';
        var seq = Promise.resolve(), metas = [];
        $('fSave').disabled = true;
        formFiles.forEach(function (ff) {
          seq = seq.then(function () {
            return F.save('pic/belonging/' + catKey, ff.file, ff.name || ff.file.name).then(function (meta) {
              meta.note = String(ff.note || '').slice(0, 60);
              metas.push(meta);
            });
          });
        });
        seq.then(function () {
          pp.files = (state.editId && it && it.files ? it.files.slice() : []).concat(metas);
          done(pp);
        }).catch(function () {
          $('fSave').disabled = false;
          toast('附件保存失败，未提交，请重试');
        });
      }
      function saveItem(pp) {
        commitFormFiles(pp, function (ppf) {
          if (state.editId) S.itemUpdate(state.editId, ppf);
          else S.itemAdd(ppf);
          disposeFormFiles();
          closeSheet();
          toast(state.editId ? '已保存' : '已添加');
        });
      }
      /* 隐私加密写路径：敏感字段在写入 store 前加密（encryptPatch 幂等跳过已加密值）。
       * 未解锁时：敏感字段留空 = 保留原密文；录入新值必须先解锁，绝不落明文。 */
      if (privOn() && patch.ext && patch.ext.account) {
        var SF = P.SENSITIVE_FIELDS;
        if (!privUn()) {
          var orig = state.editId && S.item(state.editId) ? (S.item(state.editId).ext.account || {}) : {};
          for (var si = 0; si < SF.length; si++) {
            var fName = SF[si], fVal = patch.ext.account[fName], oVal = orig[fName];
            if (fVal && !isEncStr(fVal)) { toast('已锁定：请先解锁再录入敏感内容'); return; }
            if (!fVal && isEncStr(oVal)) patch.ext.account[fName] = oVal; // 未改动：保留原密文
          }
        }
        $('fSave').disabled = true;
        P.encryptPatch(patch).then(function (enc) { saveItem(enc); }).catch(function () {
          $('fSave').disabled = false;
          toast('加密失败，未保存');
        });
        return;
      }
      saveItem(patch);
    });
  }

  function openRenew(it) {
    var html = '<div class="f-row"><label class="f-label">续期时长（以当前到期日 ' + esc(it.end || S.todayStr()) + ' 为基准）</label>' +
      '<div class="f-grid3">' +
      '<input id="r_n" type="number" min="1" value="1">' +
      '<select id="r_u"><option value="y">年</option><option value="m">月</option><option value="d">天</option></select>' +
      '<button class="btn primary" id="r_ok">确定</button></div></div>' +
      '<div class="sheet-actions"><button class="btn" id="r_cancel">取消</button></div>';
    openSheet(html);
    $('r_ok').addEventListener('click', function () {
      var ne = S.renewItem(it.id, +$('r_n').value || 1, $('r_u').value);
      toast('已续期至 ' + ne);
      openDetail(it.id);
    });
    $('r_cancel').addEventListener('click', function () { openDetail(it.id); });
  }

  /* ---------- 分类 / 角色表单 ---------- */
  function openCatForm(catId) {
    var c = catId ? S.cat(catId) : null;
    var html = '<div class="f-row"><label class="f-label">图标</label><div class="icon-pick" id="cp_icons">' +
      S.ICONS.map(function (ic) {
        return '<button data-i="' + ic + '" class="' + (c && c.icon === ic ? 'on' : (!c && ic === '📦' ? 'on' : '')) + '">' + ic + '</button>';
      }).join('') + '</div></div>';
    html += '<div class="f-row"><label class="f-label">颜色</label><div class="color-pick" id="cp_colors">' +
      S.PALETTE.map(function (col) {
        return '<button data-c="' + col + '" style="background:' + col + '" class="' + (c && c.color === col ? 'on' : '') + '"></button>';
      }).join('') + '</div></div>';
    html += '<div class="f-row"><label class="f-label">分类名称 *</label><input id="cp_name" value="' + esc(c ? c.name : '') + '" maxlength="12" placeholder="如 宠物资料"></div>';
    html += '<div class="f-row"><label class="f-label">首页快捷入口</label><select id="cp_quick">' +
      '<option value="1"' + (c && c.quick || !c ? ' selected' : '') + '>显示</option>' +
      '<option value="0"' + (c && !c.quick ? ' selected' : '') + '>不显示</option></select></div>';
    html += '<div class="sheet-actions"><button class="btn" id="cp_cancel">取消</button>' +
      '<button class="btn primary" id="cp_save">保存</button></div>';
    var selIcon = c ? c.icon : '📦';
    var selColor = c ? c.color : S.PALETTE[0];
    openSheet(html);
    $('sheetBody').querySelectorAll('#cp_icons button').forEach(function (b) {
      b.addEventListener('click', function () {
        $('sheetBody').querySelectorAll('#cp_icons button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on'); selIcon = b.getAttribute('data-i');
      });
    });
    $('sheetBody').querySelectorAll('#cp_colors button').forEach(function (b) {
      b.addEventListener('click', function () {
        $('sheetBody').querySelectorAll('#cp_colors button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on'); selColor = b.getAttribute('data-c');
      });
    });
    $('cp_cancel').addEventListener('click', closeSheet);
    $('cp_save').addEventListener('click', function () {
      var name = $('cp_name').value.trim();
      if (!name) { toast('请填写分类名称'); return; }
      if (c) S.catUpdate(c.id, { name: name, icon: selIcon, color: selColor, quick: $('cp_quick').value === '1' });
      else {
        var nid = S.catAdd({ name: name, icon: selIcon, color: selColor, quick: $('cp_quick').value === '1' });
        if (!nid) { toast('分类标识重复，请重试'); return; }
      }
      closeSheet();
      toast('已保存');
    });
  }

  /* ---------- v1.7.0 删除分类（名下有记录时引导迁移） ----------
   * 需求：删除分类前检查数据，提示"该分类下存在数据"并提供【移动到其他分类】选项。
   * 流程：选目标分类 → catMoveItems 批量迁移 → catRemove 逻辑删除（多端同步收敛）。 */
  function openCatMoveDelete(catId, n) {
    var c = S.cat(catId);
    if (!c || c.del) return;
    /* 迁移目标候选：其他未删除且启用中的分类（内置/自定义均可） */
    var targets = S.activeCats().filter(function (x) { return x.id !== catId; });
    if (!targets.length) { toast('没有其他分类可迁移，请先新增分类'); return; }
    var html = '<div class="priv-note">分类「' + esc(c.name) + '」下存在 <b>' + n + '</b> 项家当数据，无法直接删除。' +
      '选择目标分类，这 ' + n + ' 项家当将全部移动过去，然后删除该分类。</div>' +
      '<div class="f-row"><label class="f-label">移动到</label><select id="cmd_target">' +
      targets.map(function (x) {
        return '<option value="' + x.id + '">' + x.icon + ' ' + esc(x.name) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="sheet-actions"><button class="btn" id="cmd_cancel">取消</button>' +
      '<button class="btn danger" id="cmd_ok">移动 ' + n + ' 项并删除分类</button></div>';
    openSheet(html);
    $('cmd_cancel').addEventListener('click', closeSheet);
    $('cmd_ok').addEventListener('click', function () {
      var dst = $('cmd_target').value;
      var moved = S.catMoveItems(catId, dst);
      if (!moved) { toast('迁移失败，请重试'); return; }
      if (!S.catRemove(catId)) { toast('删除失败'); return; }
      closeSheet();
      toast('已移动 ' + moved + ' 项家当并删除分类');
    });
  }

  /* ---------- 附件上传 ---------- */
  /* v1.6.0：fileInput 按 attachTarget 分发——'detail' 详情直传（原行为），
   * 'form' 表单暂存（保存时才落盘，取消零残留）；cameraInput 提供拍照入口 */
  var attachTarget = null;
  // 表单暂存附件 {file, url(本地预览 objectURL), name, note}
  var formFiles = [];
  function disposeFormFiles() {
    formFiles.forEach(function (f) { if (f.url) { try { URL.revokeObjectURL(f.url); } catch (e) { /* 忽略 */ } } });
    formFiles = [];
    var g = $('f_attGrid');
    if (g) g.innerHTML = '';
  }
  function renderFormFiles() {
    var g = $('f_attGrid');
    if (!g) return;
    if (!formFiles.length) { g.innerHTML = '<div class="f-att-empty">未添加，点下方按钮选择（最多 9 张）</div>'; return; }
    g.innerHTML = formFiles.map(function (f, i) {
      var isPdf = f.mime === 'application/pdf';
      return '<div class="att" data-fi="' + i + '">' +
        (isPdf ? '<div class="att-pdf">📄</div>' : '<img class="att-img" src="' + esc(f.url) + '" alt="">') +
        '<button class="att-del" data-fdeli="' + i + '" title="移除">✕</button>' +
        '<input class="att-note-in" data-fnotei="' + i + '" maxlength="60" placeholder="备注" value="' + esc(f.note || '') + '">' +
        '<div class="att-name">' + esc(f.name) + '</div></div>';
    }).join('');
  }
  function addFormFiles(files) {
    files.forEach(function (file) {
      if (formFiles.length >= 9) { toast('单次最多添加 9 个附件'); return; }
      var url = '';
      if (file.type && file.type.indexOf('image/') === 0) {
        try { url = URL.createObjectURL(file); } catch (e) { /* 忽略 */ }
      }
      formFiles.push({ file: file, url: url, name: file.name || '', note: '', mime: file.type || '', size: file.size || 0 });
    });
    renderFormFiles();
  }
  // 详情页直传（原 v1.5.0 行为）：逐张 F.save 落盘 + 并入记录 files
  function uploadDetailFiles(files) {
    var it = S.item(state.detailId);
    if (!it) return;
    var catKey = it.key || 'other';
    var seq = Promise.resolve();
    var n = 0;
    files.forEach(function (file) {
      seq = seq.then(function () {
        return F.save('pic/belonging/' + catKey, file, file.name).then(function (meta) {
          var cur = S.item(state.detailId);
          if (!cur) return;
          var fs = (cur.files || []).slice();
          fs.push(meta);
          S.itemUpdate(cur.id, { files: fs });
          n++;
        });
      });
    });
    seq.then(function () {
      toast('已添加 ' + n + ' 个附件' + (hosted ? '，后台上传 NAS' : '（本地保存）'));
      var cur = S.item(state.detailId);
      if (cur) openDetail(cur.id);
    }).catch(function () { toast('附件保存失败'); });
  }
  function dispatchPickFiles(files) {
    if (!files.length) return;
    if (!F) { toast('当前环境不支持附件存储'); return; }
    if (attachTarget === 'form') addFormFiles(files);
    else uploadDetailFiles(files);
  }
  $('fileInput').addEventListener('change', function () {
    var files = Array.prototype.slice.call(this.files);
    this.value = '';
    dispatchPickFiles(files);
  });
  $('cameraInput').addEventListener('change', function () {
    var files = Array.prototype.slice.call(this.files);
    this.value = '';
    dispatchPickFiles(files);
  });
  // 找到挂着某附件的记录（上传成功回写 up 标记用）
  function itemWithFile(fid) {
    var arr = S.live();
    for (var i = 0; i < arr.length; i++) {
      var fs = arr[i].files || [];
      for (var j = 0; j < fs.length; j++) if (fs[j].id === fid) return arr[i];
    }
    return null;
  }
  /* 上传状态回调（fileservice）：角标就地刷新，不打断详情其他操作；
   * 成功后 S.fileMarkUp 单独回写 up=1（不碰 updatedAt，记录不在列表跳位），
   * 随同步分发 → 其他设备可经 NAS 直链显示同一附件 */
  if (F) F.onState(function (fid, st) {
    if (st.st === 'up') {
      var owner = itemWithFile(fid);
      if (owner) S.fileMarkUp(owner.id, fid);
    }
    var cell = document.querySelector('.att[data-f="' + fid + '"]');
    if (!cell) return;
    var badge = cell.querySelector('.att-up');
    if (!badge) return;
    if (st.st === 'uping') { badge.textContent = '上传中…'; badge.classList.add('uping'); badge.classList.remove('fail'); }
    else if (st.st === 'up') {
      badge.remove();
      var rb = cell.querySelector('[data-fretry]');
      if (rb) rb.remove();
    } else if (st.st === 'fail') {
      badge.textContent = '失败 ' + (st.err || '');
      badge.classList.add('fail');
      badge.classList.remove('uping');
    }
  });

  /* ---------- 迁移 ---------- */
  function doMigrate(force) {
    var res = S.runMigration(force);
    if (res.skipped) { toast('今日已迁移过，可在「我的」里重新执行'); return; }
    var info = res.info || (res.prev || {});
    toast('迁移完成：到期管家 ' + info.exp + ' 条 · 账号管家 ' + info.av + ' 条');
    refresh();
  }

  /* ---------- 备份 ---------- */
  function exportBackup() {
    var name = 'belonging-mgr_' + S.todayStr().replace(/-/g, '') + '_v' + VERSION + '.json';
    var json = S.exportJSON();
    if (window.AndroidBridge && window.AndroidBridge.saveBackup) {
      try {
        window.AndroidBridge.saveBackup(json, name);
        toast('已保存到 bak 目录：' + name);
        return;
      } catch (e) { /* 回退浏览器下载 */ }
    }
    var blob = new Blob([json], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    toast('已下载备份文件');
  }
  $('importInput').addEventListener('change', function () {
    var file = this.files[0];
    this.value = '';
    if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        S.importJSON(String(rd.result));
        toast('导入完成（按 ID 并集合并）');
        refresh();
      } catch (e) {
        toast('导入失败：' + (e && e.message || '文件格式不对'));
      }
    };
    rd.readAsText(file, 'utf-8');
  });

  /* ---------- 视图切换 ---------- */
  function switchTab(tab) {
    state.tab = tab;
    if (tab === 'meds') state.member = ''; // 药箱家庭共享：进入时清掉遗留成员筛选
    ['due', 'all', 'meds', 'me'].forEach(function (t) {
      $('tab-' + t).classList.toggle('on', t === tab);
      $('view-' + t).classList.toggle('active', t === tab);
    });
    refresh();
  }

  /* ---------- 总刷新 ---------- */
  function refresh() {
    renderHeader();
    if (window.BL.syncCalendar) window.BL.syncCalendar(); // 到期事项 → 日历对账（签名去重，无变化零开销）
    if (window.XJWidget) window.XJWidget.push(); // 数据/视图变化 → 同步刷新桌面小组件（同一 JSON 数据源）
    if (state.tab === 'due') renderDue();
    else if (state.tab === 'all') renderAll();
    else if (state.tab === 'meds') renderMeds();
    else renderMe();
  }

  /* ---------- 事件绑定 ---------- */
  $('tab-due').addEventListener('click', function () { switchTab('due'); });
  $('tab-all').addEventListener('click', function () { switchTab('all'); });
  $('tab-meds').addEventListener('click', function () { switchTab('meds'); });
  $('tab-me').addEventListener('click', function () { switchTab('me'); });
  $('btnSearch').addEventListener('click', function () {
    state.searchOpen = !state.searchOpen;
    if (!state.searchOpen) { state.search = ''; $('searchInput').value = ''; }
    renderHeader(); refresh();
  });
  $('searchInput').addEventListener('input', function () {
    state.search = this.value.trim();
    refresh();
  });
  $('fab').addEventListener('click', function () { openForm(null); });
  $('btnHome').addEventListener('click', function () { location.href = '../../index.html'; });
  $('privBanner').addEventListener('click', function () { openUnlockSheet(); });
  $('sheetMask').addEventListener('click', function (e) {
    if (e.target === this) { disposeFormFiles(); closeSheet(); } // 与「取消」同口径清理草稿附件
  });
  $('modalCancel').addEventListener('click', closeModal);
  $('modalOk').addEventListener('click', function () {
    /* v1.8.1 修复：closeModal() 内部把 modalCb 置 null，旧实现先关窗再读 modalCb
     * 恒为 null → 所有确认回调（删分类/删家当/清除已处理/迁移确认等）静默不执行，
     * 表现为「点了确定没反应、分类删不掉」。先暂存回调再关窗。 */
    var cb = modalCb;
    closeModal();
    if (cb) cb();
  });

  function bindList(wrapId) {
    $(wrapId).addEventListener('click', function (e) {
      var t = e.target;
      var medMinus = t.closest('[data-medminus]');
      if (medMinus) { S.medAdjust(medMinus.getAttribute('data-medminus'), -1); return; }
      var medPlus = t.closest('[data-medplus]');
      if (medPlus) { S.medAdjust(medPlus.getAttribute('data-medplus'), 1); return; }
      /* 账号密码分类（旧账号管家交互平移）：星标置顶 / 眼睛显隐 / 复制 / 成员筛选片 */
      var accFav = t.closest('[data-accfav]');
      if (accFav) {
        var itF = S.item(accFav.getAttribute('data-accfav'));
        if (itF) accToggleFav(itF);
        return;
      }
      var accEye = t.closest('[data-acceye]');
      if (accEye) {
        var itE = S.item(accEye.getAttribute('data-acceye'));
        if (itE) accDoEye(itE);
        return;
      }
      var accCopy = t.closest('[data-acccopy]');
      if (accCopy) {
        var itC = S.item(accCopy.getAttribute('data-acccopy'));
        if (itC) accDoCopy(itC, accCopy.getAttribute('data-ct') || 'all');
        return;
      }
      var accChip = t.closest('[data-accrole]');
      if (accChip) {
        var av = accChip.getAttribute('data-accrole');
        state.accRole = (av === '__all') ? null : av;
        refresh(); return;
      }
      if (t.closest('[data-accaddrole]')) { openAccRoleSheet(); return; }
      var accCard = t.closest('.acc-card');
      if (accCard && accCard.getAttribute('data-aid')) {
        var itA = S.item(accCard.getAttribute('data-aid'));
        if (itA) openAccountForm(itA.id); // 点卡片其他区域 = 编辑（旧账号管家习惯）
        return;
      }
      var memChip = t.closest('#memberChips button');
      if (memChip) { state.member = memChip.getAttribute('data-m') || ''; refresh(); return; }
      var stChip = t.closest('#dueStatus button');
      if (stChip) { state.status = stChip.getAttribute('data-s'); refresh(); return; }
      if (t.closest('[data-sort]')) {
        var i = SORTS.map(function (p) { return p[0]; }).indexOf(state.sort);
        state.sort = SORTS[(i + 1) % SORTS.length][0];
        refresh(); return;
      }
      var batchBtn = t.closest('[data-batch]');
      if (batchBtn) {
        state.batch = !state.batch;
        state.selected = {};
        renderHeader(); refresh(); return;
      }
      var backBtn = t.closest('[data-back]');
      if (backBtn) { state.cat = ''; refresh(); return; }
      var catBtn = t.closest('[data-c]');
      if (catBtn) {
        state.cat = catBtn.getAttribute('data-c');
        state.accRole = null; // 进入分类重置账号成员片
        state.batch = false; state.selected = {};
        refresh(); return;
      }
      var card = t.closest('.item-card');
      if (card && card.getAttribute('data-id')) {
        var id = card.getAttribute('data-id');
        if (state.batch) {
          if (state.selected[id]) delete state.selected[id];
          else state.selected[id] = 1;
          refresh();
        } else if (state.tab === 'meds') openDetail(id);
        else openDetail(id);
      }
    });
  }
  bindList('dueWrap');
  bindList('allWrap');
  bindList('medsWrap');

  $('meWrap').addEventListener('click', function (e) {
    var t = e.target;
    var catUp = t.closest('[data-catup]');
    if (catUp) { S.catMove(catUp.getAttribute('data-catup'), -1); return; }
    var catDown = t.closest('[data-catdown]');
    if (catDown) { S.catMove(catDown.getAttribute('data-catdown'), 1); return; }
    var catEdit = t.closest('[data-catedit]');
    if (catEdit) { openCatForm(catEdit.getAttribute('data-catedit')); return; }
    var catDel = t.closest('[data-catdel]');
    if (catDel) {
      var cid = catDel.getAttribute('data-catdel');
      var c = S.cat(cid);
      if (!c || c.del) return;
      /* v1.8.0 权限放开（2027-01-01 需求二）：内置/自定义分类均可删除；
       * 名下有记录 → 弹窗引导「移动到其他分类」或取消，防数据孤立 */
      var n = S.catCount(cid);
      if (n > 0) { openCatMoveDelete(cid, n); return; } // 名下有记录：弹窗引导迁移
      confirmDo('删除分类', '删除分类「' + c.name + '」？删除会多端同步，记录数据不受影响。', true, function () {
        if (S.catRemove(cid)) toast('已删除');
        else toast('删除失败');
      });
      return;
    }
    if (t.closest('#opAddCat')) { openCatForm(null); return; }
    if (t.closest('#opMigrate')) {
      confirmDo('重新迁移', '将再次读取到期管家/账号管家本地数据并合并（同 ID 自动跳过，旧数据保留不动）。继续？', false, function () {
        doMigrate(true);
      });
      return;
    }
    if (t.closest('#opExport')) { exportBackup(); return; }
    if (t.closest('#opImport')) { $('importInput').click(); return; }
    if (t.closest('#opPriv')) { openPrivSheet(); return; }
    if (t.closest('#opClearDone')) {
      var done = S.live().filter(function (it) { return it.done; });
      confirmDo('清除已处理', '将逻辑删除 ' + done.length + ' 条已处理记录并同步。确定？', true, function () {
        done.forEach(function (it) { S.itemRemove(it.id); });
        toast('已清除');
      });
      return;
    }
  });

  $('bbDone').addEventListener('click', function () {
    var ids = Object.keys(state.selected);
    if (!ids.length) { toast('请先勾选家当'); return; }
    ids.forEach(function (id) { S.itemUpdate(id, { done: 1 }); });
    toast('已处理 ' + ids.length + ' 项');
    state.batch = false; state.selected = {};
    renderHeader(); refresh();
  });
  $('bbDel').addEventListener('click', function () {
    var ids = Object.keys(state.selected);
    if (!ids.length) { toast('请先勾选家当'); return; }
    confirmDo('批量删除', '将逻辑删除 ' + ids.length + ' 项家当并同步到其他设备。确定？', true, function () {
      ids.forEach(function (id) { S.itemRemove(id); });
      toast('已删除 ' + ids.length + ' 项');
      state.batch = false; state.selected = {};
      renderHeader(); refresh();
    });
  });
  $('bbCancel').addEventListener('click', function () {
    state.batch = false; state.selected = {};
    renderHeader(); refresh();
  });

  /* ---------- 启动 ---------- */
  function boot() {
    $('dataVer').textContent = 'v' + VERSION;
    S.onChange = refresh;
    // 配额溢出提示（2026-12-31 体检）：此前 onQuota 未接线，localStorage 写满静默丢数据
    S.onQuota = function () { toast('存储空间不足，最新修改可能未保存，请清理数据或导出备份'); };
    if (window.XJSync) {
      window.XJSync.init();
      window.XJSync.onChange = refresh;
    }
    // 首次打开自动迁移旧模块数据（只读复制，幂等）
    if (!S.migrationInfo()) {
      setTimeout(function () { doMigrate(false); }, 600);
    }
    if (F && hosted) F.uploadSoon();
    if (window.BL.syncCalendar) window.BL.syncCalendar(); // 启动即对账一次（迁移/远端合并后的存量）
    applyDeepLink();
    switchTab(state.tab);
  }

  /* 深链（桌面小组件/主页跳转）：?cat=<分类id|key> → 家当视图定位分类；?open=<记录id> → 自动打开详情 */
  function applyDeepLink() {
    if (location.search.indexOf('=') < 0) return;
    try {
      var qs = new URLSearchParams(location.search);
      var cat = qs.get('cat'), openId = qs.get('open');
      if (cat) {
        var c = S.cat(cat) || S.catByKey(cat);
        if (c) { state.cat = c.id; state.tab = 'all'; }
      }
      if (openId) {
        var target = S.item(openId);
        if (target && !target.del) setTimeout(function () { openDetail(openId); }, 350);
      }
    } catch (e) { /* 参数异常忽略 */ }
  }
  boot();
})();
