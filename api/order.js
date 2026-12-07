// POST /api/order {c, items:[{id,qty}], customer:{name,ruc,tel,dir,mail}, notes, device}
// Registra el pedido y al cliente, y devuelve el código de pedido (P-0001) y el de cliente (C-0001).
const { redis, parse, getShop, PLANS, planOf, newCustCode, resolveSlug, sendError, prodKey, reserveStock, returnStock, custKey, custIdx, ordKey, seqKey, ordersSet, custsSet, pad } = require("./_lib");

const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const codeOf = (s) => { const m = String(s || "").trim().match(/^(clx|c)-?(\d+)$/i); return m ? (m[1].toLowerCase() === "clx" ? "CLX-" + m[2] : pad("C", parseInt(m[2], 10))) : ""; };
const mask = (s) => String(s || "").split(/\s+/).filter(Boolean).map((w) => w.slice(0, 2) + "***").join(" ");
const norm = (s) => String(s || "").replace(/[^0-9a-z]/gi, "").toLowerCase();

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const slug = await resolveSlug(body.c);
  try {
    const shop = await getShop(slug);
    if (!shop) return res.status(404).json({ error: "Este catálogo no existe." });

    // Verificar un código de cliente (no devuelve datos, solo el nombre enmascarado).
    if (body.check) {
      const cc = codeOf(body.check);
      const [raw] = cc ? await redis([["GET", custKey(slug, cc)]]) : [null];
      const r = parse(raw);
      if (!r) { await new Promise((x) => setTimeout(x, 600)); return res.status(404).json({ error: "No encontramos ese código de cliente." }); }
      return res.status(200).json({ ok: true, code: cc, name: mask(r.name) });
    }

    // Vendedor: el enlace que envía el personal trae ?v=<id>. Solo cuenta si ese usuario existe y está activo.
    const sv = clean(body.v, 12);
    const seller = sv && PLANS[planOf(shop)].staff > 0 ? (shop.staff || []).find((x) => x.id === sv && x.active !== false) || null : null;

    // Productos: el precio y el nombre salen de la base de datos, no del navegador.
    const want = new Map();
    (Array.isArray(body.items) ? body.items : []).slice(0, 60).forEach((it) => {
      const id = parseInt(it && it.id, 10), q = Math.max(0, Math.min(99, parseInt(it && it.qty, 10) || 0));
      if (id > 0 && q > 0) want.set(id, Math.min(99, (want.get(id) || 0) + q));
    });
    if (!want.size) return res.status(400).json({ error: "No elegiste ningún producto." });
    const ids = [...want.keys()];
    const rows = (await redis([["MGET", ...ids.map((id) => prodKey(slug, id))]]))[0] || [];
    const lines = [], tracked = []; let total = 0;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i], p = parse(rows[i]);
      if (!p) continue;
      if (p.out) return res.status(409).json({ error: p.name + " está agotado. Sacalo del pedido." });
      lines.push({ id, name: p.name, price: p.price, qty: want.get(id) });
      if (p.track) tracked.push({ id, name: p.name, qty: want.get(id) });
      total += p.price * want.get(id);
    }
    if (!lines.length) return res.status(400).json({ error: "Los productos elegidos ya no están disponibles. Actualizá la página." });

    // Cliente
    const c = body.customer && typeof body.customer === "object" ? body.customer : {};
    const cust = { name: clean(c.name, 80), ruc: clean(c.ruc, 30), tel: clean(c.tel, 30), dir: clean(c.dir, 160), mail: clean(c.mail, 80), map: /^https?:\/\//i.test(clean(c.map, 400)) ? clean(c.map, 400) : "" };
    const known = codeOf(body.customerCode);
    let knownRec = null;
    if (known) { const [raw] = await redis([["GET", custKey(slug, known)]]); knownRec = parse(raw); }
    if (known && !knownRec) { await new Promise((x) => setTimeout(x, 600)); return res.status(400).json({ error: "El código de cliente no existe. Revisalo o completá tus datos." }); }
    if (!knownRec && shop.billing !== false && (!cust.name || !cust.ruc)) return res.status(400).json({ error: "Completá tu nombre y tu RUC o C.I." });
    const key = norm(cust.ruc) ? "r" + norm(cust.ruc) : norm(cust.tel) ? "t" + norm(cust.tel) : norm(clean(body.device, 40)) ? "d" + norm(clean(body.device, 40)) : "";

    let rec = null, code = null;
    if (knownRec) { rec = knownRec; code = known; }
    else if (key) {
      const [found] = await redis([["GET", custIdx(slug, key)]]);
      if (found) { code = found; const [raw] = await redis([["GET", custKey(slug, code)]]); rec = parse(raw); }
    }
    const now = Date.now();
    if (!rec) {
      code = await newCustCode(slug); rec = { code, created: now, orders: 0 };
    }
    // Un pedido público nunca pisa los datos de un cliente ya registrado: solo completa lo que esté vacío.
    // (El gerente corrige la ficha con "Editar".) Tampoco crea ni cambia claves de acceso: las entrega el gerente.
    // Con código de cliente, los datos escritos (otro nombre/RUC para facturar) valen solo para este pedido.
    if (!knownRec) {
      rec.name = rec.name || cust.name || "";
      rec.ruc = rec.ruc || cust.ruc || "";
      rec.tel = rec.tel || cust.tel || "";
      rec.dir = rec.dir || cust.dir || "";
      rec.mail = rec.mail || cust.mail || "";
      rec.map = rec.map || cust.map || "";
    }
    rec.orders = (rec.orders || 0) + 1; rec.last = now; if (!knownRec) rec.idx = key;

    // Descuento de stock (atómico): si algo no alcanza, no se crea el pedido.
    let stockApplied = [];
    if (tracked.length) {
      const r = await reserveStock(slug, tracked);
      if (!r.ok) return res.status(409).json({ error: r.error });
      stockApplied = r.applied;
    }
    let orderCode = "";
    try {
      const [on] = await redis([["INCR", seqKey(slug, "ord")]]);
      orderCode = pad("P", on);
      const order = { code: orderCode, cust: code, items: lines, total, notes: clean(body.notes, 300), status: "nuevo", created: now, ...(stockApplied.length ? { stockApplied } : {}), ...(seller ? { seller: seller.id, sellerName: seller.name } : {}),
        billing: { name: cust.name || rec.name, ruc: cust.ruc || rec.ruc, tel: cust.tel || rec.tel, dir: cust.dir || rec.dir, mail: cust.mail || rec.mail, map: cust.map || rec.map } };
      const cmds = [["SET", custKey(slug, code), JSON.stringify(rec)], ["SADD", custsSet(slug), code],
        ["SET", ordKey(slug, orderCode), JSON.stringify(order)], ["SADD", ordersSet(slug), orderCode]];
      if (key && !knownRec) cmds.push(["SET", custIdx(slug, key), code]);
      await redis(cmds);
    } catch (e) { if (stockApplied.length) await returnStock(slug, stockApplied).catch(() => {}); throw e; }
    return res.status(200).json({ orderCode, customerCode: code, total, seller: seller ? seller.name : "" });
  } catch (e) {
    return sendError(res, e);
  }
};
