# Catálogos en línea para varios comercios (GitHub + Vercel)

Cada comercio tiene su propio catálogo, con su nombre, logo, color, textos y clave. Vos (el dueño de la app) das de alta los comercios.

| Dirección | Quién la usa | Para qué |
|---|---|---|
| `/super` | Vos, el dueño | Crear comercios, cambiar claves, editar o eliminar |
| `/admin` | El gerente de cada comercio | Cargar productos, fotos, precios, logo, color y textos |
| `/cliente` | Los clientes | Ver el estado de sus pedidos con su código y su clave de cliente |
| `/c/identificador` | Los clientes | Ver el catálogo, elegir productos y enviar el pedido por WhatsApp |

## Puesta en marcha (una sola vez)

1. **GitHub:** subí todo el contenido de esta carpeta a tu repositorio (reemplazá los archivos anteriores). Debe quedar `catalogo.html`, `index.html`, `vercel.json`, `package.json` y las carpetas `admin`, `api` y `super`.
2. **Vercel:** el proyecto se actualiza solo al subir los archivos a GitHub.
3. **Base de datos:** en tu proyecto de Vercel, pestaña **Storage**, tiene que haber una base **Neon** (Postgres) conectada al proyecto. Al conectarla, Vercel agrega solo la variable `DATABASE_URL`. La app crea sus tablas sola la primera vez que se usa. (Si preferís Upstash Redis, también funciona.)
4. **Clave maestra:** en **Settings → Environment Variables** agregá `MASTER_PASSWORD` con la clave que usarás vos en `/super`. (Reemplaza a la variable `ADMIN_PASSWORD` de la versión anterior, que ya no se usa.)
5. **Redeploy:** en **Deployments**, menú (⋯) del último despliegue, **Redeploy**. Sin este paso, las variables nuevas no se aplican.
6. Entrá a `https://TU-PROYECTO.vercel.app/super`, ingresá con la clave maestra y creá el primer comercio.

## Número de comercio
- Al crear un comercio en `/super`, la app le asigna un **número de comercio** al azar, con formato `CMX-35847`, que no se repite y no cambia. Aparece en la lista de `/super`, en los datos para entregar al gerente y en el panel del gerente (debajo de "Administrador"). Los comercios anteriores reciben su número la primera vez que abrís `/super`.
- El número sirve para identificar al comercio (por ejemplo, al cobrar o dar soporte). El gerente **entra a `/admin` con ese número de comercio** (CMX-xxxxx) y su clave; el identificador solo forma el enlace del catálogo. Los comercios viejos que aún no tienen número pueden entrar una vez con su identificador y se les asigna uno.

## Cómo se da de alta un comercio
1. En `/super`, escribí el nombre del negocio. El identificador se completa solo (podés cambiarlo).
2. Dejá la clave que sugiere la app o escribí otra, y tocá **Crear comercio**.
3. Aparecen los datos para entregar al gerente: enlace del catálogo, enlace del panel, número de comercio (usuario) y clave. Tocá **Copiar datos** y mandáselos. Después, en la lista de comercios, el botón **Ver clave** vuelve a mostrar esos datos con la clave inicial. Si el gerente cambia su propia clave, deja de verse (usá **Cambiar clave** para generar otra). Si cambiás `MASTER_PASSWORD`, tampoco se podrán ver las claves guardadas hasta ese momento.
   Debajo hay un botón **Enviar datos de la empresa por WhatsApp**: abre WhatsApp con el mensaje armado (número de comercio, enlaces, identificador y clave) y el número del gerente ya cargado (el que pusiste al crear el comercio; podés cambiarlo ahí mismo). En la lista de comercios, cada uno tiene su botón **Enviar datos de la empresa**.
4. El gerente entra a `/admin` con su N.º de comercio y clave. Lo primero que tiene que cargar es el **WhatsApp que recibe los pedidos** (si no se lo cargó al crear el comercio), y después personaliza todo y toca **Guardar y publicar**.

## Códigos de pedido y de cliente
- Cuando un cliente toca **Enviar pedido**, la app guarda el pedido y le asigna un **código de pedido** (`P-0001`, `P-0002`, …) y un **código de cliente** (`CLX-24523`, `CLX-80317`, …). Los pedidos se numeran en orden, por comercio. Los códigos de cliente son al azar, con formato `CLX-24523`, y no se repiten dentro del comercio. Cada cliente recibe su código **una sola vez** y lo conserva en todos sus pedidos. Los clientes que ya tenían código (C-0001, C-482715, etc.) lo conservan y siguen entrando igual.
- El cliente ve los dos códigos en pantalla (no se le crea clave de acceso; eso lo hace el gerente) y recién después toca **Enviar por WhatsApp**. El mensaje llega con los códigos incluidos.
- Si el mismo cliente vuelve a pedir, conserva su código. Se lo reconoce por su RUC o C.I. (o por su teléfono si no pone RUC), aunque pida desde otro celular. En su propio celular, la app le recuerda los datos y su código.
- Si por algún problema de internet no se puede registrar el pedido, el cliente puede enviarlo igual por WhatsApp, pero sin código.
- En el panel del gerente, las pestañas **Pedidos** y **Clientes** muestran todo ordenado por código. Se puede buscar por código, nombre o RUC, ver el detalle de cada pedido, cambiar su estado (nuevo, preparando, entregado, cancelado), escribirle al cliente por WhatsApp y descargar la lista para Excel (CSV).
- Si se elimina un comercio desde `/super`, se borran también sus pedidos y clientes.

## Planes y venta de la app (`/planes`)
- En la portada, el botón **Adquirir la App** abre la página de planes. Al tocar **Elegir Plan**, se abre WhatsApp hacia +595975635770 con la solicitud ya escrita (plan, y nombre y negocio si el interesado los completó).

