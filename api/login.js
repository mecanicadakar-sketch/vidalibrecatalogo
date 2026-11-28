// POST /api/login {slug, password}: verifica la clave de un negocio.
const { verifyShop, sendError } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  try {
    const shop = await verifyShop(body.slug, body.password);
    if (!shop) {
      await new Promise((r) => setTimeout(r, 700)); // frena intentos repetidos
      return res.status(401).json({ error: "Negocio o clave incorrectos." });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    return sendError(res, e);
  }
};
