import { moverProducto, nuevosOrdenes, ordenarPorVentas } from "./ordenProductos";

const productos = [
  { id: "chai", nombre: "Chai", orden: 0 },
  { id: "latte", nombre: "Latte", orden: 0 },
  { id: "americano", nombre: "Americano", orden: 0 },
  { id: "matcha", nombre: "Matcha", orden: 5 },
];

describe("orden de productos", () => {
  it("pone primero los más vendidos y deja los empates como estaban", () => {
    const r = ordenarPorVentas(productos, { latte: 40, matcha: 12, chai: 12 });
    expect(r.map((p) => p.id)).toEqual(["latte", "chai", "matcha", "americano"]);
  });

  it("mueve una posición sin salirse de la lista", () => {
    const ids = ["a", "b", "c"];
    expect(moverProducto(ids, 2, -1)).toEqual(["a", "c", "b"]);
    expect(moverProducto(ids, 0, -1)).toBe(ids);
    expect(moverProducto(ids, 2, 1)).toBe(ids);
  });

  it("numera de 10 en 10 y solo regresa los que cambian", () => {
    const lista = [
      { id: "latte", nombre: "Latte", orden: 10 },
      { id: "chai", nombre: "Chai", orden: 0 },
      { id: "americano", nombre: "Americano", orden: 30 },
    ];
    expect(nuevosOrdenes(lista)).toEqual([{ id: "chai", orden: 20 }]);
  });
});
