import { esOrigenOtro, normalizarDetalleOrigen, MAX_DETALLE_ORIGEN } from "./origenCliente";

describe("origen del cliente: opción Otro", () => {
  it.each(["Otro", "otros", "OTRA", "Otro lugar", "  otro  "])("reconoce '%s'", (n) => expect(esOrigenOtro(n)).toBe(true));
  it.each(["Gimnasio", "Hotel", "Otay", "Otomí", "", null])("no confunde '%s'", (n) => expect(esOrigenOtro(n)).toBe(false));
  it("limpia lo escrito y lo recorta", () => {
    expect(normalizarDetalleOrigen("  Calexico   centro ")).toBe("Calexico centro");
    expect(normalizarDetalleOrigen("   ")).toBeNull();
    expect(normalizarDetalleOrigen(undefined)).toBeNull();
    expect(normalizarDetalleOrigen("x".repeat(100))).toHaveLength(MAX_DETALLE_ORIGEN);
  });
});
