// 安心桃選 v9｜GitHub Pages 前端（無建置工具；原生 ES 模組）
// 身分：Google Identity Services → ID token 只用一次換發後端會話憑證（v9.1，滑動續期）；憑證與表單草稿存在 sessionStorage（全部分頁關閉即清）。
// v9.2：同網站其他分頁仍登入中時，新分頁經 BroadcastChannel 取得同一會話憑證，免重登；任一分頁按「登出」即全部分頁登出；開頁時後端暫時連不上不再清除有效憑證。
import { FIELD_ZH } from './labels.js';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const live = (t) => { const el = $('#live'); el.textContent = ''; setTimeout(() => { el.textContent = t; }, 30); };
const store = { get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }, del(k) { try { sessionStorage.removeItem(k); } catch (e) {} } };
// v9.6：前端建置識別＝本檔將此行引號內值換為 64 個 0 後之 SHA-256（build_v96.py 寫入）
const FRONT_BUILD_ID = '1233e70fe38ab214ebe6923b090e4043d69ce913517c179eee63cb8eef11ca65';
const S = { attest: null, release: null, cfg: null, token: null, session: null, me: null, reauth: null, view: 'board', parse: null, result: null, board: null, draft: {} };
// ── v9.2 分頁間共享會話憑證（只在同一瀏覽器、同網站、且至少一個已登入分頁仍開著時生效）
const SESS_CH = (() => { try { return new BroadcastChannel('anshin_v9_sess_share'); } catch (e) { return null; } })();
const TRANSIENT_CODES = ['NETWORK', 'TIMEOUT', 'SERVER_ERROR', 'BUSY', 'RATE_LIMIT'];
const sessValid = (s) => !!(s && typeof s.token === 'string' && s.token && s.expires_at > Date.now());
const sessSub = (tok) => { try { const p = String(tok || '').split('.')[0].replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(atob(p + '==='.slice((p.length + 3) % 4))).s || null; } catch (e) { return null; } };
function sessBroadcast(type, sess) { try { if (SESS_CH) SESS_CH.postMessage({ type, sess: sess || null }); } catch (e) {} }
function sessAskPeers(ms) {
  return new Promise((resolve) => {
    if (!SESS_CH) { resolve(null); return; }
    let done = false;
    const on = (ev) => { const d = ev.data || {}; if (d.type === 'give' && sessValid(d.sess)) fin(d.sess); };
    const fin = (v) => { if (done) return; done = true; SESS_CH.removeEventListener('message', on); resolve(v); };
    SESS_CH.addEventListener('message', on);
    sessBroadcast('ask');
    setTimeout(() => fin(null), ms || 700);
  });
}
if (SESS_CH) SESS_CH.addEventListener('message', (ev) => {
  const d = ev.data || {};
  if (d.type === 'ask') { if (S.me && sessValid(S.session)) sessBroadcast('give', S.session); return; }
  if (d.type === 'renew') {   // 他分頁續期：同一帳號且到期較晚才採用
    if (S.me && sessValid(d.sess) && S.session && sessSub(d.sess.token) && sessSub(d.sess.token) === sessSub(S.session.token) && d.sess.expires_at > S.session.expires_at) {
      S.session = d.sess; store.set('anshin_v9_sess', JSON.stringify(d.sess)); sessTick();
    }
    return;
  }
  if (d.type === 'signout' && S.me) signOut('已於其他分頁登出。', true);
});
const VIEWS = ['board', 'assess', 'dash', 'learn'];
const ROC7 = /^1\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/;
function phiScan(text) {
  const hits = [];
  text = String(text).replace(/\d{7,}(?=\s*(?:MIU|IU|units?|U|萬?單位)(?![A-Za-z]))/gi, '');   // v11.9 G-11：IU／單位劑量不視為識別資料（與後端同規則）
  (String(text).match(/\d{7,}/g) || []).forEach((d) => { if (!ROC7.test(d)) hits.push(`連續 ${d.length} 位數字`); });
  if (/(^|[^A-Za-z])[A-Za-z][12ABCD89]\d{8}(?!\d)/.test(text)) hits.push('身分證或居留證樣式');
  if (/姓名|病歷號|身分證|出生日期|生日[:：]/.test(text)) hits.push('識別欄位字樣');
  return hits;
}