| | Plan A Gratuito | Plan B Emprendedor | Plan C Empresario |
|---|---|---|---|
| Precio | Gratis | 50.000 Gs. | 100.000 Gs. |
| Artículos | hasta 10 | hasta 100 | ilimitados (tope técnico: 1000) |
| Fotos por artículo | 1 | hasta 3 | hasta 5 |
| Portal "Mis pedidos" y clave de cliente | No | Sí | Sí |

- Los límites **se cumplen en la app**. Al crear un comercio en `/super` elegís su plan (por defecto, Gratuito) y lo cambiás cuando quieras con **Editar**. Los comercios creados antes de esta versión quedan con el Plan C.
- En el **Plan A** no se crean claves de cliente: el formulario del pedido no pide clave, el catálogo no ofrece "Ver mis pedidos", el gerente no ve el campo de clave en **Clientes** y el portal `/cliente` responde que no está disponible. El cliente igual recibe su código de pedido y de cliente, y el gerente igual ve todo en su panel.
- Si un comercio pasa de plan A a B o C, sus clientes reciben la clave en su próximo pedido, o el gerente se la genera en **Clientes**.
- Si un comercio baja de plan y tiene más fotos o artículos de los permitidos, no puede publicar hasta ajustarlos.
- Para cambiar los precios, abrí `planes/index.html` y editá el campo `price` de cada plan. El número de WhatsApp está en `WA`, al principio del script.

## Ubicación para el delivery
- En el formulario del pedido hay un campo **Ubicación para el delivery (Google Maps)**. El cliente puede pegar un enlace de Google Maps o tocar **Usar mi ubicación actual** (el celular le pide permiso).
- La ubicación viaja en el mensaje de WhatsApp y queda guardada en el pedido y en el cliente. En el panel aparece como **Abrir en Google Maps**, y también sale en los archivos CSV.
- El campo es opcional y se muestra aunque el comercio no pida datos de factura.

## Portal del cliente (`/cliente`)
- En la portada hay un botón **Soy cliente: ver mis pedidos**. El cliente entra con dos datos que **le entrega el comercio**: **Usuario** (su código de cliente, por ejemplo `CLX-24523`) y **Clave de acceso**. Si entra desde el enlace `/cliente?c=identificador`, el comercio ya viene cargado.
- **No se puede entrar con el RUC / C.I.** ni con el nombre: solo con el código y la clave. Así nadie puede ver los datos de otra persona sabiendo su RUC.
- **Quién crea el acceso:** solo el gerente. Cuando un cliente hace un pedido, la app le asigna su código, pero **no** le crea clave. El gerente, desde **Clientes**, tiene dos caminos: crear al cliente en **Nuevo cliente** (usuario y clave se crean juntos) o tocar **Enviar datos** en su ficha (si no tiene clave, la crea y se la manda por WhatsApp).
- Un pedido público no modifica los datos de un cliente ya registrado (solo completa lo que esté vacío). Los datos que escribió el cliente en ese pedido se ven igual en el pedido. El gerente corrige la ficha con **Editar**.
- El cliente ve sus pedidos con productos, total y estado, y puede escribirle al comercio por WhatsApp.
- Plan A: no incluye este portal.

## Fichas de clientes (panel del gerente)
- En **Clientes → Nuevo cliente** se cargan nombre, RUC o C.I., teléfono, dirección, correo y (en planes B y C) la clave.
- Cada ficha tiene: **Enviar datos** (abre WhatsApp al teléfono del cliente con el enlace del catálogo, su código y, en planes B y C, el enlace de "Mis pedidos" con su clave; si el cliente todavía no tiene clave, la genera), **Editar** (todos los datos, incluida la ubicación) y **Eliminar** (pide confirmación; los pedidos anteriores se conservan en la pestaña Pedidos).

## Qué puede editar cada gerente
- Nombre del negocio, logo, color principal y WhatsApp que recibe los pedidos.
- Texto debajo del nombre, mensaje de bienvenida, moneda y título del pedido.
- Pedir o no los datos de factura.
- Productos: título, descripción, precio, precio anterior, oferta, hasta 5 fotos (según el plan) y orden.
- Su propia clave.
- Ver y gestionar pedidos y clientes (pestañas Pedidos y Clientes).
- Enviar el catálogo por WhatsApp a un cliente: elige de la lista **Cliente registrado** (los que dejaron su teléfono al pedir) y el número se carga solo, o escribe otro número a mano.

## Si algo falla
- **"Falta conectar la base de datos":** en **Settings → Environment Variables** tiene que aparecer `DATABASE_URL` (o `POSTGRES_URL`) con los entornos Production y Preview marcados. Después hacé el paso 5.
- **"No se pudo acceder a la base de datos":** abrí la pestaña **Logs** de Vercel, buscá la línea "Error de almacenamiento" y pasame el texto.
- **"Falta configurar MASTER_PASSWORD":** revisá el paso 4 y repetí el paso 5.
- **Dominio propio** (por ejemplo `catalogo.tudominio.com`): se agrega en **Settings → Domains**.

## Códigos de artículo

Cada producto muestra su código en el editor: **Artículo P-0001**, P-0002, etc. El código se asigna al crearlo y no se reutiliza aunque se borre el producto.

## Clientes que ya compraron antes

En el formulario del pedido hay un campo **Código de cliente** (ej. `CLX-24523`). Si el código existe, se ocultan los datos de facturación, se muestra "Cliente reconocido: Ma*** Gó***" (nombre enmascarado, sin mostrar datos personales) y el pedido se registra con los datos ya guardados en la ficha. Si el cliente ya compró desde el mismo celular, el código se carga solo. Un código inexistente se rechaza.
