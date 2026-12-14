import { useCarritoStore } from "./carritoStore";

/** Antonio (Hangar, 11/12): si el cliente cambiaba un ingrediente había que borrar todo el pedido. */
describe("carrito — editar una línea", () => {
  beforeEach(() => useCarritoStore.getState().limpiar());

  it("cambia la leche y la nota sin tocar precio, promoción ni las demás líneas", () => {
    const c = useCarritoStore.getState();
    c.agregarItem({
      productoId: "latte", nombreProducto: "Latte", cantidad: 1, precioUnitario: 49, promocionId: "promo", precioLista: 65,
      modificadores: [{ opcionModificadorId: "entera", nombreOpcion: "Entera", precioExtra: 0 }],
    });
    c.agregarItem({ productoId: "bagel", nombreProducto: "Bagel", cantidad: 1, precioUnitario: 70, modificadores: [] });
    const latte = useCarritoStore.getState().items[0];

    useCarritoStore.getState().editarItem(latte.id, {
      cantidad: 2,
      modificadores: [{ opcionModificadorId: "avena", nombreOpcion: "Avena", precioExtra: 15 }],
      notas: "sin hielo",
    });

    const [editado, bagel] = useCarritoStore.getState().items;
    expect(editado).toEqual(expect.objectContaining({
      id: latte.id, precioUnitario: 49, promocionId: "promo", cantidad: 2, notas: "sin hielo",
      modificadores: [{ opcionModificadorId: "avena", nombreOpcion: "Avena", precioExtra: 15 }],
    }));
    expect(bagel.productoId).toBe("bagel");
    expect(useCarritoStore.getState().totales().total).toBeCloseTo((49 + 15) * 2 + 70);
  });
});
