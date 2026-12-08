# Descuentos y crédito de empleado (APK POS · "Cobrar cuenta")

## Descuento

Botón **🏷 Descuento** en el cobro. Pregunta si es:

- **General**: a toda la cuenta.
- **Por producto**: a una o varias líneas del carrito.

En ambos casos se elige **porcentaje** o **monto fijo**. No pide PIN. Reglas (en
`packages/shared/src/calculos.ts → calcularDescuentosVenta`, las mismas en la tablet y en el ERP):

- Un monto fijo por producto se toma de la línea completa (precio + extras × cantidad), no por pieza.
- Ningún descuento excede lo que vale su línea / la cuenta.
- El general se calcula **después** de los descuentos por producto.
- No se combina con la cortesía (que sí exige PIN de supervisor).

El ERP recalcula con sus precios y guarda una fila en `descuentos` por línea y una general.

## Crédito de empleado (monedero)

Botón **👛 Crédito empleado**: buscador por nombre; muestra el saldo.

Reglas de uso (`motivoSinCredito` en `packages/shared/src/monedero.ts`):

- **Solo en su sucursal**: la tablet lista únicamente a las baristas de su sucursal (Mecánicos con
  Mecánicos, Benito Juárez con Benito Juárez). Es la sucursal del monedero o, si no la tiene, las
  de sus usuarios.
- **Solo dentro de su horario** (ERP → Usuarios → Horarios, p. ej. Diana lun–vie 06:00–15:36).
  Sin horario capturado no se restringe.
