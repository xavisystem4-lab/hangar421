"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { RolUsuario } from "@hangar421/shared";
import { useAuthCrm } from "@/lib/authClient";
import { useSucursalActiva } from "@/store/sucursalActiva";
import { usarSolicitudesPendientes } from "@/lib/solicitudes";

// `roles` refleja los mismos roles que exige el backend en cada @Roles() del controlador
// correspondiente (sucursales/inventario/usuarios/catalogo .controller.ts) — así el menú no
// muestra accesos que de todos modos el backend va a rechazar con 403.
const ITEMS: { href: string; label: string; icon: string; roles?: RolUsuario[] }[] = [
  { href: "/dashboard", label: "Dashboard", icon: "📊" },
  // Ventas no lleva `roles`: consultar los tickets de la sucursal propia es lo mínimo que hace
  // cualquier rol con acceso al ERP, y el backend ya acota por empresa y sucursal del token.
  { href: "/ventas", label: "Ventas", icon: "🧾" },
  { href: "/turnos", label: "Turnos y cortes", icon: "🔐", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL", "SUPERVISOR"] as RolUsuario[] },
  { href: "/reportes", label: "Reportes", icon: "📈", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL", "SUPERVISOR"] as RolUsuario[] },
  { href: "/sucursales", label: "Sucursales", icon: "🏬", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL"] as RolUsuario[] },
  { href: "/mesas", label: "Mesas", icon: "🪑", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL"] as RolUsuario[] },
  { href: "/solicitudes", label: "Solicitudes", icon: "📝", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL", "SUPERVISOR"] as RolUsuario[] },
  { href: "/catalogo", label: "Catálogo", icon: "☕", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL"] as RolUsuario[] },
  { href: "/recetario", label: "Recetario", icon: "📖", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL"] as RolUsuario[] },
  { href: "/inventario", label: "Inventario", icon: "📦", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL", "SUPERVISOR"] as RolUsuario[] },
  { href: "/compras", label: "Compras y costos", icon: "🛒", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL", "SUPERVISOR"] as RolUsuario[] },
  { href: "/usuarios", label: "Usuarios", icon: "👥", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL"] as RolUsuario[] },
  { href: "/plataformas", label: "Plataformas", icon: "🛵", roles: ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL"] as RolUsuario[] },
  { href: "/correo", label: "Correo", icon: "✉️", roles: ["ADMIN_CORPORATIVO"] as RolUsuario[] },
];

/** `abierto`/`onCerrar`: solo importan en celular/tablet (≤860px, ver globals.css) donde el menú
 *  se guarda fuera de pantalla y se abre con el botón ☰ de (dashboard)/layout.tsx; en escritorio
 *  el CSS lo ignora por completo y el menú se ve fijo como siempre. Se cierra solo al elegir una
 *  opción (`onCerrar` en cada Link) para no tapar la pantalla después de navegar. */
export function Sidebar({ abierto, onCerrar, colapsado = false, onAlternarColapso }: {
  abierto: boolean;
  onCerrar: () => void;
  /** Escritorio: menú angosto (solo íconos) para dejarle la pantalla al contenido. */
  colapsado?: boolean;
  onAlternarColapso?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { contexto, logout } = useAuthCrm();
  const rol = contexto?.rol as RolUsuario | undefined;
  const items = ITEMS.filter((item) => !item.roles || (rol && item.roles.includes(rol)));
  const { seleccion } = useSucursalActiva();
  // Contador de solicitudes de producto pendientes: solo para quien ve esa pantalla.
  const pendientes = usarSolicitudesPendientes(items.some((i) => i.href === "/solicitudes"), seleccion?.sucursalId);

  return (
    <aside className="h421-sidebar" data-abierto={abierto} data-colapsado={colapsado} style={{ background: "var(--h421-navy)", color: "#fff", display: "flex", flexDirection: "column", padding: "20px 12px" }}>
      <div style={{ padding: "0 8px 20px", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
        <div className="h421-sb-texto">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-light.png" alt="HANGAR 421" style={{ height: 24, width: "auto" }} />
          <div style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>ERP</div>
        </div>
        {onAlternarColapso && (
          <button className="h421-sb-colapsar" onClick={onAlternarColapso}
            aria-label={colapsado ? "Abrir menú" : "Retraer menú"} title={colapsado ? "Abrir menú" : "Retraer menú (pantalla completa)"}>
            {colapsado ? "»" : "«"}
          </button>
        )}
      </div>

      <nav style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
        {items.map((item) => (
          <Link key={item.href} href={item.href} onClick={onCerrar} title={colapsado ? item.label : undefined} className="h421-sb-item"
            style={{
              display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 10,
              background: pathname === item.href ? "rgba(255,255,255,0.12)" : "transparent",
            }}>
            <span>{item.icon}</span>
            <span className="h421-sb-texto" style={{ flex: 1 }}>{item.label}</span>
            {item.href === "/solicitudes" && pendientes > 0 && (
              <span
                aria-label={`${pendientes} solicitudes pendientes`}
                style={{ background: "var(--h421-amber)", color: "var(--h421-navy)", borderRadius: 999, padding: "1px 8px", fontSize: 12, fontWeight: 800 }}
              >
                {pendientes}
              </span>
            )}
          </Link>
        ))}
      </nav>

      {/* El botón de modo día/noche ahora está en la cabecera, junto a la sucursal (BotonTema). */}

      <div className="h421-sb-texto" style={{ fontSize: 13, opacity: 0.8, padding: "0 8px" }}>
        <div>{contexto?.usuario.nombre}</div>
        <button onClick={() => { logout(); router.replace("/login"); }} style={{ marginTop: 8, background: "transparent", color: "#fff", padding: 0, textDecoration: "underline" }}>
          Cerrar sesión
        </button>
      </div>

      {colapsado && (
        <button className="h421-sb-solo-colapsado" onClick={() => { logout(); router.replace("/login"); }} title="Cerrar sesión" aria-label="Cerrar sesión"
          style={{ background: "transparent", color: "#fff", padding: 0, fontSize: 18 }}>⎋</button>
      )}
      <div className="h421-sb-texto" style={{ padding: "16px 8px 0", marginTop: 12, borderTop: "1px solid rgba(255,255,255,0.12)", fontSize: 11, opacity: 0.55 }}>
        <div>v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0"}</div>
        <div>Desarrollado por Soft Gala</div>
      </div>
    </aside>
  );
}
