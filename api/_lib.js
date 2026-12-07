// Utilidades compartidas. El guion bajo evita que Vercel lo publique como ruta.
const crypto = require("crypto");

// ---------- Almacenamiento ----------
// Usa Neon (Postgres) si Vercel pasó una variable DATABASE_URL / POSTGRES_URL.
// Si no, usa Upstash Redis (KV_REST_API_URL / UPSTASH_REDIS_REST_URL).
function pgUrl() {
  const e = process.env;
  if (e.DATABASE_URL) return e.DATABASE_URL;
  if (e.POSTGRES_URL) return e.POSTGRES_URL;
  // Vercel permite agregar un prefijo a los nombres (por ejemplo STORAGE_DATABASE_URL).
  const k = Object.keys(e).find((n) => /(DATABASE_URL|POSTGRES_URL)$/.test(n) && !/UNPOOLED|NON_POOLING|NO_SSL/.test(n));
  return k ? e[k] : "";
}
function upstashConfig() {
  const e = process.env;
  let url = e.KV_REST_API_URL || e.UPSTASH_REDIS_REST_URL;
  let token = e.KV_REST_API_TOKEN || e.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    const re = /(KV_REST_API_URL|UPSTASH_REDIS_REST_URL)$/;
    const u = Object.keys(e).find((k) => re.test(k));
    if (u) {
      const base = u.replace(re, "");
      const tk = Object.keys(e).find((k) => k.startsWith(base) && /(KV_REST_API_TOKEN|UPSTASH_REDIS_REST_TOKEN)$/.test(k));
      url = e[u]; token = tk ? e[tk] : token;
    }
  }
  return { url, token };
}

