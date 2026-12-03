// POST /api/cliente {c, code, pin}: el cliente ve sus pedidos con su código y su clave de cliente.
const { redis, parse, getShop, checkPw, PLANS, planOf, resolveSlug, sendError, custKey, ordKey, ordersSet, pad, codeNum } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const slug = await resolveSlug(b.c);
  const fail = async (msg) => { await new Promise((r) => setTimeout(r, 700)); return res.status(401).json({ error: msg || "Código o clave incorrectos." }); };
  try {
    const idRaw = String(b.code || "").trim();
    if (!slug || !idRaw) return fail();
    const shop = await getShop(slug);
    if (shop && !PLANS[planOf(shop)].portal) return fail("El portal de clientes no está disponible en este comercio. Consultá tu pedido por WhatsApp.");
    let code = "", cust = null;
    if (shop) {
      // Puede venir el código (C-0001) o el RUC / C.I. con el que hizo el pedido.
      // Solo se entra con el código de cliente (usuario) que entregó el comercio. El RUC / C.I. no sirve para entrar.
      const m = idRaw.match(/^(clx|c)-?(\d+)$/i);
      const tries = [];
      if (m) tries.push(m[1].toLowerCase() === "clx" ? "CLX-" + m[2] : pad("C", parseInt(m[2], 10)));
      for (const t of tries) {
        const [raw] = await redis([["GET", custKey(slug, t)]]);
        const c = parse(raw);
        if (c) { code = t; cust = c; break; }
      }
    }
    if (!shop || !cust) { checkPw(b.pin, "00:00"); return fail(); }
    if (!cust.pw) return fail("Todavía no tenés acceso. Pedile al comercio tus datos de acceso (usuario y clave).");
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
