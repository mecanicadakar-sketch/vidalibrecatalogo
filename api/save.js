// POST /api/save {slug, password, settings:{name,color,admin,logo,removeLogo,newPassword}, products:[...]}
// Cada foto llega como data:image/... (nueva) o como /api/img?c=..&id=..&i=.. (ya guardada).
const { redis, parse, verifyAuth, getShop, slugify, newSlugOk, aliasKey, PLANS, planOf, hashPw, readCatalog, sendError, slugOf, shopKey, logoKey, metaKey, prodKey, stkKey } = require("./_lib");

const str = (s, n) => String(s == null ? "" : s).slice(0, n);
const num = (v) => Math.max(0, Math.min(999999999, parseInt(v, 10) || 0));

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const slug = slugOf(body.slug);
  try {
    const auth = await verifyAuth(slug, body.password);
    if (!auth) return res.status(401).json({ error: "Negocio o clave incorrectos." });
    const shop = auth.shop, staff = auth.staff;
    if (staff && !(staff.perms && staff.perms.cat)) return res.status(403).json({ error: "Tu usuario no tiene permiso para editar el catálogo." });

    const list = Array.isArray(body.products) ? body.products : null;
    const plan = PLANS[planOf(shop)];
    if (!list) return res.status(400).json({ error: "Lista de productos inválida." });
    if (list.length > plan.max) return res.status(400).json({ error: "Tu " + plan.name + " permite hasta " + plan.max + " artículos. Quitá algunos o pedí un plan mayor." });

    // Datos del negocio
    // El personal solo cambia productos: los datos del negocio, el logo y las claves quedan como están.
    const s = staff ? { name: shop.name, color: shop.color, admin: shop.admin, subtitle: shop.subtitle, welcome: shop.welcome, currency: shop.currency, orderTitle: shop.orderTitle, billing: shop.billing, ruc: shop.ruc, dir: shop.dir, tel: shop.tel, email: shop.email, resp: shop.resp }
      : body.settings && typeof body.settings === "object" ? body.settings : {};
    const next = Object.assign({}, shop);
    const name = str(s.name, 60).trim();
    if (name.length < 2) return res.status(400).json({ error: "Escribí el nombre del negocio." });
    next.name = name;
    // El enlace del catálogo sigue al nombre del comercio. Los enlaces anteriores siguen funcionando (alias).
    const aliasCmds = [];
    if (!shop.link || shop.name !== name) {
      const base = slugify(name), cur = shop.link || slug;
      if (base.length >= 2 && newSlugOk(base) && base !== cur) {
        let pick = "";
        for (let k = 1; k <= 20 && !pick; k++) {
          const cand = k === 1 ? base : base + "-" + k;
          if (cand === cur) { pick = cur; break; }
          if (!newSlugOk(cand)) continue;
          const [al] = await redis([["GET", aliasKey(cand)]]);
          if (!al && !(await getShop(cand))) pick = cand;
        }
        if (pick && pick !== cur) { aliasCmds.push(["SET", aliasKey(pick), slug]); next.link = pick; next.aliases = (shop.aliases || []).concat(pick); }
      } else if (!shop.link) next.link = cur;
    }
    next.color = /^#[0-9a-fA-F]{6}$/.test(s.color || "") ? s.color.toLowerCase() : shop.color || "#0f7a52";
    const admin = String(s.admin || "").replace(/\D/g, "");
    if (!staff && (admin.length < 9 || admin.length > 15)) return res.status(400).json({ error: "Revisá el WhatsApp: usá el código de país, por ejemplo 595981123456." });
    next.admin = admin;
    next.subtitle = str(s.subtitle, 30).trim() || "Catálogo";
    next.welcome = str(s.welcome, 220).trim();
    next.currency = str(s.currency, 8).trim() || "Gs.";
    next.orderTitle = str(s.orderTitle, 40).trim() || "Nuevo pedido";
    next.billing = s.billing !== false;
    next.ruc = str(s.ruc, 30).trim(); next.dir = str(s.dir, 120).trim(); next.tel = str(s.tel, 30).trim();
    next.email = str(s.email, 80).trim(); next.resp = str(s.resp, 80).trim();
    if (s.newPassword) {
      if (String(s.newPassword).length < 6) return res.status(400).json({ error: "La clave nueva debe tener al menos 6 caracteres." });
      next.pw = hashPw(s.newPassword); delete next.pwEnc;
    }
    const cmds = [];
    if (typeof s.logo === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(s.logo)) {
      if (s.logo.length > 350000) return res.status(413).json({ error: "El logo pesa demasiado." });
      cmds.push(["SET", logoKey(slug), s.logo]);
      next.hasLogo = true; next.lv = Date.now();
    } else if (s.removeLogo) {
      cmds.push(["DEL", logoKey(slug)]);
      next.hasLogo = false;
    }

    // Productos
    const [metaRaw] = await redis([["GET", metaKey(slug)]]);
    const oldMeta = parse(metaRaw) || {};
    const oldIds = (oldMeta.order || []).filter((n) => Number.isInteger(n));
    // El personal edita los productos que ya existen: no agrega ni elimina.
    if (staff) {
      const cur = new Set(oldIds), ids = list.map((p) => parseInt(p.id, 10));
      if (list.length !== oldIds.length || new Set(ids).size !== ids.length || ids.some((i) => !cur.has(i))) return res.status(403).json({ error: "El personal puede editar los productos, pero no agregar ni eliminar. Eso lo hace el gerente." });
    }
    const needed = new Set();
    list.forEach((p) => (Array.isArray(p.imgs) ? p.imgs : []).forEach((u) => {
      const m = typeof u === "string" && u.match(/^\/api\/img\?c=([a-z0-9-]+)&id=(\d+)&i=(\d)/);
      if (m && m[1] === slug) needed.add(+m[2]);
    }));
    const oldData = {};
    if (needed.size) {
      const ids = [...needed];
      const rows = (await redis([["MGET", ...ids.map((id) => prodKey(slug, id))]]))[0] || [];
      ids.forEach((id, i) => { oldData[id] = parse(rows[i]); });
    }

    const seen = new Set(), order = [], v = Date.now();
    let nextId = Math.max(0, parseInt(oldMeta.seq, 10) || 0, ...oldIds, ...list.map((p) => parseInt(p.id, 10) || 0)) + 1;
    for (const p of list) {
      let id = parseInt(p.id, 10);
      if (!(id > 0) || seen.has(id)) id = nextId++;
      seen.add(id);
      const imgs = [];
      for (const u of (Array.isArray(p.imgs) ? p.imgs : []).slice(0, plan.maxImgs)) {
        if (typeof u !== "string") continue;
        if (/^data:image\/(jpeg|png|webp);base64,/.test(u) && u.length < 200000) { imgs.push(u); continue; }
        const m = u.match(/^\/api\/img\?c=([a-z0-9-]+)&id=(\d+)&i=(\d)/);
        const keep = m && m[1] === slug && oldData[+m[2]] && Array.isArray(oldData[+m[2]].imgs) ? oldData[+m[2]].imgs[+m[3]] : null;
        if (keep) imgs.push(keep);
      }
      // Existencias: vacío = sin control de stock. Con número, se descuenta solo con cada pedido.
      // Si el gerente no tocó el número (stock0 = el que cargó el panel), no se pisa lo que ya descontaron los pedidos.
      const hasStock = p.stock !== null && p.stock !== undefined && String(p.stock).trim() !== "";
      const stock = hasStock ? Math.max(0, Math.min(999999, parseInt(String(p.stock).replace(/\D/g, ""), 10) || 0)) : null;
      const rec = { name: str(p.name, 120).trim(), desc: str(p.desc, 600).trim(), price: num(p.price), old: num(p.old), offer: str(p.offer, 160).trim(), imgs, track: stock !== null, out: p.out === true, v };
      if (!rec.name || !rec.price) return res.status(400).json({ error: "Cada producto necesita título y precio." });
      const stockCmds = [];
      if (stock === null) stockCmds.push(["DEL", stkKey(slug, id)]);
      else {
        const [curRaw] = await redis([["GET", stkKey(slug, id)]]);
        const untouched = curRaw != null && p.stock0 !== null && p.stock0 !== undefined && String(p.stock0).trim() !== "" && parseInt(p.stock0, 10) === stock;
        if (!untouched) stockCmds.push(["SET", stkKey(slug, id), String(stock)]);
      }
      await redis([["SET", prodKey(slug, id), JSON.stringify(rec)], ...stockCmds]);
      order.push(id);
    }
    const removed = oldIds.filter((id) => !seen.has(id));
    if (removed.length) await redis([["DEL", ...removed.map((id) => prodKey(slug, id))], ["DEL", ...removed.map((id) => stkKey(slug, id))]]);
    cmds.push(["SET", metaKey(slug), JSON.stringify({ order, v, seq: Math.max(nextId - 1, ...order) })]);
    cmds.push(["SET", shopKey(slug), JSON.stringify(next)]);
    await redis(cmds.concat(aliasCmds));
    return res.status(200).json(await readCatalog(slug, next));
  } catch (e) {
    return sendError(res, e);
  }
};
