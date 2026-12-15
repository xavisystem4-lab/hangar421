"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";

/** ¿La sesión es del súper usuario (SoftGala)? Se pregunta una vez por carga de página. */
let pendiente: Promise<boolean> | null = null;

export function useSuperusuario(activo = true): boolean | null {
  const [es, setEs] = useState<boolean | null>(null);
  useEffect(() => {
    if (!activo) return;
    pendiente ??= apiFetch<{ superusuario: boolean }>("/auth/superusuario").then((r) => !!r.superusuario).catch(() => false);
    let vivo = true;
    pendiente.then((v) => { if (vivo) setEs(v); });
    return () => { vivo = false; };
  }, [activo]);
  return es;
}
