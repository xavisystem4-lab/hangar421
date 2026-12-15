"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuthCrm } from "@/lib/authClient";
import { LogoHangar } from "@/components/LogoHangar";
import { esTemporadaNavidad } from "@/components/Navidad";

/**
 * Login del ERP: foto del café de fondo (desenfocada) y una tarjeta de cristal con la marca a la
 * izquierda y el acceso a la derecha; en celular la tarjeta se apila en vertical. Estilos en
 * globals.css (.h421-login*). Colores fijos: un login de marca no sigue el modo oscuro.
 *
 * Dos temas: "navidad" (nieve, foquitos y gorro en el logo) y "sobrio" (solo el gorro en el
 * logo). Para revisarlos: /login?tema=navidad o /login?tema=sobrio.
 */
type Tema = "navidad" | "sobrio";
/** En temporada (1 dic – 6 ene) sale la navideña; fuera de temporada, la sobria sin gorro. */
const TEMA_POR_OMISION: Tema = esTemporadaNavidad() ? "navidad" : "sobrio";

/** Copos con valores fijos (no Math.random): el HTML del servidor y del navegador coinciden. */
const COPOS = Array.from({ length: 46 }, (_, i) => ({
  left: (i * 37) % 100,
  size: 3 + ((i * 7) % 5),
  dur: 9 + ((i * 13) % 11),
  delay: -((i * 17) % 20),
  drift: ((i % 2 === 0 ? 1 : -1) * (10 + ((i * 11) % 30))),
  op: 0.35 + ((i * 3) % 6) / 10,
}));
const FOCOS = ["#ff4d4d", "#ffd166", "#06d6a0", "#4cc9f0", "#ff4d4d", "#ffd166", "#06d6a0", "#4cc9f0", "#ff4d4d", "#ffd166", "#06d6a0", "#4cc9f0", "#ff4d4d", "#ffd166"];

export default function LoginPage() {
  const router = useRouter();
  const { login, error } = useAuthCrm();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [cargando, setCargando] = useState(false);
  const [verPassword, setVerPassword] = useState(false);
  const [tema, setTema] = useState<Tema>(TEMA_POR_OMISION);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tema");
    if (t === "navidad" || t === "sobrio") setTema(t);
  }, []);
  const navidad = tema === "navidad";

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setCargando(true);
    try {
      await login(email.trim(), password);
      router.replace("/dashboard");
    } catch {
      // el error se refleja desde el store
    } finally {
      setCargando(false);
    }
  }

  return (
    <div className="h421-login" data-tema={tema}>
      <div className="h421-login-fondo" aria-hidden="true" />
      <div className="h421-login-aurora" aria-hidden="true" />
      {navidad && (
        <div className="h421-login-nieve" aria-hidden="true">
          {COPOS.map((c, i) => (
            <span key={i} style={{
              left: `${c.left}%`, width: c.size, height: c.size, opacity: c.op,
              animationDuration: `${c.dur}s`, animationDelay: `${c.delay}s`,
              ["--deriva" as string]: `${c.drift}px`,
            }} />
          ))}
        </div>
      )}

      <main className="h421-login-tarjeta">
        {navidad && (
          <div className="h421-login-focos" aria-hidden="true">
            {FOCOS.map((color, i) => <i key={i} style={{ background: color, color, animationDelay: `${(i % 4) * 0.45}s` }} />)}
          </div>
        )}

        <section className="h421-login-marca">
          <div className="h421-login-logo-anillo">
            <LogoHangar alto={58} gorro={esTemporadaNavidad()} />
          </div>
          {navidad && <span className="h421-login-chip">✨ Felices fiestas</span>}
          <p className="h421-login-lema">Ventas, inventario y cortes de todas tus sucursales, en tiempo real.</p>
          <p className="h421-login-firma">HANGAR 421 ERP · Desarrollado por <b>SoftGala</b></p>
        </section>

        <form onSubmit={entrar} className="h421-login-form">
          <h1>Iniciar sesión</h1>
          <p className="h421-login-sub">Bienvenido de vuelta</p>

          <label htmlFor="usuario">Correo o usuario</label>
          {/* Sin autocorrección ni mayúscula automática: el teclado del celular convertía "galaviz"
              en "Galaviz" y el acceso fallaba. fontSize 16 (en CSS) impide que iOS haga zoom. */}
          <input id="usuario" placeholder="usuario@correo.com" value={email} onChange={(e) => setEmail(e.target.value)}
            autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" inputMode="email" required />

          <label htmlFor="contrasena">Contraseña</label>
          <div className="h421-login-pass">
            <input id="contrasena" placeholder="••••••••" type={verPassword ? "text" : "password"} value={password}
              onChange={(e) => setPassword(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false}
              autoComplete="current-password" required />
            <button type="button" onClick={() => setVerPassword((v) => !v)} aria-label={verPassword ? "Ocultar contraseña" : "Mostrar contraseña"}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                <circle cx="12" cy="12" r="3" />
                {verPassword && <path d="M3 3l18 18" />}
              </svg>
            </button>
          </div>

          {error && <p className="h421-login-error" role="alert">{error}</p>}

          <button type="submit" disabled={cargando} className="h421-login-entrar">
            {cargando ? "Ingresando…" : "Entrar"}
          </button>

          <div className="h421-login-pie">
            <span>v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0"}</span>
            <button type="button" onClick={() => window.location.reload()}>↻ Actualizar versión</button>
          </div>
        </form>
      </main>
    </div>
  );
}
