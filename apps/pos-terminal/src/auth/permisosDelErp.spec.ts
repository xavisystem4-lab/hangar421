import { cambiosDePermisosDelErp } from "./permisosDelErp";

const local = (id: string, rol: string, permisos: string[] | null = null, erpUsuarioId: string | null = null) => ({ id, rol, permisos, erpUsuarioId });

describe("permisos administrados desde el ERP", () => {
  it("aplica rol y casillas de la sucursal activa; el ERP manda", () => {
    const r = cambiosDePermisosDelErp(
      [local("laura", "CAJERO", ["caja:abrir", "admin:inventario"])],
      [
        { usuarioId: "laura", sucursalId: "mec", rol: "SUPERVISOR", permisosTerminal: ["venta:cobrar"] },
        { usuarioId: "laura", sucursalId: "bj", rol: "CAJERO", permisosTerminal: ["venta:cobrar", "caja:abrir"] },
      ],
      "bj",
    );
    expect(r).toEqual([{ id: "laura", rol: "CAJERO", permisos: ["venta:cobrar", "caja:abrir"] }]);
  });

  it("sin casillas definidas en el ERP conserva las de la tablet (solo cambia el rol)", () => {
    expect(cambiosDePermisosDelErp([local("ana", "CAJERO", ["caja:abrir"])], [{ usuarioId: "ana", sucursalId: "bj", rol: "SUPERVISOR" }], "bj"))
      .toEqual([{ id: "ana", rol: "SUPERVISOR" }]);
  });

  it("null en el ERP vuelve a los del rol", () => {
    expect(cambiosDePermisosDelErp([local("ana", "CAJERO", ["caja:abrir"])], [{ usuarioId: "ana", sucursalId: "bj", rol: "CAJERO", permisosTerminal: null }], "bj"))
      .toEqual([{ id: "ana", rol: "CAJERO", permisos: null }]);
  });

  it("usa el id del ERP de quien se dio de alta en la tablet, y no toca a quien ya está igual o no está en el ERP", () => {
    const r = cambiosDePermisosDelErp(
      [local("local-1", "CAJERO", null, "erp-1"), local("igual", "CAJERO", ["venta:cobrar", "caja:abrir"]), local("solo-tablet", "MESERO")],
      [
        { usuarioId: "erp-1", sucursalId: "bj", rol: "MESERO" },
        { usuarioId: "igual", sucursalId: "bj", rol: "CAJERO", permisosTerminal: ["caja:abrir", "venta:cobrar"] },
      ],
      "bj",
    );
    expect(r).toEqual([{ id: "local-1", rol: "MESERO" }]);
  });
});