// ── 設定與登入
// ── v10.0 本機引擎（藍圖 v21.1 P1）：加密引擎包 → Web Worker 判讀；伺服器只發金鑰、收結果。不支援時改用伺服器分析（較慢）。
const ENG = { w: null, ready: null, seq: 0, pend: {}, info: null, fallback_zh: '' };
function engCall(m, tr) { return new Promise((res) => { const id = ++ENG.seq; ENG.pend[id] = res; ENG.w.postMessage(Object.assign({ id }, m), tr || []); }); }
function idb() { return new Promise((res) => { try { const r = indexedDB.open('anshin-engine', 1); r.onupgradeneeded = () => r.result.createObjectStore('pack'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch (e) { res(null); } }); }
async function idbGet(k) { const db = await idb(); if (!db) return null; return new Promise((res) => { try { const q = db.transaction('pack').objectStore('pack').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } }); }
async function idbPut(k, v) { const db = await idb(); if (!db) return; try { const st = db.transaction('pack', 'readwrite').objectStore('pack'); st.clear(); st.put(v, k); } catch (e) {} }
async function ensureEngine() {
  if (ENG.ready) return ENG.ready;
  ENG.ready = (async () => {
    const pk = S.release && S.release.pack;
    if (!pk || typeof Worker === 'undefined' || typeof DecompressionStream === 'undefined' || !window.crypto || !crypto.subtle) return { ok: false, error_zh: '此瀏覽器或網站版本不支援本機引擎' };
    const kr = await api('engine_key', { kid: pk.kid });
    if (!kr.ok) return kr;
    if (kr.code_build_id !== S.release.code_build_id) return { ok: false, error_zh: '後端與網站版本不同，無法啟用本機引擎' };
    let buf = await idbGet(pk.sha_cipher);
    if (!buf) { let r; try { r = await fetch(pk.file, { cache: 'no-store' }); } catch (e) { r = null; } if (!r || !r.ok) return { ok: false, error_zh: '引擎包下載失敗' }; buf = await r.arrayBuffer(); idbPut(pk.sha_cipher, buf); }
    ENG.w = new Worker('assets/engine-worker.js');
    ENG.w.onmessage = (e) => { const f = ENG.pend[e.data.id]; delete ENG.pend[e.data.id]; if (f) f(e.data.out); };
    ENG.w.onerror = () => { Object.keys(ENG.pend).forEach((k) => { ENG.pend[k]({ ok: false, error_zh: '本機引擎執行中斷' }); delete ENG.pend[k]; }); };
    const out = await engCall({ cmd: 'init', cipher: buf.slice(0), key_b64: kr.key_b64, sha_cipher: pk.sha_cipher, sha_plain: pk.sha_plain, code_build_id: S.release.code_build_id, role_code: kr.role_code });
    if (!out || !out.ok) return out || { ok: false, error_zh: '本機引擎啟動失敗' };
    ENG.info = { settings: kr.settings, settings_sha: kr.settings_sha, perm: kr.perm, role_code: kr.role_code, unit: kr.unit, init_ms: out.init_ms };
    return { ok: true };
  })();
  const r = await ENG.ready;
  if (!r.ok) { ENG.ready = null; if (ENG.w) { ENG.w.terminate(); ENG.w = null; } ENG.fallback_zh = r.error_zh || '本機引擎無法啟用'; }
  return r;
}
function engCtx() { return { perm: ENG.info.perm, role_code: ENG.info.role_code, unit: ENG.info.unit, settings: ENG.info.settings }; }
async function engineParse(lines) { const e = await ensureEngine(); return e.ok ? engCall({ cmd: 'parse', payload: { order_lines: lines }, ctx: engCtx() }).then((r) => Object.assign({ ok: r.ok !== false }, r)) : api('parse', { order_lines: lines }); }
// 本機分析＋伺服器記錄；本機引擎不可用時改用伺服器分析（結果相同、較慢）
// v11.3 B3：主檔／引擎系統錯誤 → 終止 Worker、重新初始化一次再試；仍失敗則回傳系統錯誤（不出卡）
function engReset() { try { if (ENG.w) ENG.w.terminate(); } catch (e) {} ENG.w = null; ENG.ready = null; }
const SYS_ERR = /^(IDENTITY_UNAVAILABLE|ENGINE_ERROR|ENGINE_NOT_READY)$/;
async function engineCompute(d, _retried) {
  const out = await engCall({ cmd: 'analyze', payload: d, ctx: engCtx() });
  if (out && out.ok === false && SYS_ERR.test(String(out.error_code || '')) && !_retried) { engReset(); const e = await ensureEngine(); if (e.ok) return engineCompute(d, true); }
  if (out && out.ok === false && SYS_ERR.test(String(out.error_code || ''))) out.system_error = true;
  if (!out || !out.ok) return { r: out || { ok: false, error_zh: '本機引擎無回應' } };
  const er = out.er;
  return { r: fix1293(Object.assign({ ok: true, engine_site: 'browser' }, er), d), rec: { alias: er.alias, unit: er.unit, today: er.today, review: er.review, demoted: er.demoted || [], pending_cards: er.pending_cards || [],
    urgency: er.urgency, unevaluated: { n: er.unevaluated ? er.unevaluated.n : 0 }, counts: out.counts, engine_ms: er.engine_ms, timing_v99: er.timing_v99, shadow_v10: er.shadow_v10 || [], tier1_shadow_v108: ((er.tier1_shadow || {}).items || []).map((x) => ({ situation: x.situation, status: x.status })),
    settings_sha: er.settings_sha, code_build_id: er.code_build_id, events: out.events || {} } };
}
// v11.15 A-03：逾時後提供重試（先重新啟動本機引擎）
function v124RetryPanel() {
  const box = $('#result'); if (!box) return;
  box.innerHTML = `<div class="panel" role="alert"><h2>本次未產生結果</h2><p>${esc(ENG.fallback_zh ? '本機引擎未啟動：' + ENG.fallback_zh + '；伺服器判讀超過 90 秒。' : '伺服器判讀超過 90 秒。')}輸入已保留。</p><button type="button" class="btn primary" id="btnRetryEng">重新啟動本機引擎並再分析</button></div>`;
  $('#btnRetryEng').addEventListener('click', () => { engReset(); ENG.fallback_zh = ''; analyze(); });
}
async function engineAnalyze(d) {
  const e = await ensureEngine();
  if (!e.ok) { const r = await api('analyze', Object.assign({ req_id: rid() }, d)); if (r.ok) { r.engine_site = 'server'; fix1293(r, d); } return r; }   // v11.9 S-016：req_id 供後端去重
  const o = await engineCompute(d); if (!o.rec) return o.r;
  // v11.3 D1：先回傳結果顯示，紀錄寫回於背景進行（結果不等待寫回）；寫回結果以 r.persistP 回報
  o.rec.req_id = o.rec.req_id || rid(); const r = o.r; r.persisted = null;
  r.persistP = api('record_result', o.rec).then((rec) => {
    if (rec.ok) { r.encounter_id = rec.encounter_id; r.case_key = rec.case_key; r.persisted = rec.persisted; r.persist_error_zh = rec.persist_error_zh; r.events_persist_error_zh = rec.events_persist_error_zh; }
    else { r.persisted = false; r.persist_error_zh = '評估結果已產生，但紀錄未儲存：' + (rec.error_zh || '後端未回應'); }
    return r; }, () => { r.persisted = false; r.persist_error_zh = '評估結果已產生，但紀錄未儲存：後端未回應'; return r; });
  return r;
}
async function loadRelease() { try { const r = await fetch('assets/release.json', { cache: 'no-store' }); S.release = r.ok ? await r.json() : null; } catch (e) { S.release = null; } try { await loadSite(); } catch (e2) {} }
async function loadConfig() {
  loadRelease();
  try { const r = await fetch('config.json', { cache: 'no-store' }); S.cfg = await r.json(); } catch (e) { S.cfg = null; }
  const c = S.cfg || {};
  const okApi = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(c.api_url || '') || /^\/api$/.test(c.api_url || '');
  const okCid = /\.apps\.googleusercontent\.com$/.test(c.client_id || '');
  if (c.hospital_name) $('#hospitalName').textContent = c.hospital_name;
  return okApi && okCid;
}
function showSetupError() {
  $('#loginMsg').innerHTML = '網站設定尚未完成，請通知藥劑科系統維護者（錯誤代碼 CFG-01）。';
}
function initGsi(tries = 0) {
  const g = window.google && window.google.accounts && window.google.accounts.id;
  if (!g) { if (tries > 80) { $('#loginMsg').textContent = '無法載入 Google 登入元件；請確認網路可連 accounts.google.com。'; return; } setTimeout(() => initGsi(tries + 1), 100); return; }
  g.initialize({ client_id: S.cfg.client_id, callback: (r) => onCredential(r.credential), auto_select: false, cancel_on_tap_outside: true, ux_mode: 'popup' });
  g.renderButton($('#gsiButton'), { theme: 'outline', size: 'large', text: 'signin_with', shape: 'rectangular', locale: 'zh-TW', width: 280 });
}
async function onCredential(tok) {
  S.token = tok;
  const prevPid = S.me && S.me.person_id;
  if (!S.reauth) $('#loginMsg').textContent = '驗證中…';
  const r = await api('session_open', {});
  S.token = null;   // ID token 不保存；之後只用會話憑證
  if (!r.ok) {
    if (S.reauth) { $('#reauthMsg').textContent = r.error_zh || '登入失敗'; return; }
    $('#loginMsg').textContent = r.error_zh || '登入失敗'; return;
  }
  if (S.reauth) {
    if (prevPid && r.person_id !== prevPid) { closeReauth(false); clearDraft(); S.me = r; enterApp(); live('已切換帳號；前一位使用者的輸入已清除。'); return; }
    S.me = r; closeReauth(true); return;
  }
  S.me = r; enterApp();
}
function setSession(sess) {
  if (!sess || !sess.token) return;
  S.session = sess; store.set('anshin_v9_sess', JSON.stringify(sess)); sessTick();
  sessBroadcast('renew', sess);
}
function signOut(msg, fromPeer) {
  if (!fromPeer) sessBroadcast('signout');
  S.token = null; S.session = null; S.me = null; store.del('anshin_v9_sess'); clearDraft();
  try { window.google && window.google.accounts.id.disableAutoSelect(); } catch (e) {}
  $('#tabs').hidden = true; $('#who').hidden = true; $('#sessLeft').hidden = true;
  VIEWS.forEach((v) => { $(`#view-${v}`).hidden = true; });
  $('#view-login').hidden = false; $('#loginMsg').textContent = msg || ''; gsiVisible(true);
}
// ── 逾時重新登入：覆蓋式對話框，不換頁、不清輸入；登入後自動重送原請求
function openReauth(msgText) {
  if (S.reauth) return S.reauth.promise;
  let resolve; const promise = new Promise((r) => { resolve = r; });
  S.reauth = { promise, resolve };
  document.body.classList.add('reauth-lock'); try { $('#main').setAttribute('aria-hidden', 'true'); } catch (e) {}
  const d = $('#reauth'); $('#reauthMsg').textContent = /SESSION_|TOKEN_/.test(String(msgText || '')) ? '登入已逾時。' : '登入已逾時（約定之登入時數已到）。';
  try { window.google.accounts.id.renderButton($('#reauthGsi'), { theme: 'filled_blue', size: 'large', text: 'signin_with', shape: 'rectangular', locale: 'zh-TW', width: 280 }); } catch (e) { $('#reauthMsg').textContent += '（無法載入 Google 登入元件，請確認網路）'; }
  if (d.showModal) { try { d.showModal(); } catch (e) { d.setAttribute('open', ''); } } else d.setAttribute('open', '');
  live('登入已逾時；請重新登入，輸入已保留。');
  return promise;
}
function closeReauth(ok) {
  const d = $('#reauth'); try { d.close(); } catch (e) { d.removeAttribute('open'); }
  const r = S.reauth; S.reauth = null; if (r) r.resolve(ok);
  document.body.classList.remove('reauth-lock'); try { $('#main').removeAttribute('aria-hidden'); } catch (e) {}
  if (ok) live('已重新登入，繼續剛才的操作。');
}
const TIMEOUT_S = Object.assign({ analyze: 90, parse: 90, dashboard: 90 }, window.__ANSHIN_TIMEOUT_OVERRIDE__ || {});   // 覆寫只供端對端測試
const RETRY_SAFE = ['whoami', 'kanban_list', 'dashboard', 'my_learning', 'teach_queue', 'parse', 'record_result', 'record_results', 'feedback'];   // v10.4：寫入類以 req_id 冪等，可安全重送
const rid = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : (Date.now().toString(36) + Math.random().toString(36).slice(2, 12)));
// v11.13 N-01（2026-12-04）：Apps Script 網頁應用程式請求間歇被丟棄（執行項目「失敗 0 秒」，用戶端無回應直到逾時）。
//   安全清單內之請求：送出後若 20 秒、40 秒仍無回應，以「同一請求內容」重送（analyze 帶同一 req_id，後端以 DUPLICATE_REQUEST 去重）；
//   先回者為準；DUPLICATE_REQUEST 表示原請求仍在處理，繼續等待原請求；總時限不變（TIMEOUT_S）。寫入類（看板移動、評核、作答）不重送。
const HEDGE_SAFE = ['whoami', 'attest', 'engine_key', 'parse', 'analyze', 'kanban_list', 'dashboard', 'my_learning', 'teach_queue', 'outcome_report', 'admin_health', 'case_timeline', 'acceptance_due', 'shadow_period_report', 'record_result', 'record_results', 'feedback'];
const HEDGE_AT_MS = [20000, 40000];
function apiFetchHedged_(url, bodyStr, totalMs, hedgeAt, fetchFn, onHedge) {
  return new Promise((resolve) => {
    let done = false, pending = 0, toFire = hedgeAt.length, lastDup = null, fired = 0;   // v12.9 W-02
    const ctrls = [], timers = [];
    const finish = (x) => { if (done) return; done = true; timers.forEach(clearTimeout); ctrls.forEach((c) => { try { c.abort(); } catch (e) {} }); resolve(x); };
    const settleIfIdle = () => { if (!done && pending === 0 && toFire === 0) finish(lastDup ? { j: lastDup } : { err: 'NETWORK' }); };
    const fire = (n) => {
      if (done) return;
      const ac = new AbortController(); ctrls.push(ac); pending++;
      if (n > 0 && onHedge) { try { onHedge(n); } catch (e) {} }
      Promise.resolve().then(() => fetchFn(url, { method: 'POST', body: bodyStr, redirect: 'follow', signal: ac.signal })).then((r) => { if (r && r.ok === false) throw new Error('HTTP_' + r.status); return r.json(); }).then((j) => {   // v12.9 W-02：HTTP 錯誤視同失敗

        pending--; if (done) return;
        if (j && j.error_code === 'DUPLICATE_REQUEST') { lastDup = j; settleIfIdle(); return; }
        finish({ j, hedges: n });
      }, () => { pending--; if (!done && toFire > 0) { toFire--; fire(++fired); } settleIfIdle(); });   // v12.9 W-02：失敗即重送，不等計時
    };
    fire(0);
    hedgeAt.forEach((ms) => timers.push(setTimeout(() => { if (toFire > 0) { toFire--; fire(++fired); } }, ms)));
    timers.push(setTimeout(() => finish({ err: 'AbortError' }), totalMs));
  });
}
async function api(action, payload, _retried) {
  if (!S.cfg) return { ok: false, error_zh: '網站設定未完成' };
  const body = { action, payload: payload || {} };
  if (action === 'session_open' || !S.session) body.id_token = S.token; else body.session = S.session.token;
  const sec = TIMEOUT_S[action] || 45;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error_code: 'NETWORK', error_zh: '目前離線，無法連線到後端；輸入已保留，請確認網路後再試。' };   // v12.9 W-02
  const hz = await apiFetchHedged_(S.cfg.api_url, JSON.stringify(body), sec * 1000, HEDGE_SAFE.includes(action) ? HEDGE_AT_MS.filter((m) => m < sec * 1000) : [], (u, o) => fetch(u, o),
    (n) => { S.hedge_n = (S.hedge_n || 0) + 1; live(`後端回應較慢，已自動重送（第 ${n} 次）`); });
  let j = hz.j;
  if (!j) {
    const e = { name: hz.err };
    if (!_retried && hz.err === 'NETWORK' && RETRY_SAFE.includes(action)) return api(action, payload, true);
    return e && e.name === 'AbortError'
      ? { ok: false, error_code: 'TIMEOUT', error_zh: action === 'analyze' ? '伺服器分析超過 90 秒，結果未產生；請稍後重試或通知藥劑科系統維護者' : `伺服器超過 ${sec} 秒未回應；輸入已保留，請再試一次。` }   // v11.9 S-016
      : { ok: false, error_code: 'NETWORK', error_zh: '無法連線到後端；輸入已保留，請確認網路後再試。' };
  }
  if (j && j.session) setSession(j.session);
  if (j && !j.ok && action !== 'session_open' && /^(SESSION_|TOKEN_)/.test(j.error_code || '') && S.me && !_retried) {
    S.session = null; store.del('anshin_v9_sess');
    const ok = await openReauth(j.error_zh);
    return ok ? api(action, payload, true) : { ok: false, error_code: 'REAUTH_CANCELLED', error_zh: '未重新登入；輸入已保留。' };
  }
  return j;
}
// ── 會話剩餘時間：剩 15 分鐘內於頂列顯示並可延長（任一請求在剩 30 分鐘內都會自動續期）
let _sessTimer = null;
function sessTick() {
  clearInterval(_sessTimer);
  const upd = () => {
    const el = $('#sessLeft'); if (!S.session || !S.me) { el.hidden = true; return; }
    const m = Math.floor((S.session.expires_at - Date.now()) / 60000);
    if (m > 15) { el.hidden = true; return; }
    el.hidden = false; $('#sessLeftTxt').textContent = m > 0 ? `登入剩 ${m} 分鐘` : '登入已到期';
  };
  upd(); _sessTimer = setInterval(upd, 30000);
}
// ── 表單草稿（只存本分頁；化名、單位、檢驗、醫囑文字；關分頁即清）
const DRAFT_KEY = 'anshin_v9_draft';
const draftKey = (el) => el.id || (el.dataset.lab ? 'lab:' + el.dataset.lab : (el.dataset.flag ? 'flag:' + el.dataset.flag : ''));
function saveDraft() {
  const d = {}; $$('#assessForm input, #assessForm select, #assessForm textarea').forEach((el) => { const k = draftKey(el); if (!k) return; d[k] = (el.type === 'checkbox' || el.type === 'radio') ? el.checked : el.value; });
  store.set(DRAFT_KEY, JSON.stringify(d));
}
function restoreDraft() {
  let d = null; try { d = JSON.parse(store.get(DRAFT_KEY) || 'null'); } catch (e) { d = null; }
  if (!d) return false;
  $$('#assessForm input, #assessForm select, #assessForm textarea').forEach((el) => { const k = draftKey(el); if (!k || !(k in d)) return; if (el.type === 'checkbox' || el.type === 'radio') el.checked = !!d[k]; else el.value = d[k]; });
  return true;
}
function clearDraft() { store.del(DRAFT_KEY); }
function enterApp() {
  const m = S.me;
  $('#view-login').hidden = true; $('#tabs').hidden = false; $('#who').hidden = false;
  $('#whoRole').textContent = `${m.role_zh}${m.perm === 'general' ? '' : '・' + ({ teacher: '教師', learner: '學員', admin: '管理者' }[m.perm])}${m.unit ? '・' + m.unit : ''}`;
  if (m.hospital_name) $('#hospitalName').textContent = m.hospital_name;
  $('#ver').textContent = m.version || '';
  attestCheck();
  $('#dashHealth').hidden = m.perm !== 'admin';
  $('#f_unit').value = $('#f_unit').value || m.unit || '';
  const units = ['__all__'].concat((m.units || []).filter((u) => !/^(TST|TEST)/i.test(u)));   // v11.10 S-265：測試單位不列入選單
  ['#boardUnit', '#dashUnit'].forEach((id) => { $(id).innerHTML = units.map((u) => `<option value="${esc(u)}"${u === (m.unit || '__all__') ? ' selected' : ''}>${u === '__all__' ? '全部單位' : esc(u)}</option>`).join(''); });
  if (m.unit && !(m.units || []).includes(m.unit)) { ['#boardUnit', '#dashUnit'].forEach((id) => { $(id).insertAdjacentHTML('beforeend', `<option value="${esc(m.unit)}" selected>${esc(m.unit)}</option>`); }); }
  const restored = restoreDraft();
  go(restored && $('#f_orders').value.trim() ? 'assess' : (location.hash.replace('#', '') || 'board'));
  if (restored && $('#f_orders').value.trim()) live('已還原本分頁先前的輸入。');
  sessTick();
}
function go(v) {
  if (!VIEWS.includes(v)) v = 'board';
  S.view = v;
  VIEWS.forEach((x) => { $(`#view-${x}`).hidden = x !== v; });
  $$('#tabs button').forEach((b) => { if (b.dataset.view === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }); v120TabSel(v);
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  $('#main').focus({ preventScroll: true });
  if (v === 'board') loadBoard();
  if (v === 'dash') loadDash();
  if (v === 'learn') loadLearn();
}

// ── 今日看板
const COL_HINT = { queue: '加入後待藥師評估', today: '有當日或 72 小時內待處理項目', advised: '已把建議交給醫師', replied: '醫師已回覆（採納與否）', closed: '本次住院用藥評估結束' };
async function loadBoard() {
  const b = $('#board'); b.setAttribute('aria-busy', 'true');
  const r = await api('kanban_list', { unit: $('#boardUnit').value || '__all__' });
  b.removeAttribute('aria-busy');
  if (!r.ok) { b.innerHTML = `<p class="msg err">${esc(r.error_zh)}</p>`; return; }
  S.board = r; renderBoard();
  if (r.test_hidden_n) b.insertAdjacentHTML('afterbegin', `<p class="muted" role="note" style="flex-basis:100%">已隱藏測試資料 ${r.test_hidden_n} 位（化名以 R##-／合成／測試／TEST／TST- 開頭）。</p>`);
  if (r.auto_closed_now) b.insertAdjacentHTML('afterbegin', `<p class="muted" role="note" style="flex-basis:100%">本次載入時 ${r.auto_closed_now} 位${esc(r.auto_close_zh)}（結案欄可一鍵復原）。</p>`);   // v11.9 S-018
  if (r.stale_hidden_n) b.insertAdjacentHTML('afterbegin', `<p class="muted" role="note" style="flex-basis:100%">逾 7 日未更新 ${r.stale_hidden_n} 張已自動移到「結案」（可復原；重新評估即回到看板）。</p>`);   // v11.6 K14
}
function renderBoard() {
  const r = S.board, b = $('#board'), cols = r.columns;
  b.innerHTML = cols.map((c, ci) => {
    const all = b120Filter(r.cards.filter((k) => k.status === c.id));   // v11.10 S-154：搜尋、篩選、時限→更新時間排序
    const old7 = c.id === 'closed' ? [] : all.filter((k) => k.overdue_confirm);   // v12.0 B-07（12-06 裁決 D3 b）：逾 7 日待確認卡預設收合，資料不改
    const cards = c.id === 'closed' ? all : all.filter((k) => !k.stale_72h && !k.overdue_confirm), stale = c.id === 'closed' ? [] : all.filter((k) => k.stale_72h && !k.overdue_confirm);   // v11.9 S-018：逾 72 小時摺疊於欄底
    return `<section class="col${cards.length || stale.length || old7.length ? '' : ' is-empty'}" data-col="${c.id}" aria-labelledby="col-${c.id}">
      <div class="col-head"><h2 id="col-${c.id}" title="${esc(COL_HINT[c.id])}">${esc(c.zh)}</h2><span class="n" aria-label="${c.n} 位">${c.n}</span></div>
      ${cards.length ? cards.slice(0, B120.more[c.id] ? 999 : 20).map((k) => kcard(k, ci, cols)).join('') + (cards.length > 20 && !B120.more[c.id] ? `<button type="button" class="ghost more-btn" data-more="${c.id}">顯示其餘 ${cards.length - 20} 位</button>` : '') : (stale.length || old7.length ? '' : `<p class="empty-col">${esc(COL_HINT[c.id])}</p>`)}
      ${old7.length ? `<details class="stale-72 old7"><summary>逾 7 日待確認 ${old7.length} 位（預設收合；資料未改）</summary>${old7.map((k) => kcard(k, ci, cols)).join('')}</details>` : ''}
      ${stale.length ? `<details class="stale-72"><summary>逾 72 小時未更新 ${stale.length} 位（不計入今日數）</summary>${stale.map((k) => kcard(k, ci, cols)).join('')}</details>` : ''}
    </section>`;
  }).join('');
  $$('[data-restore]', b).forEach((bt) => bt.addEventListener('click', async () => { const key = bt.closest('.kcard').dataset.key, to = bt.dataset.restore;   // v11.9 S-018：一鍵復原
    const x = await api('kanban_move', { case_key: key, to: ['queue', 'today', 'advised', 'replied'].includes(to) ? to : 'queue' }); live(x.ok ? '已復原到看板' : (x.error_zh || '復原失敗')); if (x.ok) loadBoard(); }));
  $$('[data-batch-close]', b).forEach((bt) => bt.addEventListener('click', async () => {
    const keys = r.cards.filter((k) => k.status === bt.dataset.batchClose && k.stale_72h && !(k.today_n > 0)).map((k) => k.case_key);
    const x = await api('kanban_close_batch', { case_keys: keys }); live(x.ok ? `已結案 ${x.closed.length} 張；略過 ${x.skipped.length} 張` : (x.error_zh || '批次結案失敗')); if (x.ok) loadBoard();
  }));
  $$('.kcard', b).forEach((el) => {
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', el.dataset.key); el.setAttribute('aria-grabbed', 'true'); });
    el.addEventListener('dragend', () => el.setAttribute('aria-grabbed', 'false'));
  });
  $$('.col', b).forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drop'); });
    col.addEventListener('dragleave', () => col.classList.remove('drop'));
    col.addEventListener('drop', (e) => { e.preventDefault(); col.classList.remove('drop'); move(e.dataTransfer.getData('text/plain'), col.dataset.col); });
  });
}
function kcard(k, ci, cols) {
  const prev = cols[ci - 1], next = cols[ci + 1];
  const t = new Date(k.updated_at), when = `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  return `<article class="kcard" draggable="true" data-key="${esc(k.case_key)}" aria-label="${esc(k.alias)}，${esc(k.status_zh)}">
    <div class="k-top"><span class="alias">${esc(k.alias)}</span>${k.is_test ? '<span class="badge">測試</span>' : ''}${k.overdue_confirm ? '<span class="badge sev" title="逾 7 日且有當日項目未處理">逾時待確認</span>' : (k.stale_72h ? '<span class="badge" title="72 小時未更新">待追蹤</span>' : '')}${k.auto_closed ? '<span class="badge">逾 7 日自動結案</span>' : ''}<span class="meta">${esc(k.unit || '')}</span></div>
    <div class="meta">更新 ${esc(when)}${k.mine ? '・我' : ''}</div>
    <div class="stats">${dueHtml(k)}${k.today_n ? `<span class="badge sev">待處理 ${k.today_n}</span>` : ''}${k.unevaluated_n ? `<span class="badge sev">未評估 ${k.unevaluated_n}</span>` : ''}${k.tier_zh ? `<span class="badge">${esc(k.tier_zh)}</span>` : ''}</div>${k.auto_closed ? `<div class="k-actions"><button type="button" data-restore="${esc(k.auto_from || 'queue')}" aria-label="復原 ${esc(k.alias)} 到看板">復原</button></div>` : ''}
    <div class="k-actions">
      ${prev ? `<button type="button" data-move="${prev.id}" aria-label="移到${esc(prev.zh)}">◀</button>` : ''}
      <button type="button" class="grow" data-open="${esc(k.alias)}">審視</button>
      ${next ? `<button type="button" data-move="${next.id}" aria-label="移到${esc(next.zh)}">▶</button>` : ''}
    </div>
  </article>`;
}
async function move(key, to, outcome) {
  if (to === 'replied' && !outcome) { askOutcome(key); return; }
  const r = await api('kanban_move', { case_key: key, to, outcome });
  if (!r.ok) { live(r.error_zh); alertMsg(r.error_zh); return; }
  live(`已移到${({ queue: '待評估', today: '須處理', advised: '已建議', replied: '醫師已回覆', closed: '結案' })[to]}`);
  loadBoard();
}
function askOutcome(key) {
  const el = $(`.kcard[data-key="${CSS.escape(key)}"]`); if (!el) return;
  if ($('.outcome', el)) return;
  el.insertAdjacentHTML('beforeend', `<div class="outcome" role="group" aria-label="醫師回覆結果"><button type="button" data-out="adopted">已採納</button><button type="button" data-out="partial">部分採納</button><button type="button" data-out="not_adopted">未採納</button></div>`);
  $('.outcome button', el).focus();
}
function alertMsg(t) { const m = $('#boardSub'); m.textContent = t; m.classList.add('err'); setTimeout(() => { m.textContent = '每位病人一張卡；拖曳或按箭頭移動欄位。'; m.classList.remove('err'); }, 5000); }

// ── 病人評估
function linesOf() { return $('#f_orders').value.split(/\r?\n/).map((x) => x.replace(/\s+$/, '')).filter((x) => x.trim()); }
function collect() {
  const v = (id) => $(id).value.trim();
  const labs = {}, labs_age_h = {}; $$('[data-lab]').forEach((el) => { if (el.value !== '') { labs[el.dataset.lab] = el.value; if (el.dataset.ageH !== undefined && el.dataset.ageH !== '' && el.dataset.src === 'his') labs_age_h[el.dataset.lab === 'scr' ? 'scr' : el.dataset.lab] = Number(el.dataset.ageH); } });
  if ($('#f_scr').dataset.src === 'his' && $('#f_scr').dataset.ageH) labs_age_h.scr = Number($('#f_scr').dataset.ageH);
  const flags = {}; $$('[data-flag]').forEach((el) => { if (el.checked) flags[el.dataset.flag] = true; });
  const stopped = ($('#f_stopped') ? $('#f_stopped').value : '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 40);
  return v122Collect(v120Collect({ alias: v('#f_alias'), unit: v('#f_unit'), admission_day: v('#f_adm'), icd: v('#f_icd'), labs, labs_age_h, flags, order_lines: linesOf(), stopped_lines_v113: stopped,
           patient: { age: v('#f_age'), sex: v('#f_sex'), weight_kg: v('#f_wt'), height_cm: v('#f_ht'), scr_mg_dl: v('#f_scr'), scr_days_ago: v('#f_scr_ago'), dialysis: $('#f_dialysis').checked } }));   // v11.10；v11.11 v122Collect
}
// v12.1 R-4：檢查範圍列（查過沒問題 vs 沒查，一眼可分）；D-Q1 兒童宣告
const V121_ST = { checked: ['已檢查', 'ok'], checked_ingredient: ['已檢查（同成分）', 'ok'], checked_class: ['已檢查（同成分＋類別）', 'ok'], checked_partial: ['已檢查（院內主檔可判定品項）', 'ok'], by_input: ['依輸入', ''], no_data: ['未檢查：無資料', 'na'], not_built: ['未檢查：尚未建置', 'na'], out_of_scope: ['不在範圍', 'out'] };
function v121Scope(r) { const s = r && r.scope_v121; if (!s || !Array.isArray(s.items)) return '';
  const li = s.items.map((x) => { const m = V121_ST[x.st] || [x.st, '']; return `<li class="sc-${m[1]}"><b>${esc(x.zh)}</b> ${esc(m[0])}</li>`; }).join('');
  return (s.notice_zh ? `<p class="scope-ped" role="alert">${esc(s.notice_zh)}</p>` : '') + `<details class="scope-row"><summary>檢查範圍：${s.items.filter((x) => /^checked/.test(x.st)).length} 類已檢查、${s.items.filter((x) => !/^checked/.test(x.st)).length} 類未檢查或不在範圍</summary><ul>${li}</ul><p class="muted">未檢查（無資料）＝未評估，不代表無問題；管灌未列入者＝劑型無法判定，不代表可磨粉。</p><div class="missed"><label>系統漏了這項 <select id="missCls" aria-label="漏判類別">${MISS124.map(([v, z]) => `<option value="${v}">${z}</option>`).join('')}</select></label> <button type="button" class="btn" data-missed="1">回報漏判</button></div></details>`; }
const MISS124 = [['RENAL', '腎劑量'], ['DOSE', '劑量'], ['TDM', '濃度監測'], ['ALLERGY', '過敏'], ['DUP', '重複'], ['ROUTE', '途徑'], ['NG', '管灌'], ['QTY', '天數總量'], ['RESIST', '培養藥敏'], ['DDI', '交互作用'], ['OTHER', '其他']];   // v12.4 R-5
function msg(t, err) { const m = $('#assessMsg'); m.textContent = t || ''; m.classList.toggle('err', !!err); if (t) live(t); }
async function parse() {
  const lines = linesOf();
  if (!lines.length) { msg('請先貼上醫囑。', true); $('#f_orders').focus(); return null; }
  const phi = phiScan(lines.join('\n')); if (phi.length) { msg(`醫囑含可識別資料（${phi.join('、')}），請刪除後再送出。`, true); return null; }
  msg('逐行辨識中…');
  const b9 = $('#btnAnalyze'), prev9 = b9 ? b9.disabled : false, t9 = Date.now();   // v12.9 W-02／W-11
  if (b9) { b9.disabled = true; b9.setAttribute('aria-busy', 'true'); }
  const tk9 = setInterval(() => { const s = Math.round((Date.now() - t9) / 1000); msg(s >= 15 ? `逐行辨識已 ${s} 秒：伺服器回應較慢，輸入已保留；可繼續等候（最長 90 秒）或重新整理後再試。` : `逐行辨識中…已 ${s} 秒`, s >= 15); }, 1000);
  let r; try { r = await engineParse(lines); } catch (e9) { r = { ok: false, error_zh: '逐行辨識失敗：' + String(e9 && e9.message || e9).slice(0, 80) + '；輸入已保留，請再試一次。' }; } finally { clearInterval(tk9); if (b9) { b9.disabled = prev9; b9.removeAttribute('aria-busy'); } }
  if (!r.ok) { msg(r.error_zh, true); return null; }
  S.parse = { text: lines.join('\n'), rows: r.line_status, counts: r.counts };
  renderConfirm(r); renderTrust(); dm120Render(r);   // v11.10
  const amb = r.line_status.filter((x) => x.status === 'ambiguous').length, ne = r.counts.unevaluated;
  msg(amb ? `有 ${amb} 行需選擇品項，選完才能分析。` : (ne ? `${ne} 行未辨識，可在下表以成分名補登；未補登者不評估。` : '全部醫囑已辨識。'), !!amb);
  return S.parse;
}
function renderTrust() {
  const p = S.parse; if (!p) { $('#trust').innerHTML = ''; return; }
  const rows = p.rows.filter((x) => x.status !== 'not_medication'), res = rows.filter((x) => x.status === 'resolved');
  const fq = res.filter((x) => x.freq).length, c = p.counts;
  const m = (label, a, b) => { const pct = b ? Math.round(100 * a / b) : 0, cls = !b ? '' : pct >= 95 ? '' : pct >= 80 ? 'warn' : 'bad';
    return `<div class="meter ${cls}"><b>${label}</b><span class="v">${a}／${b}</span><div class="track" role="img" aria-label="${label} ${pct}%"><div class="fill" style="width:${pct}%"></div></div></div>`; };
  $('#trust').innerHTML = m('品名辨識', res.length, rows.length) + m('每日劑量', c.dose_num, c.dose_den) + m('頻次', fq, res.length);
}
const ST_ZH = { resolved: '已辨識', ambiguous: '需選擇', not_in_formulary: '主檔查無', unparseable: '無法解析', not_medication: '非藥品' };
const ROUTE_ZH = { oral: '口服', parenteral: '注射', transdermal: '貼片', inhalation: '吸入', topical: '外用', ophthalmic: '眼用', rectal: '肛門', unknown: '劑型未明' };
function renderConfirm(r) {
  const order = { ambiguous: 0, not_in_formulary: 1, unparseable: 2, resolved: 3, not_medication: 4 };
  const rows = r.line_status.map((x, k) => ({ x, k })).sort((a, b) => order[a.x.status] - order[b.x.status] || a.x.line_index - b.x.line_index);
  const reasons = (x) => (x.reasons || []).filter((q) => !(q.code === 'GRAMMAR_UNKNOWN_TOKEN' && x.status === 'resolved' && x.daily_mg && x.freq) && q.code !== 'FREQ_FROM_PAREN' && q.code !== 'COUNT_FROM_QTY').map((q) => q.zh);
  const dose = (x) => x.daily_mg ? Object.entries(x.daily_mg).map(([k, v]) => `${k} ${v} mg/日`).join('、') : '—';
  const tr = ({ x, k }) => {
    let act = '';
    if (x.status === 'ambiguous') act = (x.candidates || []).filter((c) => c.pick_line).map((c, ci) => `<button type="button" data-pick="${k}:${ci}">選 ${esc(c.product_name)}（${esc(ROUTE_ZH[c.route_class] || c.route_class || '')}｜${esc(c.his_code)}）</button>`).join('');
    if ((x.status === 'not_in_formulary' || x.status === 'unparseable') && x.backfill) act = `<input aria-label="以成分名補登：${esc(x.raw)}" data-bf="${k}" placeholder="成分名，例 ketorolac"><button type="button" data-bfgo="${k}">補登</button>`;
    const rs = reasons(x), ok = x.status === 'resolved';
    const meta = ok ? [x.freq ? x.freq + (x.freq_his_code ? `（HIS ${x.freq_his_code}）` : '') : '頻次未寫', ROUTE_CODE_ZH[x.route] || '', x.prn ? 'PRN' : '', x.source === 'home' ? '自備' : ''].filter(Boolean).join('｜') : '';
    return `<tr class="cf-row st-${x.status}"><td><span class="pill ${x.status}">${ST_ZH[x.status] || x.status}</span><div class="cf-sub">第 ${x.line_index + 1} 行${x.pick ? '・' + (x.pick.kind === 'pick' ? '藥師指定' : '藥師補登') : ''}</div></td>
      <td><div class="cf-raw">${esc(x.raw)}</div>${ok ? `<div class="cf-line"><span class="cf-id">${esc(x.product_name || (x.ingredients || []).join(' / '))}</span><span class="code">${esc(x.his_code || '')}</span><span class="cf-sub">${esc((x.ingredients || []).join(' / '))}</span></div>` : ''}
        ${ok ? `<div class="cf-line"><b>${esc(dose(x))}</b><span class="cf-sub">${esc(x.dose_formula_zh ? '＝' + x.dose_formula_zh : '')}</span></div><div class="cf-sub">${esc(meta)}</div>` : ''}
        ${rs.length ? `<div class="cf-sub">${esc(rs.join('；'))}</div>` : ''}${act ? `<div class="row-actions">${act}</div>` : ''}</td></tr>`;
  };
  const c = r.counts;
  $('#confirmWrap').hidden = false; $('#confirmWrap').open = true; $('#confirmSum').textContent = '逐行確認表';
  $('#confirm').innerHTML = `<div class="tbl-wrap"><table><caption>逐行確認：${c.lines} 行；已辨識 ${c.resolved}、未評估 ${c.unevaluated}、非藥品 ${c.non_med}</caption>
    <thead><tr><th scope="col" style="width:110px">狀態</th><th scope="col">原始醫囑 → 辨識結果｜每日劑量｜原因</th></tr></thead>
    <tbody>${rows.map(tr).join('')}</tbody></table></div>`;
}
function replaceLine(k, text) {
  const x = S.parse.rows[k]; const all = $('#f_orders').value.split(/\r?\n/); let idx = -1, seen = -1;
  for (let i = 0; i < all.length; i++) { if (all[i].trim()) { seen++; if (seen === x.line_index) { idx = i; break; } } }
  if (idx < 0) return; all[idx] = text; $('#f_orders').value = all.join('\n'); parse();
}
async function analyze(e) {
  if (e) e.preventDefault();
  const d = collect();
  if (!d.alias) { msg('請輸入病人化名。', true); $('#f_alias').focus(); return; }
  const phi = phiScan(JSON.stringify(d)); if (phi.length) { msg(`輸入含可識別資料（${phi.join('、')}），請刪除後再送出。`, true); return; }
  if (!S.parse || S.parse.text !== linesOf().join('\n')) { const p = await parse(); if (!p) return; }
  { const wg = v120WeightGate(); if (wg) { msg(wg, true); $('#f_wt').focus(); return; } }   // v11.10 S-129
  if (S.parse.rows.some((x) => x.status === 'ambiguous')) { msg('有醫囑需選擇品項，選完才能分析。', true); $('#confirm').scrollIntoView({ block: 'start' }); return; }
  if (S.attest && !S.attest.ok) { msg('系統更新中，暫停判讀（部署驗證未通過：' + S.attest.reasons.join('；') + '）。請通知藥劑科系統維護者；輸入已保留。', true); return; }   // v11.15 A-02
  const btn = $('#btnAnalyze'); btn.disabled = true; btn.setAttribute('aria-busy', 'true'); const rs0 = $('#result'); if (rs0) { rs0.setAttribute('aria-busy', 'true'); rs0.style.minHeight = Math.max(rs0.offsetHeight, 320) + 'px'; } const t0 = Date.now();   // v12.9 W-08／W-11
  const tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); msg(`分析中…已 ${s} 秒。` + (s >= 10 && ENG.fallback_zh ? `本機引擎未啟動（${ENG.fallback_zh}），改由伺服器判讀，最長等候 90 秒。` : '逐行確認表可先檢視；結果回來後自動展開。')); }, 1000);   // v11.15 A-03
  const r = await engineAnalyze(d);
  clearInterval(tick); btn.disabled = false; btn.removeAttribute('aria-busy'); if (rs0) rs0.removeAttribute('aria-busy');
  if (!r.ok && r.error_code === 'TIMEOUT') { api('client_event', { kind: 'analyze_timeout', sec: Math.round((Date.now() - t0) / 1000), reason: ENG.fallback_zh || '伺服器未回應' }).catch(() => {}); v124RetryPanel(); }   // v11.15 A-03
  if (!r.ok) { msg(r.error_zh, true); if (r.system_error) { S.result = null; $('#result').innerHTML = `<div class="sys-error" role="alert"><b>系統錯誤：本次結果無效，未輸出任何建議。</b><p>${esc(r.error_zh)}</p><p>請重新整理頁面後再分析；仍失敗請回報維護者。</p></div>`; } return; }
  S.result = r; fieldLog122(r);
  if (/^TEST-/.test(String(d.alias || ''))) { try { const L9 = (window.__anshinTest129 = window.__anshinTest129 || []); L9.push({ at: new Date().toISOString(), payload: d, build: r.code_build_id, cards: [].concat(r.today || [], r.review || [], r.review_more || []).flatMap((c) => [c].concat(c.sub_items || [])).map((c) => ({ id: c.rule_id, sev: c.severity_class, t: String(c.title_zh || '').slice(0, 80) })), coverage: r.coverage_v129 || null, missing: r.missing_inputs_v129 || [] }); if (L9.length > 500) L9.splice(0, L9.length - 500); } catch (e9) {} }   // v12.9 W-36：測試化名結果保存（僅 TEST-）
   const sec = (n) => (n == null ? '—' : (n / 1000).toFixed(1));
  const tm = r.engine_site === 'browser' ? `（本次 ${sec(Date.now() - t0)} 秒：本機判讀 ${sec(r.engine_ms)}）` : (r.timing_v99 ? `（本次 ${sec(Date.now() - t0)} 秒：伺服器分析${ENG.fallback_zh ? '，' + ENG.fallback_zh : ''}；後端 ${sec(r.server_ms)}）` : '');
  const PC = (r.priority_v119 || {}).counts || {};
  const done = () => msg(`完成：當日 ${PC.critical || 0} 項、72 小時內 ${PC.act_today || 0} 項、例行討論 ${PC.review || 0} 項${r.unevaluated.n ? `；未評估 ${r.unevaluated.n} 行` : ''}。${tm}${r.persisted === null ? '　紀錄寫回中…' : r.persisted ? '　紀錄已寫回' : ''}${r.persist_error_zh ? '　' + r.persist_error_zh : ''}${r.events_persist_error_zh ? '　' + r.events_persist_error_zh : ''}`, !!r.persist_error_zh);
  done();
  renderResult(); setStep(2);   // v12.0 B-01
  if (r.persistP) r.persistP.then(() => { if (S.result !== r) return; done(); const dz = $('#result .disclaimer'); if (dz && r.persisted === false) dz.textContent = r.disclaimer_zh + '　' + r.persist_error_zh; });
  // F83：完成即見結果——收合逐行確認表，捲至結果並移焦點
  const cf = $('#confirmWrap'); if (cf && S.parse) { cf.open = false; $('#confirmSum').textContent = `逐行確認表（${S.parse.rows.length} 行；已辨識 ${S.parse.counts.resolved}）`; }
  const rs = $('#result'); rs.setAttribute('tabindex', '-1');
  rs.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); rs.focus({ preventScroll: true });
}
const FACT_ZH = { aki: '急性腎損傷判定（需 SCr 基線與時間）', sbp_lt_100: '近日最低收縮壓', hr_lt_50: '近日最低心跳', ecg_qtc: '近期 ECG QTc' };
const ROUTE_CODE_ZH = { oral: '口服', intravenous: '靜脈', intramuscular: '肌肉', subcutaneous: '皮下', inhalation: '吸入', topical: '外用', sublingual: '舌下', rectal: '肛門', enteral_tube: '管灌', transdermal: '貼片', ophthalmic: '眼用' };
function fieldZh(g) { const k = String(g.field || ''); if (g.field_zh && /[一-鿿]/.test(g.field_zh)) return g.field_zh; if (FIELD_ZH[k]) return FIELD_ZH[k]; const f = k.replace(/^fact_/, ''); return FACT_ZH[f] || FIELD_ZH[f] || '其他欄位'; }
const SEV_ZH = { critical: '當日', act_today: '72 小時內', review: '例行討論（本次住院）', info: '資訊' };   // v12.6 U-03：住院情境第三級   // v11.9 S-134：時限分組命名＝卡片時限
function cardHtml(x, i) {
  const sub = (x.sub_items || []).length ? `<details${x.rule_id && /^V113_PENDING/.test(x.rule_id) ? ' open' : ''}><summary>${x.merged_v113 ? '已合併 ' + x.sub_items.length + ' 項同類問題（展開逐項）' : '另含 ' + x.sub_items.length + ' 項相關問題'}</summary><ul>${x.sub_items.map((s) => `<li>${s.severity_class ? `<span class="badge">${esc(SEV_ZH[s.severity_class] || s.severity_class)}</span> ` : ''}${esc((s.drugs || []).join('、'))}：${esc(s.basis_zh || '')}${s.action_zh ? '；' + esc(s.action_zh) : ''}${s.evidence ? ` <span class="badge ev">${esc(s.evidence)}</span>` : ''}${s.source_zh ? ` <small>來源：${esc(String(s.source_zh).slice(0, 120))}</small>` : ''}</li>`).join('')}</ul></details>` : '';
  const K = x.contract_v110 || {}, evz = { formal_source: '來源已核對（出處如上）', pending_source: '來源尚未核對（僅供參考，依臨床判斷）', not_indexed: '來源尚未核對（僅供參考，依臨床判斷）' }[K.evidence_status] || '';   // v11.10 S-238
  const facts = (K.triggering_facts || []).filter((f) => f.type === 'lab').map((f) => `${f.key} ${f.value}`).join('、');
  const srcDate = (String(x.source_zh || '').match(/20\d\d-\d\d-\d\d/) || [])[0] || '未載', srcSec = (String(x.source_zh || '').match(/(Table \d+[^；，）)]*|第 ?\d+ ?[條節章頁][^；，）)]*|§[^；，）)]+|Dose Adjustments|Contraindications|Boxed Warning)/) || [])[0] || '未載';   // v11.10 S-331
  const src = x.source_zh || evz ? `<details><summary>依據來源${K.evidence_status === 'formal_source' ? '' : '（尚未核對）'}</summary><dl class="src-dl"><dt>文獻</dt><dd>${esc(x.source_zh || '—')}</dd><dt>版本</dt><dd>${esc(((String(x.source_zh || '').match(/(v\d+(?:\.\d+)?|version \d+|\d\.\d 版|20\d\d(?:–20\d\d)?)/i) || [])[0]) || '未登錄')}</dd><dt>表號或章節</dt><dd>${esc(srcSec)}</dd><dt>查核日期</dt><dd>${esc(srcDate)}</dd><dt>查核人</dt><dd>${esc(((String(x.adjudication_zh || '') + ' ' + String(x.source_zh || '')).match(/(Sean|Fu|主簽 AI|AI 主簽)/) || [])[0] || '未登錄')}</dd><dt>簽核</dt><dd>${esc(x.adjudication_zh || '—')}</dd></dl>${evz ? `<p>${esc(evz)}</p>` : ''}${facts ? `<p>觸發檢驗值：${esc(facts)}</p>` : ''}${K.source_alignment ? `<p class="msg">${esc(K.source_alignment.source)}：${esc(K.source_alignment.note_zh)}</p>` : ''}<p class="muted">${esc(x.adjudication_zh)}</p></details>` : '';
  const teach = ((S.me || {}).perm === 'teacher' || (S.me || {}).perm === 'learner') && x.teaching ? `<details><summary>教學對應：${esc((x.teaching.epa || []).map((e) => e.id + ' ' + e.title_zh).join('、'))}</summary><ol>${(x.teaching.questions || []).map((q) => `<li>${esc(q.q_zh)}<div class="muted">${esc(q.answer_zh)}</div></li>`).join('')}</ol></details>` : '';
  return `<li class="card sev-${esc(x.severity_class)}">
    <div class="card-top"><span class="card-n">${i + 1}</span><span class="card-title">${esc(x.title_zh)}</span>
      <span class="badges"><span class="badge sev">${esc(SEV_ZH[x.severity_class] || x.severity_class)}</span><span class="badge ev">${esc(x.evidence)}</span>${x.tag_zh ? `<span class="badge">${esc(x.tag_zh)}</span>` : ''}</span></div>
    <p class="card-why">${esc(x.why_zh)}</p>
    <p class="card-act">${esc(x.action_zh)} <span class="owner">｜${esc(x.owner_zh)}</span></p>${mergedHtml1293(x)}${x.problem_family_v116 === 'RENAL' && (x.drugs || []).length ? `<p><a href="https://7110er.github.io/PSMDE/?drug=${encodeURIComponent(x.drugs[0])}" target="_blank" rel="noopener">開啟 PSMDE 計算（${esc(x.drugs[0])}；不帶病人資料）</a></p>` : ''}${x.retier_v119_zh ? `<p class="muted">時限調整：${esc(x.retier_v119_zh)}</p>` : ''}
    ${v125More(x, [x.ddi4_v122 ? ddi4Html(x.ddi4_v122) : '', x.beers_alt_v122 ? altHtml(x.beers_alt_v122) : '', sub, src, teach, pcneHtml(x)])}
    <div class="fb" role="group" aria-label="對第 ${i + 1} 項的回饋">
      <button type="button" data-fb="agree" data-rule="${esc(x.rule_id)}" aria-pressed="false">同意</button>
      <span class="fb-why" hidden><select aria-label="不同意理由" data-reason="${esc(x.rule_id)}"><option value="">不同意理由…</option><option value="NOT_CURRENT">已停用或未給藥</option><option value="INDICATION_OK">有適應症、已評估</option><option value="DATA_WRONG">資料或劑量判讀錯誤</option><option value="NOT_SAME_DAY">藥師判讀：不需當日</option><option value="OTHER">其他</option></select>
      </span><button type="button" data-fb="disagree" data-rule="${esc(x.rule_id)}" aria-pressed="false">不同意</button>
    </div></li>`;   // v11.6 K-T2：一鍵回饋（同意／不同意）；不同意時才顯示理由
}
// v11.6 K11c：檢驗帶狀列（值、距今、異常、危急）；危急值紅底
function labStripHtml(r) {
  const L = r.lab_strip_v116 || []; if (!L.length) return '';
  const fz = { critical: '危急', low: '低', high: '高', normal: '' }, ar = { low: '↓', high: '↑', critical: '‼', normal: '' };
  return `<div class="lab-strip" role="group" aria-label="檢驗值">${L.map((x) => `<span class="lab ${esc(x.flag)}${x.h_ago != null && x.h_ago > 72 ? ' old' : ''}" title="${esc(fz[x.flag] || '正常')}">${esc(x.zh)} ${esc(x.value)}${ar[x.flag] ? ' ' + ar[x.flag] : ''}${x.h_ago != null ? `<small>${x.h_ago > 72 ? '舊資料・' + Math.round(x.h_ago / 24) + ' 日前' : Math.round(x.h_ago) + 'h 前'}</small>` : (x.time_unknown ? '<small>時間未知</small>' : '')}${x.flag === 'critical' ? '<span class="sr-only">危急值</span>' : ''}</span>`).join('')}<small class="lab-ref">顏色依一般參考值，非本院參考區間；不影響提醒判讀</small></div>`;
}
// v11.4 #10：本次檢視顯示 7 項，其餘完整回傳並摺疊列出（標題計數＝顯示＋摺疊＝review_total）
function reviewHtml(r) {
  const more = r.review_more || [];
  if (!r.review.length) return '';
  let h = `<div class="section-title" id="sec-nv"><h2>例行討論（本次住院）</h2><span class="count">${r.review_total} 項${more.length ? '（先列 ' + r.review.length + ' 項）' : ''}</span></div><ol class="cards">${r.review.map((x, i) => cardHtml(x, i)).join('')}</ol>`;
  if (more.length) h += `<details class="review-more"><summary>其餘 ${more.length} 項（展開）</summary><ol class="cards">${more.map((x, i) => cardHtml(x, i + r.review.length)).join('')}</ol></details>`;
  if (r.review.length + more.length !== r.review_total) h += `<p class="msg err" role="alert">本次檢視列出 ${r.review.length + more.length} 項，與總數 ${r.review_total} 項不符；請以完整結果核對。</p>`;
  return h;
}
function gapsHtml(r) {
  const more = r.gaps_more || [], g1 = (g) => `<span title="影響：${esc((g.for_items || []).join('、'))}">${esc(fieldZh(g))}</span>`;
  if (!r.gaps.length) return '';
  return `<div class="section-title"><h2>待補資料</h2><span class="count">補了會改變上面的判定${more.length ? '；共 ' + (r.gaps.length + more.length) + ' 項' : ''}</span></div><div class="gaps">${r.gaps.map(g1).join('')}</div>`
    + (more.length ? `<details class="gaps-more"><summary>其餘 ${more.length} 項（展開）</summary><div class="gaps">${more.map(g1).join('')}</div></details>` : '');
}
// v12.0 B-01：三步驟（① 帶入與確認 ② 審視 ③ 傳達）；無結果時 ②③ 停用
function setStep(n) {
  const w = $('#assessWrap'); if (!w) return; const has = !!S.result; if (n > 1 && !has) n = 1;
  w.dataset.step = String(n);
  $$('#stepNav button').forEach((b) => { const k = +b.dataset.step; b.disabled = k > 1 && !has; if (k === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
  const pe = $('#ptEdit'); if (pe) pe.hidden = n === 1; ptUpdate();
  const tgt = n === 1 ? $('#f_orders') : $(`#result [data-pane="${n}"]`) || $('#result');
  if (tgt && n > 1) { tgt.setAttribute('tabindex', '-1'); tgt.focus({ preventScroll: true }); const nav = $('#stepNav'); if (nav) nav.scrollIntoView({ block: 'start' }); }
}
// v12.0 B-03：病人摘要列（任何步驟皆可見）
function ptUpdate() {
  const el = $('#ptSum'); if (!el) return; const v = (id) => (($(id) || {}).value || '').trim();
  const a = v('#f_alias'); if (!a) { el.textContent = '尚未輸入病人'; return; }
  const sx = { M: '男', F: '女' }[v('#f_sex')] || '', r = S.result, R = r && ((r.er || r).patient_context_v1 || {}).renal || {};
  const parts = [a, (v('#f_age') ? v('#f_age') + ' 歲' : '年齡未填') + sx, v('#f_wt') ? v('#f_wt') + ' kg' : '體重未填', v('#f_scr') ? 'SCr ' + v('#f_scr') : 'SCr 未填'];
  const cc = r && r.data_status_v113 && r.data_status_v113.crcl != null ? r.data_status_v113.crcl : R.crcl_cg; parts.push(r ? (cc != null ? 'CrCl ' + cc : 'CrCl 無法計算') : ''); 
  const gaps = r && r.gaps ? r.gaps.length : 0; if (gaps) parts.push('待補資料 ' + gaps + ' 項');
  el.textContent = parts.filter(Boolean).join('｜');
}
// v12.0 B-05：卡片只有一個「詳細」展開；內含之次層展開改為小標段落
function v125More(x, parts) {
  const flat = (s) => String(s || '').replace(/<details([^>]*)>\s*<summary>([\s\S]*?)<\/summary>/g, '<section$1><h4 class="more-h">$2</h4>').replace(/<\/details>/g, '</section>');
  const body = parts.filter(Boolean).map(flat).join('');
  const lab = [x.ddi4_v122 ? '交互作用機轉與監測' : '', x.beers_alt_v122 ? '替代方案' : '', (x.sub_items || []).length ? '合併 ' + x.sub_items.length + ' 項' : '', '依據來源', '介入編碼'].filter(Boolean).join('、');
  return `<details class="card-more"><summary>詳細（${esc(lab)}）</summary>${body}</details>`;
}
function tierZh128(o) { const f = (s) => s.replace(/下次門診或本次住院/g, '本次住院').replace(/下次門診／例行討論/g, '例行討論（本次住院）').replace(/下次門診與主治醫師討論/g, '本次住院期間與主治醫師討論').replace(/下次門診/g, '例行討論（本次住院）');
  const w = (x, d) => { if (d > 12 || !x || typeof x !== 'object' || typeof x.then === 'function') return; Object.keys(x).forEach((k) => { const v = x[k]; if (typeof v === 'string') { const n = f(v); if (n !== v) x[k] = n; } else w(v, d + 1); }); };
  try { w(o, 0); } catch (e) { /* 唯讀物件略過 */ } return o; }   // v12.8 G-03／W-01：住院情境時限用語單一化（逐字串就地改寫；Promise 等非資料物件不動）
