"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { RolUsuario } from "@hangar421/shared";
import { useAuthCrm } from "@/lib/authClient";
import { useSucursalActiva } from "@/store/sucursalActiva";
import { usarSolicitudesPendientes } from "@/lib/solicitudes";
import { IconoMenu, type NombreIcono } from "@/components/IconoMenu";
import { LogoHangar } from "@/components/LogoHangar";
import { Foquitos, useNavidad } from "@/components/Navidad";
import { PinoNavidad } from "@/components/PinoNavidad";
import { EVENTO_VISTA, buscarOpciones } from "@/lib/buscadorMenu";
import { useSuperusuario } from "@/lib/superusuario";

const ADMINS = ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL"] as RolUsuario[];
const ADMINS_Y_SUPERVISOR = ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL", "SUPERVISOR"] as RolUsuario[];

interface ItemMenu {
  href: string;
  label: string;
  icono: NombreIcono;
  /** Mismos roles que exige el backend en cada @Roles() del controlador: así el menú no muestra
   *  accesos que de todos modos el backend rechazaría con 403. Sin `roles` = todos. */
  roles?: RolUsuario[];
  /** Para el buscador: lo que la gente escribe para llegar aquí. */
  palabras?: string[];
  /** Solo lo ve el súper usuario (SoftGala), no los administradores del cliente. */
  soloSuperusuario?: boolean;
}

interface GrupoMenu {
  id: string;
  titulo: string;
  icono: NombreIcono;
  items: ItemMenu[];
}

/** Dashboard va suelto arriba; el resto, agrupado por tema en secciones que se abren y cierran. */
const INICIO: ItemMenu = { href: "/dashboard", label: "Dashboard", icono: "dashboard" };

const GRUPOS: GrupoMenu[] = [
  {
    id: "ventas", titulo: "Ventas y caja", icono: "grupoVentas",
    items: [
      // Ventas no lleva `roles`: consultar los tickets de la sucursal propia es lo mínimo que hace
      // cualquier rol con acceso al ERP, y el backend ya acota por empresa y sucursal del token.
      { href: "/ventas", label: "Ventas", palabras: ["tickets", "folio", "cobros", "cancelar", "pedidos"], icono: "ventas" },
      { href: "/turnos", label: "Turnos y cortes", palabras: ["corte", "caja", "cierre", "arqueo", "efectivo"], icono: "turnos", roles: ADMINS_Y_SUPERVISOR },
      { href: "/reportes", label: "Reportes", palabras: ["estadisticas", "graficas", "resumen"], icono: "reportes", roles: ADMINS_Y_SUPERVISOR },
      { href: "/plataformas", label: "Plataformas", palabras: ["didi", "uber", "rappi", "comision"], icono: "plataformas", roles: ADMINS },
    ],
  },
  {
    id: "sucursal", titulo: "Sucursales", icono: "grupoOperacion",
    items: [
      { href: "/sucursales", label: "Sucursales", palabras: ["tablet", "dispositivo", "vincular", "conexion"], icono: "sucursales", roles: ADMINS },
      { href: "/mesas", label: "Mesas", palabras: ["croquis", "salon"], icono: "mesas", roles: ADMINS },
      { href: "/solicitudes", label: "Solicitudes", palabras: ["pendientes", "autorizar", "aprobar"], icono: "solicitudes", roles: ADMINS_Y_SUPERVISOR },
    ],
  },
  {
    id: "productos", titulo: "Productos", icono: "grupoProductos",
    items: [
      { href: "/catalogo", label: "Catálogo", palabras: ["productos", "precios", "menu", "bebidas", "categorias", "opciones", "modificadores"], icono: "catalogo", roles: ADMINS },
      { href: "/recetario", label: "Recetario", palabras: ["receta", "ingredientes", "tapas", "vasos", "preparaciones"], icono: "recetario", roles: ADMINS },
    ],
  },
  {
    id: "almacen", titulo: "Inventario", icono: "grupoAlmacen",
    items: [
      { href: "/inventario", label: "Inventario", palabras: ["existencias", "conteo", "merma", "insumos", "stock"], icono: "inventario", roles: ADMINS_Y_SUPERVISOR },
      { href: "/compras", label: "Compras y costos", palabras: ["proveedor", "costos", "precio", "compra"], icono: "compras", roles: ADMINS_Y_SUPERVISOR },
    ],
  },
  {
    id: "admin", titulo: "Administración", icono: "grupoAdmin",
    items: [
      { href: "/usuarios", label: "Usuarios", palabras: ["empleados", "permisos", "contraseña", "switch", "credito"], icono: "usuarios", roles: ADMINS },
      { href: "/correo", label: "Correo", palabras: ["email", "reporte", "por", "correo"], icono: "correo", roles: ["ADMIN_CORPORATIVO"] as RolUsuario[], soloSuperusuario: true },
    ],
  },
];

