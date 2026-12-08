# Intranet Hanlo · Gestión de Cotizaciones

Next.js 16 (App Router) · React 19 · Supabase (Postgres, Auth, Storage) · CSS Modules · lucide-react

## Módulos

| Ruta | Qué hace |
|---|---|
| `/` | Dashboard: KPIs del mes, cotizaciones por mes, por estado, últimas cotizaciones |
| `Ctrl K` | Búsqueda global desde cualquier pantalla: cotizaciones, clientes, artículos, proveedores y accesos rápidos |
| `/reportes` | Reportes por periodo, agente y empresa: cotizado vs. aceptado, por agente, cliente, artículo y proveedor. Tablas ordenables y exportación a Excel |
| `/configuracion/importar` | Importador de la plantilla Excel con vista previa y validación fila por fila |
| `/cotizaciones` | Listado con búsqueda (cliente, RUC/DNI, número) y filtros por estado, agente y periodo |
| `/cotizaciones/nueva` | Editor: empresa, cliente, agente, moneda + T.C., forma de pago, lugar/fecha, validez, ítems del catálogo eligiendo proveedor y precio, margen interno |
| `/cotizaciones/[id]` | Detalle, cambio de estado, anulación con motivo, nueva versión, duplicar, historial |
| `/imprimir/cotizacion/[id]` | Vista A4 para imprimir o guardar como PDF |
| `/clientes` | Clientes: solo empresas con RUC (11 dígitos), contacto, categoría, récord comercial |
| `/articulos` | Catálogo con detalle, foto (lupa para verla en grande), línea, stock y precios por proveedor |
| `/proveedores` | Proveedores con RUC, contacto, línea de crédito y artículos que proveen |
| `/lineas` | Líneas de artículos |
| `/configuracion/*` | Solo admin: empresas, usuarios, agentes, tipos de cambio, formas de pago |

## Reglas de negocio (viven en la base de datos)

* Correlativo por empresa y serie (`COT-000001`), sin duplicados aunque dos usuarios guarden a la vez.
* Totales calculados por trigger (subtotal, IGV, total), con o sin IGV incluido.
* Estados: borrador → emitida → entregada → aceptada / rechazada / vencida. Anular exige motivo.
* Solo se editan cotizaciones en borrador o emitida. Para cambiar una entregada se crea una **nueva versión** (v2, v3) y la anterior queda como reemplazada.
* Las cotizaciones nunca se borran. Todo cambio de estado queda en el historial con usuario y fecha.
* Precio más alto: cuando un artículo tiene varios proveedores, se cotiza siempre con el precio de venta más alto entre ellos (validado en pantalla y en el servidor). El proveedor elegido solo define el costo y el margen. Para rebajar se usa la columna de descuento, que queda visible en la cotización.
* Los ítems guardan copia de descripción y precio: si cambia el catálogo, las cotizaciones antiguas no cambian.
* RLS: cualquier usuario autenticado lee; vendedores mantienen clientes, artículos, proveedores y cotizaciones; solo admin toca tablas del sistema.

## Puesta en marcha

1. Crear un proyecto en Supabase.
2. En el SQL Editor, pegar y ejecutar **`supabase/instalar_todo.sql`** (todas las migraciones juntas, en orden).
   Equivale a correr uno por uno los archivos de `supabase/migrations/`.
   (Opcional, datos de prueba: `supabase/seed.sql`; no lo corras si vas a cargar datos reales.)
3. En Supabase > Authentication > Sign In / Providers: desactivar "Allow new users to sign up" (los usuarios los crea el admin desde la intranet).
4. Copiar `.env.example` a `.env.local` y completar las llaves.
5. Instalar y crear el primer administrador:

```bash
npm install
node --env-file=.env.local scripts/crear-admin.mjs admin@empresa.com "Contraseña123" "Nombre Apellido"
npm run dev
```

### Si ya estaba instalado

Correr en el SQL Editor solo las migraciones nuevas, en orden. La última es **`20261103000000_blindaje.sql`** (resultado de las pruebas de error y rendimiento). Se puede correr más de una vez sin problema.

