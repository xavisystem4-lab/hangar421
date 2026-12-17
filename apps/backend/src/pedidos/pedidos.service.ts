import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import {
  EstadoMesa,
  EstadoPedido,
  EstadoPedidoItem,
  MetodoPago,
  RolUsuario,
  TipoDescuento,
  TipoMovimientoInventario,
  WS_EVENTS,
  calcularMontoDescuento,
  calcularTotalesPedido,
  calcularCortesia,
  precioConPromocion,
  calcularDescuentosVenta,
  consumoDeVenta,
  agruparRecetas,
  ajusteDeLeche,
  lechePorOmision,
  opcionesObligatoriasPorOmision,
  validarPagoSuficiente, normalizarDetalleOrigen } from "@hangar421/shared";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import {
  armarDesglose,
  armarResumen,
  condicionesDeTrazabilidad,
  hoyEnZona,
  limiteDelDia,
  normalizarPaginacion,
  type FiltroVentas,
} from "./ventas-consulta";
import { RealtimeGateway } from "../realtime/realtime.gateway";
import { AuthService } from "../auth/auth.service";
import { resolverDispositivoId } from "../common/dispositivo.util";
import {
  AgregarItemsDto,
  AplicarDescuentoDto,
  CobrarPedidoDto,
  PagoDto,
  CrearPedidoDto,
} from "./dto/pedido.dto";

/** Roles que pueden autorizar acciones sensibles (cancelar una cuenta, aplicar un descuento) —
 *  deben coincidir con lo que muestran ModalCancelarPedido.tsx/ModalDescuento.tsx en el selector
 *  de "quién autoriza". */
const ROLES_AUTORIZAN_SUPERVISOR = [RolUsuario.SUPERVISOR, RolUsuario.ADMIN_SUCURSAL, RolUsuario.ADMIN_CORPORATIVO];

@Injectable()
export class PedidosService {
  private readonly logger = new Logger("Pedidos");

  constructor(private prisma: PrismaService, private realtime: RealtimeGateway, private auth: AuthService) {}

