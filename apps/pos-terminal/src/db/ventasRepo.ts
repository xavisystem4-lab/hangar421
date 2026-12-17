import type { SQLiteDatabase } from "expo-sqlite";
import { uuid7, round2, validarPagoSuficiente, agruparRecetas, consumoDeVenta, ajusteDeLeche, opcionesObligatoriasPorOmision, CanalOrigen, SyncEntidad, SyncOperacion, TipoPedido, type TotalesPedido, esOrigenOtro, normalizarDetalleOrigen } from "@hangar421/shared";
import { motivoDescuentoGeneral, motivoDescuentoProducto, totalesConDescuentos, type DescuentosVenta } from "../caja/descuentoVenta";
import { registrarConsumoMonedero, revertirConsumoMonedero } from "./monederoRepo";
import type { ItemCarrito } from "../store/carritoStore";
import type { CodigoOrigen } from "../caja/origenVenta";
import { normalizarNombreCliente, notasConNombreCliente } from "../caja/nombreCliente";
import { encolarSync } from "./outboxRepo";
import { obtenerOCrearDispositivoId, obtenerOCrearSucursalIdLocal, obtenerOCrearEmpresaIdLocal } from "./dispositivoLocal";
import { descontarConsumoLocal, recetasParaConsumo, lecheParaConsumo, gruposObligatoriosLocales } from "./inventarioRepo";

export interface PagoVenta {
  metodo: string;
  /** Lo que el pago CUBRE de la venta, en pesos — no lo que entregó el cliente. Es lo que
   *  suman el corte y los reportes por método (ver efectivoEsperadoPorMoneda). */
  monto: number;
  referencia?: string;
  /** Solo para el ticket ("paga con" y cambio); no viaja al ERP. */
  montoRecibido?: number;
  /** Solo EFECTIVO_USD: dólares entregados y pesos por dólar. */
  montoUsd?: number;
  tipoCambio?: number;
  /** Solo MONEDERO_EMPLEADO: la empleada (usuario) a cuyo monedero se carga. */
  empleadoId?: string;
}

/** Para ventas que no nacen en el carrito de mostrador (pedidos de DiDi/Uber/Rappi aceptados en
 *  Admin → Plataformas, ver plataformas/aceptarPedidoPlataforma.ts). Todo es opcional: sin
 *  opciones la venta es la de mostrador de siempre. */
export interface OpcionesVenta {
  /** Id ya acordado con el ERP: el Pedido del ERP se creó con este mismo id al aceptar el
   *  pedido de la plataforma, y así /sync/push lo reconoce en vez de crear otro. */
  ventaId?: string;
  canalOrigen?: CanalOrigen;
  /** 'DIDI' | 'UBER' | 'RAPPI': separa estas ventas en el corte y los reportes. Sin él, mostrador. */
  plataforma?: CodigoOrigen | null;
  tipo?: TipoPedido;
  notas?: string;
  /** Cortesía autorizada con PIN de supervisor (ver caja/cortesia.ts). Los totales que recibe
   *  confirmarVenta ya vienen con lo regalado como descuento; aquí se deja el registro. */
  cortesia?: { motivo: string; autorizadoPorId: string };
  /** Descuentos del cajero (general y/o por producto, sin PIN). Los totales de la venta SE
   *  RECALCULAN desde aquí con la misma función que el backend, así lo guardado, lo que se manda
   *  al ERP y lo que se cobra no pueden discrepar. No se combina con `cortesia`. */
  descuentos?: DescuentosVenta;
}

import { inicioDelDiaLocal } from "../caja/folioDia";

export interface VentaConfirmada {
  id: string;
  folioLocal: number;
  /** Folio del día (se reinicia a #1 cada día): el que ve el cajero y sale en el ticket. */
  folioDia?: number;
  total: number;
}

/** El corazón de la venta offline: UNA transacción cubre la venta + sus items + sus pagos + los
 *  dos eventos de sync (PEDIDO/CREATE, PAGO) — todo o nada, nunca una venta a medias. `id`/
 *  `idempotencyKey` se generan con uuid7() ANTES de abrir la transacción, así que aunque la
 *  llamada se reintentara completa después de un fallo, la restricción UNIQUE de
 *  `ventas.idempotency_key` evita duplicarla (no debería pasar nunca en la práctica, ya que la
 *  transacción de SQLite es atómica de por sí, pero es la misma defensa en profundidad que ya
 *  usa el outbox contra reintentos de /sync/push, ver sync.service.ts del backend). */
