/**
 * Categorías de Venta con SQLite real (better-sqlite3 en memoria, con las migraciones de la
 * tablet). Caso de Flor (Benito, 17/12): productos a la venta cuya categoría quedó apagada en
 * la tablet salían sin botón, sin color y al final de "Todas".
 */
import { ejecutarMigraciones } from "./migrations";
import { listarCategorias, listarProductos } from "./catalogoRepo";
import { upsertCatalogo } from "./catalogoSyncRepo";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require("better-sqlite3");

/** Lo mínimo de la API de expo-sqlite que usan las migraciones y los repos. */
function baseReal(): any {
  const d = new Database(":memory:");
  const db: any = {
    execAsync: async (sql: string) => { d.exec(sql); },
    runAsync: async (sql: string, ...p: any[]) => { const r = d.prepare(sql).run(...p.flat()); return { changes: r.changes, lastInsertRowId: r.lastInsertRowid }; },
    getAllAsync: async (sql: string, ...p: any[]) => d.prepare(sql).all(...p.flat()),
    getFirstAsync: async (sql: string, ...p: any[]) => d.prepare(sql).get(...p.flat()) ?? null,
    withTransactionAsync: async (fn: () => Promise<void>) => { d.exec("BEGIN"); try { await fn(); d.exec("COMMIT"); } catch (e) { d.exec("ROLLBACK"); throw e; } },
    withExclusiveTransactionAsync: async (fn: (tx: any) => Promise<void>) => db.withTransactionAsync(() => fn(db)),
  };
  return db;
}

const CATS = [
  { id: "c-frias", nombre: "Bebidas frías", orden: 2, activo: true },
  { id: "c-calientes", nombre: "Bebidas calientes", orden: 3, activo: true },
  { id: "c-refresher", nombre: "Refresher", orden: 5, activo: true },
];
const PRODS = [
  { id: "p-latte-frio", categoriaId: "c-frias", nombre: "Latte", precioBase: 85, activo: true, disponibleSucursal: true },
  { id: "p-latte", categoriaId: "c-calientes", nombre: "Latte", precioBase: 70, activo: true, disponibleSucursal: true },
  { id: "p-coco", categoriaId: "c-refresher", nombre: "Coco Matcha Cloud", precioBase: 100, activo: true, disponibleSucursal: true },
];

describe("categorías de Venta", () => {
  it("una categoría apagada en la tablet pero con productos a la venta sigue saliendo, en su orden", async () => {
    const db = baseReal();
    await ejecutarMigraciones(db);
    await upsertCatalogo(db, CATS, PRODS as any);
    // Lo que se veía en Benito: la fila de la categoría quedó apagada.
    await db.runAsync("UPDATE categorias_producto SET activo = 0 WHERE id IN ('c-frias','c-calientes')");
    const cats = await listarCategorias(db);
    expect(cats.map((c) => c.nombre)).toEqual(expect.arrayContaining(["Bebidas frías", "Bebidas calientes", "Refresher"]));
    const nuestras = cats.filter((c) => c.id.startsWith("c-")).map((c) => c.nombre);
    expect(nuestras).toEqual(["Bebidas frías", "Bebidas calientes", "Refresher"]);
  });

  it("una categoría apagada SIN productos a la venta no sale", async () => {
    const db = baseReal();
    await ejecutarMigraciones(db);
    await upsertCatalogo(db, [...CATS, { id: "c-vacia", nombre: "Combos", orden: 1, activo: true }], PRODS as any);
    await db.runAsync("UPDATE categorias_producto SET activo = 0 WHERE id = 'c-vacia'");
    expect((await listarCategorias(db)).some((c) => c.id === "c-vacia")).toBe(false);
  });

  it("una categoría que nació en la tablet (LOCAL) y llega del ERP queda del ERP y no se apaga", async () => {
    const db = baseReal();
    await ejecutarMigraciones(db);
    await db.runAsync("INSERT INTO categorias_producto (id, nombre, orden, activo, origen) VALUES ('c-calientes', 'Calientes', 3, 1, 'LOCAL')");
    await upsertCatalogo(db, CATS, PRODS as any);
    const fila = await db.getFirstAsync("SELECT activo, origen FROM categorias_producto WHERE id = 'c-calientes'");
    expect(fila).toEqual({ activo: 1, origen: "ERP" });
    expect((await listarProductos(db)).filter((p) => p.id.startsWith("p-")).map((p) => p.id).sort()).toEqual(["p-coco", "p-latte", "p-latte-frio"]);
  });
});
