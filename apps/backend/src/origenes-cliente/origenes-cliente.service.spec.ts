import { RolUsuario } from "@hangar421/shared";
import { OrigenesClienteService } from "./origenes-cliente.service";

/** "¿De dónde viene el cliente?" — Benito Juárez (14/12): gimnasio, hotel, otro. */
function crear(origenes: any[] = []) {
  const prisma: any = {
    sucursal: {
      findUnique: jest.fn(async ({ where }: any) =>
        ({ bj: { id: "bj", empresaId: "e1", timezone: "America/Tijuana" }, otra: { id: "otra", empresaId: "e2", timezone: "America/Tijuana" } } as any)[where.id] ?? null),
    },
    origenCliente: {
      findMany: jest.fn(async () => origenes),
      findUnique: jest.fn(async ({ where }: any) => origenes.find((o) => o.id === where.id) ?? null),
      create: jest.fn(async ({ data }: any) => ({ id: "nuevo", activo: true, ...data })),
      update: jest.fn(async ({ where, data }: any) => ({ ...origenes.find((o) => o.id === where.id), ...data })),
    },
    pedido: {
      groupBy: jest.fn(async () => [
        { origenClienteNombre: "Hotel", _count: { _all: 3 }, _sum: { total: 300 } },
        { origenClienteNombre: null, _count: { _all: 5 }, _sum: { total: 400 } },
        { origenClienteNombre: "Gimnasio", _count: { _all: 7 }, _sum: { total: 650 } },
      ]),
    },
  };
  return { service: new OrigenesClienteService(prisma), prisma };
}
const admin = { empresaId: "e1", rol: RolUsuario.ADMIN_CORPORATIVO };

describe("OrigenesClienteService", () => {
  it("da de alta al final de la lista y no repite nombres", async () => {
    const { service, prisma } = crear([{ id: "g", sucursalId: "bj", nombre: "Gimnasio", orden: 1, activo: true }]);
    await service.crear({ sucursalId: "bj", nombre: "  Hotel  " }, admin);
    expect(prisma.origenCliente.create).toHaveBeenCalledWith({ data: { sucursalId: "bj", nombre: "Hotel", orden: 2 } });
    await expect(service.crear({ sucursalId: "bj", nombre: "gimnasio" }, admin)).rejects.toThrow(/ya está/);
  });

  it("reactiva uno dado de baja en vez de duplicarlo", async () => {
    const { service, prisma } = crear([{ id: "h", sucursalId: "bj", nombre: "Hotel", orden: 1, activo: false }]);
    await service.crear({ sucursalId: "bj", nombre: "hotel" }, admin);
    expect(prisma.origenCliente.update).toHaveBeenCalledWith({ where: { id: "h" }, data: { activo: true } });
  });

  it("no deja tocar la sucursal de otra empresa ni otra sucursal si no es corporativo", async () => {
    const { service } = crear();
    await expect(service.listar("otra", admin)).rejects.toThrow(/no encontrada/);
    await expect(service.listar("bj", { empresaId: "e1", sucursalId: "mec", rol: RolUsuario.ADMIN_SUCURSAL })).rejects.toThrow(/acceso/);
  });

  it("el reporte ordena por ventas y deja 'Sin dato' al final", async () => {
    const { service } = crear();
    const r = await service.reporte({ sucursalId: "bj", desde: "2026-12-01", hasta: "2026-12-14" }, admin);
    expect(r.filas.map((f) => f.origen)).toEqual(["Gimnasio", "Hotel", "Sin dato"]);
    expect(r.totalVentas).toBe(15);
    expect(r.ventasConDato).toBe(10);
  });

  it("junta 'Otro' en una sola fila con lo que escribieron como desglose", async () => {
    const { service, prisma } = crear();
    prisma.pedido.groupBy.mockResolvedValueOnce([
      { origenClienteNombre: "Otro", origenClienteDetalle: "San Luis", _count: { _all: 1 }, _sum: { total: 80 } },
      { origenClienteNombre: "Otro", origenClienteDetalle: "Calexico", _count: { _all: 2 }, _sum: { total: 150 } },
      { origenClienteNombre: "Otro", origenClienteDetalle: null, _count: { _all: 1 }, _sum: { total: 50 } },
      { origenClienteNombre: "Hotel", origenClienteDetalle: null, _count: { _all: 2 }, _sum: { total: 200 } },
    ]);
    const r = await service.reporte({ sucursalId: "bj", desde: "2026-12-17", hasta: "2026-12-17" }, admin);
    expect(r.filas[0]).toEqual({ origen: "Otro", ventas: 4, total: 280, detalles: [{ detalle: "Calexico", ventas: 2, total: 150 }, { detalle: "San Luis", ventas: 1, total: 80 }] });
    expect(prisma.pedido.groupBy.mock.calls.at(-1)[0].by).toEqual(["origenClienteNombre", "origenClienteDetalle"]);
  });
});
