import { agruparConsumo, conceptoDeMovimiento, mesEnZona } from "./consumo-insumos";

const zona = () => "America/Tijuana";
const mov = (p: Partial<{ sucursalId: string; insumoId: string; tipo: string; cantidad: number; motivo: string | null; createdAt: Date }>) => ({
  sucursalId: "s1", insumoId: "avena", tipo: "SALIDA", cantidad: 100, motivo: "Venta pedido A-1", createdAt: new Date("2026-12-10T20:00:00Z"), ...p,
});

describe("consumo de insumos por mes", () => {
  it("clasifica ventas, cancelaciones, merma, compras y anulaciones", () => {
    expect(conceptoDeMovimiento("SALIDA", "Venta pedido B-12")).toEqual({ concepto: "ventas", signo: 1 });
    expect(conceptoDeMovimiento("ENTRADA", "Cancelación del pedido B-12")).toEqual({ concepto: "ventas", signo: -1 });
    expect(conceptoDeMovimiento("MERMA", null)).toEqual({ concepto: "merma", signo: 1 });
    expect(conceptoDeMovimiento("ENTRADA", "Compra 4 cartones")).toEqual({ concepto: "entradas", signo: 1 });
    expect(conceptoDeMovimiento("SALIDA", "Anulación de compra · error")).toEqual({ concepto: "entradas", signo: -1 });
    expect(conceptoDeMovimiento("SALIDA", "Se usó en evento")).toEqual({ concepto: "otrasSalidas", signo: 1 });
    expect(conceptoDeMovimiento("CONTEO", null).concepto).toBeNull();
    expect(conceptoDeMovimiento("AJUSTE", null).concepto).toBeNull();
  });

  it("usa el mes en la zona de la sucursal (el 1 de diciembre a las 3 am UTC todavía es noviembre en Mexicali)", () => {
    expect(mesEnZona(new Date("2026-12-01T03:00:00Z"), "America/Tijuana")).toBe("2026-11");
    expect(mesEnZona(new Date("2026-12-01T09:00:00Z"), "America/Tijuana")).toBe("2026-12");
  });

  it("agrupa por insumo, sucursal y mes y resta las cancelaciones", () => {
    const r = agruparConsumo([
      mov({ cantidad: 200 }),
      mov({ cantidad: 150 }),
      mov({ tipo: "ENTRADA", motivo: "Cancelación del pedido A-1", cantidad: 150 }),
      mov({ tipo: "MERMA", motivo: "Se echó a perder", cantidad: 50 }),
      mov({ tipo: "ENTRADA", motivo: "Compra", cantidad: 4000 }),
      mov({ cantidad: 120, createdAt: new Date("2026-11-20T20:00:00Z") }),
      mov({ sucursalId: "s2", cantidad: 300 }),
      mov({ tipo: "CONTEO", cantidad: 999 }),
    ], zona);
    expect(r.meses).toEqual(["2026-11", "2026-12"]);
    const s1 = r.filas.find((f) => f.sucursalId === "s1")!;
    expect(s1.porMes["2026-12"]).toEqual({ ventas: 200, merma: 50, entradas: 4000, otrasSalidas: 0 });
    expect(s1.porMes["2026-11"].ventas).toBe(120);
    expect(s1.total.ventas).toBe(320);
    expect(r.filas.find((f) => f.sucursalId === "s2")!.total.ventas).toBe(300);
  });

  it("no saca filas de insumos que solo tuvieron conteos", () => {
    expect(agruparConsumo([mov({ tipo: "CONTEO" }), mov({ tipo: "AJUSTE" })], zona).filas).toHaveLength(0);
  });
});
