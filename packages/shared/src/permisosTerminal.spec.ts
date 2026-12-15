import { normalizarPermisosTerminal, PERMISOS_TERMINAL as P } from "./permisosTerminal";

describe("normalizarPermisosTerminal", () => {
  it("null o ausente = los del rol", () => {
    expect(normalizarPermisosTerminal(null)).toBeNull();
    expect(normalizarPermisosTerminal(undefined)).toBeNull();
  });
  it("deja solo claves conocidas y sin repetir", () => {
    expect(normalizarPermisosTerminal([P.CAJA_ABRIR, "inventado", P.CAJA_ABRIR, P.VENTA_COBRAR])).toEqual([P.VENTA_COBRAR, P.CAJA_ABRIR]);
    expect(normalizarPermisosTerminal([])).toEqual([]);
  });
  it("rechaza lo que no es lista", () => {
    expect(() => normalizarPermisosTerminal("caja:abrir")).toThrow();
  });
});
