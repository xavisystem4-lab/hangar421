import { SyncEntidad, type SyncEnvelope, type SyncPushResponse } from "@hangar421/shared";
import { abrirBaseDeDatos } from "../db/database";
import { pendientesParaDrenar, marcarSincronizado, marcarError, contarPendientes } from "../db/outboxRepo";
import { erpFetch, obtenerTokensErp } from "../api/erpHttp";
import { useSyncStatusStore } from "../store/syncStatusStore";
import { useAuthLocalStore } from "../store/authLocalStore";
import { refrescarCatalogo, refrescarInventario, ejecutarPull, conLimite, LIMITE_DESCARGA_MS } from "./pullEngine";
import { asegurarSesionEnSucursalActiva, refrescarMonederos, refrescarPermisosDelErp, refrescarTerminalMultisucursal } from "./terminalErp";
import { obtenerOCrearDispositivoId, obtenerSucursalErp } from "../db/dispositivoLocal";
import { encolarUsuariosSinRegistrarEnErp, mapaUsuariosErp, marcarRegistradoEnErp } from "../db/usuariosLocalesRepo";
import { registrarResultadoDescarga, type ResultadoDescarga } from "../db/estadoDescargaRepo";
import { guardarVersionAplicada, leerMarcaErp } from "./cambiosErp";

// Más espaciado que los 8s de apps/waiter-mobile: ahí el destino es una Estación en la misma
// red LAN; aquí es el ERP en la nube (Railway) — pollear cada 8s no aporta nada y sí gasta
// batería/datos sin necesidad, ver plan Parte B "Sincronización".
const INTERVALO_MS = 45_000;

// El catálogo se traía SOLO al enlazar con el ERP (ConexionErpScreen), nunca más: un producto
// nuevo o un cambio de precio hechos en el ERP no llegaban jamás a una terminal ya enlazada,
// salvo reconectándola a mano. Se refresca en segundo plano, pero mucho más espaciado que el
// drenado del outbox: el catálogo cambia unas pocas veces al mes, las ventas cada minuto.
//
// Bajó de 15 a 5 minutos: con 15, un cambio hecho en el ERP (un producto dado de baja, un precio,
// un insumo nuevo) tardaba hasta un cuarto de hora en verse, y en el cambio de turno eso se lee
// como "no se registró". Son unas pocas peticiones GET por tablet; no pesa.
const INTERVALO_CATALOGO_MS = 5 * 60_000;

/** Sin conexión con el ERP se reintenta mucho más seguido que el ciclo normal, para enlazarse en
 *  cuanto la tablet tenga internet aunque Android no avise del cambio de red (el wifi siguió
 *  "conectado" pero sin salida, o el ERP estuvo caído). Solo es el latido: no pesa. */
const REINTENTO_SIN_CONEXION_MS = 10_000;
let reintentoRapido: ReturnType<typeof setTimeout> | null = null;

function programarReintentoSiSinConexion(): void {
  const estado = useSyncStatusStore.getState().estado;
  if (reintentoRapido || !intervalo || (estado !== "SIN_CONEXION" && estado !== "ERROR")) return;
  reintentoRapido = setTimeout(() => {
    reintentoRapido = null;
    procesarCola(true).catch(() => undefined);
  }, REINTENTO_SIN_CONEXION_MS);
}

let intervalo: ReturnType<typeof setInterval> | null = null;
let intervaloCatalogo: ReturnType<typeof setInterval> | null = null;

let descargaEnCurso: Promise<ResultadoDescarga> | null = null;

/**
 * Baja del ERP todo lo que se edita allá: catálogo, precios por sucursal, inventario, recetas,
 * monederos. Best-effort: un fallo no toca el indicador de ventas ni, mucho menos, la pantalla de
 * venta (ver el comentario de cabecera de erpHttp.ts).
 *
 * Antes cada paso se tragaba su error con `.catch(() => undefined)` y nadie se enteraba de que la
 * tablet llevaba horas sin bajar nada: desde fuera se veía como "cambié algo en el ERP y en la
 * tablet no salió". Ahora el resultado (cuándo bajó bien por última vez y qué falló) queda
 * guardado y se enseña en Admin → Sincronización.
 *
 * Llamadas simultáneas (el temporizador, abrir Inventario, recuperar la red) comparten la misma
 * descarga: dos a la vez se pisarían al marcar lo que el ERP ya no manda.
 */