export async function confirmarVenta(
  db: SQLiteDatabase,
  datos: {
    items: ItemCarrito[];
    pagos: PagoVenta[];
    totales: TotalesPedido;
    turnoId: string | null;
    usuarioId: string;
    /** Nombre del pedido para entregarlo (ticket + comanda). Opcional. */
    nombreCliente?: string | null;
    /** De dónde viene el cliente (solo en sucursales que lo preguntan). */
    origenCliente?: { id: string; nombre: string; detalle?: string | null } | null;
  },
  opciones: OpcionesVenta = {},
): Promise<VentaConfirmada> {
  if (datos.items.length === 0) throw new Error("El carrito está vacío");
  // "Otro" con campo abierto: solo se guarda si de verdad eligió Otro (Galaviz 17/12).
  const detalleOrigen = datos.origenCliente && esOrigenOtro(datos.origenCliente.nombre) ? normalizarDetalleOrigen(datos.origenCliente.detalle) : null;
  if (opciones.descuentos && opciones.cortesia) throw new Error("Una venta no puede llevar descuento y cortesía a la vez");
  if (opciones.descuentos && datos.pagos.some((p) => p.metodo === "MONEDERO_EMPLEADO")) {
    throw new Error("Una venta con crédito de empleado no puede llevar descuento");
  }
  // El crédito cubre la cuenta COMPLETA: nada de "crédito + el resto en efectivo".
  if (datos.pagos.some((p) => p.metodo === "MONEDERO_EMPLEADO") && datos.pagos.some((p) => p.metodo !== "MONEDERO_EMPLEADO")) {
    throw new Error("El crédito de empleado tiene que cubrir toda la cuenta; si no alcanza, es compra normal");
  }

  const calculoDescuentos = opciones.descuentos ? totalesConDescuentos(datos.items, opciones.descuentos) : null;
  const totales: TotalesPedido = calculoDescuentos
    ? { subtotal: calculoDescuentos.subtotal, descuentoTotal: calculoDescuentos.descuentoTotal, impuesto: 0, total: calculoDescuentos.total }
    : datos.totales;

  const { suficiente, faltante } = validarPagoSuficiente(datos.pagos, totales.total);
  if (!suficiente) throw new Error(`El total pagado no cubre el importe a pagar (faltan $${faltante.toFixed(2)})`);

  const nombreCliente = normalizarNombreCliente(datos.nombreCliente);
  const ventaId = opciones.ventaId ?? uuid7();
  const canalOrigen = opciones.canalOrigen ?? CanalOrigen.APP_POS_MOVIL;
  const idempotencyKeyVenta = uuid7();
  const ahora = new Date().toISOString();
  const [sucursalId, dispositivoId, empresaId] = await Promise.all([
    obtenerOCrearSucursalIdLocal(db),
    obtenerOCrearDispositivoId(db),
    obtenerOCrearEmpresaIdLocal(db),
  ]);

  let folioLocal = 0;
  let folioDia = 1;

  await db.withTransactionAsync(async () => {
    // Consecutivo POR SUCURSAL (migración 3): cada sucursal numera sus tickets desde 1, sin
    // heredar los folios de otra en la que este mismo dispositivo haya operado antes.
    const { siguiente } = (await db.getFirstAsync<{ siguiente: number }>(
      "SELECT COALESCE(MAX(folio_local), 0) + 1 AS siguiente FROM ventas WHERE sucursal_id = ?",
      sucursalId,
    )) ?? { siguiente: 1 };
    folioLocal = siguiente;
    // Folio del día: el siguiente entre las ventas de HOY (medianoche de la tablet) de la sucursal.
    const delDia = await db.getFirstAsync<{ siguienteDia: number }>(
      "SELECT COALESCE(MAX(folio_dia), 0) + 1 AS siguienteDia FROM ventas WHERE sucursal_id = ? AND created_at >= ?",
      sucursalId,
      inicioDelDiaLocal(new Date(ahora)),
    );
    folioDia = Number(delDia?.siguienteDia) || 1;

    await db.runAsync(
      `INSERT INTO ventas
         (id, sucursal_id, folio_local, folio_dia, mesa_id, cliente_id, estado, subtotal, descuento_monto, impuestos, total, canal_origen, turno_id, usuario_id, notas, created_at, updated_at, idempotency_key, nombre_cliente, plataforma, origen_cliente_id, origen_cliente, origen_cliente_detalle)
       VALUES (?, ?, ?, ?, NULL, NULL, 'COBRADA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ventaId, sucursalId, folioLocal, folioDia, totales.subtotal, totales.descuentoTotal, totales.impuesto, totales.total,
      canalOrigen, datos.turnoId, datos.usuarioId, opciones.notas ?? null, ahora, ahora, idempotencyKeyVenta, nombreCliente, opciones.plataforma ?? null,
      datos.origenCliente?.id ?? null, datos.origenCliente?.nombre ?? null, detalleOrigen,
    );

    const itemsPayload: {
      productoId: string;
      nombreProducto: string;
      precioUnitario: number;
      cantidad: number;
      notas?: string;
      /** Promoción con la que se vendió: el ERP recalcula el precio especial con su definición. */
      promocionId?: string;
      modificadores: { opcionModificadorId: string }[];
      descuento?: { tipo: string; valor: number; motivo: string };
    }[] = [];
    for (const [indice, item] of datos.items.entries()) {
      const itemId = uuid7();
      await db.runAsync(
        "INSERT INTO venta_items (id, venta_id, producto_id, nombre_snapshot, precio_unit_snapshot, cantidad, descuento_item, notas, promocion_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        itemId, ventaId, item.productoId, item.nombreProducto, item.precioUnitario, item.cantidad, calculoDescuentos?.porLinea[indice] ?? 0, item.notas ?? null, item.promocionId ?? null,
      );
      const descuentoLinea = opciones.descuentos?.porProducto[item.id];
      if (descuentoLinea && (calculoDescuentos?.porLinea[indice] ?? 0) > 0) {
        await db.runAsync(
          "INSERT INTO descuentos (id, venta_id, tipo, valor, motivo, autorizado_por_id, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)",
          uuid7(), ventaId, descuentoLinea.tipo, descuentoLinea.valor, motivoDescuentoProducto(item.nombreProducto, descuentoLinea), ahora,
        );
      }

      // Snapshot del nombre y del precio extra, no solo el id: el ticket y el historial deben
      // seguir leyéndose aunque el modificador se renombre o desaparezca del catálogo.
      for (const modificador of item.modificadores ?? []) {
        await db.runAsync(
          "INSERT INTO venta_item_modificadores (id, venta_item_id, opcion_modificador_id, nombre_snapshot, precio_extra_snapshot) VALUES (?, ?, ?, ?, ?)",
          uuid7(), itemId, modificador.opcionModificadorId, modificador.nombreOpcion, round2(modificador.precioExtra),
        );
      }

      itemsPayload.push({
        productoId: item.productoId,
        // Lo que se cobró por la línea (sin modificadores). El ERP solo lo usa si no tiene el
        // producto: lo registra con este nombre y precio en vez de rechazar la venta entera.
        nombreProducto: item.nombreProducto,
        precioUnitario: item.precioUnitario,
        cantidad: item.cantidad,
        notas: item.notas,
        ...(item.promocionId ? { promocionId: item.promocionId } : {}),
        // El backend resuelve precio y nombre por su cuenta desde OpcionModificador (ver
        // PedidosService.resolverItem), así que solo necesita el id — igual que manda el
        // Comandero.
        modificadores: (item.modificadores ?? []).map((m) => ({ opcionModificadorId: m.opcionModificadorId })),
        ...(descuentoLinea && (calculoDescuentos?.porLinea[indice] ?? 0) > 0
          ? { descuento: { tipo: descuentoLinea.tipo, valor: descuentoLinea.valor, motivo: motivoDescuentoProducto(item.nombreProducto, descuentoLinea) } }
          : {}),
      });
    }

    // Descuento general: una fila aparte. El ERP lo recalcula con sus precios sobre lo que queda
    // tras los descuentos por producto (calcularDescuentosVenta, el mismo orden que usa la tablet).
    const descuentoGeneral = opciones.descuentos?.general;
    if (descuentoGeneral && (calculoDescuentos?.descuentoGeneral ?? 0) > 0) {
      await db.runAsync(
        "INSERT INTO descuentos (id, venta_id, tipo, valor, motivo, autorizado_por_id, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)",
        uuid7(), ventaId, descuentoGeneral.tipo, descuentoGeneral.valor, motivoDescuentoGeneral(descuentoGeneral), ahora,
      );
    }

    if (opciones.cortesia && totales.descuentoTotal > 0) {
      await db.runAsync(
        "INSERT INTO descuentos (id, venta_id, tipo, valor, motivo, autorizado_por_id, created_at) VALUES (?, ?, 'MONTO', ?, ?, ?, ?)",
        uuid7(), ventaId, round2(totales.descuentoTotal), opciones.cortesia.motivo, opciones.cortesia.autorizadoPorId, ahora,
      );
    }

    const pagosPayload: PagoVenta[] = [];
    for (const pago of datos.pagos) {
      await db.runAsync(
        "INSERT INTO pagos (id, venta_id, metodo, monto, referencia, created_at, idempotency_key, monto_recibido, monto_usd, tipo_cambio, empleado_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        uuid7(), ventaId, pago.metodo, round2(pago.monto), pago.referencia ?? null, ahora, uuid7(),
        pago.montoRecibido != null ? round2(pago.montoRecibido) : null, pago.montoUsd ?? null, pago.tipoCambio ?? null, pago.empleadoId ?? null,
      );
      // Crédito de empleado: el consumo baja el saldo YA (dentro de la misma transacción), sin
      // esperar al ERP. Su id es el de la venta, el mismo con que el ERP lo registrará.
      if (pago.metodo === "MONEDERO_EMPLEADO") {
        if (!pago.empleadoId) throw new Error("El pago con crédito de empleado necesita la empleada");
        await registrarConsumoMonedero(db, { ventaId, usuarioId: pago.empleadoId, monto: round2(pago.monto), fecha: ahora });
      }
      pagosPayload.push({
        metodo: pago.metodo,
        monto: round2(pago.monto),
        referencia: pago.referencia,
        ...(pago.montoUsd != null ? { montoUsd: round2(pago.montoUsd), tipoCambio: pago.tipoCambio } : {}),
        ...(pago.empleadoId ? { empleadoId: pago.empleadoId } : {}),
      });
    }

    // Orden PEDIDO→PAGO: sync_outbox se drena por orden_secuencia (Fase 2a) — el pago necesita
    // que el pedido ya exista server-side, y encolarSync() reserva el siguiente correlativo en
    // el orden en que se llama, así que basta con llamarlo en este orden.
    await encolarSync(db, {
      entidad: SyncEntidad.PEDIDO,
      operacion: SyncOperacion.CREATE,
      entidadId: ventaId,
      sucursalId,
      dispositivoId,
      usuarioId: datos.usuarioId,
      payload: {
        empresaId,
        mesaId: undefined,
        clienteId: undefined,
        tipo: opciones.tipo ?? TipoPedido.MOSTRADOR,
        numComensales: 1,
        meseroId: datos.usuarioId,
        canalOrigen,
        // El nombre del cliente viaja en las notas del pedido: así lo ve también el ERP/cocina.
        notasGenerales: notasConNombreCliente(nombreCliente, opciones.notas),
        // El ERP recalcula con sus precios; lo que se respeta es lo que pagó el cliente.
        cortesia: opciones.cortesia ? { totalACobrar: totales.total, motivo: opciones.cortesia.motivo } : undefined,
        descuentoGeneral: descuentoGeneral && (calculoDescuentos?.descuentoGeneral ?? 0) > 0
          ? { tipo: descuentoGeneral.tipo, valor: descuentoGeneral.valor, motivo: motivoDescuentoGeneral(descuentoGeneral) }
          : undefined,
        cortesiaAutorizadaPorId: opciones.cortesia?.autorizadoPorId,
        idempotencyKey: idempotencyKeyVenta,
        // El turno viaja con la venta: es lo que permite al ERP saber qué ventas pertenecen a
        // cada corte sin deducirlo por el cajero (ver CajaService.filtroVentasDelTurno).
        turnoId: datos.turnoId ?? undefined,
        // De dónde viene el cliente (Benito Juárez): el ERP lo cuenta en su reporte.
        origenClienteId: datos.origenCliente?.id,
        origenClienteNombre: datos.origenCliente?.nombre,
        origenClienteDetalle: detalleOrigen ?? undefined,
        items: itemsPayload,
        enviarInmediato: true,
      },
    });

    await encolarSync(db, {
      entidad: SyncEntidad.PAGO,
      operacion: SyncOperacion.CREATE,
      entidadId: ventaId,
      sucursalId,
      dispositivoId,
      usuarioId: datos.usuarioId,
      payload: { pedidoId: ventaId, pagos: pagosPayload, cajeroId: datos.usuarioId },
    });
  });

  // Baja del almacén local lo que consumió la venta (receta del producto + la de cada opción
  // elegida). Va DESPUÉS de la transacción y sin cortar la venta si algo falla: el ERP descuenta
  // por su cuenta al recibir el pedido y el siguiente pull trae la cifra oficial — esto solo hace
  // que la tablet enseñe la existencia correcta en el momento, también sin conexión.
  try {
    await descontarInventarioDeVenta(db, datos.items, sucursalId, ventaId);
  } catch {
    /* el inventario local se corrige en el siguiente pull */
  }

  return { id: ventaId, folioLocal, folioDia, total: totales.total };
}

/** Consumo de una venta aplicado al almacén local. Expuesta para poder probarla. */
export async function descontarInventarioDeVenta(
  db: SQLiteDatabase,
  items: ItemCarrito[],
  sucursalId: string,
  ventaId?: string,
): Promise<void> {
  const productoIds = [...new Set(items.map((i) => i.productoId))];
  // Opción obligatoria sin elegir (pedido de DiDi sin "Caliente / Fría"): la primera del grupo,
  // para que se descuenten el vaso y la tapa (igual que el ERP, ver opcionesObligatoriasPorOmision).
  const grupos = await gruposObligatoriosLocales(db, productoIds);
  const porOmision = new Map(items.map((i, idx) => [idx, opcionesObligatoriasPorOmision(grupos[i.productoId] ?? [], (i.modificadores ?? []).map((m) => m.opcionModificadorId))]));
  const opcionIds = [...new Set(items.flatMap((i, idx) => [...(i.modificadores ?? []).map((m) => m.opcionModificadorId), ...(porOmision.get(idx) ?? [])]))];
  const recetas = await recetasParaConsumo(db, productoIds, opcionIds);
  // Leche por bebida: cada hoja de receta dice cuánta leche lleva (menos con cold foam o shot), y
  // si no eligieron leche se descuenta la entera por omisión.
  const leche = await lecheParaConsumo(db, productoIds, opcionIds);
  if (recetas.porProducto.length === 0 && recetas.porOpcion.length === 0 && (recetas.porOpcionProducto ?? []).length === 0 && Object.keys(leche.porProducto).length === 0) return;
  const consumo = consumoDeVenta(
    items.map((i, idx) => {
      const elegidas = (i.modificadores ?? []).map((m) => ({ opcionModificadorId: m.opcionModificadorId }));
      return {
        productoId: i.productoId,
        cantidad: i.cantidad,
        modificadores: [...elegidas, ...(porOmision.get(idx) ?? []).map((opcionModificadorId) => ({ opcionModificadorId }))],
        leche: ajusteDeLeche(
          leche.porProducto[i.productoId],
          elegidas.flatMap((m) => {
            const o = leche.opciones[m.opcionModificadorId];
            return o ? [{ opcionModificadorId: m.opcionModificadorId, grupo: o.grupo, opcion: o.opcion }] : [];
          }),
          leche.porOmision ?? null,
        ),
      };
    }),
    agruparRecetas(recetas.porProducto, recetas.porOpcion, recetas.porPreparacion ?? [], recetas.porOpcionProducto ?? []),
  );
  await descontarConsumoLocal(db, consumo, sucursalId, ventaId);
}

export interface DatosCancelacion {
  ventaId: string;
  motivo: string;
  solicitadaPorId: string;
  autorizadaPorId: string;
  autorizadaPorNombre: string;
}

/**
 * Cancela una venta de forma LÓGICA: cambia el estado y guarda quién, cuándo y por qué. No se
 * borra nada — el folio, los items y los pagos siguen ahí para auditar.
 *
 * Efecto en caja: el corte solo suma ventas 'COBRADA' (ver efectivoDelTurno y reportesRepo), así
 * que al cancelar baja solo el efectivo esperado, que es exactamente lo que ocurre en el cajón
 * al devolver el dinero. No hace falta un movimiento de caja aparte, y meterlo lo contaría dos
 * veces.
 *
 * Se encola como PEDIDO/UPDATE para que el ERP aplique la misma cancelación. Si la venta todavía
 * no había subido, sube ya cancelada — y si estaba en ERROR, la cancelación no la desbloquea:
 * son dos cosas distintas y se ven por separado en Admin → Sincronización.
 */
export async function cancelarVenta(db: SQLiteDatabase, datos: DatosCancelacion): Promise<void> {
  const venta = await db.getFirstAsync<any>("SELECT id, estado, folio_local FROM ventas WHERE id = ?", datos.ventaId);
  if (!venta) throw new Error("Venta no encontrada");
  if (venta.estado === "CANCELADA") return; // idempotente ante un doble toque

  const ahora = new Date().toISOString();
  const [sucursalId, dispositivoId] = await Promise.all([
    obtenerOCrearSucursalIdLocal(db),
    obtenerOCrearDispositivoId(db),
  ]);

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `UPDATE ventas SET estado = 'CANCELADA', cancelada_at = ?, cancelada_motivo = ?,
         cancelada_solicitada_por = ?, cancelada_autorizada_por = ?, cancelada_autorizada_por_nombre = ?,
         updated_at = ?
       WHERE id = ?`,
      ahora, datos.motivo, datos.solicitadaPorId, datos.autorizadaPorId, datos.autorizadaPorNombre,
      ahora, datos.ventaId,
    );
    // Si se había pagado con crédito de empleado, el saldo vuelve a la empleada.
    await revertirConsumoMonedero(db, datos.ventaId);

    await encolarSync(db, {
      entidad: SyncEntidad.PEDIDO,
      operacion: SyncOperacion.UPDATE,
      entidadId: datos.ventaId,
      sucursalId,
      dispositivoId,
      usuarioId: datos.solicitadaPorId,
      payload: {
        accion: "CANCELAR",
        pedidoId: datos.ventaId,
        motivo: datos.motivo,
        // Quién autorizó viaja al ERP para el registro de auditoría. La validación del PIN ya
        // ocurrió en la terminal (ver auth/autorizacion.ts): tiene que funcionar sin red, que es
        // cuando más falta hace poder cancelar.
        autorizadoPorId: datos.autorizadaPorId,
        autorizadoPorNombre: datos.autorizadaPorNombre,
        solicitadoPorId: datos.solicitadaPorId,
        canceladaAtLocal: ahora,
      },
    });
  });
}

export interface DatosCambioMetodoPago {
  ventaId: string;
  /** Los pagos NUEVOS, completos (reemplazan a los anteriores). */
  pagos: PagoVenta[];
  solicitadaPorId: string;
  autorizadaPorId: string;
  autorizadaPorNombre: string;
  motivo?: string;
}

/** Lo que una venta cobrada tiene registrado hoy como pagos (para ofrecer el cambio de método). */
export async function pagosDeVenta(db: SQLiteDatabase, ventaId: string): Promise<PagoVenta[]> {
  const filas = await db.getAllAsync<any>(
    "SELECT metodo, monto, referencia, monto_recibido, monto_usd, tipo_cambio, empleado_id FROM pagos WHERE venta_id = ? ORDER BY created_at",
    ventaId,
  );
  return filas.map((f) => ({
    metodo: f.metodo,
    monto: f.monto,
    referencia: f.referencia ?? undefined,
    montoRecibido: f.monto_recibido ?? undefined,
    montoUsd: f.monto_usd ?? undefined,
    tipoCambio: f.tipo_cambio ?? undefined,
    empleadoId: f.empleado_id ?? undefined,
  }));
}

/**
 * Cambia el método de pago de una venta YA COBRADA (el cajero marcó efectivo y fue tarjeta, o al
 * revés). Reemplaza los pagos locales y encola PAGO/UPDATE (accion CAMBIAR_METODO) para que el
 * ERP haga lo mismo (PedidosService.cambiarPagosDesdeTerminal). La venta, sus productos y su
 * total no se tocan; el corte y los reportes por método se recalculan solos porque leen `pagos`.
 *
 * No admite crédito de empleado en ninguno de los dos lados: ese pago mueve el monedero y
 * cambiarlo a mano dejaría el saldo mal — para eso se cancela la venta y se vuelve a cobrar.
 * Autorizado con PIN de supervisor en la terminal (igual que cancelar): cambiar efectivo por
 * tarjeta mueve el efectivo esperado del corte.
 */
export async function cambiarMetodoPago(db: SQLiteDatabase, datos: DatosCambioMetodoPago): Promise<void> {
  const venta = await db.getFirstAsync<any>("SELECT id, estado, total, folio_local FROM ventas WHERE id = ?", datos.ventaId);
  if (!venta) throw new Error("Venta no encontrada");
  if (venta.estado !== "COBRADA") throw new Error("Solo se puede cambiar el método de pago de una venta cobrada");
  if (datos.pagos.length === 0) throw new Error("Hace falta al menos un pago");
  const actuales = await pagosDeVenta(db, datos.ventaId);
  const conMonedero = (lista: PagoVenta[]) => lista.some((p) => p.metodo === "MONEDERO_EMPLEADO");
  if (conMonedero(actuales) || conMonedero(datos.pagos)) {
    throw new Error("Una venta con crédito de empleado no admite cambio de método: cancélala y vuelve a cobrarla");
  }
  const { suficiente, faltante } = validarPagoSuficiente(datos.pagos, Number(venta.total));
  if (!suficiente) throw new Error(`Los pagos no cubren el total de la venta (faltan $${faltante.toFixed(2)})`);

  const ahora = new Date().toISOString();
  const [sucursalId, dispositivoId] = await Promise.all([obtenerOCrearSucursalIdLocal(db), obtenerOCrearDispositivoId(db)]);
  const pagosPayload: PagoVenta[] = datos.pagos.map((p) => ({
    metodo: p.metodo,
    monto: round2(p.monto),
    referencia: p.referencia,
    ...(p.montoUsd != null ? { montoUsd: round2(p.montoUsd), tipoCambio: p.tipoCambio } : {}),
  }));

  await db.withTransactionAsync(async () => {
    await db.runAsync("DELETE FROM pagos WHERE venta_id = ?", datos.ventaId);
    for (const pago of datos.pagos) {
      await db.runAsync(
        "INSERT INTO pagos (id, venta_id, metodo, monto, referencia, created_at, idempotency_key, monto_recibido, monto_usd, tipo_cambio, empleado_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)",
        uuid7(), datos.ventaId, pago.metodo, round2(pago.monto), pago.referencia ?? null, ahora, uuid7(),
        pago.montoRecibido != null ? round2(pago.montoRecibido) : null, pago.montoUsd ?? null, pago.tipoCambio ?? null,
      );
    }
    await db.runAsync("UPDATE ventas SET updated_at = ? WHERE id = ?", ahora, datos.ventaId);
    await encolarSync(db, {
      entidad: SyncEntidad.PAGO,
      operacion: SyncOperacion.UPDATE,
      entidadId: datos.ventaId,
      sucursalId,
      dispositivoId,
      usuarioId: datos.solicitadaPorId,
      payload: {
        accion: "CAMBIAR_METODO",
        pedidoId: datos.ventaId,
        pagos: pagosPayload,
        cajeroId: datos.solicitadaPorId,
        autorizadoPorId: datos.autorizadaPorId,
        autorizadoPorNombre: datos.autorizadaPorNombre,
        motivo: datos.motivo,
        cambiadoAtLocal: ahora,
      },
    });
  });
}
