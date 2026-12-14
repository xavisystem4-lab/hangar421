import { RolUsuario, SyncEntidad, SyncOperacion, SyncStatus } from "@hangar421/shared";
import { SyncService } from "./sync.service";

/** Pruebas de la cola de sincronización: idempotencia (no reprocesar un idempotencyKey ya
 *  aplicado), manejo de errores por item sin tumbar el resto del lote, y alcance de la sesión
 *  (empresa y sucursal del token). Se usan mocks simples en vez de un TestingModule de Nest
 *  porque SyncService no depende de nada específico de Nest en su lógica — solo de las
 *  inyecciones del constructor. */

/** Sesión por defecto: cajero de emp-1 con acceso solo a suc-1. */
const SESION = { sub: "user-1", empresaId: "emp-1", sucursalId: "suc-1", rol: RolUsuario.CAJERO, type: "access" } as const;

/** Filas "existentes" en el ERP para las pruebas de alcance: dueño de cada id. */
const DUENOS: Record<string, Record<string, any>> = {
  sucursal: { "suc-1": { empresaId: "emp-1" }, "suc-2": { empresaId: "emp-1" }, "suc-ajena": { empresaId: "emp-2" } },
  pedido: { "pedido-suc-2": { sucursalId: "suc-2" } },
  mesa: { "mesa-suc-2": { sucursalId: "suc-2" } },
  turno: { "turno-suc-2": { sucursalId: "suc-2" } },
  caja: {},
  solicitudProducto: { "solicitud-suc-2": { sucursalId: "suc-2" } },
  insumo: { "insumo-ajeno": { empresaId: "emp-2" } },
  producto: { "producto-ajeno": { empresaId: "emp-2" } },
  categoriaProducto: { "cat-1": { empresaId: "emp-1" }, "cat-ajena": { empresaId: "emp-2" } },
  modificador: { "mod-1": { empresaId: "emp-1" }, "mod-ajeno": { empresaId: "emp-2" } },
  promocion: { "promo-ajena": { empresaId: "emp-2" } },
  usuario: { "user-1": { empresaId: "emp-1" }, "user-ajeno": { empresaId: "emp-2" } },
};

function tabla(nombre: string) {
  return { findUnique: jest.fn(({ where: { id } }: any) => Promise.resolve(DUENOS[nombre][id] ?? null)) };
}

function crearServicio() {
  const registros = new Map<string, any>();

  const prisma = {
    sucursal: tabla("sucursal"),
    pedido: tabla("pedido"),
    mesa: tabla("mesa"),
    turno: tabla("turno"),
    caja: tabla("caja"),
    insumo: tabla("insumo"),
    producto: tabla("producto"),
    categoriaProducto: tabla("categoriaProducto"),
    modificador: tabla("modificador"),
    promocion: tabla("promocion"),
    usuario: tabla("usuario"),
    solicitudProducto: tabla("solicitudProducto"),
    usuarioSucursal: {
      findFirst: jest.fn(({ where }: any) =>
        Promise.resolve(where.usuarioId === "user-1" && where.sucursalId === "suc-1" ? { id: "acceso-1" } : null),
      ),
    },
    // Historial de enlaces: la tablet "dev-viajera" canjeó un código de suc-2 antes de pasarse a
    // suc-1, y "dev-con-historial" ya subió eventos a suc-2 cuando estaba enlazada ahí.
    codigoVinculacion: {
      findFirst: jest.fn(({ where }: any) => {
        const nombra = where.OR.some((o: any) => o.sucursalId === "suc-2" || o.sucursalesIds?.has === "suc-2");
        return Promise.resolve(where.dispositivoId === "dev-viajera" && where.empresaId === "emp-1" && nombra ? { id: "codigo-suc-2" } : null);
      }),
    },
    syncQueueItem: {
      findFirst: jest.fn(({ where }: any) =>
        Promise.resolve(where.sucursalId === "suc-2" && where.dispositivo?.identificador === "dev-con-historial" ? { id: "sqi-1" } : null),
      ),
      findUnique: jest.fn(({ where: { idempotencyKey } }: any) => Promise.resolve(registros.get(idempotencyKey) ?? null)),
      upsert: jest.fn(({ where: { idempotencyKey }, create, update }: any) => {
        const existente = registros.get(idempotencyKey);
        const nuevo = existente ? { ...existente, ...update, intentos: (existente.intentos ?? 0) + 1 } : create;
        registros.set(idempotencyKey, nuevo);
        return Promise.resolve(nuevo);
      }),
    },
    dispositivo: {
      update: jest.fn(() => Promise.resolve({})),
      // resolverDispositivoId (common/dispositivo.util.ts) los usa para dar de alta el
      // dispositivo sobre la marcha la primera vez que se ve — sin estos dos el mock queda
      // incompleto y cualquier item con dispositivoId truena con "is not a function".
      findUnique: jest.fn(() => Promise.resolve(null)),
      create: jest.fn(() => Promise.resolve({ id: "dispositivo-1" })),
    },
  };

  const pedidos = { crear: jest.fn(() => Promise.resolve({ id: "pedido-1" })) };
  const mesas = { cambiarEstado: jest.fn() };
  const inventario = { registrarMovimiento: jest.fn() };
  const caja = { abrirTurno: jest.fn(), cerrarTurno: jest.fn(), registrarMovimiento: jest.fn() };
  const catalogo = {
    fijarPrecioSucursal: jest.fn(),
    fijarDisponibilidad: jest.fn(),
    altaProductoDesdeTerminal: jest.fn(() => Promise.resolve({ id: "x", creado: true })),
    fijarModificadoresDeProducto: jest.fn(() => Promise.resolve({ id: "x", modificadores: 0 })),
    editarModificadorDesdeTerminal: jest.fn((_datos: any) => Promise.resolve({ id: "x", opciones: 1, quitadas: 0 })),
    editarDatosProducto: jest.fn((..._args: any[]) => Promise.resolve({ id: "x", cambios: 1 })),
    guardarPromocionDesdeTerminal: jest.fn((_datos: any) => Promise.resolve({ id: "x", creada: true })),
    crearModificadorDesdeTerminal: jest.fn((_datos: any) => Promise.resolve({ id: "x", creado: true })),
  };
  const solicitudes = { crear: jest.fn(() => Promise.resolve({})) };

  const importacionHub = { importarVenta: jest.fn(() => Promise.resolve({})) };

  const service = new SyncService(prisma as any, pedidos as any, mesas as any, inventario as any, caja as any, catalogo as any, solicitudes as any, importacionHub as any);
  const push = (items: any[], sesion: any = SESION) => service.push(items, sesion);
  return { service, push, prisma, pedidos, mesas, inventario, caja, catalogo, solicitudes, importacionHub, registros };
}