// --- Neon (Postgres): dos tablas simples, claves/valores y conjuntos ---
let sqlFn = null, tablesReady = null;
async function pgQuery(text, params) {
  if (!sqlFn) {
    const { neon } = require("@neondatabase/serverless");
    sqlFn = neon(pgUrl());
  }
  const out = typeof sqlFn.query === "function" ? await sqlFn.query(text, params || []) : await sqlFn(text, params || []);
  return Array.isArray(out) ? out : (out && out.rows) || [];
}
function ensureTables() {
  if (!tablesReady) {
    tablesReady = (async () => {
      await pgQuery("CREATE TABLE IF NOT EXISTS vl_kv (k text PRIMARY KEY, v text NOT NULL)");
      await pgQuery("CREATE TABLE IF NOT EXISTS vl_set (s text NOT NULL, m text NOT NULL, PRIMARY KEY (s, m))");
    })().catch((e) => { tablesReady = null; throw e; });
  }
  return tablesReady;
}
const marks = (n, from) => Array.from({ length: n }, (_, i) => "$" + (i + from)).join(",");
async function pgCommand([op, ...a]) {
  if (op === "GET") { const r = await pgQuery("SELECT v FROM vl_kv WHERE k = $1", [a[0]]); return r.length ? r[0].v : null; }
  if (op === "SET") { await pgQuery("INSERT INTO vl_kv (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [a[0], a[1]]); return "OK"; }
  if (op === "DEL") {
    if (!a.length) return 0;
    await pgQuery("DELETE FROM vl_kv WHERE k IN (" + marks(a.length, 1) + ")", a);
    await pgQuery("DELETE FROM vl_set WHERE s IN (" + marks(a.length, 1) + ")", a);
    return a.length;
  }
  if (op === "INCR") {
    const r = await pgQuery("INSERT INTO vl_kv (k, v) VALUES ($1, '1') ON CONFLICT (k) DO UPDATE SET v = ((vl_kv.v)::bigint + 1)::text RETURNING v", [a[0]]);
    return parseInt(r[0].v, 10);
  }
  if (op === "INCRBY") {
    const n = parseInt(a[1], 10) || 0;
    const r = await pgQuery("INSERT INTO vl_kv (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = ((vl_kv.v)::bigint + $3::bigint)::text RETURNING v", [a[0], String(n), n]);
    return parseInt(r[0].v, 10);
  }
  if (op === "MGET") {
    if (!a.length) return [];
    const r = await pgQuery("SELECT k, v FROM vl_kv WHERE k IN (" + marks(a.length, 1) + ")", a);
    const m = new Map(r.map((x) => [x.k, x.v]));
    return a.map((k) => (m.has(k) ? m.get(k) : null));
  }
  if (op === "SADD") { await pgQuery("INSERT INTO vl_set (s, m) VALUES ($1, $2) ON CONFLICT DO NOTHING", [a[0], a[1]]); return 1; }
  if (op === "SREM") { await pgQuery("DELETE FROM vl_set WHERE s = $1 AND m = $2", [a[0], a[1]]); return 1; }
  if (op === "SMEMBERS") { const r = await pgQuery("SELECT m FROM vl_set WHERE s = $1", [a[0]]); return r.map((x) => x.m); }
  throw new Error("STORE_COMANDO_" + op);
}

// Ejecuta una lista de comandos (GET, SET, DEL, MGET, SADD, SREM, SMEMBERS) y devuelve sus resultados.
async function redis(commands) {
  if (pgUrl()) {
    await ensureTables();
    const out = [];
    for (const c of commands) out.push(await pgCommand(c));
    return out;
  }
  const { url, token } = upstashConfig();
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

function parse(s) {
  try { return JSON.parse(s); } catch (e) { return null; }
}

// ---- Claves ----
function sha(s) { return crypto.createHash("sha256").update(String(s)).digest(); }
function masterOk(candidate) {
  const real = process.env.MASTER_PASSWORD;
  if (!real) return "NO_PASSWORD";
  return crypto.timingSafeEqual(sha(candidate || ""), sha(real));
}
// Acceso del dueño: clave maestra y, si está definido OWNER_EMAIL en Vercel, también el correo.
// También vale una sesión firmada que se entrega al entrar con Google (g1.<vence>.<firma>), solo para OWNER_EMAIL.
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "515277941926-bcig3kn8uu8p18dfliaoboo8fr9rl44r.apps.googleusercontent.com";
const ownerMail = () => String(process.env.OWNER_EMAIL || "").trim().toLowerCase();
const sessSig = (exp) => crypto.createHmac("sha256", String(process.env.MASTER_PASSWORD || "")).update("owner|" + ownerMail() + "|" + exp).digest("hex");
function googleSession() {
  const exp = Date.now() + 12 * 3600 * 1000;
  return "g1." + exp + "." + sessSig(exp);
}
function ownerOk(email, candidate) {
  const real = process.env.MASTER_PASSWORD;
  if (!real) return "NO_PASSWORD";
  const c = String(candidate || "");
  if (c.indexOf("g1.") === 0) {
    const [, exp, sig] = c.split(".");
    if (!ownerMail() || !(Number(exp) > Date.now()) || !sig) return false;
    return crypto.timingSafeEqual(sha(sig), sha(sessSig(exp))) && crypto.timingSafeEqual(sha(String(email || "").trim().toLowerCase()), sha(ownerMail()));
  }
  const passOk = crypto.timingSafeEqual(sha(c), sha(real));
  const want = ownerMail();
  const mailOk = !want || crypto.timingSafeEqual(sha(String(email || "").trim().toLowerCase()), sha(want));
  return passOk && mailOk;
}
function hashPw(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + crypto.scryptSync(String(pw), salt, 32).toString("hex");
}
function checkPw(pw, stored) {
  const [salt, hash] = String(stored || "").split(":");
  if (!salt || !hash) return false;
  const a = crypto.scryptSync(String(pw || ""), salt, 32), b = Buffer.from(hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Texto recuperable (cifrado con una llave derivada de MASTER_PASSWORD): sirve para que el dueño o el
// gerente puedan volver a ver una clave que la app generó. Si MASTER_PASSWORD cambia, ya no se puede leer.
function encKey() { const m = process.env.MASTER_PASSWORD; return m ? crypto.createHash("sha256").update("vl-enc:" + m).digest() : null; }
function encText(t) {
  const k = encKey(); if (!k) return "";
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([c.update(String(t), "utf8"), c.final()]);
  return [iv.toString("hex"), c.getAuthTag().toString("hex"), ct.toString("hex")].join(":");
}
function decText(blob) {
  try {
    const k = encKey(); if (!k || !blob) return "";
    const [iv, tag, ct] = String(blob).split(":");
    const d = crypto.createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "hex")); d.setAuthTag(Buffer.from(tag, "hex"));
    return Buffer.concat([d.update(Buffer.from(ct, "hex")), d.final()]).toString("utf8");
  } catch (e) { return ""; }
}

// ---- Negocios ----
const RESERVED = new Set(["admin", "super", "api", "c", "www", "static", "assets"]);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;
const slugOf = (s) => { s = String(s || "").toLowerCase().trim(); return SLUG_RE.test(s) ? s : ""; };
const aliasKey = (s) => "vl:alias:" + s;
// El enlace público (/c/<enlace>) puede ser un alias del identificador interno: así los enlaces viejos siguen andando.
async function resolveSlug(c) {
  const s = slugOf(c);
  if (!s) return "";
  const [a] = await redis([["GET", aliasKey(s)]]);
  return a ? String(a) : s;
}
const slugify = (name) => String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 28);
const newSlugOk = (s) => SLUG_RE.test(s) && !RESERVED.has(s) && !/^(cmx|clx)-\d+$/.test(s);

// Planes de la app. Los negocios sin plan guardado (anteriores) quedan con el plan Empresario.
const PLANS = {
  gratis: { name: "Plan A · Gratuito", max: 10, maxImgs: 1, portal: false, staff: 0 },
  emprendedor: { name: "Plan B · Emprendedor", max: 100, maxImgs: 3, portal: true, staff: 2 },
  empresario: { name: "Plan C · Empresario", max: 1000, maxImgs: 5, portal: true, staff: 5 },
};
const planOf = (shop) => (shop && PLANS[shop.plan] ? shop.plan : "empresario");

const KEY_SHOPS = "vl:shops";
const shopKey = (slug) => "vl:shop:" + slug;
const logoKey = (slug) => "vl:logo:" + slug;
const metaKey = (slug) => "vl:" + slug + ":meta";
const prodKey = (slug, id) => "vl:" + slug + ":p:" + id;
const stkKey = (slug, id) => "vl:" + slug + ":stk:" + id; // existencias de un producto (solo si controla stock)
const custKey = (slug, code) => "vl:" + slug + ":cust:" + code;
const custIdx = (slug, key) => "vl:" + slug + ":cidx:" + key;
const ordKey = (slug, code) => "vl:" + slug + ":ord:" + code;
const seqKey = (slug, type) => "vl:" + slug + ":seq:" + type;
const ordersSet = (slug) => "vl:" + slug + ":orders";
const custsSet = (slug) => "vl:" + slug + ":custs";
const pad = (prefix, n) => prefix + "-" + String(n).padStart(4, "0");
const codeNum = (c) => parseInt(String(c).split("-")[1], 10) || 0;

// Código de cliente al azar (CLX-24523); los anteriores (C-0001, C-482715) siguen valiendo. Se revisa que no exista ya en ese comercio.
async function newCustCode(slug) {
  for (let i = 0; i < 20; i++) {
    const code = "CLX-" + crypto.randomInt(10000, 100000);
    const [taken] = await redis([["GET", custKey(slug, code)]]);
    if (!taken) return code;
  }
  throw new Error("No se pudo generar un código de cliente libre.");
}
// Número de comercio al azar (CMX-48213), único en toda la app. Se asigna una sola vez.
const numKey = (n) => "vl:num:" + n;
async function newShopNum() {
  for (let i = 0; i < 30; i++) {
    const n = "CMX-" + crypto.randomInt(10000, 100000);
    const [taken] = await redis([["GET", numKey(n)]]);
    if (!taken) return n;
  }
  throw new Error("No se pudo generar un número de comercio libre.");
}
async function getShop(slug) {
  if (!slug) return null;
  const [raw] = await redis([["GET", shopKey(slug)]]);
  return parse(raw);
}
// Acceso del gerente: con el N.º de comercio (CMX-48213). El identificador (slug) solo
// sirve para comercios viejos que todavía no tienen número (se les asigna al entrar).
async function resolveLogin(input) {
  const t = String(input || "").trim();
  const m = t.match(/^cmx[-\s]?(\d{1,10})$/i);
  if (m) {
    const [s] = await redis([["GET", numKey("CMX-" + m[1])]]);
    return s ? String(s) : null;
  }
  const slug = slugOf(t);
  const shop = await getShop(slug);
  return shop && !shop.num ? slug : null;
}
// Credencial: la clave del gerente sola, o "usuario" + SEP + "clave" para el personal.
const SEP = "\u001f";
async function verifyAuth(slug, cred) {
  const shop = await getShop(slugOf(slug));
  const c = String(cred == null ? "" : cred), i = c.indexOf(SEP);
  if (!shop) { checkPw(c, "00:00"); return null; }
  if (i < 0) return checkPw(c, shop.pw) ? { shop, staff: null } : null;
  const user = c.slice(0, i).trim().toLowerCase(), pass = c.slice(i + 1);
  const st = PLANS[planOf(shop)].staff > 0 ? (shop.staff || []).find((x) => x.user === user && x.active !== false) : null;
  if (!st) { checkPw(pass, "00:00"); return null; }
  return checkPw(pass, st.pw) ? { shop, staff: st } : null;
}
// Solo gerente: las acciones que no admiten personal usan esta (rechaza credenciales de personal).
async function verifyShop(slug, password) {
  const a = await verifyAuth(slug, password);
  return a && !a.staff ? a.shop : null;
}

// Catálogo público: sin fotos en base64, solo con sus direcciones.
async function readCatalog(slug, shop) {
  const [metaRaw] = await redis([["GET", metaKey(slug)]]);
  const meta = parse(metaRaw) || { order: [] };
  const order = Array.isArray(meta.order) ? meta.order : [];
  const seq = Math.max(parseInt(meta.seq, 10) || 0, ...order.map((x) => parseInt(x, 10) || 0));
  let rows = [];
  if (order.length) rows = await redis([["MGET", ...order.map((id) => prodKey(slug, id))]]).then((r) => r[0] || []);
  const products = [];
  const tracked = order.filter((id, i) => { const p = parse(rows[i]); return p && p.track; });
  const stk = {};
  if (tracked.length) {
    const sr = (await redis([["MGET", ...tracked.map((id) => stkKey(slug, id))]]))[0] || [];
    tracked.forEach((id, i) => { stk[id] = sr[i] == null ? 0 : Math.max(0, parseInt(sr[i], 10) || 0); });
  }
  order.forEach((id, i) => {
    const p = parse(rows[i]);
    if (!p) return;
    const n = Array.isArray(p.imgs) ? p.imgs.length : 0;
    const imgs = [];
    for (let k = 0; k < n && k < PLANS[planOf(shop)].maxImgs; k++) imgs.push("/api/img?c=" + slug + "&id=" + id + "&i=" + k + "&v=" + (p.v || 0));
    products.push({ id, name: p.name || "", desc: p.desc || "", price: p.price || 0, old: p.old || 0, offer: p.offer || "", imgs, stock: p.track ? stk[id] : null, off: !!p.out, out: !!p.out || (!!p.track && stk[id] <= 0) });
  });
  return {
    slug,
    num: shop.num || "",
    seq,
    name: shop.name || slug,
    color: shop.color || "#0f7a52",
    admin: shop.admin || "",
    link: shop.link || slug,
    ruc: shop.ruc || "", dir: shop.dir || "", tel: shop.tel || "",
    logo: shop.hasLogo ? "/api/logo?c=" + slug + "&v=" + (shop.lv || 0) : "",
    subtitle: shop.subtitle || "Catálogo",
    welcome: shop.welcome || "",
    currency: shop.currency || "Gs.",
    orderTitle: shop.orderTitle || "Nuevo pedido",
    billing: shop.billing !== false,
    plan: planOf(shop), planName: PLANS[planOf(shop)].name, maxProducts: PLANS[planOf(shop)].max, maxImgs: PLANS[planOf(shop)].maxImgs, portal: PLANS[planOf(shop)].portal,
    products,
  };
}

function sendError(res, e) {
  const m = String((e && e.message) || e);
  if (m === "NO_STORE") return res.status(500).json({ error: "Falta conectar la base de datos en Vercel (pestaña Storage, Neon) y volver a desplegar." });
  console.error("Error de almacenamiento:", m);
  return res.status(500).json({ error: "No se pudo acceder a la base de datos. Revisá los registros (Logs) en Vercel." });
}


// ---- Existencias ----
// reserveStock descuenta de forma atómica (INCRBY negativo). Si algún producto no alcanza, devuelve lo ya descontado y avisa cuál.
// lines: [{id, name, qty}] solo de productos que controlan stock. Devuelve {ok:true, applied:[{id,qty}]} o {ok:false, error}.
async function reserveStock(slug, lines) {
  const applied = [];
  for (const l of lines) {
    const left = (await redis([["INCRBY", stkKey(slug, l.id), -l.qty]]))[0];
    if (left < 0) {
      await redis([["INCRBY", stkKey(slug, l.id), l.qty]]);
      for (const a of applied) await redis([["INCRBY", stkKey(slug, a.id), a.qty]]);
      const have = Math.max(0, left + l.qty);
      return { ok: false, error: have <= 0 ? l.name + " se agotó. Sacalo del pedido." : "De " + l.name + " solo quedan " + have + ". Bajá la cantidad." };
    }
    applied.push({ id: l.id, qty: l.qty });
  }
  return { ok: true, applied };
}
// returnStock devuelve existencias solo a los productos que todavía controlan stock (clave existente).
async function returnStock(slug, applied) {
  const list = Array.isArray(applied) ? applied : [];
  if (!list.length) return;
  const cur = (await redis([["MGET", ...list.map((a) => stkKey(slug, a.id))]]))[0] || [];
  for (let i = 0; i < list.length; i++) if (cur[i] != null) await redis([["INCRBY", stkKey(slug, list[i].id), list[i].qty]]);
}

module.exports = {
  redis, parse, masterOk, ownerOk, googleSession, GOOGLE_CLIENT_ID, ownerMail, hashPw, checkPw, slugOf, newSlugOk, getShop, verifyShop, verifyAuth, resolveLogin, resolveSlug, slugify, aliasKey, readCatalog, sendError, encText, decText, newCustCode, newShopNum, numKey, PLANS, planOf,
  KEY_SHOPS, shopKey, logoKey, metaKey, prodKey, stkKey, reserveStock, returnStock, custKey, custIdx, ordKey, seqKey, ordersSet, custsSet, pad, codeNum,
};
