-- Receta de una opción de modificador PROPIA de un producto: manda sobre receta_opciones solo en
-- ese producto (cambiar la leche en un producto ya no la cambia en todos los que usan la opción).
-- CreateTable
CREATE TABLE "receta_opciones_producto" (
    "id" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "opcionModificadorId" TEXT NOT NULL,
    "insumoId" TEXT NOT NULL,
    "cantidad" DECIMAL(10,4) NOT NULL,

    CONSTRAINT "receta_opciones_producto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "receta_opciones_producto_opcionModificadorId_idx" ON "receta_opciones_producto"("opcionModificadorId");

-- CreateIndex
CREATE INDEX "receta_opciones_producto_insumoId_idx" ON "receta_opciones_producto"("insumoId");

-- CreateIndex
CREATE UNIQUE INDEX "receta_opciones_producto_productoId_opcionModificadorId_ins_key" ON "receta_opciones_producto"("productoId", "opcionModificadorId", "insumoId");

-- AddForeignKey
ALTER TABLE "receta_opciones_producto" ADD CONSTRAINT "receta_opciones_producto_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "productos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receta_opciones_producto" ADD CONSTRAINT "receta_opciones_producto_opcionModificadorId_fkey" FOREIGN KEY ("opcionModificadorId") REFERENCES "opciones_modificador"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receta_opciones_producto" ADD CONSTRAINT "receta_opciones_producto_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "insumos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