Si ya estaba instalado, correr también **`supabase/migrations/20261110000000_correcciones_revision.sql`** (correcciones de la revisión del 10/11/2026; se puede correr más de una vez).

Y después **`supabase/migrations/20261111000000_impresion_y_opciones.sql`** (11/11/2026: columna de impresión del logo por colores y fin del descuento por ítem; se puede correr más de una vez).

Y **`supabase/migrations/20261112000000_permiso_revistas.sql`** (12/11/2026: permiso "Revistas virtuales" para los roles).

Y **`supabase/migrations/20261118000000_tc_fijo_empresas_usuario_nuevos.sql`** (18/11/2026: tipo de cambio fijo por empresa, empresas por usuario y artículos nuevos; se puede correr más de una vez).

Y **`supabase/migrations/20261119000000_auditoria_empresas_tc.sql`** (19/11/2026: correcciones de la auditoría; requiere la anterior).

Y **`supabase/migrations/20261120000000_actividad_45_dias.sql`** (20/11/2026: el registro de actividad se guarda 45 días).

* Usuarios creados por fuera de la intranet nacen como vendedor **inactivo** (antes, con el registro abierto de Supabase, alguien podía crearse una cuenta de administrador).
* Solo los usuarios activos leen datos.
* Totales, número de cotización e IGV solo los calcula la base; el límite de venta usa el tipo de cambio fijo de la empresa (estándar 3.40, se cambia en Configuración > Empresas).
* Políticas de seguridad escritas para evaluarse una vez por consulta (listas, dashboard y editor mucho más rápidos con miles de registros).
* Tipo de cambio entre 1 y 10, ítems con descripción, fotos y logos solo con permiso de artículos.

## Roles y permisos

En **Configuración > Roles y permisos** el Administrador crea roles y marca qué puede hacer cada uno. Vienen tres:

| Rol | Para qué |
|---|---|
| **Administrador** (fijo) | Gerencia: todo, incluidos reportes, usuarios, roles y agentes. No se puede editar ni borrar. |
| **Vendedor** | Cotiza y ve solo lo suyo. |
| **Coordinador** | Ve todas las cotizaciones y aprueba, mantiene catálogo y precios, sube Excel y formas de pago. Sin reportes. |

Permisos disponibles: ver todas las cotizaciones, aprobar, clientes, artículos, importar Excel, formas de pago, empresas, reportes, registro de actividad y revistas virtuales. Crear clientes o artículos también se puede dar desde el agente comercial (vale cualquiera de los dos), y el límite de venta sigue siempre en el agente. Usuarios, roles y agentes son exclusivos del Administrador; un rol que no es Administrador tampoco puede cargar las hojas Usuarios y Agentes de la carga inicial.

Migración: `20261104000000_roles.sql` (los usuarios existentes quedan como Administrador o Vendedor según tenían). El permiso de revistas llega con `20261112000000_permiso_revistas.sql`.

## Pruebas

Antes de entregar se probaron 135 casos de error (accesos sin permiso por la pantalla y directo a la API, datos inválidos, Excel dañados, SUNAT caído o lento, sesión vencida, doble clic, rutas inexistentes) y el rendimiento con el volumen de un año de uso (5,000 artículos, 2,000 clientes, 6,000 cotizaciones, 45,000 ítems, 50,000 registros de actividad) y con 10 a 25 usuarios a la vez.

## Despliegue y dominio

* Vercel: importar el repo y cargar las mismas variables de entorno. Mientras no haya dominio queda en `hanlo-intranet.vercel.app`.
* Cuando tengan dominio: en Vercel > Domains agregar `intranet.sudominio.com` y crear el registro CNAME que indique Vercel. No hay que tocar código.
* En Supabase > Authentication > URL Configuration poner esa URL como Site URL.

## Evitar que Supabase se pause (plan gratis)

El plan gratis de Supabase pausa el proyecto tras 7 días sin uso. La ruta `/api/keepalive` hace una consulta real a la base y a Storage, y borra el registro de actividad de más de 45 días (el historial de cada cotización no se borra; para guardar algo más tiempo, Registro de actividad > Exportar Excel). La llama una vez al día **GitHub Actions** (`.github/workflows/keepalive.yml`), gratis en un repositorio privado.

