import { esEco, esVozDeLaPersona, pideContinuar } from "./interrupcionVoz";

// Respuesta real de The Hang (captura de Galaviz, 15/12).
const CAFE =
  "Ojo, hay dos registros de café en grano en Benito Juárez. En uno quedan 1.4 kg y el mínimo es 3 kg, así que está " +
  "abajo del mínimo. En el otro hay 3,613 g, o sea unos 3.6 kg, y el mínimo es 3,000 g, así que ahí está arriba. " +
  "Parece que el insumo está duplicado con unidades distintas, así que conviene revisarlo. También hay 6 unidades de " +
  "café en cápsula.";
const VENTAS =
  "Hoy en Benito Juárez llevan $4,250.50 en 37 tickets. Lo más vendido fue el latte con 12 piezas, seguido del " +
  "americano con 9. El ticket promedio es de 114 pesos.";

describe("The Hang no se interrumpe con su propia voz", () => {
  // Así lo puede escribir el reconocimiento de Chrome al oír las bocinas.
  const ecos: [string, string][] = [
    [CAFE, "ojo hay dos registros de café en grano en benito juárez"],
    [CAFE, "en uno quedan uno punto cuatro kilogramos y el mínimo es tres kilogramos"],
    [CAFE, "en uno quedan 1.4 kilos y el mínimo es 3 kilos"],
    [CAFE, "en el otro hay tres mil seiscientos trece gramos o sea unos tres punto seis kilos"],
    [CAFE, "en el otro hay 3613 gramos o sea unos 3.6 kg"],
    [CAFE, "y el mínimo es 3000 gramos así que ahí está arriba"],
    [CAFE, "parece que el insumo está duplicada con unidad distinta"],
    [CAFE, "así que conviene revisar lo"],
    [CAFE, "también hay seis unidades de café en capsula"],
    [CAFE, "el registro de cafe"],
    [VENTAS, "hoy en benito juárez llevan cuatro mil doscientos cincuenta pesos con cincuenta centavos en 37 tickets"],
    [VENTAS, "lo más vendido fue el late con doce piezas seguido del americano con nueve"],
    [VENTAS, "el ticket promedio es de ciento catorce pesos"],
    [CAFE, "mmm"],
    [CAFE, ""],
  ];
  it.each(ecos)("eco: %#", (leido, oido) => {
    expect(esVozDeLaPersona(oido, leido)).toBe(false);
  });

  it("centavos y palabras sueltas mal oídas no bastan para cortarlo", () => {
    expect(esVozDeLaPersona("cincuenta centavos", VENTAS)).toBe(false);
  });
});

describe("The Hang se calla cuando la persona le habla", () => {
  const persona: [string, string][] = [
    [CAFE, "oye espera"],
    [CAFE, "espera"],
    [CAFE, "alto"],
    [CAFE, "y la leche de avena"],
    [CAFE, "mejor dime las ventas de ayer"],
    [CAFE, "cuánto vendimos hoy"],
    [VENTAS, "y en mecánicos cuánto llevan"],
    [VENTAS, "dame el reporte de consumo de leche"],
    [CAFE, "oye the hang"],
  ];
  it.each(persona)("persona: %#", (leido, oido) => {
    expect(esVozDeLaPersona(oido, leido)).toBe(true);
  });

  it("una orden que viene en lo que lee no lo corta", () => {
    expect(esVozDeLaPersona("espera", "Espera un momento, lo estoy buscando.")).toBe(false);
  });
});

describe("esEco", () => {
  it("lo que solo trae números o palabras del texto es eco", () => {
    expect(esEco("tres mil gramos", CAFE)).toBe(true);
    expect(esEco("y la leche de avena", CAFE)).toBe(false);
  });
});

describe("pideContinuar", () => {
  it.each(["continúa", "Continúa.", "sigue", "no nada, síguele", "adelante por favor"])("sí: %s", (d) => {
    expect(pideContinuar(d)).toBe(true);
  });
  it.each(["continúa con el reporte de ventas de ayer por favor", "cuánto vendimos hoy", ""])("no: %s", (d) => {
    expect(pideContinuar(d)).toBe(false);
  });
});