function renderResult() {
  if (S.result && !S.result.__tz128) { tierZh128(S.result); S.result.__tz128 = true; }
  const r = S.result, el = $('#result');
  if (r.learner_hidden && !r.learner_done) {
    el.innerHTML = `<div class="learner-gate"><h2>先作答，再看系統結果</h2><p class="muted">列出您判斷今天需要處理的藥（成分名或院內品名，每行一個）。送出後與系統今日卡比對。</p>
      <label class="field"><span>我的判斷</span><textarea id="learnAns" rows="5" style="min-height:120px"></textarea></label>
      <details class="panel" style="margin:12px 0"><summary>進階作答（選填，供教師評核六個面向；系統不評分）</summary>${LEARN_DIMS.map((d) => `<label class="field"><span>${d[1]}</span><textarea data-dim="${d[0]}" rows="2" maxlength="400"></textarea></label>`).join('')}</details>
      <div class="actions"><button type="button" class="primary" id="learnGo">送出並比對</button></div><p class="msg" id="learnMsg" role="status"></p></div>`;
    return;
  }
  const U = r.unevaluated, urg = r.urgency;
  let h = '', NOTES128 = '';
  if (r.learner_cmp) h += `<div class="panel" style="margin-bottom:12px"><h2>作答比對</h2><p>找到 <b>${r.learner_cmp.found.length}</b>／${r.learner_cmp.today_total}；漏列 ${r.learner_cmp.missed.length}；多列 ${r.learner_cmp.extra.length}${r.learner_cmp.extra.length ? '（' + esc(r.learner_cmp.extra.join('、')) + '）' : ''}</p><p class="muted" id="cmpNote">${esc(r.learner_cmp.reference_zh || '比對對象為系統今日卡，系統結果為比較對象，非標準答案')}；「多列」不代表判斷錯誤，請與教師討論。</p></div>`;
  { const lp = (r.er || r).labs_pending_v127 || []; if (lp.length) h += `<p class="note" role="note"><b>檢驗待補</b>：${lp.map((x) => esc(x.zh) + '（' + esc((x.drugs || []).join('、')) + '）').join('、')}；未帶入檢驗值，相關提示以「無檢驗值」判定，帶入後重新計算。判定時間範圍：血糖 24 小時內（僅 basal insulin 為 72 小時內）；血鉀 7 日內（高風險 72 小時內）</p>`; }   // v12.7 R-08；v12.7.1 B-06
  if ((r.er || r).age_missing_v127) h += `<p class="note" role="note"><b>年齡未帶入</b>：高齡準則卡未評估</p>`;   // v12.7.1 B-01
  { const M9 = (r.er || r).missing_inputs_v129 || []; if (M9.length) h += `<div class="panel miss9" role="region" aria-label="補填即可判讀"><h2>補填即可判讀</h2><ul>${M9.map((x) => `<li><button type="button" class="linkish" data-goto="${esc(x.field)}">${esc(x.zh)}</button>：${esc(x.why_zh)}</li>`).join('')}</ul></div>`; }   // v12.9 W-21
  { const C9 = (r.er || r).coverage_v129; if (C9 && C9.rows && C9.rows.length) { const Z9 = { card: ['●', '有卡'], checked: ['✓', '已檢查'], clear: ['✓', '經查核免調整'], norec: ['○', '查核無建議'], missing: ['△', '缺資料'], unknown: ['？', '未查核'], na: ['—', '不適用'] }, F9 = { renal: '腎', hepatic: '肝', elder: '高齡', ddi: '交互作用', tube: '管灌' };
    h += `<details class="note cov9"${C9.n_lines_unknown ? ' open' : ''}><summary><b>逐藥涵蓋</b>：本床 ${C9.n_lines} 項全身性用藥中 ${C9.n_lines_unknown} 項有「未查核」面向；未查核＝系統尚無此藥此面向之知識，無卡不代表無問題，請人工審核</summary><div class="tbl-wrap"><table class="cov"><caption>● 有卡　✓ 已檢查未觸發或經查核免調整　○ 資料庫查無建議　△ 缺資料未能判讀　？ 未查核　— 不適用</caption><thead><tr><th scope="col">品項</th>${C9.facets.map((f) => `<th scope="col">${F9[f] || f}</th>`).join('')}</tr></thead><tbody>${C9.rows.map((x) => `<tr><th scope="row">${esc(x.name)}${x.local ? '（局部製劑）' : ''}</th>${C9.facets.map((f) => { const z = Z9[x.cells[f]] || ['', x.cells[f]]; return `<td class="cv-${esc(x.cells[f])}"><span aria-hidden="true">${z[0]}</span> ${z[1]}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></details>`; }   // v12.9 Z-04
  else { const cv = (r.er || r).coverage_v127 || []; const ZH = { built: '已建', none: '此面向尚無規則，請人工審核', na: '不適用' }; if (cv.length) h += `<details class="note"><summary><b>各藥已檢查面向</b>（尚無規則 ${cv.filter((x) => x.renal === 'none' || x.tube === 'none').length} 項；此面向尚無規則，請人工審核）</summary><p class="note">已建＝有規則檢查，不代表已核可。肝功能、劑量上限、高齡、交互作用：未納入本表。</p><table class="cov"><thead><tr><th scope="col">品項</th><th scope="col">腎劑量規則</th><th scope="col">管灌結論</th></tr></thead><tbody>${cv.map((x) => `<tr><th scope="row">${esc(x.name)}</th><td>${ZH[x.renal]}</td><td>${ZH[x.tube]}</td></tr>`).join('')}</tbody></table></details>`; } }   // v12.7 R-13（v12.9：外層區塊於註解前閉合）
  { const du = (r.er || r).dose_unparsed_v126 || []; if (du.length) h += `<p class="note" role="note"><b>劑量未判讀</b>：${du.map((d) => esc(d.name) + '（' + esc(d.reason_zh) + '）').join('、')}；相關劑量規則未評估</p>`; }   // v12.6 K-06
  { const rc = (r.er || r).renal_coverage_v121; if (rc) h += `<p class="note renal-cov" role="note"><b>${esc(rc.zh)}</b>（${esc(rc.basis_zh)}）${rc.uncovered_zh ? '；' + esc(rc.uncovered_zh) : ''}</p>`; }   // v11.11 D-03
  if (S.attest && !S.attest.ok) h += `<p class="attest-inline" role="note">部署版本未經驗證（${esc(S.attest.reasons.join('；'))}）：本結果只供測試。</p>`;
  const DS = r.data_status_v113;   // v11.3 B2／E1：資料狀態列（缺項明示；缺項之規則族列為未評估，不視為正常）
  if (DS) h += `<div class="data-status" role="status" aria-label="資料狀態">${DS.fields.map((f) => `<span class="ds-item${f.ok ? '' : ' ds-miss'}">${esc(f.zh)} ${f.ok ? esc(f.val || '✓') : '✗ 缺'}</span>`).join('')}${U.n ? `<span class="ds-item ds-miss">未解析 ${U.n} 行</span>` : ''}${(DS.not_evaluated || []).map((x) => `<span class="ds-note">本次未評估：${esc(x.zh)}</span>`).join('')}</div>`;
  h += labStripHtml(r);   // v11.6 K11c
  if (false && urg) h += `<div class="urgency ${esc(urg.tier)}" role="status"><span>溝通急迫度：${esc(urg.zh)}</span><small>${esc(urg.basis_zh || '')}${r.priority_v113 ? '　｜處理時限：' + esc(r.priority_v113.zh) + (r.priority_v113.acute_facts.length ? '（' + esc(r.priority_v113.acute_facts.join('、')) + '）' : '') : ''}</small></div>`;
  const MI = (((r.tier1_shadow || {}).missing_inputs_v109 || {}).ask_user) || [];
  if (MI.length) h += `<div class="panel" style="margin-bottom:12px"><h2>補這些檢驗值，可多判定 ${MI.reduce((n, x) => n + x.unlocks.length, 0)} 項高風險情境</h2><ul>${MI.map((x) => `<li>${esc(x.input)}</li>`).join('')}</ul><p class="muted">未提供時，相關情境列為無法評估，不視為正常。</p></div>`;
  if (U.n) h += `<div class="unevaluated" role="alert"><b>未評估 ${U.n} 行：以下醫囑沒有進入評估，今日清單不完整。</b><ul>${U.lines.map((x) => `<li><span class="code">${esc(x.raw)}</span>　${esc(x.reason_zh)}</li>`).join('')}</ul></div>`;
  if (r.status !== 'ok') h += `<p class="msg">${esc(r.status_zh || '')}</p>`;
  const PV = r.priority_v119;   // v11.9 S-013：當日全部列出，其餘補足 3 項；其他收合計數
  if (false && PV && PV.shown.length) h += `<div class="panel prio" role="region" aria-label="本床優先處理" style="margin-bottom:12px"><h2>本床優先處理</h2><ol>${PV.shown.map((t) => `<li><span class="badge sev">${esc(t.when_zh)}</span> ${esc(t.title_zh)}</li>`).join('')}</ol>${PV.other_n ? `<p class="muted">${esc(PV.other_zh)}：見下方清單</p>` : ''}</div>`;
  h += v120ResultExtras(r);   // v11.10 S-144
  h += labDueHtml(r);   // v11.10 S-132
  const AC = r.acb_v119;   // v11.9 S-012
  if (AC && (AC.listed || []).length) h += `<p class="muted acb">${esc(AC.scale_zh)}：總分 <b>${AC.total}</b>${AC.ge3 ? '（≥3，臨床意義顯著）' : ''}｜${AC.listed.map((x) => `${esc(x.drug)} ${x.score} 分（${esc(x.source_ref)}）`).join('、')}${AC.unlisted_zh ? '｜' + esc(AC.unlisted_zh) : ''}</p>`;
  else if (AC && AC.error_zh) h += `<p class="muted acb">${esc(AC.error_zh)}</p>`;
  const T3 = PV ? [] : (r.top3_v110 || {}).items || [];
  if (T3.length > 1) h += `<div class="panel" style="margin-bottom:12px"><h2>今日優先三項</h2><ol>${T3.map((t) => `<li>${esc(t.title_zh)}　<span class="muted">${esc(SEV_ZH[t.severity_class] || t.severity_class)}${t.evidence_status === 'pending_source' ? '・依據待登錄' : ''}</span></li>`).join('')}</ol><p class="muted">${esc(r.top3_v110.basis_zh)}</p></div>`;
  const T1 = r.today.filter((x) => x.severity_class === 'critical'), T2 = r.today.filter((x) => x.severity_class !== 'critical');   // v11.10 S-137：分組標題依時限
  { const nNV = (r.review_total != null ? r.review_total : (r.review || []).length);   // v12.0 B-06：本床優先處理＝時限導覽（每一問題只在下方出現一次）
    NOTES128 = h; h = `<nav class="prio-nav" aria-label="本床優先處理"><b>本床優先處理</b><a href="#sec-sd" class="${T1.length ? 'hot' : 'zero'}">當日 ${T1.length}</a><a href="#sec-72" class="${T2.length ? 'warm' : 'zero'}">72 小時內 ${T2.length}</a><a href="#sec-nv" class="${nNV ? '' : 'zero'}">例行討論 ${nNV}</a>${U.n ? `<span class="badge sev">未評估：${esc(((r.scope_v121 || {}).unevaluated_names || []).join('、') || (U.n + ' 行'))}・清單不完整</span>` : ''}</nav>`; NOTES128 = v121Scope(r) + NOTES128;   // v12.8 G-09：卡片緊接本床優先處理；判讀限制收合於後
    { const E8 = r.er || r, ek = Object.keys(E8).filter((k) => /error/.test(k) && E8[k] && typeof E8[k] !== 'object').concat(['v113_rules', 'v116_rules', 'v126_rules', 'v127_rules'].filter((k) => E8[k] && E8[k].ok === false));
      if (ek.length) h += `<div class="unevaluated" role="alert"><b>部分規則未執行（系統錯誤 ${ek.length} 項），本次清單不完整；請回報維護者。</b></div>`;   // v12.8 G-03
      const du = E8.dose_unparsed_v126 || [], ru = E8.route_unconfirmed_v128 || [], sw8 = E8.stop_word_v1281 || [], ud8 = E8.unit_dose_v1281 || [];
      if (sw8.length) h += `<p class="note" role="note"><b>醫令含停用字樣</b>：${sw8.map(esc).join('、')}；已照常評估，請確認是否已停用</p>`;   // v12.8.1 B-02
      if (ud8.length) h += `<p class="note" role="note"><b>單位劑量</b>：${ud8.map((d) => esc(d.name) + ' 每次 ' + d.per + ' 單位、' + (d.sliding ? '依血糖調整，每日單位無法計算' : (d.daily != null ? '每日 ' + d.daily + ' 單位' : '每日單位未知'))).join('；')}</p>`;   // v12.8.1 B-05
      if (du.length || ru.length) h += `<p class="note" role="note"><b>未判讀</b>：${du.map((d) => esc(d.name) + '（' + esc(d.reason_zh) + '）').concat(ru.map((d) => esc(d.name) + '（' + esc(d.reason_zh) + '）')).join('、')}；相關規則未評估</p>`; } }
  if (T1.length) h += `<div class="section-title" id="sec-sd"><h2>當日</h2><span class="count">${T1.length} 項${U.n ? '・清單不完整' : ''}</span></div><ol class="cards">${T1.map((x, i) => cardHtml(x, i)).join('')}</ol>`;
  h += `<div class="section-title" id="sec-72"><h2>72 小時內</h2><span class="count">${T2.length} 項</span></div>`;
  h += T2.length ? `<ol class="cards">${T2.map((x, i) => cardHtml(x, i + T1.length)).join('')}</ol>` : '<p class="muted">本次沒有 72 小時內須處理的項目。</p>';
  h += reviewHtml(r);   // v11.4 #10
  if ((r.demoted || []).length) h += `<details class="demoted"><summary>依院內設定調低提醒等級 ${r.demoted.length} 項（點此檢視）</summary><ol class="cards">${r.demoted.map((x, i) => cardHtml(x, i).replace('<p class="card-why">', `<p class="muted">降級原因：${esc(x.demote_reason_zh || '')}</p><p class="card-why">`)).join('')}</ol></details>`;
  if (NOTES128) h += `<details class="limits128"><summary>判讀限制與資料狀態（${(NOTES128.match(/role="(note|alert|status)"/g) || []).length} 項）</summary>${NOTES128}</details>`;   // v12.8 G-09
  if (r.stabilize_v96 && r.stabilize_v96.source_hidden_n) h += `<p class="muted">${r.stabilize_v96.source_hidden_n} 項卡片之來源尚未核對，已標「來源尚未核對」。</p>`;
  h += gapsHtml(r);   // v11.4 #10
  h += `<div class="actions step-next"><button type="button" class="primary" data-gostep="3">下一步：③ 傳達（交班、給醫師）</button></div></div><div class="step-pane" data-pane="3">`;   // v12.0 B-01
  h += `<div class="section-title"><h2>交班</h2><span class="count">${handoffLines1293(r).length} 行</span></div><div class="handoff" id="handoffText">${esc(handoffLines1293(r).join('\n'))}</div>
    <div class="handoff-actions"><button type="button" id="copyHandoff">複製交班</button><button type="button" id="copyDoctor">複製給醫師</button><button type="button" id="copySbar">複製 SBAR</button><button type="button" id="copyCare">照護者說明</button><button type="button" class="ghost" id="toBoard">到看板</button></div>`;
  if (r.policy_shadow_v104 && r.policy_shadow_v104.scope_note_zh) h += `<p class="muted" id="scopeNote">${esc(r.policy_shadow_v104.scope_note_zh)}</p>`;   // v10.4：不評估範圍固定一行（範圍契約第 3 層）
  h += '<p class="muted">化療處方之劑量與療程不在本系統判讀範圍。</p>';   // v11.10 S-256
  h += `<div class="actions"><button type="button" class="ghost" data-gostep="2">回 ② 審視</button></div></div>`;
  h += `<p class="disclaimer">${esc(r.disclaimer_zh)}${r.persisted === false ? '　' + esc(r.persist_error_zh) : ''}</p>`;
  el.innerHTML = '<div class="step-pane" data-pane="2">' + h;
}
// ===== v12.9.3 安全修正（2026-12-25）：合併卡之每一項行動都要出現在每一種輸出；依時限排序；提示與處方、輸入一致 =====
// 只改網頁呈現：引擎、規則檔、門檻與時限判定均未變更
const REVIEW_NOTE_1293 = (n) => `例行討論 ${n} 項未列於此，見「複製給醫師」全文`;
const restNotes1293 = (r, c) => [...(c.review.length ? [REVIEW_NOTE_1293(c.review.length)] : []), ...((r.demoted || []).length ? [`依院內設定調低提醒等級 ${r.demoted.length} 項未列於此`] : [])];
// 主建議所屬的藥：合併卡的 drugs 是全部成員之聯集。依序看標題點名的藥、理由點名的藥、第一個藥（引擎合併時主卡的藥排第一）；只從本來就有的藥名裡挑，不自行推測
const named1293 = (D, t) => { const w = String(t || '').toLowerCase(); return D.filter((d) => { const k = String(d || '').toLowerCase(); for (let i = k ? w.indexOf(k) : -1; i >= 0; i = w.indexOf(k, i + 1)) if (!/[a-z]/.test(w[i - 1] || '')) return true; return false; }); };   // omeprazole 不會誤認成 esomeprazole
// 引擎主建議本來就沒有藥名的規則（低血糖、電解質危險值）：不替它掛藥名
const NODRUG_1293 = /^(V97_HYPOGLYCEMIA|V116_NA_CRITICAL_LOW|V116_K_CRITICAL_HIGH|V116_K_LOW_NO_SUPP|L4_ELECTROLYTE_RECHECK|V116_(K|NA)_RECHECK_OVERDUE|L3_LAB_CRITICAL_ELECTROLYTE)$/;
function own1293(x) { const D = x.drugs || []; if ((x.sub_items || []).length && NODRUG_1293.test(String(x.rule_id || '')) && !named1293(D, x.why_zh).length) return []; if (D.length < 2) return D;
  const T = named1293(D, title1293(x).split('｜').slice(1).join('｜')); if (T.length && T.length < D.length) return T;
  if (!(x.sub_items || []).length) return D;
  const W = named1293(D, x.why_zh); return W.length ? W : D.slice(0, 1); }
function ownSub1293(s) { const D = s.drugs || []; if (D.length < 2) return D; const W = named1293(D, s.basis_zh); return W.length ? W : /^(L2_RENAL_|L2_LABEL_|L3_MAX_)/.test(String(s.rule_id || '')) ? D.slice(0, 1) : D; }
const ownLabel1293 = (x) => { const o = own1293(x); return o.length ? o.join('、') : ''; };
// 濃度過高而主建議為暫停時，同一藥之常規劑量建議只在續用時才適用（逐條列名，不以字樣推測）
function resume1293(x, s) { return /^V119_(DIGOXIN|LITHIUM)_LEVEL_HIGH$/.test(String(x.rule_id || '')) && /^(V126_DIGOXIN_CKD|L2_RENAL_DIGOXIN|L3_MAX_DIGOXIN_GE65|L2_RENAL_LITHIUM)$/.test(String(s.rule_id || '')) && /暫停/.test(String(x.action_zh || '')); }
function cardsOf1293(r) { return { today: (r.today || []).map((x, i) => [x, i]).sort((a, b) => (SEV_RANK[b[0].severity_class] || 0) - (SEV_RANK[a[0].severity_class] || 0) || a[1] - b[1]).map((p) => p[0]), review: (r.review || []).concat(r.review_more || []) }; }
function subs1293(x) {   // 合併項：同藥同行動者只列一次
  const key = (d, a) => (d || []).slice().sort().join('/') + '|' + String(a || '').trim(), seen = new Set([key(x.drugs, x.action_zh)]);
  return (x.sub_items || []).filter((s) => { if (!s.action_zh && !s.basis_zh) return false; const k = key(s.drugs, s.action_zh || s.basis_zh); if (seen.has(k)) return false; seen.add(k); return true; })
    .map((s) => ({ sev: s.severity_class && s.severity_class !== x.severity_class ? `【${SEV_ZH[s.severity_class] || ''}】` : '', drugs: ownSub1293(s).join('、'), basis: String(s.basis_zh || '').trim(), act: String(s.action_zh || '').trim(), cond: resume1293(x, s) ? '若續用或恢復用藥，再依此：' : '' })); }
function subLine1293(s, brief) { return `${s.sev}${s.drugs ? s.drugs + '：' : ''}${(!brief || !s.act) && s.basis ? s.basis : ''}${s.act ? (!brief && s.basis ? ' → ' : '') + (s.cond || '') + s.act : ''}`; }
function title1293(x) { const t = String(x.title_zh || ''); return (x.sub_items || []).length ? t.replace(/｜含(?:當日|72 小時內|例行討論(?:（本次住院）)?|資訊)：.*$/, '') : t; }   // 合併項已逐項列出，標題不再重複
function unread1293(r) { return [].concat((r.dose_unparsed_v126 || []).filter((d) => !/^單次醫令/.test(d.reason_zh || '')), r.route_unconfirmed_v128 || []).map((d) => `${d.name}（${d.reason_zh}）`); }
function unreadLine1293(r) { const u = unread1293(r); return u.length ? `未判讀：${u.join('、')}；與途徑、劑量有關的規則可能沒有評估，請人工確認` : ''; }
function mergedHtml1293(x) { if (!/^(critical|act_today)$/.test(x.severity_class)) return ''; const L = subs1293(x); return L.length ? `<ul class="merged1293" style="margin:4px 0 6px;padding-left:20px">${L.map((s) => `<li class="card-act">${esc(subLine1293(s, true))}</li>`).join('')}</ul>` : ''; }
const main1293 = (x) => { const o = ownLabel1293(x); return `${o && (named1293(own1293(x), title1293(x)).length < own1293(x).length || own1293(x).length < (x.drugs || []).length) ? `（${o}）` : ''}${x.action_zh}`; };
function handoffLines1293(r) {
  const c = cardsOf1293(r), old = Array.isArray(r.handoff) ? r.handoff : [], out = old.filter((l) => !/^R\d+：/.test(String(l))), u = unreadLine1293(r);
  if (u) { let at = 0; out.forEach((l, i) => { if (/^(S：|危急：|未評估：)/.test(String(l))) at = i + 1; }); out.splice(at, 0, u); }
  c.today.forEach((x, i) => { out.push(`R${i + 1}：【${SEV_ZH[x.severity_class] || ''}】${title1293(x)}—${main1293(x)}`); subs1293(x).forEach((s) => out.push(`　併同 ${subLine1293(s, true)}`)); });
  return out.concat(restNotes1293(r, c));
}
// 對帳：每一項行動要和它的藥名出現在同一行；少一項就不複製。病房單逐床核對
function missing1293(r, text, withReview) { const c = cardsOf1293(r), miss = [], L = String(text).split('\n').map((l) => l.toLowerCase());
  c.today.concat(withReview ? c.review : []).forEach((x) => { [{ a: x.action_zh, d: own1293(x) }].concat((x.sub_items || []).map((s) => ({ a: s.action_zh || s.basis_zh, d: ownSub1293(s) }))).forEach((p) => { const t = String(p.a || '').trim().toLowerCase(); if (!t) return;
    if (!L.some((l, i) => l.indexOf(t) >= 0 && p.d.every((n) => (l + ' ' + (/^\s*(建議|併同)/.test(l) ? L[i - 1] || '' : '')).indexOf(String(n).toLowerCase()) >= 0))) miss.push(p.a); }); }); return miss; }
function copyAll1293(text, label, pairs, withReview) { const n = pairs.reduce((m, p) => m + missing1293(p.r, p.text, withReview).length, 0);
  if (n) { msg(`有 ${n} 項行動未列入${label}，已停止複製。請改看畫面逐項傳達，並通知維護者。`, true); return; } return copy(text, label); }
const SU_1293 = /glimepiride|glipizide|gliclazide|glibenclamide|glyburide|gliquidone|chlorpropamide|tolbutamide|tolazamide|acetohexamide/i;
function fix1293(r, d) {
  if (!r || !Array.isArray(r.today)) return r;
  const LB = (d || {}).labs || {}, qtc = String(LB.qtc || '').trim(), hasQtc = qtc !== '' && Number(qtc) >= 200 && Number(qtc) <= 800;   // 不合理值不取代原句
  const ah = ((d || {}).labs_age_h || {}).qtc, qd = ah !== undefined && ah !== '' && isFinite(Number(ah)) ? Math.floor(Number(ah) / 24) : (String(LB.lab_days_ago || '').trim() !== '' && isFinite(Number(LB.lab_days_ago)) ? Number(LB.lab_days_ago) : null);
  const qtcZh = `已輸入 QTc ${qtc} ms（${qd === null ? '採檢日未填，請確認是否為近期' : qd === 0 ? '今天' : qd + ' 天前' + (qd > 7 ? '，請確認是否重做' : '')}）`, qtcRecent = hasQtc && qd !== null && qd <= 7;
  const noStop = !((d || {}).stopped_lines_v113 || []).length;   // 停用欄有任何內容：剛停的磺醯尿素類仍可能造成延遲性低血糖，保留原句
  const LS = Array.isArray(r.line_status) ? r.line_status : [], ing = LS.map((x) => (x.ingredients || []).join(' ') + ' ' + (x.raw || '') + ' ' + (x.product_name || '')).join(' ');
  const noSU = noStop && LS.length > 0 && LS.every((x) => x.status === 'resolved' && (x.ingredients || []).length) && !(r.unevaluated || {}).n && !SU_1293.test(ing);   // 全部醫囑都認得、且確定沒有磺醯尿素類才刪句；有任何未知就保留原文
  const noIns = noStop && LS.length > 0 && LS.every((x) => x.status === 'resolved' && (x.ingredients || []).length) && !(r.unevaluated || {}).n && !/insulin/i.test(ing);
  const q = (t) => hasQtc ? String(t).replace(/未輸入近期 ECG QTc（未判讀：ECG 待補）/g, qtcZh) : t;
  const g = (id, t) => { t = String(t); if (id === 'L3_HYPOGLYCEMIA_RISK') { if (noSU) t = t.replace('確認磺醯尿素類暫停、胰島素劑量', '確認胰島素劑量'); else if (noIns) t = t.replace('確認磺醯尿素類暫停、胰島素劑量', '確認磺醯尿素類暫停'); }
    if (id === 'L3_INPATIENT_HYPERGLYCEMIA' && noSU) t = t.replace('，磺醯尿素類住院期間是否續用', ''); return t; };
  const one = (c) => { const n = Object.assign({}, c); ['why_zh', 'basis_zh'].forEach((k) => { if (n[k]) n[k] = q(n[k]); }); ['action_zh', 'title_zh'].forEach((k) => { if (n[k]) n[k] = g(c.rule_id, n[k]); });
    if (qtcRecent && Array.isArray(n.missing)) n.missing = n.missing.filter((m) => m !== 'ecg_qtc'); if (Array.isArray(n.sub_items)) n.sub_items = n.sub_items.map(one); return n; };
  ['today', 'review', 'review_more', 'demoted'].forEach((k) => { if (Array.isArray(r[k])) r[k] = r[k].map(one); });
  [(r.priority_v119 || {}).shown, (r.top3_v110 || {}).items].forEach((L0) => { if (Array.isArray(L0)) L0.forEach((t, i) => { if (t && t.title_zh) L0[i] = Object.assign({}, t, { title_zh: g(t.rule_id, t.title_zh) }); }); });
  if (qtcRecent) ['gaps', 'gaps_more'].forEach((k) => { if (Array.isArray(r[k])) { const n0 = r[k].length; r[k] = r[k].filter((x) => x.field !== 'ecg_qtc'); if (typeof r.gaps_total === 'number') r.gaps_total -= n0 - r[k].length; } });
  if (Array.isArray(r.route_unconfirmed_v128)) r.route_unconfirmed_v128 = r.route_unconfirmed_v128.map((x) => /醫令途徑與品項劑型不符/.test(x.reason_zh || '') ? Object.assign({}, x, { reason_zh: '系統對到的院內品項與開立途徑不同，例如口服卻對到針劑；請改用院內碼或院內品名再分析，院內沒有該劑型時請人工判讀' }) : x);
  return r;
}
function doctorText() {
  const r = S.result, PC = (r.priority_v119 || {}).counts || {}, c = cardsOf1293(r), u = unreadLine1293(r); const lines = [`【藥師用藥評估】${$('#f_alias').value}　當日 ${PC.critical || 0} 項、72 小時內 ${PC.act_today || 0} 項、例行討論 ${PC.review || 0} 項`];   // v11.10 S-136
  if (r.unevaluated.n) lines.push(`未評估醫囑 ${r.unevaluated.n} 行（未納入下列，請今日確認）` + ((r.unevaluated.lines || []).length ? '：' + r.unevaluated.lines.map((x) => String(x.raw || '').slice(0, 40)).join('｜') : ''));
  if (u) lines.push(u);
  const put = (x, i) => { lines.push(`${i + 1}.【${SEV_ZH[x.severity_class] || ''}】${title1293(x)}：${x.why_zh}`, `   建議${(x.sub_items || []).length && ownLabel1293(x) ? `（${ownLabel1293(x)}）` : ''}：${x.action_zh}`); subs1293(x).forEach((s) => lines.push(`   併同 ${subLine1293(s)}`)); };
  c.today.forEach(put); if (c.review.length) { lines.push('── 例行討論（本次住院）'); c.review.forEach((x, i) => put(x, i + c.today.length)); }
  if ((r.demoted || []).length) lines.push(`另有 ${r.demoted.length} 項依院內設定調低提醒等級：${r.demoted.map((x) => title1293(x)).join('；')}`);
  return lines.join('\n');
}
async function copy(text, label) { try { await navigator.clipboard.writeText(text); live(`已複製${label}`); msg(`已複製${label}。`); } catch (e) { msg('瀏覽器不允許複製；請手動選取文字。', true); } }

// ── 儀表板
const fmtRate = (x) => (x && x.value != null ? `${x.value}<small>%</small>` : `<span class="muted" style="font-size:20px">${esc((x && x.display_zh) || '尚無資料')}</span>`);
const fmtNum = (v, unit) => (v == null ? '<span class="muted" style="font-size:20px">尚無資料</span>' : `${v}<small>${unit || ''}</small>`);
function spark(pts) { const v = (pts || []).filter((p) => p.value != null); if (v.length < 2) return ''; const lo = Math.min(...v.map((p) => p.value)), hi = Math.max(...v.map((p) => p.value)), W = 200, H = 28;
  const xy = v.map((p, i) => `${(i * W / (v.length - 1)).toFixed(1)},${(H - 3 - (hi === lo ? 11 : (p.value - lo) * (H - 6) / (hi - lo))).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${xy}" fill="none" stroke="#0b4f8a" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`; }
function kpi(code, label, val, sub, sp) { return `<div class="kpi"><span class="k-code">${code}</span><div class="k-label">${label}</div><div class="k-val">${val}</div>${sub ? `<div class="k-sub">${sub}</div>` : ''}${sp || ''}</div>`; }
// v11.4 F2：有數值者為卡片；無數值者（尚無資料或分母未達門檻）收合為一行，列出分母／門檻，不以空卡佔版面
function kpiSet(k) {
  const tiles = [], pend = [];
  const pendOne = (code, label, why) => pend.push(`<li class="kpi-pend-item"><span class="k-code">${esc(code)}</span>${esc(label)}（${esc(why)}）</li>`);
  return {
    rate(code, label, x, sub, sp) { if (x && x.value != null) tiles.push(kpi(code, label, fmtRate(x), sub, sp)); else pendOne(code, label, x && x.den ? `分母 ${x.den}／門檻 ${k}` : '尚無資料'); },
    num(code, label, v, unit, sub, n) { if (v != null) tiles.push(kpi(code, label, fmtNum(v, unit), sub)); else pendOne(code, label, n ? `n＝${n}` : '尚無資料'); },
    counts() { return { tiles: tiles.length, pending: pend.length }; },
    html() { return (tiles.length ? `<div class="kpis">${tiles.join('')}</div>` : '') + (pend.length ? `<div class="kpi-pending" role="note"><b>資料累積中 ${pend.length} 項</b><ul>${pend.join('')}</ul></div>` : ''); }
  };
}
async function loadDash() {
  const el = $('#dash'); el.setAttribute('aria-busy', 'true');
  { let ch = null; try { ch = JSON.parse(store.get('anshin_dash_cache_v120') || 'null'); } catch (e0) { ch = null; }   // v11.10 S-153
    el.innerHTML = ch && ch.html ? `<p class="muted" role="status">載入最新資料中…以下為上次資料（資料時間：${esc(new Date(ch.t).toLocaleString('zh-TW', { hour12: false }))}）</p>` + ch.html : '<div class="skel" role="status">載入成效資料中…</div><div class="skel"></div><div class="skel"></div>'; }
  const r = await api('dashboard', { days: $('#dashDays').value, unit: $('#dashUnit').value || '__all__' });
  el.removeAttribute('aria-busy');
  if (!r.ok) { el.innerHTML = `<p class="msg err">${esc(r.error_zh)}</p>`; return; }
  const c = r.clinical, p = r.process, t = r.teaching, k = r.filters.small_cell_k;
  $('#dashSub').textContent = `評估 ${r.n_encounters_display_zh} 次；分母小於 ${k} 不顯示數值；更新於 ${new Date(r.generated_at).toLocaleString('zh-TW', { hour12: false })}${r.precomputed_at_v122 ? '（每 6 小時預先彙整之資料）' : ''}`;
  const hv = (x) => (x && x.value != null ? `${x.value}<small>%</small>` : `<small>${esc((x && x.display_zh) || '尚無資料')}</small>`);
  let h = `<div class="dash-hero" role="group" aria-label="本期摘要"><div><b>評估次數</b><span>${esc(r.n_encounters_display_zh)}</span></div><div><b>醫師採納今日卡</b><span>${hv(c.Q3_adopted)}</span></div><div><b>今日卡→醫師回覆中位數</b><span>${c.Q4_lead_h.median != null ? c.Q4_lead_h.median + '<small>小時</small>' : '<small>尚無資料</small>'}</span></div><div><b>學員找到今日卡</b><span>${hv(t.E1_found)}</span></div></div>`;
  h += '<h2 class="sr-only">臨床品質與流程</h2>';
  const ks1 = kpiSet(k), ksS = kpiSet(k);   // v12.0 B-08：系統指標另區（ksS 須先於首次使用宣告）   // v11.4 F2：無數值者收合為「資料累積中」一行
  ksS.rate('P1', '品名辨識率', p.P1_resolved, p.P1_resolved.den ? `${p.P1_resolved.num ?? '—'}／${p.P1_resolved.den} 行` : '', spark(r.spc.P1.points));
  ksS.rate('P2', '每日劑量計算率', p.P2_dose, p.P2_dose.den ? `${p.P2_dose.num ?? '—'}／${p.P2_dose.den} 行` : '', spark(r.spc.P2.points));
  ks1.rate('Q2', '藥師同意今日卡', c.Q2_agree, '回饋中「同意」比例', spark(r.spc.Q2.points));
  ks1.rate('Q3', '醫師採納', c.Q3_adopted, '含部分採納');
  ks1.num('Q4', '今日卡→醫師回覆', c.Q4_lead_h.median, ' 小時', `中位數；n＝${c.Q4_lead_h.n}`, c.Q4_lead_h.n);
  ksS.num('P4', '伺服器時間', p.P4_server_s.p50, ' 秒', p.P4_server_s.p95 != null ? `p95 ${p.P4_server_s.p95} 秒` : '');
  ks1.num('Q5', '未評估醫囑行', c.Q5_unevaluated_lines.value, ' 行', `有未評估之評估 ${c.Q5_unevaluated_lines.encounters_with} 次`);
  ks1.num('平衡', '今日卡／床', c.today_per_bed, ' 張', '監測提示疲勞');
  ksS.rate('P5', '伺服器分析逾 90 秒', p.P5_slow90_v121, '逾時次數／伺服器分析次數（S-213）');   // v11.11
  ksS.rate('P6', '本機分析比例', p.P6_local_v121, '本機引擎判讀／全部評估');
  if (c.same_day_judged_v121) { const sj = c.same_day_judged_v121; if (sj.value != null) ks1.num('D2', '當日卡判讀為不需當日', sj.value, '%', `${sj.not_same_day}／${sj.judged} 張（門檻 30%）`); else ks1.num('D2', '當日卡判讀為不需當日', null, '', '', sj.judged); }
  h += ks1.html() + ((p.rule_switch_v121 || []).length ? `<p class="note" role="note"><b>目前停用規則 ${p.rule_switch_v121.length} 條</b>：${p.rule_switch_v121.map((x) => esc(x.rule_id + '（' + x.reason_zh + '，' + x.date + '）')).join('、')}</p>` : '') + '<div class="charts">';
  const sysH = ksS.html() + pchart(r.spc.P1, 'P1 品名辨識率（週）', '中心線為期間平均；虛線為 ±3σ 管制界限；圈起者為特殊原因。');
  h += pchart(r.spc.Q2, 'Q2 藥師同意今日卡（週）', '比例下降時，檢視該週今日卡是否為假警示。');
  h += cfdChart(r.cfd);
  h += `<details class="sys-health"><summary>系統健康（品名辨識、劑量計算、伺服器時間、本機分析比例）</summary>${sysH}</details>`;   // v12.0 B-08
  h += heatTable(r.heatmap, k);
  if (r.field_src_v122 && r.field_src_v122.encounters) { const fs = r.field_src_v122; h += `<section class="panel"><h3>欄位來源（${fs.encounters} 次評估）</h3><p>HIS 帶入 ${fs.his_fields} 欄、手動 ${fs.manual_fields} 欄、修改 HIS 值 ${fs.edited_fields} 欄</p>${fs.top_edited.length ? `<p>常被手動修改：${fs.top_edited.map((x) => esc(x.field) + (x.n != null ? ' ' + x.n : '')).join('、')}</p>` : ''}<p class="muted">${esc(fs.note_zh)}</p></section>`; }   // v11.12 S-226
  h += '</div><h2 style="margin:8px 0 12px">教學成效（EPA5）</h2>';
  const ks2 = kpiSet(k);
  ks2.rate('E1', '學員找到今日卡', t.E1_found, '學員作答 vs 系統今日卡');
  ks2.rate('E2', '學員多列', t.E2_extra, '列出但非今日卡');
  ks2.rate('E4', '評核完成率', t.E4_rated, '已評核／已作答');
  ks2.num('E5', '回饋時效', t.E5_feedback_h.median, ' 小時', `中位數；n＝${t.E5_feedback_h.n}`, t.E5_feedback_h.n);
  h += ks2.html() + `<div class="charts">${entrustChart(t.E3_entrustment, t.E3_n, k)}</div>`;
  if (r.test_excluded_encounters) h += `<p class="muted" role="note">已排除測試資料之評估 ${r.test_excluded_encounters} 次。</p>`;
  h += `<div class="notbuilt"><b>尚未建置之指標</b><ul>${r.not_built_zh.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div><div id="healthBox"></div>`;
  el.innerHTML = h;
  try { store.set('anshin_dash_cache_v120', JSON.stringify({ t: Date.now(), html: h.replace('<div id="healthBox"></div>', '') })); } catch (e1) {}
  if (S.healthAfterDash) { S.healthAfterDash = false; health(); }
}
function pchart(s, title, note) {
  const pts = (s && s.points) || [], W = 640, H = 240, L = 44, R = 12, T = 16, Bm = 40;
  const vals = pts.filter((p) => p.value != null);
  if (!vals.length) return `<figure class="chart"><h2>${esc(title)}</h2><p>資料不足（每週分母需達門檻）。</p></figure>`;
  const lo = Math.max(0, Math.min(...vals.map((p) => Math.min(p.value, p.lcl ?? p.value))) - 5), hi = Math.min(100, Math.max(...vals.map((p) => Math.max(p.value, p.ucl ?? p.value))) + 5);
  const x = (i) => L + (pts.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (pts.length - 1)), y = (v) => T + (hi - v) * (H - T - Bm) / ((hi - lo) || 1);
  const path = (key) => pts.map((p, i) => (p[key] == null ? null : `${x(i)},${y(p[key])}`)).filter(Boolean);
  const line = pts.map((p, i) => (p.value == null ? null : [x(i), y(p.value)])).filter(Boolean);
  const grid = [lo, (lo + hi) / 2, hi].map((g) => `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" stroke="#e9eef3"/><text x="${L - 6}" y="${y(g) + 4}" text-anchor="end" font-size="13" fill="#55657a">${Math.round(g)}%</text>`).join('');
  const lbl = pts.map((p, i) => (i % Math.ceil(pts.length / 6) === 0 ? `<text x="${x(i)}" y="${H - 18}" text-anchor="middle" font-size="13" fill="#55657a">${esc(p.week.slice(5))}</text>` : '')).join('');
  const sp = pts.map((p, i) => (p.special && (p.special === 'outside_limits' || !(i > 0 && pts[i - 1].special === p.special)) ? `<circle cx="${x(i)}" cy="${y(p.value)}" r="9" fill="none" stroke="#b42318" stroke-width="2"/><text x="${x(i)}" y="${y(p.value) - 13}" text-anchor="middle" font-size="13" font-weight="700" fill="#b42318">${p.special === 'outside_limits' ? '超界' : '連續 8 點同側'}</text>` : (p.special ? `<circle cx="${x(i)}" cy="${y(p.value)}" r="9" fill="none" stroke="#b42318" stroke-width="2"/>` : ''))).join('');
  const aria = `${title}：中心線 ${s.center}%；` + vals.map((p) => `${p.week} ${p.value}%${p.special ? '（特殊原因）' : ''}`).join('；');
  return `<figure class="chart"><h2>${esc(title)}</h2><p>${esc(note)}</p>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grid}
      <line x1="${L}" x2="${W - R}" y1="${y(s.center)}" y2="${y(s.center)}" stroke="#0b4f8a" stroke-width="1.5"/>
      <polyline points="${path('ucl').join(' ')}" fill="none" stroke="#8a4b00" stroke-dasharray="5 4"/><polyline points="${path('lcl').join(' ')}" fill="none" stroke="#8a4b00" stroke-dasharray="5 4"/>
      <polyline points="${line.map((q) => q.join(',')).join(' ')}" fill="none" stroke="#142233" stroke-width="2"/>
      ${line.map((q) => `<circle cx="${q[0]}" cy="${q[1]}" r="3.5" fill="#142233"/>`).join('')}${sp}${lbl}</svg>
    <div class="legend"><span><i style="background:#0b4f8a"></i>中心線 ${s.center}%</span><span><i style="background:#8a4b00"></i>管制界限</span><span><i style="background:#b42318"></i>特殊原因</span></div>
    <details><summary>以表格檢視</summary><table><thead><tr><th scope="col">週</th><th scope="col">分母</th><th scope="col">值</th><th scope="col">下限</th><th scope="col">上限</th><th scope="col">特殊原因</th></tr></thead><tbody>
    ${pts.map((p) => `<tr><td>${esc(p.week)}</td><td>${p.suppressed ? '＜門檻' : p.den}</td><td>${p.value ?? '—'}</td><td>${p.lcl ?? '—'}</td><td>${p.ucl ?? '—'}</td><td>${p.special ? (p.special === 'outside_limits' ? '超出管制界限' : '連續 8 點同側') : ''}</td></tr>`).join('')}</tbody></table></details>
    <p class="chart-src">資料期間：${esc(pts[0].week)}～${esc(pts[pts.length - 1].week)}（每週）｜分子／分母：${esc(s.def_zh || title)}｜資料來源：本系統評估與回饋紀錄（後端彙整，不含個別病人）｜分母小於門檻之週不顯示數值</p>
    <button type="button" class="ghost" data-csv="${esc(encodeURIComponent('週,分母,值,下限,上限\n' + pts.map((p) => [p.week, p.suppressed ? '' : p.den, p.value ?? '', p.lcl ?? '', p.ucl ?? ''].join(',')).join('\n')))}" data-csvname="${esc(title.split(' ')[0])}.csv">下載 CSV</button></figure>`;
}
const KCOL = { queue: '#8fa3b8', today: '#b42318', advised: '#0b4f8a', replied: '#146c43', closed: '#c5cfda' };
function cfdChart(cfd) {
  if (!cfd || !cfd.length) return '<figure class="chart"><h2>看板流動（每日進入各欄次數）</h2><p>尚無看板資料。</p></figure>';
  const W = 640, H = 220, L = 32, Bm = 32, T = 12, cols = Object.keys(KCOL), max = Math.max(...cfd.map((d) => cols.reduce((a, c) => a + (d.counts[c] || 0), 0)), 1);
  const bw = Math.max(4, (W - L - 8) / cfd.length - 4);
  const bars = cfd.map((d, i) => { let acc = 0; return cols.map((c) => { const v = d.counts[c] || 0; if (!v) return ''; const hgt = v * (H - T - Bm) / max, y = H - Bm - acc - hgt; acc += hgt; return `<rect x="${L + i * (bw + 4)}" y="${y}" width="${bw}" height="${hgt}" fill="${KCOL[c]}"><title>${d.date} ${c} ${v}</title></rect>`; }).join(''); }).join('');
  return `<figure class="chart"><h2>看板流動（每日進入各欄次數）</h2><p>每日卡片移入各欄的次數；紅色持續偏高代表「今日須處理」堆積。</p><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="看板每日流動長條圖，共 ${cfd.length} 天">${bars}<line x1="${L}" x2="${W}" y1="${H - Bm}" y2="${H - Bm}" stroke="#d9e0e8"/></svg>
    <div class="legend">${cols.map((c) => `<span><i style="background:${KCOL[c]}"></i>${({ queue: '待評估', today: '今日須處理', advised: '已建議', replied: '醫師已回覆', closed: '結案' })[c]}</span>`).join('')}</div>
    <details><summary>以表格檢視</summary><table><thead><tr><th scope="col">日期</th>${cols.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${cfd.map((d) => `<tr><td>${d.date}</td>${cols.map((c) => `<td>${d.counts[c] || 0}</td>`).join('')}</tr>`).join('')}</tbody></table></details></figure>`;
}
function heatTable(hm, k) {
  if (!hm || !hm.length) return '<figure class="chart"><h2>今日卡規則 × 單位</h2><p>尚無資料。</p></figure>';
  const units = Array.from(new Set(hm.flatMap((r) => Object.keys(r.units)))).sort();
  const max = Math.max(1, ...hm.flatMap((r) => Object.values(r.units).filter((v) => v != null)));
  const cell = (v) => (v == null ? `<td class="n muted">＜${k}</td>` : `<td class="n" style="background:rgba(180,35,24,${(0.08 + 0.5 * v / max).toFixed(2)})">${v}</td>`);
  return `<figure class="chart"><h2>今日卡規則 × 單位</h2><p>次數小於 ${k} 不顯示。</p><div class="tbl-wrap"><table class="heat"><thead><tr><th scope="col">規則</th>${units.map((u) => `<th scope="col">${esc(u)}</th>`).join('')}</tr></thead><tbody>
    ${hm.map((r) => `<tr><th scope="row">${r.name_zh ? `${esc(r.name_zh)}<div class="code cf-sub">${esc(r.rule_id)}</div>` : `<span class="code">${esc(r.rule_id)}</span>`}</th>${units.map((u) => cell(r.units[u] ?? null)).join('')}</tr>`).join('')}</tbody></table></div></figure>`;
}
function entrustChart(e, n, k) {
  const levels = (S.me.epa5 && S.me.epa5.entrustment_levels) || [];
  if (!e) return `<figure class="chart"><h2>EPA5 單次觀察監督層級分布（非信賴決策）</h2><p>評核 ${n} 筆；少於 ${k} 筆不顯示分布。</p></figure>`;
  const max = Math.max(1, ...Object.values(e));
  return `<figure class="chart"><h2>EPA5 單次觀察監督層級分布（非信賴決策）</h2><p>評核 ${n} 筆。</p><div role="img" aria-label="${esc(levels.map((l) => `${l[0]} ${e[l[0]] || 0} 筆`).join('；'))}">
    ${levels.map((l) => `<div style="display:grid;grid-template-columns:48px 1fr 40px;gap:8px;align-items:center;margin:6px 0"><b>${esc(l[0])}</b><div class="track" style="height:14px;background:#e9eef3;border-radius:3px"><div style="height:100%;width:${100 * (e[l[0]] || 0) / max}%;background:#0b4f8a;border-radius:3px"></div></div><span>${e[l[0]] || 0}</span></div>`).join('')}</div>
    <details><summary>等級說明</summary><ul>${levels.map((l) => `<li>${esc(l[0])}：${esc(l[1])}</li>`).join('')}</ul></details></figure>`;
}
async function health() {
  const r = await api('admin_health', {}); const box = $('#healthBox'); if (!box) return;
  if (!r.ok) { box.innerHTML = `<p class="msg err">${esc(r.error_zh)}</p>`; return; }
  const sr = r.site_readiness || {}, o = await api('outcome_report', {});
  const om = o.ok ? `<h3>成效指標規格（控制台 44_成效指標規格，人工填寫）</h3><p>完整 ${o.spec_complete_n}／${o.total} 項</p><ul class="health">${o.measures.map((m) => `<li>${m.status === 'COMPUTED' ? '✅' : '⬜'} ${esc(m.row_key)}：${m.status === 'OUTCOME_SPEC_INCOMPLETE' ? '缺 ' + esc(m.missing_fields.join('、')) : esc(m.status)}</li>`).join('')}</ul>` : '';
  box.innerHTML = `<div class="panel" style="margin-top:16px"><h2>系統健康檢查</h2><p class="muted">版本 ${esc(r.version || '')}</p><ul class="health">${r.checks.map((c) => `<li>${c.ok ? '✅' : '❌'} ${esc(c.zh)}</li>`).join('')}</ul>
    <h3>院別就緒度：${esc(sr.state || '未知')}</h3>${(sr.missing || []).length ? `<ul class="health">${sr.missing.map((x) => `<li>⬜ ${esc(x)}</li>`).join('')}</ul>` : ''}${om}
    <h3>院內實測與影子期</h3><div class="row-actions"><button type="button" class="btn" id="btnPerf">院內效能自測（合成病例 20 次）</button><button type="button" class="btn" id="btnShadowRep">影子期報表（14 天）</button></div><div id="onsiteOut" aria-live="polite"></div></div>`;
  box.scrollIntoView({ block: 'start' });
}
// v10.8 W11：院內效能自測。只用固定合成醫囑，不經 record_result，不寫入評估紀錄
const PERF_CASES = [
  { alias: '效能自測A', order_lines: ['Warfarin 3 mg QD PO (自備)', 'Ciprofloxacin 500 mg BID PO (院內)', 'Amiodarone 200 mg QD PO (自備)'], patient: { age: '84', sex: 'F', scr_mg_dl: '1.4', weight_kg: '48' }, labs: { K: '3.4' } },
  { alias: '效能自測B', order_lines: ['Apixaban 5 mg BID PO (自備)', 'Ticagrelor 90 mg BID PO (院內)', 'Pantoprazole 40 mg QD PO (院內)', 'Lorazepam 1 mg HS PO (自備)'], patient: { age: '88', sex: 'M', scr_mg_dl: '2.1', weight_kg: '55' }, labs: {} },
  { alias: '效能自測C', order_lines: ['Metformin 500 mg BID PO (自備)', 'Spironolactone 25 mg QD PO (自備)', 'Valsartan 80 mg QD PO (自備)', 'Quetiapine 25 mg HS PO (院內)', 'Morphine 5 mg PRN IV (院內)'], patient: { age: '79', sex: 'F', scr_mg_dl: '1.8', weight_kg: '52' }, labs: { K: '5.6' } }];
const LEARN_DIMS = [['data', '依據的病史、用藥史與檢驗（EPA5 任務 1）'], ['drp', '找出的用藥相關問題（任務 2）'], ['evidence', '依據與本病人相符或不相符之處（任務 2、3）'], ['action', '建議計畫：做什麼、誰做、何時、監測什麼（任務 3）'], ['communication', '如何向醫療團隊說明（任務 4）'], ['followup', '之後追蹤與記錄什麼（任務 5）']];
async function perfSelfTest() {
  const out = $('#onsiteOut'); out.textContent = '執行中…';
  const e = await ensureEngine(); if (!e.ok) { out.textContent = '本機引擎無法啟動，無法自測：' + (e.error_zh || ''); return; }
  const t = [];
  for (let i = 0; i < 20; i++) { const c = PERF_CASES[i % PERF_CASES.length], t0 = performance.now(); const o = await engineCompute(Object.assign({ unit: '' }, c)); if (!o.rec) { out.textContent = '自測中斷：' + ((o.r && o.r.error_zh) || '引擎錯誤'); return; } t.push(performance.now() - t0); }
  t.sort((a, b) => a - b); const q = (f) => t[Math.min(t.length - 1, Math.ceil(f * t.length) - 1)];
  const r = await api('onsite_perf_record', { n: t.length, p50_ms: q(0.5), p95_ms: q(0.95), max_ms: t[t.length - 1], cores: navigator.hardwareConcurrency || 0, mem_gb: navigator.deviceMemory || 0, ua: navigator.userAgent });
  out.innerHTML = `<p>P50 ${Math.round(q(0.5))} 毫秒；P95 ${Math.round(q(0.95))} 毫秒；最大 ${Math.round(t[t.length - 1])} 毫秒（20 次）。${r.ok ? '已記錄於 45_院內實測。' + (r.meets_p95_10s ? 'P95 ≤10 秒。' : 'P95 超過 10 秒。') : '記錄失敗：' + esc(r.error_zh)}</p><p class="muted">合成病例本機引擎時間，不含 HIS 擷取與網路往返。</p>`;
}
async function shadowReport() {
  const out = $('#onsiteOut'), r = await api('shadow_period_report', { days: 14 });
  if (!r.ok) { out.innerHTML = `<p class="msg err">${esc(r.error_zh)}</p>`; return; }
  const kv = (o) => Object.keys(o || {}).map((x) => `${esc(x)}：${o[x] == null ? '＜' + r.small_cell_k : o[x]}`).join('；') || '無';
  out.innerHTML = `<p>近 ${r.days} 天：評估 ${r.encounters == null ? '＜' + r.small_cell_k : r.encounters} 次、床 ${r.beds == null ? '＜' + r.small_cell_k : r.beds}；今日卡／次 ${r.today_cards_per_encounter == null ? '—' : r.today_cards_per_encounter}；未評估醫囑行 ${r.unevaluated_lines}</p>
    <p>第 1 層影子觸發：${kv(r.tier1_shadow.fire_by_situation)}</p><p>第 1 層影子無法評估：${kv(r.tier1_shadow.not_evaluable_by_situation)}</p><p class="muted">${esc(r.note_zh)}</p>`;
}

// ── 教學
async function loadLearn() {
  const el = $('#learn'), m = S.me; let h = '<div class="learn-grid">';
  const isT = m.perm === 'teacher' || m.perm === 'admin';
  el.setAttribute('aria-busy', 'true'); if (!el.children.length) el.innerHTML = '<div class="skel" role="status">載入教學資料中…</div>';   // v12.0 B-09
  const [mine, q] = await Promise.all([api('my_learning', {}), isT ? api('teach_queue', {}) : Promise.resolve(null)]);   // v11.4 F2：兩支 API 並行（原為依序）
  el.removeAttribute('aria-busy');
  h += `<section class="panel"><h2>我的學習曲線</h2>${mine.ok && mine.answers.length ? lineChart(mine.answers) : '<p class="muted">尚無作答紀錄。學員在「病人評估」分析後會先作答。</p>'}
    ${mine.ok && mine.ratings.length ? `<h3 style="margin-top:12px">教師評核</h3><ul>${mine.ratings.map((x) => `<li>${new Date(x.at).toLocaleDateString('zh-TW')}：信賴等級 <b>${esc(x.entrustment)}</b></li>`).join('')}</ul>` : ''}</section>`;
  if (isT) {
    h += `<section class="panel"><h2>待評核（EPA5 ${esc(m.epa5.title_zh)}）</h2>${q.ok && q.items.length ? `<ul class="queue">${q.items.map((it, i) => `<li><button type="button" data-rate="${i}"><span>${new Date(it.at).toLocaleString('zh-TW', { hour12: false })}・${esc(it.unit || '')}</span><span>找到 ${it.found}／漏 ${it.missed}／多 ${it.extra}</span></button></li>`).join('')}</ul>` : '<p class="muted">目前沒有待評核的學員作答。</p>'}
      <div id="epaForm"></div><p class="muted" style="margin-top:8px">${esc(m.epa5.source_zh || '')}</p>
      <div class="actions"><button type="button" class="btn ghost" id="btnCcc">CCC 縱貫彙整（下載 CSV；系統不做信賴決策）</button></div></section>`;
    S.teachQueue = q.items || [];
  }
  el.innerHTML = h + '</div>';
  const bc = document.getElementById('btnCcc'); if (bc) bc.addEventListener('click', async () => {
    const r = await api('ccc_export', {}); if (!r.ok) { live(r.error_zh || 'CCC 彙整失敗'); return; }
    const head = ['learner_pid', 'period_from', 'period_to', 'observations', 'assessors_n', 'contexts_n', 'wba_tools', 'supervision_levels_this_observation', 'learner_answers', 'data_sufficient_for_ccc_review', 'entrustment_decision'];
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const csv = [head.join(',')].concat(r.rows.map((x) => [x.learner_pid, x.period[0], x.period[1], x.observations, x.assessors_n, x.contexts_n, JSON.stringify(x.wba_tools), JSON.stringify(x.supervision_levels_this_observation), x.learner_answers, x.data_sufficient_for_ccc_review, '（CCC 人類審議）'].map(q).join(','))).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); a.download = 'ccc_summary.csv'; a.click(); live('已下載 CCC 彙整（' + r.rows.length + ' 位）');
  });
}
function lineChart(a) {
  const W = 520, H = 180, L = 36, T = 12, Bm = 24, pts = a.filter((x) => x.rate != null);
  if (!pts.length) return '<p class="muted">尚無可計算之作答。</p>';
  const x = (i) => L + (pts.length === 1 ? (W - L - 12) / 2 : i * (W - L - 12) / (pts.length - 1)), y = (v) => T + (100 - v) * (H - T - Bm) / 100;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc('找到率：' + pts.map((p, i) => `第 ${i + 1} 案 ${p.rate}%`).join('；'))}">
    ${[0, 50, 100].map((g) => `<line x1="${L}" x2="${W - 12}" y1="${y(g)}" y2="${y(g)}" stroke="#e9eef3"/><text x="${L - 6}" y="${y(g) + 4}" text-anchor="end" font-size="13" fill="#55657a">${g}%</text>`).join('')}
    <polyline points="${pts.map((p, i) => `${x(i)},${y(p.rate)}`).join(' ')}" fill="none" stroke="#0b4f8a" stroke-width="2.5"/>${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.rate)}" r="4" fill="#0b4f8a"/>`).join('')}</svg><p class="muted">第 n 案之今日卡找到率</p>`;
}
function epaForm(i) {
  const it = S.teachQueue[i], e = S.me.epa5;
  $('#epaForm').innerHTML = `<form class="epa-form panel" style="margin-top:12px" id="epaF"><h3>評核：${new Date(it.at).toLocaleString('zh-TW', { hour12: false })}</h3>
    ${Object.entries(e.tasks).map(([k, t]) => `<label class="field"><span>(${k}) ${esc(t)}</span><select data-task="${k}"><option value="">未選</option>${e.task_ratings.map((r) => `<option>${esc(r)}</option>`).join('')}</select></label>`).join('')}
    <label class="field"><span>本次觀察之監督層級（非信賴決策）*</span><select id="epaEnt" required><option value="">請選擇</option>${e.entrustment_levels.map((l) => `<option value="${esc(l[0])}">${esc(l[0])}｜${esc(l[1])}</option>`).join('')}</select></label>
    <label class="field"><span>評量工具 *</span><select id="epaTool" required><option value="">請選擇</option>${['mini-CEX', 'DOPS', 'CbD', '直接觀察'].map((t) => `<option>${t}</option>`).join('')}</select></label>
    <label class="field"><span>觀察情境（病房或情境，40 字內）</span><input id="epaCtx" maxlength="40"></label>
    <label class="field"><span>觀察到的行為證據 *（至少 10 字）</span><textarea id="epaEvi" rows="2" maxlength="500" required></textarea></label>
    <label class="field"><span>給學員的回饋 *（至少 10 字）</span><textarea id="epaFb" rows="2" maxlength="500" required></textarea></label>
    <label class="field"><span>教師審定答案（選填；成分英文名，以逗號分隔；學員作答將改與此比對）</span><input id="epaKey" maxlength="400"></label>
    <p class="muted">信賴等級之決定由 CCC 依多次、多位評核者、多情境之證據審議；單次觀察不構成信賴決策。</p>
    <div class="actions"><button type="submit" class="primary">送出評核</button></div><p class="msg" id="epaMsg" role="status"></p></form>`;
  $('#epaF').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const tasks = {}; $$('[data-task]').forEach((s) => { if (s.value) tasks[s.dataset.task] = s.value; });
    const key = $('#epaKey').value.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
    if (key.length) { const k = await api('teach_key_set', { encounter_id: it.encounter_id, accepted: key }); if (!k.ok) { $('#epaMsg').textContent = k.error_zh; return; } }
    const r = await api('epa_rate', { encounter_id: it.encounter_id, learner_pid: it.learner_pid, entrustment: $('#epaEnt').value, tasks, wba_tool: $('#epaTool').value, context: $('#epaCtx').value, behavior_evidence: $('#epaEvi').value, feedback: $('#epaFb').value, });
    $('#epaMsg').textContent = r.ok ? '已送出。' + (r.observation_class_zh ? '紀錄類別：' + r.observation_class_zh : '') : r.error_zh; if (r.ok) setTimeout(loadLearn, 600);
  });
  $('#epaF select').focus();
}