/** Pestañas internas que también se encuentran con el buscador (no salen en el menú). */
const ATAJOS: (ItemMenu & { seccion: string })[] = [
  { href: "/reportes?vista=consumo", label: "Consumo de insumos", seccion: "Reportes", icono: "reportes", roles: ADMINS_Y_SUPERVISOR, palabras: ["leche", "leches", "avena", "consumo mensual", "por mes", "insumos"] },
  { href: "/reportes?vista=periodo", label: "Quién vende más", seccion: "Reportes", icono: "reportes", roles: ADMINS_Y_SUPERVISOR, palabras: ["empleado del mes", "ranking", "cajeros"] },
  { href: "/reportes?vista=productos", label: "Productos vendidos", seccion: "Reportes", icono: "reportes", roles: ADMINS_Y_SUPERVISOR, palabras: ["mas vendidos", "bebidas vendidas"] },
  { href: "/reportes?vista=didi", label: "Reporte de DiDi", seccion: "Reportes", icono: "reportes", roles: ADMINS_Y_SUPERVISOR, palabras: ["didi", "ganancia", "comision"] },
  { href: "/reportes?vista=credito", label: "Crédito de empleados", seccion: "Reportes", icono: "reportes", roles: ADMINS_Y_SUPERVISOR, palabras: ["credito", "monedero", "empleada", "deuda"] },
  { href: "/reportes?vista=origen", label: "Origen de clientes", seccion: "Reportes", icono: "reportes", roles: ADMINS_Y_SUPERVISOR, palabras: ["gimnasio", "hotel", "de donde viene"] },
];

const CLAVE_GRUPOS = "h421-menu-grupos";
const NOMBRE_ROL: Record<string, string> = {
  ADMIN_CORPORATIVO: "Administrador corporativo",
  ADMIN_SUCURSAL: "Administrador de sucursal",
  SUPERVISOR: "Supervisor",
  CAJERO: "Cajero",
  MESERO: "Mesero",
  COCINA: "Cocina",
};

const activa = (pathname: string | null, href: string) => !!pathname && (pathname === href || pathname.startsWith(`${href}/`));

/** `abierto`/`onCerrar`: solo importan en celular/tablet (≤860px, ver globals.css) donde el menú
 *  es un cajón que se abre con ☰; en escritorio el CSS lo ignora y el menú se ve fijo. Se cierra
 *  solo al elegir una opción para no tapar la pantalla después de navegar. */
