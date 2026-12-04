/* Imprimir y descargar en PDF la lista de pedidos (gerente y cliente). */
(function () {
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  function html(o) {
    var h = '<!doctype html><meta charset="utf-8"><title>' + esc(o.title) + '</title><style>' +
      '@page{margin:14mm}body{font:13px/1.45 Arial,Helvetica,sans-serif;color:#111;margin:0}h1{font-size:20px;margin:0}h2{font-size:14px;margin:0;color:#444;font-weight:normal}' +
      '.m{color:#666;font-size:11px;margin:2px 0 14px}.o{border-top:1px solid #bbb;padding:9px 0;break-inside:avoid}.r{display:flex;justify-content:space-between;gap:10px}' +
      '.c{font-weight:bold;font-size:14px}.s{color:#555}ul{margin:4px 0 4px 18px;padding:0}.t{text-align:right;font-weight:bold}.g{border-top:2px solid #111;margin-top:6px;padding-top:8px;font-size:15px}</style>' +
      '<h1>' + esc(o.shop) + '</h1><h2>' + esc(o.title) + '</h2><p class="m">' + esc(o.subtitle || "") + '</p>';
    (o.orders || []).forEach(function (p) {
      h += '<div class="o"><div class="r"><span class="c">' + esc(p.head) + '</span><span class="s">' + esc(p.date) + '</span></div>' +
        (p.status ? '<div class="s">' + esc(p.status) + '</div>' : '') + (p.who ? '<div>' + esc(p.who) + '</div>' : '') +
        '<ul>' + (p.lines || []).map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' +
        (p.note ? '<div class="s">' + esc(p.note) + '</div>' : '') + '<div class="t">Total: ' + esc(p.total) + '</div></div>';
    });
    if (!(o.orders || []).length) h += '<p>No hay pedidos para mostrar.</p>';
    if (o.grand) h += '<div class="r g"><span>' + esc(o.grandLabel || "Total general") + '</span><span>' + esc(o.grand) + '</span></div>';
    return h;
  }
  function print(o) {
    var f = document.createElement("iframe");
    f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    document.body.appendChild(f);
    var d = f.contentWindow.document; d.open(); d.write(html(o)); d.close();
    setTimeout(function () { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) {} setTimeout(function () { f.remove(); }, 3000); }, 300);
  }
  function loadLib(cb) {
    if (window.jspdf && window.jspdf.jsPDF) return cb();
    var s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
    s.onload = function () { cb(window.jspdf && window.jspdf.jsPDF ? null : new Error("x")); };
    s.onerror = function () { cb(new Error("x")); };
    document.head.appendChild(s);
  }
  // Las fuentes estándar del PDF no tienen todos los símbolos: se reemplazan los más comunes.
  var clean = function (s) { return String(s == null ? "" : s).replace(/[—–]/g, "-").replace(/[·•]/g, "-").replace(/×/g, "x").replace(/[^\u0000-ÿ]/g, ""); };
  function pdf(o, done) {
    loadLib(function (err) {
      if (err) { done && done(new Error("No se pudo cargar el generador de PDF (revisá tu conexión). Probá con Imprimir y elegí «Guardar como PDF».")); return; }
      try {
        var J = new window.jspdf.jsPDF({ unit: "mm", format: "a4" }), W = 210, M = 15, y = M, line = 5;
        var need = function (h) { if (y + h > 285) { J.addPage(); y = M; } };
        var txt = function (t, x, size, bold, color, align) { J.setFont("helvetica", bold ? "bold" : "normal"); J.setFontSize(size); J.setTextColor(color || 20); J.text(clean(t), x, y, align ? { align: align } : undefined); };
        txt(o.shop, M, 18, true); y += 7; txt(o.title, M, 12, false, 70); y += 5; if (o.subtitle) { txt(o.subtitle, M, 9, false, 120); y += 4; } y += 4;
        (o.orders || []).forEach(function (p) {
          var lines = [];
          (p.lines || []).forEach(function (l) { J.setFontSize(10); lines = lines.concat(J.splitTextToSize("- " + clean(l), W - 2 * M - 4)); });
          need(14 + lines.length * line + (p.note ? line : 0));
          J.setDrawColor(190); J.line(M, y, W - M, y); y += 5;
          txt(p.head, M, 12, true); txt(p.date, W - M, 9, false, 90, "right"); y += 5;
          if (p.status) { txt(p.status, M, 9, false, 90); y += 4.5; }
          if (p.who) { J.setFontSize(10); var wl = J.splitTextToSize(clean(p.who), W - 2 * M); wl.forEach(function (w) { need(line); txt(w, M, 10); y += line - 0.5; }); }
          lines.forEach(function (l) { need(line); txt(l, M + 3, 10); y += line; });
          if (p.note) { need(line); txt(p.note, M + 3, 9, false, 90); y += line; }
          need(8); txt("Total: " + p.total, W - M, 10.5, true, 20, "right"); y += 7;
        });
        if (!(o.orders || []).length) txt("No hay pedidos para mostrar.", M, 11);
        if (o.grand) { need(12); J.setDrawColor(20); J.setLineWidth(0.5); J.line(M, y, W - M, y); y += 6; txt(o.grandLabel || "Total general", M, 12, true); txt(o.grand, W - M, 12, true, 20, "right"); }
        var n = J.getNumberOfPages();
        for (var i = 1; i <= n; i++) { J.setPage(i); J.setFont("helvetica", "normal"); J.setFontSize(8); J.setTextColor(130); J.text("Página " + i + " de " + n, W / 2, 292, { align: "center" }); }
        J.save(o.filename || "pedidos.pdf");
        done && done(null);
      } catch (e) { done && done(new Error("No se pudo generar el PDF. Probá con Imprimir y elegí «Guardar como PDF».")); }
    });
  }
  window.VLReport = { print: print, pdf: pdf };
})();
