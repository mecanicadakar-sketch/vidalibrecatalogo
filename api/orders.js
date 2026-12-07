// POST /api/orders {slug, password, action:"list"|"status", ...}: pedidos y clientes de un comercio.
const crypto = require("crypto");
const { redis, parse, verifyAuth, shopKey, hashPw, encText, decText, newCustCode, PLANS, planOf, sendError, slugOf, returnStock, reserveStock, prodKey, custKey, custIdx, ordKey, seqKey, ordersSet, custsSet, pad, codeNum } = require("./_lib");

const STATUS = ["nuevo", "preparando", "entregado", "cancelado"];
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const norm = (s) => String(s || "").replace(/[^0-9a-z]/gi, "").toLowerCase();
const pubStaff = (x) => ({ id: x.id, name: x.name, tel: x.tel || "", user: x.user, perms: x.perms || {}, active: x.active !== false, canView: !!x.pwEnc, created: x.created, commission: Number(x.commission) || 0 });
const pct = (v) => { const t = String(v == null ? "" : v).replace(",", ".").trim(); if (!t) return 0; const n = Number(t); return isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null; };
const mapUrl = (s) => (/^https?:\/\//i.test(clean(s, 400)) ? clean(s, 400) : "");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const slug = slugOf(b.slug);
  try {
    const auth = await verifyAuth(slug, b.password);
    if (!auth) return res.status(401).json({ error: "Negocio o clave incorrectos." });
    const shop = auth.shop, staff = auth.staff, isMgr = !staff;
    const can = (p) => isMgr || !!(staff.perms && staff.perms[p]);
    const mine = (o) => isMgr || (!!o && o.seller === staff.id);
    const deny = () => res.status(403).json({ error: "Tu usuario no tiene permiso para esto." });
    // Solo el gerente: clientes, claves, eliminar pedidos y administrar al personal.
    if (!isMgr && ["newcust", "editcust", "delcust", "showpin", "resetpin", "invoiced", "delorder", "stafflist", "staffadd", "staffedit", "staffreset", "staffshow", "staffdel"].indexOf(b.action) >= 0) return deny();

    if (b.action === "mypw") { // el personal cambia su propia clave
      if (isMgr) return res.status(400).json({ error: "El gerente cambia su clave desde Catálogo → Mi negocio." });
      const np = String(b.newPassword || "");
      if (np.length < 6 || np.length > 40) return res.status(400).json({ error: "La clave nueva debe tener entre 6 y 40 caracteres." });
      const list = (shop.staff || []).map((x) => (x.id === staff.id ? Object.assign({}, x, { pw: hashPw(np), pwEnc: "" }) : x));
      await redis([["SET", shopKey(slug), JSON.stringify(Object.assign({}, shop, { staff: list }))]]);
      return res.status(200).json({ ok: true });
    }

    // Ventas por vendedor: solo pedidos facturados, a su nombre y no cancelados. El gerente ve a todos; el personal, lo suyo.
    if (b.action === "salesreport") {
      const from = Number(b.from) || 0, to = Number(b.to) || Date.now() + 86400000;
      const [oc] = await redis([["SMEMBERS", ordersSet(slug)]]);
      const codes = oc || [], all = [];
      for (let k = 0; k < codes.length; k += 200) {
        const rows = (await redis([["MGET", ...codes.slice(k, k + 200).map((c) => ordKey(slug, c))]]))[0] || [];
        rows.map(parse).filter(Boolean).forEach((o) => all.push(o));
      }
      const staffById = {}; (shop.staff || []).forEach((x) => { staffById[x.id] = x; });
      const by = {};
      all.forEach((o) => {
        if (!o.seller || o.status === "cancelado" || !(o.invoice || o.invoiced)) return;
        if (!isMgr && o.seller !== staff.id) return;
        const at = (o.invoice && o.invoice.at) || o.created || 0;
        if (at < from || at > to) return;
        const cur = staffById[o.seller], rate = cur ? Number(cur.commission) || 0 : 0;
        const g = by[o.seller] || (by[o.seller] = { id: o.seller, name: o.sellerName || o.seller, orders: [], total: 0, commission: 0, products: {} });
        let oc = 0;
        (o.items || []).forEach((it) => {
          const qty = it.qty || 0, amount = (it.price || 0) * qty;
          const com = Math.round(amount * rate / 100);
          oc += com;
          const key = String(it.id != null ? it.id : it.name);
          const pr = g.products[key] || (g.products[key] = { id: it.id, name: it.name, qty: 0, amount: 0, commission: 0 });
          pr.qty += qty; pr.amount += amount; pr.commission += com;
        });
        g.orders.push({ code: o.code, at, total: o.total || 0, commission: oc, cust: o.cust, name: ((o.invoice && o.invoice.name) || (o.billing || {}).name || ""), ticket: o.invoice ? o.invoice.no : "" });
        g.total += o.total || 0; g.commission += oc;
      });
      const sellers = Object.keys(by).map((id) => {
        const g = by[id], cur = staffById[id], rate = cur ? Number(cur.commission) || 0 : 0;
        g.orders.sort((x, y) => x.at - y.at);
        return { id, name: cur ? cur.name : g.name, removed: !cur, rate, orders: g.orders, count: g.orders.length, total: g.total, commission: g.commission, products: Object.keys(g.products).map((n) => g.products[n]).sort((x, y) => y.amount - x.amount) };
      }).sort((x, y) => y.total - x.total);
      return res.status(200).json({ sellers, from, to });
    }

    if (b.action === "stafflist") {
      return res.status(200).json({ max: PLANS[planOf(shop)].staff, planName: PLANS[planOf(shop)].name, staff: (shop.staff || []).map(pubStaff) });
    }
    if (b.action === "staffadd" || b.action === "staffedit" || b.action === "staffreset" || b.action === "staffshow" || b.action === "staffdel") {
      const max = PLANS[planOf(shop)].staff, list = (shop.staff || []).slice();
      const save = (arr, extra) => redis([["SET", shopKey(slug), JSON.stringify(Object.assign({}, shop, extra || {}, { staff: arr }))]]);
      const perms = (p) => ({ cat: !!(p && p.cat), ped: !!(p && p.ped), fac: !!(p && p.fac) });
      if (b.action === "staffadd") {
        if (!max) return res.status(403).json({ error: "Tu plan no incluye personal. Pedí el Plan B o C." });
        if (list.length >= max) return res.status(403).json({ error: "Tu plan permite hasta " + max + " personas. Eliminá una o pedí un plan mayor." });
        const name = clean(b.name, 60), tel = clean(b.tel, 30), user = clean(b.user, 20).toLowerCase(), mine2 = clean(b.pin, 40);
        if (name.length < 2) return res.status(400).json({ error: "Escribí el nombre de la persona." });
        if (!/^[a-z0-9._-]{3,20}$/.test(user)) return res.status(400).json({ error: "El usuario debe tener de 3 a 20 letras minúsculas, números, punto, guion o guion bajo." });
        if (list.some((x) => x.user === user)) return res.status(409).json({ error: "Ya existe una persona con ese usuario." });
        if (mine2 && mine2.length < 6) return res.status(400).json({ error: "La clave debe tener al menos 6 caracteres." });
        const pin = mine2 || crypto.randomBytes(5).toString("hex");
        const seq = (parseInt(shop.staffSeq, 10) || 0) + 1;
        const com = pct(b.commission);
        if (com == null) return res.status(400).json({ error: "La comisión debe ser un porcentaje entre 0 y 100." });
        const rec = { id: "V" + seq, name, tel, user, commission: com, pw: hashPw(pin), pwEnc: encText(pin), perms: perms(b.perms), active: true, created: Date.now() };
        await save(list.concat(rec), { staffSeq: seq });
        return res.status(200).json({ id: rec.id, user, pin });
      }
      const i = list.findIndex((x) => x.id === String(b.id || ""));
      if (i < 0) return res.status(404).json({ error: "No existe esa persona." });
      if (b.action === "staffdel") { list.splice(i, 1); await save(list); return res.status(200).json({ ok: true }); }
      if (b.action === "staffshow") {
        const pin = decText(list[i].pwEnc);
        if (!pin) return res.status(404).json({ error: "Esa persona ya cambió su clave y no se puede ver. Generá una nueva." });
        return res.status(200).json({ pin });
      }
      if (b.action === "staffreset") {
        const pin = crypto.randomBytes(5).toString("hex");
        list[i] = Object.assign({}, list[i], { pw: hashPw(pin), pwEnc: encText(pin) });
        await save(list); return res.status(200).json({ pin });
      }
      const name = clean(b.name, 60);
      if (name.length < 2) return res.status(400).json({ error: "Escribí el nombre de la persona." });
      const com2 = b.commission === undefined ? Number(list[i].commission) || 0 : pct(b.commission);
      if (com2 == null) return res.status(400).json({ error: "La comisión debe ser un porcentaje entre 0 y 100." });
      list[i] = Object.assign({}, list[i], { name, tel: clean(b.tel, 30), perms: perms(b.perms), active: b.active !== false, commission: com2 });
      await save(list);
      return res.status(200).json({ ok: true });
    }

    if (b.action === "status") {
      if (!can("ped")) return deny();
      const code = String(b.code || "");
      if (!/^P-\d+$/.test(code) || STATUS.indexOf(b.status) < 0) return res.status(400).json({ error: "Datos inválidos." });
      const [raw] = await redis([["GET", ordKey(slug, code)]]);
      const o = parse(raw);
      if (!o) return res.status(404).json({ error: "No existe ese pedido." });
      if (!mine(o)) return deny();
      // Existencias: cancelar devuelve lo descontado; reactivar un pedido cancelado lo vuelve a descontar.
      if (Array.isArray(o.stockApplied) && o.stockApplied.length) {
        if (b.status === "cancelado" && o.status !== "cancelado" && !o.stockBack) { await returnStock(slug, o.stockApplied); o.stockBack = true; }
        else if (b.status !== "cancelado" && o.status === "cancelado" && o.stockBack) {
          const pk = (await redis([["MGET", ...o.stockApplied.map((a) => prodKey(slug, a.id))]]))[0] || [];
          const again = o.stockApplied.filter((a, i) => { const p = parse(pk[i]); return p && p.track; }).map((a) => ({ id: a.id, qty: a.qty, name: (o.items.find((x) => x.id === a.id) || {}).name || "Producto" }));
          const r = again.length ? await reserveStock(slug, again) : { ok: true };
          if (!r.ok) return res.status(409).json({ error: "No se puede reactivar el pedido: " + r.error });
          o.stockBack = false;
        }
      }
      o.status = b.status;
      await redis([["SET", ordKey(slug, code), JSON.stringify(o)]]);
      return res.status(200).json({ ok: true });
    }

    if (b.action === "delorder") {
      const code = String(b.code || "");
      if (!/^P-\d+$/.test(code)) return res.status(400).json({ error: "Datos inválidos." });
      const [raw] = await redis([["GET", ordKey(slug, code)]]);
      const o = parse(raw);
      if (!o) return res.status(404).json({ error: "No existe ese pedido." });
      // Si el pedido todavía no se entregó ni se facturó, al borrarlo vuelve el stock.
      if (Array.isArray(o.stockApplied) && !o.stockBack && o.status !== "cancelado" && o.status !== "entregado" && !(o.invoice || o.invoiced)) await returnStock(slug, o.stockApplied);
      const cmds = [["DEL", ordKey(slug, code)], ["SREM", ordersSet(slug), code]];
      if (o.cust) {
        const [craw] = await redis([["GET", custKey(slug, o.cust)]]);
        const cu = parse(craw);
        if (cu) { cu.orders = Math.max(0, (cu.orders || 1) - 1); cmds.push(["SET", custKey(slug, o.cust), JSON.stringify(cu)]); }
      }
      await redis(cmds);
      return res.status(200).json({ ok: true });
    }

    if (b.action === "pending") { // aviso liviano: cuántos pedidos nuevos hay y cuál es el último
      if (!can("ped")) return res.status(200).json({ total: 0, latest: 0, nuevos: 0, recent: [] });
      const [oc] = await redis([["SMEMBERS", ordersSet(slug)]]);
      const codes = (oc || []).sort((x, y) => codeNum(y) - codeNum(x));
      let recent = codes.length ? ((await redis([["MGET", ...codes.slice(0, isMgr ? 30 : 120).map((c) => ordKey(slug, c))]]))[0] || []).map(parse).filter(Boolean) : [];
      if (!isMgr) recent = recent.filter(mine);
      return res.status(200).json({
        total: isMgr ? codes.length : recent.length, latest: recent.length ? Math.max(...recent.map((o) => codeNum(o.code))) : 0,
        nuevos: recent.filter((o) => o.status === "nuevo").length,
        recent: recent.slice(0, 5).map((o) => ({ code: o.code, total: o.total, name: (o.billing || {}).name || "", status: o.status })),
      });
    }

    if (b.action === "invoiced") {
      const code = String(b.code || "");
      if (!/^P-\d+$/.test(code)) return res.status(400).json({ error: "Datos inválidos." });
      const [raw] = await redis([["GET", ordKey(slug, code)]]);
      const o = parse(raw);
      if (!o) return res.status(404).json({ error: "No existe ese pedido." });
      o.invoiced = !!b.done;
      await redis([["SET", ordKey(slug, code), JSON.stringify(o)]]);
      return res.status(200).json({ ok: true });
    }

    if (b.action === "ticket") {
      if (!can("fac")) return deny();
      const om = String(b.order || "").trim().match(/^p-?(\d+)$/i);
      const cm = String(b.cust || "").trim().match(/^(clx|c)-?(\d+)$/i);
      if (!om) return res.status(400).json({ error: "Escribí el código de pedido (P-0001)." });
      const oc = pad("P", parseInt(om[1], 10));
      const [oraw] = await redis([["GET", ordKey(slug, oc)]]);
      const o = parse(oraw);
      if (!o) return res.status(404).json({ error: "No existe el pedido " + oc + "." });
      if (!mine(o)) return res.status(403).json({ error: "El pedido " + oc + " no es de tus ventas." });
      const cc = o.cust;
      if (cm) {
        const given = cm[1].toLowerCase() === "clx" ? "CLX-" + cm[2] : pad("C", parseInt(cm[2], 10));
        if (given !== cc) return res.status(400).json({ error: "El pedido " + oc + " no pertenece al cliente " + given + "." });
      }
      if (b.lookup && !o.invoice) return res.status(400).json({ error: "El pedido " + oc + " todavía no está facturado. Para facturarlo tocá Facturar en la pestaña Pedidos." });
      const [craw] = await redis([["GET", custKey(slug, cc)]]);
      const cu = parse(craw) || {};
      let changed = false;
      if (!o.invoice) { const [n] = await redis([["INCR", seqKey(slug, "inv")]]); o.invoice = { no: pad("T", n), at: Date.now() }; o.invoiced = true; changed = true; }
      if (b.save && b.fix && typeof b.fix === "object") {
        o.invoice.name = clean(b.fix.name, 80); o.invoice.ruc = clean(b.fix.ruc, 30); o.invoice.tel = clean(b.fix.tel, 30);
        o.invoice.pay = clean(b.fix.pay, 40); o.invoice.note = clean(b.fix.note, 200); o.invoiced = true; changed = true;
      }
      if (changed) await redis([["SET", ordKey(slug, oc), JSON.stringify(o)]]);
      return res.status(200).json({
        order: o, invoice: o.invoice,
        customer: { code: cc, name: cu.name || (o.billing || {}).name || "", ruc: cu.ruc || (o.billing || {}).ruc || "", tel: cu.tel || (o.billing || {}).tel || "", dir: cu.dir || "", mail: cu.mail || "" },
        biz: { name: shop.name || "", ruc: shop.ruc || "", dir: shop.dir || "", tel: shop.tel || "", currency: shop.currency || "Gs." },
      });
    }

    if (b.action === "newcust") {
      const name = clean(b.name, 80), ruc = clean(b.ruc, 30), tel = clean(b.tel, 30), mine = clean(b.pin, 20);
      if (!name) return res.status(400).json({ error: "Escribí el nombre del cliente." });
      if (mine && mine.length < 4) return res.status(400).json({ error: "La clave debe tener al menos 4 caracteres." });
      const key = norm(ruc) ? "r" + norm(ruc) : norm(tel) ? "t" + norm(tel) : "";
      if (key) {
        const [found] = await redis([["GET", custIdx(slug, key)]]);
        if (found) return res.status(409).json({ error: "Ese cliente ya existe: " + found + ". Entrá a su ficha y generá una clave nueva." });
      }
      const code = await newCustCode(slug), pin = mine || String(crypto.randomInt(100000, 1000000));
      const portal = PLANS[planOf(shop)].portal;
      const rec = { code, created: Date.now(), orders: 0, name, ruc, tel, dir: clean(b.dir, 120), mail: clean(b.mail, 80), map: mapUrl(b.map), pw: portal ? hashPw(pin) : "", pwEnc: portal ? encText(pin) : "", idx: key };
      const cmds = [["SET", custKey(slug, code), JSON.stringify(rec)], ["SADD", custsSet(slug), code]];
      if (key) cmds.push(["SET", custIdx(slug, key), code]);
      await redis(cmds);
      return res.status(200).json({ code, pin: portal ? pin : "" });
    }

    if (b.action === "editcust" || b.action === "delcust") {
      const code = String(b.code || "");
      if (!/^(C|CLX)-\d+$/.test(code)) return res.status(400).json({ error: "Datos inválidos." });
      const [raw] = await redis([["GET", custKey(slug, code)]]);
      const c = parse(raw);
      if (!c) return res.status(404).json({ error: "No existe ese cliente." });
      if (b.action === "delcust") {
        await redis([["DEL", custKey(slug, code), ...(c.idx ? [custIdx(slug, c.idx)] : [])], ["SREM", custsSet(slug), code]]);
        return res.status(200).json({ ok: true });
      }
      const name = clean(b.name, 80), ruc = clean(b.ruc, 30), tel = clean(b.tel, 30);
      if (!name) return res.status(400).json({ error: "Escribí el nombre del cliente." });
      const key = norm(ruc) ? "r" + norm(ruc) : norm(tel) ? "t" + norm(tel) : c.idx && /^d/.test(c.idx) ? c.idx : "";
      if (key && key !== c.idx) {
        const [other] = await redis([["GET", custIdx(slug, key)]]);
        if (other && other !== code) return res.status(409).json({ error: "Ese RUC o teléfono ya pertenece a otro cliente: " + other + "." });
      }
      const oldIdx = c.idx || "";
      Object.assign(c, { name, ruc, tel, dir: clean(b.dir, 120), mail: clean(b.mail, 80), map: mapUrl(b.map), idx: key });
      const cmds = [["SET", custKey(slug, code), JSON.stringify(c)]];
      if (key && key !== oldIdx) cmds.push(["SET", custIdx(slug, key), code]);
      if (oldIdx && oldIdx !== key) cmds.push(["DEL", custIdx(slug, oldIdx)]);
      await redis(cmds);
      return res.status(200).json({ ok: true });
    }

    if (b.action === "showpin") {
      const code = String(b.code || "");
      if (!/^(C|CLX)-\d+$/.test(code)) return res.status(400).json({ error: "Datos inválidos." });
      const [raw] = await redis([["GET", custKey(slug, code)]]);
      const c = parse(raw), pin = c ? decText(c.pwEnc) : "";
      if (!pin) return res.status(404).json({ error: "Esa clave no se puede ver. Generá una nueva." });
      return res.status(200).json({ pin });
    }

    if (b.action === "resetpin") {
      const code = String(b.code || "");
      if (!/^(C|CLX)-\d+$/.test(code)) return res.status(400).json({ error: "Datos inválidos." });
      if (!PLANS[planOf(shop)].portal) return res.status(403).json({ error: "Tu plan no incluye el portal de clientes." });
      const [raw] = await redis([["GET", custKey(slug, code)]]);
      const c = parse(raw);
      if (!c) return res.status(404).json({ error: "No existe ese cliente." });
      const pin = String(crypto.randomInt(100000, 1000000));
      c.pw = hashPw(pin); c.pwEnc = encText(pin);
      await redis([["SET", custKey(slug, code), JSON.stringify(c)]]);
      return res.status(200).json({ pin });
    }

    const [oc, cc] = await redis([["SMEMBERS", ordersSet(slug)], ["SMEMBERS", custsSet(slug)]]);
    const oCodes = (oc || []).sort((x, y) => codeNum(y) - codeNum(x)).slice(0, isMgr ? 150 : 400);
    const cCodes = (cc || []).slice(0, 3000);
    const oRows = oCodes.length ? (await redis([["MGET", ...oCodes.map((c) => ordKey(slug, c))]]))[0] || [] : [];
    const cRows = cCodes.length ? (await redis([["MGET", ...cCodes.map((c) => custKey(slug, c))]]))[0] || [] : [];
    let orders = oRows.map(parse).filter(Boolean);
    if (!isMgr) orders = can("ped") || can("fac") ? orders.filter(mine) : [];
    const customers = cRows.map(parse).filter(Boolean).sort((x, y) => (y.last || y.created || 0) - (x.last || x.created || 0)).slice(0, 500).map((c) => ({ code: c.code, name: c.name, ruc: c.ruc, tel: c.tel, dir: c.dir, mail: c.mail, map: c.map, orders: c.orders || 0, created: c.created, last: c.last, hasPin: !!c.pw, canView: !!c.pwEnc }));
    // El personal ve solo nombre y teléfono de los clientes registrados (para enviarles el catálogo).
    if (!isMgr) return res.status(200).json({ orders, customers: customers.filter((c) => c.tel).map((c) => ({ code: c.code, name: c.name, tel: c.tel })), totals: { orders: orders.length, customers: customers.length } });
    return res.status(200).json({ orders, customers, totals: { orders: (oc || []).length, customers: (cc || []).length } });
  } catch (e) {
    return sendError(res, e);
  }
};
