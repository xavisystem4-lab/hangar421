/** El catálogo de permisos de la terminal vive en @hangar421/shared (lo usan ERP y tablet). */
export {
  PERMISOS_TERMINAL, GRUPOS_PERMISOS, PERMISOS_DEFECTO_POR_ROL,
  esRolAdmin, permisosEfectivos, tienePermiso, leerPermisosGuardados, normalizarPermisosTerminal,
} from "@hangar421/shared";
export type { PermisoTerminal } from "@hangar421/shared";