  /** `estados` (plural) filtra por una LISTA de estados — lo usa el POS para la cola de
   *  "Pedidos por cobrar" (ENVIADO/EN_PREPARACION/LISTO a la vez; no existe un único valor de
   *  `estado` que cubra "todavía no se cobra ni se canceló"). `estado` (singular) se mantiene
   *  para los llamados existentes que sí filtran por uno solo. Se incluyen `mesero`/`cliente`
   *  además de `mesa` para que esa pantalla pueda mostrar quién tomó el pedido y en qué mesa
   *  sin resolver cada ID aparte. */
  async listar(sucursalId: string, estado?: EstadoPedido, estados?: EstadoPedido[]) {
    return this.prisma.pedido.findMany({
      where: { sucursalId, ...(estado ? { estado } : {}), ...(estados?.length ? { estado: { in: estados } } : {}) },
      include: {
        items: { include: { modificadores: true, producto: true } },
        pagos: true,
        mesa: true,
        mesero: { select: { id: true, nombre: true } },
        cliente: { select: { id: true, nombre: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Consulta de ventas del ERP: lo que alimenta el módulo de Ventas y el detalle del ticket.
   *
   * Tres decisiones que no se ven en la firma:
   *
   *  - **Se listan TODOS los estados, no solo COBRADO.** El dashboard solo suma las cobradas, y
   *    eso hacía que una venta que llegó a medias (el pedido entró pero su pago no, así que se
   *    quedó en ABIERTO) desapareciera sin dejar rastro. Aquí se ve, con su estado, que es la
   *    única forma de notar que hay algo que reparar. Al total solo suman las cobradas.
   *  - **El día se calcula en la zona de la sucursal**, no en la del servidor (Railway corre en
   *    UTC). Ver `limiteDelDia`.
   *  - **Sin `sucursalId` devuelve el consolidado de la empresa.** Solo llega aquí sin él quien
   *    pasó SucursalAccessGuard, es decir un ADMIN_CORPORATIVO.
   */
  async consultarVentas(empresaId: string, filtro: FiltroVentas) {
    const zona = await this.zonaHoraria(filtro.sucursalId, empresaId);
    const desde = filtro.desde ?? hoyEnZona(zona);
    const hasta = filtro.hasta ?? desde;

    const where: Prisma.PedidoWhereInput = {
      empresaId,
      ...(filtro.sucursalId ? { sucursalId: filtro.sucursalId } : {}),
      ...(filtro.estado ? { estado: filtro.estado } : {}),
      createdAt: { gte: limiteDelDia(desde, zona, "inicio"), lte: limiteDelDia(hasta, zona, "fin") },
      AND: [
        ...(filtro.busqueda?.trim() ? [this.filtroBusqueda(filtro.busqueda.trim())] : []),
        ...(condicionesDeTrazabilidad(filtro) as Prisma.PedidoWhereInput[]),
      ],
    };

    const { take, skip } = normalizarPaginacion(filtro.limite, filtro.offset);

    // El resumen se calcula sobre TODO el rango, no sobre la página: si no, el total cambiaría
    // al pasar de página, que es exactamente lo que nadie espera de un total.
    const [items, totalFilas, paraResumen] = await Promise.all([
      this.prisma.pedido.findMany({
        where,
        include: {
          // El nombre del producto no se copia en la línea del pedido (a diferencia del SQLite
          // del APK), así que viene por la relación.
          items: { select: { id: true, cantidad: true, precioUnitario: true, producto: { select: { nombre: true } } } },
          pagos: { select: { metodo: true, monto: true } },
          mesero: { select: { id: true, nombre: true } },
          cajero: { select: { id: true, nombre: true } },
          sucursal: { select: { id: true, nombre: true } },
          dispositivo: { select: { id: true, nombre: true, tipo: true } },
          turno: { select: { id: true, estado: true, fechaApertura: true, fechaCierre: true } },
        },
        orderBy: { createdAt: "desc" },
        take,
        skip,
      }),
      this.prisma.pedido.count({ where }),
      this.prisma.pedido.findMany({
        where,
        select: {
          estado: true,
          total: true,
          canalOrigen: true,
          // Lo cargado a crédito de empleado no es venta real: se resta del total vendido.
          // Todos los pagos: el crédito de empleado se resta del total vendido y el resto
          // arma el resumen por método de pago (con los dólares recibidos en EFECTIVO_USD).
          pagos: { select: { metodo: true, monto: true, montoUsd: true, tipoCambio: true } },
          mesero: { select: { id: true, nombre: true } },
          cajero: { select: { id: true, nombre: true } },
          dispositivo: { select: { id: true, nombre: true, tipo: true } },
        },
      }),
    ]);

    return {
      rango: { desde, hasta, zona },
      resumen: armarResumen(
        paraResumen.map((p) => ({
          estado: p.estado,
          total: Number(p.total),
          credito: (p.pagos ?? []).filter((x) => x.metodo === MetodoPago.MONEDERO_EMPLEADO).reduce((s, x) => s + Number(x.monto), 0),
        })),
      ),
      desglose: armarDesglose(
        paraResumen.map((p) => ({
          estado: p.estado,
          total: Number(p.total),
          canalOrigen: p.canalOrigen,
          usuario: p.cajero ?? p.mesero,
          dispositivo: p.dispositivo,
          pagos: (p.pagos ?? []).map((x) => ({
            metodo: x.metodo,
            monto: Number(x.monto),
            montoUsd: x.montoUsd != null ? Number(x.montoUsd) : null,
            tipoCambio: x.tipoCambio != null ? Number(x.tipoCambio) : null,
          })),
        })),
      ),
      paginacion: { total: totalFilas, limite: take, offset: skip },
      items: items.map((p) => ({
        id: p.id,
        folio: p.folio,
        fecha: p.createdAt,
        estado: p.estado,
        canalOrigen: p.canalOrigen,
        total: Number(p.total),
        subtotal: Number(p.subtotal),
        descuento: Number(p.descuentoTotal),
        impuestos: Number(p.impuesto),
        sucursal: p.sucursal,
        // `mesero`/`cajero` pueden venir vacíos en una venta que se sincronizó desde una terminal
        // cuyo cajero se dio de alta sin conexión (ver usuariosLocalesRepo.mapaUsuariosErp): se
        // guarda la venta sin atribución antes que perderla.
        mesero: p.mesero,
        cajero: p.cajero,
        dispositivo: p.dispositivo,
        turno: p.turno,
        numItems: p.items.length,
        items: p.items.map((i) => ({
          id: i.id,
          nombre: i.producto?.nombre ?? "—",
          cantidad: i.cantidad,
          // El subtotal de la línea no se guarda: se recompone. Puede quedar por debajo del
          // total del ticket si el pedido llevaba modificadores con precio, por eso el importe
          // que manda siempre es el `total` del pedido, no la suma de estas líneas.
          subtotal: Math.round(i.cantidad * Number(i.precioUnitario) * 100) / 100,
        })),
        pagos: p.pagos.map((pa) => ({ metodo: pa.metodo, monto: Number(pa.monto) })),
      })),
    };
  }

  /**
   * Valores posibles de los filtros de trazabilidad del módulo de Ventas: los usuarios y
   * dispositivos que de verdad aparecen en ventas de la empresa (o de la sucursal), no el
   * padrón completo. Así el selector incluye también a los usuarios dados de alta en una tablet
   * y a las terminales que ya no están activas pero tienen historial, y no ofrece opciones que
   * darían siempre cero resultados.
   */
  async opcionesFiltroVentas(empresaId: string, sucursalId?: string) {
    const where: Prisma.PedidoWhereInput = { empresaId, ...(sucursalId ? { sucursalId } : {}) };
    const [meseros, cajeros, dispositivos] = await Promise.all([
      this.prisma.pedido.findMany({ where: { ...where, meseroId: { not: null } }, distinct: ["meseroId"], select: { mesero: { select: { id: true, nombre: true } } } }),
      this.prisma.pedido.findMany({ where: { ...where, cajeroId: { not: null } }, distinct: ["cajeroId"], select: { cajero: { select: { id: true, nombre: true } } } }),
      this.prisma.pedido.findMany({
        where: { ...where, dispositivoId: { not: null } },
        distinct: ["dispositivoId"],
        select: { dispositivo: { select: { id: true, nombre: true, tipo: true, sucursal: { select: { nombre: true } } } } },
      }),
    ]);

    const usuarios = new Map<string, { id: string; nombre: string }>();
    for (const u of [...meseros.map((m) => m.mesero), ...cajeros.map((c) => c.cajero)]) {
      if (u) usuarios.set(u.id, u);
    }
    return {
      usuarios: [...usuarios.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
      dispositivos: dispositivos
        .map((d) => d.dispositivo)
        .filter((d): d is NonNullable<typeof d> => !!d)
        .map((d) => ({ id: d.id, nombre: d.nombre, tipo: d.tipo, sucursal: d.sucursal.nombre }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
    };
  }

  /** Busca por folio exacto si lo que se tecleó es un número, y si no por nombre de producto
   *  dentro del ticket — que es como se busca "la venta del café" cuando no se recuerda el
   *  folio. */
  private filtroBusqueda(texto: string): Prisma.PedidoWhereInput {
    // `folio` es texto (lo arma la terminal, no es un autoincremental), así que se busca por
    // coincidencia parcial: tecleando "42" salen el 42 y el 1042, que es lo que se espera al
    // recordar solo el final de un folio.
    return {
      OR: [
        { folio: { contains: texto, mode: "insensitive" } },
        { items: { some: { producto: { nombre: { contains: texto, mode: "insensitive" } } } } },
      ],
    };
  }

  /** Zona de la sucursal; si es el consolidado, la de la empresa a través de su primera
   *  sucursal. El `default` del esquema es America/Mexico_City, así que siempre hay una. */
  /**
   * De dónde viene el cliente (Benito Juárez: gimnasio, hotel…). Si el lugar no es de esa sucursal
   * o ya no existe, se guarda solo el nombre que mandó la tablet: la venta nunca se rechaza por esto.
   */
  private async origenDelPedido(sucursalId: string, origenClienteId?: string | null, nombre?: string | null, detalle?: string | null) {
    if (!origenClienteId && !nombre) return {};
    // Lo escrito en "Otro" (Galaviz 17/12) se guarda aparte para no partir el reporte.
    const extra = normalizarDetalleOrigen(detalle);
    const conDetalle = extra ? { origenClienteDetalle: extra } : {};
    const origen = origenClienteId
      ? await this.prisma.origenCliente.findUnique({ where: { id: origenClienteId }, select: { id: true, sucursalId: true, nombre: true } })
      : null;
    if (origen && origen.sucursalId === sucursalId) return { origenClienteId: origen.id, origenClienteNombre: origen.nombre, ...conDetalle };
    const texto = nombre ? String(nombre).trim().slice(0, 40) : "";
    return texto ? { origenClienteNombre: texto, ...conDetalle } : {};
  }

  private async zonaHoraria(sucursalId: string | undefined, empresaId: string): Promise<string> {
    const sucursal = sucursalId
      ? await this.prisma.sucursal.findUnique({ where: { id: sucursalId }, select: { timezone: true } })
      : await this.prisma.sucursal.findFirst({ where: { empresaId, activo: true }, select: { timezone: true } });
    return sucursal?.timezone ?? "America/Mexico_City";
  }

  async obtener(id: string) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      include: {
        items: { include: { modificadores: { include: { opcionModificador: true } }, producto: true } },
        pagos: true,
        descuentos: true,
        mesa: true,
        mesero: { select: { id: true, nombre: true } },
        cliente: { select: { id: true, nombre: true } },
      },
    });
    if (!pedido) throw new NotFoundException("Pedido no encontrado");
    return pedido;
  }

  /** Choque de llave primaria al crear (P2002 sobre `id`) porque otro envío del mismo pedido lo
   *  creó un instante antes: es el mismo pedido, no un error. */
  private async esElMismoPedidoYaCreado(e: any, id: string, sucursalId: string): Promise<boolean> {
    const destino = e?.meta?.target;
    const choqueDeId = e?.code === "P2002" && (Array.isArray(destino) ? destino.includes("id") : String(destino ?? "").includes("pkey") || destino === "id");
    if (!choqueDeId) return false;
    const existente = await this.prisma.pedido.findUnique({ where: { id }, select: { sucursalId: true } });
    return !!existente && existente.sucursalId === sucursalId;
  }

  /** Crea un pedido de forma idempotente: si `dto.id` ya existe, devuelve el existente
   *  (reintento de sincronización offline no duplica). */
  /** `opciones.desdeTerminal`: la venta llega por la cola offline y ya ocurrió; un producto que
   *  el ERP no tiene no la rechaza (ver `productoFueraDeCatalogo`). */
  async crear(dto: CrearPedidoDto, opciones: { desdeTerminal?: boolean } = {}) {
    const existente = await this.prisma.pedido.findUnique({ where: { id: dto.id } });
    if (existente) {
      // El reintento idempotente solo vale dentro de la misma sucursal: sin esto, nombrar el id
      // de un pedido ajeno devolvía el pedido completo de otra sucursal.
      if (existente.sucursalId !== dto.sucursalId) throw new ConflictException("Ya existe un pedido con ese id en otra sucursal");
      return this.obtener(dto.id);
    }

    const sucursal = await this.prisma.sucursal.findUniqueOrThrow({ where: { id: dto.sucursalId } });
    const folio = await this.generarFolio(dto.sucursalId);

    const itemsResueltos = await Promise.all(
      dto.items.map((item) => this.resolverItem(item, dto.sucursalId, opciones.desdeTerminal ? dto.empresaId : undefined)),
    );

    const base = calcularTotalesPedido(itemsResueltos, [], Number(sucursal.tasaImpuesto));
    const { subtotal, impuesto } = base;
    // Cortesía de la terminal: se registra como descuento MONTO por lo regalado (calcularCortesia).
    const cortesia = dto.cortesia ? calcularCortesia(subtotal, Number(dto.cortesia.totalACobrar) || 0) : null;
    // Descuentos de la terminal (por producto y/o general). Se recalculan aquí con los precios del
    // ERP con la MISMA función que usa la tablet (calcularDescuentosVenta); incompatibles con la
    // cortesía, que ya regala la venta completa.
    const descuentosTerminal = cortesia ? null : this.armarDescuentosTerminal(dto, itemsResueltos);
    const descuentoTotal = cortesia ? cortesia.montoCortesia : descuentosTerminal?.calculo.descuentoTotal ?? 0;
    const total = cortesia ? cortesia.total : descuentosTerminal ? descuentosTerminal.calculo.total : base.total;
    const cortesiaAutorizadaPorId = cortesia ? await this.resolverUsuarioExistente(dto.cortesiaAutorizadaPorId) : undefined;

    // El POS manda su propia huella de instalación como "dispositivoId" (ver electron/db.ts ->
    // obtenerDeviceId()), pero acá es una llave foránea real hacia Dispositivo.id — se resuelve/
    // autoregistra para que un dispositivo nunca antes visto no rompa la creación del pedido.
    const dispositivoId = await resolverDispositivoId(this.prisma, dto.dispositivoId, dto.sucursalId);

    // `meseroId` y `cajeroId` son llaves foráneas a Usuario. Un cliente offline puede mandar un
    // id que aquí no existe (un cajero dado de alta en la tablet sin conexión, ver
    // usuariosLocalesRepo.mapaUsuariosErp): con Prisma eso es un P2003 que rechaza el pedido
    // ENTERO. Perder la atribución de quién vendió es mucho menos grave que perder la venta, así
    // que el id que no existe se descarta y el pedido entra igual.
    const meseroId = await this.resolverUsuarioExistente(dto.meseroId);
    if (dto.meseroId && !meseroId) {
      this.logger.warn(
        `Pedido ${dto.id}: el usuario ${dto.meseroId} no existe en el ERP — se guarda sin mesero asignado ` +
          "(probable alta de cajero hecha sin conexión, ver usuariosLocalesRepo.mapaUsuariosErp).",
      );
    }

    // Mismo criterio para el turno: `turnoId` es llave foránea y el APK manda el id de SU turno,
    // que el ERP puede no tener (el turno se creó con otro id, o todavía no sube). Rechazaba la
    // venta entera con `pedidos_turnoId_fkey`; ahora entra sin turno y el cobro lo resuelve por
    // cajero y hora (resolverTurnoDelCobro), igual que con las ventas del POS de Windows.
    const turnoId = dto.turnoId ? await this.resolverTurnoExistente(dto.turnoId) : undefined;
    if (dto.turnoId && !turnoId) {
      this.logger.warn(`Pedido ${dto.id}: el turno ${dto.turnoId} no existe en el ERP — se guarda sin turno y se resuelve al cobrar.`);
    }

    // Otro envío del mismo pedido pudo crearlo entre la consulta de arriba y esta transacción
    // (dos sincronizaciones a la vez). Entonces es el mismo pedido: se devuelve el existente.
    const pedido = await this.prisma.$transaction(async (tx) => {
      const creado = await tx.pedido.create({
        data: {
          id: dto.id,
          empresaId: dto.empresaId,
          sucursalId: dto.sucursalId,
          mesaId: dto.mesaId,
          clienteId: dto.clienteId,
          folio,
          tipo: dto.tipo,
          numComensales: dto.numComensales ?? 1,
          meseroId,
          dispositivoId,
          turnoId: turnoId ?? null,
          canalOrigen: dto.canalOrigen,
          notasGenerales: dto.notasGenerales,
          ...(await this.origenDelPedido(dto.sucursalId, dto.origenClienteId, dto.origenClienteNombre, dto.origenClienteDetalle)),
          idempotencyKey: dto.idempotencyKey,
          subtotal,
          impuesto,
          total,
          ...(cortesia && cortesia.montoCortesia > 0
            ? {
                descuentoTotal: cortesia.montoCortesia,
                descuentos: {
                  create: [{
                    tipo: TipoDescuento.MONTO,
                    valor: cortesia.montoCortesia,
                    montoAplicado: cortesia.montoCortesia,
                    motivo: dto.cortesia?.motivo?.trim() || "Cortesía",
                    autorizadoPorId: cortesiaAutorizadaPorId ?? null,
                  }],
                },
              }
            : descuentosTerminal && descuentoTotal > 0
              ? { descuentoTotal, descuentos: { create: descuentosTerminal.filas } }
              : {}),
          estado: dto.enviarInmediato ? EstadoPedido.ENVIADO : EstadoPedido.ABIERTO,
          items: {
            create: itemsResueltos.map((it) => ({
              productoId: it.productoId,
              cantidad: it.cantidad,
              precioUnitario: it.precioUnitario,
              promocionId: it.promocionId,
              notas: it.notas,
              modificadores: {
                create: it.modificadoresSeleccionados.map((m) => ({
                  opcionModificadorId: m.id,
                  precioExtra: m.precioExtra,
                })),
              },
            })),
          },
        },
        // `mesa` incluida — el POS la usa para la notificación nativa de "nuevo pedido de
        // mesero" (mostrar "Mesa 3" en vez de solo el folio, ver App.tsx del POS).
        include: { items: { include: { modificadores: true } }, mesa: true },
      });

      if (dto.mesaId) {
        await tx.mesa.update({ where: { id: dto.mesaId }, data: { estado: EstadoMesa.OCUPADA } });
      }

      return creado;
    }).catch(async (e: any) => {
      if (await this.esElMismoPedidoYaCreado(e, dto.id, dto.sucursalId)) return null;
      throw e;
    });
    if (!pedido) return this.obtener(dto.id);

    this.realtime.emitirASucursal(dto.sucursalId, WS_EVENTS.PEDIDO_CREADO, pedido);
    this.realtime.emitirAEmpresa(dto.empresaId, WS_EVENTS.PEDIDO_CREADO, pedido);
    if (dto.enviarInmediato) {
      this.realtime.emitirASucursal(dto.sucursalId, WS_EVENTS.COMANDA_NUEVA, pedido);
    }
    if (dto.mesaId) {
      this.realtime.emitirASucursal(dto.sucursalId, WS_EVENTS.MESA_ACTUALIZADA, { id: dto.mesaId, estado: EstadoMesa.OCUPADA });
    }
    return pedido;
  }

  async agregarItems(pedidoId: string, dto: AgregarItemsDto) {
    const pedido = await this.prisma.pedido.findUniqueOrThrow({ where: { id: pedidoId } });
    const itemsResueltos = await Promise.all(dto.items.map((item) => this.resolverItem(item, pedido.sucursalId)));

    await this.prisma.$transaction(
      itemsResueltos.map((it) =>
        this.prisma.pedidoItem.create({
          data: {
            pedidoId,
            productoId: it.productoId,
            cantidad: it.cantidad,
            precioUnitario: it.precioUnitario,
            promocionId: it.promocionId,
            notas: it.notas,
            modificadores: {
              create: it.modificadoresSeleccionados.map((m) => ({
                opcionModificadorId: m.id,
                precioExtra: m.precioExtra,
              })),
            },
          },
        }),
      ),
    );

    await this.recalcularTotales(pedidoId);
    const actualizado = await this.obtener(pedidoId);
    this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.PEDIDO_ACTUALIZADO, actualizado);
    return actualizado;
  }

  async enviarACocina(pedidoId: string) {
    const pedido = await this.prisma.pedido.update({
      where: { id: pedidoId },
      data: { estado: EstadoPedido.ENVIADO },
      include: { items: { include: { producto: true, modificadores: { include: { opcionModificador: true } } } } },
    });
    this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.COMANDA_NUEVA, pedido);
    this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.PEDIDO_ACTUALIZADO, pedido);
    return pedido;
  }

  async cambiarEstadoItem(pedidoId: string, itemId: string, estado: EstadoPedidoItem) {
    const item = await this.prisma.pedidoItem.update({
      where: { id: itemId },
      data: { estado },
      include: { pedido: true },
    });

    const items = await this.prisma.pedidoItem.findMany({ where: { pedidoId } });
    const todosListos = items.every((i) => i.estado === EstadoPedidoItem.LISTO || i.estado === EstadoPedidoItem.CANCELADO);
    const algunoEnPrep = items.some((i) => i.estado === EstadoPedidoItem.EN_PREPARACION);

    let nuevoEstadoPedido: EstadoPedido | undefined;
    if (todosListos) nuevoEstadoPedido = EstadoPedido.LISTO;
    else if (algunoEnPrep) nuevoEstadoPedido = EstadoPedido.EN_PREPARACION;

    let pedidoActualizado = item.pedido;
    if (nuevoEstadoPedido && nuevoEstadoPedido !== item.pedido.estado) {
      pedidoActualizado = await this.prisma.pedido.update({
        where: { id: pedidoId },
        data: { estado: nuevoEstadoPedido },
      });
    }

    this.realtime.emitirASucursal(item.pedido.sucursalId, WS_EVENTS.PEDIDO_ITEM_ACTUALIZADO, item);
    if (nuevoEstadoPedido === EstadoPedido.LISTO) {
      this.realtime.emitirASucursal(item.pedido.sucursalId, WS_EVENTS.COMANDA_LISTA, pedidoActualizado);
      if (item.pedido.meseroId) {
        this.realtime.emitirAUsuario(item.pedido.meseroId, WS_EVENTS.COMANDA_LISTA, pedidoActualizado);
      }
    }
    return item;
  }

  async aplicarDescuento(pedidoId: string, dto: AplicarDescuentoDto) {
    const pedido = await this.prisma.pedido.findUniqueOrThrow({ where: { id: pedidoId } });

    // Mismo fix que en cancelar(): este endpoint es alcanzable desde cualquier sesión del POS
    // (cajero incluido, ver pedidos.controller.ts) — lo que de verdad autoriza el descuento es
    // esta contraseña, validada aquí contra el usuario elegido, no el rol de quien esté
    // logueado en la terminal. Antes el PIN se "verificaba" por separado en el frontend
    // (/auth/login-pin) pero el resultado se descartaba y nunca se re-comprobaba en esta
    // mutación real — con una sesión de cajero, el descuento siempre daba 403 sin importar qué
    // PIN se tecleara, porque @Roles exigía que la SESIÓN ya fuera supervisor/admin.
    await this.auth.verificarAutorizacion(dto.autorizadoPorId, dto.password, pedido.sucursalId, ROLES_AUTORIZAN_SUPERVISOR);

    const montoAplicado = calcularMontoDescuento(dto.tipo, dto.valor, Number(pedido.subtotal));

    await this.prisma.descuento.create({
      data: {
        pedidoId,
        tipo: dto.tipo,
        valor: dto.valor,
        montoAplicado,
        motivo: dto.motivo,
        autorizadoPorId: dto.autorizadoPorId,
      },
    });

    await this.recalcularTotales(pedidoId);
    const actualizado = await this.obtener(pedidoId);
    this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.PEDIDO_ACTUALIZADO, actualizado);
    return actualizado;
  }

  /**
   * Turno al que pertenece un cobro que no trae uno: el del cajero, en esa sucursal, que estaba
   * abierto en el momento del cobro.
   *
   * El APK manda `turnoId` al crear la venta, pero el POS de Windows no lo sabe al crear el
   * pedido (lo crea el mesero, lo cobra la caja), ni los pedidos de la app de meseros. Sin esto
   * esas ventas quedaban sin turno: el corte las contaba por cajero + fecha, y el Dashboard no
   * podía filtrar por turno. Se resuelve aquí para que valga igual para todos los clientes.
   * Sin cajero o sin turno que cuadre, se deja vacío (el corte conserva su criterio de respaldo).
   */
  private async resolverTurnoDelCobro(sucursalId: string, cajeroId: string | null | undefined, momento: Date): Promise<string | null> {
    if (!cajeroId) return null;
    const turno = await this.prisma.turno.findFirst({
      where: {
        sucursalId,
        usuarioId: cajeroId,
        fechaApertura: { lte: momento },
        OR: [{ fechaCierre: null }, { fechaCierre: { gte: momento } }],
      },
      orderBy: { fechaApertura: "desc" },
      select: { id: true },
    });
    return turno?.id ?? null;
  }

  /** Cobro: registra pagos, cierra el pedido y descuenta inventario según receta.
   *  `cobradoEn` es cuándo se cobró de verdad: ahora en un cobro en línea, o la hora local de la
   *  terminal si llega tarde por la cola offline (sirve para enlazarlo al turno correcto). */
  async cobrar(pedidoId: string, dto: CobrarPedidoDto, cobradoEn: Date = new Date()) {
    const pedido = await this.obtener(pedidoId);

    // Idempotente ante un doble toque de "Confirmar pago" (doble clic, reintento de red): si ya
    // está cobrado, se devuelve tal cual en vez de insertar pagos duplicados o fallar.
    if (pedido.estado === EstadoPedido.COBRADO) return pedido;

    let { suficiente, totalPagado, faltante } = validarPagoSuficiente(dto.pagos, Number(pedido.total));

    // Pedidos que el ERP valuó con el precio base en vez del de su sucursal (fallo corregido en
    // `resolverItem`): la tablet cobró el precio de la sucursal y el pago quedaba "corto" para
    // siempre, reintentándose en la cola. Antes de rechazar, se revalúa con el precio de la
    // sucursal — solo si el pedido aún no tiene ningún pago, para no tocar uno ya cobrado.
    if (!suficiente && (pedido.pagos?.length ?? 0) === 0 && (await this.revaluarConPreciosDeSucursal(pedidoId, pedido.sucursalId))) {
      const revaluado = await this.prisma.pedido.findUniqueOrThrow({ where: { id: pedidoId }, select: { total: true } });
      pedido.total = revaluado.total;
      ({ suficiente, totalPagado, faltante } = validarPagoSuficiente(dto.pagos, Number(pedido.total)));
    }
    if (!suficiente) {
      throw new BadRequestException(
        `El pago (${totalPagado}) no cubre el total del pedido (${pedido.total}); faltan ${faltante}`,
      );
    }

    // `cajeroId` puede no existir en esta base: el caso real es un cajero dado de alta en la
    // terminal SIN conexión, cuyo id es un uuid7 generado en la tablet que el ERP nunca ha
    // visto (ver usuariosLocalesRepo.mapaUsuariosErp).
    //
    // Esto RECHAZABA el cobro entero con un 400. El pedido ya se había creado —`crear` sí lo
    // tolera— así que la venta se quedaba en ENVIADO: existía en el ERP pero sin pago, no
    // sumaba a ningún total y no había forma de verla. Tres tickets reales acabaron así.
    //
    // Mismo criterio que en `crear`: se cobra sin atribución y se deja constancia en el log.
    // Perder de quién fue el cobro es mucho menos grave que perder el cobro.
    const cajeroId = await this.resolverUsuarioExistente(dto.cajeroId);
    if (dto.cajeroId && !cajeroId) {
      this.logger.warn(
        `Cobro del pedido ${pedidoId}: el cajero ${dto.cajeroId} no existe en el ERP — se registra el pago sin ` +
          "cajero asignado (probable alta de cajero hecha sin conexión).",
      );
    }

    const turnoId = pedido.turnoId ?? (await this.resolverTurnoDelCobro(pedido.sucursalId, cajeroId, cobradoEn));

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.pago.createMany({
          data: dto.pagos.map((p) => ({
            pedidoId,
            metodo: p.metodo,
            monto: p.monto,
            referencia: p.referencia,
            // Solo los pagos en dólares los traen (ver PagoDto).
            montoUsd: p.metodo === MetodoPago.EFECTIVO_USD ? p.montoUsd ?? null : null,
            tipoCambio: p.metodo === MetodoPago.EFECTIVO_USD ? p.tipoCambio ?? null : null,
            usuarioId: cajeroId,
          })),
        });
        // Crédito de empleado: el consumo queda en el monedero de la empleada. Un solo movimiento
        // por venta (su id es el del pedido), así que un reintento no lo duplica.
        const montoMonedero = dto.pagos.filter((p) => p.metodo === MetodoPago.MONEDERO_EMPLEADO).reduce((acc, p) => acc + p.monto, 0);
        if (montoMonedero > 0) {
          const empleadoId = dto.pagos.find((p) => p.metodo === MetodoPago.MONEDERO_EMPLEADO && p.empleadoId)?.empleadoId;
          const monedero = empleadoId ? await tx.monederoEmpleado.findUnique({ where: { usuarioId: empleadoId } }) : null;
          if (monedero) {
            await tx.movimientoMonedero.upsert({
              where: { pedidoId },
              create: { id: pedidoId, usuarioId: monedero.usuarioId, sucursalId: pedido.sucursalId, pedidoId, monto: montoMonedero, createdAt: cobradoEn },
              update: {},
            });
          } else {
            // No se rechaza el cobro: la venta ya ocurrió y perderla es peor que perder el cargo.
            this.logger.warn(`Cobro del pedido ${pedidoId}: pago con crédito de empleado sin monedero válido (empleadoId=${empleadoId ?? "—"}); no se registró el movimiento.`);
          }
        }
        await tx.pedido.update({
          where: { id: pedidoId },
          data: { estado: EstadoPedido.COBRADO, cajeroId, turnoId },
        });
        if (pedido.mesaId) {
          await tx.mesa.update({ where: { id: pedido.mesaId }, data: { estado: EstadoMesa.LIBRE } });
        }
      });
    } catch (e: any) {
      // Prisma P2003 = viola una relación (FK) — el caso más probable es cajeroId/mesaId
      // apuntando a algo que ya no existe. Se traduce a un 400 con el detalle real en vez de
      // dejar que se vaya como 500 genérico ("Error interno del servidor").
      if (e?.code === "P2003") {
        throw new BadRequestException(`No se pudo registrar el cobro — datos inconsistentes (${e.meta?.field_name ?? "relación inválida"}). Vuelve a intentar; si persiste, cierra sesión y entra de nuevo.`);
      }
      throw e;
    }