export function actualizarDesdeErp(): Promise<ResultadoDescarga> {
  if (!descargaEnCurso) {
    // Con tope total: si algo se cuelga, el siguiente ciclo puede volver a intentarlo.
    descargaEnCurso = conLimite(descargarTodo(), LIMITE_DESCARGA_MS * 3, "Descarga del ERP")
      .catch(async (e: any) => {
        const resultado: ResultadoDescarga = { ok: false, errores: [e?.message ?? "Descarga interrumpida"], fecha: new Date().toISOString() };
        await registrarResultadoDescarga(await abrirBaseDeDatos(), resultado).catch(() => undefined);
        return resultado;
      })
      .finally(() => { descargaEnCurso = null; });
  }
  return descargaEnCurso;
}

async function descargarTodo(): Promise<ResultadoDescarga> {
  const errores: string[] = [];
  const paso = async (nombre: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e: any) {
      errores.push(`${nombre}: ${e?.message ?? "error desconocido"}`);
    }
  };
  // Marca de cambios del ERP ANTES de bajar: si la descarga sale bien, todo lo cambiado hasta
  // ese momento ya está aquí (ver cambiosErp.ts). Best-effort: un ERP anterior no la tiene.
  const marca = await leerMarcaErp().catch(() => null);
  // Terminal multisucursal: sucursales, personas asignadas y precios de todas (no-op si no lo es).
  await paso("Sucursales y precios", refrescarTerminalMultisucursal);
  await paso("Monederos", refrescarMonederos);
  await paso("Permisos", async () => {
    await refrescarPermisosDelErp();
    // Si a quien tiene la sesión abierta le cambiaron el rol o las casillas, se entera sin salir.
    await useAuthLocalStore.getState().recargarUsuarioActual();
  });
  await paso("Catálogo", refrescarCatalogo);
  await paso("Inventario", refrescarInventario);
  await paso("Mesas", ejecutarPull);

  const resultado: ResultadoDescarga = { ok: errores.length === 0, errores, fecha: new Date().toISOString() };
  const db = await abrirBaseDeDatos();
  await registrarResultadoDescarga(db, resultado).catch(() => undefined);
  if (resultado.ok) await guardarVersionAplicada(db, marca?.version ?? null).catch(() => undefined);
  return resultado;
}

const refrescarCatalogoEnSegundoPlano = () => { actualizarDesdeErp().catch(() => undefined); };

/**
 * Al iniciar sesión en la tablet: enlaza con el ERP en ese momento, sin esperar al siguiente
 * ciclo. Deja el token en la sucursal elegida, sube lo pendiente (aunque estuviera esperando su
 * reintento) y baja catálogo, precios e inventario. Nunca lanza: sin red se entra igual y la
 * tablet trabaja con lo local.
 */
export function conectarAlErpAlEntrar(): void {
  (async () => {
    await asegurarSesionEnSucursalActiva().catch(() => undefined);
    await procesarCola(true).catch(() => undefined);
    await actualizarDesdeErp().catch(() => undefined);
  })();
}

export function iniciarSync() {
  if (intervalo) return;
  procesarCola();
  intervalo = setInterval(procesarCola, INTERVALO_MS);

  refrescarCatalogoEnSegundoPlano();
  intervaloCatalogo = setInterval(refrescarCatalogoEnSegundoPlano, INTERVALO_CATALOGO_MS);
}

