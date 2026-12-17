import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { EstadoPedido, RolUsuario } from "@hangar421/shared";
import { PrismaService } from "../prisma/prisma.service";
import { hoyEnZona, limiteDelDia } from "../pedidos/ventas-consulta";

/** Quién hace la petición (lo que deja el JWT en `req.user`). */
export interface Solicitante {
  empresaId: string;
  sucursalId?: string;
  rol: RolUsuario;
}

export const MAX_NOMBRE_ORIGEN = 40;

/**
 * "¿De dónde viene el cliente?" (Benito Juárez, 14/12): gimnasio, hotel, otro… Cada sucursal tiene
 * su lista; la que no tiene ninguno activo no pregunta. Los dueños la editan en el ERP y el reporte
 * cuenta las ventas cobradas por lugar.
 */
@Injectable()
export class OrigenesClienteService {
  constructor(private prisma: PrismaService) {}

  /** Lista de una sucursal. `todos` incluye los dados de baja (para el ERP). */
  async listar(sucursalId: string, quien: Solicitante, todos = false) {
    await this.validarSucursal(sucursalId, quien);
    return this.prisma.origenCliente.findMany({
      where: { sucursalId, ...(todos ? {} : { activo: true }) },
      orderBy: [{ activo: "desc" }, { orden: "asc" }, { nombre: "asc" }],
    });
  }

  async crear(datos: { sucursalId: string; nombre: string }, quien: Solicitante) {
    await this.validarSucursal(datos.sucursalId, quien);
    const nombre = normalizar(datos.nombre);
    const existentes = await this.prisma.origenCliente.findMany({ where: { sucursalId: datos.sucursalId } });
    const repetido = existentes.find((o) => o.nombre.toLowerCase() === nombre.toLowerCase());
    if (repetido) {
      // Dar de alta uno que estaba dado de baja lo reactiva en vez de duplicarlo.
      if (!repetido.activo) return this.prisma.origenCliente.update({ where: { id: repetido.id }, data: { activo: true } });
      throw new BadRequestException(`"${repetido.nombre}" ya está en la lista`);
    }
    const orden = existentes.reduce((m, o) => Math.max(m, o.orden), 0) + 1;
    return this.prisma.origenCliente.create({ data: { sucursalId: datos.sucursalId, nombre, orden } });
  }

  async actualizar(id: string, datos: { nombre?: string; activo?: boolean; orden?: number }, quien: Solicitante) {
    const origen = await this.prisma.origenCliente.findUnique({ where: { id } });
    if (!origen) throw new NotFoundException("Lugar no encontrado");
    await this.validarSucursal(origen.sucursalId, quien);
    const cambios: { nombre?: string; activo?: boolean; orden?: number } = {};
    if (datos.nombre !== undefined) cambios.nombre = normalizar(datos.nombre);
    if (datos.activo !== undefined) cambios.activo = !!datos.activo;
    if (datos.orden !== undefined) {
      const orden = Math.round(Number(datos.orden));
      if (!Number.isFinite(orden) || orden < 0) throw new BadRequestException("Orden no válido");
      cambios.orden = orden;
    }
    return this.prisma.origenCliente.update({ where: { id }, data: cambios });
  }

  /**
   * Ventas cobradas por lugar de origen en un rango de días (zona de la sucursal). Las ventas sin
   * dato (antes de activar la pregunta, o de DiDi) salen como "Sin dato".
   */
  async reporte(filtro: { sucursalId: string; desde?: string; hasta?: string }, quien: Solicitante) {
    const sucursal = await this.validarSucursal(filtro.sucursalId, quien);
    const zona = sucursal.timezone ?? "America/Mexico_City";
    const desde = filtro.desde ?? hoyEnZona(zona);
    const hasta = filtro.hasta ?? desde;
    const grupos = await this.prisma.pedido.groupBy({
      by: ["origenClienteNombre", "origenClienteDetalle"],
      where: {
        sucursalId: filtro.sucursalId,
        estado: EstadoPedido.COBRADO,
        createdAt: { gte: limiteDelDia(desde, zona, "inicio"), lte: limiteDelDia(hasta, zona, "fin") },
      },
      _count: { _all: true },
      _sum: { total: true },
    });
    // Una fila por lugar; lo escrito en "Otro" va como desglose dentro de su fila.
    const porOrigen = new Map<string, { origen: string; ventas: number; total: number; detalles: { detalle: string; ventas: number; total: number }[] }>();
    for (const g of grupos) {
      const origen = g.origenClienteNombre ?? "Sin dato";
      const f = porOrigen.get(origen) ?? { origen, ventas: 0, total: 0, detalles: [] };
      const ventas = g._count._all;
      const total = Number(g._sum.total ?? 0);
      f.ventas += ventas;
      f.total = Math.round((f.total + total) * 100) / 100;
      if (g.origenClienteDetalle) f.detalles.push({ detalle: g.origenClienteDetalle, ventas, total });
      porOrigen.set(origen, f);
    }
    const filas = [...porOrigen.values()]
      .map((f) => ({ ...f, detalles: f.detalles.sort((a, b) => b.ventas - a.ventas) }))
      .sort((a, b) => (a.origen === "Sin dato" ? 1 : b.origen === "Sin dato" ? -1 : b.ventas - a.ventas));
    const conDato = filas.filter((f) => f.origen !== "Sin dato");
    return {
      rango: { desde, hasta },
      filas,
      totalVentas: filas.reduce((a, f) => a + f.ventas, 0),
      ventasConDato: conDato.reduce((a, f) => a + f.ventas, 0),
    };
  }

  /** La sucursal existe, es de la empresa de la sesión y (si no es corporativo) es la suya. */
  private async validarSucursal(sucursalId: string, quien: Solicitante) {
    if (!sucursalId) throw new BadRequestException("Falta la sucursal");
    const sucursal = await this.prisma.sucursal.findUnique({ where: { id: sucursalId }, select: { id: true, empresaId: true, timezone: true } });
    if (!sucursal || sucursal.empresaId !== quien.empresaId) throw new NotFoundException("Sucursal no encontrada");
    if (quien.rol !== RolUsuario.ADMIN_CORPORATIVO && quien.sucursalId && quien.sucursalId !== sucursalId) {
      throw new ForbiddenException("No tienes acceso a esta sucursal");
    }
    return sucursal;
  }
}

function normalizar(nombre: unknown): string {
  const n = String(nombre ?? "").replace(/\s+/g, " ").trim();
  if (!n) throw new BadRequestException("Escribe el nombre del lugar");
  if (n.length > MAX_NOMBRE_ORIGEN) throw new BadRequestException(`Máximo ${MAX_NOMBRE_ORIGEN} caracteres`);
  return n;
}
