// POST /api/orders {slug, password, action:"list"|"status", ...}: pedidos y clientes de un comercio.
const crypto = require("crypto");
const { redis, parse, verifyShop, hashPw, encText, decText, newCustCode, PLANS, planOf, sendError, slugOf, custKey, custIdx, ordKey, seqKey, ordersSet, custsSet, pad, codeNum } = require("./_lib");

const STATUS = ["nuevo", "preparando", "entregado", "cancelado"];
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const norm = (s) => String(s || "").replace(/[^0-9a-z]/gi, "").toLowerCase();
const mapUrl = (s) => (/^https?:\/\//i.test(clean(s, 400)) ? clean(s, 400) : "");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const slug = slugOf(b.slug);
  try {
    const shop = await verifyShop(slug, b.password);
    if (!shop) return res.status(401).json({ error: "Negocio o clave incorrectos." });

    if (b.action === "status") {
      const code = String(b.code || "");
      if (!/^P-\d+$/.test(code) || STATUS.indexOf(b.status) < 0) return res.status(400).json({ error: "Datos inválidos." });
      const [raw] = await redis([["GET", ordKey(slug, code)]]);
      const o = parse(raw);
      if (!o) return res.status(404).json({ error: "No existe ese pedido." });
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
      const [oc] = await redis([["SMEMBERS", ordersSet(slug)]]);
      const codes = (oc || []).sort((x, y) => codeNum(y) - codeNum(x));
      const recent = codes.length ? ((await redis([["MGET", ...codes.slice(0, 30).map((c) => ordKey(slug, c))]]))[0] || []).map(parse).filter(Boolean) : [];
      return res.status(200).json({
        total: codes.length, latest: codes.length ? codeNum(codes[0]) : 0,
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
      const om = String(b.order || "").trim().match(/^p-?(\d+)$/i);
      const cm = String(b.cust || "").trim().match(/^(clx|c)-?(\d+)$/i);
      if (!om) return res.status(400).json({ error: "Escribí el código de pedido (P-0001)." });
      const oc = pad("P", parseInt(om[1], 10));
      const [oraw] = await redis([["GET", ordKey(slug, oc)]]);
      const o = parse(oraw);
      if (!o) return res.status(404).json({ error: "No existe el pedido " + oc + "." });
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
    const oCodes = (oc || []).sort((x, y) => codeNum(y) - codeNum(x)).slice(0, 150);
    const cCodes = (cc || []).slice(0, 3000);
    const oRows = oCodes.length ? (await redis([["MGET", ...oCodes.map((c) => ordKey(slug, c))]]))[0] || [] : [];
    const cRows = cCodes.length ? (await redis([["MGET", ...cCodes.map((c) => custKey(slug, c))]]))[0] || [] : [];
    const orders = oRows.map(parse).filter(Boolean);
    const customers = cRows.map(parse).filter(Boolean).sort((x, y) => (y.last || y.created || 0) - (x.last || x.created || 0)).slice(0, 500).map((c) => ({ code: c.code, name: c.name, ruc: c.ruc, tel: c.tel, dir: c.dir, mail: c.mail, map: c.map, orders: c.orders || 0, created: c.created, last: c.last, hasPin: !!c.pw, canView: !!c.pwEnc }));
    return res.status(200).json({ orders, customers, totals: { orders: (oc || []).length, customers: (cc || []).length } });
  } catch (e) {
    return sendError(res, e);
  }
};
