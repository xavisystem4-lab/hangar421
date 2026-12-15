import type { SQLiteDatabase } from "expo-sqlite";
import { guardarOrigenesRemotos } from "../db/origenesClienteRepo";
import { conLimite, LIMITE_DESCARGA_MS } from "./conLimite";
import type { SyncPullResponse } from "@hangar421/shared";
import { abrirBaseDeDatos } from "../db/database";
import { erpFetch, obtenerTokensErp } from "../api/erpHttp";
import { obtenerSucursalErp } from "../db/dispositivoLocal";
import { obtenerConfig, guardarConfig } from "../db/configLocalRepo";
import { upsertCatalogo, upsertMesas, upsertModificadores, repararProductosLocalesEnOutbox } from "../db/catalogoSyncRepo";
import { guardarPromocionesRemotas } from "../db/promocionesRepo";
import { upsertInventario, upsertRecetas } from "../db/inventarioRepo";
import { aplicarSeccionesDelErp } from "../db/seccionesRepo";
import { asegurarSesionEnSucursalActiva } from "./terminalErp";

const CLAVE_EMPRESA_ERP = "empresa_id_erp";

/**
 * Una sola ejecución a la vez por función: si se pide otra mientras corre, recibe la misma
 * promesa. El temporizador, abrir Inventario y recuperar la red pueden coincidir, y dos
 * descargas intercaladas se pisarían al apagar "lo que el ERP ya no manda" (cada una vería las
 * filas de la otra como no recibidas).
 */
export { conLimite, LIMITE_DESCARGA_MS };

export function unaALaVez(fn: () => Promise<void>, que = "Descarga"): () => Promise<void> {
  let enCurso: Promise<void> | null = null;
  return () => {
    if (!enCurso) enCurso = conLimite(fn(), LIMITE_DESCARGA_MS, que).finally(() => { enCurso = null; });
    return enCurso;
  };
}
const CLAVE_CURSOR_PULL = "cursor_pull";

/** Guardarla vive en db/dispositivoLocal.guardarEmpresaErp, junto a la de sucursal: además de
 *  escribir la clave, tiene que repuntar las ventas ya encoladas que llevaban el placeholder. */
export async function obtenerEmpresaErp(db: SQLiteDatabase): Promise<string | null> {
  return obtenerConfig(db, CLAVE_EMPRESA_ERP);
}

/** Trae el catálogo completo por los mismos endpoints REST que ya usan crm-web/pos-desktop
 *  (GET /catalogo/categorias, GET /catalogo/productos) — NO por /sync/pull: ese endpoint solo
 *  trae PEDIDO/MESA/PRODUCTO_SUCURSAL/INVENTARIO_SUCURSAL (deltas operativos, no el catálogo
 *  base completo con nombre/categoría — ver sync.service.ts::pull() del backend), así que no
 *  sirve para sembrar el catálogo desde cero. Se llama al conectar y cada tanto en segundo
 *  plano (ver syncEngine). */
export const refrescarCatalogo = unaALaVez(async function refrescarCatalogo(): Promise<void> {
  const db = await abrirBaseDeDatos();
  const [empresaId, sucursalId, tokens] = await Promise.all([obtenerConfig(db, CLAVE_EMPRESA_ERP), obtenerSucursalErp(db), obtenerTokensErp()]);
  if (!empresaId || !sucursalId || !tokens) return;
  // Si se cambió de sucursal sin conexión, el token sigue en la anterior y el ERP rechazaría
  // pedir los precios de la nueva (ver terminalErp).
  await asegurarSesionEnSucursalActiva();

  const [categorias, productos, modificadores] = await Promise.all([
    erpFetch<any[]>(`/catalogo/categorias?empresaId=${empresaId}`),
    erpFetch<any[]>(`/catalogo/productos?empresaId=${empresaId}&sucursalId=${sucursalId}`),
    // Best-effort: un ERP anterior no tiene este endpoint, y sin él el alta de productos sigue
    // ofreciendo los modificadores que ya llegaron anidados en los productos.
    erpFetch<any[]>(`/catalogo/modificadores?empresaId=${empresaId}`).catch(() => null),
  ]);

  await upsertCatalogo(
    db,
    categorias.map((c) => ({ id: c.id, nombre: c.nombre, orden: c.orden, activo: c.activo })),
    productos.map((p) => ({
      id: p.id, categoriaId: p.categoriaId, nombre: p.nombre, subcategoria: p.subcategoria ?? null, orden: p.orden ?? 0,
      precioBase: Number(p.precioBase), precioSucursal: p.precioSucursal != null ? Number(p.precioSucursal) : undefined,
      activo: p.activo, disponibleSucursal: p.disponibleSucursal,
      requierePersonalizacion: p.requierePersonalizacion, modificadores: p.modificadores,
      lecheBase: p.lecheBase, lecheConColdFoam: p.lecheConColdFoam, lecheConShot: p.lecheConShot, lecheConAmbos: p.lecheConAmbos,
    })),
  );
  if (Array.isArray(modificadores)) await upsertModificadores(db, modificadores);

  // Promociones (precios especiales). Best-effort como los modificadores: un ERP anterior no
  // tiene el endpoint y la venta sigue con los precios de catálogo.
  const promociones = await erpFetch<any[]>("/catalogo/promociones").catch(() => null);
  if (Array.isArray(promociones)) await guardarPromocionesRemotas(db, promociones);

  // "¿De dónde viene el cliente?" de esta sucursal. Best-effort: un ERP anterior no tiene el
  // endpoint y la tablet simplemente no pregunta.
  const origenes = await erpFetch<any[]>(`/origenes-cliente?sucursalId=${sucursalId}`).catch(() => null);
  if (Array.isArray(origenes)) await guardarOrigenesRemotos(db, sucursalId, origenes);
});

