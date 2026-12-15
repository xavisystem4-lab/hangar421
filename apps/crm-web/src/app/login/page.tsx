"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuthCrm } from "@/lib/authClient";

/**
 * Login del ERP. En computadora: foto del restaurante a la izquierda y el acceso a la derecha.
 * En celular: solo el acceso, vertical, sobre el fondo de marca (estilos en globals.css,
 * .h421-login*). Los colores son fijos a propósito: un login de marca no sigue el modo oscuro
 * del usuario, igual que pos-desktop/Login.tsx.
 */
export default function LoginPage() {
  const router = useRouter();
  const { login, error } = useAuthCrm();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [cargando, setCargando] = useState(false);
  const [verPassword, setVerPassword] = useState(false);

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
    <div className="h421-login">
      <section className="h421-login-foto" aria-hidden="true">
        <div className="h421-login-foto-texto">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-light.png" alt="" style={{ height: 34, width: "auto" }} />
          <p>Ventas, inventario y cortes de todas tus sucursales, en un solo lugar.</p>
        </div>
      </section>

      <section className="h421-login-panel">
        <form onSubmit={entrar} className="h421-login-form">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="HANGAR 421" className="h421-login-logo" />
          <h1>Bienvenido</h1>
          <p className="h421-login-sub">Entra al ERP corporativo</p>

          <label htmlFor="usuario">Correo o usuario</label>
          {/* Sin autocorrección ni mayúscula automática: el teclado del celular convertía "galaviz"
              en "Galaviz" y el acceso fallaba. fontSize 16 (en CSS) impide que iOS haga zoom. */}
          <input
            id="usuario"
            placeholder="tu@correo.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="username"
            inputMode="email"
            required
          />

          <label htmlFor="contrasena">Contraseña</label>
          <div className="h421-login-pass">
            <input
              id="contrasena"
              placeholder="••••••••"
              type={verPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="current-password"
              required
            />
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
            <span>v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0"} · Desarrollado por SoftGala</span>
            <button type="button" onClick={() => window.location.reload()}>Actualizar versión</button>
          </div>
        </form>
      </section>
    </div>
  );
}