    await this.descontarInventarioPorReceta(pedido);

    const actualizado = await this.obtener(pedidoId);
    this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.PEDIDO_ACTUALIZADO, actualizado);
    this.realtime.emitirAEmpresa(pedido.empresaId, WS_EVENTS.PEDIDO_ACTUALIZADO, actualizado);
    if (pedido.mesaId) {
      this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.MESA_ACTUALIZADA, { id: pedido.mesaId, estado: EstadoMesa.LIBRE });
    }
    return actualizado;
  }

  /**
   * Cambio de método de pago de una venta YA COBRADA, hecho en una terminal (APK) con el PIN de
   * un supervisor validado allí (SyncEntidad.PAGO / UPDATE, accion CAMBIAR_METODO). El caso real:
   * el cajero registró "efectivo" y el cliente pagó con tarjeta (o al revés).
   *
   * Se reemplazan los pagos del pedido por los nuevos; el pedido, sus items y su total no se
   * tocan. El corte del turno se recalcula solo (CajaService.calcularMontoEsperado lee los pagos).
   * No admite crédito de empleado en ninguno de los dos lados: ese pago mueve el monedero y
   * cambiarlo a mano dejaría el saldo mal — para eso se cancela y se vuelve a cobrar.
   * Idempotente: reenviar el mismo cambio deja los mismos pagos.
   */
  async cambiarPagosDesdeTerminal(
    pedidoId: string,
    datos: { pagos: PagoDto[]; cajeroId?: string; autorizadoPorId?: string; autorizadoPorNombre?: string; motivo?: string },
  ) {
    const pedido = await this.obtener(pedidoId);
    if (pedido.estado !== EstadoPedido.COBRADO) throw new BadRequestException("Solo se puede cambiar el método de pago de una venta cobrada");
    if (!Array.isArray(datos.pagos) || datos.pagos.length === 0) throw new BadRequestException("Hace falta al menos un pago");
    const conMonedero = (lista: { metodo: string }[]) => lista.some((p) => p.metodo === MetodoPago.MONEDERO_EMPLEADO);
    if (conMonedero(pedido.pagos ?? []) || conMonedero(datos.pagos)) {
      throw new BadRequestException("Una venta con crédito de empleado no admite cambio de método de pago: cancélala y vuelve a cobrarla");
    }
    const { suficiente, totalPagado } = validarPagoSuficiente(datos.pagos, Number(pedido.total));
    if (!suficiente) throw new BadRequestException(`Los pagos nuevos (${totalPagado}) no cubren el total de la venta (${pedido.total})`);

    const cajeroId = await this.resolverUsuarioExistente(datos.cajeroId);
    await this.prisma.$transaction(async (tx) => {
      await tx.pago.deleteMany({ where: { pedidoId } });
      await tx.pago.createMany({
        data: datos.pagos.map((p) => ({
          pedidoId,
          metodo: p.metodo,
          monto: p.monto,
          referencia: p.referencia,
          montoUsd: p.metodo === MetodoPago.EFECTIVO_USD ? p.montoUsd ?? null : null,
          tipoCambio: p.metodo === MetodoPago.EFECTIVO_USD ? p.tipoCambio ?? null : null,
          usuarioId: cajeroId,
        })),
      });
    });
    this.logger.log(
      `Pedido ${pedidoId}: método de pago cambiado desde la terminal a ${datos.pagos.map((p) => `${p.metodo} $${p.monto}`).join(" + ")}` +
        ` (autorizó ${datos.autorizadoPorNombre ?? datos.autorizadoPorId ?? "—"}${datos.motivo ? `; motivo: ${datos.motivo}` : ""})`,
    );

    const actualizado = await this.obtener(pedidoId);
    this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.PEDIDO_ACTUALIZADO, actualizado);
    this.realtime.emitirAEmpresa(pedido.empresaId, WS_EVENTS.PEDIDO_ACTUALIZADO, actualizado);
    return actualizado;
  }

  /**
   * Cancelación que llega desde una terminal offline (APK / POS de sucursal), donde el PIN del
   * gerente YA se validó en el dispositivo contra su hash local.
   *
   * Es un camino distinto de `cancelar()` a propósito, por dos motivos:
   *
   *  1. Aquí NO hay contraseña que revalidar. La terminal tiene que poder cancelar sin red —es
   *     justo cuando más falta hace—, así que el punto de autorización es el dispositivo y lo
   *     que llega al ERP es el registro de quién autorizó. Mismo nivel de confianza con el que
   *     esa terminal ya abre caja e inicia sesión offline.
   *  2. Sí admite ventas COBRADAS. En un punto de venta de mostrador la venta nace cobrada, así
   *     que la regla de `cancelar()` ("para eso hace falta una devolución") dejaría sin cancelar
   *     absolutamente todo lo del APK.
   *
   * Cancelar una venta cobrada devuelve al inventario lo que consumió: si no, cada cancelación
   * dejaría un faltante fantasma en el almacén.
   */
  async cancelarDesdeTerminal(
    pedidoId: string,
    datos: { motivo: string; autorizadoPorId?: string; autorizadoPorNombre?: string; solicitadoPorId?: string },
  ) {
    const pedido = await this.obtener(pedidoId);
    if (pedido.estado === EstadoPedido.CANCELADO) return pedido; // idempotente: el reintento de la cola no duplica

    const estabaCobrado = pedido.estado === EstadoPedido.COBRADO;

    await this.prisma.$transaction(async (tx) => {
      await tx.pedido.update({ where: { id: pedidoId }, data: { estado: EstadoPedido.CANCELADO } });
      await tx.pedidoItem.updateMany({ where: { pedidoId }, data: { estado: EstadoPedidoItem.CANCELADO } });
      // Una venta pagada con crédito de empleado devuelve el saldo a la empleada al cancelarse.
      await tx.movimientoMonedero.deleteMany({ where: { pedidoId } });
      if (pedido.mesaId) {
        await tx.mesa.update({ where: { id: pedido.mesaId }, data: { estado: EstadoMesa.LIBRE } });
      }
      await tx.auditLog.create({
        data: {
          empresaId: pedido.empresaId,
          sucursalId: pedido.sucursalId,
          entidad: "PEDIDO",
          entidadId: pedidoId,
          accion: "CANCELAR_DESDE_TERMINAL",
          // El usuario auditado es quien AUTORIZÓ: es la pregunta que se hace siempre al revisar
          // una cancelación. Quién la pidió queda en los datos.
          usuarioId: datos.autorizadoPorId ?? datos.solicitadoPorId,
          datosNuevos: {
            motivo: datos.motivo,
            autorizadoPorNombre: datos.autorizadoPorNombre,
            solicitadoPorId: datos.solicitadoPorId,
            estadoPrevio: pedido.estado,
            total: Number(pedido.total),
          },
        },
      });
    });

    if (estabaCobrado) await this.reponerInventarioPorReceta(pedido, pedidoId);

    const actualizado = await this.obtener(pedidoId);
    this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.PEDIDO_ACTUALIZADO, actualizado);
    this.realtime.emitirAEmpresa(pedido.empresaId, WS_EVENTS.PEDIDO_ACTUALIZADO, actualizado);
    return actualizado;
  }

  async cancelar(pedidoId: string, motivo: string, autorizadoPorId: string, password: string) {
    const pedido = await this.obtener(pedidoId);
    if (pedido.estado === EstadoPedido.COBRADO) {
      throw new BadRequestException("Esta cuenta ya está cobrada — no se puede cancelar (para eso hace falta una devolución).");
    }
    if (pedido.estado === EstadoPedido.CANCELADO) return pedido; // idempotente ante un doble toque

    // Verificación real de autorización: la sesión que llama puede ser un cajero (este endpoint
    // ya no exige rol de supervisor/admin en el propio login del POS, ver pedidos.controller.ts)
    // — lo que de verdad autoriza cancelar es esta contraseña, validada aquí contra el usuario elegido.
    await this.auth.verificarAutorizacion(autorizadoPorId, password, pedido.sucursalId, ROLES_AUTORIZAN_SUPERVISOR);

    await this.prisma.$transaction(async (tx) => {
      await tx.pedido.update({ where: { id: pedidoId }, data: { estado: EstadoPedido.CANCELADO } });
      await tx.pedidoItem.updateMany({ where: { pedidoId }, data: { estado: EstadoPedidoItem.CANCELADO } });
      if (pedido.mesaId) {
        await tx.mesa.update({ where: { id: pedido.mesaId }, data: { estado: EstadoMesa.LIBRE } });
      }
      await tx.auditLog.create({
        data: {
          empresaId: pedido.empresaId,
          sucursalId: pedido.sucursalId,
          entidad: "PEDIDO",
          entidadId: pedidoId,
          accion: "CANCELAR",
          usuarioId: autorizadoPorId,
          datosNuevos: { motivo },
        },
      });
    });
    const actualizado = await this.obtener(pedidoId);
    this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.PEDIDO_ACTUALIZADO, actualizado);
    return actualizado;
  }

  // -- privados ---------------------------------------------------------------

  /** Devuelve el id solo si ese usuario existe de verdad; si no, undefined. Evita que un id
   *  huérfano tumbe la operación entera por violación de clave foránea. */
  private async resolverTurnoExistente(turnoId: string): Promise<string | undefined> {
    const turno = await this.prisma.turno.findUnique({ where: { id: turnoId }, select: { id: true } });
    return turno?.id;
  }

  private async resolverUsuarioExistente(usuarioId?: string | null): Promise<string | undefined> {
    if (!usuarioId) return undefined;
    const usuario = await this.prisma.usuario.findUnique({ where: { id: usuarioId }, select: { id: true } });
    return usuario?.id;
  }

  /** Descuentos por producto + general que mandó la terminal, ya calculados con los precios del
   *  ERP, y las filas de `descuentos` a guardar (una por línea con descuento y una general). */
  private armarDescuentosTerminal(
    dto: CrearPedidoDto,
    itemsResueltos: { nombreProducto: string; precioUnitario: number; cantidad: number; modificadoresPrecio: number }[],
  ) {
    const general = dto.descuentoGeneral ?? null;
    if (!general && !dto.items.some((i) => i.descuento)) return null;
    const calculo = calcularDescuentosVenta(
      itemsResueltos.map((it, i) => ({
        precioUnitario: it.precioUnitario,
        cantidad: it.cantidad,
        modificadoresPrecio: it.modificadoresPrecio,
        descuento: dto.items[i]?.descuento ?? null,
      })),
      general,
    );
    const filas: { tipo: TipoDescuento; valor: number; montoAplicado: number; motivo: string }[] = [];
    itemsResueltos.forEach((it, i) => {
      const d = dto.items[i]?.descuento;
      if (d && calculo.porLinea[i] > 0) {
        filas.push({ tipo: d.tipo, valor: d.valor, montoAplicado: calculo.porLinea[i], motivo: d.motivo?.trim() || `Descuento: ${it.nombreProducto}` });
      }
    });
    if (general && calculo.descuentoGeneral > 0) {
      filas.push({ tipo: general.tipo, valor: general.valor, montoAplicado: calculo.descuentoGeneral, motivo: general.motivo?.trim() || "Descuento general" });
    }
    return { calculo, filas };
  }

  /**
   * Precio de un producto en una sucursal: el de `productos_sucursal` si la sucursal tiene uno
   * propio, si no el precio base. Es la misma regla con la que la tablet vende
   * (`/auth/terminal/precios` y `TerminalService.precios`).
   */
  private async precioEnSucursal(producto: { id: string; precioBase: unknown }, sucursalId?: string): Promise<number> {
    if (sucursalId) {
      const propio = await this.prisma.productoSucursal.findUnique({
        where: { productoId_sucursalId: { productoId: producto.id, sucursalId } },
        select: { precio: true },
      });
      if (propio) return Number(propio.precio);
    }
    return Number(producto.precioBase);
  }

  /**
   * Producto que una venta de la cola offline nombra y el ERP no tiene: se registra INACTIVO con
   * ese mismo id, el nombre y el precio con que se vendió, en la categoría "Fuera de catálogo".
   *
   * Antes el pedido entero se rechazaba ("ya no existe en el catálogo") y se reintentaba para
   * siempre, y detrás de él su cobro ("Pedido no encontrado"). Pero la venta ya ocurrió y el
   * dinero ya se cobró: rechazarla solo la saca de los reportes. Pasaba sobre todo con productos
   * sembrados en la tablet (`hangar-prod-…`) que el ERP nunca tuvo.
   *
   * Inactivo para que no aparezca en ningún catálogo ni se pueda vender; con el mismo id para que
   * un reintento, o una segunda venta del mismo producto, reutilice el mismo registro.
   */
  private async productoFueraDeCatalogo(
    empresaId: string,
    item: { productoId: string; nombreProducto?: string; precioUnitario?: number },
  ) {
    const sembrado = datosDeProductoSembrado(item.productoId);
    const precio = Number.isFinite(Number(item.precioUnitario)) && Number(item.precioUnitario) >= 0
      ? Number(item.precioUnitario)
      : sembrado?.precio ?? 0;
    const nombre = item.nombreProducto?.trim() || sembrado?.nombre || "Producto fuera de catálogo";

    let categoria = await this.prisma.categoriaProducto.findFirst({
      where: { empresaId, nombre: CATEGORIA_FUERA_DE_CATALOGO },
      select: { id: true },
    });
    categoria ??= await this.prisma.categoriaProducto.create({
      data: { empresaId, nombre: CATEGORIA_FUERA_DE_CATALOGO, activo: false, orden: 999 },
      select: { id: true },
    });

    this.logger.warn(`Producto ${item.productoId} no existe en el ERP: se registra inactivo como "${nombre}" a $${precio} para no perder la venta.`);
    return this.prisma.producto.upsert({
      where: { id: item.productoId },
      update: {},
      create: { id: item.productoId, empresaId, categoriaId: categoria.id, nombre, precioBase: precio, activo: false },
    });
  }

  /**
   * Revalúa las líneas de un pedido con el precio de su sucursal (y su promoción, si la tenía) y
   * recalcula los totales. Devuelve si cambió algo. Repara los pedidos que se crearon con el
   * precio base antes de que `resolverItem` usara el de la sucursal.
   */
  private async revaluarConPreciosDeSucursal(pedidoId: string, sucursalId: string): Promise<boolean> {
    const items = await this.prisma.pedidoItem.findMany({
      where: { pedidoId },
      select: { id: true, precioUnitario: true, promocionId: true, producto: { select: { id: true, precioBase: true } } },
    });
    let cambios = 0;
    for (const it of items) {
      let precio = await this.precioEnSucursal(it.producto, sucursalId);
      if (it.promocionId) {
        const promo = await this.prisma.promocion.findUnique({ where: { id: it.promocionId } });
        if (promo) precio = Math.min(precio, precioConPromocion({ tipo: promo.tipo as "PRECIO" | "PORCENTAJE", valor: Number(promo.valor) }, precio));
      }
      if (precio !== Number(it.precioUnitario)) {
        await this.prisma.pedidoItem.update({ where: { id: it.id }, data: { precioUnitario: precio } });
        cambios += 1;
      }
    }
    if (cambios === 0) return false;
    this.logger.warn(`Pedido ${pedidoId}: ${cambios} línea(s) revaluadas con el precio de la sucursal antes de cobrar.`);
    await this.recalcularTotales(pedidoId);
    return true;
  }

  private async resolverItem(
    item: {
      productoId: string;
      cantidad: number;
      notas?: string;
      promocionId?: string;
      modificadores?: { opcionModificadorId: string }[];
      nombreProducto?: string;
      precioUnitario?: number;
    },
    sucursalId?: string,
    /** Solo para ventas de la cola offline: la empresa en la que registrar un producto que el
     *  ERP no tiene. Sin ella (venta en línea) se rechaza como siempre. */
    empresaFueraDeCatalogo?: string,
  ) {
    // findUniqueOrThrow revienta con un NotFoundError si el productoId no existe (ej. el POS
    // tenía el catálogo cacheado y alguien borró/desactivó ese producto entre medias) — sin este
    // try/catch se iba como 500 genérico ("Error interno del servidor"), sin decir cuál producto
    // ni qué hacer al respecto.
    let producto = await this.prisma.producto.findUnique({ where: { id: item.productoId } });
    if (!producto && empresaFueraDeCatalogo) producto = await this.productoFueraDeCatalogo(empresaFueraDeCatalogo, item);
    if (!producto) {
      throw new BadRequestException(
        `Uno de los productos del pedido ya no existe en el catálogo (id: ${item.productoId}). Actualiza la app (F5 o reinicia el POS) y vuelve a agregarlo.`,
      );
    }
    const opciones = item.modificadores?.length
      ? await this.prisma.opcionModificador.findMany({
          where: { id: { in: item.modificadores.map((m) => m.opcionModificadorId) } },
        })
      : [];

    const modificadoresPrecio = opciones.reduce((acc, o) => acc + Number(o.precioExtra), 0);

    // Precio especial: se recalcula aquí con la definición de la promoción (la tablet ya la aplicó
    // al vender; el servidor no confía en el precio que manda). Sin vigencia a propósito: una
    // venta hecha sin conexión llega horas después y la tablet ya comprobó fecha/día/horario en el
    // momento de vender. Si la promoción no existe, no incluye el producto o es de otra empresa, se
    // cobra el precio de catálogo y se avisa en el log.
    // Precio de la SUCURSAL del pedido, no el base: la tablet vende con el de su sucursal, y con
    // el base el ERP calculaba otro total y rechazaba el pago ("el pago no cubre el total").
    let precioUnitario = await this.precioEnSucursal(producto, sucursalId);
    let promocionId: string | undefined;
    if (item.promocionId) {
      const promo = await this.prisma.promocion.findUnique({
        where: { id: item.promocionId },
        include: { productos: { where: { productoId: producto.id }, select: { productoId: true } } },
      });
      if (promo && promo.empresaId === producto.empresaId && promo.productos.length > 0) {
        const conPromo = precioConPromocion({ tipo: promo.tipo as "PRECIO" | "PORCENTAJE", valor: Number(promo.valor) }, precioUnitario);
        if (conPromo < precioUnitario) {
          precioUnitario = conPromo;
          promocionId = promo.id;
        }
      } else {
        this.logger.warn(`Línea con promoción ${item.promocionId} que no aplica al producto ${producto.id}: se cobra el precio de catálogo`);
      }
    }

    return {
      productoId: item.productoId,
      nombreProducto: producto.nombre,
      cantidad: item.cantidad,
      notas: item.notas,
      precioUnitario,
      promocionId,
      modificadoresPrecio,
      modificadoresSeleccionados: opciones.map((o) => ({ id: o.id, precioExtra: Number(o.precioExtra) })),
    };
  }

  private async recalcularTotales(pedidoId: string) {
    const [pedido, items, descuentos] = await Promise.all([
      this.prisma.pedido.findUniqueOrThrow({ where: { id: pedidoId }, include: { sucursal: true } }),
      this.prisma.pedidoItem.findMany({ where: { pedidoId }, include: { modificadores: true } }),
      this.prisma.descuento.findMany({ where: { pedidoId } }),
    ]);

    const itemsParaTotal = items.map((it) => ({
      precioUnitario: Number(it.precioUnitario),
      cantidad: it.cantidad,
      modificadoresPrecio: it.modificadores.reduce((s, m) => s + Number(m.precioExtra), 0),
    }));
    // los descuentos ya tienen su montoAplicado calculado y persistido (aplicarDescuento); aquí
    // se reexpresan como descuentos de tipo MONTO para reutilizar calcularTotalesPedido.
    const descuentosParaTotal = descuentos.map((d) => ({ tipo: TipoDescuento.MONTO, valor: Number(d.montoAplicado) }));
    const totales = calcularTotalesPedido(itemsParaTotal, descuentosParaTotal, Number(pedido.sucursal.tasaImpuesto));

    await this.prisma.pedido.update({ where: { id: pedidoId }, data: totales });
  }

  /**
   * Folio "AAAAMMDD-0001" con el día de la SUCURSAL, no el del servidor: Railway corre en UTC, así
   * que a partir de las 6 pm de México los folios salían con la fecha de mañana y el contador se
   * reiniciaba a media tarde.
   */
  private async generarFolio(sucursalId: string): Promise<string> {
    const sucursal = await this.prisma.sucursal.findUnique({ where: { id: sucursalId }, select: { timezone: true } });
    const zona = sucursal?.timezone ?? "America/Mexico_City";
    const dia = hoyEnZona(zona);
    const conteo = await this.prisma.pedido.count({
      where: { sucursalId, createdAt: { gte: limiteDelDia(dia, zona, "inicio") } },
    });
    // El folio es único por sucursal: si el número ya existe (p. ej. folios de esta fecha que el
    // cálculo anterior en UTC dio la tarde de ayer), se toma el siguiente libre.
    const prefijo = dia.replace(/-/g, "");
    for (let n = conteo + 1; ; n++) {
      const folio = `${prefijo}-${String(n).padStart(4, "0")}`;
      const usado = await this.prisma.pedido.findFirst({ where: { sucursalId, folio }, select: { id: true } });
      if (!usado) return folio;
    }
  }

  /**
   * Devuelve al inventario lo que consumió una venta que se cancela. Espejo exacto de
   * `descontarInventarioPorReceta`: mismas recetas, mismas cantidades, signo contrario.
   *
   * Sin esto, cada cancelación dejaría un faltante fantasma en el almacén y la lista de compras
   * pediría reponer algo que nunca se usó.
   *
   * Se registra como ENTRADA con `referenciaId` del pedido, así que el rastro queda emparejado
   * con la SALIDA original y se puede auditar el par completo.
   */
  /**
   * Qué consume del inventario UN renglón de la venta: la receta fija del producto más la receta
   * de cada opción de modificador elegida en ese renglón.
   *
   * Sin la parte de las opciones, un Latte tendría que listar en su receta las cinco leches, y
   * cada venta descontaría las cinco (ver RecetaOpcion en el esquema). Con esto, el Latte lleva
   * en su receta solo lo fijo (café, vaso) y la leche la aporta la opción que eligió el cliente.
   *
   * Devuelve una línea por insumo, ya sumadas las repeticiones y multiplicadas por la cantidad
   * del renglón.
   */
  private async consumoDeItem(item: { productoId: string; cantidad: number; modificadores?: { opcionModificadorId: string }[] }) {
    const elegidas = (item.modificadores ?? []).map((m) => m.opcionModificadorId);
    // Opción obligatoria sin elegir (pedido de DiDi sin "Caliente / Fría"): para el inventario se
    // usa la primera del grupo, así se descuentan el vaso y la tapa que salen de esa opción.
    const porOmisionIds = await this.opcionesObligatoriasFaltantes(item.productoId, elegidas);
    const opcionIds = [...elegidas, ...porOmisionIds];
    const hayOpciones = opcionIds.length > 0;
    const [recetaProducto, recetaOpciones, recetaOpcionesPropias, producto, opciones] = await Promise.all([
      this.prisma.recetaItem.findMany({ where: { productoId: item.productoId } }),
      hayOpciones
        ? this.prisma.recetaOpcion.findMany({ where: { opcionModificadorId: { in: opcionIds } } })
        : Promise.resolve([] as { insumoId: string; cantidad: any; opcionModificadorId: string }[]),
      // Recetas de opción propias de ESTE producto: mandan sobre la receta general de la opción.
      hayOpciones
        ? this.prisma.recetaOpcionProducto.findMany({ where: { productoId: item.productoId, opcionModificadorId: { in: opcionIds } } })
        : Promise.resolve([] as { insumoId: string; cantidad: any; opcionModificadorId: string }[]),
      // Leche por bebida. Se carga aunque no haya opciones: una bebida con leche vendida sin
      // elegir leche descuenta la leche por omisión (pedidos de DiDi que llegan sin opciones).
      this.prisma.producto.findUnique({
        where: { id: item.productoId },
        select: { empresaId: true, lecheBase: true, lecheConColdFoam: true, lecheConShot: true, lecheConAmbos: true },
      }),
      hayOpciones
        ? this.prisma.opcionModificador.findMany({
            where: { id: { in: opcionIds } },
            select: { id: true, nombre: true, modificador: { select: { nombre: true } } },
          })
        : Promise.resolve([] as { id: string; nombre: string; modificador: { nombre: string } }[]),
    ]);
    const nombres = new Map(opciones.map((o) => [o.id, o]));
    const porOmision = producto && producto.lecheBase !== null ? await this.lecheEnteraPorOmision(producto.empresaId) : null;
    const leche = ajusteDeLeche(
      producto && producto.lecheBase !== null
        ? {
            base: Number(producto.lecheBase),
            conColdFoam: producto.lecheConColdFoam === null ? null : Number(producto.lecheConColdFoam),
            conShot: producto.lecheConShot === null ? null : Number(producto.lecheConShot),
            conAmbos: producto.lecheConAmbos === null ? null : Number(producto.lecheConAmbos),
          }
        : null,
      opcionIds.flatMap((id) => {
        const o = nombres.get(id);
        return o ? [{ opcionModificadorId: id, grupo: o.modificador.nombre, opcion: o.nombre }] : [];
      }),
      porOmision,
    );
    // Preparaciones de la casa (cold foam) que aparezcan en esas recetas: se descuentan sus
    // ingredientes. Se cargan por niveles solo las que hacen falta.
    const recetaPreparaciones: { preparacionId: string; insumoId: string; cantidad: any }[] = [];
    let porRevisar = [...new Set([...recetaProducto, ...recetaOpciones, ...recetaOpcionesPropias].map((r) => r.insumoId))];
    const vistos = new Set<string>();
    for (let nivel = 0; nivel < 5 && porRevisar.length > 0; nivel++) {
      porRevisar.forEach((id) => vistos.add(id));
      const filas = await this.prisma.recetaPreparacion.findMany({ where: { preparacionId: { in: porRevisar } } });
      recetaPreparaciones.push(...filas);
      porRevisar = [...new Set(filas.map((f) => f.insumoId))].filter((id) => !vistos.has(id));
    }
    // La regla vive en shared (consumoDeVenta): la tablet descuenta exactamente lo mismo cuando
    // cobra sin conexión, y una sola prueba cubre a los dos.
    return consumoDeVenta(
      [{ ...item, modificadores: [...(item.modificadores ?? []), ...porOmisionIds.map((opcionModificadorId) => ({ opcionModificadorId }))], leche }],
      agruparRecetas(
        recetaProducto.map((r) => ({ productoId: item.productoId, insumoId: r.insumoId, cantidad: Number(r.cantidad) })),
        recetaOpciones.map((r) => ({ opcionModificadorId: r.opcionModificadorId, insumoId: r.insumoId, cantidad: Number(r.cantidad) })),
        recetaPreparaciones.map((r) => ({ preparacionId: r.preparacionId, insumoId: r.insumoId, cantidad: Number(r.cantidad) })),
        recetaOpcionesPropias.map((r) => ({ productoId: item.productoId, opcionModificadorId: r.opcionModificadorId, insumoId: r.insumoId, cantidad: Number(r.cantidad) })),
      ),
    );
  }

  private async opcionesObligatoriasFaltantes(productoId: string, elegidas: string[]): Promise<string[]> {
    const grupos = await this.prisma.productoModificador.findMany({
      where: { productoId, modificador: { obligatorio: true } },
      select: { modificador: { select: { nombre: true, obligatorio: true, tipo: true, opciones: { select: { id: true, orden: true, activo: true } } } } },
    });
    if (!Array.isArray(grupos) || grupos.length === 0) return [];
    return opcionesObligatoriasPorOmision(grupos.map((g) => g.modificador), elegidas);
  }

  private readonly cacheLecheOmision = new Map<string, { insumoId: string | null; expira: number }>();

  /**
   * Insumo de la leche entera de la empresa (la opción "Entera" de sus grupos de leche), para las
   * bebidas con leche que se venden sin elegir una. Se guarda 5 minutos: no cambia en el día y se
   * consulta en cada renglón de cada venta.
   */
  private async lecheEnteraPorOmision(empresaId: string): Promise<string | null> {
    const guardado = this.cacheLecheOmision.get(empresaId);
    if (guardado && guardado.expira > Date.now()) return guardado.insumoId;
    const opciones = await this.prisma.opcionModificador.findMany({
      where: { activo: true, nombre: { contains: "entera", mode: "insensitive" }, modificador: { empresaId, nombre: { contains: "leche", mode: "insensitive" } } },
      select: { nombre: true, modificador: { select: { nombre: true } }, recetas: { select: { insumoId: true, cantidad: true } } },
    });
    const insumoId = lechePorOmision(
      opciones.map((o) => ({ grupo: o.modificador.nombre, opcion: o.nombre, receta: o.recetas.map((r) => ({ insumoId: r.insumoId, cantidad: Number(r.cantidad) })) })),
    );
    this.cacheLecheOmision.set(empresaId, { insumoId, expira: Date.now() + 5 * 60_000 });
    return insumoId;
  }

  private async reponerInventarioPorReceta(
    pedido: Awaited<ReturnType<PedidosService["obtener"]>>,
    pedidoId: string,
  ) {
    for (const item of pedido.items) {
      for (const r of await this.consumoDeItem(item)) {
        const cantidadReponer = r.cantidad;
        await this.prisma.$transaction(async (tx) => {
          await tx.movimientoInventario.create({
            data: {
              sucursalId: pedido.sucursalId,
              insumoId: r.insumoId,
              tipo: TipoMovimientoInventario.ENTRADA,
              cantidad: cantidadReponer,
              motivo: `Cancelación del pedido ${pedido.folio}`,
              referenciaId: pedidoId,
            },
          });
          await tx.inventarioSucursal.upsert({
            where: { sucursalId_insumoId: { sucursalId: pedido.sucursalId, insumoId: r.insumoId } },
            update: { existencia: { increment: cantidadReponer } },
            create: { sucursalId: pedido.sucursalId, insumoId: r.insumoId, existencia: cantidadReponer, minimo: 0 },
          });
        });
      }
    }
  }

  private async descontarInventarioPorReceta(pedido: Awaited<ReturnType<PedidosService["obtener"]>>) {
    for (const item of pedido.items) {
      for (const r of await this.consumoDeItem(item)) {
        const cantidadDescontar = r.cantidad;
        await this.prisma.$transaction(async (tx) => {
          await tx.movimientoInventario.create({
            data: {
              sucursalId: pedido.sucursalId,
              insumoId: r.insumoId,
              tipo: TipoMovimientoInventario.SALIDA,
              cantidad: cantidadDescontar,
              motivo: `Venta pedido ${pedido.folio}`,
              referenciaId: pedido.id,
            },
          });
          const inv = await tx.inventarioSucursal.upsert({
            where: { sucursalId_insumoId: { sucursalId: pedido.sucursalId, insumoId: r.insumoId } },
            update: { existencia: { decrement: cantidadDescontar } },
            create: { sucursalId: pedido.sucursalId, insumoId: r.insumoId, existencia: -cantidadDescontar, minimo: 0 },
          });
          if (Number(inv.existencia) <= Number(inv.minimo)) {
            this.realtime.emitirASucursal(pedido.sucursalId, WS_EVENTS.INVENTARIO_ALERTA, inv);
            this.realtime.emitirAEmpresa(pedido.empresaId, WS_EVENTS.INVENTARIO_ALERTA, inv);
          }
        });
      }
    }
  }
}

/** Categoría (inactiva) donde quedan los productos que solo existían en una terminal. */
const CATEGORIA_FUERA_DE_CATALOGO = "Fuera de catálogo";

/**
 * Nombre y precio que codifica el id de un producto sembrado en la tablet:
 * `hangar-prod-<categoría>-<nombre>-<precio>` (ver pos-terminal/src/db/catalogoHangar.ts). El
 * slug no separa la categoría del nombre, así que el nombre lleva ambas; basta para reconocerlo
 * en un reporte. null si el id no tiene esa forma.
 */
export function datosDeProductoSembrado(id: string): { nombre: string; precio: number } | null {
  const m = /^hangar-prod-(.+)-(\d+(?:\.\d+)?)$/.exec(id);
  if (!m) return null;
  const palabras = m[1].split("-").filter(Boolean);
  if (palabras.length === 0) return null;
  const nombre = palabras.join(" ");
  return { nombre: nombre.charAt(0).toUpperCase() + nombre.slice(1), precio: Number(m[2]) };
}
