"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuthCrm } from "@/lib/authClient";
import { useThemeStore } from "@/store/themeStore";
import { Sidebar } from "@/components/Sidebar";
import { ChipSucursalActiva, SelectorSucursal } from "@/components/SelectorSucursal";
import { BotonTema } from "@/components/BotonTema";
import { AplicarNavidad, BannerNavidad, BotonNavidad } from "@/components/Navidad";
import { TheHang } from "@/components/TheHang";
import { useSucursalActiva } from "@/store/sucursalActiva";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { contexto, cargando, inicializar } = useAuthCrm();
  const inicializarTema = useThemeStore((s) => s.inicializar);
  // Solo tiene efecto en celular/tablet (≤860px, ver globals.css .h421-sidebar) — en escritorio
  // el menú siempre se ve fijo sin importar este estado. Arranca cerrado (no "recuerda" haber
  // quedado abierto de una sesión anterior): un cajón que aparece abierto solo tapando toda la
  // pantalla al entrar sería peor experiencia que partir siempre cerrado.
  const [menuAbierto, setMenuAbierto] = useState(false);
  // Escritorio: menú retraído (solo íconos). Se recuerda la elección; en Reportes se retrae solo
  // para que las tablas y gráficas usen toda la pantalla, y se puede volver a abrir con ».
  const [colapsadoPreferido, setColapsadoPreferido] = useState(false);
  const [colapsadoEnReportes, setColapsadoEnReportes] = useState(true);
  const enReportes = pathname?.startsWith("/reportes") ?? false;
  const colapsado = enReportes ? colapsadoEnReportes : colapsadoPreferido;
  useEffect(() => {
    try { setColapsadoPreferido(localStorage.getItem("h421-menu-colapsado") === "1"); } catch { /* sin almacenamiento */ }
  }, []);
  function alternarColapso() {
    if (enReportes) { setColapsadoEnReportes((c) => !c); return; }
    setColapsadoPreferido((c) => {
      try { localStorage.setItem("h421-menu-colapsado", c ? "0" : "1"); } catch { /* sin almacenamiento */ }
      return !c;
    });
  }
  // Las gráficas se miden al cambiar el tamaño de la ventana: al abrir o retraer el menú se les
  // avisa cuando termina la animación, para que se acomoden al nuevo ancho.
  useEffect(() => {
    const t = setTimeout(() => window.dispatchEvent(new Event("resize")), 240);
    return () => clearTimeout(t);
  }, [colapsado]);
  const { seleccion, cargar: cargarSucursal } = useSucursalActiva();
  // Distinto de "no hay selección": esto es el usuario pidiendo cambiarla desde la cabecera,
  // con una ya elegida. Ese diálogo sí se puede cerrar sin elegir.
  const [cambiandoSucursal, setCambiandoSucursal] = useState(false);

  useEffect(() => {
    inicializar();
    cargarSucursal();
  }, [inicializar, cargarSucursal]);

  useEffect(() => {
    inicializarTema();
  }, [inicializarTema]);

  useEffect(() => {
    if (!cargando && !contexto) router.replace("/login");
  }, [cargando, contexto, router]);

  // Cambiar de página (ej. desde otra pestaña, o al tocar "atrás") también cierra el cajón.
  useEffect(() => {
    setMenuAbierto(false);
  }, [pathname]);

  if (cargando || !contexto) return null;

  return (
    <div style={{ display: "flex", minHeight: "100vh" }}>
      <AplicarNavidad />
      <button
        className="h421-menu-hamburguesa"
        onClick={() => setMenuAbierto((a) => !a)}
        aria-label="Abrir menú"
      >
        ☰
      </button>
      <div className="h421-sidebar-fondo" data-abierto={menuAbierto} onClick={() => setMenuAbierto(false)} />
      <Sidebar abierto={menuAbierto} onCerrar={() => setMenuAbierto(false)} colapsado={colapsado} onAlternarColapso={alternarColapso} />
      <main className="h421-main" style={{ flex: 1, minWidth: 0, padding: 28, overflowY: "auto" }}>
        {/* Sucursal activa siempre visible: el error caro en un ERP multisucursal es mirar los
            datos de una creyendo que son de otra. */}
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 18 }}>
          <BotonNavidad />
          <ChipSucursalActiva onCambiar={() => setCambiandoSucursal(true)} />
          <BotonTema />
        </div>
        {pathname?.startsWith("/dashboard") && <BannerNavidad nombre={contexto.usuario.nombre?.split(" ")[0]} />}
        {/* Sin sucursal elegida no se renderiza ninguna página: así ninguna puede consultar con
            un contexto a medias ni enseñar datos antes de que el usuario decida cuáles. */}
        {seleccion ? children : null}
      </main>

      {seleccion && <TheHang />}

      {(!seleccion || cambiandoSucursal) && (
        <SelectorSucursal onCerrar={seleccion ? () => setCambiandoSucursal(false) : undefined} />
      )}
    </div>
  );
}
