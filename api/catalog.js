// GET /api/catalog?c=negocio: catálogo público de un negocio.
const { resolveSlug, getShop, readCatalog, sendError } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "Método no permitido." });
  try {
    const slug = await resolveSlug((req.query || {}).c);
    const shop = await getShop(slug);
    if (!shop) return res.status(404).json({ error: "Este catálogo no existe." });
    const data = await readCatalog(slug, shop);
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=5, stale-while-revalidate=30");
    return res.status(200).json(data);
  } catch (e) {
    return sendError(res, e);
  }
};
