import { accionDeHerramienta, agruparOrigenes, coincide, resolverSucursal, tablaDeResultado } from "./the-hang.herramientas";
import { TheHangService, bloquesDeAdjuntos } from "./the-hang.service";

const SUCS = [{ id: "b", nombre: "Benito Juárez" }, { id: "m", nombre: "Mecánicos" }];
const CORP = { rol: "ADMIN_CORPORATIVO", empresaId: "e" };

describe("The Hang — utilidades", () => {
  it("encuentra la sucursal por nombre sin acentos y respeta 'todas'", () => {
    expect(resolverSucursal("mecanicos", SUCS, CORP, null).sucursalId).toBe("m");
    expect(resolverSucursal("sucursal Benito", SUCS, CORP, null).sucursalId).toBe("b");
    expect(resolverSucursal("todas", SUCS, CORP, "b").sucursalId).toBeNull();
    expect(resolverSucursal(undefined, SUCS, CORP, "b").sucursalId).toBe("b");
    expect(resolverSucursal("Tijuana", SUCS, CORP, null).error).toMatch(/No encontré/);
  });

  it("quien no es corporativo se queda en su sucursal aunque pida otra", () => {
    expect(resolverSucursal("Mecánicos", SUCS, { rol: "ADMIN_SUCURSAL", sucursalId: "b" }, null).sucursalId).toBe("b");
    expect(resolverSucursal("todas", SUCS, { rol: "SUPERVISOR", sucursalId: "b" }, null).sucursalId).toBe("b");
  });

  it("filtra por todas las palabras sin importar acentos", () => {
    expect(coincide("latte avena", "Latte", "Bebidas calientes · avena")).toBe(true);
    expect(coincide("leche", "Leche Deslactosada")).toBe(true);
    expect(coincide("frappe", "Latte")).toBe(false);
    expect(coincide(undefined, "lo que sea")).toBe(true);
  });

  it("arma el botón al reporte con las fechas", () => {
    expect(accionDeHerramienta("consumo_insumos", { desde: "2026-11-01", hasta: "2026-11-30" }))
      .toEqual({ etiqueta: "Abrir consumo de insumos", href: "/reportes?vista=consumo&desde=2026-11-01&hasta=2026-11-30" });
    expect(accionDeHerramienta("ventas_por_producto", { desde: "mal" })?.href).toBe("/reportes?vista=productos");
  });
});

describe("The Hang — origen de clientes", () => {
  it("agrupa por origen, calcula el porcentaje sin contar 'Sin dato' y lo deja al final", () => {
    const r = agruparOrigenes([
      { sucursal: "Benito Juárez", origen: "Oficinas", ventas: 30, importe: 2100 },
      { sucursal: "Benito Juárez", origen: null, ventas: 50, importe: 3000 },
      { sucursal: "Mecánicos", origen: "Oficinas", ventas: 10, importe: 700 },
      { sucursal: "Mecánicos", origen: "UABC", ventas: 120, importe: 8400 },
    ], false);
    expect(r.origenes.map((f) => [f.origen, f.ventas, f.porcentaje])).toEqual([["UABC", 120, 75], ["Oficinas", 40, 25], ["Sin dato", 50, 0]]);
    expect(r).toMatchObject({ ventasConDato: 160, ventasSinDato: 50, totalVentas: 210 });
  });

  it("debajo de 'Otro' junta lo que escribieron a mano, sin importar mayúsculas", () => {
    const r = agruparOrigenes([
      { sucursal: "Benito Juárez", origen: "Otro", detalle: "Calexico", ventas: 3, importe: 210 },
      { sucursal: "Benito Juárez", origen: "Otro", detalle: "calexico", ventas: 2, importe: 140 },
      { sucursal: "Benito Juárez", origen: "Otro", detalle: "San Luis", ventas: 1, importe: 70 },
      { sucursal: "Benito Juárez", origen: "Gimnasio", ventas: 4, importe: 280 },
    ], false);
    const otro = r.origenes.find((f) => f.origen === "Otro")!;
    expect(otro.ventas).toBe(6);
    expect(otro.detalles).toEqual([{ detalle: "Calexico", ventas: 5 }, { detalle: "San Luis", ventas: 1 }]);
    const t = tablaDeResultado("origen_clientes", { sucursal: "Benito Juárez", desde: "2026-12-17", hasta: "2026-12-17", porSucursal: false, ...r });
    expect(t?.filas.slice(0, 3)).toEqual([["Otro", 6, "60%", "$420.00"], ["   · Calexico", 5, "", ""], ["   · San Luis", 1, "", ""]]);
  });

  it("con todas las sucursales separa cada origen por sucursal, y arma tabla y botón", () => {
    const r = agruparOrigenes([
      { sucursal: "Benito Juárez", origen: "Oficinas", ventas: 30, importe: 2100 },
      { sucursal: "Mecánicos", origen: "Oficinas", ventas: 10, importe: 700 },
    ], true);
    expect(r.origenes.map((f) => [f.origen, f.sucursal, f.porcentaje])).toEqual([["Oficinas", "Benito Juárez", 75], ["Oficinas", "Mecánicos", 25]]);
    const t = tablaDeResultado("origen_clientes", { sucursal: "Todas las sucursales", desde: "2026-12-01", hasta: "2026-12-16", porSucursal: true, ...r });
    expect(t?.columnas).toEqual(["Origen", "Sucursal", "Ventas", "%", "Importe"]);
    expect(t?.filas[0]).toEqual(["Oficinas", "Benito Juárez", 30, "75%", "$2,100.00"]);
    expect(accionDeHerramienta("origen_clientes", { desde: "2026-12-01", hasta: "2026-12-16" })).toEqual({ etiqueta: "Abrir origen de clientes", href: "/reportes?vista=origen&desde=2026-12-01&hasta=2026-12-16" });
  });
});

