import type { SQLiteDatabase } from "expo-sqlite";
import { uuid7, SyncEntidad, SyncOperacion } from "@hangar421/shared";
import { encolarSync } from "./outboxRepo";
import { obtenerOCrearDispositivoId, obtenerOCrearSucursalIdLocal } from "./dispositivoLocal";
import type { ModificadorNuevo } from "../caja/nuevoModificador";

/** Alta/edición de catálogo desde la terminal.
 *
 *  - Precio/disponibilidad de un producto: `SyncEntidad.PRODUCTO_SUCURSAL` (por sucursal).
 *  - Nombre y categoría de un producto: `SyncEntidad.PRODUCTO` / UPDATE.
 *  - Crear o editar un grupo de modificadores (opciones, precios): `SyncEntidad.MODIFICADOR`.
 *  - Alta de un producto, con los modificadores que debe preguntar: `SyncEntidad.PRODUCTO` /
 *    CREATE. Viaja con el mismo id que aquí; el ERP lo crea, lo pone en venta en esta sucursal
 *    y en standby en las demás (ver catalogo.service.ts::altaProductoDesdeTerminal). Cambiar los
 *    modificadores de un producto ya existente va como PRODUCTO / UPDATE.
 *  - Crear una CATEGORÍA nueva sigue siendo local-only: el ERP rechaza un producto cuya
 *    categoría no exista allá, así que un producto nuevo debe ir en una categoría que ya vino del
 *    ERP (la pantalla lo avisa).
 *  `synced_at IS NULL` marca lo que todavía no confirmó el ERP; el siguiente pull del catálogo
 *  trae el producto de vuelta con el mismo id y lo limpia. */

export interface NuevaCategoria { nombre: string; orden?: number }
export interface NuevoProducto {
  categoriaId: string;
  nombre: string;
  precioBase: number;
  /** Modificadores que preguntará al venderse, en el orden en que se eligieron. Vacío = se
   *  agrega directo al carrito. */
  modificadorIds?: string[];
}

/** Crea un grupo de modificadores (con sus opciones) en la terminal y lo manda al ERP como
 *  MODIFICADOR / CREATE con los mismos ids. Debe quedar en el outbox ANTES del producto que lo
 *  usa: el outbox se drena en orden, así que basta con crear el grupo primero (el modal lo hace
 *  al momento de guardarlo, no al crear el producto).
 *
 *  `origen = 'TERMINAL'` (no 'LOCAL'): 'LOCAL' es el catálogo sembrado del dispositivo y se
 *  retira en cuanto el ERP manda uno de verdad; un grupo creado a propósito aquí no debe
 *  desaparecer. Al sincronizar, el pull lo trae de vuelta con el mismo id y lo pasa a 'ERP'. */
export async function crearModificadorLocal(db: SQLiteDatabase, datos: ModificadorNuevo, usuarioId?: string): Promise<string> {
  const id = uuid7();
  const opciones = datos.opciones.map((o, i) => ({ id: uuid7(), nombre: o.nombre, precioExtra: o.precioExtra, orden: i + 1 }));
  const [sucursalId, dispositivoId] = await Promise.all([obtenerOCrearSucursalIdLocal(db), obtenerOCrearDispositivoId(db)]);
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "INSERT INTO modificadores (id, nombre, tipo, obligatorio, activo, origen, synced_at) VALUES (?, ?, ?, ?, 1, 'TERMINAL', NULL)",
      id, datos.nombre, datos.tipo, datos.obligatorio ? 1 : 0,
    );
    for (const o of opciones) {
      await db.runAsync(
        "INSERT INTO opciones_modificador (id, modificador_id, nombre, precio_extra, orden) VALUES (?, ?, ?, ?, ?)",
        o.id, id, o.nombre, o.precioExtra, o.orden,
      );
    }
    await encolarSync(db, {
      entidad: SyncEntidad.MODIFICADOR,
      operacion: SyncOperacion.CREATE,
      entidadId: id,
      sucursalId,
      dispositivoId,
      usuarioId,
      payload: { nombre: datos.nombre, tipo: datos.tipo, obligatorio: datos.obligatorio, opciones },
    });
  });
  return id;
}