function envolverPedido(idempotencyKey: string) {
  return {
    id: "pedido-1",
    entidad: SyncEntidad.PEDIDO,
    operacion: SyncOperacion.CREATE,
    idempotencyKey,
    dispositivoId: "dev-1",
    sucursalId: "suc-1",
    usuarioId: "user-1",
    createdAtLocal: new Date().toISOString(),
    payload: { empresaId: "emp-1", tipo: "MOSTRADOR", items: [{ productoId: "p1", cantidad: 1 }] },
  };
}

describe("SyncService.push — idempotencia", () => {
  it("aplica un item nuevo y lo marca SYNCED", async () => {
    const { push, pedidos } = crearServicio();
    const resp = await push([envolverPedido("dev-1-PEDIDO-1") as any]);

    expect(pedidos.crear).toHaveBeenCalledTimes(1);
    expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
  });

  it("no vuelve a aplicar un idempotencyKey ya sincronizado (reintento de red)", async () => {
    const { push, pedidos } = crearServicio();
    const envelope = envolverPedido("dev-1-PEDIDO-2");

    await push([envelope as any]);
    await push([envelope as any]); // simula el mismo lote reenviado tras un timeout

    expect(pedidos.crear).toHaveBeenCalledTimes(1);
  });

  it("un item con error no impide sincronizar el resto del lote", async () => {
    const { push, pedidos } = crearServicio();
    pedidos.crear
      .mockRejectedValueOnce(new Error("sucursal inexistente"))
      .mockResolvedValueOnce({ id: "pedido-2" });

    const resp = await push([
      envolverPedido("dev-1-PEDIDO-ERR") as any,
      envolverPedido("dev-1-PEDIDO-OK") as any,
    ]);

    expect(resp.resultados[0].estado).toBe(SyncStatus.ERROR);
    expect(resp.resultados[0].error).toContain("sucursal inexistente");
    expect(resp.resultados[1].estado).toBe(SyncStatus.SYNCED);
  });

  it("si el pedido ya quedó registrado por otro envío simultáneo, el choque de id NO se reporta como error", async () => {
    const { push, pedidos } = crearServicio();
    const envelope = envolverPedido("dev-1-PEDIDO-CARRERA");
    // El otro envío lo crea justo antes: este choca con la llave primaria.
    pedidos.crear.mockImplementationOnce(async () => {
      DUENOS.pedido["pedido-1"] = { sucursalId: "suc-1" };
      throw new Error("Unique constraint failed on the fields: (`id`)");
    });

    try {
      const resp = await push([envelope as any]);
      expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
    } finally {
      delete DUENOS.pedido["pedido-1"];
    }
  });

  it("un item marcado ERROR sí se reintenta en el siguiente push (a diferencia de uno SYNCED)", async () => {
    const { push, pedidos } = crearServicio();
    const envelope = envolverPedido("dev-1-PEDIDO-RETRY");
    pedidos.crear.mockRejectedValueOnce(new Error("timeout de red"));

    await push([envelope as any]);
    expect(pedidos.crear).toHaveBeenCalledTimes(1);

    pedidos.crear.mockResolvedValueOnce({ id: "pedido-3" });
    const segundo = await push([envelope as any]);

    expect(pedidos.crear).toHaveBeenCalledTimes(2);
    expect(segundo.resultados[0].estado).toBe(SyncStatus.SYNCED);
  });

  it("un CONTEO de la tablet llega a inventario para FIJAR la existencia (manda lo contado, no la diferencia)", async () => {
    const { push, inventario } = crearServicio();
    await push([{
      id: "mov-1", entidad: SyncEntidad.MOVIMIENTO_INVENTARIO, operacion: SyncOperacion.CREATE, idempotencyKey: "k-conteo",
      dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1", createdAtLocal: new Date().toISOString(),
      payload: { insumoId: "leche", tipo: "CONTEO", cantidad: 10200, motivo: "Conteo físico desde el Punto de Venta" },
    }]);
    expect(inventario.registrarMovimiento).toHaveBeenCalledWith(
      expect.objectContaining({ insumoId: "leche", tipo: "CONTEO", cantidad: 10200 }),
      { fijarConteo: true },
    );
  });

  it("MOVIMIENTO_CAJA enruta a caja.registrarMovimiento (no a inventario, no a turno)", async () => {
    const { push, caja } = crearServicio();
    await push([{
      id: "mov-1", entidad: SyncEntidad.MOVIMIENTO_CAJA, operacion: SyncOperacion.CREATE,
      idempotencyKey: "dev-1-MOV-1", dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1",
      createdAtLocal: new Date().toISOString(),
      payload: { turnoId: "turno-1", tipo: "INGRESO", monto: 100, motivo: "fondo extra" },
    } as any]);
    expect(caja.registrarMovimiento).toHaveBeenCalledWith(
      { turnoId: "turno-1", tipo: "INGRESO", monto: 100, motivo: "fondo extra", usuarioId: "user-1" },
      expect.objectContaining({ sucursalId: "suc-1" }),
    );
  });

  it("PRODUCTO_SUCURSAL con precio enruta a fijarPrecioSucursal", async () => {
    const { push, catalogo } = crearServicio();
    await push([{
      id: "prod-1", entidad: SyncEntidad.PRODUCTO_SUCURSAL, operacion: SyncOperacion.UPDATE,
      idempotencyKey: "dev-1-PROD-1", dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1",
      createdAtLocal: new Date().toISOString(),
      payload: { productoId: "p1", precio: 55, disponible: true },
    } as any]);
    expect(catalogo.fijarPrecioSucursal).toHaveBeenCalledWith("p1", "suc-1", 55, true);
  });

  it("PRODUCTO_SUCURSAL sin precio (solo disponibilidad) enruta a fijarDisponibilidad", async () => {
    const { push, catalogo } = crearServicio();
    await push([{
      id: "prod-2", entidad: SyncEntidad.PRODUCTO_SUCURSAL, operacion: SyncOperacion.UPDATE,
      idempotencyKey: "dev-1-PROD-2", dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1",
      createdAtLocal: new Date().toISOString(),
      payload: { productoId: "p1", disponible: false },
    } as any]);
    expect(catalogo.fijarDisponibilidad).toHaveBeenCalledWith("p1", "suc-1", false);
  });
});

