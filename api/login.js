// POST /api/login {password}: verifica la contraseña del administrador.
const { passwordOk } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido." });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const ok = passwordOk(body.password);
  if (ok === "NO_PASSWORD") return res.status(500).json({ error: "Falta configurar ADMIN_PASSWORD en Vercel." });
  if (!ok) {
    await new Promise((r) => setTimeout(r, 700)); // frena intentos repetidos
    return res.status(401).json({ error: "Contraseña incorrecta." });
  }
  return res.status(200).json({ ok: true });
};
