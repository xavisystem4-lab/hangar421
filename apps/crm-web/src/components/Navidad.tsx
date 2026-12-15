"use client";

import { useEffect, useState } from "react";

/**
 * Temporada navideña del ERP (Galaviz, 15/12): nieve suave, foquitos, gorro en el logo y saludo.
 * Se enciende sola del 1 de diciembre al 6 de enero (Reyes) y cada quien la puede apagar con el
 * botón 🎄 de la cabecera (se recuerda en este navegador). Fuera de temporada no aparece nada.
 */

const CLAVE = "h421-navidad";
const EVENTO = "h421-navidad-cambio";

/** Del 1 de diciembre al 6 de enero, en la hora local del navegador. */
export function esTemporadaNavidad(fecha = new Date()): boolean {
  const mes = fecha.getMonth();
  return mes === 11 || (mes === 0 && fecha.getDate() <= 6);
}

/** ¿Se muestran los adornos? Temporada + que el usuario no los haya apagado. */
export function useNavidad(): [boolean, (v: boolean) => void, boolean] {
  const temporada = esTemporadaNavidad();
  const [activa, setActiva] = useState(false);
  useEffect(() => {
    const leer = () => {
      let apagada = false;
      try { apagada = localStorage.getItem(CLAVE) === "0"; } catch { /* sin almacenamiento */ }
      setActiva(temporada && !apagada);
    };
    leer();
    window.addEventListener(EVENTO, leer);
    return () => window.removeEventListener(EVENTO, leer);
  }, [temporada]);
  const cambiar = (v: boolean) => {
    try { localStorage.setItem(CLAVE, v ? "1" : "0"); } catch { /* sin almacenamiento */ }
    window.dispatchEvent(new Event(EVENTO));
  };
  return [activa, cambiar, temporada];
}

/** Atributo en <html> para que el CSS de temporada aplique en toda la app. */
export function AplicarNavidad() {
  const [activa] = useNavidad();
  useEffect(() => {
    document.documentElement.toggleAttribute("data-navidad", activa);
    return () => document.documentElement.removeAttribute("data-navidad");
  }, [activa]);
  if (!activa) return null;
  return (
    <div className="h421-nav-nieve" aria-hidden="true">
      {COPOS.map((c, i) => (
        <span key={i} style={{ left: `${c.left}%`, width: c.size, height: c.size, opacity: c.op, animationDuration: `${c.dur}s`, animationDelay: `${c.delay}s` }} />
      ))}
    </div>
  );
}

/** Pocos copos y lentos: decoran sin estorbar la lectura de tablas. Deterministas (sin random) para que el render del servidor y el del navegador coincidan. */
const COPOS = Array.from({ length: 22 }, (_, i) => ({
  left: (i * 41 + 7) % 100,
  size: 3 + ((i * 5) % 4),
  dur: 14 + ((i * 11) % 12),
  delay: -((i * 17) % 26),
  op: 0.25 + ((i * 3) % 5) * 0.08,
}));

export const FOCOS = ["#ff4d5e", "#ffd166", "#06d6a0", "#4cc9f0"];

/** Serie de foquitos que se encienden y apagan (cabecera del menú lateral). */
export function Foquitos({ cuantos = 9 }: { cuantos?: number }) {
  return (
    <div className="h421-nav-focos" aria-hidden="true">
      {Array.from({ length: cuantos }, (_, i) => {
        const color = FOCOS[i % FOCOS.length];
        return <i key={i} style={{ background: color, color, animationDelay: `${(i % 4) * 0.45}s` }} />;
      })}
    </div>
  );
}

/** Píldora de la cabecera: saludo + encender/apagar los adornos. Fuera de temporada no se ve. */
export function BotonNavidad() {
  const [activa, cambiar, temporada] = useNavidad();
  if (!temporada) return null;
  return (
    <button
      onClick={() => cambiar(!activa)}
      className="h421-nav-boton"
      data-activa={activa}
      title={activa ? "Quitar los adornos navideños" : "Poner los adornos navideños"}
    >
      <span aria-hidden>🎄</span>
      <span>{activa ? "Felices fiestas" : "Adornos apagados"}</span>
    </button>
  );
}

/** Saludo de temporada arriba del Dashboard. */
export function BannerNavidad({ nombre }: { nombre?: string }) {
  const [activa] = useNavidad();
  if (!activa) return null;
  const anio = new Date().getMonth() === 0 ? new Date().getFullYear() : new Date().getFullYear() + 1;
  return (
    <div className="h421-nav-banner">
      <Foquitos cuantos={16} />
      <div className="h421-nav-banner-texto">
        <div className="h421-nav-banner-titulo">🎄 ¡Felices fiestas{nombre ? `, ${nombre}` : ""}!</div>
        <div className="h421-nav-banner-sub">Todo el equipo de HANGAR 421 les desea una feliz Navidad y un próspero {anio}.</div>
      </div>
      <div className="h421-nav-banner-adorno" aria-hidden="true">
        <span>🎁</span><span>☕</span><span>⭐</span>
      </div>
    </div>
  );
}