describe("SyncService.push — PRODUCTO dado de alta en la terminal", () => {
  const alta = (extra: any = {}) => ({
    id: "producto-nuevo-1", entidad: SyncEntidad.PRODUCTO, operacion: SyncOperacion.CREATE,
    idempotencyKey: `k-${Math.random()}`, dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1",
    createdAtLocal: new Date().toISOString(),
    payload: { empresaId: "emp-2", categoriaId: "cat-1", nombre: "Latte Lavanda", precioBase: 95, modificadorIds: ["mod-1"] },
    ...extra,
  });

  it("CREATE enruta al alta con la empresa del token y la sucursal del sobre", async () => {
    const { push, catalogo } = crearServicio();
    const resp = await push([alta()]);
    expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
    expect(catalogo.altaProductoDesdeTerminal).toHaveBeenCalledWith(expect.objectContaining({
      id: "producto-nuevo-1", empresaId: "emp-1", sucursalId: "suc-1", categoriaId: "cat-1", nombre: "Latte Lavanda", precioBase: 95, modificadorIds: ["mod-1"],
    }));
  });

  it("UPDATE solo cambia los modificadores del producto", async () => {
    const { push, catalogo } = crearServicio();
    await push([alta({ operacion: SyncOperacion.UPDATE, payload: { modificadorIds: ["mod-1"] } })]);
    expect(catalogo.fijarModificadoresDeProducto).toHaveBeenCalledWith("emp-1", "producto-nuevo-1", ["mod-1"]);
    expect(catalogo.altaProductoDesdeTerminal).not.toHaveBeenCalled();
  });

  it("UPDATE con solo nombre/categoría edita los datos y NO vacía los modificadores", async () => {
    const { push, catalogo } = crearServicio();
    await push([alta({ operacion: SyncOperacion.UPDATE, payload: { nombre: "Latte Vainilla", categoriaId: "cat-1" } })]);
    expect(catalogo.editarDatosProducto).toHaveBeenCalledWith("emp-1", "producto-nuevo-1", { nombre: "Latte Vainilla", categoriaId: "cat-1" });
    expect(catalogo.fijarModificadoresDeProducto).not.toHaveBeenCalled();
  });

  // Admin → Catálogo → ↕ Ordenar en la tablet (Hangar, 14/12): solo cambia el orden en Venta.
  it("UPDATE con solo el orden lo guarda sin tocar los modificadores", async () => {
    const { push, catalogo } = crearServicio();
    await push([alta({ operacion: SyncOperacion.UPDATE, payload: { orden: 20 } })]);
    expect(catalogo.editarDatosProducto).toHaveBeenCalledWith("emp-1", "producto-nuevo-1", expect.objectContaining({ orden: 20 }));
    expect(catalogo.fijarModificadoresDeProducto).not.toHaveBeenCalled();
  });

  it("UPDATE con nombre y modificadores hace las dos cosas", async () => {
    const { push, catalogo } = crearServicio();
    await push([alta({ operacion: SyncOperacion.UPDATE, payload: { nombre: "X", modificadorIds: [] } })]);
    expect(catalogo.editarDatosProducto).toHaveBeenCalled();
    expect(catalogo.fijarModificadoresDeProducto).toHaveBeenCalledWith("emp-1", "producto-nuevo-1", []);
  });

  it("rechaza una categoría o un modificador de otra empresa sin tocar nada", async () => {
    const { push, catalogo } = crearServicio();
    const resp = await push([
      alta({ payload: { categoriaId: "cat-ajena", nombre: "X", precioBase: 1 } }),
      alta({ payload: { categoriaId: "cat-1", nombre: "X", precioBase: 1, modificadorIds: ["mod-ajeno"] } }),
      alta({ id: "producto-ajeno", operacion: SyncOperacion.UPDATE, payload: { modificadorIds: [] } }),
    ]);
    expect(resp.resultados.map((r) => r.error)).toEqual([
      "La categoría pertenece a otra empresa",
      "El modificador pertenece a otra empresa",
      "El producto pertenece a otra empresa",
    ]);
    expect(catalogo.altaProductoDesdeTerminal).not.toHaveBeenCalled();
    expect(catalogo.fijarModificadoresDeProducto).not.toHaveBeenCalled();
  });

  it("si el alta falla en el ERP, el item queda en ERROR con el motivo", async () => {
    const { push, catalogo } = crearServicio();
    catalogo.altaProductoDesdeTerminal.mockImplementationOnce(() => Promise.reject(new Error("La categoría del producto no existe en el ERP")));
    const resp = await push([alta()]);
    expect(resp.resultados[0]).toMatchObject({ estado: SyncStatus.ERROR, error: "La categoría del producto no existe en el ERP" });
  });
});

