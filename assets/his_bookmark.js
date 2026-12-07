/* 安心桃選｜MVAS 擷取書籤 v1.3.0（v11.14 H-01：住院診斷 ICD、指尖血糖、身高、同一病人號碼集連結；參照 CareTeam 擷取書籤 1.42.4 已於院內驗證之讀法）
 * 前版 v1.2.0（v11.3：A1 病人表頭（床號、性別、年齡、住院日數、體重）、A2 醫令表必要欄名各恰一次且全頁唯一、A4 72 小時內停用醫令；前版 v1.1.0 藍圖 v26.0 Y1＋v27.0 Z4；v1 擴充 LMPDATASUMMARYBYDOC 已於 2026-11-18 補核備）
 * 只讀：醫令清單（同 v0）＋檢驗彙整（生化、血液、藥物濃度三組）。檢驗以點選 MVAS 既有之組別按鈕載入，等同人工點選；不呼叫任何寫入功能。
 * 不讀病人姓名與病歷號。同一病人守衛：醫令按鈕與檢驗按鈕之呼叫參數須有相同之 ≥10 位數字（只在本機比對，不傳送），否則不擷取檢驗（fail-closed）。
 * 檢驗表結構（2026-11-23 院內頁面結構分析，不含數值）：第 1 列組別、第 2 列「簽收日」＋檢驗代碼；資料列由新到舊，簽收日為 11 位民國年月日時分。
 * 時間：以簽收日推算距今小時數【未經查證：簽收日＝檢體簽收時間，非採檢時間】。ANC 由 WBC×Neu% 推算（假設 WBC 單位 10³/µL【未經查證】），不合理範圍不推算。
 * v1.1.0 生命徵象（2026-11-23 院內頁面結構分析，不含數值）：TPR 為圖形繪製，資料以伺服器回傳之繪圖程式變數提供（SPValue 收縮壓、DPValue 舒張壓、PLValue 脈搏、TPValue 體溫、RSValue 呼吸），
 *   以「$」分隔 5 日（由舊到新，對應 #tb_VitalSign 之 yyy/MM/dd 日期列），日內以「,」分隔「分鐘數&數值」。擷取方式：點選 MVAS 既有「生命徵象」按鈕，暫時包覆 ReadSingleNodeData 讀取回傳之 JS 字串，讀畢即還原。
 *   PLValue＝脈搏、TPValue 以 0.1°C 為單位【未經查證：由數值範圍推定，待護理部確認】。只取 72 小時內；日期列數與資料段數不符時不擷取（fail-closed）。體重：v1.2.0 起由 TPR 表「體重 kg」列取最新值（見 readHeader）。
 * 本書籤一次擷取一位病人。 */