1. En Vercel > Settings > Environment Variables agregar `CRON_SECRET` con un texto largo al azar y volver a desplegar.
2. En GitHub > el repositorio > Settings > Secrets and variables > Actions crear dos secretos:
   * `CRON_SECRET`: el mismo valor que en Vercel.
   * `INTRANET_URL`: `https://intranet.hanloinnova.com` (sin / al final).
3. En GitHub > Actions > "Keepalive diario" > **Run workflow** para probarlo. Debe terminar en verde con `"ok":true`.

Respaldo opcional desde cPanel > Cron Jobs (una vez al día):

```bash
curl -s -H "Authorization: Bearer EL_CRON_SECRET" https://intranet.hanloinnova.com/api/keepalive
```

## Agentes de venta, permisos y aprobaciones

* Cada agente (Configuración > Agentes) tiene: ID vendedor, **Crea cliente**, **Crea artículo** y **Límite S/ de venta**.
* El usuario del vendedor se vincula a su agente en Configuración > Usuarios; de ahí toma sus permisos.
* Sin "Crea cliente" ve los clientes en solo lectura. Sin "Crea artículo" ve artículos, precios, proveedores y líneas en solo lectura. Se valida también en la base de datos (RLS).
* Si una cotización supera el límite del vendedor (en soles), al emitirla queda **Por aprobar**. Un administrador la aprueba (pasa a Emitida) o la devuelve a borrador. El dashboard avisa cuántas hay pendientes.
* Los administradores no tienen límite.

## Listas de stock de proveedores

Configuración > Importar desde Excel > **Lista de stock de proveedor**:

* Se elige el proveedor (o se crea ahí mismo) y se sube su lista tal como la envía ("STOCK CLIENTES", AdminPlus, etc.).
* Formato "Promos" (CÓDIGO, ARTÍCULO, CÓDIGO SISTEMA, COLOR, STOCK, A PARTIR DE 500 / 50 / DE 1 A 49): precios unitarios por tramo; también lee las hojas REMATES y Ofertas.
* **IGV de la lista:** antes de importar siempre se pregunta si los precios de la lista incluyen IGV (no viene nada marcado). Como pista se muestra lo que dice el archivo ("LOS PRECIOS NO INCLUYEN IGV", "INCLUIDO IGV") o lo que se eligió la última vez para ese proveedor. Si incluyen IGV, se guardan sin IGV (÷ 1.18), porque el IGV se suma en la cotización.
* Formato "Tienda Publicitaria" (DESCRIPCION x PRODUCTO, DETALLE x CAJA, PU 500 A 1000, PU 50 A 499, 1 A 49): no trae códigos, así que se genera uno estable a partir del nombre (`TP-XXXXXXX`). Sus precios son unitarios. Si un producto aparece en dos hojas se carga una sola vez.
* Cada hoja es una **línea**. De cada producto se toma: código, nombre, empaque ("1000 UNID X CAJA"), descripción, foto incrustada, **stock por color** y precios **muestra / por ciento / por millar** (con el mínimo de unidades del encabezado).
* Artículos nuevos se crean; los existentes solo actualizan precio y stock de ese proveedor (no se pisa la descripción que hayas editado).
* Opción: lo que el proveedor ya no lista queda con stock 0.
* Al cotizar, el precio se elige por cantidad (muestra, ciento o millar) y siempre el **más alto entre proveedores**. Se elige el color y se avisa si no alcanza el stock.
* Empresa > **Margen %** (opcional): se suma al precio del proveedor al cotizar. En 0, se cotiza el precio del proveedor tal cual.

## Importación

Configuración > Importar desde Excel acepta:

* **El formato de la empresa** ("Información para cargar a la Base de Datos"): hojas Artículos (con foto pegada en la celda, hasta 4 proveedores con RUC y precio, STOCK), Proveedores, Clientes y AgentesVenta. Se descarga vacío desde la misma pantalla.
* La plantilla anterior de carga inicial (Empresa, Usuarios, Formas de pago, etc.).

El Excel se sube a un bucket privado de Storage (`importaciones`) y se analiza antes de guardar: muestra nuevos, actualizados y errores por fila.