describe("SyncService.push — alta de modificadores desde la terminal", () => {
  const nuevo = (extra: any = {}) => ({
    id: "mod-nuevo-1", entidad: SyncEntidad.MODIFICADOR, operacion: SyncOperacion.CREATE,
    idempotencyKey: `k-${Math.random()}`, dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1",
    createdAtLocal: new Date().toISOString(),
    payload: { empresaId: "emp-2", nombre: "Jarabe", tipo: "MULTIPLE", obligatorio: false, opciones: [{ id: "op-1", nombre: "Vainilla", precioExtra: 10, orden: 1 }] },
    ...extra,
  });

  it("CREATE enruta al alta con la empresa del token, ignorando la del payload", async () => {
    const { push, catalogo } = crearServicio();
    const resp = await push([nuevo()]);
    expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
    expect(catalogo.crearModificadorDesdeTerminal).toHaveBeenCalledWith(expect.objectContaining({
      id: "mod-nuevo-1", empresaId: "emp-1", nombre: "Jarabe", tipo: "MULTIPLE", obligatorio: false,
      opciones: [{ id: "op-1", nombre: "Vainilla", precioExtra: 10, orden: 1 }],
    }));
  });

  it("UPDATE enruta a la edición con la empresa del token", async () => {
    const { push, catalogo } = crearServicio();
    await push([nuevo({ id: "mod-1", operacion: SyncOperacion.UPDATE })]);
    expect(catalogo.editarModificadorDesdeTerminal).toHaveBeenCalledWith(expect.objectContaining({ id: "mod-1", empresaId: "emp-1", nombre: "Jarabe" }));
    expect(catalogo.crearModificadorDesdeTerminal).not.toHaveBeenCalled();
  });

  it("rechaza un id que ya pertenece a otra empresa sin tocar nada", async () => {
    const { push, catalogo } = crearServicio();
    const resp = await push([nuevo({ id: "mod-ajeno" })]);
    expect(resp.resultados[0].error).toBe("El modificador pertenece a otra empresa");
    expect(catalogo.crearModificadorDesdeTerminal).not.toHaveBeenCalled();
  });
});

