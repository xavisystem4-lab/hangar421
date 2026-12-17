import { Injectable, Logger } from "@nestjs/common";
import {
  CanalOrigen,
  EstadoPedidoItem,
  JwtPayload,
  SyncChange,
  SyncEntidad,
  SyncEnvelope,
  SyncItemResult,
  SyncOperacion,
  SyncPullResponse,
  SyncStatus,
} from "@hangar421/shared";
import { PrismaService } from "../prisma/prisma.service";
import { resolverDispositivoId } from "../common/dispositivo.util";
import { registrarUsuarioDesdeTerminal } from "../common/usuario-terminal.util";
import { PedidosService } from "../pedidos/pedidos.service";
import { MesasService } from "../mesas/mesas.service";
import { InventarioService } from "../inventario/inventario.service";
import { CajaService } from "../caja/caja.service";
import { CatalogoService } from "../catalogo/catalogo.service";
import { AlcanceSync } from "./alcance-sync";
import { SolicitudesProductoService } from "../solicitudes-producto/solicitudes-producto.service";
import { ImportacionHubService } from "./importacion-hub.service";

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private prisma: PrismaService,
    private pedidos: PedidosService,
    private mesas: MesasService,
    private inventario: InventarioService,
    private caja: CajaService,
    private catalogo: CatalogoService,
    private solicitudesProducto: SolicitudesProductoService,
    private importacionHub: ImportacionHubService,
  ) {}

  /** Aplica un lote de operaciones offline. Idempotente: reenviar el mismo lote
   *  (reintento de red) no duplica nada — se identifica por `idempotencyKey`.
   *
   *  Cada item se valida contra la sesión (ver AlcanceSync) ANTES de tocar nada: uno fuera de
   *  alcance se rechaza sin registrarse en `sync_queue_items` ni dar de alta el dispositivo en
   *  una sucursal ajena, y no impide aplicar el resto del lote. */
  async push(items: SyncEnvelope[], sesion: JwtPayload): Promise<{ resultados: SyncItemResult[]; serverTime: string }> {
    const resultados: SyncItemResult[] = [];
    const alcance = new AlcanceSync(this.prisma, sesion);
    let primeroAceptado: SyncEnvelope | undefined;

    for (const original of items) {
      const item = await this.altaEnSucursalDeLaSesion(original, alcance, sesion);
      const rechazo = await alcance.motivoDeRechazo(item);
      if (rechazo) {
        this.logger.warn(`Rechazado ${item.entidad}/${item.operacion} (${item.id}) de ${sesion.sub}: ${rechazo}`);
        resultados.push({ id: item.id, idempotencyKey: item.idempotencyKey, estado: SyncStatus.ERROR, error: rechazo });
        continue;
      }
      primeroAceptado ??= item;
      resultados.push(await this.aplicarItem(item, alcance.empresaId));
    }

    // Sin sesión a propósito: una venta vieja de la cola offline (hecha en otra sucursal antes
    // de cambiar) no debe mover el equipo; de eso se encarga el latido, que nombra la activa.
    if (primeroAceptado) await this.marcarVisto(primeroAceptado.dispositivoId, primeroAceptado.sucursalId);

    return { resultados, serverTime: new Date().toISOString() };
  }

  /**
   * Operaciones que llegan nombrando una sucursal a la que la sesión no tiene acceso y que se
   * registran en la sucursal ACTIVA de la sesión en vez de rechazarse: altas de persona
   * (USUARIO) siempre, y cualquier otra operación solo si su sucursal es un id provisional que
   * el ERP no conoce.
   *
   * Pasa cuando la persona se dio de alta en la tablet antes de enlazarla al ERP (la sucursal es
   * un id provisional que el ERP no conoce) o cuando la tablet estuvo enlazada a otra sucursal que
   * su código ya no tiene. Ese rechazo era permanente: la persona sigue trabajando en esa tablet
   * pero nunca llegaba al ERP. La sucursal activa del token es justo donde está trabajando.
   *
   * Una venta, un turno o un cobro que nombra otra sucursal REAL se sigue rechazando.
   * Y nada se mueve si la sesión no tiene acceso a su sucursal activa.
   */
  private async altaEnSucursalDeLaSesion(item: SyncEnvelope, alcance: AlcanceSync, sesion: JwtPayload): Promise<SyncEnvelope> {
    const activa = sesion.sucursalId;
    if (!activa || item.sucursalId === activa) return item;
    if (item.sucursalId && (await alcance.sucursalAccesible(item.sucursalId))) return item;

    // Una venta, turno o movimiento solo se mueve si su sucursal NO EXISTE en el ERP: es el id
    // provisional que la tablet usa antes de enlazarse, así que solo pudo pasar en la tablet
    // misma, que trabaja en su sucursal activa. Si nombra una sucursal real a la que no tiene
    // acceso, NO se mueve: sería pasar dinero de una sucursal a otra.
    if (item.entidad !== SyncEntidad.USUARIO && item.sucursalId && (await alcance.sucursalExiste(item.sucursalId))) return item;

    if (!(await alcance.sucursalAccesible(activa))) return item;
    this.logger.log(`${item.entidad} ${item.id} de ${sesion.sub}: sucursal ${item.sucursalId ?? "(ninguna)"} sin acceso, se registra en la activa ${activa}`);
    return { ...item, sucursalId: activa };
  }

  /**
   * Marca la terminal como vista ahora (el CRM lo lee como "en línea / offline").
   *
   * El cliente manda su propia huella de instalación, que en el modelo es
   * `Dispositivo.identificador`, NO `Dispositivo.id`. Esto actualizaba por `id`, así que nunca
   * encontraba la fila y el `.catch()` se lo tragaba en silencio: el indicador de "en línea"
   * no se encendía jamás para ningún cliente. Se resuelve la huella igual que hace
   * `aplicarItem` antes de guardar un SyncQueueItem.
   */
  /**
   * Operaciones rechazadas por el ERP que siguen sin aplicarse.
   *
   * `SyncQueueItem` no tiene `empresaId` ni `sucursalId` propios: cuelga del dispositivo, así
   * que el acotamiento va por la sucursal del dispositivo. Es también lo que garantiza que un
   * usuario no vea los problemas de otra empresa.
   *
   * Se devuelve el `ultimoError` tal cual lo generó el backend: quien lee esto es un
   * administrador tratando de entender por qué falta una venta, y un mensaje genérico no le
   * serviría de nada. No lleva el `payload`, que puede contener datos del ticket completo.
   */
  /** Marca de cambios del ERP para esta empresa (ver MarcaCambioErp). Sin marca: version null. */
  async cambiosErp(empresaId: string) {
    const marca = await this.prisma.marcaCambioErp.findUnique({ where: { empresaId } });
    return { version: marca?.version.toISOString() ?? null, que: marca?.que ?? null, dispositivoId: marca?.dispositivoId ?? null };
  }

  async listarProblemas(empresaId: string, sucursalId?: string) {
    const items = await this.prisma.syncQueueItem.findMany({
      where: {
        estado: SyncStatus.ERROR,
        // La empresa sigue saliendo del dispositivo; la sucursal, de la operación misma (los
        // registros viejos sin sucursal caen a la del dispositivo).
        dispositivo: { sucursal: { empresaId } },
        ...(sucursalId ? { OR: [{ sucursalId }, { sucursalId: null, dispositivo: { sucursalId } }] } : {}),
      },
      include: { dispositivo: { select: { nombre: true, tipo: true, sucursal: { select: { id: true, nombre: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const sucursales = await this.prisma.sucursal.findMany({ where: { empresaId }, select: { id: true, nombre: true } });
    const nombresSucursal = new Map(sucursales.map((x) => [x.id, x.nombre]));

    return items.map((i) => ({
      id: i.id,
      entidad: i.entidad,
      entidadId: i.entidadId,
      operacion: i.operacion,
      intentos: i.intentos,
      ultimoError: i.ultimoError,
      createdAt: i.createdAt,
      terminal: i.dispositivo.nombre,
      tipoTerminal: i.dispositivo.tipo,
      sucursal: (i.sucursalId && nombresSucursal.get(i.sucursalId)) ? { id: i.sucursalId, nombre: nombresSucursal.get(i.sucursalId)! } : i.dispositivo.sucursal,
    }));
  }

  /**
   * Con `sesion` (solo el latido la pasa), además mueve el equipo a la sucursal activa que
   * reporta. El APK vinculado a la empresa queda registrado en la primera sucursal por orden
   * alfabético (ver vincularAEmpresa) y el latido solo refrescaba `ultimaConexion`: en
   * Sucursales salía una sucursal "conectada" que no era donde la tablet estaba trabajando, y la
   * real se veía sin conexión. La sucursal se valida contra la sesión para que un latido no
   * pueda colgar el equipo de una sucursal ajena.
   */
  async marcarVisto(huella: string | undefined, sucursalId: string | undefined, sesion?: JwtPayload): Promise<void> {
    if (!huella) return;
    const dispositivoId = await resolverDispositivoId(this.prisma, huella, sucursalId);
    if (!dispositivoId) return;

    const mover = !!sesion && !!sucursalId && (await new AlcanceSync(this.prisma, sesion).sucursalAccesible(sucursalId));
    await this.prisma.dispositivo
      .update({
        where: { id: dispositivoId },
        data: { ultimaConexion: new Date(), ...(mover ? { sucursalId } : {}) },
      })
      .catch(() => undefined);
  }

  /** ¿La operación ya existe en el ERP aunque este intento haya fallado? (carrera entre dos
   *  envíos del mismo evento). Solo para altas cuyo resultado se puede comprobar por id. */
  private async yaQuedoAplicado(item: SyncEnvelope): Promise<boolean> {
    const otro = await this.prisma.syncQueueItem.findUnique({ where: { idempotencyKey: item.idempotencyKey } });
    if (otro?.estado === SyncStatus.SYNCED) return true;
    if (item.entidad === SyncEntidad.PEDIDO && item.operacion === SyncOperacion.CREATE) {
      const pedido = await this.prisma.pedido.findUnique({ where: { id: item.id }, select: { sucursalId: true } });
      return !!pedido && (!item.sucursalId || pedido.sucursalId === item.sucursalId);
    }
    return false;
  }

  private async aplicarItem(item: SyncEnvelope, empresaId: string): Promise<SyncItemResult> {
    const previo = await this.prisma.syncQueueItem.findUnique({ where: { idempotencyKey: item.idempotencyKey } });
    if (previo?.estado === SyncStatus.SYNCED) {
      return { id: item.id, idempotencyKey: item.idempotencyKey, estado: SyncStatus.SYNCED };
    }

    // `SyncQueueItem.dispositivoId` es una llave foránea obligatoria hacia Dispositivo.id —
    // se resuelve/autoregistra la huella que manda el cliente antes de usarla (ver dispositivo.util.ts).
    const dispositivoId = (await resolverDispositivoId(this.prisma, item.dispositivoId, item.sucursalId)) ?? item.dispositivoId;

    const datosBase = {
      dispositivoId,
      entidad: item.entidad,
      entidadId: item.id,
      operacion: item.operacion,
      payload: item.payload as any,
      idempotencyKey: item.idempotencyKey,
      sucursalId: item.sucursalId ?? null,
    };
    const marcarSincronizado = () =>
      this.prisma.syncQueueItem.upsert({
        where: { idempotencyKey: item.idempotencyKey },
        update: { estado: SyncStatus.SYNCED, syncedAt: new Date(), ultimoError: null, intentos: { increment: 1 }, sucursalId: item.sucursalId ?? undefined },
        create: { ...datosBase, estado: SyncStatus.SYNCED, intentos: 1, syncedAt: new Date() },
      });

    try {
      await this.enrutar(item, empresaId);
      await marcarSincronizado();
      return { id: item.id, idempotencyKey: item.idempotencyKey, estado: SyncStatus.SYNCED };
    } catch (error: any) {
      // Dos envíos simultáneos del mismo evento (temporizador + "Subir a ERP"): uno entra y el
      // otro choca con "Unique constraint failed on the fields: (`id`)". Si la operación ya quedó
      // aplicada, no es un error — antes el que perdía la carrera marcaba ERROR encima del SYNCED
      // y el ERP avisaba de ventas "rechazadas" que sí estaban registradas.
      if (await this.yaQuedoAplicado(item)) {
        await marcarSincronizado();
        return { id: item.id, idempotencyKey: item.idempotencyKey, estado: SyncStatus.SYNCED };
      }
      this.logger.warn(`Fallo al aplicar ${item.entidad}/${item.operacion} (${item.id}): ${error.message}`);
      // Nunca se pisa un SYNCED con ERROR (yaQuedoAplicado ya revisó si otro envío lo aplicó).
      await this.prisma.syncQueueItem.upsert({
        where: { idempotencyKey: item.idempotencyKey },
        update: { estado: SyncStatus.ERROR, ultimoError: error.message, intentos: { increment: 1 }, sucursalId: item.sucursalId ?? undefined },
        create: { ...datosBase, estado: SyncStatus.ERROR, ultimoError: error.message, intentos: 1 },
      });
      return { id: item.id, idempotencyKey: item.idempotencyKey, estado: SyncStatus.ERROR, error: error.message };
    }
  }

  private async enrutar(item: SyncEnvelope, empresaId: string) {
    const p = item.payload as any;
    switch (item.entidad) {
      case SyncEntidad.PEDIDO:
        if (item.operacion === SyncOperacion.CREATE) {
          await this.pedidos.crear({
            id: item.id,
            // De la sesión, nunca del payload: el cliente no elige en qué empresa escribe.
            empresaId,
            sucursalId: item.sucursalId,
            mesaId: p.mesaId,
            clienteId: p.clienteId,
            tipo: p.tipo,
            numComensales: p.numComensales,
            meseroId: p.meseroId ?? item.usuarioId,
            dispositivoId: item.dispositivoId,
            canalOrigen: p.canalOrigen ?? CanalOrigen.APP_MESERO,
            notasGenerales: p.notasGenerales,
            idempotencyKey: item.idempotencyKey,
            turnoId: p.turnoId,
            // De dónde viene el cliente (solo las sucursales que lo preguntan, ver OrigenCliente).
            origenClienteId: p.origenClienteId,
            origenClienteNombre: p.origenClienteNombre,
            origenClienteDetalle: p.origenClienteDetalle,
            items: p.items,
            // Se perdía este campo al reconstruir el pedido desde la cola offline (outbox), así
            // que un pedido que se cae por corte de red y se reintenta luego por /sync/push
            // nacía en EstadoPedido.ABIERTO en vez de ENVIADO — invisible para siempre en "Por
            // cobrar" (que solo filtra ENVIADO/EN_PREPARACION/LISTO) porque ya no hay flujo de
            // cocina que lo transicione. `?? true`: todo PEDIDO/CREATE que llega por el outbox
            // de un mesero es una orden que el mesero ya dio por enviada.
            enviarInmediato: p.enviarInmediato ?? true,
            // Cortesía autorizada en la terminal (APK): se guarda como descuento del pedido.
            cortesia: p.cortesia,
            cortesiaAutorizadaPorId: p.cortesiaAutorizadaPorId,
            // Descuento general del cajero (APK). El de cada producto viaja dentro de `items`.
            // Hay que nombrarlo aquí: el pedido se reconstruye campo por campo, y sin esto el ERP
            // registraría la venta a precio completo mientras la tablet cobró con descuento.
            descuentoGeneral: p.descuentoGeneral,
          }, { desdeTerminal: true });
        } else if (item.operacion === SyncOperacion.UPDATE && p.accion === "CANCELAR") {
          // Cancelación hecha en una terminal, con el PIN del gerente ya validado allí (ver
          // PedidosService.cancelarDesdeTerminal). Llega por la cola como cualquier otra
          // operación, así que funciona igual si la tienda estaba sin red al cancelar.
          await this.pedidos.cancelarDesdeTerminal(p.pedidoId ?? item.id, {
            motivo: p.motivo ?? "Cancelada desde la terminal",
            autorizadoPorId: p.autorizadoPorId,
            autorizadoPorNombre: p.autorizadoPorNombre,
            solicitadoPorId: p.solicitadoPorId ?? item.usuarioId,
          });
        }
        break;

      case SyncEntidad.PEDIDO_ITEM:
        if (item.operacion === SyncOperacion.UPDATE) {
          await this.pedidos.cambiarEstadoItem(p.pedidoId, item.id, p.estado as EstadoPedidoItem);
        }
        break;

      case SyncEntidad.PAGO:
        if (item.operacion === SyncOperacion.UPDATE && p.accion === "CAMBIAR_METODO") {
          // Cambio de método de pago de una venta ya cobrada (APK → Ventas → Cambiar método),
          // autorizado con PIN en la terminal. Reemplaza los pagos; el corte se recalcula solo.
          await this.pedidos.cambiarPagosDesdeTerminal(p.pedidoId ?? item.id, {
            pagos: p.pagos,
            cajeroId: p.cajeroId ?? item.usuarioId,
            autorizadoPorId: p.autorizadoPorId,
            autorizadoPorNombre: p.autorizadoPorNombre,
            motivo: p.motivo,
          });
          break;
        }
        await this.pedidos.cobrar(
          p.pedidoId,
          { pagos: p.pagos, cajeroId: p.cajeroId ?? item.usuarioId },
          item.createdAtLocal ? new Date(item.createdAtLocal) : undefined,
        );
        break;

      case SyncEntidad.DESCUENTO:
        await this.pedidos.aplicarDescuento(p.pedidoId, {
          tipo: p.tipo,
          valor: p.valor,
          motivo: p.motivo,
          autorizadoPorId: p.autorizadoPorId,
          password: p.password,
        });
        break;

      case SyncEntidad.MESA:
        await this.mesas.cambiarEstado(item.id, p.estado);
        break;

      case SyncEntidad.MOVIMIENTO_INVENTARIO:
        await this.inventario.registrarMovimiento({
          sucursalId: item.sucursalId,
          insumoId: p.insumoId,
          tipo: p.tipo,
          cantidad: p.cantidad,
          motivo: p.motivo,
          usuarioId: item.usuarioId,
          dispositivoId: item.dispositivoId,
          idempotencyKey: item.idempotencyKey,
        }, {
          // La tablet manda en un CONTEO la cantidad contada, no la diferencia: fija la existencia.
          fijarConteo: true,
        });
        break;

      // Insumo dado de alta o editado en la tablet (guardado primero allá, sin depender del ERP).
      case SyncEntidad.INSUMO:
        await this.inventario.aplicarInsumoDesdeTerminal({
          id: item.id,
          empresaId,
          sucursalId: item.sucursalId,
          operacion: item.operacion === SyncOperacion.CREATE ? "CREATE" : "UPDATE",
          datos: p ?? {},
        });
        break;

      // Secciones del conteo físico y la sección de cada insumo (ver InventarioService.secciones).
      case SyncEntidad.SECCION_INVENTARIO:
        await this.inventario.guardarSeccion(item.sucursalId, { id: p.seccionId ?? item.id, nombre: p.nombre, orden: p.orden, activo: p.activo });
        break;

      case SyncEntidad.INSUMO_SECCION:
        await this.inventario.asignarSeccion(item.sucursalId, p.insumoId, p.seccionId ?? null);
        break;

      case SyncEntidad.TURNO:
        if (item.operacion === SyncOperacion.CREATE) {
          // Con el MISMO id que el turno de la terminal: el corte, los movimientos y las ventas
          // lo nombran así (ver CajaService.abrirTurno).
          await this.caja.abrirTurno({
            id: p.turnoId ?? item.id,
            sucursalId: item.sucursalId,
            cajaId: p.cajaId,
            usuarioId: item.usuarioId ?? p.usuarioId,
            montoInicial: p.montoInicial,
            tipoCambioUsd: p.tipoCambioUsd,
            desdeTerminal: true,
          });
        } else if (p.accion === "REASIGNAR") {
          // Relevo de cajero con la caja abierta. Llega por la cola como todo lo demás, así
          // que funciona igual si la tienda estaba sin red al hacerlo. La autorización ya la
          // validó la terminal con el PIN del supervisor.
          await this.caja.reasignarTurno(p.turnoId ?? item.id, {
            nuevoUsuarioId: p.nuevoUsuarioId,
            autorizadoPorId: p.autorizadoPorId ?? item.usuarioId,
            motivo: p.motivo,
          }, { desdeTerminal: true });
        } else {
          // `desgloseEfectivo` se perdía al llegar por la cola offline: el POS Windows sí lo
          // manda en su POST directo, pero un corte hecho en el APK llegaba sin el conteo de
          // billetes y monedas, así que no había forma de auditarlo después.
          await this.caja.cerrarTurno(p.turnoId, p.montoFinalDeclarado, p.desgloseEfectivo, {
            declarado: p.montoFinalDeclaradoUsd,
            tipoCambio: p.tipoCambioUsd,
          }, { desdeTerminal: true });
        }
        break;

      // Ingreso/egreso individual dentro de un turno ya abierto (distinto de TURNO, que es
      // abrir/cerrar el turno completo) — usado por apps/pos-terminal (ver turnosRepo.ts).
      case SyncEntidad.MOVIMIENTO_CAJA:
        await this.caja.registrarMovimiento(
          {
            turnoId: p.turnoId,
            tipo: p.tipo,
            monto: p.monto,
            motivo: p.motivo,
            usuarioId: item.usuarioId ?? p.usuarioId,
          },
          { sucursalId: item.sucursalId, momento: item.createdAtLocal ? new Date(item.createdAtLocal) : new Date() },
        );
        break;

      // Cambio de precio/disponibilidad por sucursal (no crea un Producto nuevo — eso sigue sin
      // ruta de sync, ver apps/pos-terminal/src/db/catalogoAdminRepo.ts). `p.precio` presente ⇒
      // vino de editar el precio; si no, es solo un toggle de disponibilidad.
      // Usuario dado de alta en la terminal, con el mismo id (ver registrarUsuarioDesdeTerminal).
      // La empresa sale de la sesión y la sucursal del sobre, ya validada por AlcanceSync.
      case SyncEntidad.USUARIO:
        await registrarUsuarioDesdeTerminal(this.prisma, {
          id: item.id,
          empresaId,
          sucursalId: item.sucursalId,
          nombre: p.nombre,
          rol: p.rol,
        });
        break;

      // Producto que no existe en el catálogo: se registra la solicitud, nunca el producto.
      case SyncEntidad.SOLICITUD_PRODUCTO:
        await this.solicitudesProducto.crear({
          id: item.id,
          empresaId,
          sucursalId: item.sucursalId,
          usuarioId: item.usuarioId ?? p.usuarioId,
          dispositivoHuella: item.dispositivoId,
          texto: p.texto,
          solicitadaEn: item.createdAtLocal ? new Date(item.createdAtLocal) : undefined,
        });
        break;

      // Venta cerrada de un POS de Windows standalone (ver ImportacionHubService).
      case SyncEntidad.VENTA_HUB:
        await this.importacionHub.importarVenta({ id: item.id, empresaId, sucursalId: item.sucursalId, huellaHub: item.dispositivoId, venta: p });
        break;

      // Alta de producto hecha en la tablet (Admin → Catálogo). La empresa sale del token, nunca
      // del payload; la sucursal del sobre es donde queda en venta.
      case SyncEntidad.PRODUCTO:
        if (item.operacion === SyncOperacion.CREATE) {
          await this.catalogo.altaProductoDesdeTerminal({
            id: item.id,
            empresaId,
            sucursalId: item.sucursalId,
            categoriaId: p.categoriaId,
            nombre: p.nombre,
            precioBase: p.precioBase,
            subcategoria: p.subcategoria,
            estacionPreparacion: p.estacionPreparacion,
            modificadorIds: p.modificadorIds,
          });
        } else {
          // UPDATE trae solo lo que cambió: nombre/categoría, orden y/o la lista de modificadores. Una
          // lista ausente NO es "ninguno": no se toca (editar el nombre no debe vaciarla).
          if (p.nombre !== undefined || p.categoriaId !== undefined || p.orden !== undefined) {
            await this.catalogo.editarDatosProducto(empresaId, item.id, { nombre: p.nombre, categoriaId: p.categoriaId, orden: p.orden });
          }
          if (Array.isArray(p.modificadorIds)) await this.catalogo.fijarModificadoresDeProducto(empresaId, item.id, p.modificadorIds);
        }
        break;

      // Grupo de modificadores creado en la tablet; se encola antes que el producto que lo usa.
      case SyncEntidad.MODIFICADOR: {
        const grupo = { id: item.id, empresaId, nombre: p.nombre, tipo: p.tipo, obligatorio: p.obligatorio, opciones: p.opciones };
        if (item.operacion === SyncOperacion.UPDATE) await this.catalogo.editarModificadorDesdeTerminal(grupo);
        else await this.catalogo.crearModificadorDesdeTerminal(grupo);
        break;
      }

      // Promoción (precio especial) creada o editada en la tablet: definición completa, upsert.
      case SyncEntidad.PROMOCION:
        await this.catalogo.guardarPromocionDesdeTerminal({
          id: item.id,
          empresaId,
          usuarioId: item.usuarioId,
          sucursalId: p.sucursalId,
          nombre: p.nombre,
          tipo: p.tipo,
          valor: p.valor,
          productoIds: p.productoIds,
          dias: p.dias,
          horaInicio: p.horaInicio,
          horaFin: p.horaFin,
          fechaInicio: p.fechaInicio,
          fechaFin: p.fechaFin,
          activo: p.activo,
        });
        break;

      case SyncEntidad.PRODUCTO_SUCURSAL:
        if (p.precio != null) {
          await this.catalogo.fijarPrecioSucursal(p.productoId, item.sucursalId, p.precio, p.disponible ?? true);
        } else {
          await this.catalogo.fijarDisponibilidad(p.productoId, item.sucursalId, p.disponible);
        }
        break;
    }
  }

  /** Cambios de la sucursal desde el cursor `since` (o todo el catálogo/estado activo si se omite). */
  async pull(sucursalId: string, since?: string): Promise<SyncPullResponse> {
    const cursor = since ? new Date(since) : new Date(0);
    const ahora = new Date();

    const [pedidos, mesas, productosSucursal, inventario] = await Promise.all([
      this.prisma.pedido.findMany({
        where: { sucursalId, updatedAt: { gt: cursor } },
        include: { items: { include: { modificadores: true } } },
        take: 500,
      }),
      this.prisma.mesa.findMany({ where: { sucursalId } }),
      this.prisma.productoSucursal.findMany({ where: { sucursalId } }),
      this.prisma.inventarioSucursal.findMany({ where: { sucursalId } }),
    ]);

    const cambios: SyncChange[] = [
      ...pedidos.map((p) => ({
        entidad: SyncEntidad.PEDIDO,
        operacion: SyncOperacion.UPDATE,
        id: p.id,
        payload: p,
        updatedAtServer: p.updatedAt.toISOString(),
      })),
      ...mesas.map((m) => ({
        entidad: SyncEntidad.MESA,
        operacion: SyncOperacion.UPDATE,
        id: m.id,
        payload: m,
        updatedAtServer: ahora.toISOString(),
      })),
      ...productosSucursal.map((ps) => ({
        entidad: SyncEntidad.PRODUCTO_SUCURSAL,
        operacion: SyncOperacion.UPDATE,
        id: ps.id,
        payload: ps,
        updatedAtServer: ahora.toISOString(),
      })),
      ...inventario.map((inv) => ({
        entidad: SyncEntidad.INVENTARIO_SUCURSAL,
        operacion: SyncOperacion.UPDATE,
        id: inv.id,
        payload: inv,
        updatedAtServer: ahora.toISOString(),
      })),
    ];

    return { cambios, cursor: ahora.toISOString() };
  }
}