/**
 * Empuja la cola AHORA, no en el próximo tick.
 *
 * Es lo que hace que una venta aparezca en el ERP en segundos en vez de esperar hasta 45 s al
 * temporizador. Se llama justo después de confirmar una venta, un cobro o una cancelación.
 *
 * Se agrupan las llamadas seguidas en una sola pasada: confirmar una venta encola dos eventos
 * (PEDIDO y PAGO) y no tiene sentido salir a la red dos veces con 20 ms de diferencia. El
 * retardo es corto a propósito — lo justo para agrupar, no lo bastante para que se note.
 *
 * Nunca lanza: se llama desde la pantalla de cobro, justo después de una venta ya confirmada e
 * irrevocable. Un fallo de red aquí no puede afectar a esa venta, que ya está guardada en
 * SQLite y seguirá en la cola hasta que salga.
 */
const AGRUPAR_MS = 150;
let disparoPendiente: ReturnType<typeof setTimeout> | null = null;

export function sincronizarPronto(): void {
  if (disparoPendiente) clearTimeout(disparoPendiente);
  disparoPendiente = setTimeout(() => {
    disparoPendiente = null;
    procesarCola(true).catch(() => undefined);
  }, AGRUPAR_MS);
}

export function detenerSync() {
  if (disparoPendiente) clearTimeout(disparoPendiente);
  disparoPendiente = null;
  if (intervalo) clearInterval(intervalo);
  intervalo = null;
  if (intervaloCatalogo) clearInterval(intervaloCatalogo);
  intervaloCatalogo = null;
  if (reintentoRapido) clearTimeout(reintentoRapido);
  reintentoRapido = null;
}

/** Campos del payload que en el ERP son claves foráneas a Usuario. Se traducen con
 *  `mapaUsuariosErp` para los usuarios viejos registrados con otro id; el resto viaja tal cual,
 *  porque su alta (SyncEntidad.USUARIO) llega al ERP con el mismo id y antes que sus ventas. */
const CAMPOS_USUARIO = ["meseroId", "cajeroId", "usuarioId", "autorizadoPorId", "solicitadoPorId", "nuevoUsuarioId", "cortesiaAutorizadaPorId"] as const;

function traducirUsuariosDelPayload(
  payload: any,
  aErp: (localId: string | null | undefined) => string | undefined,
): any {
  if (!payload || typeof payload !== "object") return payload;
  const copia = { ...payload };
  for (const campo of CAMPOS_USUARIO) {
    if (typeof copia[campo] === "string") copia[campo] = aErp(copia[campo]);
  }
  return copia;
}

/** Drena sync_outbox hacia POST /sync/push, en el orden en que se encolaron (ver
 *  outboxRepo.pendientesParaDrenar). `ignorarBackoff: true` es lo que usa el botón manual
 *  "Sincronizar ahora" — salta la espera programada, nunca la conexión en sí (si de verdad no
 *  hay red, sigue sin poder mandar nada, con o sin backoff). */
let colaEnCurso: Promise<void> | null = null;

/** Una sola subida a la vez. El temporizador, "Subir a ERP" y el regreso de la red podían
 *  disparar dos envíos simultáneos del mismo pedido: uno entraba y el otro chocaba en el ERP
 *  ("Unique constraint failed on the fields: (`id`)") y quedaba como venta "rechazada" aunque sí
 *  estuviera registrada. Quien llega mientras hay una subida en curso espera esa misma. */
export function procesarCola(ignorarBackoff = false): Promise<void> {
  if (!colaEnCurso) {
    colaEnCurso = procesarColaUnaVez(ignorarBackoff).finally(() => {
      colaEnCurso = null;
      programarReintentoSiSinConexion();
    });
  }
  return colaEnCurso;
}