describe("SyncService.push — promociones desde la terminal", () => {
  const promo = (extra: any = {}) => ({
    id: "promo-1", entidad: SyncEntidad.PROMOCION, operacion: SyncOperacion.CREATE,
    idempotencyKey: `k-${Math.random()}`, dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1",
    createdAtLocal: new Date().toISOString(),
    payload: { empresaId: "emp-2", nombre: "Latte a $49", tipo: "PRECIO", valor: 49, productoIds: ["p1"], dias: [1], horaInicio: "14:00", horaFin: "17:00", fechaInicio: null, fechaFin: null, sucursalId: null, activo: true },
    ...extra,
  });

  it("CREATE y UPDATE van al mismo upsert, con la empresa del token y quién la hizo", async () => {
    const { push, catalogo } = crearServicio();
    await push([promo(), promo({ operacion: SyncOperacion.UPDATE })]);
    expect(catalogo.guardarPromocionDesdeTerminal).toHaveBeenCalledTimes(2);
    expect(catalogo.guardarPromocionDesdeTerminal).toHaveBeenCalledWith(expect.objectContaining({
      id: "promo-1", empresaId: "emp-1", usuarioId: "user-1", nombre: "Latte a $49", tipo: "PRECIO", valor: 49, productoIds: ["p1"], dias: [1], horaInicio: "14:00", horaFin: "17:00", activo: true,
    }));
  });

  it("un id que ya es de otra empresa se rechaza sin tocar nada", async () => {
    const { push, catalogo } = crearServicio();
    const resp = await push([promo({ id: "promo-ajena" })]);
    expect(resp.resultados[0].error).toBe("La promoción pertenece a otra empresa");
    expect(catalogo.guardarPromocionDesdeTerminal).not.toHaveBeenCalled();
  });
});