export function Sidebar({ abierto, onCerrar, colapsado: colapsadoEscritorio = false, onAlternarColapso }: {
  abierto: boolean;
  onCerrar: () => void;
  /** Escritorio: menú angosto (solo íconos) para dejarle la pantalla al contenido. */
  colapsado?: boolean;
  onAlternarColapso?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  // En celular el menú es un cajón completo: nunca se retrae a solo íconos aunque en la
  // computadora se haya dejado retraído (la preferencia se guarda en el mismo navegador).
  const [esCelular, setEsCelular] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const actualizar = () => setEsCelular(mq.matches);
    actualizar();
    mq.addEventListener("change", actualizar);
    return () => mq.removeEventListener("change", actualizar);
  }, []);
  const colapsado = colapsadoEscritorio && !esCelular;
  const { contexto, logout } = useAuthCrm();
  const [navidad] = useNavidad();
  const rol = contexto?.rol as RolUsuario | undefined;
  const { seleccion } = useSucursalActiva();

  const superusuario = useSuperusuario(rol === "ADMIN_CORPORATIVO");
  const permitido = (item: ItemMenu) => (!item.roles || (!!rol && item.roles.includes(rol))) && (!item.soloSuperusuario || superusuario === true);
  const grupos = useMemo(
    () => GRUPOS.map((g) => ({ ...g, items: g.items.filter(permitido) })).filter((g) => g.items.length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rol, superusuario],
  );
  const veSolicitudes = grupos.some((g) => g.items.some((i) => i.href === "/solicitudes"));
  // Contador de solicitudes de producto pendientes: solo para quien ve esa pantalla.
  const pendientes = usarSolicitudesPendientes(veSolicitudes, seleccion?.sucursalId);

  // Secciones abiertas: se recuerda lo que el usuario abrió o cerró; la de la página actual
  // siempre se abre sola al entrar a ella.
  const [abiertos, setAbiertos] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try { setAbiertos(JSON.parse(localStorage.getItem(CLAVE_GRUPOS) ?? "{}")); } catch { /* sin almacenamiento */ }
  }, []);
  const grupoActual = grupos.find((g) => g.items.some((i) => activa(pathname, i.href)))?.id;
  useEffect(() => {
    if (grupoActual) setAbiertos((a) => (a[grupoActual] ? a : { ...a, [grupoActual]: true }));
  }, [grupoActual]);
  function alternarGrupo(id: string) {
    setAbiertos((a) => {
      const nuevo = { ...a, [id]: !a[id] };
      try { localStorage.setItem(CLAVE_GRUPOS, JSON.stringify(nuevo)); } catch { /* sin almacenamiento */ }
      return nuevo;
    });
  }

  // Buscador de opciones: Ctrl+K (o "/") lo enfoca desde cualquier pantalla.
  const [busqueda, setBusqueda] = useState("");
  const [marcado, setMarcado] = useState(0);
  const campoBusqueda = useRef<HTMLInputElement>(null);
  const opciones = useMemo(() => [
    { ...INICIO, seccion: "Inicio" },
    ...grupos.flatMap((g) => g.items.map((i) => ({ ...i, seccion: g.titulo }))),
    ...ATAJOS.filter(permitido),
  ], // eslint-disable-next-line react-hooks/exhaustive-deps
  [grupos]);
  const resultados = useMemo(() => buscarOpciones(opciones, busqueda), [opciones, busqueda]);
  useEffect(() => setMarcado(0), [busqueda]);
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const enCampo = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? "");
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !enCampo)) {
        e.preventDefault();
        if (colapsado) onAlternarColapso?.();
        setTimeout(() => campoBusqueda.current?.focus(), colapsado ? 220 : 0);
      }
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [colapsado, onAlternarColapso]);
  function ir(href: string) {
    const [ruta, consulta] = href.split("?");
    const vista = new URLSearchParams(consulta ?? "").get("vista");
    router.push(href);
    if (vista && pathname === ruta) window.dispatchEvent(new CustomEvent(EVENTO_VISTA, { detail: vista }));
    setBusqueda("");
    campoBusqueda.current?.blur();
    onCerrar();
  }

  const salir = () => { logout(); router.replace("/login"); };
  const nombre = contexto?.usuario.nombre ?? "";
  const iniciales = nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";

  const enlace = (item: ItemMenu, anidado: boolean) => {
    const esActiva = activa(pathname, item.href);
    return (
      <Link key={item.href} href={item.href} onClick={onCerrar} title={colapsado ? item.label : undefined}
        className="h421-sb-item" data-activo={esActiva} data-anidado={anidado} aria-current={esActiva ? "page" : undefined}>
        <IconoMenu nombre={item.icono} tamano={18} />
        <span className="h421-sb-texto" style={{ flex: 1 }}>{item.label}</span>
        {item.href === "/solicitudes" && pendientes > 0 && (
          <span className="h421-sb-badge" aria-label={`${pendientes} solicitudes pendientes`}>{pendientes}</span>
        )}
      </Link>
    );
  };

  return (
    <aside className="h421-sidebar" data-abierto={abierto} data-colapsado={colapsado}>
      {navidad && <Foquitos cuantos={colapsado ? 3 : 9} />}
      <div className="h421-sb-cabecera">
        <div className="h421-sb-texto">
          <LogoHangar alto={24} gorro={navidad} />
          <div className="h421-sb-subtitulo">ERP corporativo</div>
        </div>
        {onAlternarColapso && (
          <button className="h421-sb-colapsar" onClick={onAlternarColapso}
            aria-label={colapsado ? "Abrir menú" : "Retraer menú"} title={colapsado ? "Abrir menú" : "Retraer menú (pantalla completa)"}>
            {colapsado ? "»" : "«"}
          </button>
        )}
      </div>

      {colapsado ? (
        <button className="h421-sb-buscar-icono" title="Buscar opción (Ctrl+K)" aria-label="Buscar opción"
          onClick={() => { onAlternarColapso?.(); setTimeout(() => campoBusqueda.current?.focus(), 220); }}>
          <IconoMenu nombre="buscar" tamano={18} />
        </button>
      ) : (
        <div className="h421-sb-buscar">
          <IconoMenu nombre="buscar" tamano={16} />
          <input ref={campoBusqueda} value={busqueda} placeholder="Buscar opción…" aria-label="Buscar opción del menú"
            onChange={(e) => setBusqueda(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setMarcado((m) => Math.min(m + 1, resultados.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setMarcado((m) => Math.max(m - 1, 0)); }
              else if (e.key === "Enter" && resultados[marcado]) { e.preventDefault(); ir(resultados[marcado].href); }
              else if (e.key === "Escape") { setBusqueda(""); e.currentTarget.blur(); }
            }} />
          {busqueda ? (
            <button className="h421-sb-buscar-limpiar" onClick={() => setBusqueda("")} aria-label="Borrar búsqueda">×</button>
          ) : (
            <kbd className="h421-sb-buscar-atajo">Ctrl K</kbd>
          )}
        </div>
      )}

      {busqueda.trim() && !colapsado ? (
        <nav className="h421-sb-nav" aria-label="Resultados de la búsqueda">
          {resultados.length === 0 ? (
            <div className="h421-sb-sin-resultados">Sin resultados para “{busqueda.trim()}”</div>
          ) : resultados.map((r, i) => (
            <button key={r.href} className="h421-sb-item h421-sb-resultado" data-marcado={i === marcado}
              onMouseEnter={() => setMarcado(i)} onClick={() => ir(r.href)}>
              <IconoMenu nombre={r.icono} tamano={18} />
              <span style={{ flex: 1, textAlign: "left" }}>
                {r.label}
                <span className="h421-sb-resultado-seccion">{r.seccion}</span>
              </span>
              {i === marcado && <span className="h421-sb-resultado-enter" aria-hidden>↵</span>}
            </button>
          ))}
        </nav>
      ) : (
      <nav className="h421-sb-nav" aria-label="Menú principal">
        {enlace(INICIO, false)}

        {grupos.map((g) => {
          const estaAbierto = colapsado || !!abiertos[g.id];
          const conPendientes = g.items.some((i) => i.href === "/solicitudes") && pendientes > 0;
          return (
            <div key={g.id} className="h421-sb-grupo" data-abierto={estaAbierto}>
              {colapsado ? (
                <div className="h421-sb-separador" aria-hidden="true" />
              ) : (
                <button className="h421-sb-titulo" onClick={() => alternarGrupo(g.id)} aria-expanded={estaAbierto} aria-controls={`menu-${g.id}`}
                  data-actual={g.id === grupoActual}>
                  <IconoMenu nombre={g.icono} tamano={16} />
                  <span style={{ flex: 1, textAlign: "left" }}>{g.titulo}</span>
                  {!estaAbierto && conPendientes && <span className="h421-sb-punto" aria-label="Hay solicitudes pendientes" />}
                  <span className="h421-sb-chevron"><IconoMenu nombre="chevron" tamano={16} /></span>
                </button>
              )}
              <div id={`menu-${g.id}`} className="h421-sb-items" role="group" aria-label={g.titulo}>
                <div className="h421-sb-items-interior">{g.items.map((i) => enlace(i, !colapsado))}</div>
              </div>
            </div>
          );
        })}
        {navidad && !colapsado && <PinoNavidad />}
      </nav>
      )}

      <div className="h421-sb-pie">
        <div className="h421-sb-usuario">
          <div className="h421-sb-avatar" title={colapsado ? nombre : undefined}>{iniciales}</div>
          <div className="h421-sb-texto" style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nombre}</div>
            <div style={{ fontSize: 11, opacity: 0.6 }}>{rol ? NOMBRE_ROL[rol] ?? rol : ""}</div>
          </div>
          <button className="h421-sb-icono-boton h421-sb-texto" onClick={salir} title="Cerrar sesión" aria-label="Cerrar sesión">
            <IconoMenu nombre="salir" tamano={18} />
          </button>
        </div>
        {colapsado && (
          <button className="h421-sb-icono-boton h421-sb-solo-colapsado" onClick={salir} title="Cerrar sesión" aria-label="Cerrar sesión">
            <IconoMenu nombre="salir" tamano={18} />
          </button>
        )}
        <div className="h421-sb-version h421-sb-texto">
          <span>v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0"}</span>
          {/* El ERP es web: "Actualizar versión" recarga sin caché para tomar la última publicada. */}
          <button onClick={() => window.location.reload()} title="Cargar la versión más reciente del ERP">
            <IconoMenu nombre="actualizar" tamano={12} /> Actualizar versión
          </button>
        </div>
        <div className="h421-sb-texto h421-sb-firma">Desarrollado por SoftGala</div>
      </div>
    </aside>
  );
}