// ── 事件
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.closest('#tabs')) { go(t.dataset.view); return; }
  if (t.id === 'signOut') { signOut('已登出。'); return; }
  if (t.id === 'sessExtend') { api('whoami', {}).then((r) => { if (r.ok) live('已延長登入。'); }); return; }
  if (t.id === 'reauthCancel') { closeReauth(false); return; }
  if (t.id === 'boardRefresh') { loadBoard(); return; }
  if (t.dataset.more) { B120.more[t.dataset.more] = true; renderBoard(); return; }
  if (t.dataset.move) { move(t.closest('.kcard').dataset.key, t.dataset.move); return; }
  if (t.dataset.out) { move(t.closest('.kcard').dataset.key, 'replied', t.dataset.out); return; }
  if (t.dataset.open != null) { $('#f_alias').value = t.dataset.open; go('assess'); setStep(1); $('#f_orders').focus(); return; }
  if (t.id === 'btnParse') { parse(); return; }
  if (t.dataset.gostep) { setStep(+t.dataset.gostep); return; }
  if (t.id === 'ptEdit') { setStep(1); $('#f_orders').focus(); return; }
  if (t.id === 'btnClear') { setStep(1); clearDraft(); $('#assessForm').reset(); $('#confirm').innerHTML = ''; $('#confirmWrap').hidden = true; $('#trust').innerHTML = ''; S.parse = null; S.result = null; $('#result').innerHTML = '<div class="empty"><p>貼上醫囑後按「分析」。</p></div>'; msg(''); $('#f_alias').focus(); return; }
  if (t.dataset.pick) { const [k, ci] = t.dataset.pick.split(':').map(Number); const c = S.parse.rows[k].candidates[ci]; replaceLine(k, c.pick_line); return; }
  if (t.dataset.bfgo != null) { const k = +t.dataset.bfgo, inp = $(`[data-bf="${k}"]`), ing = (inp.value || '').trim(); if (!ing) { inp.focus(); return; } const x = S.parse.rows[k]; replaceLine(k, `${ing} [藥師補登:${String(x.backfill.original_name || '').replace(/[[\]]/g, '')}] ${x.backfill.rest || ''}`.trim()); return; }
  if (t.dataset.missed) { const c = ($('#missCls') || {}).value || 'OTHER'; if (!S.result || !S.result.encounter_id) { msg('請先完成分析。', true); return; }   // v12.4 R-5：漏判回報進入每月基準候選
    const r = await api('feedback', { encounter_id: S.result.encounter_id, rule_id: 'MISSED_' + c, decision: 'missed', reason_code: c, req_id: rid() }); if (r.ok) live('已記錄：' + r.decision_zh); else msg(r.error_zh, true); return; }
  if (t.dataset.fb) {
    const rule = t.dataset.rule, reason = t.dataset.fb === 'disagree' ? ($(`[data-reason="${CSS.escape(rule)}"]`, t.closest('.fb')) || {}).value : '';
    if (t.dataset.fb === 'disagree' && !reason) { const w = $('.fb-why', t.closest('.fb')); if (w) w.hidden = false; msg('請先選不同意理由。', true); $(`[data-reason="${CSS.escape(rule)}"]`, t.closest('.fb')).focus(); return; }
    const r = await api('feedback', { encounter_id: S.result.encounter_id, rule_id: rule, decision: t.dataset.fb, reason_code: reason, severity_class: sev122(rule), req_id: rid() });   // v11.11 D-02
    if (r.ok) { $$('button[data-fb]', t.closest('.fb')).forEach((b) => b.setAttribute('aria-pressed', String(b === t))); live(`已記錄：${r.decision_zh}`); } else msg(r.error_zh, true);
    return;
  }
  if (t.id === 'copyHandoff') { copyAll1293(handoffLines1293(S.result).join('\n'), '交班', [{ r: S.result, text: handoffLines1293(S.result).join('\n') }]); return; }
  if (t.id === 'copyDoctor') { copyAll1293(doctorText(), '給醫師的建議', [{ r: S.result, text: doctorText() }], true); return; }
  if (t.id === 'copySbar') { copyAll1293(sbarText(), 'SBAR', [{ r: S.result, text: sbarText() }]); return; }
  if (t.dataset.csv) { const b = new Blob(['\ufeff' + decodeURIComponent(t.dataset.csv)], { type: 'text/csv;charset=utf-8' }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = t.dataset.csvname || 'data.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); return; }
  if (t.id === 'copyCare') { copy(caregiverText(), '照護者說明'); return; }
  if (t.id === 'copyWard') { copyAll1293(wardHandoffText(), '全病房交班單', S.ward.filter((w) => w.r && w.r.ok).map((w) => ({ r: w.r, text: wardBed1293(w) }))); return; }
  if (t.dataset.pcne || t.dataset.second) { const box = t.closest('.pcne'), pc = {}; $$('[data-pc]', box).forEach((s) => { pc[s.dataset.pc] = s.value; });
    const r = await api('feedback', { encounter_id: S.result.encounter_id, rule_id: t.dataset.pcne || t.dataset.second, decision: t.dataset.second ? 'second_confirm' : 'record', pcne: pc, discussed: !!($('[data-pc-disc]', box) || {}).checked, req_id: rid() });
    if (r.ok) live(`已記錄：${r.decision_zh}`); else msg(r.error_zh, true); return; }
  if (t.id === 'toBoard') { go('board'); return; }
  if (t.id === 'learnGo') {
    const ans = ($('#learnAns').value || '').split(/\r?\n|[,，、]/).map((x) => x.trim()).filter(Boolean);
    if (!ans.length) { $('#learnMsg').textContent = '請至少列出一項。'; return; }
    const dimensions = {}; $$('[data-dim]').forEach((x) => { if (x.value.trim()) dimensions[x.dataset.dim] = x.value.trim(); });
    const r = await api('learner_answer', { encounter_id: S.result.encounter_id, answers: ans, dimensions });
    if (!r.ok) { $('#learnMsg').textContent = r.error_zh; return; }
    S.result.learner_done = true; S.result.learner_cmp = r; renderResult(); live('已比對，顯示系統結果。'); return;
  }
  if (t.dataset.rate != null) { epaForm(+t.dataset.rate); return; }
  if (t.id === 'dashHealth') { if (S.view !== 'dash') { S.healthAfterDash = true; go('dash'); } else health(); }
  if (t.id === 'btnPerf') { perfSelfTest(); return; }
  if (t.id === 'btnShadowRep') { shadowReport(); return; }
});
$('#assessForm').addEventListener('submit', analyze);
$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault(); const a = $('#addAlias').value.trim(); if (!a) return;
  if (phiScan(a).length || /\d{5,}/.test(a)) { alertMsg('化名不得含病歷號、身分證或長串數字。'); return; }
  const r = await api('kanban_add', { alias: a, unit: $('#boardUnit').value === '__all__' ? (S.me.unit || '') : $('#boardUnit').value });
  if (!r.ok) { alertMsg(r.error_zh); return; } $('#addAlias').value = ''; loadBoard();
});
['#boardUnit'].forEach((id) => $(id).addEventListener('change', loadBoard));
['#dashDays', '#dashUnit'].forEach((id) => $(id).addEventListener('change', loadDash));
let _dT = null; $('#assessForm').addEventListener('input', () => { clearTimeout(_dT); _dT = setTimeout(saveDraft, 400); });
$('#assessForm').addEventListener('change', saveDraft);
$('#assessForm').addEventListener('input', () => ptUpdate());   // v12.0 B-03
$('#stepNav').addEventListener('click', (e) => { const b = e.target.closest('button[data-step]'); if (b && !b.disabled) setStep(+b.dataset.step); });
$('#f_orders').addEventListener('input', () => { if (S.parse && S.parse.text !== linesOf().join('\n')) { $('#trust').innerHTML = ''; } });
window.addEventListener('hashchange', () => { if (S.me) go(location.hash.replace('#', '')); });
window.addEventListener('beforeunload', (e) => { if ($('#f_orders').value.trim() && !S.result) { e.preventDefault(); e.returnValue = ''; } });

