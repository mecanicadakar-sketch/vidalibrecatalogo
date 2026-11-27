# Catálogo Vida Libre (GitHub + Vercel)

Qué hace:
- `/` es el catálogo que ven los clientes. Eligen productos, completan los datos de factura y envían el pedido por WhatsApp.
- `/admin` es tu panel con contraseña. Cargás productos, fotos, precios y ofertas, tocás **Guardar y publicar** y los clientes lo ven al instante. No hay que subir archivos de nuevo.

## Puesta en marcha (una sola vez, unos 10 minutos)

1. **GitHub:** creá un repositorio nuevo y subí todo el contenido de esta carpeta (`index.html`, `logo.png`, `package.json`, carpetas `admin` y `api`).
2. **Vercel:** en vercel.com elegí **Add New → Project**, importá ese repositorio y tocá **Deploy**. No hace falta cambiar ninguna configuración.
3. **Almacenamiento (donde se guardan los productos):** en tu proyecto de Vercel entrá a la pestaña **Storage**, elegí **Upstash for Redis** (plan gratuito), creala y conectala a este proyecto. Vercel agrega solo las variables de conexión.
4. **Contraseña:** en **Settings → Environment Variables** agregá una variable llamada `ADMIN_PASSWORD` con la contraseña que quieras para el panel.
5. **Volvé a desplegar:** en la pestaña **Deployments**, abrí el menú (⋯) del último y elegí **Redeploy**. Las variables nuevas solo se aplican en un despliegue nuevo.
6. Entrá a `https://TU-PROYECTO.vercel.app/admin`, ingresá con tu contraseña y cargá tus productos.

## Uso diario
- Entrá a `/admin`, cambiá lo que necesites y tocá **Guardar y publicar**.
- En la parte de abajo del panel está **Enviar catálogo por WhatsApp**: escribís el número del cliente y se abre WhatsApp con el mensaje y el enlace listos.
- El número que recibe los pedidos se cambia en el panel, en "Pedidos por WhatsApp".

## Notas
- Las fotos se reducen solas para que carguen rápido en el celular. Hasta 3 por producto.
- Si ves el aviso "Falta conectar el almacenamiento", revisá el paso 3 y el paso 5. Si dice "Falta configurar ADMIN_PASSWORD", revisá los pasos 4 y 5.
- Si en el paso 3 las variables de Vercel tienen otros nombres, la app acepta `KV_REST_API_URL` / `KV_REST_API_TOKEN` o `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`.
- Guardá bien la contraseña y no la compartas. Quien la tenga puede cambiar tu catálogo.
- Para un dominio propio (por ejemplo `catalogo.tudominio.com`), agregalo en Vercel, en **Settings → Domains**.
