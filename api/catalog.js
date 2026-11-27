// GET /api/catalog: catálogo público que ven los clientes.
const { readCatalog, sendError } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "Método no permitido." });
  try {
    const data = await readCatalog();
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=5, stale-while-revalidate=30");
    return res.status(200).json(data);
  } catch (e) {
    return sendError(res, e);
  }
};
