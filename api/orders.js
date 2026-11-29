// POST /api/orders {slug, password, action:"list"|"status", ...}: pedidos y clientes de un comercio.
const crypto = require("crypto");
const { redis, parse, verifyShop, hashPw, sendError, slugOf, custKey, ordKey, ordersSet, custsSet, codeNum } = require("./_lib");

const STATUS = ["nuevo", "preparando", "entregado", "cancelado"];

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

    if (b.action === "resetpin") {
      const code = String(b.code || "");
      if (!/^C-\d+$/.test(code)) return res.status(400).json({ error: "Datos inválidos." });
      const [raw] = await redis([["GET", custKey(slug, code)]]);
      const c = parse(raw);
      if (!c) return res.status(404).json({ error: "No existe ese cliente." });
      const pin = String(crypto.randomInt(100000, 1000000));
      c.pw = hashPw(pin);
      await redis([["SET", custKey(slug, code), JSON.stringify(c)]]);
      return res.status(200).json({ pin });
    }

    const [oc, cc] = await redis([["SMEMBERS", ordersSet(slug)], ["SMEMBERS", custsSet(slug)]]);
    const oCodes = (oc || []).sort((x, y) => codeNum(y) - codeNum(x)).slice(0, 150);
    const cCodes = (cc || []).sort((x, y) => codeNum(y) - codeNum(x)).slice(0, 500);
    const oRows = oCodes.length ? (await redis([["MGET", ...oCodes.map((c) => ordKey(slug, c))]]))[0] || [] : [];
    const cRows = cCodes.length ? (await redis([["MGET", ...cCodes.map((c) => custKey(slug, c))]]))[0] || [] : [];
    const orders = oRows.map(parse).filter(Boolean);
    const customers = cRows.map(parse).filter(Boolean).map((c) => ({ code: c.code, name: c.name, ruc: c.ruc, tel: c.tel, dir: c.dir, mail: c.mail, map: c.map, orders: c.orders || 0, created: c.created, last: c.last, hasPin: !!c.pw }));
    return res.status(200).json({ orders, customers, totals: { orders: (oc || []).length, customers: (cc || []).length } });
  } catch (e) {
    return sendError(res, e);
  }
};
