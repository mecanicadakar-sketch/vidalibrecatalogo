// POST /api/super {password, action, ...}: panel del dueño de la app (alta y baja de negocios).
const { redis, parse, masterOk, ownerOk, googleSession, GOOGLE_CLIENT_ID, ownerMail, encText, decText, checkPw, newShopNum, numKey, PLANS, planOf, hashPw, newSlugOk, slugOf, aliasKey, sendError, KEY_SHOPS, shopKey, logoKey, metaKey, prodKey, custKey, custIdx, ordKey, seqKey, ordersSet, custsSet } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const b = req.body && typeof req.body === "object" ? req.body : {};
  // Entrar con Google: se valida el token con Google y solo pasa el correo del dueño (OWNER_EMAIL).
  if (b.action === "google") {
    try {
      if (!process.env.MASTER_PASSWORD) return res.status(500).json({ error: "Falta configurar MASTER_PASSWORD en Vercel." });
      if (!ownerMail()) return res.status(500).json({ error: "Para entrar con Google falta configurar OWNER_EMAIL en Vercel." });
      const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(String(b.credential || "")));
      const t = r.ok ? await r.json() : null;
      const good = t && t.aud === GOOGLE_CLIENT_ID && String(t.email_verified) === "true" && /^(https:\/\/)?accounts\.google\.com$/.test(t.iss || "") && Number(t.exp) * 1000 > Date.now() && String(t.email || "").toLowerCase() === ownerMail();
      if (!good) { await new Promise((x) => setTimeout(x, 700)); return res.status(401).json({ error: "Ese correo de Google no tiene acceso al panel del dueño." }); }
      return res.status(200).json({ ok: true, token: googleSession(), email: ownerMail() });
    } catch (e) { return res.status(502).json({ error: "No se pudo validar con Google. Probá de nuevo." }); }
  }
  const ok = ownerOk(b.email, b.password);
  if (ok === "NO_PASSWORD") return res.status(500).json({ error: "Falta configurar MASTER_PASSWORD en Vercel." });
  if (!ok) {
    await new Promise((r) => setTimeout(r, 700));
    return res.status(401).json({ error: "Correo o clave incorrectos." });
  }
  try {
    const action = b.action;
    if (action === "list") return res.status(200).json({ shops: await listShops() });

    if (action === "create") {
      const slug = String(b.slug || "").toLowerCase().trim();
      const name = String(b.name || "").trim().slice(0, 60);
      const pass = String(b.newPassword || "");
      if (!newSlugOk(slug)) return res.status(400).json({ error: "El identificador debe tener de 2 a 31 letras minúsculas, números o guiones, y no ser una palabra reservada." });
      if (name.length < 2) return res.status(400).json({ error: "Escribí el nombre del negocio." });
      if (pass.length < 6) return res.status(400).json({ error: "La clave debe tener al menos 6 caracteres." });
      if (await passTaken(pass, "")) return res.status(409).json({ error: "Esa clave ya la usa otro comercio. Generá una distinta." });
      const [exists] = await redis([["GET", shopKey(slug)]]);
      const [aliasTaken] = await redis([["GET", aliasKey(slug)]]);
      if (exists || aliasTaken) return res.status(409).json({ error: "Ya existe un negocio con ese identificador." });
      const admin = String(b.admin || "").replace(/\D/g, "");
      const num = await newShopNum();
      const shop = { name, num, plan: PLANS[b.plan] ? b.plan : "gratis", color: "#0f7a52", admin: admin.length >= 9 && admin.length <= 15 ? admin : "", hasLogo: false, lv: 0, pw: hashPw(pass), pwEnc: encText(pass), created: Date.now(), ...companyFields(b) };
      await redis([["SET", shopKey(slug), JSON.stringify(shop)], ["SADD", KEY_SHOPS, slug], ["SET", numKey(num), slug]]);
      return res.status(200).json({ shops: await listShops() });
    }

    const slug = slugOf(b.slug);
    const [raw] = slug ? await redis([["GET", shopKey(slug)]]) : [null];
    const shop = parse(raw);
    if (!shop) return res.status(404).json({ error: "No existe ese negocio." });

    if (action === "showpw") {
      const pw = decText(shop.pwEnc);
      if (!pw) return res.status(404).json({ error: "La clave inicial ya no está disponible (el gerente la cambió). Usá Cambiar clave para generar una nueva." });
      return res.status(200).json({ pw });
    }
    if (action === "update") {
      const name = String(b.name || "").trim().slice(0, 60);
      if (name.length < 2) return res.status(400).json({ error: "Escribí el nombre del negocio." });
      const admin = String(b.admin || "").replace(/\D/g, "");
      shop.name = name;
      if (PLANS[b.plan]) shop.plan = b.plan;
      if (admin.length >= 9 && admin.length <= 15) shop.admin = admin;
      Object.assign(shop, companyFields(b));
      await redis([["SET", shopKey(slug), JSON.stringify(shop)]]);
      return res.status(200).json({ shops: await listShops() });
    }
    if (action === "reset") {
      const pass = String(b.newPassword || "");
      if (pass.length < 6) return res.status(400).json({ error: "La clave debe tener al menos 6 caracteres." });
      if (await passTaken(pass, slug)) return res.status(409).json({ error: "Esa clave ya la usa otro comercio. Generá una distinta." });
      shop.pw = hashPw(pass); shop.pwEnc = encText(pass);
      await redis([["SET", shopKey(slug), JSON.stringify(shop)]]);
      return res.status(200).json({ shops: await listShops() });
    }
    if (action === "delete") {
      const [metaRaw] = await redis([["GET", metaKey(slug)]]);
      const order = (parse(metaRaw) || {}).order || [];
      const [oCodes, cCodes] = await redis([["SMEMBERS", ordersSet(slug)], ["SMEMBERS", custsSet(slug)]]);
      const custRows = (cCodes || []).length ? (await redis([["MGET", ...cCodes.map((c) => custKey(slug, c))]]))[0] || [] : [];
      const idxKeys = custRows.map(parse).filter((c) => c && c.idx).map((c) => custIdx(slug, c.idx));
      const dels = [shopKey(slug), logoKey(slug), metaKey(slug), ordersSet(slug), custsSet(slug), seqKey(slug, "cust"), seqKey(slug, "ord")]
        .concat(order.map((id) => prodKey(slug, id)), (oCodes || []).map((c) => ordKey(slug, c)), (cCodes || []).map((c) => custKey(slug, c)), idxKeys);
      await redis([["DEL", ...dels.concat(shop.num ? [numKey(shop.num)] : [], (shop.aliases || []).map(aliasKey))], ["SREM", KEY_SHOPS, slug]]);
      return res.status(200).json({ shops: await listShops() });
    }
    return res.status(400).json({ error: "Acción desconocida." });
  } catch (e) {
    return sendError(res, e);
  }
};

