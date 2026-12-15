import { abrirBaseDeDatos } from "../db/database";
import { erpFetch, guardarTokensErp, obtenerTokensErp } from "../api/erpHttp";
import { aplicarPermisosDelErp } from "../db/usuariosLocalesRepo";
import type { PermisoErp } from "../auth/permisosDelErp";
import { decodificarJwt } from "../auth/jwt";
import { obtenerSucursalErp } from "../db/dispositivoLocal";
import { guardarMonederos, type MonederoErp, type MovimientoMonederoErp } from "../db/monederoRepo";
import {
  aplicarPreciosDeSucursal,
  esTerminalMultisucursal,
  guardarContextoTerminal,
  guardarPreciosSucursal,
  type ContextoTerminal,
  type PrecioSucursal,
} from "../db/multisucursalRepo";

/**
 * Parte en línea de la terminal multisucursal (código de empresa). Todo best-effort: sin red la
 * tablet sigue funcionando con lo último que guardó; esto solo lo actualiza.
 */

/** Trae del ERP las sucursales de la terminal, quién tiene asignada cada una y los precios de
 *  todas, y deja aplicados los de la sucursal activa. No hace nada en una terminal de una sola
 *  sucursal. */
export async function refrescarTerminalMultisucursal(): Promise<void> {
  const db = await abrirBaseDeDatos();
  if (!(await esTerminalMultisucursal(db)) || !(await obtenerTokensErp())) return;

  const [contexto, precios] = await Promise.all([
    erpFetch<ContextoTerminal>("/auth/terminal/contexto"),
    erpFetch<PrecioSucursal[]>("/auth/terminal/precios"),
  ]);
  await guardarContextoTerminal(db, contexto);
  await guardarPreciosSucursal(db, precios);
  const activa = await obtenerSucursalErp(db);
  if (activa) await aplicarPreciosDeSucursal(db, activa);
}

/** Trae del ERP las empleadas con crédito (monedero) y sus consumos recientes. Funciona en cualquier
 *  terminal enlazada —no solo en las multisucursal—, y es best-effort: sin red se sigue cobrando
 *  con lo último que se guardó. */
export async function refrescarMonederos(): Promise<void> {
  if (!(await obtenerTokensErp())) return;
  const datos = await erpFetch<{ monederos: MonederoErp[]; movimientos: MovimientoMonederoErp[] }>("/monedero/terminal");
  await guardarMonederos(await abrirBaseDeDatos(), datos);
}

/**
 * Deja la sesión de la terminal con el ERP en la sucursal activa de la tablet.
 *
 * El token lleva UNA sucursal activa y el ERP rechaza (403) pedir el catálogo, el inventario o
 * las mesas de otra. Si la persona cambió de sucursal sin conexión, el token quedó en la
 * anterior: antes de consultar se mueve con `switch-sucursal`, que el ERP revalida contra las
 * sucursales de la terminal. Las ventas no dependen de esto: cada una viaja con su sucursal.
 */
export async function asegurarSesionEnSucursalActiva(): Promise<void> {
  const db = await abrirBaseDeDatos();
  const [activa, tokens] = await Promise.all([obtenerSucursalErp(db), obtenerTokensErp()]);
  if (!activa || !tokens) return;
  const { sucursalId } = decodificarJwt<{ sucursalId?: string }>(tokens.accessToken);
  if (sucursalId === activa) return;
  const sesion = await erpFetch<{ accessToken: string; refreshToken: string }>("/auth/switch-sucursal", {
    method: "POST",
    body: JSON.stringify({ sucursalId: activa }),
  });
  await guardarTokensErp(sesion.accessToken, sesion.refreshToken);
}

/** Primera entrada de una persona del ERP en esta tablet: valida su PIN en línea. */
export async function verificarPinEnErp(usuarioId: string, pin: string) {
  return erpFetch<{ id: string; nombre: string; sucursales: { sucursalId: string; rol: string }[] }>("/auth/terminal/verificar-pin", {
    method: "POST",
    body: JSON.stringify({ usuarioId, pin }),
  });
}

/**
 * Rol y permisos de cada persona, administrados desde el ERP (Usuarios → editar). Lo del ERP
 * manda sobre lo de la tablet; quien no tiene casillas definidas en el ERP conserva las suyas.
 */
export async function refrescarPermisosDelErp(): Promise<void> {
  if (!(await obtenerTokensErp())) return;
  const db = await abrirBaseDeDatos();
  const filas = await erpFetch<PermisoErp[]>("/auth/terminal/permisos");
  await aplicarPermisosDelErp(db, filas, await obtenerSucursalErp(db));
}
