/**
 * Permisos administrados desde el ERP (Galaviz, 15/12): el ERP define el rol y las casillas de
 * cada persona por sucursal, y la tablet los baja en cada sincronización. Lo que diga el ERP
 * manda (igual que el inventario); si el ERP no definió casillas para alguien, la tablet conserva
 * las suyas. Función pura: decide qué cambiar; el repo lo escribe.
 */

export interface PermisoErp {
  usuarioId: string;
  sucursalId: string;
  rol: string;
  /** undefined = el ERP no lo definió; null = los del rol; lista = esas casillas. */
  permisosTerminal?: string[] | null;
}

export interface UsuarioLocalParaPermisos {
  id: string;
  erpUsuarioId: string | null;
  rol: string;
  permisos: string[] | null;
}

export interface CambioPermisos {
  id: string;
  rol: string;
  /** Solo si el ERP definió casillas: null = los del rol. */
  permisos?: string[] | null;
}

const mismos = (a: string[] | null | undefined, b: string[] | null | undefined) =>
  (a ?? null) === null || (b ?? null) === null ? (a ?? null) === (b ?? null) : JSON.stringify([...a!].sort()) === JSON.stringify([...b!].sort());

export function cambiosDePermisosDelErp(locales: UsuarioLocalParaPermisos[], erp: PermisoErp[], sucursalActiva: string | null): CambioPermisos[] {
  const cambios: CambioPermisos[] = [];
  for (const u of locales) {
    const erpId = u.erpUsuarioId ?? u.id;
    const delUsuario = erp.filter((f) => f.usuarioId === erpId);
    const fila = delUsuario.find((f) => f.sucursalId === sucursalActiva) ?? (sucursalActiva ? undefined : delUsuario[0]);
    if (!fila) continue;
    const definidos = "permisosTerminal" in fila && fila.permisosTerminal !== undefined;
    const cambiaRol = fila.rol !== u.rol;
    const cambianPermisos = definidos && !mismos(fila.permisosTerminal, u.permisos);
    if (!cambiaRol && !cambianPermisos) continue;
    cambios.push({ id: u.id, rol: fila.rol, ...(definidos ? { permisos: fila.permisosTerminal ?? null } : {}) });
  }
  return cambios;
}