// Cada comercio debe tener una clave distinta a la de los demás.
async function passTaken(pass, exceptSlug) {
  const [slugs] = await redis([["SMEMBERS", KEY_SHOPS]]);
  const list = (slugs || []).filter((x) => x !== exceptSlug);
  if (!list.length) return false;
  const rows = (await redis([["MGET", ...list.map(shopKey)]]))[0] || [];
  return rows.map(parse).some((s) => s && (s.pwEnc ? decText(s.pwEnc) === pass : checkPw(pass, s.pw)) );
}

// Datos de la empresa que carga el dueño (los mismos que el gerente ve en Configuración).
const clip = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
function companyFields(b) { return { ruc: clip(b.ruc, 30), dir: clip(b.dir, 120), email: clip(b.email_shop, 80), resp: clip(b.resp, 80) }; }
async function listShops() {
  const [slugs] = await redis([["SMEMBERS", KEY_SHOPS]]);
  const list = (slugs || []).slice().sort();
  if (!list.length) return [];
  const rows = (await redis([["MGET", ...list.map(shopKey)]]))[0] || [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const slug = list[i];
    const s = parse(rows[i]);
    // Comercios anteriores a esta versión: se les asigna su número una sola vez.
    if (s && !s.num) {
      s.num = await newShopNum();
      await redis([["SET", shopKey(slug), JSON.stringify(s)], ["SET", numKey(s.num), slug]]);
    }
    if (s) out.push({ slug, link: s.link || slug, pw: decText(s.pwEnc), hasPw: !!s.pwEnc, num: s.num || "", plan: planOf(s), name: s.name || slug, admin: s.admin || "", color: s.color || "", hasLogo: !!s.hasLogo, created: s.created || 0, ruc: s.ruc || "", dir: s.dir || "", email: s.email || "", resp: s.resp || "" });
  }
  return out;
}