// v9.3：驗證既有登入期間隱藏 Google 登入鈕，避免誤按而多開一次登入；驗證失敗或登出時再顯示
function gsiVisible(on) { const b = $('#gsiButton'); if (b) b.style.display = on ? '' : 'none'; }
// v9.6 階段 I：部署實讀（後端回報值與本網站發布清單逐欄比對；不一致即紅色橫幅）
async function attestCheck() {
  const reasons = [], rel = S.release;
  const r = await api('attest', {});
  if (!rel) reasons.push('網站缺發布清單 assets/release.json');
  if (!r || r.ok === false) reasons.push('後端無法回報部署資訊');
  if (rel && FRONT_BUILD_ID !== rel.frontend_build_id) reasons.push('網站程式與發布清單不一致');
  if (rel && r && r.ok !== false) {
    if (r.build_id !== rel.code_build_id) reasons.push('後端程式不是本次發布版本');
    const fp = (r.rules || {})['BUILD_FINGERPRINT.json'] || {}, mf = (r.rules || {})['runtime_manifest_v1.json'] || {};
    if (fp.status !== 'ok' || fp.sha256 !== rel.rules['BUILD_FINGERPRINT.json']) reasons.push('雲端規則檔 BUILD_FINGERPRINT.json 不是本次發布版本');
    if (mf.status !== 'ok' || mf.sha256 !== rel.rules['runtime_manifest_v1.json']) reasons.push('雲端規則檔清單 runtime_manifest_v1.json 不是本次發布版本');
    if (fp.duplicate || mf.duplicate) reasons.push('雲端資料夾有同名重複檔');
  }
  S.attest = { ok: reasons.length === 0, reasons, raw: r };
  const b = $('#attestBanner');
  if (reasons.length) { b.hidden = false; b.textContent = `部署驗證未通過：${reasons.join('；')}。系統更新中，暫停判讀；請通知藥劑科系統維護者。`; }
  else b.hidden = true;
  const ba = $('#btnAnalyze'); if (ba) { ba.disabled = !!reasons.length; ba.title = reasons.length ? '系統更新中，暫停判讀' : ''; }   // v11.15 A-02
  $('#relLabel').textContent = `版本 ${rel ? rel.label : '—'}`;
  $('#build').textContent = `發布 ${rel ? rel.label : '—'}｜網站 ${FRONT_BUILD_ID.slice(0, 8)}｜後端 ${String(r && r.build_id || '—').slice(0, 8)}${reasons.length ? '（未驗證）' : '（已驗證）'}`;
}
(async function boot() {
  const ok = await loadConfig();
  if (!ok) { showSetupError(); return; }
  initGsi();
  let saved = null; try { saved = JSON.parse(store.get('anshin_v9_sess') || 'null'); } catch (e) { saved = null; }
  if (!sessValid(saved)) { gsiVisible(false); saved = await sessAskPeers(700); if (!sessValid(saved)) gsiVisible(true); }   // v9.2：本分頁無憑證 → 向其他已登入分頁索取
  if (sessValid(saved)) {
    gsiVisible(false); $('#loginMsg').textContent = '已登入，載入中…';
    S.session = saved; store.set('anshin_v9_sess', JSON.stringify(saved));
    let r = await api('whoami', {});
    // v9.2：網路中斷、後端冷啟動逾時、暫時忙碌 → 保留憑證並重試；只有後端明確判定無效才清除
    for (let k = 0; k < 2 && !r.ok && TRANSIENT_CODES.includes(r.error_code); k++) {
      $('#loginMsg').textContent = '正在連線後端…（登入仍有效）';
      await new Promise((ok) => setTimeout(ok, 3000 * (k + 1)));
      r = await api('whoami', {});
    }
    if (r.ok) { S.me = r; $('#loginMsg').textContent = ''; enterApp(); return; }
    if (TRANSIENT_CODES.includes(r.error_code)) {
      $('#loginMsg').textContent = '暫時無法連線後端；登入仍有效，請稍後重新整理頁面即可續用，不必重新登入。';
      return;
    }
    S.session = null; store.del('anshin_v9_sess'); gsiVisible(true);
    if (restoreDraft()) $('#loginMsg').textContent = '登入已逾時；重新登入後會還原剛才的輸入。';
    else if (!/^(SESSION_|TOKEN_)/.test(r.error_code || '') && r.error_zh) $('#loginMsg').textContent = r.error_zh;
  } else if (store.get(DRAFT_KEY)) { $('#loginMsg').textContent = '重新登入後會還原剛才的輸入。'; }
})();

// ── v10.0 HIS 零 token 帶入（藍圖 v21.1 §5）：院內 HIS 書籤 → postMessage／交換碼 → 自動填表；整病房分析與風險排序。病人資料只在本頁記憶體。
const HIS_ORIGINS = ['http://192.168.28.96'];
S.his = null; S.ward = [];
async function sha256Hex(str) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)); return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join(''); }
async function hisValidate(pkt) {
  if (!pkt || !/^his_exchange_v[12]$/.test(pkt.schema || '') || !Array.isArray(pkt.patients) || !pkt.patients.length || pkt.patients.length > 80) return '交換包格式不符（schema 或病人數）';
  const integ = pkt.integrity || {};
  if (integ.sha256 !== await sha256Hex(JSON.stringify(pkt.patients))) return '交換包內容雜湊不符，已拒收（請重新擷取）';
  if (integ.n_patients !== pkt.patients.length) return '交換包病人數不符，已拒收';
  for (const p of pkt.patients) {
    if (!Array.isArray(p.orders) || p.orders.some((o) => typeof (o && o.raw) !== 'string')) return '交換包醫囑欄位不符';
    if (!Array.isArray(p.labs || [])) return '交換包檢驗欄位不符';
  }
  const phi = phiScan(JSON.stringify(pkt.patients.map((p) => [p.bed, p.unit, p.icd, p.admission_day, (p.orders || []).map((o) => o.raw), (p.stopped_orders || []).map((o) => o.raw)])));
  for (const p of pkt.patients) { if (p.age != null && !(Number(p.age) >= 0 && Number(p.age) <= 120)) return '交換包年齡欄不符'; if (p.weight_kg != null && !(Number(p.weight_kg) > 0 && Number(p.weight_kg) < 400)) return '交換包體重欄不符'; if (p.sex != null && p.sex !== '' && !/^[MF]$/.test(p.sex)) return '交換包性別欄不符'; }
  if (phi.length) return `交換包含可識別資料（${phi.join('、')}），已拒收`;
  return null;
}
// 交換包 v1／v2 → 分析輸入。v2（藍圖 v22.0 P1）：逐項時間、序列、指尖血糖、生命徵象、表頭；由序列推導既有規則所需欄位（K／Na 異常持續天數、SCr 基線、最近 CBC 天數）
//@@HIS_ADAPTER_BEGIN（v10.2 藍圖 v23.0 W1：院別差異只來自 assets/site_profile.json；回放與驗收以此標記擷取同一段程式）
let SITE = null, SITE_LAB = {};
function siteApply(prof) {
  if (!prof || prof.schema !== 'site_profile_v1' || !prof.his || !prof.his.lab_item_map) { SITE = null; SITE_LAB = {}; return false; }
  SITE = prof; SITE_LAB = prof.his.lab_item_map; return true;
}
function hisToPayload(p) {
  if (!SITE) throw new Error('院別設定未載入，無法轉換 HIS 資料');
  const labs = {}, age = {}; let maxH = 0;
  const conv = (m, v) => { if (m.factor == null && m.round == null) return v; let x = Number(v); if (m.factor != null) x = x * m.factor; if (m.round != null) { const q = Math.pow(10, m.round); x = Math.round(x * q) / q; } return x; };
  const put = (k, v, h) => { if (v === '' || v == null || isNaN(Number(v))) return; labs[k] = String(v); if (h != null && !isNaN(Number(h))) { age[k] = Number(h); if (Number(h) > maxH) maxH = Number(h); } };
  const series = {};
  (p.labs || []).forEach((l) => { const m = SITE_LAB[l.item]; if (!m || l.value === '' || l.value == null || isNaN(Number(l.value))) return; const k = m.key; put(k, conv(m, l.value), l.h_ago);
    if (Array.isArray(l.series)) series[k] = l.series.filter((x) => x && !isNaN(Number(x.value))).map((x) => ({ v: conv(m, x.value), h: Number(x.h_ago) })); });
  // 指尖血糖（院別設定時窗內最低；單位換算同實驗室血糖）
  const gm = Object.values(SITE_LAB).find((m) => m.key === 'glu') || {};
  const pg = (p.poct_glucose || []).filter((x) => x && !isNaN(Number(x.value)) && Number(x.h_ago) <= (SITE.his.poct_glucose_window_h || 72)).map((x) => ({ value: conv(gm, x.value), h_ago: x.h_ago }));
  if (pg.length) { const m = pg.reduce((a, b) => (Number(b.value) < Number(a.value) ? b : a)); labs.poct_glu_min = String(m.value); labs.poct_glu_min_h_ago = String(m.h_ago); }
  // 生命徵象
  const vs = p.vitals || {};
  const vmin = (arr) => { const a = (arr || []).filter((x) => x && !isNaN(Number(x.value))); return a.length ? a.reduce((x, y) => (Number(y.value) < Number(x.value) ? y : x)) : null; };
  const sb = vmin(vs.sbp), hr = vmin(vs.hr); if (sb) put('sbp_min', sb.value, sb.h_ago); if (hr) put('hr_min', hr.value, hr.h_ago);
  const vmax = (arr) => { const a = (arr || []).filter((x) => x && !isNaN(Number(x.value))); return a.length ? a.reduce((x, y) => (Number(y.value) > Number(x.value) ? y : x)) : null; };   // v11.1：體溫取最高（發燒情境）
  const tp = vmax(vs.temp); if (tp) put('temp_max', tp.value, tp.h_ago);
  // 序列推導
  const since = (k, abn) => { const sr = (series[k] || []).slice().sort((a, b) => a.h - b.h); if (!sr.length || !abn(sr[0].v)) return null; let h = sr[0].h; for (const x of sr) { if (!abn(x.v)) break; h = x.h; } return Math.round(h / 24 * 10) / 10; };
  const rr = SITE.reference_ranges || {}, out = (k) => (rr[k] ? (v) => v < rr[k][0] || v > rr[k][1] : null);
  const kS = out('K') ? since('K', out('K')) : null, nS = out('Na') ? since('Na', out('Na')) : null;
  if (kS != null) labs.k_abnormal_since_days = String(kS); if (nS != null) labs.na_abnormal_since_days = String(nS);
  const cr = (series.scr || []).filter((x) => x.h > 24).sort((a, b) => a.v - b.v)[0];
  if (cr) { labs.scr_baseline = String(cr.v); labs.scr_baseline_hours_ago = String(cr.h); }
  // v10.3：Hb 48 小時內最大降幅（ISTH 主要出血定義之 Hb 條件；第 1 層影子 T1-07a）
  const hbS = (series.Hb || []).filter((x) => !isNaN(x.h)).sort((a, b) => a.h - b.h);
  if (hbS.length >= 2) { const last = hbS[0], prior = hbS.filter((x) => x.h > last.h && x.h - last.h <= 48);
    if (prior.length) { const mx = prior.reduce((a, b) => (b.v > a.v ? b : a)); labs.hb_drop_48h = String(Math.round((mx.v - last.v) * 10) / 10); labs.hb_drop_window_h = String(mx.h - last.h); } }
  // v11.3 A3（C3）：24 小時內 Na 最大變化（最近值－24 小時內最偏離之較早值）
  const naS = (series.Na || []).filter((x) => !isNaN(x.h)).sort((a, b) => a.h - b.h);
  if (naS.length >= 2) { const last = naS[0], prior = naS.filter((x) => x.h > last.h && x.h - last.h <= 24);
    if (prior.length) { const ex = prior.reduce((a, b) => (Math.abs(last.v - b.v) > Math.abs(last.v - a.v) ? b : a)); labs.na_delta_24h = String(Math.round((last.v - ex.v) * 10) / 10); labs.na_delta_window_h = String(Math.round((ex.h - last.h) * 10) / 10); } }
  const cbcH = ['PLT', 'Hb', 'WBC'].map((k) => age[k]).filter((x) => x != null);
  if (cbcH.length) labs.last_cbc_days_ago = String(Math.round(Math.min(...cbcH) / 24 * 10) / 10);
  if (Object.keys(age).length) labs.lab_days_ago = String(Math.ceil(maxH / 24));
  const pltS = (series.PLT || []).filter((x) => !isNaN(x.h)).sort((a, b) => a.h - b.h);   // v11.6 K11：PLT 7 日內最大降幅（%）
  if (pltS.length >= 2) { const last = pltS[0], prior = pltS.filter((x) => x.h > last.h && x.h - last.h <= 168); if (prior.length) { const mx = prior.reduce((a, b) => (b.v > a.v ? b : a)); if (mx.v > 0 && mx.v > last.v) { labs.plt_drop_pct_7d = String(Math.round((mx.v - last.v) / mx.v * 100)); labs.plt_baseline = String(mx.v); } } }
  const scrV = labs.scr; delete labs.scr; const scrH = age.scr; delete age.scr;
  const bed = String(p.bed || '').replace(/[^0-9A-Za-z]/g, '');
  return { alias: String(p.alias || (bed ? 'R-' + bed : '')).slice(0, 16), unit: String(p.unit || '').slice(0, 30), admission_day: p.admission_day != null ? String(p.admission_day) : '',
    icd: (p.icd || []).join(' '), labs, labs_age_h: Object.assign(age, scrH != null ? { scr: scrH } : {}), flags: Object.assign({}, ...['active_bleeding', 'periop_npo', 'tube_or_dysphagia', 'diarrhea'].filter((k) => p.flags && p.flags[k] === true).map((k) => ({ [k]: true }))), /* v11.6：交換包旗標 */ order_lines: (p.orders || []).map((o) => o.raw).filter((x) => x.trim()),
    order_flags_v2: (p.orders || []).map((o) => (o.flags || []).join(',')),
    stopped_lines_v113: (p.stopped_orders || []).map((o) => o.raw).filter((x) => typeof x === 'string' && x.trim()).slice(0, 40),   // v11.3 A4（C7）：72 小時內停用醫令
    patient: { age: p.age != null ? String(p.age) : '', sex: p.sex || '', weight_kg: p.weight_kg != null ? String(p.weight_kg) : '', height_cm: p.height_cm != null && Number(p.height_cm) >= 100 && Number(p.height_cm) <= 230 ? String(p.height_cm) : '',   /* v11.14 H-01 */
      scr_mg_dl: scrV != null ? scrV : (p.scr_mg_dl != null ? String(p.scr_mg_dl) : ''), scr_days_ago: scrH != null ? String(Math.round(scrH / 24 * 10) / 10) : (p.scr_h_ago != null ? String(Math.ceil(Number(p.scr_h_ago) / 24)) : ''), dialysis: p.dialysis === true } };
}
//@@HIS_ADAPTER_END
async function loadSite() {   // 雜湊須與 release.json site_profile_sha256 相符，否則停用 HIS 帶入（fail-closed）
  try { const r = await fetch('assets/site_profile.json', { cache: 'no-store' }); const txt = r.ok ? await r.text() : '';
    const want = S.release && S.release.site_profile_sha256; const got = txt ? await sha256Hex(txt) : '';
    if (!txt || !want || got !== want) { siteApply(null); S.siteError = '院別設定檔缺漏或雜湊不符，HIS 帶入已停用'; return; }
    siteApply(JSON.parse(txt)); S.siteError = null; const n = document.getElementById('hisSysName'); if (n && SITE.his.system) n.textContent = SITE.his.system; } catch (e) { siteApply(null); S.siteError = '院別設定檔讀取失敗，HIS 帶入已停用'; } }