describe("The Hang — conversación con herramientas", () => {
  function servicio() {
    const prisma: any = {
      sucursal: { findMany: jest.fn().mockResolvedValue([{ id: "b", nombre: "Benito Juárez", timezone: "America/Tijuana" }, { id: "m", nombre: "Mecánicos", timezone: "America/Tijuana" }]) },
    };
    const reportes: any = {
      ventasPorProducto: jest.fn().mockResolvedValue([
        { nombre: "Latte", categoria: "Calientes", subcategoria: null, cantidad: 40, importe: 2600, tickets: 35, variantes: [] },
        { nombre: "Frappé", categoria: "Frías", subcategoria: null, cantidad: 10, importe: 800, tickets: 9, variantes: [] },
      ]),
    };
    const correo: any = { enviar: jest.fn().mockResolvedValue({ enviadoA: ["a@b.com"] }) };
    const s = new TheHangService(prisma, reportes, {} as any, correo);
    return { s, reportes, correo };
  }

  it("consulta la herramienta, le pasa el resultado al modelo y devuelve la respuesta con su botón", async () => {
    const { s, reportes } = servicio();
    const llamadas: any[] = [];
    s.llamarModelo = jest.fn(async (cuerpo: any) => {
      llamadas.push(JSON.parse(JSON.stringify(cuerpo)));
      if (llamadas.length === 1) {
        return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "ventas_por_producto", input: { desde: "2026-12-01", hasta: "2026-12-15", sucursal: "Mecánicos", producto: "latte" } }] };
      }
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Se vendieron 40 Latte por $2,600.00." }] };
    });
    const r = await s.preguntar({ mensaje: "ventas del latte del 1 al 15 de diciembre en mecánicos" }, { empresaId: "e", rol: "ADMIN_CORPORATIVO" });

    expect(r.respuesta).toBe("Se vendieron 40 Latte por $2,600.00.");
    expect(r.acciones).toEqual([{ etiqueta: "Abrir productos vendidos", href: "/reportes?vista=productos&desde=2026-12-01&hasta=2026-12-15" }]);
    expect(reportes.ventasPorProducto.mock.calls[0][3]).toBe("m");
    expect(r.tablas).toEqual([{ titulo: "Productos vendidos · Mecánicos · 2026-12-01 al 2026-12-15", columnas: ["Producto", "Piezas", "Importe"], filas: [["Latte", 40, "$2,600.00"]] }]);
    const resultado = JSON.parse(llamadas[1].messages.at(-1).content[0].content);
    expect(resultado.productos.map((p: any) => p.nombre)).toEqual(["Latte"]);
    expect(llamadas[0].system).toMatch(/Hoy es \d{4}-\d{2}-\d{2}/);
  });

  it("si la herramienta falla se lo dice al modelo en vez de tronar", async () => {
    const { s } = servicio();
    let segunda: any;
    s.llamarModelo = jest.fn(async (cuerpo: any) => {
      if (!segunda && cuerpo.messages.length === 1) return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "ventas_por_producto", input: { desde: "ayer", hasta: "hoy" } }] };
      segunda = cuerpo;
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Necesito fechas." }] };
    });
    const r = await s.preguntar({ mensaje: "ventas" }, { empresaId: "e", rol: "ADMIN_CORPORATIVO" });
    expect(r.respuesta).toBe("Necesito fechas.");
    expect(segunda.messages.at(-1).content[0].content).toMatch(/AAAA-MM-DD/);
  });

  it("rechaza mensajes vacíos o demasiado largos", async () => {
    const { s } = servicio();
    await expect(s.preguntar({ mensaje: "  " }, { empresaId: "e", rol: "ADMIN_CORPORATIVO" })).rejects.toThrow("Escribe");
    await expect(s.preguntar({ mensaje: "x".repeat(1001) }, { empresaId: "e", rol: "ADMIN_CORPORATIVO" })).rejects.toThrow("Máximo");
  });
});

