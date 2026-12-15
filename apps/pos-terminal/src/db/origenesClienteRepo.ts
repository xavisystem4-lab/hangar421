import type { SQLiteDatabase } from "expo-sqlite";
import { obtenerOCrearSucursalIdLocal } from "./dispositivoLocal";

/**
 * "¿De dónde viene el cliente?" (Benito Juárez: Gimnasio, Hotel, Otro…). La lista es por sucursal
 * y la editan los dueños en el ERP; la tablet guarda una copia de solo lectura. Una sucursal sin
 * lugares activos no pregunta nada (Mecánicos).
 */
export interface OrigenCliente {
  id: string;
  nombre: string;
}

/** Reemplaza la copia local de la sucursal con lo que mandó el ERP. */
export async function guardarOrigenesRemotos(
  db: SQLiteDatabase,
  sucursalId: string,
  origenes: { id: string; nombre: string; orden?: number; activo?: boolean }[],
): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync("DELETE FROM origenes_cliente WHERE sucursal_id = ?", sucursalId);
    for (const o of origenes) {
      await db.runAsync(
        "INSERT OR REPLACE INTO origenes_cliente (id, sucursal_id, nombre, orden, activo) VALUES (?, ?, ?, ?, ?)",
        o.id, sucursalId, o.nombre, Number(o.orden) || 0, o.activo === false ? 0 : 1,
      );
    }
  });
}

/** Lugares activos de la sucursal de esta tablet, en el orden del ERP. Vacío = no se pregunta. */
export async function listarOrigenesCliente(db: SQLiteDatabase): Promise<OrigenCliente[]> {
  const sucursalId = await obtenerOCrearSucursalIdLocal(db);
  return db.getAllAsync<OrigenCliente>(
    "SELECT id, nombre FROM origenes_cliente WHERE sucursal_id = ? AND activo = 1 ORDER BY orden, nombre",
    sucursalId,
  );
}