function hisFill(d) {
  const set = (id, v, ageH) => { const el = typeof id === 'string' ? $(id) : id; if (!el) return; el.value = v == null ? '' : v; el.classList.toggle('src-his', v !== '' && v != null); el.dataset.src = v !== '' && v != null ? 'his' : ''; el.dataset.ageH = ageH != null ? String(ageH) : ''; el.title = ageH != null ? 'HIS 帶入（' + (ageH < 48 ? Math.round(ageH) + ' 小時前' : Math.round(ageH / 24) + ' 天前') + '）' : ''; };
  set('#f_alias', d.alias); set('#f_unit', d.unit); set('#f_adm', d.admission_day); set('#f_age', d.patient.age); set('#f_sex', d.patient.sex); set('#f_wt', d.patient.weight_kg); set('#f_ht', d.patient.height_cm);
  set('#f_scr', d.patient.scr_mg_dl, (d.labs_age_h || {}).scr); set('#f_scr_ago', d.patient.scr_days_ago); $('#f_dialysis').checked = d.patient.dialysis; set('#f_icd', d.icd); cm120FromIcd(d.icd, 'his');   // v11.10
  $$('[data-flag]').forEach((el) => { el.checked = !!(d.flags && d.flags[el.dataset.flag]); });   // v11.6：旗標帶入
  $$('[data-lab]').forEach((el) => set(el, d.labs[el.dataset.lab], (d.labs_age_h || {})[el.dataset.lab]));
  $('#f_orders').value = d.order_lines.join('\n'); $('#f_orders').classList.add('src-his'); S.parse = null;
  if ($('#f_stopped')) { $('#f_stopped').value = (d.stopped_lines_v113 || []).join('\n'); $('#f_stopped').classList.toggle('src-his', !!(d.stopped_lines_v113 || []).length); }
}
document.addEventListener('input', (e) => { if (e.target && e.target.dataset && e.target.dataset.src === 'his') { e.target.dataset.src = 'manual'; e.target.dataset.ageH = ''; e.target.title = '人工修改'; e.target.classList.remove('src-his'); e.target.classList.add('src-manual'); } });
async function hisAccept(pkt) {
  const err = (!SITE ? (S.siteError || '院別設定未載入，HIS 帶入已停用') : null) || await hisValidate(pkt), m = $('#hisMsg');
  if (err) { m.textContent = err; m.classList.add('err'); return { ok: false, error: err }; }
  m.classList.remove('err'); S.his = pkt;
  if (pkt.patients.length === 1) { hisFill(hisToPayload(pkt.patients[0])); m.textContent = `已帶入 1 位（${pkt.patients[0].orders.length} 行醫囑）。請檢查標示「HIS」之欄位後送出。`; $('#btnWardRun').hidden = true; $('#wardQueue').innerHTML = ''; }
  else { S.ward = pkt.patients.map((p) => ({ p, d: hisToPayload(p), r: null })); renderWard(); $('#btnWardRun').hidden = false; m.textContent = `已帶入 ${pkt.patients.length} 位。可按「整病房分析」。`; }
  return { ok: true, n: pkt.patients.length };
}
const SEV_RANK = { critical: 4, act_today: 3, review: 2, info: 1 };
const PRI_RANK = { same_day: 3, contact_72hr: 2, next_visit: 1 };
function wardScore(r) { if (!r || !r.ok) return -1; if (Array.isArray(r.ward_sort_v116)) { const w = r.ward_sort_v116; return w[0] * 1e9 + Math.min(w[1], 99) * 1e7 + Math.min(w[2], 99) * 1e5 + Math.min(w[3], 99) * 1e3; } /* v11.6 K13：時限 → 危急事實數 → 今日 → 檢視 */ const pr = r.priority_v113 ? (PRI_RANK[r.priority_v113.tier] || 0) * 1e9 : 0; const ue = r.unevaluated && r.unevaluated.n ? r.unevaluated.n : 0; const top = Math.max(0, ...r.today.map((x) => SEV_RANK[x.severity_class] || 0)); return pr + r.today.length * 1e6 + (r.review || []).length * 1e3 + Math.min(ue, 99) * 10 + top; }   // v10.4：今日卡數 → 檢視卡數 → 未能評估數（藍圖 v22.0 §4）
function renderWard() {
  const rows = S.ward.map((w, i) => ({ w, i })).sort((a, b) => wardScore(b.w.r) - wardScore(a.w.r));
  $('#wardQueue').innerHTML = (S.ward.some((w) => w.r && w.r.ok) && (S.me || {}).perm !== 'learner' ? '<div class="row-actions"><button type="button" class="btn" id="copyWard">複製全病房交班單</button></div>' : '') + `<div class="tbl-wrap"><table><caption>病房佇列（已分析者依風險排序：處理時限 → 今日卡數 → 檢視卡數 → 未評估行數）</caption>
    <thead><tr><th scope="col">化名</th><th scope="col">醫囑行</th><th scope="col">處理時限</th><th scope="col">今日卡</th><th scope="col">最高</th><th scope="col">未評估</th><th scope="col">動作</th></tr></thead><tbody>${rows.map(({ w, i }) => {
      const r = w.r, top = r && r.ok ? (r.today[0] ? (SEV_ZH[r.today.slice().sort((a, b) => (SEV_RANK[b.severity_class] || 0) - (SEV_RANK[a.severity_class] || 0))[0].severity_class] || '') : '無') : (r ? '失敗' : '未分析');
      return `<tr><td>${esc(w.d.alias)}</td><td>${w.d.order_lines.length}</td><td>${r && r.ok && r.priority_v113 ? esc(r.priority_v113.zh) : '—'}</td><td>${r && r.ok ? r.today.length : '—'}</td><td>${esc(top)}</td><td>${r && r.ok && r.unevaluated ? r.unevaluated.n : '—'}</td>
        <td><button type="button" class="btn" data-ward="${i}">${r && r.ok ? '開啟結果' : '帶入表單'}</button></td></tr>`; }).join('')}</tbody></table></div>`;
}
$('#wardQueue').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ward]'); if (!b) return; const w = S.ward[Number(b.dataset.ward)];
  hisFill(w.d); if (w.r && w.r.ok) { S.result = w.r; renderResult(); $('#result').scrollIntoView({ block: 'start' }); }
});
$('#btnWardRun').addEventListener('click', async () => {
  const m = $('#hisMsg'), e = await ensureEngine();
  if (!e.ok) { m.textContent = '整病房分析需要本機引擎：' + (e.error_zh || '無法啟用'); m.classList.add('err'); return; }
  const btn = $('#btnWardRun'); btn.disabled = true; const t0 = Date.now();
  const recs = [];
  let sysErr = null;
  for (let i = 0; i < S.ward.length; i++) { m.textContent = `本機判讀 ${i + 1}／${S.ward.length}…`; const o = await engineCompute(S.ward[i].d); S.ward[i].r = o.r; if (o.rec) recs.push({ i, rec: o.rec }); renderWard();
    if (o.r && o.r.system_error) { sysErr = o.r.error_zh; break; } }   // v11.3 B3：系統錯誤即停止整病房判讀，不以錯誤結果排序
  if (sysErr) { btn.disabled = false; m.textContent = '系統錯誤，整病房判讀已停止：' + sysErr; m.classList.add('err'); return; }
  const t1 = Date.now(); m.textContent = `判讀完成（${Math.round((t1 - t0) / 1000)} 秒），寫回紀錄中…`;
  for (let k = 0; k < recs.length; k += 20) {   // R14-12：每 20 床一次寫回
    const part = recs.slice(k, k + 20), rr = await api('record_results', { items: part.map((x) => { x.rec.req_id = x.rec.req_id || rid(); return x.rec; }) });
    part.forEach((x, j) => { const r = S.ward[x.i].r, it = rr.ok && rr.items ? rr.items[j] : null;
      if (it && it.ok !== false) { r.encounter_id = it.encounter_id; r.case_key = it.case_key; r.persisted = it.persisted; r.persist_error_zh = it.persist_error_zh; r.events_persist_error_zh = it.events_persist_error_zh; }
      else { r.persisted = false; r.persist_error_zh = '紀錄未儲存：' + ((it && it.error_zh) || rr.error_zh || '後端未回應'); } });
  }
  const bad = S.ward.filter((w) => w.r && w.r.persisted === false).length;
  btn.disabled = false; renderWard(); m.textContent = `完成 ${S.ward.length} 位（判讀 ${Math.round((t1 - t0) / 1000)} 秒、寫回 ${Math.round((Date.now() - t1) / 1000)} 秒）。已依風險排序${bad ? `；${bad} 位紀錄未儲存` : '；結果已記錄於看板'}。`;
});
$('#btnHisPaste').addEventListener('click', async () => {
  const t = $('#hisCode').value.trim(), m = $('#hisMsg'); let pkt = null;
  try { if (!/^ANSHIN1:/.test(t)) throw new Error(); pkt = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.slice(8)), (c) => c.charCodeAt(0)))); } catch (e) { m.textContent = '資料碼不完整：請在 HIS 頁面重新按「安心桃選擷取」後再貼上。'; m.classList.add('err'); return; }
  await hisAccept(pkt); $('#hisCode').value = '';
});
window.addEventListener('message', async (e) => {
  if (HIS_ORIGINS.indexOf(e.origin) < 0 || !e.data || e.data.type !== 'anshin_his_v1') return;
  const r = S.me ? await hisAccept(e.data.packet) : { ok: false, error: '請先登入安心桃選' };
  try { e.source.postMessage({ type: 'anshin_his_ack', ok: r.ok, n: r.n || 0, error: r.error || null }, e.origin); } catch (x) {}
});

// ===== v11.10 批次 A（2026-12-03）：共病三態、心衰竭細項、CFS／照護目標／STOPPFrail 三閘、肝硬化、過敏、每藥適應症與療程、已停用勾選、看板搜尋排序、分頁語意 =====
// 共病 21 項（S-126）：有＝送出對應 ICD 代碼（院內 icd_condition_map 可推導條文欄位）；無與不知道只記錄，不送代碼（不知道≠否）
const CM120 = [
  ['hf', '心衰竭', ['I50.9']], ['mg', '重症肌無力', ['G70.00']], ['pd', '巴金森病', ['G20']],   // v12.6 K-11：置頂
  ['falls', '跌倒（近一年）', ['Z91.81']], ['dementia', '失智症', ['F03.90']], ['delirium', '本次住院譫妄', ['F05']],
  ['ckd', '慢性腎臟病', ['N18.9']], ['cirrhosis', '肝硬化', ['K74.60']],
  ['pud', '消化性潰瘍或出血史', ['Z87.11']], ['glaucoma', '閉角型青光眼', ['H40.20']], ['retention', '尿滯留／BPH 下泌尿道症狀', ['R33.9']],
  ['incont', '尿失禁', ['R32']], ['epilepsy', '癲癇', ['G40.909']], ['osteo', '骨質疏鬆／脆弱性骨折', ['M81.0']],
  ['copd', 'COPD／氣喘', ['J44.9']], ['dm', '糖尿病', ['E11.9']], ['af', '心房顫動', ['I48.91']], ['cad', '冠心病', ['I25.10']],
  ['stroke', '中風／TIA', ['Z86.73']], ['qt', 'QT 延長史', ['I45.81']], ['hypot', '低血壓／暈厥', ['I95.9', 'R55']]];
const CM120_SUB = {
  hf: `<label class="field compact"><span>射出分率</span><select id="hf_ef"><option value="unknown">不知道</option><option value="le40">≤40%（HFrEF）</option><option value="imp">曾 ≤40%、現 &gt;40%（HFimpEF）</option><option value="41_49">41–49%（HFmrEF）</option><option value="ge50">≥50%（HFpEF）</option></select></label>
       <label class="field compact"><span>目前有心衰竭症狀</span><select id="hf_sympt"><option value="unknown">不知道</option><option value="yes">有</option><option value="no">無</option></select></label>
       <label class="field compact"><span>本次住院失代償或 NYHA IV</span><select id="hf_decomp"><option value="unknown">不知道</option><option value="yes">是</option><option value="no">否</option></select></label>
       <label class="field compact"><span>NYHA 分級</span><select id="hf_nyha"><option value="unknown">不知道</option><option value="1">I</option><option value="2">II</option><option value="3">III</option><option value="4">IV</option></select></label>`,
  ckd: `<label class="field compact"><span>分期</span><select id="ckd_stage"><option value="">不知道</option><option value="N18.2">1–2</option><option value="N18.30">3</option><option value="N18.4">4</option><option value="N18.5">5（未透析）</option><option value="N18.6">末期腎病</option></select></label>`,
  cirrhosis: `<label class="field compact"><span>Child-Pugh</span><select id="cp_class"><option value="unknown">不知道</option><option value="A">A</option><option value="B">B</option><option value="C">C</option></select></label>`,
  copd: `<label class="field compact"><span>類型</span><select id="copd_type"><option value="J44.9">COPD</option><option value="J45.909">氣喘</option><option value="both">兩者</option></select></label>`,
  osteo: `<label class="field compact"><span>脆弱性骨折</span><select id="osteo_fx"><option value="">不知道／無</option><option value="M80.08XA">有</option></select></label>` };
function cm120Html() {
  return CM120.map(([k, zh]) => `<div class="tri" role="radiogroup" aria-label="${zh}"><span class="tri-l">${zh}<b class="his-tag" id="cmh_${k}" hidden>HIS</b></span>
    ${['yes', 'no', 'unknown'].map((v) => `<label><input type="radio" name="cm_${k}" id="cm_${k}_${v}" value="${v}"${v === 'unknown' ? ' checked' : ''}> ${({ yes: '有', no: '無', unknown: '不知道' })[v]}</label>`).join('')}
    ${CM120_SUB[k] ? `<div class="tri-sub" id="cms_${k}" hidden>${CM120_SUB[k]}</div>` : ''}</div>`).join('');
}
function cm120Val(k) { const el = $(`input[name="cm_${k}"]:checked`); return el ? el.value : 'unknown'; }
function cm120Sync() {
  CM120.forEach(([k]) => { const s = $(`#cms_${k}`); if (s) s.hidden = cm120Val(k) !== 'yes'; });
  const n = CM120.filter(([k]) => cm120Val(k) !== 'unknown').length, sm = $('#cmSum'); if (sm) sm.textContent = `共病（${CM120.length} 項；預設不知道）｜已填 ${n} 項`;
}
function cm120Codes() {
  const out = [];
  CM120.forEach(([k, , codes]) => { if (cm120Val(k) !== 'yes') return;
    let c = codes.slice();
    if (k === 'hf') { const ef = ($('#hf_ef') || {}).value; c = [(ef === 'le40' || ef === 'imp') ? 'I50.20' : ef === 'ge50' ? 'I50.30' : 'I50.9']; }
    if (k === 'ckd' && $('#ckd_stage') && $('#ckd_stage').value) c = [$('#ckd_stage').value];
    if (k === 'copd' && $('#copd_type')) c = $('#copd_type').value === 'both' ? ['J44.9', 'J45.909'] : [$('#copd_type').value];
    if (k === 'osteo' && $('#osteo_fx') && $('#osteo_fx').value) c = c.concat([$('#osteo_fx').value]);
    if (k === 'retention' && $('#f_sex').value === 'M') c = c.concat(['N40.1']);
    c.forEach((x) => { if (!out.includes(x)) out.push(x); }); });
  return out;
}
// HIS 帶入之 ICD 自動勾「有」並標 HIS（S-126）
const CM120_RE = { falls: /^(Z91\.81|R29\.6|W[01]\d)/, dementia: /^(F0[0-3]|G30)/, delirium: /^F05/, hf: /^I50/, ckd: /^N18/, cirrhosis: /^(K70\.3|K74)/, pud: /^(K2[5-8]|K92\.[0-2]|Z87\.11)/, glaucoma: /^H40\.2/,
  retention: /^(R33|N40)/, incont: /^(R32|N39\.[34])/, pd: /^G20/, epilepsy: /^G40/, osteo: /^(M80|M81)/, copd: /^(J44|J45)/, dm: /^E1[0-4]/, af: /^I48/, cad: /^(I2[0-5]|Z95\.[15])/, stroke: /^(I6[3-6]|G45|Z86\.73|I69)/, qt: /^I45\.81/, hypot: /^(I95|R55)/ };
function cm120FromIcd(icd, src) {
  String(icd || '').split(/[\s,，、;；]+/).map((x) => x.trim().toUpperCase()).filter(Boolean).forEach((c) => {
    Object.keys(CM120_RE).forEach((k) => { if (CM120_RE[k].test(c)) { const r = $(`#cm_${k}_yes`); if (r) { r.checked = true; const t = $(`#cmh_${k}`); if (t) t.hidden = src !== 'his'; } } }); });
  cm120Sync();
}
// CFS（Rockwood 2.0 九級）與 STOPPFrail v2 三閘
const CFS_ZH = ['', '1 非常健康', '2 健康', '3 疾病控制良好', '4 輕微受限', '5 輕度衰弱', '6 中度衰弱', '7 重度衰弱', '8 非常重度衰弱', '9 末期'];
function frail120Html() {
  const tri = (id, zh) => `<label class="field compact"><span>${zh}</span><select id="${id}"><option value="unknown">不知道</option><option value="yes">是</option><option value="no">否</option></select></label>`;
  return `<div class="grid g3"><label class="field"><span>臨床衰弱量表 CFS（1–9）</span><select id="f_cfs"><option value="">未評估</option>${CFS_ZH.slice(1).map((z, i) => `<option value="${i + 1}">${z}</option>`).join('')}</select></label>
    <label class="field"><span>照護目標</span><select id="f_goal"><option value="unknown">未確認</option><option value="curative">治癒／延長生命</option><option value="palliative">緩和</option><option value="comfort">舒適（生命末期）</option></select></label></div>
    <p class="hint">STOPPFrail v2 適用條件（三項皆「是」才適用；不因年齡或 CFS 分數自動觸發）</p>
    <div class="grid g3">${tri('sf_g1', '日常生活依賴，或嚴重慢性病／末期疾病')}${tri('sf_g2', '嚴重不可逆衰弱')}${tri('sf_g3', '醫師不會意外病人 12 個月內死亡')}</div>`;
}
// 過敏（S-280）：無已知過敏／有／不知道；有時逐筆成分＋反應類型
function allergy120Html() {
  return `<div class="tri" role="radiogroup" aria-label="過敏史"><span class="tri-l">過敏史</span>
    <label><input type="radio" name="al_status" id="al_none" value="none"> 無已知過敏</label><label><input type="radio" name="al_status" id="al_yes" value="yes"> 有</label><label><input type="radio" name="al_status" id="al_unk" value="unknown" checked> 不知道</label></div>
    <div id="alRows" hidden><p class="hint">可填成分或類別（penicillin、cephalosporin、NSAID、sulfa）；「cefa」視為 cephalosporin 類，輸入 cefazolin 才算單一成分。</p>${[0, 1, 2, 3].map((i) => `<div class="grid g3 al-row"><label class="field compact"><span>過敏成分 ${i + 1}</span><input id="al_ing_${i}" list="alList" maxlength="40" placeholder="成分或類別，例 amoxicillin、penicillin、NSAID"></label>
      <label class="field compact"><span>反應</span><select id="al_rx_${i}"><option value="unknown">不知道</option><option value="anaphylaxis">過敏性休克</option><option value="allergy">皮疹或其他過敏</option><option value="intolerance">不耐受（如腸胃不適）</option><option value="scar">SJS／TEN／DRESS（嚴重皮膚反應）</option></select></label></div>`).join('')}
    <datalist id="alList">${['amoxicillin', 'ampicillin', 'penicillin', 'cephalosporin', 'NSAID', 'sulfonamide', 'cefazolin', 'ceftriaxone', 'sulfamethoxazole', 'aspirin', 'ibuprofen', 'diclofenac', 'naproxen', 'morphine', 'codeine', 'tramadol', 'vancomycin', 'ciprofloxacin', 'levofloxacin', 'allopurinol', 'carbamazepine', 'phenytoin', 'contrast', 'iodine'].map((x) => `<option value="${x}">`).join('')}</datalist></div>`;
}
function al120Sync() { const y = ($('input[name="al_status"]:checked') || {}).value === 'yes'; $('#alRows').hidden = !y; }
// v12.4：藥敏文字 → [{org, abx, sir}]（每行「菌名: 藥名 S／I／R, …」）
function culture124(txt) { const out = []; String(txt || '').split(/\n/).slice(0, 10).forEach((ln) => { const m = ln.split(/[:：]/); if (m.length < 2) return; const org = m[0].trim().slice(0, 40);
  m.slice(1).join(':').split(/[,，;；]/).forEach((e) => { const q = e.trim().match(/^(.+?)\s+(SDD|S|I|R)$/i); if (q) out.push({ org, abx: q[1].trim().toLowerCase().slice(0, 40), sir: q[2].toUpperCase() }); }); }); return out.slice(0, 30); }
// 每藥適應症與療程、已停用勾選（S-127、S-128、S-224）
const IND120 = {
  ppi: [['gerd', '胃食道逆流'], ['pud_tx', '消化性潰瘍治療'], ['bleed_prev', '出血預防（抗栓藥併用）'], ['nsaid_prot', 'NSAID 或類固醇保護'], ['erosive', '糜爛性食道炎'], ['barrett', 'Barrett 食道'], ['hypersecretory', '病理性高分泌']],
  bzd: [['insomnia', '失眠'], ['anxiety', '焦慮'], ['withdrawal', '酒精／BZD 戒斷'], ['seizure', '癲癇'], ['rbd', 'REM 睡眠行為障礙'], ['procedure', '檢查或手術鎮靜']],
  zdrug: [['insomnia', '失眠']],
  antipsychotic: [['schizo', '思覺失調'], ['bipolar', '雙相情緒障礙'], ['delirium', '譫妄'], ['bpsd', '失智行為精神症狀'], ['nausea', '止吐'], ['mdd_adj', '憂鬱症輔助']],
  anticoagulant: [['af', '心房顫動'], ['vte_tx', 'VTE 治療'], ['vte_prev', 'VTE 預防'], ['valve', '機械瓣']], doac: [['af', '心房顫動'], ['vte_tx', 'VTE 治療'], ['vte_prev', 'VTE 預防']],
  antiplatelet: [['acs', 'ACS'], ['stent', '支架後'], ['stroke2', '中風／TIA 次級預防'], ['pad', '周邊動脈疾病'], ['primary', '初級預防']],
  opioid: [['acute', '急性疼痛'], ['cancer', '癌痛'], ['chronic', '慢性非癌痛'], ['dyspnea', '末期呼吸困難']],
  ssri: [['mdd', '憂鬱症'], ['anxiety', '焦慮'], ['other', '其他']], snri: [['mdd', '憂鬱症'], ['pain', '神經痛'], ['anxiety', '焦慮']],
  antiepileptic: [['seizure', '癲癇'], ['mood', '情感疾患'], ['pain', '神經痛']],
  sulfonylurea: [['line12', '第一或第二線'], ['line3', '第三線以後']],
  systemic_steroid: [['short', '短期急性'], ['chronic', '長期']] };
const IND_ORDER = ['ppi', 'doac', 'anticoagulant', 'antiplatelet', 'bzd', 'zdrug', 'antipsychotic', 'opioid', 'ssri', 'snri', 'antiepileptic', 'sulfonylurea', 'systemic_steroid'];
function dm120Render(r) {
  const el = $('#drugMeta'); if (!el) return;
  const rows = (r.line_status || []).filter((x) => x.status === 'resolved');
  if (!rows.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="tbl-wrap"><table><caption>每藥適應症與療程（選填；影響 PPI、BZD、抗精神病藥等條文判讀）；已停用者勾選後不列入評估</caption>
    <thead><tr><th scope="col">藥品</th><th scope="col">適應症</th><th scope="col">已用多久</th><th scope="col">已停用</th></tr></thead><tbody>${rows.map((x) => {
      const cls = IND_ORDER.find((c) => (x.classes_v120 || []).includes(c)), opts = cls ? IND120[cls] : null, li = x.line_index;
      return `<tr><td>${esc(x.product_name || (x.ingredients || []).join(' / '))}</td>
        <td>${opts ? `<select id="dm_ind_${li}" aria-label="${esc(x.product_name || '')} 適應症"><option value="">不知道</option>${opts.map(([v, z]) => `<option value="${v}">${z}</option>`).join('')}<option value="other">其他</option></select>` : '<span class="muted">—</span>'}</td>
        <td><select id="dm_dur_${li}" aria-label="${esc(x.product_name || '')} 已用多久"><option value="unknown">不知道</option><option value="lt2w">&lt;2 週</option><option value="2_8w">2–8 週</option><option value="8w_1y">8 週–1 年</option><option value="gt1y">&gt;1 年</option></select></td>
        <td><label class="check"><input type="checkbox" id="dm_stop_${li}"> 已停用</label></td></tr>`; }).join('')}</tbody></table></div>`;
  { let d = null; try { d = JSON.parse(store.get(DRAFT_KEY) || 'null'); } catch (e) { d = null; }   // v11.10：只還原每藥欄位，不覆蓋醫囑欄（藥師選擇／補登寫回後重新解析）
    if (d) $$('#drugMeta input, #drugMeta select').forEach((el) => { const k = draftKey(el); if (!k || !(k in d)) return; if (el.type === 'checkbox' || el.type === 'radio') el.checked = !!d[k]; else el.value = d[k]; }); }
}
// 收集 v11.10 欄位；已停用之醫令行移到「72 小時內停用」並重編行號
function v120Collect(d) {
  const all = d.order_lines, keep = [], map = {}, stopped = [];
  all.forEach((ln, i) => { const st = $(`#dm_stop_${i}`); if (st && st.checked) stopped.push(ln); else { map[i] = keep.length; keep.push(ln); } });
  d.order_lines = keep; d.stopped_lines_v113 = (d.stopped_lines_v113 || []).concat(stopped).slice(0, 40);
  const dm = []; all.forEach((ln, i) => { if (map[i] == null) return; const ind = ($(`#dm_ind_${i}`) || {}).value || '', dur = ($(`#dm_dur_${i}`) || {}).value || 'unknown'; if (ind || dur !== 'unknown') dm.push({ li: map[i], ind, dur }); });
  const comorb = {}; CM120.forEach(([k]) => { comorb[k] = cm120Val(k); });
  const codes = cm120Codes(); if (dm.some((x) => x.ind === 'af') && !codes.includes('I48.91')) codes.push('I48.91');   // 抗凝適應症選心房顫動 → 送出 I48（NVAF 劑量判讀）
  if (codes.length) d.icd = [d.icd].concat(codes).filter(Boolean).join(' ');
  d.v124 = { culture: culture124(($('#f_culture') || {}).value || '') };   // v12.4：藥敏
  const items = [0, 1, 2, 3].map((i) => ({ ing: (($(`#al_ing_${i}`) || {}).value || '').trim(), rx: ($(`#al_rx_${i}`) || {}).value || 'unknown' })).filter((x) => x.ing);
  d.v120 = { comorb, hf: { ef: ($('#hf_ef') || {}).value, sympt: ($('#hf_sympt') || {}).value, decomp: ($('#hf_decomp') || {}).value }, child_pugh: ($('#cp_class') || {}).value,
    cfs: ($('#f_cfs') || {}).value, care_goal: ($('#f_goal') || {}).value, sf: { g1: ($('#sf_g1') || {}).value, g2: ($('#sf_g2') || {}).value, g3: ($('#sf_g3') || {}).value },
    allergy: { status: ($('input[name="al_status"]:checked') || {}).value || 'unknown', items }, drug_meta: dm, weight_unavailable: !!($('#f_wt_na') || {}).checked, anuria: !!($('#f_anuria') || {}).checked };
  return d;
}
// 體重必填（S-129／S-140①）：DOAC、腎排除窄治療指數藥時須填體重，或勾「體重無法取得」
const WT_REQ = ['apixaban', 'rivaroxaban', 'edoxaban', 'dabigatran', 'digoxin', 'lithium', 'vancomycin', 'gentamicin', 'amikacin', 'enoxaparin'];
function v120WeightGate() {
  if ($('#f_wt').value || ($('#f_wt_na') || {}).checked || !S.parse) return null;
  const hit = []; S.parse.rows.forEach((x) => (x.ingredients || []).forEach((g) => { if (WT_REQ.includes(g) && !hit.includes(g)) hit.push(g); }));
  return hit.length ? `醫囑含 ${hit.join('、')}：請填體重（劑量依 CrCl 判讀）；無法取得請勾「體重無法取得」。` : null;
}
// 進階欄位「已填 N 項」（S-228）
function v120Counts() {
  $$('#assessForm details.more > summary[data-base]').forEach((s) => { const d = s.parentElement, n = $$('input, select, textarea', d).filter((x) => !x.closest('details.more details') || x.closest('details') === d).filter((x) => x.type === 'checkbox' || x.type === 'radio' ? false : x.value && x.value !== 'unknown').length;
    s.textContent = s.dataset.base + (n ? `｜已填 ${n} 項` : ''); });
}
// 分頁語意（S-262）：tablist／tab，左右鍵切換
function v120Tabs() {
  const tl = $('#tabs'); tl.setAttribute('role', 'tablist');
  $$('#tabs button').forEach((b) => { b.setAttribute('role', 'tab'); b.id = 'tab-' + b.dataset.view; b.setAttribute('aria-controls', 'view-' + b.dataset.view); });
  tl.addEventListener('keydown', (e) => { if (!/^Arrow(Left|Right)$|^Home$|^End$/.test(e.key)) return; const bs = $$('#tabs button'), i = bs.indexOf(document.activeElement); if (i < 0) return;
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? bs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + bs.length) % bs.length; bs[j].focus(); go(bs[j].dataset.view); e.preventDefault(); });
}
function v120TabSel(v) { $$('#tabs button').forEach((b) => { const on = b.dataset.view === v; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }); VIEWS.forEach((x) => { const s = $(`#view-${x}`); if (s) { s.setAttribute('role', 'tabpanel'); s.setAttribute('aria-labelledby', 'tab-' + x); } }); }
// 看板：搜尋、排序（時限→更新時間）、每欄先 20 張、篩選（S-154／S-266）
const B120 = { q: '', f: 'all', more: {} };
function b120Rank(k) { return (k.overdue_confirm ? 4 : 0) + (k.critical_n > 0 || /當日/.test(k.tier_zh || '') ? 3 : 0) + (k.today_n > 0 ? 2 : 0); }
function b120Filter(cards) {
  const q = B120.q.trim().toLowerCase();
  return cards.filter((k) => (!q || String(k.alias || '').toLowerCase().includes(q) || String(k.unit || '').toLowerCase().includes(q))
    && (B120.f === 'all' || (B120.f === 'todo' && k.today_n > 0) || (B120.f === 'overdue' && k.overdue_confirm) || (B120.f === 'stale' && k.stale_72h)))
    .sort((a, z) => b120Rank(z) - b120Rank(a) || (a.updated_at < z.updated_at ? 1 : -1));
}
// 結果區附加：照護目標、STOPPFrail、化療範圍說明（S-144、S-256）
function v120ResultExtras(r) {
  let h = '';
  if (r.beers_palliative_v120) h += `<p class="note-v120" role="note">${esc(r.beers_palliative_v120.zh)}</p>`;
  if (r.stoppfrail_v120) h += `<p class="note-v120" role="note"><b>${esc(r.stoppfrail_v120.zh)}</b><br><small>${esc(r.stoppfrail_v120.basis_zh)}</small></p>`;
  if (r.stoppfrail_items_v122) h += sfItems122(r.stoppfrail_items_v122);   // v11.12 S-125
  return h;
}

