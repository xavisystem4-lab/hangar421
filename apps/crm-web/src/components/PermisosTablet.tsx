"use client";

import { useEffect, useMemo, useState } from "react";
import { GRUPOS_PERMISOS, esRolAdmin, normalizarPermisosTerminal, permisosEfectivos } from "@hangar421/shared";
import { apiFetch } from "@/lib/api";

/**
 * ¿Qué puede hacer en la tablet? (Galaviz, 15/12): las mismas casillas de Admin → Usuarios de la
 * tablet, pero administradas desde el ERP. Se guardan por sucursal en permisosJson.terminal y las
 * tablets las bajan en su siguiente sincronización; lo del ERP manda sobre lo de la tablet.
 */
export function PermisosTablet({ usuarioId, sucursalId, rol, permisosJson, onGuardado }: {
  usuarioId: string;
  sucursalId: string;
  rol: string;
  permisosJson: unknown;
  onGuardado: (permisosJson: Record<string, unknown>) => void;
}) {
  const guardados = useMemo(() => {
    const json = permisosJson && typeof permisosJson === "object" && !Array.isArray(permisosJson) ? (permisosJson as Record<string, unknown>) : {};
    if (!("terminal" in json)) return undefined;
    try { return normalizarPermisosTerminal(json.terminal); } catch { return null; }
  }, [permisosJson]);
  const personalizado = Array.isArray(guardados);
  const admin = esRolAdmin(rol);

  const [marcados, setMarcados] = useState<Set<string>>(() => new Set(permisosEfectivos(rol, guardados ?? null)));
  const [estado, setEstado] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { setMarcados(new Set(permisosEfectivos(rol, guardados ?? null))); setEstado(null); }, [rol, guardados, usuarioId, sucursalId]);

  const deRol = useMemo(() => new Set(permisosEfectivos(rol, null)), [rol]);
  const iguales = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));
  const actuales = useMemo(() => new Set(permisosEfectivos(rol, guardados ?? null)), [rol, guardados]);
  const hayCambios = !iguales(marcados, actuales);
  const total = GRUPOS_PERMISOS.reduce((n, g) => n + g.permisos.length, 0);

  async function guardar(valor: string[] | null) {
    setGuardando(true);
    setEstado(null);
    try {
      await apiFetch(`/usuarios/${usuarioId}/sucursales/${sucursalId}`, { method: "PATCH", body: JSON.stringify({ permisosTerminal: valor }) });
      const json = permisosJson && typeof permisosJson === "object" && !Array.isArray(permisosJson) ? (permisosJson as Record<string, unknown>) : {};
      onGuardado({ ...json, terminal: valor });
      setEstado({ tipo: "ok", texto: "Guardado. Las tablets lo aplican en su siguiente sincronización (unos minutos)." });
    } catch (e: any) {
      setEstado({ tipo: "error", texto: e?.message ?? "No se pudo guardar." });
    } finally {
      setGuardando(false);
    }
  }

  const alternar = (clave: string) => setMarcados((m) => {
    const n = new Set(m);
    if (n.has(clave)) n.delete(clave); else n.add(clave);
    return n;
  });

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0, flex: 1 }}>📱 ¿Qué puede hacer en la tablet?</h3>
        {!admin && (
          <span className="h421-permisos-pildora" data-personalizado={personalizado}>
            {personalizado ? "Personalizado" : "Los de su rol"} · {marcados.size} de {total}
          </span>
        )}
      </div>

      {admin ? (
        <p style={{ fontSize: 13, color: "var(--h421-gray-400)", marginBottom: 0 }}>
          Un administrador puede hacer todo en la tablet, incluida la gestión de usuarios. Para limitarlo, cámbiale el rol arriba.
        </p>
      ) : (
        <>
          <p style={{ fontSize: 12.5, color: "var(--h421-gray-400)", margin: "6px 0 10px" }}>
            Marca lo que esta persona puede operar en la tablet de esta sucursal. Cancelar y dar cortesías siempre piden además el PIN de un supervisor.
          </p>
          <div className="h421-permisos-grupos">
            {GRUPOS_PERMISOS.map((g) => (
              <div key={g.titulo} className="h421-permisos-grupo">
                <div className="h421-permisos-titulo">{g.titulo}</div>
                {g.permisos.map((p) => (
                  <label key={p.clave} className="h421-permisos-item" data-marcado={marcados.has(p.clave)}>
                    <input type="checkbox" checked={marcados.has(p.clave)} onChange={() => alternar(p.clave)} />
                    <span>
                      {p.etiqueta}
                      {p.ayuda && <small>{p.ayuda}</small>}
                    </span>
                    {!deRol.has(p.clave) && marcados.has(p.clave) && <em title="Su rol no lo trae por omisión">extra</em>}
                  </label>
                ))}
              </div>
            ))}
          </div>
          {estado && <p style={{ fontSize: 13, fontWeight: 700, margin: "10px 0 0", color: estado.tipo === "ok" ? "var(--h421-green)" : "var(--h421-red-texto)" }}>{estado.texto}</p>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end", marginTop: 12 }}>
            {personalizado && (
              <button onClick={() => guardar(null)} disabled={guardando}
                style={{ background: "var(--h421-gray-50)", border: "1px solid var(--h421-gray-200)", padding: "8px 14px", fontSize: 13 }}>
                Volver a los de su rol
              </button>
            )}
            <button onClick={() => guardar([...marcados])} disabled={guardando || (!hayCambios && personalizado)}
              style={{ background: "var(--h421-green)", color: "#fff", padding: "8px 16px", fontSize: 13, fontWeight: 700, opacity: guardando || (!hayCambios && personalizado) ? 0.6 : 1 }}>
              {guardando ? "Guardando…" : "Guardar permisos"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
