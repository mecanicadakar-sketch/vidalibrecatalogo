/* Ojo para ver/ocultar lo que se escribe en los campos de clave (todas las pantallas). */
(function () {
  var OPEN = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  var SHUT = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.9 10.9 0 0 1 12 19C5 19 1 12 1 12a18.5 18.5 0 0 1 5.06-5.94M9.9 4.24A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22"/><path d="M14.12 14.12A3 3 0 1 1 9.88 9.88"/></svg>';
  function enhance(i) {
    if (i.dataset.eye) return;
    i.dataset.eye = "1";
    var w = document.createElement("span");
    w.style.cssText = "position:relative;display:block;width:100%";
    i.parentNode.insertBefore(w, i); w.appendChild(i);
    i.style.paddingRight = "48px";
    var b = document.createElement("button");
    b.type = "button"; b.tabIndex = 0; b.setAttribute("aria-label", "Mostrar clave"); b.title = "Mostrar clave"; b.innerHTML = OPEN;
    b.style.cssText = "position:absolute;right:4px;top:50%;transform:translateY(-50%);width:40px;height:40px;border:0;background:transparent;color:inherit;opacity:.65;cursor:pointer;display:grid;place-items:center;border-radius:8px;padding:0";
    b.addEventListener("click", function () {
      var show = i.type === "password";
      i.type = show ? "text" : "password";
      b.innerHTML = show ? SHUT : OPEN; b.style.opacity = show ? "1" : ".65";
      var t = show ? "Ocultar clave" : "Mostrar clave"; b.setAttribute("aria-label", t); b.title = t;
      i.focus();
    });
    w.appendChild(b);
  }
  var queued = false;
  function scan() { queued = false; var l = document.querySelectorAll('input[type="password"]:not([data-eye])'); for (var k = 0; k < l.length; k++) enhance(l[k]); }
  function queue() { if (!queued) { queued = true; requestAnimationFrame(scan); } }
  new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState !== "loading") scan(); else document.addEventListener("DOMContentLoaded", scan);
})();