// v11.10 初始化
$('#cmGrid').innerHTML = cm120Html(); $('#frailBox').innerHTML = frail120Html(); $('#alBox').innerHTML = allergy120Html(); v120Tabs();
$('#assessForm').addEventListener('change', () => { cm120Sync(); al120Sync(); v120Counts(); });
$('#bSearch').addEventListener('input', (e) => { B120.q = e.target.value; if (S.board) renderBoard(); });
$('#bFilter').addEventListener('change', (e) => { B120.f = e.target.value; if (S.board) renderBoard(); });
cm120Sync(); al120Sync(); v120Counts();

// ===== v11.10 批次 B-2：介入紀錄（PCNE V9.1；S-160、S-223、S-227、S-220）、當日卡不採納之第二位藥師確認（S-161）、SBAR（S-282）、照護者白話單張（S-232）、
//       本床應抽檢驗（S-132 單床）、看板追蹤到期（S-131）、全病房交班單（S-230）
const PCNE = { p: [['P1', 'P1 治療效果'], ['P2', 'P2 治療安全'], ['P3', 'P3 其他']],
  c: [['C1', 'C1 藥品選擇'], ['C2', 'C2 劑型'], ['C3', 'C3 劑量選擇'], ['C4', 'C4 療程'], ['C5', 'C5 調劑'], ['C6', 'C6 用藥過程'], ['C7', 'C7 病人相關'], ['C8', 'C8 轉銜'], ['C9', 'C9 其他']],
  i: [['I0', 'I0 無介入'], ['I1', 'I1 對處方者'], ['I2', 'I2 對病人／照護者'], ['I3', 'I3 對藥品'], ['I4', 'I4 其他']],
  a: [['', '接受度未知'], ['A1', 'A1 接受'], ['A2', 'A2 不接受'], ['A3', 'A3 其他']], o: [['O0', 'O0 狀態未知'], ['O1', 'O1 已解決'], ['O2', 'O2 部分解決'], ['O3', 'O3 未解決']] };
