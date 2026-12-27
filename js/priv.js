/* ===== 家当管理 · 隐私加密（可选功能） =====
 * 设计：.doc/家当管理与健康中心设计方案.md §7 —— WebCrypto AES-GCM 可选加密，
 *   口令派生密钥，NAS/备份只存密文（'enc:v1:' 前缀字符串，同步协议零改动）。
 * 原理：
 *   1) 口令 + 随机盐(16B) 经 PBKDF2(SHA-256, 150000 次迭代) 派生 AES-GCM 256 密钥；
 *   2) 校验值 check = 对固定字符串 bl-priv-check-v1 的密文，与盐一起存
 *      localStorage bl_priv_v1 = {salt, check}；解锁 = 重新派生密钥并解开 check
 *      （口令错 → GCM 校验失败 → 解锁失败，不产生任何数据改动）；
 *   3) 密钥只存内存 + sessionStorage（bl_priv_key_v1 原始密钥字节），关闭页面后
 *      需重新输入口令解锁；绝不落 localStorage 明文；
 *   4) 密文格式 'enc:v1:' + base64(iv 12B) + ':' + base64(GCM 密文)，随机 IV 每次加密
 *      都不同；写入路径幂等：已是 'enc:v1:' 前缀的值绝不二次加密；
 *   5) WebCrypto 不可用（http 非 localhost 旧 WebView）时 available()=false，
 *      界面禁用该功能，保证数据不会变得不可恢复。
 * 敏感字段判定规则（宁可少、不可误伤普通文本）：
 *   仅 item.key === 'account'（内置「账号密码」分类，含迁移自账号管家的记录）的
 *   ext.account 下四个专用字段：account(登录账号) / password(密码) /
 *   hint(密码提示) / mfa(二次验证密钥)。登录地址 url 是公开信息、role/relatedId 是
 *   内部关联字段、证件号/合同编号/备注/标签等普通文本字段一律不加密。
 * 批量操作（迁移存量 / 改密重加密 / 关闭解密）都要求先解锁，任何一步解密失败
 * 立即中止且不改数据，防止数据不可恢复。
 */
