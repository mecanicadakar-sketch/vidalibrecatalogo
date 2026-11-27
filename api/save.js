// POST /api/save {password, admin, products:[...]}: guarda el catálogo completo.
// Cada foto llega como data:image/... (nueva) o como /api/img?id=..&i=.. (ya guardada).
const { redis, passwordOk, readCatalog, sendError, parse, KEY_META, keyProduct, DEFAULT_ADMIN } = require("./_lib");

const MAX_PRODUCTS = 60;
const str = (s, n) => String(s == null ? "" : s).slice(0, n);
const num = (v) => Math.max(0, Math.min(999999999, parseInt(v, 10) || 0));

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const ok = passwordOk(body.password);
  if (ok === "NO_PASSWORD") return res.status(500).json({ error: "Falta configurar ADMIN_PASSWORD en Vercel." });
  if (!ok) return res.status(401).json({ error: "Contraseña incorrecta." });

  const list = Array.isArray(body.products) ? body.products : null;
  if (!list || list.length > MAX_PRODUCTS) return res.status(400).json({ error: "Lista de productos inválida." });
  let admin = String(body.admin || "").replace(/\D/g, "");
  if (admin.length < 9 || admin.length > 15) admin = DEFAULT_ADMIN;

  try {
    const [metaRaw] = await redis([["GET", KEY_META]]);
    const oldMeta = parse(metaRaw) || { order: [] };
    const oldIds = Array.isArray(oldMeta.order) ? oldMeta.order : [];

    // Fotos ya guardadas que el panel quiere conservar.
    const oldNeeded = new Set();
    list.forEach((p) => (p.imgs || []).forEach((s) => {
      const m = typeof s === "string" && s.match(/^\/api\/img\?id=(\d+)&i=(\d)/);
      if (m) oldNeeded.add(+m[1]);
    }));
    const oldData = {};
    if (oldNeeded.size) {
      const ids = [...oldNeeded];
      const rows = (await redis([["MGET", ...ids.map(keyProduct)]]))[0] || [];
      ids.forEach((id, i) => { oldData[id] = parse(rows[i]); });
    }

    const seen = new Set(), order = [], v = Date.now();
    let next = Math.max(0, ...oldIds, ...list.map((p) => parseInt(p.id, 10) || 0)) + 1;
    for (const p of list) {
      let id = parseInt(p.id, 10);
      if (!(id > 0) || seen.has(id)) id = next++;
      seen.add(id);
      const imgs = [];
      for (const s of (Array.isArray(p.imgs) ? p.imgs : []).slice(0, 3)) {
        if (typeof s !== "string") continue;
        if (/^data:image\/(jpeg|png|webp);base64,/.test(s) && s.length < 700000) { imgs.push(s); continue; }
        const m = s.match(/^\/api\/img\?id=(\d+)&i=(\d)/);
        const keep = m && oldData[+m[1]] && Array.isArray(oldData[+m[1]].imgs) ? oldData[+m[1]].imgs[+m[2]] : null;
        if (keep) imgs.push(keep);
      }
      const rec = { name: str(p.name, 120).trim(), desc: str(p.desc, 600).trim(), price: num(p.price), old: num(p.old), offer: str(p.offer, 160).trim(), imgs, v };
      if (!rec.name || !rec.price) return res.status(400).json({ error: "Cada producto necesita título y precio." });
      await redis([["SET", keyProduct(id), JSON.stringify(rec)]]);
      order.push(id);
    }
    const removed = oldIds.filter((id) => !seen.has(id));
    if (removed.length) await redis([["DEL", ...removed.map(keyProduct)]]);
    await redis([["SET", KEY_META, JSON.stringify({ admin, order, v })]]);
    return res.status(200).json(await readCatalog());
  } catch (e) {
    return sendError(res, e);
  }
};