async function procesarColaUnaVez(ignorarBackoff: boolean): Promise<void> {
  const db = await abrirBaseDeDatos();
  const status = useSyncStatusStore.getState();

  const tokens = await obtenerTokensErp();
  status.setConectadoAlErp(!!tokens);
  if (!tokens) {
    status.setEstado("SIN_CONEXION");
    status.setPendientes(await contarPendientes(db));
    return;
  }

  // Usuarios creados antes de que el alta viajara por la cola: se encolan una sola vez (la
  // función se salta a quien ya tiene su alta encolada). No debe tumbar el drenado.
  await encolarUsuariosSinRegistrarEnErp(db).catch(() => undefined);

  const items = await pendientesParaDrenar(db, ignorarBackoff);
  if (items.length === 0) {
    // Nada que mandar, pero sí hay que confirmar que el ERP sigue alcanzable: si no, una
    // terminal al día se vería "Sincronizado" para siempre aunque llevara horas sin red, y el
    // ERP la vería desconectada aunque estuviera funcionando. El latido resuelve las dos caras.
    try {
      // El latido nombra la sucursal activa: si se cambió sin conexión, el token debe seguirla.
      await asegurarSesionEnSucursalActiva().catch(() => undefined);
      const [dispositivoId, sucursalId] = await Promise.all([
        obtenerOCrearDispositivoId(db),
        obtenerSucursalErp(db),
      ]);
      await erpFetch("/sync/heartbeat", {
        method: "POST",
        body: JSON.stringify({ dispositivoId, sucursalId: sucursalId ?? undefined }),
      });
      status.setEstado("SINCRONIZADO");
      status.setUltimoError(null);
    } catch (e: any) {
      const esErrorDeRed = /network|timeout|fetch/i.test(e?.message ?? "");
      status.setEstado(esErrorDeRed ? "SIN_CONEXION" : "ERROR");
      status.setUltimoError(e?.message ?? "No se pudo contactar con el ERP");
    }
    status.setPendientes(0);
    return;
  }

  status.setEstado("PENDIENTE");
  status.setSincronizando(true);
  try {
    const mapa = await mapaUsuariosErp(db);
    const aErp = (id: string | null | undefined) => (id ? (mapa.get(id) ?? id) : undefined);
    const envelopes: SyncEnvelope[] = items.map((it) => ({
      id: it.entidadId,
      entidad: it.entidad as any,
      operacion: it.operacion as any,
      idempotencyKey: it.idempotencyKey,
      dispositivoId: it.dispositivoId,
      sucursalId: it.sucursalId,
      usuarioId: aErp(it.usuarioId),
      createdAtLocal: it.createdAt,
      payload: traducirUsuariosDelPayload(it.payload, aErp),
    }));

    const resp = await erpFetch<SyncPushResponse>("/sync/push", { method: "POST", body: JSON.stringify({ items: envelopes }) });

    for (const item of items) {
      const resultado = resp.resultados.find((r) => r.idempotencyKey === item.idempotencyKey);
      if (!resultado) continue;
      if (resultado.estado === "SYNCED") {
        await marcarSincronizado(db, item.localId);
        if (item.entidad === SyncEntidad.USUARIO) await marcarRegistradoEnErp(db, item.entidadId, item.entidadId);
      } else {
        await marcarError(db, item.localId, resultado.error ?? "Error desconocido", item.intentos);
      }
    }

    const restantes = await contarPendientes(db);
    status.setEstado(restantes === 0 ? "SINCRONIZADO" : "PENDIENTE");
    status.setPendientes(restantes);
    status.setUltimoError(null);
  } catch (e: any) {
    // El request completo falló (red caída, timeout, 5xx) — no hay resultados por item, así que
    // ninguna fila cambia de estado: se quedan PENDING tal cual, listas para el próximo ciclo.
    // Distinguir "sin red" de "error real del servidor" por el mensaje ya clasificado en
    // erpHttp.ts (mismo criterio que conexionStore.ts en waiter-mobile).
    const esErrorDeRed = /network|timeout|fetch/i.test(e?.message ?? "");
    status.setEstado(esErrorDeRed ? "SIN_CONEXION" : "ERROR");
    status.setUltimoError(e.message ?? "Error de sincronización");
    status.setPendientes(await contarPendientes(db));
  } finally {
    status.setSincronizando(false);
  }
}