/** Edita un grupo de modificadores (renombrar, tipo/obligatorio, agregar/quitar opciones, cambiar
 *  precios) y manda MODIFICADOR / UPDATE con la lista COMPLETA de opciones. Las opciones sin `id`
 *  son nuevas (se les asigna uno aquí); las que existían y ya no vienen se borran en local: las
 *  ventas guardan el nombre y el precio, así que el historial no depende de la fila. El cambio
 *  afecta a TODOS los productos que usan el grupo. */
export async function editarModificadorLocal(db: SQLiteDatabase, id: string, datos: ModificadorNuevo, usuarioId?: string): Promise<void> {
  const opciones = datos.opciones.map((o, i) => ({ id: o.id ?? uuid7(), nombre: o.nombre, precioExtra: o.precioExtra, orden: i + 1 }));
  const [sucursalId, dispositivoId] = await Promise.all([obtenerOCrearSucursalIdLocal(db), obtenerOCrearDispositivoId(db)]);
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE modificadores SET nombre = ?, tipo = ?, obligatorio = ?, synced_at = NULL WHERE id = ?",
      datos.nombre, datos.tipo, datos.obligatorio ? 1 : 0, id,
    );
    await db.runAsync(
      `DELETE FROM opciones_modificador WHERE modificador_id = ? AND id NOT IN (${opciones.map(() => "?").join(",")})`,
      id, ...opciones.map((o) => o.id),
    );
    for (const o of opciones) {
      await db.runAsync(
        `INSERT INTO opciones_modificador (id, modificador_id, nombre, precio_extra, orden) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET nombre = excluded.nombre, precio_extra = excluded.precio_extra, orden = excluded.orden`,
        o.id, id, o.nombre, o.precioExtra, o.orden,
      );
    }
    await encolarSync(db, {
      entidad: SyncEntidad.MODIFICADOR,
      operacion: SyncOperacion.UPDATE,
      entidadId: id,
      sucursalId,
      dispositivoId,
      usuarioId,
      payload: { nombre: datos.nombre, tipo: datos.tipo, obligatorio: datos.obligatorio, opciones },
    });
  });
}

export async function crearCategoria(db: SQLiteDatabase, datos: NuevaCategoria): Promise<string> {
  const id = uuid7();
  await db.runAsync(
    "INSERT INTO categorias_producto (id, nombre, orden, activo, updated_at_server, synced_at) VALUES (?, ?, ?, 1, NULL, NULL)",
    id, datos.nombre, datos.orden ?? 0,
  );
  return id;
}

export async function editarCategoria(db: SQLiteDatabase, id: string, nombre: string): Promise<void> {
  // synced_at = NULL: un producto/categoría que YA vino del ERP y se edita local queda marcado
  // "con cambios sin sincronizar" igual que uno creado enteramente aquí — mismo gap, mismo aviso.
  await db.runAsync("UPDATE categorias_producto SET nombre = ?, synced_at = NULL WHERE id = ?", nombre, id);
}

export async function desactivarCategoria(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync("UPDATE categorias_producto SET activo = 0 WHERE id = ?", id);
}

export async function crearProducto(db: SQLiteDatabase, datos: NuevoProducto, usuarioId?: string): Promise<string> {
  const id = uuid7();
  const modificadorIds = [...new Set(datos.modificadorIds ?? [])];
  const [sucursalId, dispositivoId] = await Promise.all([obtenerOCrearSucursalIdLocal(db), obtenerOCrearDispositivoId(db)]);
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "INSERT INTO productos (id, categoria_id, nombre, precio_base, tasa_impuesto, activo, requiere_personalizacion, updated_at_server, synced_at) VALUES (?, ?, ?, ?, 0, 1, ?, NULL, NULL)",
      id, datos.categoriaId, datos.nombre, datos.precioBase, modificadorIds.length > 0 ? 1 : 0,
    );
    await guardarModificadoresLocales(db, id, modificadorIds);
    // En venta aquí desde ya (precios_sucursal es lo que aplicarPreciosDeSucursal relee al
    // cambiar de sucursal; sin la fila, el producto se perdería al reabrir sesión).
    await db.runAsync(
      "INSERT OR REPLACE INTO precios_sucursal (producto_id, sucursal_id, precio, disponible) VALUES (?, ?, ?, 1)",
      id, sucursalId, datos.precioBase,
    );
    await encolarSync(db, {
      entidad: SyncEntidad.PRODUCTO,
      operacion: SyncOperacion.CREATE,
      entidadId: id,
      sucursalId,
      dispositivoId,
      usuarioId,
      payload: { categoriaId: datos.categoriaId, nombre: datos.nombre, precioBase: datos.precioBase, modificadorIds },
    });
  });
  return id;
}