- **Sin saldo no hay crédito.**
- **No se combina con descuentos** (ni con cortesía): la tablet lo impide y `confirmarVenta` lo rechaza.
- El crédito **no es venta real**: en el corte y en los reportes sale aparte ("Crédito de
  empleados") y no suma a las ventas del día.

- Tope **$500** por empleada.
- **Un solo monedero activo por nombre** (primer nombre, sin acentos). Cada empleada tiene un usuario por sucursal; la migración `20261007190000_monedero_unico_por_nombre` deja el de su sucursal (o el usuario más antiguo), apaga los demás y les pasa sus consumos. El servidor además manda a las tablets uno por nombre y rechaza activar un segundo (`PUT /monedero/:usuarioId`).
- Se **reinicia sin acumular** a un día y hora fijos: Diana, Andrea y Daniela → viernes 9:00 PM;
  Dalia → sábado 5:00 PM.
- **El crédito tiene que cubrir la cuenta completa.** Si el saldo no alcanza, no se puede usar:
  es compra normal (nada de "crédito + el resto en efectivo"). La tablet apaga a la empleada con
  el motivo y `confirmarVenta` rechaza un cobro que mezcle crédito con otro método. El monedero no
  entra al cajón ni al efectivo del corte.
- El reporte del ERP separa los consumos **por semana de crédito** (de reinicio a reinicio) con
  "$X de $500": un rango de 7 días casi siempre toma dos semanas y la suma total no es el tope.
- Cancelar la venta devuelve el saldo.
- El saldo no se guarda: es `tope − consumos desde el último reinicio`
  (`packages/shared/src/monedero.ts`). Cada consumo usa el id de la venta, así que el que se hace
  en la tablet y el que luego sube al ERP son el mismo registro. Sin red, cada tablet descuenta
  con lo que conoce; los consumos de otras tablets llegan al sincronizar (cada 15 min y al abrir
  el buscador).

### Alta y cambios desde el ERP (solo ADMIN)

- **Empleada nueva:** ERP → **Usuarios** → pestaña de su sucursal → **Editar** → tarjeta
  **👛 Crédito de empleado** → tope, día y hora de reinicio → **Activar crédito**. El crédito queda en
  la sucursal de esa pestaña. Ahí mismo se cambia el tope/reinicio o se **apaga**.
- **Todas las empleadas con crédito:** botón **👛 Crédito** arriba en Usuarios: sucursal, tope, lo que
  le queda esta semana, reinicio y estado, con **Apagar / Encender**.
- Las tablets lo toman en su siguiente sincronización (cada 15 min o al abrir el buscador).
- Si ya hay un crédito activo con el mismo primer nombre, el ERP muestra el aviso del servidor: hay
  que apagar ese primero.

### Alta y cambios (API, solo ADMIN)

- `GET /api/v1/monedero` — lista de monederos.
- `PUT /api/v1/monedero/:usuarioId` — `{ diaReinicio: 0-6 (0=domingo), horaReinicio: 0-23, minutoReinicio?, limite? (500), activo?, sucursalId? }`.

La migración `20261007160000_credito_empleado_monedero` da de alta a Diana, Andrea, Daniela y Dalia
buscando a los usuarios **activos por primer nombre** y su sucursal por nombre (Mecánicos / Benito
Juárez). Si alguna no coincide, se da de alta con el `PUT` de arriba.

## Modificadores desde el alta de producto (APK POS)

En Admin → Catálogo → *Nuevo producto* → **⚙ Modificadores** se pueden elegir los grupos que ya
existen (Tamaño, Tipo de leche, Extras, Jarabe…) **y crear uno nuevo** con **➕ Crear modificador
nuevo**: nombre, *elegir una / varias*, obligatorio y sus opciones con precio extra. El grupo nuevo
queda marcado en el producto en ese momento.

- El grupo se guarda en la tablet con `origen = 'TERMINAL'` (no `'LOCAL'`, que es el catálogo
  sembrado y se retira al bajar el del ERP) y se encola como `SyncEntidad.MODIFICADOR` / CREATE
  **antes** que el producto que lo usa. Grupo y opciones conservan sus ids al llegar al ERP.
- Reglas (`caja/nuevoModificador.ts`): nombre obligatorio y no repetido, al menos una opción,
  opciones sin repetir, precio extra ≥ 0 (vacío = $0).
- Backend: `CatalogoService.crearModificadorDesdeTerminal` (idempotente por id; la empresa sale
  del token).

## Editar un producto por completo (APK POS)

Admin → Catálogo → **Editar** en un producto abre la edición completa: nombre, precio, **categoría** y
**modificadores**. En ⚙ Modificadores se eligen los grupos del producto y, con **✎ Editar** en cada
grupo, se cambian sus opciones: agregar, quitar (✕) y cambiar el precio extra. Un cambio en un grupo
aplica a **todos los productos que lo usan**.

- Nombre/categoría: `SyncEntidad.PRODUCTO` / UPDATE (la lista de modificadores solo se toca si llega).
  Precio: `PRODUCTO_SUCURSAL`, como antes.
- Grupo: `SyncEntidad.MODIFICADOR` / UPDATE con la lista **completa** de opciones. Una opción quitada
  se borra si nunca se vendió; si ya se vendió se apaga (`opciones_modificador.activo = false`) para
  no romper el historial. El pull del catálogo no pisa un grupo con cambios aún sin subir.

## Precios de DiDi en los extras

Los productos DiDi comparten los grupos de modificadores con el mostrador, así que la migración
`20261007210000_didi_precios_modificadores` crea copias **"Tipo de leche (DiDi)"**, **"Jarabe (DiDi)"**
y **"Cold Foam (DiDi)"** y cambia el vínculo solo de los productos de la categoría DIDI:

| Opción | Precio DiDi |
|---|---|
| Leche de almendra | $28 |
| Leche de avena | $30 |
| Jarabes (los que cuestan extra) | $21 |
| Cold foam (los que cuestan extra) | $32 |

Las demás opciones conservan su precio y Tamaño/Extras no cambian. Los modificadores son de la
empresa, así que aplica en **todas las sucursales**. Para cambiar un precio después, se edita el grupo
"(DiDi)" desde el APK.

## Promociones (precio especial)

Admin → **Catálogo → 🏷 Promociones** (también disponible para quien tenga solo el permiso
*Promociones*): crear, editar, encender y apagar promociones. Por defecto **todos los roles** tienen el
permiso (Admin → Usuarios → *Promociones (dentro de Catálogo)*); un administrador puede quitárselo a
alguien. A las personas con permisos ya personalizados hay que marcárselo.

Una promoción es un **precio especial** para los productos que se elijan:
- **Precio directo** (Latte a $49) o **porcentaje** de descuento.
- **Días** de la semana, **horario** (24 h, incluye el inicio y excluye el fin) y **fechas** (DD/MM/AAAA,
  ambos días incluidos). Todo opcional: sin nada, siempre vigente.
- **Todas las sucursales** o solo la de esa tablet.
- Se aplica **sola** al agregar el producto a la venta mientras esté vigente (etiqueta 🏷 en el
  producto, "antes $X" en el carrito). Si varias aplican, gana la que deja el producto más barato; si no
  baja el precio, no cuenta. Los extras de modificadores se suman encima, y los descuentos del cobro
  (por producto / general) se calculan sobre el precio ya con promoción.
- **Inventario:** vender con promoción descuenta inventario igual que cualquier venta (el producto es el mismo).

Técnico: regla de precio y vigencia en `packages/shared/src/promociones.ts` (la misma en la tablet y
en el servidor). `SyncEntidad.PROMOCION` lleva la definición completa (CREATE y UPDATE = upsert
idempotente; apagar = `activo: false`); el pull baja `GET /catalogo/promociones`. La línea de venta
manda `promocionId` y el servidor **recalcula** el precio con su definición (si no aplica, cobra el
de catálogo y lo registra en el log). `pedido_items.promocionId` guarda con cuál se vendió.
## Motivo del descuento

Al aplicar un descuento (general o por producto) el modal tiene, debajo del monto, el campo
**"Motivo del descuento (opcional)"** (máx. 120 caracteres). El texto se guarda junto al descuento
(`descuentos.motivo`, "Descuento 10% — Cumpleaños") y viaja al ERP en `motivo`. En **Caja → Corte de
caja** aparece la lista "Descuentos del turno" con folio y motivo de cada descuento (incluidas las
cortesías). No cambia el dinero.