(function () {
  var REQ = ['序', '類別', '醫令', '劑量', '單位', '途徑', '頻率', '起日時', '迄日時'], TARGET = 'https://7110er.github.io', URL_ = TARGET + '/ANSHIN/#his', VER = '1.3.0';
  function txt(el) { return String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, ''); }
  function pd(s) { var m = /(\d{3,4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?:\s+(\d{1,2}):?(\d{2}))?/.exec(s || ''); if (!m) return null; var y = +m[1]; if (y < 1911) y += 1911; return new Date(y, +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)); }
  function sha256(str) {
    var u = unescape(encodeURIComponent(str)), n = u.length, i, j, K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    var L = ((n + 9 + 63) >> 6) << 6, b = new Uint8Array(L); for (i = 0; i < n; i++) b[i] = u.charCodeAt(i); b[n] = 0x80;
    var hi = Math.floor(n / 0x20000000), lo = (n * 8) >>> 0; for (i = 0; i < 4; i++) { b[L - 8 + i] = (hi >>> (24 - 8 * i)) & 255; b[L - 4 + i] = (lo >>> (24 - 8 * i)) & 255; }
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19], W = new Array(64);
    for (var o = 0; o < L; o += 64) {
      for (i = 0; i < 16; i++) W[i] = (b[o + 4 * i] << 24) | (b[o + 4 * i + 1] << 16) | (b[o + 4 * i + 2] << 8) | b[o + 4 * i + 3];
      for (i = 16; i < 64; i++) { var x = W[i - 15], y = W[i - 2]; W[i] = (W[i - 16] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + W[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0; }
      var a = H[0], c = H[1], d = H[2], e = H[3], f = H[4], g = H[5], h = H[6], k = H[7];
      for (i = 0; i < 64; i++) { var t1 = (k + (((f >>> 6) | (f << 26)) ^ ((f >>> 11) | (f << 21)) ^ ((f >>> 25) | (f << 7))) + ((f & g) ^ (~f & h)) + K[i] + W[i]) | 0,
          t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & c) ^ (a & d) ^ (c & d))) | 0; k = h; h = g; g = f; f = (e + t1) | 0; e = d; d = c; c = a; a = (t1 + t2) | 0; }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + c) | 0; H[2] = (H[2] + d) | 0; H[3] = (H[3] + e) | 0; H[4] = (H[4] + f) | 0; H[5] = (H[5] + g) | 0; H[6] = (H[6] + h) | 0; H[7] = (H[7] + k) | 0; }
    var s = ''; for (j = 0; j < 8; j++) s += ('00000000' + (H[j] >>> 0).toString(16)).slice(-8); return s;
  }
  // v1.3.0 自備 JSON 序列化（取自 CareTeam 擷取書籤 1.42.1）：輸出與標準 JSON.stringify 對純資料逐字相同，不受頁面改寫 toJSON 影響
  function qs(s) {
    var r = '"';
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c === 34) r += '\\"'; else if (c === 92) r += '\\\\';
      else if (c === 8) r += '\\b'; else if (c === 12) r += '\\f'; else if (c === 10) r += '\\n'; else if (c === 13) r += '\\r'; else if (c === 9) r += '\\t';
      else if (c < 32) r += '\\u' + ('000' + c.toString(16)).slice(-4);
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length && s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF) { r += s.charAt(i) + s.charAt(i + 1); i++; }
      else if (c >= 0xD800 && c <= 0xDFFF) r += '\\u' + c.toString(16);
      else r += s.charAt(i);
    }
    return r + '"';
  }
  function sj(v) {
    if (v === null) return 'null';
    var t = typeof v;
    if (t === 'string') return qs(v);
    if (t === 'number') return isFinite(v) ? String(v) : 'null';
    if (t === 'boolean') return v ? 'true' : 'false';
    if (Object.prototype.toString.call(v) === '[object Array]') { var a = []; for (var i = 0; i < v.length; i++) { var x = v[i]; a.push(x === undefined || typeof x === 'function' ? 'null' : sj(x)); } return '[' + a.join(',') + ']'; }
    if (t === 'object') { var ks = Object.keys(v), o = []; for (var j = 0; j < ks.length; j++) { var y = v[ks[j]]; if (y === undefined || typeof y === 'function') continue; o.push(qs(ks[j]) + ':' + sj(y)); } return '{' + o.join(',') + '}'; }
    return 'null';
  }
  var GROUPS = ['生化', '血液', '藥物濃度'], MAXH = 24 * 31;
  function ocArgs(el) { var s = el.getAttribute('onclick') || '', a = [], m, re = /'([^']*)'/g; while ((m = re.exec(s))) a.push(m[1]); return a; }
  function longNums(el) { return ocArgs(el).filter(function (x) { return /^\d{10,}$/.test(x); }); }
  function rocTime(s) { if (!/^\d{11}$/.test(s)) return null; var y = +s.slice(0, 3) + 1911, mo = +s.slice(3, 5), d = +s.slice(5, 7), h = +s.slice(7, 9), mi = +s.slice(9, 11);
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null; return new Date(y, mo - 1, d, h, mi); }
  function labTables() { var out = [], ts = document.getElementsByTagName('table');
    for (var i = 0; i < ts.length; i++) { var t = ts[i]; if (t.rows.length < 3 || !t.rows[1]) continue; var h = t.rows[1].cells; if (!h.length || txt(h[0]) !== '簽收日') continue; out.push(t); } return out; }
  function sig(t) { var h = t.rows[1].cells, s = []; for (var i = 1; i < h.length; i++) s.push(txt(h[i])); return s.join('|'); }
  function parseLab(t, now, acc, stat) { var h = t.rows[1].cells, codes = [], seen = {};
    for (var i = 1; i < h.length; i++) { var c = txt(h[i]); codes.push(/^[A-Za-z][A-Za-z0-9 .\-\/%#+()]{0,24}$/.test(c) && !seen[c] && !acc[c] ? c : null); if (c) seen[c] = 1; }
    for (var r = 2; r < t.rows.length; r++) { var cells = t.rows[r].cells; if (cells.length !== h.length) continue; var tm = rocTime(txt(cells[0]).replace(/\s+/g, '')); if (!tm) { stat.bad_time++; continue; }   // 畫面上日期與時分換行顯示（yyyMMdd⏎HHmm）；v1.1.0 修正：v1.0.0 此守衛被註解吞沒
      var ha = Math.round((now.getTime() - tm.getTime()) / 3.6e5) / 10; if (ha < -0.5) { stat.future++; continue; } if (ha > MAXH) continue; if (ha < 0) ha = 0;
      var row = {};
      for (var j = 1; j < cells.length; j++) { var code = codes[j - 1]; if (!code) continue; var v = txt(cells[j]); if (!v) continue;
        if (!/^-?\d+(\.\d+)?$/.test(v)) { stat.non_numeric++; continue; }
        (acc[code] || (acc[code] = [])).push({ value: v, h_ago: ha }); row[code] = +v; }
      if (row.WBC != null && row.Neu != null && row.WBC > 0.05 && row.WBC < 200 && row.Neu >= 0 && row.Neu <= 100) {
        var anc = Math.round(row.WBC * 1000 * row.Neu / 100); (acc.ANC || (acc.ANC = [])).push({ value: String(anc), h_ago: ha, derived: 'WBC×Neu%' }); (acc.ANC_per_ul || (acc.ANC_per_ul = [])).push({ value: String(anc), h_ago: ha, derived: 'WBC×Neu%' }); } } }
  var FIND_ERR = null;
  function findTable() {
    var ts = document.getElementsByTagName('table'), found = [];
    for (var t = 0; t < ts.length; t++) { var rows = ts[t].rows;
      for (var r = 0; r < Math.min(rows.length, 5); r++) { var cells = rows[r].cells, hdr = [];
        for (var c = 0; c < cells.length; c++) hdr.push(txt(cells[c]));
        var idx = {}, ok = true; for (var q = 0; q < REQ.length; q++) { var p = hdr.indexOf(REQ[q]); if (p < 0 || hdr.indexOf(REQ[q], p + 1) >= 0) { ok = false; break; } idx[REQ[q]] = p; }
        // v1.2.0 A2：九個必要欄名各恰出現一次（院內醫令表另有執行日時、狀態、磨、即、抗、化等欄，2026-11-25 結構分析：共 15 欄）；且全頁只能有一個此類表格
        if (ok) { found.push({ table: ts[t], hr: r, idx: idx, ncol: hdr.length }); break; } } }
    if (found.length !== 1) { FIND_ERR = found.length ? '頁面有 ' + found.length + ' 個醫令表（無法確認哪一個屬本病人），已停止' : null; return null; }
    return found[0];
  }
  // v1.2.0 A1：病人表頭人口學（2026-11-25 院內頁面結構分析，只讀標籤與版面、不含數值）：
  //   病人列 .td_Patient_value 第一格「床號 姓名(性別)」→ 只以正規式取床號與性別，姓名不讀；另一格「出生日(NN歲)」→ 只取歲數，出生日不讀。
  //   TPR 表 td.td_TPR_T「住院日數」「體重 kg」列：取最右（最新日）非空格；體重格為「HH:MM  數值」取數值。診斷頁未顯示 ICD 碼，本版不擷取診斷碼。
  //   每欄須恰有一個合法值；多重或不合法 → 留空並註記（fail-closed）。
  function readHeader() {
    var out = {}, amb = [], one = function (k, arr) { var u = arr.filter(function (x, i) { return x != null && arr.indexOf(x) === i; }); if (u.length === 1) out[k] = u[0]; else if (u.length > 1) amb.push(k); };
    var pv = [].slice.call(document.querySelectorAll('.td_Patient_value')).filter(function (e) { return !e.children.length; }).map(txt);
    var bed = [], sex = [], age = [];
    pv.forEach(function (t) { var m = /^(\d{1,2}[A-Z]{1,2})\s+(\d{1,3})\b/.exec(t); if (m) { bed.push(m[1] + '-' + m[2]); var sx = /[(（](男|女)[)）]\s*$/.exec(t); if (sx) sex.push(sx[1] === '男' ? 'M' : 'F'); }
      var a = /[(（](\d{1,3})\s*歲[)）]\s*$/.exec(t); if (a && +a[1] >= 18 && +a[1] <= 120) age.push(a[1]); });
    one('bed', bed); one('sex', sex); one('age', age);
    var rowLast = function (re) { var r = [].slice.call(document.querySelectorAll('td.td_TPR_T')).filter(function (e) { return re.test(txt(e)); }); if (r.length !== 1) return r.length ? undefined : null;
      var cs = [].slice.call(r[0].parentNode.cells).slice(1).map(txt).filter(Boolean); return cs.length ? cs[cs.length - 1] : null; };
    var ad = rowLast(/^住院日數$/); if (ad === undefined) amb.push('adm_days'); else if (ad != null && /^\d{1,3}$/.test(ad) && +ad >= 1 && +ad <= 365) out.adm_days = String(+ad);
    var wt = rowLast(/^體重(\s*kg)?$/i); if (wt === undefined) amb.push('weight_kg'); else if (wt != null) { var w = /(\d{2,3}(?:\.\d+)?)\s*$/.exec(wt); if (w && +w[1] >= 20 && +w[1] <= 300) out.weight_kg = w[1]; }
    var ht = rowLast(/^身高(\s*cm)?$/i); if (ht === undefined) amb.push('height_cm'); else if (ht != null) { var hh = /(\d{2,3}(?:\.\d+)?)\s*$/.exec(ht); if (hh && +hh[1] >= 100 && +hh[1] <= 230) out.height_cm = hh[1]; }   // v1.3.0
    return { v: out, ambiguous: amb, found: Object.keys(out) };
  }
  function panel(html) { var d = document.getElementById('anshin-cap'); if (!d) { d = document.createElement('div'); d.id = 'anshin-cap';
      d.style.cssText = 'position:fixed;right:12px;top:12px;z-index:2147483647;background:#fff;border:2px solid #2f6f8f;padding:12px;max-width:420px;font:15px sans-serif;color:#111;box-shadow:0 2px 8px rgba(0,0,0,.3)'; document.body.appendChild(d); }
    d.innerHTML = html + '<div style="margin-top:8px"><button type="button" id="anshin-cap-x" style="min-height:44px;padding:6px 14px">關閉</button></div>';
    document.getElementById('anshin-cap-x').onclick = function () { d.parentNode.removeChild(d); }; return d; }
  var f = findTable();
  if (!f) { panel('<b>安心桃選擷取 ' + VER + '</b><br>' + (FIND_ERR || '找不到醫令清單表格（表頭須含：' + REQ.join('、') + '）') + '。請先開啟病人之「住院醫囑」頁再按書籤；MVAS 格式若已變更請改用人工貼上。'); return; }
  var now = new Date(), orders = [], stopped = [], skipped = 0, rows = f.table.rows;
  for (var r = f.hr + 1; r < rows.length; r++) { var cells = rows[r].cells; if (cells.length !== f.ncol) continue;
    var v = []; for (var c = 0; c < cells.length; c++) v.push(txt(cells[c]));
    if (!v[f.idx['醫令']]) continue;
    var end = pd(v[f.idx['迄日時']]), st = pd(v[f.idx['起日時']]), kind = v[f.idx['類別']];
    if (end && end.getTime() < now.getTime()) { skipped++; if (now.getTime() - end.getTime() <= 72 * 3600e3 && !/臨/.test(kind)) stopped.push({ raw: v.join('\t'), ended_h_ago: Math.round((now.getTime() - end.getTime()) / 3.6e5) / 10 }); continue; }   // v1.2.0 A4：72 小時內停用之長期醫令
    if (/臨/.test(kind) && st && now.getTime() - st.getTime() > 36 * 3600e3) { skipped++; continue; }
    orders.push({ raw: v.join('\t') }); }
  if (!orders.length) { panel('<b>安心桃選擷取 ' + VER + '</b><br>表格內沒有有效醫令（已排除 ' + skipped + ' 行過期／逾 36 小時之臨時醫令）。'); return; }
  var dxMsg = '未擷取診斷碼', bsMsg = '未擷取指尖血糖', dx = null, poct = [], labMsg = '未擷取檢驗', vsMsg = '未擷取生命徵象', vitals = null, vsStat = null, labs = [], stat = { bad_time: 0, future: 0, non_numeric: 0 };
  var ordBtn = null, lmp = {};
  function scanBtns() { var all = document.querySelectorAll('[onclick]'); lmp = {};
    for (var q = 0; q < all.length; q++) { var oc = all[q].getAttribute('onclick') || '';
      if (/^\s*LoadPatientOrderListData\(/.test(oc) && !ordBtn) ordBtn = all[q];
      if (/^\s*LoadPatientLMPDataSummaryByDoc\(/.test(oc)) { var lb = txt(all[q]); if ((GROUPS.indexOf(lb) >= 0 || lb === 'Lab') && !lmp[lb]) lmp[lb] = all[q]; } } }
  scanBtns();
  function finish() {
    var hd = readHeader(), hv = hd.v, pt0 = { bed: hv.bed ? hv.bed.replace('-', '') : '', unit: hv.bed ? hv.bed.split('-')[0] : '', orders: orders, labs: labs, stopped_orders: stopped };
    if (hv.age) pt0.age = +hv.age; if (hv.sex) pt0.sex = hv.sex; if (hv.weight_kg) pt0.weight_kg = +hv.weight_kg; if (hv.adm_days) pt0.admission_day = +hv.adm_days; if (hv.height_cm) pt0.height_cm = +hv.height_cm;
    if (dx && dx.codes.length) pt0.icd = dx.codes; if (poct.length) pt0.poct_glucose = poct;   // v1.3.0
    var patients = [pt0]; if (vitals) patients[0].vitals = vitals.v;
    var demoMsg = '表頭：' + (hd.found.length ? hd.found.map(function (k) { return { age: '年齡', sex: '性別', bed: '床號', adm_days: '住院日', weight_kg: '體重', height_cm: '身高' }[k] || k; }).join('、') : '未擷取') + (hd.ambiguous.length ? '（不一致而留空：' + hd.ambiguous.join('、') + '）' : '');
    var pkt = { schema: 'his_exchange_v2', source: 'MVAS', extractor_version: VER, captured_at: now.toISOString(), patients: patients, lab_capture: { groups: GROUPS, stat: stat, time_basis: 'MVAS 簽收日' }, vital_capture: vitals ? vitals.stat : (vsStat || { status: 'not_captured' }), dx_capture: dx ? { n: dx.codes.length, basis_zh: 'MVAS 住院診斷頁 ICD-10 碼（只取碼，不取醫師姓名）' } : { status: 'not_captured', reason: dxMsg }, poct_capture: { n: poct.length, window_h: 72, basis_zh: 'MVAS 血糖值頁（日期列＋數值列）' }, demographics: { found: hd.found, ambiguous: hd.ambiguous, basis_zh: 'MVAS 病人列（床號、性別、歲數）與 TPR 表（住院日數、體重）；不讀識別欄位；診斷碼未擷取（v1.2.0）' },
                integrity: { sha256: sha256(sj(patients)), n_patients: 1, n_orders: orders.length } };
  var code = 'ANSHIN1:' + btoa(unescape(encodeURIComponent(sj(pkt))));
  var d = panel('<b>安心桃選擷取 ' + VER + '</b><br>已讀取 ' + orders.length + ' 行醫令（排除 ' + skipped + ' 行）；' + labMsg + '；' + vsMsg + '；' + demoMsg + '；' + dxMsg + '；' + bsMsg + '；72 小時內停用 ' + stopped.length + ' 筆。正在送到安心桃選分頁…<div id="anshin-cap-st"></div>' +
    '<details style="margin-top:6px"><summary>改用交換碼</summary><textarea id="anshin-cap-code" rows="3" style="width:100%" readonly>' + code + '</textarea><button type="button" id="anshin-cap-copy" style="min-height:44px">複製交換碼</button></details>');
  document.getElementById('anshin-cap-copy').onclick = function () { var t = document.getElementById('anshin-cap-code'); t.select(); try { document.execCommand('copy'); this.textContent = '已複製'; } catch (e) { this.textContent = '請手動複製'; } };
  var w = window.open(URL_, 'anshin_main'), tries = 0, acked = false;
  window.addEventListener('message', function (e) { if (e.origin !== TARGET || !e.data || e.data.type !== 'anshin_his_ack') return; acked = true;
    var s = document.getElementById('anshin-cap-st'); if (s) s.innerHTML = e.data.ok ? '已送達安心桃選（' + e.data.n + ' 位）。' : '安心桃選回覆：' + (e.data.error || '未接受'); });
  var timer = setInterval(function () { tries++; if (acked || tries > 240) { clearInterval(timer); if (!acked) { var s = document.getElementById('anshin-cap-st'); if (s) s.innerHTML = '安心桃選未回覆（請確認已登入），可改用交換碼。'; } return; }
    try { w.postMessage({ type: 'anshin_his_v1', packet: pkt }, TARGET); } catch (e) {} }, 500);
  }
  // 同一病人守衛：醫令按鈕與每一個檢驗按鈕之呼叫參數須共享 ≥10 位數字（只在本機比對）
  var LINK = ['LoadPatientLMPDataSummaryByDoc', 'LoadPatientHistoryData', 'LoadPatientVitalSigns', 'LoadPatientBloodSugar', 'LoadPatientDiagnosisData', 'LoadPatientNursingCareRecord', 'LoadPatientConsult'], ANCHOR = null;
  function fnName(e) { var m = /^\s*(\w+)\s*\(/.exec(e.getAttribute('onclick') || ''); return m ? m[1] : ''; }
  // v1.3.0 號碼集：醫令鈕號碼＋「同時帶醫令鈕號碼」之病人列載入鈕上的其他號碼（只連結一層）。
  // 判定：按鈕號碼與醫令鈕號碼相交（同 v1.2.0），或按鈕所有號碼皆在號碼集內（避免經共用代碼串到他人按鈕；Z4-08）
  function anchor() { if (ANCHOR) return ANCHOR; var base = ordBtn ? longNums(ordBtn) : [], set = base.slice();
    [].slice.call(document.querySelectorAll('[onclick]')).forEach(function (e) { if (LINK.indexOf(fnName(e)) < 0) return; var a = longNums(e); if (a.some(function (x) { return base.indexOf(x) >= 0; })) a.forEach(function (x) { if (set.indexOf(x) < 0) set.push(x); }); });
    ANCHOR = { base: base, set: set }; return ANCHOR; }
  function samePt(b) { if (!ordBtn || !b) return false; var A = anchor(), a = longNums(b); if (!a.length) return false; return a.some(function (x) { return A.base.indexOf(x) >= 0; }) || a.every(function (x) { return A.set.indexOf(x) >= 0; }); }   // v1.3.0（只在本機比對，不傳送）
  var same = false;
  if (!ordBtn || !lmp.Lab || !samePt(lmp.Lab)) { labMsg = '未擷取檢驗（' + (!ordBtn || !lmp.Lab ? '頁面無檢驗按鈕' : '無法確認醫令與檢驗屬同一病人') + '）'; captureVitals(afterVitals); return; }
  panel('<b>安心桃選擷取 ' + VER + '</b><br>已讀取 ' + orders.length + ' 行醫令；正在讀取檢驗（' + GROUPS.join('、') + '）…');
  var acc = {}, gi = 0;
  function openLab(cb) { if (GROUPS.some(function (g) { return lmp[g]; })) { cb(); return; }
    try { lmp.Lab.click(); } catch (e) { cb(); return; }
    var n = 0, t = setInterval(function () { n++; scanBtns(); if (GROUPS.some(function (g) { return lmp[g]; }) || n > 40) { clearInterval(t); cb(); } }, 200); }
  function nextGroup() {
    if (gi >= GROUPS.length) {
      Object.keys(acc).forEach(function (k) { var s = acc[k].sort(function (x, y) { return x.h_ago - y.h_ago; }); labs.push({ item: k, value: s[0].value, h_ago: s[0].h_ago, series: s.map(function (x) { return { value: x.value, h_ago: x.h_ago }; }), derived: s[0].derived || null }); });
      labMsg = labs.length ? '檢驗 ' + labs.length + ' 項（' + (stat.non_numeric ? '略過非數值 ' + stat.non_numeric + ' 格；' : '') + '時間依簽收日）' : '檢驗無資料';
      captureVitals(afterVitals); return; }
    var g = GROUPS[gi++], btn = lmp[g]; if (!btn) { nextGroup(); return; }
    if (!samePt(btn)) { stat.guard_skip = (stat.guard_skip || 0) + 1; nextGroup(); return; }
    same = true;
    var before = {}; labTables().forEach(function (t) { before[sig(t)] = 1; });
    try { btn.click(); } catch (e) { nextGroup(); return; }
    var tries = 0, w = setInterval(function () { tries++; var got = labTables().filter(function (t) { return !before[sig(t)]; });
      if (!got.length && tries >= 10) got = labTables().filter(function (t) { return t.rows[0] && txt(t.rows[0].cells[0]) === g; });   // 同組重新載入時表頭相同
      if (got.length || tries > 40) { clearInterval(w); got.forEach(function (t) { parseLab(t, now, acc, stat); }); nextGroup(); } }, 200);
  }
  // v1.1.0 生命徵象：點選既有按鈕＋暫時包覆 ReadSingleNodeData（讀畢即還原），同一病人守衛同檢驗
  function vsVar(js, n) { var m = new RegExp('\\b' + n + "\\s*=\\s*'([^']*)'").exec(js); return m ? m[1] : null; }
  function parseVitals(js, labels, now) {
    // 常數置於函式內：無檢驗按鈕之提早返回路徑亦會呼叫（var 宣告提升但未賦值）
    var VSMAXH = 72, VSDEF = { sbp: ['SPValue', 40, 300], hr: ['PLValue', 20, 250], temp: ['TPValue', 30, 45] };
    var st = { status: 'ok', days: labels.length, out_of_range: 0, bad_time: 0, future: 0, basis: 'MVAS TPR 繪圖資料（日期列＋分鐘）' }, v = {};
    Object.keys(VSDEF).forEach(function (k) { var d = VSDEF[k], raw = vsVar(js, d[0]); v[k] = [];
      if (raw == null) { st['missing_' + k] = true; return; }
      var seg = raw.split('$'); if (seg.length !== labels.length) { st.status = 'segment_mismatch'; return; }
      seg.forEach(function (sg, i) { var day = labels[i]; sg.split(',').forEach(function (pr) { if (!pr) return; var a = pr.split('&'), mi = +a[0], x = Number(a[1]);
        if (!(mi >= 0 && mi < 1440) || !day) { st.bad_time++; return; } if (a[1] === '' || a[1] == null || isNaN(x)) return;
        if (k === 'temp' && x > 100) x = Math.round(x) / 10;
        if (x < d[1] || x > d[2]) { st.out_of_range++; return; }
        var t = new Date(day.getTime() + mi * 60000), ha = Math.round((now.getTime() - t.getTime()) / 3.6e5) / 10;
        if (ha < -0.5) { st.future++; return; } if (ha > VSMAXH) return; if (ha < 0) ha = 0; v[k].push({ value: x, h_ago: ha }); }); });
      v[k].sort(function (p, q) { return p.h_ago - q.h_ago; }); });
    return { v: st.status === 'ok' ? v : null, stat: st }; }
  function vsLabels() { var tb = document.getElementById('tb_VitalSign'), out = []; if (!tb) return out; var all = tb.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) { var e = all[i]; if (e.children.length) continue; var m = /^(\d{3})\/(\d{2})\/(\d{2})$/.exec(txt(e)); if (m) out.push(new Date(+m[1] + 1911, +m[2] - 1, +m[3])); } return out; }
  function captureVitals(cb) {
    var vb = null, all = document.querySelectorAll('[onclick]');
    for (var q = 0; q < all.length; q++) if (/^\s*LoadPatientVitalSigns\(/.test(all[q].getAttribute('onclick') || '')) { vb = all[q]; break; }
    if (!vb) { vsMsg = '未擷取生命徵象（頁面無生命徵象按鈕）'; cb(); return; }
    if (!samePt(vb)) { vsMsg = '未擷取生命徵象（無法確認醫令與生命徵象屬同一病人）'; cb(); return; }
    var orig = window.ReadSingleNodeData; if (typeof orig !== 'function') { vsMsg = '未擷取生命徵象（MVAS 格式已變更）'; cb(); return; }
    var got = null, done = false;
    window.ReadSingleNodeData = function () { var r = orig.apply(this, arguments); try { if (arguments[1] === 'JS' && /\bSPValue\s*=/.test(String(r))) got = String(r); } catch (e) {} return r; };
    function end(msg) { if (done) return; done = true; window.ReadSingleNodeData = orig; if (msg) vsMsg = msg; cb(); }
    try { vb.click(); } catch (e) { end('未擷取生命徵象（按鈕無法點選）'); return; }
    var n = 0, t = setInterval(function () { n++;
      if (got && n >= 3) { var lb = vsLabels(); if (lb.length || n > 50) { clearInterval(t); window.ReadSingleNodeData = orig;
        var r = parseVitals(got, lb, now); vitals = r.v ? r : null; vsStat = r.stat;
        end(r.v ? '生命徵象 72 小時內 SBP ' + r.v.sbp.length + '、脈搏 ' + r.v.hr.length + '、體溫 ' + r.v.temp.length + ' 筆' : '未擷取生命徵象（' + (r.stat.status === 'segment_mismatch' ? '日期列與資料段數不符' : '資料格式不符') + '）'); } return; }
      if (n > 50) { clearInterval(t); end('未擷取生命徵象（逾時）'); } }, 200); }
  // v1.3.0（v11.14 H-01）：住院診斷 ICD 碼與指尖血糖。只點 MVAS 既有載入鈕；同一病人以號碼集比對；畫面不符即不擷取（fail-closed）
  function btnOf(fn) { var all = document.querySelectorAll('[onclick]'); for (var q = 0; q < all.length; q++) if (fnName(all[q]) === fn) return all[q]; return null; }
  function waitUntil(pred, ms, cb) { var n = 0, iv = setInterval(function () { var r = null; try { r = pred(); } catch (e) { r = null; } if (r || ++n > ms / 200) { clearInterval(iv); cb(r || null); } }, 200); }   // 以輪詢次數計時（每 200 ms 一次）
  function afterVitals() { captureDx(function () { captureBS(finish); }); }
  function captureDx(cb) {
    var ICD_RE = /^[A-TV-Z]\d{2}(\.?[0-9A-Z]{1,4})?$/;   // 置於函式內：無檢驗按鈕之提早返回路徑亦會呼叫（var 提升但未賦值）
    var b = btnOf('LoadPatientDiagnosisData');
    if (!b) { dxMsg = '未擷取診斷碼（頁面無住院診斷按鈕）'; cb(); return; }
    if (!samePt(b)) { dxMsg = '未擷取診斷碼（無法確認屬同一病人）'; cb(); return; }
    var before = [].slice.call(document.getElementsByTagName('td'));
    try { b.click(); } catch (e) { dxMsg = '未擷取診斷碼（按鈕無法點選）'; cb(); return; }
    var fresh = function () { return [].slice.call(document.getElementsByTagName('td')).filter(function (c) { return before.indexOf(c) < 0 && !c.children.length && ICD_RE.test(txt(c).replace(/\s+/g, '')); }); };
    var last = -1, stable = 0;   // 清單分批出現：連續 3 次輪詢（約 0.6 秒）數量不變才讀取
    waitUntil(function () { var n = fresh().length; if (n && n === last) stable++; else stable = 0; last = n; return stable >= 2 ? 1 : null; }, 7000, function (ok) {
      if (!ok) { dxMsg = '未擷取診斷碼（住院診斷頁未出現 ICD 碼或載入逾時）'; cb(); return; }
      var codes = []; fresh().forEach(function (c) { var t = txt(c).replace(/\s+/g, '').toUpperCase(); if (t.length > 3 && t.charAt(3) !== '.') t = t.slice(0, 3) + '.' + t.slice(3); if (codes.indexOf(t) < 0) codes.push(t); });
      dx = { codes: codes.slice(0, 30) }; dxMsg = '診斷碼 ' + dx.codes.length + ' 個'; cb();
    });
  }
  function captureBS(cb) {
    var b = btnOf('LoadPatientBloodSugar');
    if (!b) { bsMsg = '未擷取指尖血糖（頁面無血糖值按鈕）'; cb(); return; }
    if (!samePt(b)) { bsMsg = '未擷取指尖血糖（無法確認屬同一病人）'; cb(); return; }
    var rowOf = function (lab) { return [].slice.call(document.getElementsByTagName('tr')).filter(function (r) { return r.cells.length > 1 && txt(r.cells[0]).replace(/\s+/g, '') === lab; }); };
    var pre = rowOf('血糖值');
    try { b.click(); } catch (e) { bsMsg = '未擷取指尖血糖（按鈕無法點選）'; cb(); return; }
    waitUntil(function () { var r = rowOf('血糖值').filter(function (x) { return pre.indexOf(x) < 0; }); return r.length === 1 ? r[0] : null; }, 7000, function (vr) {
      if (!vr) { bsMsg = '未擷取指尖血糖（無資料、載入逾時或畫面不只一張血糖表）'; cb(); return; }
      var dr = rowOf('日期').filter(function (r) { return r.cells.length === vr.cells.length && r.parentNode === vr.parentNode; });
      if (dr.length !== 1) { bsMsg = '未擷取指尖血糖（日期列與數值列不對應）'; cb(); return; }
      var n = 0, bad = 0;
      for (var i = 1; i < vr.cells.length; i++) {
        var d = pd(txt(dr[0].cells[i])); if (!d) { bad++; continue; }
        var s = txt(vr.cells[i]); if (!/\d/.test(s)) continue;
        // 格內「時:分」與數值須一一對應（依出現順序配對）；數量不符或無時間 → 該格不擷取（無法定位 72 小時時窗，fail-closed）
        var tms = s.match(/\d{1,2}:\d{2}/g) || [], vals = s.replace(/\d{1,2}:\d{2}/g, ' ').match(/\d{2,4}/g) || [];
        if (!tms.length || tms.length !== vals.length) { bad++; continue; }
        for (var k = 0; k < tms.length; k++) { var hm = tms[k].split(':'), t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), +hm[0], +hm[1]), v = +vals[k], ha = Math.round((now.getTime() - t.getTime()) / 3.6e5) / 10;
          if (+hm[0] > 23 || +hm[1] > 59 || v < 10 || v > 1000 || ha < -0.5) { bad++; continue; } if (ha <= 72) { poct.push({ value: v, h_ago: ha < 0 ? 0 : ha }); n++; } }
      }
      poct.sort(function (x, y) { return x.h_ago - y.h_ago; });
      bsMsg = '指尖血糖 72 小時內 ' + n + ' 筆' + (bad ? '（略過 ' + bad + ' 格）' : ''); cb();
    });
  }
  openLab(nextGroup);
})();