describe("SyncService.push — alcance de la sesión", () => {
  const sobre = (extra: any) => ({
    id: "x-1", entidad: SyncEntidad.PEDIDO, operacion: SyncOperacion.CREATE,
    idempotencyKey: `k-${Math.random()}`, dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1",
    createdAtLocal: new Date().toISOString(), payload: { tipo: "MOSTRADOR", items: [] },
    ...extra,
  });

  it("la empresa del pedido sale del token, no del payload", async () => {
    const { push, pedidos } = crearServicio();
    await push([sobre({ payload: { empresaId: "emp-2", tipo: "MOSTRADOR", items: [] } })]);
    expect(pedidos.crear).toHaveBeenCalledWith(expect.objectContaining({ empresaId: "emp-1" }), { desdeTerminal: true });
  });

  it("rechaza una sucursal de otra empresa sin registrar nada", async () => {
    const { push, pedidos, prisma } = crearServicio();
    const resp = await push([sobre({ sucursalId: "suc-ajena" })]);
    expect(resp.resultados[0]).toMatchObject({ estado: SyncStatus.ERROR, error: "No tienes acceso a esta sucursal" });
    expect(pedidos.crear).not.toHaveBeenCalled();
    expect(prisma.syncQueueItem.upsert).not.toHaveBeenCalled();
    expect(prisma.dispositivo.create).not.toHaveBeenCalled();
  });

  it("rechaza una sucursal de la misma empresa a la que el usuario no tiene acceso", async () => {
    const { push } = crearServicio();
    const resp = await push([sobre({ sucursalId: "suc-2" })]);
    expect(resp.resultados[0].error).toMatch(/^No tienes acceso a esta sucursal/);
  });

  it("ADMIN_CORPORATIVO opera en cualquier sucursal de su empresa, pero no en otra empresa", async () => {
    const { push } = crearServicio();
    const admin = { ...SESION, rol: RolUsuario.ADMIN_CORPORATIVO };
    const resp = await push([sobre({ sucursalId: "suc-2" }), sobre({ sucursalId: "suc-ajena" })], admin);
    expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
    expect(resp.resultados[1].estado).toBe(SyncStatus.ERROR);
  });

  it("una venta con sucursal provisional (que no existe en el ERP) se registra en la sucursal activa", async () => {
    const { push, pedidos } = crearServicio();
    const resp = await push([sobre({ sucursalId: "suc-provisional-de-la-tablet" })]);
    expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
    expect(pedidos.crear).toHaveBeenCalledWith(expect.objectContaining({ sucursalId: "suc-1" }), { desdeTerminal: true });
  });

  it("una venta con sucursal de OTRA empresa nunca se mueve a la activa", async () => {
    const { push, pedidos } = crearServicio();
    const resp = await push([sobre({ sucursalId: "suc-ajena" })]);
    expect(resp.resultados[0].estado).toBe(SyncStatus.ERROR);
    expect(pedidos.crear).not.toHaveBeenCalled();
  });

  it("una venta de otra sucursal REAL no se mueve: se rechaza diciendo cuál es", async () => {
    const { push, pedidos } = crearServicio();
    const resp = await push([sobre({ sucursalId: "suc-2" })]);
    expect(resp.resultados[0].error).toMatch(/^No tienes acceso a esta sucursal \(.+\)$/);
    expect(pedidos.crear).not.toHaveBeenCalled();
  });

  describe("tablet re-enlazada a otra sucursal", () => {
    const viajera = { ...SESION, dispositivoId: "dev-viajera" };

    it("acepta, EN SU sucursal, lo que la tablet registró cuando estaba enlazada allá", async () => {
      const { push, pedidos } = crearServicio();
      const resp = await push([sobre({ sucursalId: "suc-2", dispositivoId: "dev-viajera" })], viajera);
      expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
      expect(pedidos.crear).toHaveBeenCalledWith(expect.objectContaining({ sucursalId: "suc-2" }), { desdeTerminal: true });
    });

    it("también acepta el movimiento de caja de esa sucursal", async () => {
      const { push, caja } = crearServicio();
      const resp = await push(
        [sobre({ sucursalId: "suc-2", dispositivoId: "dev-viajera", entidad: SyncEntidad.MOVIMIENTO_CAJA, payload: { turnoId: "turno-suc-2", tipo: "INGRESO", monto: 100 } })],
        viajera,
      );
      expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
      expect(caja.registrarMovimiento).toHaveBeenCalled();
    });

    it("sirve como prueba haber subido antes eventos a esa sucursal", async () => {
      const { push } = crearServicio();
      const sesion = { ...SESION, dispositivoId: "dev-con-historial" };
      const resp = await push([sobre({ sucursalId: "suc-2", dispositivoId: "dev-con-historial" })], sesion);
      expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
    });

    it("no vale nombrar la huella de otra tablet: el dispositivo tiene que ser el del token", async () => {
      const { push, pedidos } = crearServicio();
      const resp = await push([sobre({ sucursalId: "suc-2", dispositivoId: "dev-viajera" })], { ...SESION, dispositivoId: "dev-otra" });
      expect(resp.resultados[0].error).toMatch(/^No tienes acceso a esta sucursal/);
      expect(pedidos.crear).not.toHaveBeenCalled();
    });

    it("sin dispositivo en el token no hay excepción", async () => {
      const { push } = crearServicio();
      const resp = await push([sobre({ sucursalId: "suc-2", dispositivoId: "dev-viajera" })]);
      expect(resp.resultados[0].error).toMatch(/^No tienes acceso a esta sucursal/);
    });

    it("una tablet que nunca estuvo en esa sucursal sigue rechazada", async () => {
      const { push } = crearServicio();
      const resp = await push([sobre({ sucursalId: "suc-2", dispositivoId: "dev-nueva" })], { ...SESION, dispositivoId: "dev-nueva" });
      expect(resp.resultados[0].error).toMatch(/^No tienes acceso a esta sucursal/);
    });

    it("nunca abre una sucursal de otra empresa", async () => {
      const { push } = crearServicio();
      const resp = await push([sobre({ sucursalId: "suc-ajena", dispositivoId: "dev-viajera" })], viajera);
      expect(resp.resultados[0].estado).toBe(SyncStatus.ERROR);
    });
  });

  it("no deja cobrar un pedido de otra sucursal nombrando su id", async () => {
    const { push, pedidos } = crearServicio();
    (pedidos as any).cobrar = jest.fn();
    const resp = await push([sobre({ entidad: SyncEntidad.PAGO, operacion: SyncOperacion.CREATE, payload: { pedidoId: "pedido-suc-2", pagos: [] } })]);
    expect(resp.resultados[0].error).toBe("El pedido pertenece a otra sucursal");
    expect((pedidos as any).cobrar).not.toHaveBeenCalled();
  });

  it("no deja reutilizar el id de un pedido de otra sucursal", async () => {
    const { push } = crearServicio();
    const resp = await push([sobre({ id: "pedido-suc-2" })]);
    expect(resp.resultados[0].error).toBe("El pedido pertenece a otra sucursal");
  });

  it("rechaza mesa, turno, insumo o producto ajenos", async () => {
    const { push } = crearServicio();
    const resp = await push([
      sobre({ payload: { mesaId: "mesa-suc-2", items: [] } }),
      sobre({ entidad: SyncEntidad.MOVIMIENTO_CAJA, payload: { turnoId: "turno-suc-2", tipo: "INGRESO", monto: 1 } }),
      sobre({ entidad: SyncEntidad.MOVIMIENTO_INVENTARIO, payload: { insumoId: "insumo-ajeno", cantidad: 1 } }),
      sobre({ entidad: SyncEntidad.PRODUCTO_SUCURSAL, operacion: SyncOperacion.UPDATE, payload: { productoId: "producto-ajeno", disponible: false } }),
    ]);
    expect(resp.resultados.map((r) => r.estado)).toEqual(Array(4).fill(SyncStatus.ERROR));
  });

  it("rechaza atribuir la operación a un usuario de otra empresa, pero acepta uno aún no sincronizado", async () => {
    const { push } = crearServicio();
    const resp = await push([
      sobre({ payload: { meseroId: "user-ajeno", items: [] } }),
      sobre({ payload: { meseroId: "usuario-creado-offline", items: [] } }),
    ]);
    expect(resp.resultados[0].error).toBe("El usuario indicado pertenece a otra empresa");
    expect(resp.resultados[1].estado).toBe(SyncStatus.SYNCED);
  });
});