describe("The Hang — adjuntos", () => {
  it("convierte fotos, PDF y texto en bloques para la IA", () => {
    expect(bloquesDeAdjuntos([
      { tipo: "imagen", nombre: "conteo.jpg", mediaType: "image/jpeg", datos: "QUJD" },
      { tipo: "pdf", nombre: "factura.pdf", datos: "JVBERi0=" },
      { tipo: "texto", nombre: "inventario.xlsx", texto: "Leche,4" },
    ])).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJD" } },
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" } },
      { type: "text", text: 'Archivo adjunto "inventario.xlsx":\nLeche,4' },
    ]);
  });

  it("rechaza formatos raros, archivos vacíos y demasiados archivos", () => {
    expect(() => bloquesDeAdjuntos([{ tipo: "imagen", nombre: "x.bmp", mediaType: "image/bmp", datos: "QUJD" }])).toThrow("Formato");
    expect(() => bloquesDeAdjuntos([{ tipo: "pdf", nombre: "x.pdf", datos: "" }])).toThrow("vacío");
    expect(() => bloquesDeAdjuntos(Array(9).fill({ tipo: "texto", nombre: "a", texto: "b" }))).toThrow("Máximo");
  });
});

describe("The Hang — enviar reporte por correo", () => {
  it("manda la tabla en HTML con el PDF y el Excel adjuntos", async () => {
    const correo: any = { enviar: jest.fn().mockResolvedValue({ enviadoA: ["antonio@hangar.mx"] }) };
    const s = new TheHangService({} as any, {} as any, {} as any, correo);
    await s.enviarReporte({
      destinatarios: "antonio@hangar.mx, no-es-correo",
      tabla: { titulo: "Consumo de insumos · Benito Juárez · 2026-11-01 al 2026-11-30", columnas: ["Insumo", "Total"], filas: [["Leche <Avena>", "21,300 ml"]] },
      pdf: "JVBERi0=", excel: "UEsDBA==",
    }, { empresaId: "e", rol: "ADMIN_CORPORATIVO" });
    const [c, empresa] = correo.enviar.mock.calls[0];
    expect(empresa).toBe("e");
    expect(c.destinatarios).toEqual(["antonio@hangar.mx"]);
    expect(c.asunto).toBe("HANGAR 421 · Consumo de insumos · Benito Juárez · 2026-11-01 al 2026-11-30");
    expect(c.html).toContain("Leche &lt;Avena&gt;");
    expect(c.adjuntos.map((a: any) => a.nombre)).toEqual(["consumo-de-insumos-benito-juarez-2026-11-01-al-2026-11-30.pdf", "consumo-de-insumos-benito-juarez-2026-11-01-al-2026-11-30.xlsx"]);
  });

  it("pide al menos un correo válido y máximo 5", async () => {
    const s = new TheHangService({} as any, {} as any, {} as any, { enviar: jest.fn() } as any);
    const tabla = { titulo: "X", columnas: ["a"], filas: [] };
    await expect(s.enviarReporte({ destinatarios: "nada", tabla }, { empresaId: "e", rol: "ADMIN_CORPORATIVO" })).rejects.toThrow("correo válido");
    await expect(s.enviarReporte({ destinatarios: Array.from({ length: 6 }, (_, i) => `a${i}@b.com`), tabla }, { empresaId: "e", rol: "ADMIN_CORPORATIVO" })).rejects.toThrow("Máximo 5");
  });
});