/** Cambia qué modificadores pregunta un producto (nuevo o del ERP). Reemplaza la lista local y
 *  la manda al ERP como PRODUCTO / UPDATE; `requiere_personalizacion` sigue a la lista para que
 *  el modal abra (o deje de abrir) en cuanto se guarda, sin esperar al siguiente pull. */
export async function fijarModificadoresDeProducto(db: SQLiteDatabase, productoId: string, modificadorIds: string[], usuarioId?: string): Promise<void> {
  const ids = [...new Set(modificadorIds)];
  const [sucursalId, dispositivoId] = await Promise.all([obtenerOCrearSucursalIdLocal(db), obtenerOCrearDispositivoId(db)]);
  await db.withTransactionAsync(async () => {
    await guardarModificadoresLocales(db, productoId, ids);
    await db.runAsync("UPDATE productos SET requiere_personalizacion = ?, synced_at = NULL WHERE id = ?", ids.length > 0 ? 1 : 0, productoId);
    await encolarSync(db, {
      entidad: SyncEntidad.PRODUCTO,
      operacion: SyncOperacion.UPDATE,
      entidadId: productoId,
      sucursalId,
      dispositivoId,
      usuarioId,
      payload: { modificadorIds: ids },
    });
  });
}

async function guardarModificadoresLocales(db: SQLiteDatabase, productoId: string, modificadorIds: string[]): Promise<void> {
  await db.runAsync("DELETE FROM producto_modificadores WHERE producto_id = ?", productoId);
  let orden = 1;
  for (const modificadorId of modificadorIds) {
    await db.runAsync("INSERT INTO producto_modificadores (producto_id, modificador_id, orden) VALUES (?, ?, ?)", productoId, modificadorId, orden++);
  }
}

/** Edita nombre, precio y categoría de un producto (nuevo o del ERP). Todo viaja al ERP: el precio
 *  como PRODUCTO_SUCURSAL (por sucursal) y el nombre/categoría como PRODUCTO / UPDATE. Los
 *  modificadores se cambian aparte (fijarModificadoresDeProducto / editarModificadorLocal). Si el
 *  producto se creó aquí y aún no sube, su PRODUCTO / CREATE va antes en el outbox, así que estos
 *  cambios llegan en orden. */
export async function editarProducto(
  db: SQLiteDatabase,
  id: string,
  datos: { nombre: string; precioBase: number; categoriaId?: string },
  usuarioId: string,
): Promise<void> {
  const [sucursalId, dispositivoId] = await Promise.all([obtenerOCrearSucursalIdLocal(db), obtenerOCrearDispositivoId(db)]);
  await db.withTransactionAsync(async () => {
    if (datos.categoriaId) {
      await db.runAsync("UPDATE productos SET nombre = ?, precio_base = ?, categoria_id = ?, synced_at = NULL WHERE id = ?", datos.nombre, datos.precioBase, datos.categoriaId, id);
    } else {
      await db.runAsync("UPDATE productos SET nombre = ?, precio_base = ?, synced_at = NULL WHERE id = ?", datos.nombre, datos.precioBase, id);
    }
    await db.runAsync("UPDATE precios_sucursal SET precio = ? WHERE producto_id = ? AND sucursal_id = ?", datos.precioBase, id, sucursalId);
    await encolarSync(db, {
      entidad: SyncEntidad.PRODUCTO,
      operacion: SyncOperacion.UPDATE,
      entidadId: id,
      sucursalId,
      dispositivoId,
      usuarioId,
      payload: { nombre: datos.nombre, ...(datos.categoriaId ? { categoriaId: datos.categoriaId } : {}) },
    });
    await encolarSync(db, {
      entidad: SyncEntidad.PRODUCTO_SUCURSAL,
      operacion: SyncOperacion.UPDATE,
      entidadId: id,
      sucursalId,
      dispositivoId,
      usuarioId,
      payload: { productoId: id, precio: datos.precioBase },
    });
  });
}