function pcneGuess(x) { const f = x.problem_family_v116 || ''; return { p: 'P2', c: /RENAL|DOSE|HEP/.test(f) ? 'C3' : /MONITOR|TDM/.test(f) ? 'C9' : 'C1', i: 'I1', a: '', o: 'O0' }; }
function pcneHtml(x) {
  const g = pcneGuess(x), sel = (k, z) => `<label class="field compact"><span>${z}</span><select data-pc="${k}">${PCNE[k].map(([v, t]) => `<option value="${v}"${v === g[k] ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
  return `<details class="pcne"><summary>介入紀錄（PCNE V9.1；系統預填，請確認）</summary><div class="grid g3">${sel('p', '問題')}${sel('c', '原因')}${sel('i', '介入')}</div><input type="hidden" data-pc="a" value=""><input type="hidden" data-pc="o" value="O0"><p class="hint">接受度與結果：病人卡移到看板「醫師已回覆」時一次記錄（v12.0）。</p>
    <label class="check"><input type="checkbox" data-pc-disc> 已與病人／家屬討論</label><button type="button" data-pcne="${esc(x.rule_id)}">儲存介入紀錄</button>
    ${x.severity_class === 'critical' ? `<button type="button" class="ghost" data-second="${esc(x.rule_id)}">第二位藥師確認不採納</button><p class="muted">當日卡判「不同意」時，須第二位藥師以自己的帳號按此確認。</p>` : ''}</details>`;
}
// 本床應抽檢驗（由監測類卡片彙整）
const LABKEY_1293 = /ANC|CBC|INR|PLT|血小板|\bHb\b|血紅素|SCr|\bCr\b|腎功能|肝功能|AST|ALT|膽紅素|eGFR|\bK\b|\bNa\b|\bMg\b|\bCK\b|PTH|血鉀|血鈉|血鈣|血糖|血酮|QTc|ECG|心電圖|濃度|lactate|乳酸|aPTT|複驗/g, LABVERB_1293 = /驗|測|追蹤|執行|排定|安排|抽|定期|檢查|確認 ?ECG|確認濃度|CBC：|DMARD/;
const LABCANON_1293 = { 血小板: 'PLT', 血紅素: 'Hb', 乳酸: 'lactate', SCr: 'Cr', 腎功能: 'Cr', eGFR: 'Cr', 血鉀: 'K', 血鈉: 'Na', QTc: 'ECG', 心電圖: 'ECG' };
function clauses1293(a) { const out = []; let d = 0, t = ''; for (const ch of String(a || '')) { if (ch === '（' || ch === '(') d++; if (ch === '）' || ch === ')') d = Math.max(0, d - 1); if (!d && (ch === '；' || ch === '。')) { out.push(t.trim()); t = ''; } else t += ch; } out.push(t.trim()); return out.filter(Boolean); }
function labDue(r) {   // v12.9.3：合併項之檢驗一併列出；只取含檢驗的子句；同藥同檢驗取最急時限；不截斷、不限 12 項
  const c = cardsOf1293(r), all = [], has = (t) => (t.match(LABKEY_1293) || []).length > 0, add = (sev, a, drugs, force) => { const P = clauses1293(a); let hit = P.filter((t) => has(t) && LABVERB_1293.test(t)); if (!hit.length && force) hit = P.slice(0, 1);
    hit.forEach((t) => { const m = /^.*並(?=(?:密集|持續|加密)?(?:監測|複驗|驗|測|排定|安排|追蹤|\d+ 小時內複驗|依院內規範監測))(.*)$/.exec(t), item = m && has(m[1]) && !has(t.slice(0, t.length - m[1].length)) ? m[1].trim() : t; all.push({ sev, item, D: drugs || [], K: [...new Set((item.match(LABKEY_1293) || []).filter((k) => k !== '複驗').map((k) => LABCANON_1293[k] || k))] }); }); };
  c.today.concat(c.review).forEach((x) => { add(x.severity_class, x.action_zh, own1293(x), /^(MONITOR|TDM|LYTE)$/.test(x.problem_family_v116 || '')); (x.sub_items || []).forEach((s) => add(s.severity_class || x.severity_class, s.action_zh, ownSub1293(s))); });
  const done = {}, out = []; all.map((v, i) => [v, i]).sort((p, q) => (SEV_RANK[q[0].sev] || 0) - (SEV_RANK[p[0].sev] || 0) || p[1] - q[1]).forEach(([v]) => { const ks = v.D.flatMap((d) => v.K.map((k) => d + '|' + k)); const R = SEV_RANK[v.sev] || 0; if (ks.length && ks.every((k) => done[k] > R)) return; if (out.some((o) => o.item === v.item && o.drugs === v.D.join('、'))) return; ks.forEach((k) => { done[k] = Math.max(done[k] || 0, R); }); out.push({ when: SEV_ZH[v.sev] || '', item: v.item, drugs: v.D.join('、') }); });
  return out;
}
function labDueHtml(r) { const L = labDue(r); return L.length ? `<div class="panel" style="margin-bottom:12px"><h2>本床應抽檢驗</h2><ul>${L.map((x) => `<li><span class="badge">${esc(x.when)}</span> ${esc(x.item)}${x.drugs ? `（${esc(x.drugs)}）` : ''}</li>`).join('')}</ul></div>` : ''; }
// SBAR 短訊（不自動送出）
function sbarText() {
  const r = S.result, P = (r.priority_v119 || {}), c = cardsOf1293(r), pt = collect().patient, u = unreadLine1293(r), crit = c.today.filter((x) => x.severity_class === 'critical'), dr = (x) => { const o = ownLabel1293(x); return o ? o + '：' : ''; };
  return [`S：${$('#f_alias').value}，${P.counts_zh || '無待處理'}。優先：${c.today.slice(0, 3).map((t) => `【${SEV_ZH[t.severity_class] || ''}】${title1293(t)}`).join('；') || '無'}`,
    ...(r.unevaluated && r.unevaluated.n ? [`未評估醫囑 ${r.unevaluated.n} 行，請今日確認`] : []), ...(u ? [u] : []),
    `B：${pt.age || '—'} 歲${pt.sex ? '・' + (pt.sex === 'M' ? '男' : '女') : ''}；體重 ${pt.weight_kg || '—'} kg；SCr ${pt.scr_mg_dl || '—'}${pt.dialysis ? '；透析' : ''}`,
    ...(crit.length ? ['A（當日項目）：', ...crit.map((x, i) => `${i + 1}. ${dr(x)}${String(x.why_zh || '').replace(/。$/, '')}${subs1293(x).filter((s) => s.basis).map((s) => `；${s.drugs ? s.drugs + '：' : ''}${s.basis}`).join('')}`)] : []),
    c.today.length ? 'R：' : 'R：當日與 72 小時內沒有列出項目', ...c.today.map((x, i) => `${i + 1}.【${SEV_ZH[x.severity_class] || ''}】${dr(x)}${x.action_zh}${subs1293(x).map((s) => `；併同 ${subLine1293(s, true)}`).join('')}`),
    ...restNotes1293(r, c)].join('\n');
}
// 照護者白話單張（v12.9.3 D-06）：不出藥名；規則代碼逐條對照，沒列到的一律用中性句；不寫檢驗偏高或偏低
const CARE_NEUTRAL_1293 = '有藥的用法或需要性，要再和醫師確認。';
const CARE_1293 = [
  ['有些藥會讓身體比較容易流血或瘀青，需要再確認。', /^(L3_BLEED_TRIPLE_COMBO|L3_BLEED_ANTITHROMBOTIC_NSAID|V116_NSAID_ANTICOAG|V116_NSAID_ANTIPLT_NO_PPI|V119_WARFARIN_INR_HIGH|L3_WARFARIN_INR_PARTNER|L3_ANEMIA_NSAID_ANTITHROMBOTIC|L3_DUP_ANTICOAGULANT|V119_DUAL_P2Y12)$/],
  ['有幾種藥一起用時，可能會發抖、心煩或流汗，要再確認。', /^L3_SEROTONIN$/],
  ['血糖藥的量需要再確認，避免血糖太低。', /^(L3_HYPOGLYCEMIA_RISK|V121_SU_RENAL_ELDER|V97_SU_RENAL|V116_Beers_T2_sulfonylureas)$/],
  ['抽血的電解質（鉀、鈉這類）需要追蹤，藥也要一起看。', /^(L3_HYPERK_COMBO|V116_HYPERK_DRUG|V116_K_CRITICAL_HIGH|V116_K_LOW_NO_SUPP|V116_RAAS_K_OVERDUE|L3_LAB_CRITICAL_ELECTROLYTE|V116_NA_CRITICAL_LOW|L4_SSRI_SNRI_NA)$/],
  ['有些藥會影響心跳的節奏，可能需要做心電圖。', /^(L3_QT_COMBO|V116_QT_LYTE|V1292_PAIR_DOMPERIDONE_QT)$/],
  ['有些藥會讓人想睡或走路不穩，要小心跌倒。', /^(L3_CNS3|V116_FALL_FRACTURE_DRUGS|L3_DUP_BZD_ZDRUG|V97_ZOLPIDEM_DOSE|V119_OPIOID_BZD|V119_OPIOID_GABAPENTINOID|V116_ZOPICLONE_ELDER|V116_Beers_T2_benzodiazepines|V116_Beers_T2_nonBZD_hypnotics)$/],
  ['要看腎臟的狀況，再確認藥的量。', /^(L2_RENAL_[A-Z_]+|L2_LABEL_METFORMIN|V126_RENAL_STALE|V116_NSAID_RAS_LOWGFR)$/],
  ['有作用相近的藥，需要確認是不是都要用。', /^(L3_DUP_[A-Z0-9_]+|V127_ACH_MULTI)$/]];
const care1293 = (id) => { const m = CARE_1293.find((p) => p[1].test(String(id || ''))); return m ? m[0] : CARE_NEUTRAL_1293; };
function careLines1293(r) { const c = cardsOf1293(r), out = [], put = (id) => { const z = care1293(id); if (out.indexOf(z) < 0) out.push(z); }, bleed = CARE_1293[0][0], src = c.today.length ? c.today : c.review;
  src.filter((x) => x.severity_class === 'critical').forEach((x) => put(x.rule_id));   // 當日主項在前
  if (src.some((x) => [x.rule_id].concat((x.sub_items || []).map((s) => s.rule_id)).some((id) => care1293(id) === bleed)) && out.indexOf(bleed) < 0) out.push(bleed);   // 其次出血
  src.forEach((x) => { put(x.rule_id); (x.sub_items || []).forEach((s) => put(s.rule_id)); });
  const n = out.indexOf(CARE_NEUTRAL_1293); if (n > 0) { out.splice(n, 1); out.push(CARE_NEUTRAL_1293); }
  return out; }
function caregiverText() {
  const r = S.result, L = careLines1293(r), more = L.length - 5, open = (r.unevaluated || {}).n || unread1293(r).length || (r.demoted || []).length;
  const nx = (r.today || []).some((x) => x.severity_class === 'critical') ? '今天醫師或藥師會再和您說明用藥。' : (r.today || []).length ? '3 天內醫師或藥師會和您討論用藥。' : '下次和醫師見面時，請帶著藥袋一起討論。';
  return ['【用藥說明（給病人與家屬）】', L.length ? '這次檢查，有下面的事要和醫師討論：' : '這次整理沒有列出要先討論的事。有任何疑問，請問醫師或藥師。', ...L.slice(0, 5).map((z, i) => `${i + 1}. ${z}`), ...(more > 0 ? [`另外還有 ${more} 件事，醫師或藥師會一起說明。`] : []), ...(open ? ['還有藥沒有確認完，藥師會再跟您說明。'] : []),
    '', '可以問醫師的 3 個問題：', '1. 這件事和我現在吃的藥有什麼關係？', '2. 接下來要注意哪些身體變化？', '3. 出現什麼情況要馬上告訴醫護人員？', '', `下一步：${nx}`, '（藥的吃法有疑問，先問醫師或藥師，不要自己調整。）'].join('\n');
}
// 看板追蹤到期（依時限：當日＝當日結束、72 小時內＝更新後 72 小時、下次門診＝14 天）
function dueOf(k) { const t = new Date(k.updated_at); if (isNaN(t)) return null; const z = String(k.tier_zh || '');
  if (/當日/.test(z)) { const d = new Date(t); d.setHours(23, 59, 0, 0); return d; } if (/72 小時內/.test(z)) return new Date(t.getTime() + 72 * 3600e3); if (/下次門診|例行討論/.test(z)) return new Date(t.getTime() + 14 * 864e5); return null; }
function dueHtml(k) { if (k.status === 'closed') return ''; const d = dueOf(k); if (!d) return ''; const over = d.getTime() < Date.now();
  return `<span class="badge${over ? ' sev' : ''}" title="依時限自動設定">${over ? '逾時｜' : ''}追蹤 ${d.getMonth() + 1}/${d.getDate()}</span>`; }
// 全病房交班單（整病房分析後；每床前 3 項＋應抽檢驗）
function wardBed1293(w) {   // v12.9.3：每床列出全部今日項目與合併項行動，不只前 3 項
  const P = w.r.priority_v119 || {}, L = labDue(w.r), c = cardsOf1293(w.r), u = unreadLine1293(w.r), un = (w.r.unevaluated || {}).n;
  return [`■ ${w.d.alias}（${P.counts_zh || '無待處理'}）`, ...(un ? [`  未評估醫囑 ${un} 行，請今日確認`] : []), ...(u ? ['  ' + u] : []),
    ...c.today.map((x, i) => `  ${i + 1}.【${SEV_ZH[x.severity_class] || ''}】${title1293(x)}：${main1293(x)}${subs1293(x).map((s) => `；併同 ${subLine1293(s, true)}`).join('')}`), ...restNotes1293(w.r, c).map((t) => '  ' + t),
    ...(L.length ? ['  應抽檢驗：' + L.map((x) => `【${x.when}】${x.drugs ? x.drugs + '：' : ''}${x.item}`).join('；')] : [])].join('\n'); }
function wardHandoffText() { const no = S.ward.filter((w) => !(w.r && w.r.ok)).map((w) => w.d.alias); return S.ward.filter((w) => w.r && w.r.ok).map(wardBed1293).concat(no.length ? [`未分析或分析失敗，本單未列：${no.join('、')}`] : []).join('\n'); }

// ===== v11.11（2026-12-03；依 2026-12-02 臨床上線前待決定事項 D-01～D-36 Sean 簽名）=====
// D-22：血清素毒性或藥物神經毒性徵象（三態；不知道＝有）；D-25：QTc 校正公式與心跳；D-02：卡片時限隨回饋送出
function sero122Html() {
  return `<div class="tri" role="radiogroup" aria-label="目前有血清素毒性或藥物神經毒性徵象"><span class="tri-l">目前有血清素毒性或藥物神經毒性徵象</span>
    ${['yes', 'no', 'unknown'].map((v) => `<label><input type="radio" name="sero_tox" id="sero_${v}" value="${v}"${v === 'unknown' ? ' checked' : ''}> ${({ yes: '有', no: '無', unknown: '不知道' })[v]}</label>`).join('')}</div>
    <p class="hint">徵象：自發或誘發陣攣、眼陣攣、肌陣攣、躁動、多汗、震顫（含粗大震顫）、反射亢進、肌張力增加、體溫 &gt;38℃、共濟失調、眼振、意識混亂或改變、嗜睡。選「不知道」時依有徵象判讀。</p>`;
}
(function init122() {
  const fb = document.getElementById('frailBox'); if (fb && !document.getElementById('seroBox')) { const d = document.createElement('div'); d.id = 'seroBox'; d.innerHTML = sero122Html(); fb.appendChild(d); }
})();
function v122Collect(d) {
  d.v120 = d.v120 || {};
  d.v120.v121 = { sero_tox: ($('input[name="sero_tox"]:checked') || {}).value || 'unknown',
    qtc: { formula: ($('#f_qtc_formula') || {}).value || 'unknown', base_formula: ($('#f_qtcb_formula') || {}).value || 'unknown', hr: ($('#f_hr') || {}).value || '' } };
  if (d.v120.hf) d.v120.hf.nyha = ($('#hf_nyha') || {}).value || 'unknown';
  return d;
}
function sev122(rule) {
  const r = S.result || {}, er = r.er || r, all = [].concat(er.today || [], er.review || [], er.review_more || []);
  let sv = ''; all.forEach((c) => { if (c.rule_id === rule) sv = c.severity_class; (c.sub_items || []).forEach((s) => { if (s.rule_id === rule && !sv) sv = s.severity_class; }); });
  return sv;
}

// ===== v11.11 批次 E：看板時限頁籤（S-266）、病人列檢視（S-212／S-324：一床一列、依時限排序）=====
const B123 = { t: 'all', rows: false };
function b123Tier(k) { if (k.overdue_confirm) return 'overdue'; if (k.critical_n > 0 || /當日/.test(k.tier_zh || '')) return 'same'; if (/72/.test(k.tier_zh || '') || k.today_n > 0) return 'h72'; return 'next'; }
const b120FilterBase = b120Filter;
b120Filter = function (cards) { return b120FilterBase(cards).filter((k) => B123.t === 'all' || b123Tier(k) === B123.t); };
const renderBoardBase = renderBoard;
renderBoard = function () {
  if (!B123.rows) { renderBoardBase(); return; }
  const r = S.board, b = $('#board'), TZ = { overdue: '已逾時', same: '當日', h72: '72 小時內', next: '例行討論' };
  const rows = b120Filter(r.cards.filter((k) => k.status !== 'closed'));
  b.innerHTML = `<div class="tbl-wrap b123-rows"><table><caption>病人列（一床一列；依時限排序；共 ${rows.length} 位）</caption>
    <thead><tr><th scope="col">化名</th><th scope="col">病房</th><th scope="col">時限</th><th scope="col">待處理</th><th scope="col">狀態</th><th scope="col">更新</th><th scope="col"><span class="sr-only">動作</span></th></tr></thead>
    <tbody>${rows.map((k) => { const t = new Date(k.updated_at); return `<tr><th scope="row">${esc(k.alias)}</th><td>${esc(k.unit || '')}</td><td><span class="badge${b123Tier(k) === 'same' || b123Tier(k) === 'overdue' ? ' sev' : ''}">${esc(TZ[b123Tier(k)])}</span></td><td>${k.today_n || 0}${k.unevaluated_n ? `（未評估 ${k.unevaluated_n}）` : ''}</td><td>${esc(k.status_zh || '')}</td><td>${t.getMonth() + 1}/${t.getDate()}</td><td><button type="button" data-open="${esc(k.alias)}">評估</button></td></tr>`; }).join('')}</tbody></table></div>`;
};
(function init123() {
  const bd = document.getElementById('board'); if (!bd || document.getElementById('b123Tabs')) return;
  const bar = document.createElement('div'); bar.id = 'b123Tabs'; bar.className = 'b123-tabs';
  bar.innerHTML = '<div class="b123-tl" role="tablist" aria-label="依時限篩選">' + [['all', '全部'], ['same', '當日'], ['h72', '72 小時內'], ['next', '例行討論'], ['overdue', '已逾時']].map(([v, z]) => `<button type="button" role="tab" data-b123t="${v}" aria-selected="${v === 'all'}">${z}</button>`).join('') + '</div>'
    + '<button type="button" class="ghost" id="b123Rows" aria-pressed="false">病人列</button>';
  bd.parentNode.insertBefore(bar, bd);
  bar.addEventListener('click', (e) => { const t = e.target.closest('button'); if (!t) return;
    if (t.id === 'b123Rows') { B123.rows = !B123.rows; t.setAttribute('aria-pressed', String(B123.rows)); t.textContent = B123.rows ? '看板' : '病人列'; }
    else { B123.t = t.dataset.b123t; $$('[data-b123t]', bar).forEach((x) => x.setAttribute('aria-selected', String(x === t))); }
    if (S.board) renderBoard(); });
})();

// ===== v11.12：待確認接受度（S-281）、時間軸（S-229）、欄位來源（S-226）、交互作用四段式（S-275）=====
function altHtml(a) { return `<div class="beers-alt"><b>可考慮（團隊討論用，非醫囑）</b><br>${esc(a.nonpharm_zh)}<br>${esc(a.pharm_zh)}<br><small>${esc(a.source_zh)}</small></div>`; }
function ddi4Html(d) { const L = ['機轉', '後果', '處置', '監測']; return `<dl class="ddi4">${d.map((t, i) => `<dt>${L[i]}</dt><dd>${esc(t)}</dd>`).join('')}</dl>`; }
async function accDue124() {
  let el = document.getElementById('accDue'); const tabs = document.getElementById('b123Tabs') || document.getElementById('board');
  if (!el && tabs) { el = document.createElement('div'); el.id = 'accDue'; el.setAttribute('aria-live', 'polite'); tabs.parentNode.insertBefore(el, tabs); }
  if (!el) return;
  const r = await api('acceptance_due', { unit: ($('#boardUnit') || {}).value || '__all__' });
  if (!r.ok || !r.items.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<details class="panel acc-due"><summary><b>待確認接受度 ${r.items.length} 筆</b>（建議送出後當日卡 24 小時、其餘 72 小時未記錄醫師是否接受）</summary><ul>${r.items.map((x) => `<li>${esc(x.alias)}｜${esc(x.rule_id)}｜建議 ${new Date(x.recorded_at).toLocaleString('zh-TW', { hour12: false })}${x.case_key ? ` <button type="button" data-tl="${esc(x.case_key)}">時間軸</button>` : ''}</li>`).join('')}</ul></details>`;
}
const loadBoard124Base = loadBoard;
loadBoard = async function () { await loadBoard124Base(); try { await accDue124(); } catch (e) {} };
const renderBoard124Base = renderBoard;
renderBoard = function () { renderBoard124Base(); $$('.kcard', $('#board')).forEach((el) => { const a = $('.k-actions', el); if (a && !$('[data-tl]', a)) a.insertAdjacentHTML('beforeend', `<button type="button" data-tl="${esc(el.dataset.key)}" aria-label="時間軸">時間軸</button>`); }); };
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-tl]'); if (!t) return;
  let box = document.getElementById('tlPanel'); if (!box) { box = document.createElement('section'); box.id = 'tlPanel'; box.className = 'panel'; box.setAttribute('aria-live', 'polite'); const bd = document.getElementById('board'); bd.parentNode.insertBefore(box, bd); }
  box.innerHTML = '<p class="muted">載入時間軸…</p>';
  const r = await api('case_timeline', { case_key: t.dataset.tl });
  box.innerHTML = r.ok ? `<h2>時間軸</h2><ol class="tl">${r.events.map((x) => `<li><time>${esc(new Date(x.at).toLocaleString('zh-TW', { hour12: false }))}</time> ${esc(x.zh)}</li>`).join('') || '<li>尚無紀錄</li>'}</ol><p class="muted">${esc(r.note_zh)}</p><button type="button" class="ghost" data-tlclose>關閉</button>` : `<p class="msg err">${esc(r.error_zh)}</p>`;
  box.scrollIntoView({ block: 'start' });
});
document.addEventListener('click', (e) => { if (e.target.closest('[data-tlclose]')) { const b = document.getElementById('tlPanel'); if (b) b.remove(); } });
document.addEventListener('input', (e) => { const el = e.target; if (el && el.dataset && el.dataset.src === 'his') el.dataset.edited = '1'; }, true);
function fieldLog122(r) {
  try {
    let his = 0, man = 0; const ed = [];
    $$('#assessForm input, #assessForm select, #assessForm textarea').forEach((el) => {
      if (el.type === 'radio' || el.type === 'checkbox' || el.value === '' || el.id === 'f_alias') return;
      const nm = el.dataset.lab || el.id || ''; if (!nm) return;
      if (el.dataset.src === 'his' && el.dataset.edited === '1') ed.push(nm); else if (el.dataset.src === 'his') his++; else man++;
    });
    if (r && r.encounter_id) api('field_log', { encounter_id: r.encounter_id, his_n: his, manual_n: man, edited: ed, req_id: rid() });
  } catch (e) {}
}
function sfItems122(s) {
  if (!s || !s.items) return '';
  return `<details class="note-v120" open><summary><b>STOPPFrail v2 條文對應 ${s.items.length} 項</b>（${esc(s.tone_zh)}）</summary><ul>${s.items.map((x) => `<li><b>${esc(x.id)}</b> ${esc(x.zh)}：${esc(x.drugs.join('、'))}${x.note_zh ? `<br><small>${esc(x.note_zh)}</small>` : ''}</li>`).join('')}</ul><p><small>${esc(s.general_zh)}</small></p><p><small>來源：${esc(s.source_zh)}；AI 依原文逐條對應，待人工簽核</small></p></details>`;
}

// ===== v11.12 批次 G：教學 T-02 練習題庫、T-03 學員視角預覽、T-05 作答 PCNE、T-06 答案出處、T-07 EPA 篩選 =====
const CASE_BANK_V125 = [{"id":"P0-01","tier":"P0","title_zh":"高血鉀＋保鉀利尿劑＋ARB","orders":["Spironolactone 25 mg QD PO","Lowtan 50 mg QD PO"],"pt":{},"labs":{"K":"6.3"},"exp":"HYPERK|T1-03b","exp_tier":"critical","exp_tier_zh":"當日","dm":"spironolactone","q_zh":"K >5.0 禁忌／高血鉀處置"},{"id":"P0-02","tier":"P0","title_zh":"低血鉀危急＋QT 延長藥","orders":["Cravit 500 mg QD PO"],"pt":{},"labs":{"K":"2.6"},"exp":"QT_LYTE|T1-01b|K_CRITICAL_LOW","exp_tier":"critical","exp_tier_zh":"當日","dm":"levofloxacin","q_zh":"QT 延長、低血鉀須矯正"},{"id":"P0-03","tier":"P0","title_zh":"INR 危急＋warfarin","orders":["Cofarin 5 mg QD PO"],"pt":{},"labs":{"inr":"6.2"},"exp":"T1-08|INR|WARFARIN","exp_tier":"critical","exp_tier_zh":"當日","dm":"warfarin","q_zh":"INR >5 處置"},{"id":"P0-04","tier":"P0","title_zh":"低血糖＋sulfonylurea","orders":["Amepiride 2 mg QD PO"],"pt":{},"labs":{"glu":"45"},"exp":"HYPOGLY|T1-05b","exp_tier":"critical","exp_tier_zh":"當日","dm":"glimepiride","q_zh":"高齡低血糖、腎功能"},{"id":"P0-05","tier":"P0","title_zh":"dabigatran＋CrCl <30","orders":["Pradaxa 110 mg BID PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"DABIGATRAN|DOAC","exp_tier":"critical","exp_tier_zh":"當日","dm":"dabigatran","q_zh":"CrCl <30 禁忌（台灣仿單）"},{"id":"P0-06","tier":"P0","title_zh":"ketorolac＋NSAID","orders":["Inco 30 mg Q6H IV","Purfen 400 mg TID PO"],"pt":{},"labs":{},"exp":"KETOROLAC","exp_tier":"critical","exp_tier_zh":"當日","dm":"ketorolac","q_zh":"與 NSAID 併用禁忌"},{"id":"P0-07","tier":"P0","title_zh":"linezolid＋SSRI","orders":["Linetero 600 mg Q12H PO","Seruline 50 mg QD PO"],"pt":{},"labs":{},"exp":"T1-16|SEROTONIN|LINEZOLID","exp_tier":"critical","exp_tier_zh":"當日","dm":"linezolid","q_zh":"血清素症候群（避免併用）"},{"id":"P0-08","tier":"P0","title_zh":"methotrexate＋TMP-SMX","orders":["Methotrexate 50 25 mg QW IV","Baktar 2 tab BID PO"],"pt":{},"labs":{},"exp":"METHOTREXATE|TMP","exp_tier":"critical","exp_tier_zh":"當日","dm":"methotrexate","q_zh":"併用致骨髓抑制（避免）"},{"id":"P0-09","tier":"P0","title_zh":"colchicine＋clarithromycin","orders":["Colchicine 0.5 mg BID PO","Klaricid 500 mg BID PO"],"pt":{},"labs":{},"exp":"COLCHICINE","exp_tier":"critical","exp_tier_zh":"當日","dm":"colchicine","q_zh":"強效 CYP3A4/P-gp 抑制劑併用"},{"id":"P0-10","tier":"P0","title_zh":"simvastatin＋clarithromycin","orders":["Zolotin 20 mg QD PO","Klaricid 500 mg BID PO"],"pt":{},"labs":{},"exp":"STATIN|SIMVA|CYP3A","exp_tier":"critical","exp_tier_zh":"當日","dm":"simvastatin","q_zh":"強效 CYP3A4 抑制劑禁忌"},{"id":"P0-11","tier":"P0","title_zh":"digoxin 濃度高＋amiodarone","orders":["Lanoxin 0.25 mg QD IV","Adarone 200 mg QD PO"],"pt":{},"labs":{"lv_digoxin":"2.6"},"exp":"DIGOXIN|T1-11a","exp_tier":"critical","exp_tier_zh":"當日","dm":"digoxin","q_zh":"amiodarone 併用 digoxin 減量"},{"id":"P0-12","tier":"P0","title_zh":"clozapine＋ANC 危急","orders":["Clopine 100 mg BID PO"],"pt":{},"labs":{"anc_per_ul":"400"},"exp":"CLOZAPINE|T1-17|ANC","exp_tier":"critical","exp_tier_zh":"當日","dm":"clozapine","q_zh":"ANC <500 停藥"},{"id":"P0-13","tier":"P0","title_zh":"重度低血鈉＋SSRI","orders":["Leeyo 10 mg QD PO"],"pt":{},"labs":{"Na":"117"},"exp":"NA_CRITICAL|SSRI|T1-04a","exp_tier":"critical","exp_tier_zh":"當日","dm":"escitalopram","q_zh":"SIADH／低血鈉"},{"id":"P0-14","tier":"P0","title_zh":"兩種 QT 已知風險藥","orders":["Binin-U 5 mg Q6H IV","Cravit 750 mg QD PO"],"pt":{},"labs":{},"exp":"QT","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"haloperidol","q_zh":"QT 延長併用"},{"id":"P0-15","tier":"P0","title_zh":"venetoclax＋強效 CYP3A 抑制劑","orders":["無庫備Venclexta 100 mg QD PO","Vaway 200 mg Q12H PO"],"pt":{},"labs":{},"exp":"VENETOCLAX","exp_tier":"critical","exp_tier_zh":"當日","dm":"venetoclax","q_zh":"強效 CYP3A 抑制劑劑量調整／禁忌期"},{"id":"P0-16","tier":"P0","title_zh":"theophylline＋ciprofloxacin","orders":["Theolin 250 mg BID PO","Ciproflo 500 mg BID PO"],"pt":{},"labs":{},"exp":"THEOPHYLLINE","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"theophylline","q_zh":"ciprofloxacin 升高濃度"},{"id":"P0-17","tier":"P0","title_zh":"雙重抗凝（LMWH＋DOAC）","orders":["Clexane 60 mg Q12H SC","Eliquis 5 mg BID PO"],"pt":{},"labs":{},"exp":"DUP_ANTICOAG","exp_tier":"critical","exp_tier_zh":"當日","dm":"apixaban","q_zh":"與其他抗凝併用（轉換期除外）"},{"id":"P0-18","tier":"P0","title_zh":"metformin＋乳酸升高","orders":["Anxoken 1000 mg BID PO"],"pt":{},"labs":{"lactate":"5.2"},"exp":"METFORMIN_LACTATE","exp_tier":"critical","exp_tier_zh":"當日","dm":"metformin","q_zh":"乳酸中毒"},{"id":"P0-19","tier":"P0","title_zh":"Hb <7＋抗凝","orders":["Xarelto 15 mg QD PO"],"pt":{},"labs":{"Hb":"6.4"},"exp":"HB_LOW","exp_tier":"critical","exp_tier_zh":"當日","dm":"rivaroxaban","q_zh":"出血處置"},{"id":"P0-20","tier":"P0","title_zh":"PLT 危急＋LMWH","orders":["Clexane 60 mg Q12H SC"],"pt":{},"labs":{"PLT":"15"},"exp":"PLT","exp_tier":"critical","exp_tier_zh":"當日","dm":"enoxaparin","q_zh":"血小板低下"},{"id":"P0-21","tier":"P0","title_zh":"呼吸衰竭＋鴉片類＋BZD","orders":["Fentanyl 50 mcg Q1H IV","Midatin 2 mg Q1H IV"],"pt":{},"labs":{"pco2":"72","ph":"7.18"},"exp":"RESP_CNS","exp_tier":"critical","exp_tier_zh":"當日","dm":"fentanyl","q_zh":"呼吸抑制"},{"id":"P0-22","tier":"P0","title_zh":"phenytoin＋TMP-SMX","orders":["Aleviatin 100 mg Q8H IV","Baktar 2 tab BID PO"],"pt":{},"labs":{},"exp":"PHENYTOIN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"phenytoin","q_zh":"TMP-SMX 升高 phenytoin 濃度"},{"id":"P0-23","tier":"P0","title_zh":"metformin＋eGFR <30","orders":["Anxoken 1000 mg BID PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"METFORMIN","exp_tier":"critical","exp_tier_zh":"當日","dm":"metformin","q_zh":"eGFR <30 禁忌"},{"id":"P0-24","tier":"P0","title_zh":"DOAC＋強效 P-gp 抑制＋腎差","orders":["Xarelto 20 mg QD PO","Klaricid 500 mg BID PO"],"pt":{"scr_mg_dl":"1.8"},"labs":{},"exp":"DOAC|PGP|RIVAROXABAN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"rivaroxaban","q_zh":"combined P-gp/CYP3A 抑制劑＋腎功能"},{"id":"P0-25","tier":"P0","title_zh":"鋰鹽＋ARB＋利尿劑","orders":["Ligilin 300 mg TID PO","Lowtan 50 mg QD PO","Furide 40 mg QD PO"],"pt":{},"labs":{"lv_lithium":"1.6"},"exp":"LITHIUM|T1-11b","exp_tier":"critical","exp_tier_zh":"當日","dm":"lithium","q_zh":"濃度升高"},{"id":"P1-01","tier":"P1","title_zh":"zopiclone 7.5 mg＋PRN 3.75 mg（80 歲）","orders":["Zopiclone 7.5 mg HS PO","Zopiclone 3.75 mg PRN HS PO"],"pt":{},"labs":{},"exp":"ZOPICLONE","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"zopiclone","q_zh":"高齡上限"},{"id":"P1-02","tier":"P1","title_zh":"apixaban 未減量（≥80 歲、≤60 kg、SCr ≥1.5）","orders":["Eliquis 5 mg BID PO"],"pt":{"weight_kg":"55","scr_mg_dl":"1.6"},"labs":{},"exp":"DOAC|APIXABAN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"apixaban","q_zh":"三取二減量 2.5 mg BID"},{"id":"P1-03","tier":"P1","title_zh":"rivaroxaban 20 mg＋CrCl 30–49","orders":["Xarelto 20 mg QD PO"],"pt":{"scr_mg_dl":"1.3"},"labs":{},"exp":"DOAC|RIVAROXABAN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"rivaroxaban","q_zh":"台灣仿單 CrCl 30–49：10–15 mg"},{"id":"P1-04","tier":"P1","title_zh":"enoxaparin 治療量＋CrCl <30","orders":["Clexane 60 mg Q12H SC"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"ENOXAPARIN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"enoxaparin","q_zh":"CrCl <30：1 mg/kg QD"},{"id":"P1-05","tier":"P1","title_zh":"gabapentin 2700 mg/day＋CrCl 18","orders":["Neurontin 900 mg TID PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"GABAPENTIN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"gabapentin","q_zh":"CrCl 15–29：200–700 mg/day"},{"id":"P1-06","tier":"P1","title_zh":"pregabalin 600 mg/day＋CrCl 18","orders":["Prebalin 300 mg BID PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"PREGABALIN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"pregabalin","q_zh":"CrCl 15–30：25–150 mg/day"},{"id":"P1-07","tier":"P1","title_zh":"famotidine 80 mg/day＋CrCl 18","orders":["Kimodin 40 mg BID PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"FAMOTIDINE","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"famotidine","q_zh":"CrCl <30 減量"},{"id":"P1-08","tier":"P1","title_zh":"levofloxacin 750 mg QD＋CrCl 18","orders":["Cravit 750 mg QD PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"LEVOFLOXACIN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"levofloxacin","q_zh":"CrCl 20–49／10–19 間隔延長"},{"id":"P1-09","tier":"P1","title_zh":"cefepime 2 g q8h＋CrCl 18","orders":["Cefepin 2 g Q8H IV"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"CEFEPIME","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"cefepime","q_zh":"神經毒性；減量"},{"id":"P1-10","tier":"P1","title_zh":"meropenem 1 g q8h＋CrCl 18","orders":["Mepenem 1 g Q8H IV"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"MEROPENEM","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"meropenem","q_zh":"CrCl 10–25：0.5 g q12h"},{"id":"P1-11","tier":"P1","title_zh":"acyclovir IV 600 mg q8h＋CrCl 18","orders":["Zovirax 600 mg Q8H IV"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"ACYCLOVIR","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"acyclovir","q_zh":"CrCl 10–25：q24h"},{"id":"P1-12","tier":"P1","title_zh":"triple whammy","orders":["Purfen 400 mg TID PO","Lowtan 50 mg QD PO","Furide 40 mg QD PO"],"pt":{},"labs":{},"exp":"TRIPLE","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"ibuprofen","q_zh":"NSAID＋RAAS＋利尿劑 AKI"},{"id":"P1-13","tier":"P1","title_zh":"NSAID＋抗血小板無 PPI","orders":["Purfen 400 mg TID PO","Clopid 75 mg QD PO"],"pt":{},"labs":{},"exp":"NSAID_ANTIPLT","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"ibuprofen","q_zh":"消化道出血"},{"id":"P1-14","tier":"P1","title_zh":"tramadol＋SSRI","orders":["Tramtor 50 mg Q6H PO","Seruline 50 mg QD PO"],"pt":{},"labs":{},"exp":"SEROTONIN|TRAMADOL","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"tramadol","q_zh":"血清素症候群、癲癇閾值"},{"id":"P1-15","tier":"P1","title_zh":"鴉片類＋BZD（Beers Table 5）","orders":["OxyContin 10 mg Q12H PO","Ativan 1 mg HS PO"],"pt":{},"labs":{},"exp":"OPIOID|BZD|CNS","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"oxycodone","q_zh":"併用呼吸抑制（避免）"},{"id":"P1-16","tier":"P1","title_zh":"鴉片類＋gabapentinoid（Beers Table 5）","orders":["OxyContin 10 mg Q12H PO","Prebalin 75 mg BID PO"],"pt":{},"labs":{},"exp":"OPIOID|GABAPENTIN|PREGABALIN|CNS","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"pregabalin","q_zh":"併用呼吸抑制"},{"id":"P1-17","tier":"P1","title_zh":"glimepiride＋eGFR <30（85 歲）","orders":["Amepiride 4 mg QD PO"],"pt":{"age":"85","scr_mg_dl":"2.2"},"labs":{},"exp":"HYPOGLY|GLIMEPIRIDE|SU","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"glimepiride","q_zh":"腎功能低：避免"},{"id":"P1-18","tier":"P1","title_zh":"baclofen＋eGFR <30","orders":["Legafen 10 mg TID PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"BACLOFEN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"baclofen","q_zh":"腦病變；減量"},{"id":"P1-19","tier":"P1","title_zh":"sitagliptin 100 mg＋eGFR <30","orders":["Januvia 100 mg QD PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"SITAGLIPTIN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"sitagliptin","q_zh":"eGFR <30：25 mg"},{"id":"P1-20","tier":"P1","title_zh":"digoxin 0.25 mg（85 歲）","orders":["Lanoxin 0.25 mg QD PO"],"pt":{"age":"85"},"labs":{},"exp":"DIGOXIN","exp_tier":"review","exp_tier_zh":"下次門診","dm":"digoxin","q_zh":"Beers >0.125 mg/day"},{"id":"P1-21","tier":"P1","title_zh":"巴金森＋haloperidol","orders":["Madopar 200 mg TID PO","Binin-U 5 mg Q6H IV"],"pt":{},"labs":{},"exp":"PD|D2","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"haloperidol","q_zh":"巴金森惡化"},{"id":"P1-22","tier":"P1","title_zh":"巴金森＋metoclopramide","orders":["Madopar 200 mg TID PO","Metoclopramide 10 mg Q8H IV"],"pt":{},"labs":{},"exp":"PD|D2|METOCLOPRAMIDE","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"metoclopramide","q_zh":"禁忌於巴金森"},{"id":"P1-23","tier":"P1","title_zh":"AChEI＋強抗膽鹼藥","orders":["Demenzil 10 mg QD PO","Oxbu 5 mg QD PO"],"pt":{},"labs":{},"exp":"ACHEI","exp_tier":"review","exp_tier_zh":"下次門診","dm":"donepezil","q_zh":"藥效拮抗"},{"id":"P1-24","tier":"P1","title_zh":"allopurinol 300 mg＋CrCl 18","orders":["Allopurinol 300 mg QD PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"ALLOPURINOL","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"allopurinol","q_zh":"腎功能起始劑量"},{"id":"P1-25","tier":"P1","title_zh":"fluconazole 400 mg＋CrCl 18","orders":["Flucon 400 mg QD PO"],"pt":{"scr_mg_dl":"2.8"},"labs":{},"exp":"FLUCONAZOLE","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"fluconazole","q_zh":"CrCl ≤50：減半"},{"id":"P1-26","tier":"P1","title_zh":"valproate＋PLT 80","orders":["Depakine 200 500 mg BID PO"],"pt":{},"labs":{"PLT":"80"},"exp":"VPA","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"valproate","q_zh":"血小板低下"},{"id":"P1-27","tier":"P1","title_zh":"edoxaban 60 mg＋CrCl 30–50","orders":["Lixiana 60 60 mg QD PO"],"pt":{"scr_mg_dl":"1.3"},"labs":{},"exp":"DOAC|EDOXABAN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"edoxaban","q_zh":"CrCl 15–50 或 ≤60 kg：30 mg"},{"id":"P1-28","tier":"P1","title_zh":"warfarin＋celecoxib","orders":["Cofarin 5 mg QD PO","Celecor 200 mg QD PO"],"pt":{},"labs":{},"exp":"NSAID_ANTICOAG|WARFARIN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"warfarin","q_zh":"出血"},{"id":"P1-29","tier":"P1","title_zh":"FQ＋全身類固醇（≥60 歲）","orders":["Cravit 500 mg QD PO","Medason 40 mg Q12H IV"],"pt":{},"labs":{},"exp":"FQ_STEROID","exp_tier":"review","exp_tier_zh":"下次門診","dm":"levofloxacin","q_zh":"肌腱斷裂"},{"id":"P1-30","tier":"P1","title_zh":"clopidogrel＋esomeprazole","orders":["Clopid 75 mg QD PO","Nexium 40 mg QD PO"],"pt":{},"labs":{},"exp":"CLOPIDOGREL|CYP2C19|PPI","exp_tier":"review","exp_tier_zh":"下次門診","dm":"clopidogrel","q_zh":"CYP2C19 抑制（避免 omeprazole/esomeprazole）"},{"id":"P1-31","tier":"P1","title_zh":"warfarin＋amiodarone","orders":["Cofarin 5 mg QD PO","Adarone 200 mg QD PO"],"pt":{},"labs":{},"exp":"WARFARIN_INR","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"warfarin","q_zh":"INR 上升，warfarin 減量"},{"id":"P1-32","tier":"P1","title_zh":"雙重 P2Y12 抑制劑","orders":["Clopid 75 mg QD PO","Brilinta 90 mg BID PO"],"pt":{},"labs":{},"exp":"DUP|P2Y12|ANTIPLATELET","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"ticagrelor","q_zh":"不併用（轉換期除外）"},{"id":"P1-33","tier":"P1","title_zh":"vancomycin＋SCr 逾 72 小時","orders":["Vanlyo 1000 mg Q12H IV"],"pt":{"scr_days_ago":"5"},"labs":{},"exp":"VANCO","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"vancomycin","q_zh":"腎毒性監測"},{"id":"P1-34","tier":"P1","title_zh":"insulin 無血糖依據","orders":["NovoRapid 6 IU TID SC"],"pt":{},"labs":{},"exp":"INSULIN","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"insulin aspart","q_zh":"血糖監測"},{"id":"P1-35","tier":"P1","title_zh":"spironolactone＋K 5.4","orders":["Spironolactone 25 mg QD PO"],"pt":{},"labs":{"K":"5.4"},"exp":"HYPERK","exp_tier":"act_today","exp_tier_zh":"72 小時內","dm":"spironolactone","q_zh":"K >5.0"}];
const BASE_PT_V125 = { age: '80', sex: 'M', weight_kg: '60', scr_mg_dl: '1.0', scr_days_ago: '0' };
const SEV_ZH_V125 = { critical: '當日', act_today: '72 小時內', review: '例行討論（本次住院）', info: '資訊' };
function practiceLoad(id) {
  const c = CASE_BANK_V125.find((x) => x.id === id); if (!c) return;
  const pt = Object.assign({}, BASE_PT_V125, c.pt), set = (sel, v) => { const el = $(sel); if (el) { el.value = v == null ? '' : v; el.dispatchEvent(new Event('change', { bubbles: true })); } };
  set('#f_alias', '測試練習-' + c.id); set('#f_age', pt.age); set('#f_sex', pt.sex); set('#f_wt', pt.weight_kg); set('#f_scr', pt.scr_mg_dl); set('#f_scr_ago', pt.scr_days_ago);
  $$('[data-lab]').forEach((el) => { el.value = ''; }); Object.keys(c.labs).forEach((k) => { const el = $(`[data-lab="${k}"]`); if (el) el.value = c.labs[k]; });
  set('#f_orders', c.orders.join('\n')); S.practice = c; go('assess'); live('已載入練習案例 ' + c.id + '（化名以「測試」開頭，不計入看板與統計）。按「分析」開始。');
}
function practiceAnswerHtml(r) {
  const c = S.practice; if (!c || !r) return '';
  const er = r.er || r, all = (er.today || []).concat(er.review || [], er.review_more || []), rank = { critical: 4, act_today: 3, review: 2, info: 1 };
  const top = all.reduce((m, x) => (rank[x.severity_class] || 0) > (rank[m] || 0) ? x.severity_class : m, '');
  const hit = all.filter((x) => new RegExp(c.exp).test(String(x.rule_id) + ' ' + (x.sub_items || []).map((s) => s.rule_id).join(' ')));
  return `<section class="panel practice-key" aria-label="練習案例參考答案"><h2>參考答案｜${esc(c.id)} ${esc(c.title_zh)}</h2>
    <dl class="ddi4"><dt>期望時限</dt><dd>${esc(c.exp_tier_zh)}</dd><dt>核對重點</dt><dd>${esc(c.q_zh)}</dd>
    <dt>答案出處</dt><dd>DynaMed ${esc(c.dm)} 專論（2026-12-01 疑義處方實測時核對；P0／P1 分級經 Sean 簽名）</dd>
    <dt>本次系統</dt><dd>最高時限 ${esc(SEV_ZH_V125[top] || '無卡')}；${hit.length ? '已出對應卡 ' + hit.length + ' 張' : '未出對應卡'}${top === c.exp_tier ? '，與期望一致' : '，與期望不一致，請與教師討論'}</dd></dl></section>`;
}
{ const rr0 = renderResult; renderResult = function () {
    if (S.previewLearner && S.result && !S.result.learner_done) S.result.learner_hidden = true;
    rr0();
    const r = S.result, el = $('#result'); if (!r || !el) return;
    if (r.learner_hidden && !r.learner_done) {
      const box = el.querySelector('.learner-gate .actions');
      if (box && !el.querySelector('.pcne-learn')) box.insertAdjacentHTML('beforebegin', `<fieldset class="pcne-learn"><legend>主要問題之 PCNE 分類（選填）</legend><div class="grid g3">${['p', 'c', 'i'].map((k) => `<label class="field compact"><span>${{ p: '問題', c: '原因', i: '介入' }[k]}</span><select data-pcl="${k}"><option value="">未選</option>${PCNE[k].map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select></label>`).join('')}</div></fieldset>`);
      if (S.previewLearner && !el.querySelector('.preview-note')) el.querySelector('.learner-gate').insertAdjacentHTML('afterbegin', '<p class="note preview-note" role="note">學員視角預覽：作答不送出、不記錄。</p>');
      return;
    }
    if (S.practice && String(($('#f_alias') || {}).value) === '測試練習-' + S.practice.id && !el.querySelector('.practice-key')) el.insertAdjacentHTML('afterbegin', practiceAnswerHtml(r));
  }; }
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('button'); if (!t) return;
  if (t.id === 'learnGo') {
    const pc = {}; $$('[data-pcl]').forEach((s) => { if (s.value) pc[s.dataset.pcl] = s.value; }); S.learnPcne = pc;
    if (S.previewLearner) { ev.stopImmediatePropagation();
      const ans = ($('#learnAns').value || '').split(/\r?\n|[,，、]/).map((x) => x.trim().toLowerCase()).filter(Boolean), er = S.result.er || S.result, today = er.today || [];
      const found = today.filter((c) => (c.drugs || []).some((d) => ans.includes(String(d).toLowerCase())));
      S.result.learner_done = true; S.result.learner_cmp = { found, missed: today.filter((c) => !found.includes(c)), extra: [], today_total: today.length, reference_zh: '學員視角預覽：只比對成分英文名，不送出、不記錄' };
      renderResult(); return; }
  }
  if (t.dataset.case) { practiceLoad(t.dataset.case); return; }
  if (t.id === 'btnPreviewLearner') { S.previewLearner = !S.previewLearner; t.setAttribute('aria-pressed', String(S.previewLearner)); t.textContent = S.previewLearner ? '結束學員視角預覽' : '以學員視角預覽'; live(S.previewLearner ? '已開啟學員視角預覽：下一次分析先顯示作答畫面，作答不記錄' : '已結束學員視角預覽'); }
}, true);
{ const api0 = api; api = function (action, payload, retried) { if (action === 'learner_answer' && S.learnPcne) payload = Object.assign({}, payload, { pcne: S.learnPcne }); return api0(action, payload, retried); }; }
{ const ll0 = loadLearn; loadLearn = async function () {
    await ll0();
    const el = $('#learn .learn-grid') || $('#learn'); if (!el) return;
    const isT = S.me && (S.me.perm === 'teacher' || S.me.perm === 'admin');
    const grp = (t) => CASE_BANK_V125.filter((c) => c.tier === t).map((c) => `<li><button type="button" class="btn ghost" data-case="${esc(c.id)}">${esc(c.id)}｜${esc(c.title_zh)}</button></li>`).join('');
    el.insertAdjacentHTML('beforeend', `<section class="panel"><h2>練習案例（P0／P1 合成病歷 ${CASE_BANK_V125.length} 例）</h2><p class="muted">載入後化名以「測試」開頭，不計入看板與統計；分析後顯示參考答案與出處。</p>
      <details><summary>P0 當日（${CASE_BANK_V125.filter((c) => c.tier === 'P0').length} 例）</summary><ul class="case-bank">${grp('P0')}</ul></details>
      <details><summary>P1 72 小時內（${CASE_BANK_V125.filter((c) => c.tier === 'P1').length} 例）</summary><ul class="case-bank">${grp('P1')}</ul></details></section>`);
    if (isT) {
      el.insertAdjacentHTML('beforeend', `<section class="panel"><h2>學員視角預覽</h2><p class="muted">開啟後，下一次「病人評估」分析先顯示學員作答畫面；預覽作答不送出、不記錄。</p><div class="actions"><button type="button" class="btn" id="btnPreviewLearner" aria-pressed="${!!S.previewLearner}">${S.previewLearner ? '結束學員視角預覽' : '以學員視角預覽'}</button></div></section>`);
      const lis = $$('#learn [data-rate]'); if (lis.length) {
        const sel = document.createElement('label'); sel.className = 'field compact'; sel.innerHTML = '<span>依 EPA 篩選待評核</span><select id="epaFilter"><option value="">全部</option><option value="EPA4">EPA4 藥品不良反應評估</option><option value="EPA5">EPA5 住院病人用藥評估</option><option value="EPA6">EPA6 TDM 評估與建議</option></select>';
        const q = lis[0].closest('ul'); q.parentNode.insertBefore(sel, q);
        lis.forEach((b) => { const it = (S.teachQueue || [])[+b.dataset.rate] || {}; b.insertAdjacentHTML('beforeend', ` <span class="epa-tags">${esc((it.epa_tags || ['EPA5']).join('、'))}</span>`); });
        $('#epaFilter').addEventListener('change', (e) => { const v = e.target.value; lis.forEach((b) => { const it = (S.teachQueue || [])[+b.dataset.rate] || {}; b.closest('li').hidden = !!v && !(it.epa_tags || ['EPA5']).includes(v); }); });
      }
    }
  }; }

// v12.9 W-36／Z-05 f：測試化名結果下載（payload 與卡片；供本機同版重播比對）
window.anshinTestDump129 = () => (window.__anshinTest129 || []).slice();   // 僅存於記憶體，不寫入瀏覽器儲存（V100-W03）
window.anshinTestDownload129 = () => { const b = new Blob([JSON.stringify(window.anshinTestDump129(), null, 1)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'anshin_test_v129.json'; a.click(); };
// v12.9 W-21：待補資料按鈕 → 移至對應欄位；W-35：STOPPFrail 入口提示
document.addEventListener('click', (e) => { const b = e.target && e.target.closest ? e.target.closest('[data-goto]') : null; if (!b) return;
  const f = b.getAttribute('data-goto'); const el = f === 'lab_qtc' ? document.querySelector('[data-lab="qtc"]') : document.getElementById(f); if (!el) return;
  if (typeof setStep === 'function') { try { setStep(1); } catch (e2) {} }
  let d = el.closest('details'); while (d) { d.open = true; d = d.parentElement ? d.parentElement.closest('details') : null; }
  el.scrollIntoView({ block: 'center' }); try { el.focus({ preventScroll: true }); } catch (e3) {} });
document.addEventListener('change', (e) => { const t = e.target; if (!t || (t.id !== 'f_cfs' && t.id !== 'f_goal')) return;
  const cfs = parseInt(($('#f_cfs') || {}).value, 10), goal = ($('#f_goal') || {}).value, g1 = $('#sf_g1'); if (!g1) return;
  let n = document.getElementById('sfHint129'); const grid = g1.closest('.grid');
  const need = (cfs >= 7 || goal === 'comfort' || goal === 'palliative') && ['sf_g1', 'sf_g2', 'sf_g3'].some((id) => ($('#' + id) || {}).value === 'unknown');
  if (!need) { if (n) n.remove(); return; }
  if (!n && grid) { n = document.createElement('p'); n.id = 'sfHint129'; n.className = 'note'; n.setAttribute('role', 'status'); grid.parentNode.insertBefore(n, grid); }
  if (n) n.textContent = 'STOPPFrail 需再回答下列 3 題（三項皆「是」才適用；不以年齡或 CFS 單獨觸發）';
  if (t.id === 'f_cfs' || t.id === 'f_goal') g1.scrollIntoView({ block: 'center' }); });