/** Trae insumos y existencias por los mismos endpoints REST que usa el ERP web
 *  (GET /inventario/insumos, GET /inventario/existencias). Igual que el catálogo, va aparte de
 *  /sync/pull: ese solo manda deltas de INVENTARIO_SUCURSAL, sin el nombre ni la unidad del
 *  insumo, así que no sirve para poblar la pantalla desde cero.
 *
 *  Best-effort de principio a fin: el inventario es consulta, nunca puede impedir vender. */
export const refrescarInventario = unaALaVez(async function refrescarInventario(): Promise<void> {
  const db = await abrirBaseDeDatos();
  const [empresaId, sucursalId, tokens] = await Promise.all([
    obtenerEmpresaErp(db),
    obtenerSucursalErp(db),
    obtenerTokensErp(),
  ]);
  if (!empresaId || !sucursalId || !tokens) return;
  await asegurarSesionEnSucursalActiva();

  const [insumos, existencias, recetas] = await Promise.all([
    // Solo los insumos que maneja esta sucursal: los de otras sucursales dejan de verse aquí
    // (la descarga apaga lo que ya no viene, ver upsertInventario).
    erpFetch<any[]>(`/inventario/insumos?empresaId=${empresaId}&sucursalId=${sucursalId}`),
    erpFetch<any[]>(`/inventario/existencias?sucursalId=${sucursalId}`),
    // Un APK nuevo contra un ERP viejo todavía no tiene este endpoint: sin recetas la tablet
    // simplemente no descuenta en local y el ERP lo hace al recibir la venta, como antes.
    erpFetch<{ porProducto: any[]; porOpcion: any[]; porPreparacion?: any[]; porOpcionProducto?: any[] }>(`/inventario/recetas?empresaId=${empresaId}`).catch(() => null),
  ]);

  await upsertInventario(
    db,
    insumos.map((i) => ({
      id: i.id, nombre: i.nombre, unidadMedida: i.unidadMedida, costoUnitario: Number(i.costoUnitario) || 0,
      proveedorId: i.proveedorId, proveedor: i.proveedor, activo: i.activo,
      // Empaque de compra (cartón de 1000 ml). Sin pasarlo aquí el upsert lo dejaba siempre en
      // NULL y la tablet nunca ofrecía capturar por cartones.
      presentacionNombre: i.presentacionNombre ?? null,
      presentacionCantidad: i.presentacionCantidad != null ? Number(i.presentacionCantidad) : null,
      esPreparacion: i.esPreparacion === true,
    })),
    existencias.map((e) => ({ insumoId: e.insumoId, existencia: e.existencia, minimo: e.minimo, maximo: e.maximo })),
  );

  if (recetas) {
    await upsertRecetas(db, {
      porProducto: (recetas.porProducto ?? []).map((r) => ({ productoId: r.productoId, insumoId: r.insumoId, cantidad: Number(r.cantidad) || 0 })),
      porOpcion: (recetas.porOpcion ?? []).map((r) => ({ opcionModificadorId: r.opcionModificadorId, insumoId: r.insumoId, cantidad: Number(r.cantidad) || 0 })),
      porPreparacion: Array.isArray(recetas.porPreparacion)
        ? recetas.porPreparacion.map((r) => ({ preparacionId: r.preparacionId, insumoId: r.insumoId, cantidad: Number(r.cantidad) || 0 }))
        : undefined,
      porOpcionProducto: Array.isArray(recetas.porOpcionProducto)
        ? recetas.porOpcionProducto.map((r) => ({
            productoId: r.productoId, opcionModificadorId: r.opcionModificadorId, insumoId: r.insumoId, cantidad: Number(r.cantidad) || 0,
          }))
        : undefined,
    });
  }

  // Secciones del conteo físico, aparte y best-effort: un ERP que todavía no tiene el endpoint
  // no debe dejar a la tablet sin existencias.
  await erpFetch<{ secciones: any[]; asignaciones: any[] }>(`/inventario/secciones?sucursalId=${sucursalId}`)
    .then((r) =>
      aplicarSeccionesDelErp(db, sucursalId, {
        secciones: r.secciones.map((s) => ({ id: s.id, nombre: s.nombre, orden: s.orden ?? 0, activo: !!s.activo })),
        asignaciones: r.asignaciones.map((a) => ({ insumoId: a.insumoId, seccionId: a.seccionId ?? null })),
      }),
    )
    .catch(() => undefined);
});

/** Deltas operativos vía /sync/pull (mesas, por ahora — PEDIDO/INVENTARIO_SUCURSAL quedan fuera
 *  de esta fase a propósito: las ventas de este dispositivo son su propia fuente de verdad, no
 *  hace falta bajar pedidos de otros orígenes; inventario local llega en una fase posterior). */
export async function ejecutarPull(): Promise<void> {
  const db = await abrirBaseDeDatos();
  const [sucursalId, tokens, cursor] = await Promise.all([obtenerSucursalErp(db), obtenerTokensErp(), obtenerConfig(db, CLAVE_CURSOR_PULL)]);
  if (!sucursalId || !tokens) return;
  await asegurarSesionEnSucursalActiva();

  const query = cursor ? `?sucursalId=${sucursalId}&since=${encodeURIComponent(cursor)}` : `?sucursalId=${sucursalId}`;
  const resp = await erpFetch<SyncPullResponse>(`/sync/pull${query}`);

  const mesas = resp.cambios.filter((c) => c.entidad === "MESA").map((c) => c.payload as any);
  if (mesas.length > 0) {
    await upsertMesas(db, mesas.map((m) => ({ id: m.id, nombre: m.nombre, estado: m.estado })));
  }

  await guardarConfig(db, CLAVE_CURSOR_PULL, resp.cursor);
}