describe("SyncService.push — USUARIO dado de alta en la terminal", () => {
  function conAltas() {
    const ctx = crearServicio();
    (ctx.prisma.usuario as any).create = jest.fn(() => Promise.resolve({}));
    (ctx.prisma as any).usuarioSucursal.upsert = jest.fn(() => Promise.resolve({}));
    return ctx;
  }
  const alta = (extra: any = {}) => ({
    id: "usuario-offline-1", entidad: SyncEntidad.USUARIO, operacion: SyncOperacion.CREATE,
    idempotencyKey: `k-${Math.random()}`, dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1",
    createdAtLocal: new Date().toISOString(), payload: { nombre: "Ana", rol: "CAJERO" }, ...extra,
  });

  it("lo crea con el MISMO id, en la empresa del token y sin credenciales", async () => {
    const { push, prisma } = conAltas();
    const resp = await push([alta()]);
    expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
    const data = (prisma.usuario as any).create.mock.calls[0][0].data;
    expect(data).toMatchObject({ id: "usuario-offline-1", empresaId: "emp-1", nombre: "Ana" });
    expect(data.passwordHash).toBeUndefined();
    expect(data.pinHash).toBeUndefined();
    expect((prisma as any).usuarioSucursal.upsert.mock.calls[0][0].create).toMatchObject({ sucursalId: "suc-1", rol: "CAJERO" });
  });

  it("nunca crea administradores: un Admin local llega como SUPERVISOR", async () => {
    const { push, prisma } = conAltas();
    await push([alta({ payload: { nombre: "Luis", rol: "ADMIN_SUCURSAL" } })]);
    expect((prisma as any).usuarioSucursal.upsert.mock.calls[0][0].create.rol).toBe("SUPERVISOR");
  });

  it("si ya existe no lo vuelve a crear (reintento idempotente)", async () => {
    const { push, prisma } = conAltas();
    await push([alta({ id: "user-1" })]);
    expect((prisma.usuario as any).create).not.toHaveBeenCalled();
  });

  it("un alta con sucursal sin acceso (provisional o ya quitada) se registra en la sucursal activa", async () => {
    const { push, prisma } = conAltas();
    const resp = await push([alta({ sucursalId: "suc-provisional-de-la-tablet" }), alta({ id: "usuario-offline-2", sucursalId: "suc-2" })]);
    expect(resp.resultados.map((r) => r.estado)).toEqual([SyncStatus.SYNCED, SyncStatus.SYNCED]);
    for (const [args] of (prisma as any).usuarioSucursal.upsert.mock.calls) {
      expect(args.create.sucursalId).toBe("suc-1");
    }
  });

  it("si la sesión tampoco tiene acceso a su sucursal activa, el alta se sigue rechazando", async () => {
    const { push, prisma } = conAltas();
    const resp = await push([alta({ sucursalId: "suc-2" })], { ...SESION, sucursalId: "suc-ajena" });
    expect(resp.resultados[0].error).toMatch(/^No tienes acceso a esta sucursal/);
    expect((prisma as any).usuarioSucursal.upsert).not.toHaveBeenCalled();
  });

  it("solo las altas de persona cambian de sucursal: una venta ajena se sigue rechazando", async () => {
    const { push, pedidos } = conAltas();
    const resp = await push([alta({ id: "pedido-x", entidad: SyncEntidad.PEDIDO, sucursalId: "suc-2", payload: { tipo: "MOSTRADOR", items: [] } })]);
    expect(resp.resultados[0].error).toMatch(/^No tienes acceso a esta sucursal/);
    expect(pedidos.crear).not.toHaveBeenCalled();
  });

  it("rechaza reutilizar el id de un usuario de otra empresa", async () => {
    const { push } = conAltas();
    const resp = await push([alta({ id: "user-ajeno" })]);
    expect(resp.resultados[0].error).toBe("El usuario indicado pertenece a otra empresa");
  });
});

