// POST /api/cliente {c, code, pin}: el cliente ve sus pedidos con su código y su clave de cliente.
const { redis, parse, getShop, checkPw, slugOf, sendError, custKey, ordKey, ordersSet, pad, codeNum } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const slug = slugOf(b.c);
  const fail = async (msg) => { await new Promise((r) => setTimeout(r, 700)); return res.status(401).json({ error: msg || "Código o clave incorrectos." }); };
  try {
    const n = parseInt(String(b.code || "").replace(/\D/g, ""), 10);
    if (!slug || !(n > 0)) return fail();
    const shop = await getShop(slug);
    const code = pad("C", n);
    const [raw] = shop ? await redis([["GET", custKey(slug, code)]]) : [null];
    const cust = parse(raw);
    if (!shop || !cust) { checkPw(b.pin, "00:00"); return fail(); }
    if (!cust.pw) return fail("Todavía no tenés clave de cliente. Hacé un pedido nuevo y la recibís, o pedísela al comercio.");
    if (!checkPw(String(b.pin || "").trim(), cust.pw)) return fail();

    const [oc] = await redis([["SMEMBERS", ordersSet(slug)]]);
    const codes = (oc || []).sort((x, y) => codeNum(y) - codeNum(x)).slice(0, 400);
    const rows = codes.length ? (await redis([["MGET", ...codes.map((c) => ordKey(slug, c))]]))[0] || [] : [];
    const orders = rows.map(parse).filter((o) => o && o.cust === code).slice(0, 60)
      .map((o) => ({ code: o.code, created: o.created, status: o.status, total: o.total, items: o.items || [], notes: o.notes || "" }));
    return res.status(200).json({
      shop: { name: shop.name || slug, color: shop.color || "#0f7a52", logo: shop.hasLogo ? "/api/logo?c=" + slug + "&v=" + (shop.lv || 0) : "", currency: shop.currency || "Gs.", admin: shop.admin || "" },
      customer: { code, name: cust.name || "", ruc: cust.ruc || "", tel: cust.tel || "", orders: cust.orders || 0 },
      orders,
    });
  } catch (e) {
    return sendError(res, e);
  }
};
