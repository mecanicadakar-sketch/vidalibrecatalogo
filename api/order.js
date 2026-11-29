// POST /api/order {c, items:[{id,qty}], customer:{name,ruc,tel,dir,mail}, notes, device}
// Registra el pedido y al cliente, y devuelve el código de pedido (P-0001) y el de cliente (C-0001).
const crypto = require("crypto");
const { redis, parse, getShop, hashPw, newCustCode, PLANS, planOf, slugOf, sendError, prodKey, custKey, custIdx, ordKey, seqKey, ordersSet, custsSet, pad } = require("./_lib");

const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const norm = (s) => String(s || "").replace(/[^0-9a-z]/gi, "").toLowerCase();

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const slug = slugOf(body.c);
  try {
    const shop = await getShop(slug);
    if (!shop) return res.status(404).json({ error: "Este catálogo no existe." });

    // Productos: el precio y el nombre salen de la base de datos, no del navegador.
    const want = new Map();
    (Array.isArray(body.items) ? body.items : []).slice(0, 60).forEach((it) => {
      const id = parseInt(it && it.id, 10), q = Math.max(0, Math.min(99, parseInt(it && it.qty, 10) || 0));
      if (id > 0 && q > 0) want.set(id, Math.min(99, (want.get(id) || 0) + q));
    });
    if (!want.size) return res.status(400).json({ error: "No elegiste ningún producto." });
    const ids = [...want.keys()];
    const rows = (await redis([["MGET", ...ids.map((id) => prodKey(slug, id))]]))[0] || [];
    const lines = []; let total = 0;
    ids.forEach((id, i) => {
      const p = parse(rows[i]);
      if (!p) return;
      lines.push({ id, name: p.name, price: p.price, qty: want.get(id) });
      total += p.price * want.get(id);
    });
    if (!lines.length) return res.status(400).json({ error: "Los productos elegidos ya no están disponibles. Actualizá la página." });

    // Cliente
    const c = body.customer && typeof body.customer === "object" ? body.customer : {};
    const cust = { name: clean(c.name, 80), ruc: clean(c.ruc, 30), tel: clean(c.tel, 30), dir: clean(c.dir, 160), mail: clean(c.mail, 80), map: /^https?:\/\//i.test(clean(c.map, 400)) ? clean(c.map, 400) : "" };
    if (shop.billing !== false && (!cust.name || !cust.ruc)) return res.status(400).json({ error: "Completá tu nombre y tu RUC o C.I." });
    const key = norm(cust.ruc) ? "r" + norm(cust.ruc) : norm(cust.tel) ? "t" + norm(cust.tel) : norm(clean(body.device, 40)) ? "d" + norm(clean(body.device, 40)) : "";

    const wantPin = PLANS[planOf(shop)].portal ? String(c.pin == null ? "" : c.pin).trim() : "";
    if (wantPin && (wantPin.length < 4 || wantPin.length > 20)) return res.status(400).json({ error: "La clave debe tener entre 4 y 20 caracteres." });
    let rec = null, code = null;
    if (key) {
      const [found] = await redis([["GET", custIdx(slug, key)]]);
      if (found) { code = found; const [raw] = await redis([["GET", custKey(slug, code)]]); rec = parse(raw); }
    }
    const now = Date.now();
    if (!rec) {
      code = await newCustCode(slug); rec = { code, created: now, orders: 0 };
    }
    rec.name = cust.name || rec.name || "";
    rec.ruc = cust.ruc || rec.ruc || "";
    rec.tel = cust.tel || rec.tel || "";
    rec.dir = cust.dir || rec.dir || "";
    rec.mail = cust.mail || rec.mail || "";
    rec.map = cust.map || rec.map || "";
    let pin = "";
    if (!rec.pw && PLANS[planOf(shop)].portal) {
      const mine = wantPin;
      pin = mine || String(crypto.randomInt(100000, 1000000)); rec.pw = hashPw(pin);
    }
    rec.orders = (rec.orders || 0) + 1; rec.last = now; rec.idx = key;

    const [on] = await redis([["INCR", seqKey(slug, "ord")]]);
    const orderCode = pad("P", on);
    const order = { code: orderCode, cust: code, items: lines, total, notes: clean(body.notes, 300), status: "nuevo", created: now,
      billing: { name: rec.name, ruc: rec.ruc, tel: rec.tel, dir: rec.dir, mail: rec.mail, map: cust.map } };
    const cmds = [["SET", custKey(slug, code), JSON.stringify(rec)], ["SADD", custsSet(slug), code],
      ["SET", ordKey(slug, orderCode), JSON.stringify(order)], ["SADD", ordersSet(slug), orderCode]];
    if (key) cmds.push(["SET", custIdx(slug, key), code]);
    await redis(cmds);
    return res.status(200).json({ orderCode, customerCode: code, total, customerPin: pin || undefined });
  } catch (e) {
    return sendError(res, e);
  }
};