/**
 * Piezas vendidas por producto en los últimos `dias` en esta tablet (ventas cobradas), para el
 * botón "Más vendidos primero" de Admin → Catálogo → ↕ Ordenar.
 */
export async function ventasPorProducto(db: SQLiteDatabase, dias = 30): Promise<Record<string, number>> {
  const desde = new Date(Date.now() - dias * 86_400_000).toISOString();
  const filas = await db.getAllAsync<{ producto_id: string; piezas: number }>(
    `SELECT vi.producto_id, SUM(vi.cantidad) AS piezas
       FROM venta_items vi JOIN ventas v ON v.id = vi.venta_id
      WHERE v.estado = 'COBRADA' AND v.created_at >= ?
      GROUP BY vi.producto_id`,
    desde,
  );
  return Object.fromEntries(filas.map((f) => [f.producto_id, Number(f.piezas) || 0]));
}

/**
 * Guarda el nuevo orden de los productos (Admin → Catálogo → ↕ Ordenar) y lo manda al ERP para que
 * las demás tablets lo tomen. Solo los que cambiaron, en una sola transacción.
 */
export async function guardarOrdenProductos(db: SQLiteDatabase, cambios: { id: string; orden: number }[], usuarioId: string): Promise<void> {
  if (cambios.length === 0) return;
  const [sucursalId, dispositivoId] = await Promise.all([obtenerOCrearSucursalIdLocal(db), obtenerOCrearDispositivoId(db)]);
  await db.withTransactionAsync(async () => {
    for (const c of cambios) {
      await db.runAsync("UPDATE productos SET orden = ? WHERE id = ?", c.orden, c.id);
      await encolarSync(db, {
        entidad: SyncEntidad.PRODUCTO,
        operacion: SyncOperacion.UPDATE,
        entidadId: c.id,
        sucursalId,
        dispositivoId,
        usuarioId,
        payload: { orden: c.orden },
      });
    }
  });
}

/** En venta / en standby, para la sucursal activa. En standby el producto no sale en los
 *  botones de Venta ni en la búsqueda, pero sigue en Admin → Catálogo para reactivarlo.
 *
 *  Se escribe también en `precios_sucursal` (terminal multisucursal): al cambiar de sucursal o
 *  reabrir sesión `aplicarPreciosDeSucursal` reescribe `productos.activo` desde ahí, y sin esto
 *  el standby se deshacía solo. Viaja al ERP como disponibilidad de la sucursal. */
export async function alternarDisponibilidadProducto(db: SQLiteDatabase, id: string, activo: boolean, usuarioId: string): Promise<void> {
  const [sucursalId, dispositivoId] = await Promise.all([obtenerOCrearSucursalIdLocal(db), obtenerOCrearDispositivoId(db)]);
  await db.runAsync("UPDATE productos SET activo = ?, synced_at = NULL WHERE id = ?", activo ? 1 : 0, id);
  await db.runAsync("UPDATE precios_sucursal SET disponible = ? WHERE producto_id = ? AND sucursal_id = ?", activo ? 1 : 0, id, sucursalId);
  await encolarSync(db, {
    entidad: SyncEntidad.PRODUCTO_SUCURSAL,
    operacion: SyncOperacion.UPDATE,
    entidadId: id,
    sucursalId,
    dispositivoId,
    usuarioId,
    payload: { productoId: id, disponible: activo },
  });
}

/** Productos/categorías creados o editados aquí (nunca sincronizados) — para mostrar el aviso
 *  "cambios solo locales" en la pantalla de admin. */
export async function contarCambiosSoloLocales(db: SQLiteDatabase): Promise<number> {
  const fila = await db.getFirstAsync<{ total: number }>(
    "SELECT (SELECT COUNT(*) FROM productos WHERE synced_at IS NULL) + (SELECT COUNT(*) FROM categorias_producto WHERE synced_at IS NULL) AS total",
  );
  return fila?.total ?? 0;
}
