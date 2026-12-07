/* 安心桃選擷取書籤安裝頁（v11.14 H-01）：以 assets/his_bookmark.js 為範本產生 javascript: 書籤；版本由範本內 VER 讀出 */
(function () {
  var box = document.getElementById('links');
  fetch('assets/his_bookmark.js', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('讀取範本失敗'); return r.text(); }).then(function (src) {
    var m = /VER = '([0-9.]+)'/.exec(src), ver = m ? m[1] : '?';
    var code = src.replace(/^\/\*[\s\S]*?\*\/\s*/, '');
    box.textContent = '';
    var a = document.createElement('a'); a.className = 'btn'; a.textContent = '安心桃選擷取 ' + ver; a.href = 'javascript:' + encodeURIComponent(code);
    a.addEventListener('click', function (e) { e.preventDefault(); var p = document.createElement('p'); p.className = 'alert'; p.setAttribute('role', 'alert'); p.textContent = '請把按鈕拖曳到書籤列，不要直接點。'; box.appendChild(p); setTimeout(function () { if (p.parentNode) p.parentNode.removeChild(p); }, 4000); });
    box.appendChild(a);
    document.getElementById('ver').textContent = '書籤版本 ' + ver + '；送往 https://7110er.github.io/ANSHIN/#his。';
  }).catch(function (e) { box.textContent = '無法產生書籤：' + e.message; });
})();
