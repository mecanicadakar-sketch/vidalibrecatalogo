// Utilidades compartidas. El guion bajo evita que Vercel lo publique como ruta.
const crypto = require("crypto");

function storeConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return { url, token };
}

// Ejecuta varios comandos Redis en una sola llamada (Upstash REST /pipeline).
async function redis(commands) {
  const { url, token } = storeConfig();
  if (!url || !token) throw new Error("NO_STORE");
  const r = await fetch(url.replace(/\/$/, "") + "/pipeline", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error("STORE_HTTP_" + r.status);
  const out = await r.json();
  return out.map((o) => {
    if (o && o.error) throw new Error("STORE_" + o.error);
    return o ? o.result : null;
  });
}

function sha(s) {
  return crypto.createHash("sha256").update(String(s)).digest();
}
function passwordOk(candidate) {
  const real = process.env.ADMIN_PASSWORD;
  if (!real) return "NO_PASSWORD";
  return crypto.timingSafeEqual(sha(candidate || ""), sha(real));
}

const DEFAULT_ADMIN = "595975635770";
const KEY_META = "vl:meta";
const keyProduct = (id) => "vl:p:" + id;

function parse(s) {
  try { return JSON.parse(s); } catch (e) { return null; }
}

// Catálogo público: sin las fotos en base64, solo con sus direcciones.
async function readCatalog() {
  const [metaRaw] = await redis([["GET", KEY_META]]);
  const meta = parse(metaRaw) || { admin: DEFAULT_ADMIN, order: [] };
  const order = Array.isArray(meta.order) ? meta.order : [];
  let rows = [];
  if (order.length) rows = await redis([["MGET", ...order.map(keyProduct)]]).then((r) => r[0] || []);
  const products = [];
  order.forEach((id, i) => {
    const p = parse(rows[i]);
    if (!p) return;
    const n = Array.isArray(p.imgs) ? p.imgs.length : 0;
    const imgs = [];
    for (let k = 0; k < n && k < 3; k++) imgs.push("/api/img?id=" + id + "&i=" + k + "&v=" + (p.v || 0));
    products.push({ id, name: p.name || "", desc: p.desc || "", price: p.price || 0, old: p.old || 0, offer: p.offer || "", imgs });
  });
  return { admin: meta.admin || DEFAULT_ADMIN, products };
}

function sendError(res, e) {
  const m = String((e && e.message) || e);
  if (m === "NO_STORE") return res.status(500).json({ error: "Falta conectar el almacenamiento (Upstash Redis) en Vercel." });
  return res.status(500).json({ error: "No se pudo acceder al almacenamiento. Intentá de nuevo." });
}

module.exports = { redis, passwordOk, readCatalog, sendError, parse, KEY_META, keyProduct, DEFAULT_ADMIN };
