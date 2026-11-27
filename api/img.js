// GET /api/img?id=1&i=0&v=123: entrega una foto guardada.
const { redis, parse, keyProduct, sendError } = require("./_lib");

module.exports = async (req, res) => {
  const q = req.query || {};
  const id = parseInt(q.id, 10), i = parseInt(q.i, 10);
  if (!(id > 0) || !(i >= 0 && i < 3)) return res.status(400).send("Solicitud inválida");
  try {
    const [raw] = await redis([["GET", keyProduct(id)]]);
    const p = parse(raw);
    const data = p && Array.isArray(p.imgs) ? p.imgs[i] : null;
    const m = typeof data === "string" && data.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (!m) return res.status(404).send("No encontrada");
    res.setHeader("Content-Type", m[1]);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    return res.status(200).send(Buffer.from(m[2], "base64"));
  } catch (e) {
    return sendError(res, e);
  }
};
