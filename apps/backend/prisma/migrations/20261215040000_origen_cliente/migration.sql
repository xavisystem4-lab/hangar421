-- De dónde viene el cliente (Benito Juárez: gimnasio, hotel, otro…). Ver OrigenCliente en schema.prisma.
CREATE TABLE "origenes_cliente" (
    "id" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "origenes_cliente_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "origenes_cliente_sucursalId_idx" ON "origenes_cliente"("sucursalId");
ALTER TABLE "origenes_cliente" ADD CONSTRAINT "origenes_cliente_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pedidos" ADD COLUMN "origenClienteId" TEXT;
ALTER TABLE "pedidos" ADD COLUMN "origenClienteNombre" TEXT;
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_origenClienteId_fkey" FOREIGN KEY ("origenClienteId") REFERENCES "origenes_cliente"("id") ON DELETE SET NULL ON UPDATE CASCADE;