window.BL = window.BL || {};
window.BLP = (function () {
  'use strict';

  var LS_KEY = 'bl_priv_v1';        // localStorage：{salt: b64, check: 密文}
  var SS_KEY = 'bl_priv_key_v1';    // sessionStorage：原始密钥字节 b64
  var PREFIX = 'enc:v1:';
  var CHECK_TEXT = 'bl-priv-check-v1';
  var ITER = 150000;
  var SENSITIVE = ['account', 'password', 'hint', 'mfa']; // ext.account 内的敏感字段

  var memKey = null;  // CryptoKey（仅内存）
  var rawKey = null;  // Uint8Array 原始密钥字节（sessionStorage 持久化用），null = 未解锁

  /* ---------- 基础工具 ---------- */
  function subtle() {
    return (window.crypto && window.crypto.subtle) ? window.crypto.subtle : null;
  }
  function available() { return !!subtle(); }
  function b64FromBytes(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function bytesFromB64(b64) {
    var s = atob(b64), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  /* UTF-8 编解码：优先 TextEncoder/TextDecoder，老 WebView 退化 encodeURIComponent 方案 */
  function strToBytes(s) {
    if (window.TextEncoder) return new TextEncoder().encode(String(s));
    var esc = encodeURIComponent(String(s)), out = [];
    for (var i = 0; i < esc.length; i++) {
      if (esc.charAt(i) === '%') { out.push(parseInt(esc.substr(i + 1, 2), 16)); i += 2; }
      else out.push(esc.charCodeAt(i));
    }
    return new Uint8Array(out);
  }
  function bytesToStr(bytes) {
    if (window.TextDecoder) {
      try { return new TextDecoder('utf-8').decode(bytes); } catch (e) { /* 退化 */ }
    }
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += '%' + ('0' + bytes[i].toString(16)).slice(-2);
    try { return decodeURIComponent(s); } catch (e) { return ''; }
  }
  function randBytes(n) {
    var out = new Uint8Array(n);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(out);
    else for (var i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
    return out;
  }
  function isEnc(s) { return typeof s === 'string' && s.indexOf(PREFIX) === 0; }

  /* ---------- 密钥派生与加解密 ---------- */
  function deriveKey(pass, saltBytes) {
    var st = subtle();
    return st.importKey('raw', strToBytes(pass), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return st.deriveKey(
        { name: 'PBKDF2', salt: saltBytes, iterations: ITER, hash: 'SHA-256' },
        base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    });
  }
  function exportRaw(key) {
    return subtle().exportKey('raw', key).then(function (buf) { return new Uint8Array(buf); });
  }
  function encWithKey(key, text) {
    var iv = randBytes(12);
    return subtle().encrypt({ name: 'AES-GCM', iv: iv }, key, strToBytes(text)).then(function (ct) {
      return PREFIX + b64FromBytes(new Uint8Array(iv)) + ':' + b64FromBytes(new Uint8Array(ct));
    });
  }
  function decWithKey(key, encText) {
    var body = String(encText).slice(PREFIX.length);
    var sep = body.indexOf(':');
    if (sep < 0) return Promise.reject(new Error('bad format'));
    var iv = bytesFromB64(body.slice(0, sep));
    var ct = bytesFromB64(body.slice(sep + 1));
    return subtle().decrypt({ name: 'AES-GCM', iv: iv }, key, ct).then(bytesToStr);
  }

  /* ---------- 密钥存取（内存 + sessionStorage） ---------- */
  function setKey(cryptoKey, bytes) {
    memKey = cryptoKey; rawKey = bytes;
    try { sessionStorage.setItem(SS_KEY, b64FromBytes(bytes)); } catch (e) { /* 隐私模式忽略 */ }
  }
  function clearKey() {
    memKey = null; rawKey = null;
    try { sessionStorage.removeItem(SS_KEY); } catch (e) { /* 忽略 */ }
  }
  /* boot 时从 sessionStorage 恢复密钥（页面未关闭期间免重输；关页后 sessionStorage 清空） */
  function restoreSession() {
    if (rawKey || !available()) return;
    var b64;
    try { b64 = sessionStorage.getItem(SS_KEY); } catch (e) { b64 = null; }
    if (!b64) return;
    try {
      subtle().importKey('raw', bytesFromB64(b64), { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
        .then(function (k) {
          memKey = k; rawKey = bytesFromB64(b64);
          // 密钥恢复后通知界面刷新（app.js 已挂 store.onChange），隐藏锁定横幅
          if (window.BL.store && typeof window.BL.store.onChange === 'function') window.BL.store.onChange();
        })
        .catch(function () { try { sessionStorage.removeItem(SS_KEY); } catch (e2) { /* 忽略 */ } });
    } catch (e) { /* 损坏数据：忽略 */ }
  }

  /* ---------- 状态 ---------- */
  function meta() {
    try {
      var o = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      return (o && o.salt && o.check) ? o : null;
    } catch (e) { return null; }
  }
  function enabled() { return meta() !== null; }
  function unlocked() { return rawKey !== null && memKey !== null; }
  function status() { return { available: available(), enabled: enabled(), unlocked: unlocked() }; }

  /* ---------- 启用 / 解锁 / 锁定 ---------- */
  function enable(pass) {
    if (!available()) return Promise.reject(new Error('当前环境不支持加密'));
    if (enabled()) return Promise.reject(new Error('已启用加密'));
    pass = String(pass || '');
    if (pass.length < 6) return Promise.reject(new Error('口令至少 6 位'));
    var salt = randBytes(16), k = null;
    return deriveKey(pass, salt).then(function (key) {
      k = key;
      return encWithKey(k, CHECK_TEXT);
    }).then(function (check) {
      try { localStorage.setItem(LS_KEY, JSON.stringify({ salt: b64FromBytes(salt), check: check })); }
      catch (e) { return Promise.reject(new Error('保存加密配置失败')); }
      return exportRaw(k);
    }).then(function (bytes) {
      setKey(k, bytes);
      return true;
    });
  }
  function unlock(pass) {
    var m = meta();
    if (!available() || !m) return Promise.resolve(false);
    var k = null;
    return deriveKey(pass, bytesFromB64(m.salt)).then(function (key) {
      k = key;
      return decWithKey(k, m.check);
    }).then(function (text) {
      if (text !== CHECK_TEXT) return false; // 口令错：GCM 校验失败或内容不符
      return exportRaw(k).then(function (bytes) { setKey(k, bytes); return true; });
    }).catch(function () { return false; });
  }
  function lock() { clearKey(); }

  /* ---------- 单值加解密（幂等） ---------- */
  function encryptValue(text) {
    text = String(text == null ? '' : text);
    if (!text || isEnc(text)) return Promise.resolve(text); // 空 / 已是密文：原样返回（幂等，绝不双层加密）
    if (!unlocked()) return Promise.resolve(text);          // 未解锁：不碰数据（app 层应先拦截提示解锁）
    return encWithKey(memKey, text).catch(function () { return text; });
  }
  /* 返回解密后的明文；非密文原样返回；锁定或校验失败返回 null（界面显示 🔒 已加密） */
  function decryptValue(text) {
    if (!isEnc(text)) return Promise.resolve(String(text == null ? '' : text));
    if (!unlocked()) return Promise.resolve(null);
    return decWithKey(memKey, text).catch(function () { return null; });
  }

  /* ---------- 记录级判定与批量 ---------- */
  function storeRef() { return window.BL && window.BL.store; }
  /* 敏感字段判定规则见文件头注释：仅账号密码分类的 ext.account 四字段 */
  function isSensitiveItem(it) {
    return !!(it && it.key === 'account' && it.ext && it.ext.account && !it.del);
  }
  /* 批量操作（迁移/改密/关闭）用：包含已逻辑删除的记录，
   * 保证关闭加密后 store 里不残留任何孤儿密文（换口令后旧密文不可解） */
  function sensitiveItemAll(it) {
    return !!(it && it.key === 'account' && it.ext && it.ext.account);
  }
  /* 解密一条记录的敏感字段 → {account,password,hint,mfa}（仅含解密成功的）；锁定/非敏感返回 null */
  function decryptItem(it) {
    if (!isSensitiveItem(it) || !unlocked()) return Promise.resolve(null);
    var a = it.ext.account, out = {}, chain = Promise.resolve();
    SENSITIVE.forEach(function (f) {
      chain = chain.then(function () {
        return decryptValue(a[f]).then(function (v) { if (v !== null) out[f] = v; });
      });
    });
    return chain.then(function () { return out; });
  }
  /* 表单保存前的写路径加密：只处理 patch.ext.account 的敏感字段（幂等跳过密文/空值） */
  function encryptPatch(patch) {
    var ext = patch && patch.ext;
    if (!ext || !ext.account) return Promise.resolve(patch);
    var src = ext.account, out = {}, chain = Promise.resolve();
    SENSITIVE.forEach(function (f) {
      var v = src[f];
      if (typeof v !== 'string' || !v || isEnc(v)) return;
      chain = chain.then(function () {
        return encryptValue(v).then(function (enc) { out[f] = enc; });
      });
    });
    return chain.then(function () {
      var changed = false;
      SENSITIVE.forEach(function (f) { if (out[f] !== undefined && out[f] !== src[f]) changed = true; });
      if (!changed) return patch;
      var acc = {}, k;
      for (k in src) acc[k] = src[k];
      SENSITIVE.forEach(function (f) { if (out[f] !== undefined) acc[f] = out[f]; });
      var ext2 = {};
      for (k in ext) ext2[k] = ext[k];
      ext2.account = acc;
      var patch2 = {};
      for (k in patch) patch2[k] = patch[k];
      patch2.ext = ext2;
      return patch2;
    });
  }
  function persistItems(st) {
    if (st && typeof st.persistPrivacy === 'function') st.persistPrivacy();
  }
  /* 启用瞬间批量加密存量明文（一次性，幂等：已加密的跳过）。返回加密处数。 */
  function migrateAll() {
    var st = storeRef();
    if (!st || !unlocked()) return Promise.resolve(0);
    var plain = [];
    st.items.forEach(function (it) {
      if (!sensitiveItemAll(it)) return;
      var a = it.ext.account;
      SENSITIVE.forEach(function (f) {
        if (typeof a[f] === 'string' && a[f] && !isEnc(a[f])) plain.push({ a: a, f: f });
      });
    });
    if (!plain.length) return Promise.resolve(0);
    var chain = Promise.resolve(), n = 0;
    plain.forEach(function (p) {
      chain = chain.then(function () {
        return encryptValue(p.a[p.f]).then(function (enc) {
          if (isEnc(enc)) { p.a[p.f] = enc; n++; }
        });
      });
    });
    return chain.then(function () { if (n) persistItems(st); return n; });
  }
  /* 把所有敏感密文解成明文清单（供改密重加密 / 关闭解密）；任一解密失败即中止抛错，不动数据 */
  function collectPlain(st) {
    var plain = [];
    if (!st) return Promise.resolve(plain);
    st.items.forEach(function (it) {
      if (!sensitiveItemAll(it)) return;
      var a = it.ext.account;
      SENSITIVE.forEach(function (f) {
        if (isEnc(a[f])) plain.push({ a: a, f: f, v: a[f] });
      });
    });
    var chain = Promise.resolve();
    plain.forEach(function (p) {
      chain = chain.then(function () {
        return decryptValue(p.v).then(function (v) {
          if (v === null) throw new Error('解密失败（口令或数据不匹配），已中止且数据未改动');
          p.v = v;
        });
      });
    });
    return chain.then(function () { return plain; });
  }
  function rewrite(plain, st) {
    var chain = Promise.resolve(), n = 0;
    plain.forEach(function (p) {
      chain = chain.then(function () { p.a[p.f] = p.v; n++; return Promise.resolve(); });
    });
    return chain.then(function () { if (n) persistItems(st); return n; });
  }
  /* 用「当前已解锁密钥」把明文清单批量加密（改密换新密钥后调用） */
  function reencryptAll(plain, st) {
    var chain = Promise.resolve(), n = 0;
    plain.forEach(function (p) {
      chain = chain.then(function () {
        return encryptValue(p.v).then(function (enc) {
          if (!isEnc(enc)) throw new Error('重加密失败，已中止且数据未改动');
          p.a[p.f] = enc; n++;
        });
      });
    });
    return chain.then(function () { if (n) persistItems(st); return n; });
  }
  /* 改密：验证旧口令 → 解密全部敏感密文 → 换新盐新密钥 → 新密钥批量重加密 */
  function changePass(oldPass, newPass) {
    var st = storeRef(), m = meta();
    if (!available() || !m) return Promise.reject(new Error('未启用加密'));
    if (String(newPass || '').length < 6) return Promise.reject(new Error('新口令至少 6 位'));
    return deriveKey(oldPass, bytesFromB64(m.salt)).then(function (k) {
      return decWithKey(k, m.check).catch(function () { throw new Error('旧口令不正确'); });
    }).then(function (t) {
      if (t !== CHECK_TEXT) throw new Error('旧口令不正确');
      if (!unlocked()) throw new Error('请先解锁后再修改口令');
      return collectPlain(st);
    }).then(function (plain) {
      var salt = randBytes(16), k2 = null;
      return deriveKey(newPass, salt).then(function (nk) {
        k2 = nk;
        return encWithKey(k2, CHECK_TEXT);
      }).then(function (check) {
        try { localStorage.setItem(LS_KEY, JSON.stringify({ salt: b64FromBytes(salt), check: check })); }
        catch (e) { return Promise.reject(new Error('保存加密配置失败，口令未变更')); }
        return exportRaw(k2);
      }).then(function (bytes) {
        setKey(k2, bytes);
        return reencryptAll(plain, st); // 新密钥批量重加密（区别于关闭时的回写明文）
      });
    });
  }
  /* 关闭加密：验证口令 → 全部解密回明文 → 清配置与密钥。任一步失败中止（数据不动）。 */
  function disable(pass) {
    var st = storeRef(), m = meta();
    if (!m) return Promise.reject(new Error('未启用加密'));
    return deriveKey(pass, bytesFromB64(m.salt)).then(function (k) {
      return decWithKey(k, m.check).catch(function () { throw new Error('口令不正确'); });
    }).then(function (t) {
      if (t !== CHECK_TEXT) throw new Error('口令不正确');
      if (!unlocked()) throw new Error('请先解锁后再关闭加密');
      return collectPlain(st);
    }).then(function (plain) {
      return rewrite(plain, st);
    }).then(function (n) {
      clearKey();
      try { localStorage.removeItem(LS_KEY); } catch (e) { /* 忽略 */ }
      return n;
    });
  }

  restoreSession();

  return {
    PREFIX: PREFIX,
    SENSITIVE_FIELDS: SENSITIVE,
    available: available,
    enabled: enabled,
    unlocked: unlocked,
    status: status,
    isEnc: isEnc,
    isSensitiveItem: isSensitiveItem,
    enable: enable,
    unlock: unlock,
    lock: lock,
    encryptValue: encryptValue,
    decryptValue: decryptValue,
    decryptItem: decryptItem,
    encryptPatch: encryptPatch,
    migrateAll: migrateAll,
    changePass: changePass,
    disable: disable
  };
})();