**Archivos pesados:** si el Excel pesa más de 8 MB, el navegador reduce las fotos pegadas (máx. 1000 px, JPEG) antes de subirlo, sin tocar las celdas. Una lista de 314 MB queda en unos 13 MB. El límite después de optimizar es 45 MB; si aun así se pasa, dividir el archivo por hojas.

## Consultas SUNAT / RENIEC (opcional)

Con `DECOLECTA_TOKEN` (cuenta en https://decolecta.com) se activan:

* Botón **Buscar** junto al RUC/DNI en clientes, proveedores y empresas: completa razón social o nombre y dirección, y avisa si el RUC no está ACTIVO o HABIDO.

Sin el token todo funciona igual y esos botones no aparecen.

## Empresas por usuario, tipo de cambio y artículos nuevos (18/11/2026)

* **Empresas por usuario:** en Configuración > Usuarios cada usuario tiene una casilla por empresa (RUC). Solo cotiza con las marcadas (y activas); el Administrador, con todas. Quien tiene "Ver y editar las cotizaciones de todos" puede editar, emitir o anular las de cualquier empresa, pero para crear, duplicar o sacar una nueva versión necesita la empresa asignada. Una empresa nueva hay que marcarla a quien deba usarla.
* **Tipo de cambio:** ya no hay módulo de tipos de cambio ni SUNAT. Cada empresa tiene su T.C. fijo (estándar 3.40, entre 2.50 y 5.00) y toda cotización toma el vigente al guardarse. Para el límite de venta se usa el mayor entre el de la cotización y el de la empresa.
* **Artículos nuevos:** los que llegan al subir una lista de proveedor salen con la etiqueta "Nuevo" durante 15 días; los que ya existían nunca. En Artículos se filtran con "Solo nuevos". Los creados a mano no salen como nuevos.

## Interactividad en el editor

* Alta rápida de cliente sin salir de la cotización (con búsqueda RUC/DNI).
* "Último a este cliente": muestra el precio con que se le cotizó cada artículo la última vez.
* Precio más alto entre proveedores, validado en pantalla y en el servidor.

## Revistas virtuales (hanloinnova.com/revistas/nombre)

Menú **Web > Revistas virtuales** (Administrador y los roles con el permiso "Revistas virtuales"). Se sube el PDF de la campaña, se elige el nombre y queda en `hanloinnova.com/revistas/nombre`, para hojear en celular y computadora y compartir por WhatsApp (sale la portada como vista previa).

* El PDF se convierte en el navegador a una imagen JPG por página (unos 250 KB cada una; un PDF de 15 MB queda en ~2.5 MB).
* Todo se guarda en el cPanel, en `public_html/revistas/<nombre>/`. Ver la revista **no usa** Vercel ni Supabase: la sirve el hosting. La lista está en `public_html/revistas/index.json` (la web la puede leer para mostrar un listado de revistas en `hanloinnova.com/revistas/`).
* Se puede ocultar (muestra "ya no está disponible"), subir una versión nueva al mismo enlace o eliminar.

Configuración (una sola vez):

1. cPanel > **Seguridad > Manage API Tokens** > Create. Nombre `intranet-revistas`. Copiar el token (solo se muestra una vez).
2. Vercel > Settings > **Environment Variables**:
   * `CPANEL_URL` = `https://hanloinnova.com:2083` (si da error de certificado, usar la dirección del servidor con la que se entra al cPanel, ej. `https://servidor.hosting.com:2083`)
   * `CPANEL_USUARIO` = usuario del cPanel
   * `CPANEL_TOKEN` = el token
   * `REVISTAS_SITIO` = `https://hanloinnova.com`

   Luego **Redeploy**.

No hace falta tocar el `.htaccess` de la web: `hanloinnova.com/revistas/<nombre>` abre la carpeta directamente. La intranet no deja usar nombres que ya existan en `public_html/revistas`.

## Pendiente para siguientes fases

* Envío de la cotización por correo (Resend) y por WhatsApp.

## Catálogo de la web (20/11/2026)

La intranet publica `public_html/datos/catalogo.json` en el cPanel (mismas variables CPANEL_* que las revistas). La web hanloinnova.com lo lee desde su mismo dominio. Lleva solo código, nombre, detalle, empaque, línea, foto y la marca "Nuevo"; nunca precios, costos, proveedores, stock, clientes ni usuarios. Solo artículos activos de líneas activas.

Se publica solo al importar una lista de proveedor o la carga inicial, al crear, editar o borrar artículos y líneas y en la tarea diaria (`/api/keepalive`). También con el botón "Publicar en la web" de Artículos, que muestra la fecha de la última publicación. Antes de reescribir deja `catalogo.bak.json`, y si el catálogo saliera vacío no lo publica para no vaciar la web. Si el cPanel falla, lo que hizo el usuario se guarda igual.

## Clientes en la web (20/11/2026)

En Web > Clientes en la web (mismo permiso que Revistas virtuales) se manejan los logos de la cinta "Empresas que confían en nosotros" de hanloinnova.com: agregar con nombre y logo, cambiar el orden, ocultar, editar y quitar. No tiene relación con los clientes de las cotizaciones.

* El logo se prepara en el navegador: quita el fondo blanco de los bordes, recorta lo vacío y lo deja en PNG de 120 px de alto. Acepta PNG, JPG, WebP y SVG de hasta 1 MB; el SVG se convierte a PNG.
* En el cPanel: `public_html/datos/clientes/<nombre>-<versión>.png` y la lista `public_html/datos/clientes.json` (con `clientes.bak.json`). Al reemplazar un logo cambia el nombre del archivo y se borra el anterior.
* La primera vez que se abre la pantalla (si aún no existe clientes.json) copia sola los 12 logos que la web traía fijos desde hanloinnova.com/img/clientes. Si ya no se quiere alguno, se quita o se oculta.

## Portada de la web (20/11/2026)

En Web > Portada de la web (mismo permiso que Revistas virtuales) se cambian las 5 imágenes del lado derecho de la portada de hanloinnova.com y la etiqueta de abajo (hoy "Eco / Línea nature"). El título y el párrafo de la izquierda no cambian.

* Cada casillero (1 arriba a la izquierda, 2 arriba a la derecha, 3 al centro, 4 abajo a la izquierda, 5 abajo a la derecha) puede usar una imagen subida, la foto de un artículo por su código o la imagen de siempre.
* Las imágenes subidas se dejan en el navegador en JPG de 800 px de lado sobre fondo blanco y van a `public_html/datos/portada/<n>-<versión>.jpg`. Las que dejan de usarse se borran.
* Etiqueta: texto grande (12 letras) y pequeño (40). Vacíos, no se muestra. Enlace opcional a una revista publicada o a una categoría del catálogo.
* Se publica en `public_html/datos/portada.json` (con `portada.bak.json`). "Volver a la de siempre" lo borra y la web usa su portada original.


## Catálogo Global Promo Items (26/11/2026)

En Importar desde Excel, pestaña "Catálogo Global (XML)". Se suben juntos los XML que envía Global: `globalcatalog2.xml`, `globalstock.xml` y `globalprices.xml` (si llega también `globalcatalog.xml`, se ignora).

* El navegador lee los XML (unos 30 MB) y sube un JSON de unos 3 MB al bucket `importaciones`; el servidor lo revisa (`src/lib/global-xml.ts`) y usa el mismo importador de las listas Excel.
* Código del artículo: `GP` + referencia de Global (GP1011). Línea: la primera categoría de Global que no sea Novedades, Outlet, Marcas y similares.
* Foto: el enlace de Global (`cdn.globalpromoitems.com`), sin subir imágenes a Supabase.
* Precios aéreos con IGV, guardados sin IGV: muestra = primer tramo con precio, ciento = tramo de 100 (desde 100), millar = tramo de 1000 (desde 1000). Si el producto no se vende en 100, no lleva precio x ciento.
* Stock: solo lo disponible ya (`available = immediately`), por color y talla. "S/C" queda como ÚNICO.
* Al volver a importar se actualizan precios y stock; los nombres corregidos a mano no se pisan. No necesita migración.

## Crear artículo desde la cotización (26/11/2026)

En un ítem libre aparece "Crear artículo". Abre un formulario con descripción, detalle, línea (o una nueva), unidad, empaque, proveedor (o uno nuevo con RUC y razón social, con búsqueda en SUNAT si está activa), código del proveedor, precios (muestra, ciento y millar, con opción "incluyen IGV"), color, stock y foto. Al guardar, el ítem pasa a ser de catálogo.

* Lo pueden usar todos los usuarios. El código lo pone el sistema (HL0001, HL0002...).
* Antes de crear muestra los artículos con nombre parecido, con "Usar este" para no duplicar.
* Todo se crea de una vez en la base (`crear_articulo_rapido`). Si la línea o el RUC ya existen, se usan esos.
* Lo que crea quien no tiene permiso de artículos queda "Por revisar": se cotiza al momento, pero no sale en la web hasta que alguien con ese permiso lo apruebe en la ficha del artículo. En Artículos hay un filtro "Solo por revisar".
* Requiere la migración `20261127000000_articulo_desde_cotizacion.sql`.

## Clientes por vendedor (27/11/2026)

* Cada usuario ve y edita solo los clientes que registró (y los de las cotizaciones que puede ver). El Administrador y los roles con el permiso "Ver y editar los clientes de todos" (antes "Crear y editar clientes") ven todos.
* Todos pueden crear clientes. Contacto con nombre y apellido obligatorios.
* El RUC se puede repetir: cada vendedor tiene su registro y nadie le avisa que ya existe.
* Mismo contacto (mismo RUC y primer nombre + primer apellido, o mismo correo, o mismo teléfono; sin mayúsculas, tildes, ñ ni signos): el registro posterior de otro vendedor queda bloqueado. Sus cotizaciones quedan "Por aprobar" con el aviso "Esta empresa ya está registrada" (sin decir de quién). Al aprobar una, ese cliente queda autorizado; si luego cambia el contacto, se vuelve a revisar.
* El Administrador ve en la lista las marcas "Mismo contacto" y "RUC repetido", y en la ficha del cliente todos los registros de la empresa con su vendedor y contacto. Ahí también reasigna el vendedor.
* Los clientes que ya existían quedaron con el vendedor de su última cotización (los demás, sin vendedor) y autorizados.
* La cotización impresa dice "Atención: nombre apellido, cargo".
* Requiere la migración `20261128000000_clientes_por_vendedor.sql`.

## Proveedores de importación (27/11/2026)

* En la ficha del proveedor: "Importación (los productos llegan del exterior)" y "Días hábiles de entrega". El RUC 20602469515 (Global Promo Items) queda marcado con 10 días.
* Un artículo es importado cuando todos sus proveedores son de importación; si también lo tiene uno nacional, cuenta como nacional. `articulos.importado` y `articulos.dias_entrega` se calculan solos (triggers).
* Etiqueta "Importación" en la lista y ficha de artículos y en el catálogo de la cotización; filtro "Nacionales / Importados" en Artículos.
* En la cotización, si hay importados, aparece un aviso junto a "Tiempo de entrega" (el vendedor lo escribe; no se llena solo).
* La web recibe `importado` y `entrega_dias` por artículo en `catalogo.json`.
* Requiere la migración `20261129000000_proveedores_importacion.sql`.

## Unir artículos por color (07/12/2026)

Pedido del cliente: el mismo producto en varios colores debe ser un solo artículo y el color se elige en la cotización.

* La migración `20261208000000_unir_colores.sql` crea `unir_colores(p_aplicar)`. En el SQL Editor: `select * from unir_colores(false);` muestra la vista previa y `select * from unir_colores(true);` une.
* Une solo los grupos seguros: mismo proveedor nacional, mismo nombre sin el color, y que la diferencia sea el color (el nombre lo dice o comparten el código base de Promos, como TMD-05 y TMD-05-H2VE). Si dos sueltos dicen el mismo color, son modelos distintos y no se unen. No toca a Global.
* El artículo principal queda con el nombre sin color, el precio más alto del grupo en cada tramo y todos los colores con su stock. Los demás quedan inactivos (`unido_en`) y sus códigos van a `articulo_alias`.
* Al importar una lista, los códigos unidos se cargan en el principal con su color, y al final se vuelve a correr la unión para los colores nuevos.
* Las cotizaciones antiguas no se tocan.
