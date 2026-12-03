// GET /api/logo?c=negocio&v=123: entrega el logo de un negocio.
const { redis, logoKey, resolveSlug, sendError } = require("./_lib");

module.exports = async (req, res) => {
  const slug = await resolveSlug((req.query || {}).c);
  if (!slug) return res.status(400).send("Solicitud inválida");
  try {
    const [data] = await redis([["GET", logoKey(slug)]]);
    const m = typeof data === "string" && data.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (!m) return res.status(404).send("No encontrado");
    res.setHeader("Content-Type", m[1]);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    return res.status(200).send(Buffer.from(m[2], "base64"));
  } catch (e) {
    return sendError(res, e);
  }
};