describe("SyncService.push — SOLICITUD_PRODUCTO", () => {
  const solicitud = (extra: any = {}) => ({
    id: "solicitud-1", entidad: SyncEntidad.SOLICITUD_PRODUCTO, operacion: SyncOperacion.CREATE,
    idempotencyKey: `k-${Math.random()}`, dispositivoId: "tablet-1", sucursalId: "suc-1", usuarioId: "user-1",
    createdAtLocal: "2026-09-21T15:30:00.000Z", payload: { texto: "Chai latte de avena" }, ...extra,
  });

  it("registra la solicitud con empresa del token, sucursal, usuario, equipo y la hora de la terminal", async () => {
    const { push, solicitudes } = crearServicio();
    const resp = await push([solicitud()]);
    expect(resp.resultados[0].estado).toBe(SyncStatus.SYNCED);
    expect(solicitudes.crear).toHaveBeenCalledWith({
      id: "solicitud-1", empresaId: "emp-1", sucursalId: "suc-1", usuarioId: "user-1",
      dispositivoHuella: "tablet-1", texto: "Chai latte de avena", solicitadaEn: new Date("2026-09-21T15:30:00.000Z"),
    });
  });

  it("no deja reutilizar el id de una solicitud de otra sucursal", async () => {
    const { push, solicitudes } = crearServicio();
    const resp = await push([solicitud({ id: "solicitud-suc-2" })]);
    expect(resp.resultados[0].error).toBe("La solicitud pertenece a otra sucursal");
    expect(solicitudes.crear).not.toHaveBeenCalled();
  });
});

describe("SyncService.push — descuentos y crédito de empleado del APK", () => {
  const sobre = (entidad: SyncEntidad, payload: any) => ({
    id: "venta-1", entidad, operacion: SyncOperacion.CREATE,
    idempotencyKey: `k-${Math.random()}`, dispositivoId: "dev-1", sucursalId: "suc-1", usuarioId: "user-1",
    createdAtLocal: new Date().toISOString(), payload,
  });

  // El pedido se reconstruye campo por campo desde el payload: si un campo no se nombra, se pierde
  // EN SILENCIO y el ERP registra la venta a precio completo mientras la tablet cobró con descuento.
  it("el pedido llega al servicio con el descuento general y el de cada producto", async () => {
    const { push, pedidos } = crearServicio();
    const descuentoGeneral = { tipo: "PORCENTAJE", valor: 10, motivo: "Descuento general 10%" };
    const items = [{ productoId: "p1", cantidad: 2, descuento: { tipo: "MONTO", valor: 40, motivo: "Descuento $40.00: Latte" } }, { productoId: "p2", cantidad: 1 }];

    await push([sobre(SyncEntidad.PEDIDO, { empresaId: "emp-1", tipo: "MOSTRADOR", items, descuentoGeneral })]);

    expect(pedidos.crear).toHaveBeenCalledWith(expect.objectContaining({ descuentoGeneral, items }), { desdeTerminal: true });
  });

  it("el pago con crédito de empleado llega con la empleada", async () => {
    const { push, pedidos } = crearServicio();
    (pedidos as any).cobrar = jest.fn(() => Promise.resolve({}));
    const pagos = [
      { metodo: "MONEDERO_EMPLEADO", monto: 150, referencia: "Crédito empleado: Diana", empleadoId: "u-diana" },
      { metodo: "EFECTIVO", monto: 100 },
    ];

    await push([sobre(SyncEntidad.PAGO, { pedidoId: "venta-1", pagos, cajeroId: "user-1" })]);

    expect((pedidos as any).cobrar).toHaveBeenCalledWith("venta-1", expect.objectContaining({ pagos }), expect.anything());
  });

  it("PAGO/UPDATE con CAMBIAR_METODO reemplaza los pagos en vez de cobrar otra vez", async () => {
    const { push, pedidos } = crearServicio();
    (pedidos as any).cobrar = jest.fn(() => Promise.resolve({}));
    (pedidos as any).cambiarPagosDesdeTerminal = jest.fn(() => Promise.resolve({}));
    const pagos = [{ metodo: "TARJETA", monto: 250, referencia: "últimos 4: 1234" }];

    await push([{ ...sobre(SyncEntidad.PAGO, { accion: "CAMBIAR_METODO", pedidoId: "venta-1", pagos, cajeroId: "user-1", autorizadoPorId: "sup-1", autorizadoPorNombre: "Sofía", motivo: "El cliente pagó con tarjeta" }), operacion: SyncOperacion.UPDATE }]);

    expect((pedidos as any).cambiarPagosDesdeTerminal).toHaveBeenCalledWith("venta-1", expect.objectContaining({ pagos, autorizadoPorId: "sup-1", autorizadoPorNombre: "Sofía" }));
    expect((pedidos as any).cobrar).not.toHaveBeenCalled();
  });
});
