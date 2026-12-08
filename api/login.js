// POST /api/login {slug, password}: verifica la clave de un negocio.
const { verifyAuth, resolveLogin, getShop, newShopNum, numKey, redis, sendError } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  try {
    const slug = await resolveLogin(body.slug);
    const auth = slug ? await verifyAuth(slug, body.password) : null;
    const shop = auth && auth.shop, staff = auth && auth.staff;
    if (!shop) {
      await new Promise((r) => setTimeout(r, 700)); // frena intentos repetidos
      return res.status(401).json({ error: "N.º de comercio, usuario o clave incorrectos." });
    }
    let num = shop.num;
    if (!num && !staff) { // comercio viejo: se le asigna su número una sola vez
      num = await newShopNum();
      await redis([["SET", numKey(num), slug], ["SET", "vl:shop:" + slug, JSON.stringify({ ...shop, num })]]);
    }
    return res.status(200).json({ ok: true, slug, num, role: staff ? "staff" : "manager", me: staff ? { id: staff.id, name: staff.name, perms: staff.perms || {} } : null, company: staff ? null : { email: shop.email || "", resp: shop.resp || "" } });
  } catch (e) {
    return sendError(res, e);
  }
};
