"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { esEco, esVozDeLaPersona, pideContinuar } from "@hangar421/shared";
import { usePathname, useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { useAuthCrm } from "@/lib/authClient";
import { useSucursalActiva } from "@/store/sucursalActiva";
import { EVENTO_VISTA } from "@/lib/buscadorMenu";
import { TablaTheHang } from "@/components/TablaTheHang";
import { ACEPTA, PESO_MAXIMO, pesoAdjuntos, prepararAdjunto, type AdjuntoListo } from "@/lib/adjuntosTheHang";

/**
 * The Hang (Galaviz, 15/12): la mascota-agente del ERP. Se asoma por la orilla derecha, saluda y
 * se vuelve a esconder; con la pestaña "Consultar" abre el chat, donde se le pregunta en lenguaje
 * natural ("ventas del latte del 1 al 15 de diciembre"), se le adjuntan fotos, videos, PDF o
 * Excel, y se le puede hablar con el micrófono (dictado del navegador).
 */

interface Tabla { titulo: string; columnas: string[]; filas: (string | number)[][]; mas?: number }
interface Mensaje {
  rol: "usuario" | "the-hang";
  texto: string;
  adjuntos?: AdjuntoListo[];
  acciones?: { etiqueta: string; href: string }[];
  tablas?: Tabla[];
  error?: boolean;
}

const ROLES = ["ADMIN_CORPORATIVO", "ADMIN_SUCURSAL", "SUPERVISOR"];
const SUGERENCIAS = [
  "¿Cuánto vendimos hoy?",
  "Consumo de tipo de leche por mes",
  "Productos más vendidos de la semana",
  "¿Qué insumos están por debajo del mínimo?",
];
const VOZ_IDIOMA = "es-MX";
const CLAVE_MODO_VOZ = "h421-hang-voz";
/** Lo primero que dice en modo conversación mientras busca la respuesta. */
const ACUSES = ["¡Claro! Enseguida, deja lo busco.", "¡Va! Dame un segundito y lo checo.", "¡Sale! Déjame buscarlo.", "¡Órale! Ahorita te lo traigo."];

/** Voz masculina en español. Las "Natural/Online" de Edge (Jorge, Gerardo…) son las más humanas
 *  y pesan más que el nombre: una voz natural suena mejor que una robótica de hombre. */
function elegirVoz(): SpeechSynthesisVoice | null {
  const voces = window.speechSynthesis?.getVoices() ?? [];
  const es = voces.filter((v) => v.lang.toLowerCase().startsWith("es"));
  const hombre = /jorge|ra[uú]l|pablo|[aá]lvaro|diego|gerardo|enrique|carlos|juan|tom[aá]s|dar[ií]o|alonso|liberto|arnau|andr[eé]s|male|hombre/i;
  const puntaje = (v: SpeechSynthesisVoice) =>
    (hombre.test(v.name) ? 10 : 0) + (/natural|online|neural/i.test(v.name) ? 12 : 0) + (v.localService ? 0 : 2) + (v.lang === "es-MX" ? 3 : v.lang === "es-US" ? 2 : 0) - (/female|mujer|helena|sabina|paulina|monica|m[oó]nica|laura|elvira|dalia/i.test(v.name) ? 20 : 0);
  return es.sort((a, b) => puntaje(b) - puntaje(a))[0] ?? null;
}


/** **negritas**, listas con "-" y saltos de línea, sin HTML del modelo. */
function Formato({ texto }: { texto: string }) {
  const lineas = texto.split("\n");
  const enLinea = (l: string) => l.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>));
  return (
    <>
      {lineas.map((l, i) => {
        const vineta = /^\s*[-•*]\s+/.test(l);
        if (!l.trim()) return <div key={i} style={{ height: 6 }} />;
        return <div key={i} className={vineta ? "h421-hang-vineta" : undefined}>{enLinea(vineta ? l.replace(/^\s*[-•*]\s+/, "") : l)}</div>;
      })}
    </>
  );
}

export function TheHang() {
  const { contexto } = useAuthCrm();
  const { seleccion } = useSucursalActiva();
  const router = useRouter();
  const pathname = usePathname();
  const [abierto, setAbierto] = useState(false);
  const [asomado, setAsomado] = useState(false);
  const [activo, setActivo] = useState<boolean | null>(null);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [adjuntos, setAdjuntos] = useState<AdjuntoListo[]>([]);
  const [preparando, setPreparando] = useState(false);
  const [pensando, setPensando] = useState(false);
  const [escuchando, setEscuchando] = useState(false);
  const [hablando, setHablando] = useState<number | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const listaRef = useRef<HTMLDivElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const archivoRef = useRef<HTMLInputElement>(null);
  const reconocimiento = useRef<any>(null);
  const textoAntesDeDictar = useRef("");
  const textoActual = useRef("");
  const [modoVoz, setModoVoz] = useState(false);
  const modoVozRef = useRef(false);
  const abiertoRef = useRef(false);
  const [guia, setGuia] = useState<{ x: number; y: number; visible: boolean; apunta: boolean }>({ x: 0, y: 0, visible: false, apunta: false });
  // Refs: el dictado y la voz terminan en callbacks viejos; siempre leen el estado al día.
  const mensajesRef = useRef<Mensaje[]>([]);
  const adjuntosRef = useRef<AdjuntoListo[]>([]);
  const ocupadoRef = useRef(false);
  // Lectura en curso y su "vigilante": el micrófono abierto mientras habla, para que se calle
  // en cuanto la persona le hable. tokenHabla invalida los avisos de lecturas canceladas.
  const tokenHabla = useRef(0);
  const lecturaRef = useRef<{ frases: string[]; actual: number; i: number; alTerminar?: () => void } | null>(null);
  const pendienteRef = useRef<{ frases: string[]; i: number; alTerminar?: () => void } | null>(null);
  const vigilanteRef = useRef<any>(null);
  useEffect(() => { mensajesRef.current = mensajes; }, [mensajes]);
  useEffect(() => { adjuntosRef.current = adjuntos; }, [adjuntos]);
  useEffect(() => { ocupadoRef.current = pensando || preparando; }, [pensando, preparando]);
  useEffect(() => { textoActual.current = texto; }, [texto]);
  useEffect(() => { modoVozRef.current = modoVoz; }, [modoVoz]);
  useEffect(() => { abiertoRef.current = abierto; }, [abierto]);
  useEffect(() => {
    try { setModoVoz(localStorage.getItem(CLAVE_MODO_VOZ) === "1"); } catch { /* sin almacenamiento */ }
    // Las voces del navegador cargan después del primer render.
    window.speechSynthesis?.getVoices();
  }, []);

  const permitido = !!contexto && ROLES.includes(String(contexto.rol));
  const nombre = contexto?.usuario.nombre?.split(" ")[0] ?? "";

  // Se asoma a saludar al entrar y luego cada par de minutos; se esconde solo.
  useEffect(() => {
    if (!permitido || abierto) { setAsomado(false); return; }
    let t1: ReturnType<typeof setTimeout>;
    const saludar = () => { setAsomado(true); t1 = setTimeout(() => setAsomado(false), 6000); };
    const t0 = setTimeout(saludar, 1500);
    const ciclo = setInterval(saludar, 150_000);
    return () => { clearTimeout(t0); clearTimeout(t1); clearInterval(ciclo); };
  }, [permitido, abierto]);

  useEffect(() => {
    if (!abierto || activo !== null) return;
    apiFetch<{ activo: boolean }>("/the-hang/estado").then((r) => setActivo(r.activo)).catch(() => setActivo(false));
  }, [abierto, activo]);

  useEffect(() => {
    if (abierto && mensajes.length === 0) {
      setMensajes([{ rol: "the-hang", texto: `¡Hola${nombre ? `, ${nombre}` : ""}! 👋 Soy **The Hang**, el asistente de HANGAR 421.\n¿En qué puedo apoyarte?` }]);
    }
    if (abierto) setTimeout(() => campoRef.current?.focus(), 350);
  }, [abierto, mensajes.length, nombre]);

  useEffect(() => {
    listaRef.current?.scrollTo({ top: listaRef.current.scrollHeight, behavior: "smooth" });
  }, [mensajes, pensando]);

  useEffect(() => () => { reconocimiento.current?.abort?.(); vigilanteRef.current?.abort?.(); window.speechSynthesis?.cancel(); }, []);

  if (!permitido) return null;

  async function agregarArchivos(archivos: FileList | File[]) {
    setPreparando(true);
    const nuevos: AdjuntoListo[] = [];
    const errores: string[] = [];
    for (const a of Array.from(archivos)) {
      try { nuevos.push(...(await prepararAdjunto(a))); } catch (e: any) { errores.push(e?.message ?? `No se pudo leer ${a.name}`); }
    }
    setAdjuntos((prev) => {
      const todos = [...prev, ...nuevos].slice(0, 8);
      if (pesoAdjuntos(todos) > PESO_MAXIMO) { errores.push("Los archivos pesan demasiado juntos; envíalos en partes."); return prev; }
      return todos;
    });
    if (errores.length) setMensajes((m) => [...m, { rol: "the-hang", texto: errores.join("\n"), error: true }]);
    setPreparando(false);
  }

  /** The Hang vuela al menú, apunta la opción con la mano y abre el reporte. */
  async function llevarA(href: string) {
    const ruta = href.split("?")[0];
    const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let destino = document.querySelector<HTMLElement>(`.h421-sidebar a.h421-sb-item[href="${ruta}"]`);
    if (destino && destino.getBoundingClientRect().height < 4) {
      destino = destino.closest(".h421-sb-grupo")?.querySelector<HTMLElement>(".h421-sb-titulo") ?? null;
    }
    const caja = destino?.getBoundingClientRect();
    const chat = document.querySelector(".h421-hang-chat")?.getBoundingClientRect();
    if (!caja || caja.width === 0 || !chat || window.innerWidth <= 860) { irA(href); return; }
    setGuia({ x: chat.left + 20, y: chat.top + 10, visible: true, apunta: false });
    await espera(60);
    setGuia({ x: caja.right + 10, y: caja.top + caja.height / 2 - 34, visible: true, apunta: true });
    await espera(800);
    destino!.classList.add("h421-hang-senalado");
    await espera(700);
    irA(href);
    await espera(500);
    destino!.classList.remove("h421-hang-senalado");
    const main = document.querySelector(".h421-main")?.getBoundingClientRect();
    if (main) setGuia({ x: main.left + main.width / 2 - 40, y: main.top + 90, visible: true, apunta: false });
    await espera(900);
    setGuia((g) => ({ ...g, x: chat.left + 20, y: chat.top + 10 }));
    await espera(650);
    setGuia((g) => ({ ...g, visible: false }));
  }

  function irA(href: string) {
    const [ruta, consulta] = href.split("?");
    const q = new URLSearchParams(consulta ?? "");
    router.push(href);
    if (pathname === ruta && q.get("vista")) {
      window.dispatchEvent(new CustomEvent(EVENTO_VISTA, { detail: { vista: q.get("vista"), desde: q.get("desde"), hasta: q.get("hasta") } }));
    }
  }

  async function enviar(pregunta = texto) {
    const limpio = pregunta.trim();
    const enviados = adjuntosRef.current;
    if ((!limpio && enviados.length === 0) || ocupadoRef.current) return;
    ocupadoRef.current = true;
    detenerDictado();
    const historial = mensajesRef.current.filter((m) => !m.error).slice(1).map((m) => ({
      rol: m.rol,
      texto: m.texto + (m.adjuntos?.length ? `\n[Adjuntó: ${m.adjuntos.map((a) => a.nombre).join(", ")}]` : ""),
    }));
    setMensajes((m) => [...m, { rol: "usuario", texto: limpio, adjuntos: enviados }]);
    setTexto("");
    textoActual.current = "";
    setAdjuntos([]);
    setPensando(true);
    if (modoVozRef.current) hablar(ACUSES[Math.floor(Math.random() * ACUSES.length)]);
    try {
      const r = await apiFetch<{ respuesta: string; acciones: { etiqueta: string; href: string }[]; tablas?: Tabla[] }>("/the-hang/preguntar", {
        method: "POST",
        body: JSON.stringify({
          mensaje: limpio,
          historial,
          sucursalId: seleccion?.sucursalId ?? null,
          adjuntos: enviados.map(({ vista: _v, ...a }) => a),
          modoVoz: modoVozRef.current,
        }),
      });
      setMensajes((m) => [...m, { rol: "the-hang", texto: r.respuesta, acciones: r.acciones, tablas: r.tablas }]);
      if (r.acciones?.[0]) void llevarA(r.acciones[0].href);
      if (modoVozRef.current) hablar(r.respuesta, -1, () => { if (modoVozRef.current && abiertoRef.current) escuchar(); }, true);
    } catch (e: any) {
      setMensajes((m) => [...m, { rol: "the-hang", texto: e?.message ?? "No pude responder. Intenta de nuevo.", error: true }]);
    } finally {
      setPensando(false);
    }
  }

  // ── Voz: dictado con el reconocimiento del navegador y lectura en voz alta ──
  function alternarDictado() {
    if (escuchando) { detenerDictado(); return; }
    escuchar();
  }
  function escuchar() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setMensajes((m) => [...m, { rol: "the-hang", texto: "Tu navegador no me deja escucharte. Ábreme en Google Chrome o Edge para hablarme 🎤.", error: true }]);
      return;
    }
    const rec = new SR();
    rec.lang = VOZ_IDIOMA;
    rec.interimResults = true;
    // En modo conversación se envía solo al terminar de hablar (una pausa); si no, dicta corrido.
    rec.continuous = !modoVozRef.current;
    textoAntesDeDictar.current = texto ? `${texto.trim()} ` : "";
    rec.onresult = (ev: any) => {
      let dicho = "";
      for (let i = 0; i < ev.results.length; i++) dicho += ev.results[i][0].transcript;
      setTexto(textoAntesDeDictar.current + dicho);
    };
    rec.onerror = (ev: any) => {
      if (ev.error === "not-allowed") setMensajes((m) => [...m, { rol: "the-hang", texto: "Necesito permiso para usar el micrófono. Actívalo en el candado de la barra de direcciones.", error: true }]);
      setEscuchando(false);
    };
    rec.onend = () => {
      setEscuchando(false);
      if (modoVozRef.current && textoActual.current.trim()) void enviar(textoActual.current);
    };
    reconocimiento.current = rec;
    rec.start();
    setEscuchando(true);
  }
  function detenerDictado() {
    reconocimiento.current?.stop?.();
    setEscuchando(false);
  }
  /**
   * Habla con voz de chavo joven (Galaviz, 15/12: "más natural, como adolescente, más fluido"):
   * tono un poco más agudo y ritmo ágil. Se parte por frases y se encolan: Chrome corta las
   * lecturas largas a los ~15 s y una frase a la vez suena más fluida. El acuse y la respuesta
   * se encolan uno tras otro.
   */
  function hablar(contenido: string, i = -1, alTerminar?: () => void, interrumpible = false) {
    const s = window.speechSynthesis;
    if (!s) { alTerminar?.(); return; }
    const token = ++tokenHabla.current;
    const limpio = contenido
      .replace(/\*\*/g, "")
      .replace(/^\s*[-•]\s+/gm, "")
      .replace(/\p{Extended_Pictographic}/gu, "")
      .replace(/\s*\n+\s*/g, ". ")
      .replace(/\.\s*\./g, ".")
      .trim();
    // Se corta solo donde termina una oración (signo + espacio): así "1.4 kg" o "$4,250.50" no
    // se parten a la mitad al leerlos.
    const frases = limpio.split(/(?<=[.!?…])\s+/).map((f) => f.trim()).filter(Boolean);
    if (frases.length === 0) frases.push(limpio);
    const voz = elegirVoz();
    const natural = !!voz && /natural|online|neural/i.test(voz.name);
    lecturaRef.current = { frases, actual: 0, i, alTerminar };
    frases.forEach((frase, k) => {
      const u = new SpeechSynthesisUtterance(frase);
      u.lang = voz?.lang ?? VOZ_IDIOMA;
      if (voz) u.voice = voz;
      // Voz juvenil: más aguda que la de fábrica; las naturales ya traen buena entonación y
      // aguantan menos ajuste sin sonar raras.
      u.pitch = natural ? 1.15 : 1.25;
      u.rate = natural ? 1.08 : 1.12;
      u.onstart = () => {
        if (token !== tokenHabla.current) return;
        if (lecturaRef.current) lecturaRef.current.actual = k;
        if (k === 0) setHablando(i);
      };
      if (k === frases.length - 1) u.onend = () => {
        if (token !== tokenHabla.current) return;
        setHablando(null);
        lecturaRef.current = null;
        detenerVigilante();
        // Pausa corta: Chrome no deja abrir otro reconocimiento mientras cierra el vigilante.
        if (alTerminar) setTimeout(alTerminar, 250);
      };
      s.speak(u);
    });
    if (interrumpible) vigilar(token, limpio);
  }

  /** Calla a The Hang y olvida lo que le faltaba decir. */
  function callar() {
    tokenHabla.current++;
    window.speechSynthesis?.cancel();
    lecturaRef.current = null;
    pendienteRef.current = null;
    detenerVigilante();
    setHablando(null);
  }
  function detenerVigilante() {
    const v = vigilanteRef.current;
    vigilanteRef.current = null;
    v?.abort?.();
  }
  /**
   * Micrófono abierto mientras habla. Lo que suene a su propia voz (eco de las bocinas) no
   * cuenta; en cuanto la persona dice algo, se calla y la escucha. Al terminar la frase: si pidió
   * "continúa" retoma desde la frase donde se quedó; si no, lo toma como pregunta nueva.
   */
  function vigilar(token: number, hablado: string) {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR || !modoVozRef.current) return;
    const rec = new SR();
    rec.lang = VOZ_IDIOMA;
    rec.interimResults = true;
    rec.continuous = true;
    let inicio = -1;
    let listo = false;
    const procesar = (dicho: string) => {
      if (listo) return;
      listo = true;
      setEscuchando(false);
      const pendiente = pendienteRef.current;
      pendienteRef.current = null;
      if (pideContinuar(dicho) && pendiente) {
        setTexto("");
        textoActual.current = "";
        hablar(pendiente.frases.join(" "), pendiente.i, pendiente.alTerminar, true);
      } else if (dicho.trim()) {
        void enviar(dicho);
      } else if (modoVozRef.current && abiertoRef.current) {
        escuchar();
      }
    };
    rec.onresult = (ev: any) => {
      if (inicio < 0) {
        for (let k = ev.resultIndex; k < ev.results.length; k++) {
          if (esVozDeLaPersona(ev.results[k][0].transcript, hablado)) { inicio = k; break; }
        }
        if (inicio < 0) return;
        // Se calla y guarda lo que le faltaba, desde la frase que estaba diciendo.
        const lectura = lecturaRef.current;
        pendienteRef.current = lectura ? { frases: lectura.frases.slice(lectura.actual), i: lectura.i, alTerminar: lectura.alTerminar } : null;
        tokenHabla.current++;
        window.speechSynthesis?.cancel();
        lecturaRef.current = null;
        setHablando(null);
        setEscuchando(true);
        textoAntesDeDictar.current = "";
      }
      let dicho = "";
      for (let k = inicio; k < ev.results.length; k++) {
        const t: string = ev.results[k][0].transcript;
        // Un pedazo que se coló justo antes de callarse puede ser eco: se descarta.
        if (k === inicio || !esEco(t, hablado)) dicho += t;
      }
      setTexto(dicho.trim());
      if (ev.results[ev.results.length - 1].isFinal && dicho.trim()) {
        vigilanteRef.current = null;
        rec.stop();
        procesar(dicho.trim());
      }
    };
    rec.onerror = () => { /* no-speech / aborted: lo resuelve onend */ };
    rec.onend = () => {
      if (inicio >= 0) { procesar(textoActual.current); return; }
      // Chrome corta el reconocimiento tras unos segundos; si sigue hablando, se vuelve a abrir.
      if (vigilanteRef.current === rec) {
        vigilanteRef.current = null;
        if (token === tokenHabla.current && lecturaRef.current) vigilar(token, hablado);
      }
    };
    vigilanteRef.current = rec;
    try { rec.start(); } catch { vigilanteRef.current = null; }
  }
  function leerEnVoz(i: number, contenido: string) {
    const s = window.speechSynthesis;
    if (!s) return;
    if (hablando === i) { callar(); return; }
    callar();
    hablar(contenido, i);
  }
  function alternarModoVoz() {
    const nuevo = !modoVoz;
    setModoVoz(nuevo);
    modoVozRef.current = nuevo;
    try { localStorage.setItem(CLAVE_MODO_VOZ, nuevo ? "1" : "0"); } catch { /* sin almacenamiento */ }
    callar();
    if (nuevo) {
      hablar(`Listo${nombre ? `, ${nombre}` : ""}. Platícame, ¿qué necesitas? Si me hablas mientras te contesto, me callo y te escucho.`, -1, () => { if (modoVozRef.current) escuchar(); });
    } else {
      detenerDictado();
    }
  }

  const puedeEnviar = (texto.trim() || adjuntos.length > 0) && !pensando && !preparando && activo !== false;

  return (
    <>
      {/* Mascota que se asoma a saludar */}
      <div className="h421-hang-asoma" data-visible={asomado && !abierto} aria-hidden={!asomado}>
        <div className="h421-hang-globo">¡Hola{nombre ? `, ${nombre}` : ""}! 👋<br /><span>¿Te ayudo? Toca <b>Consultar</b></span></div>
        <span className="h421-hang-mano" aria-hidden>👋</span>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/the-hang.png" alt="The Hang" onClick={() => setAbierto(true)} />
      </div>

      {/* The Hang volando a señalar la opción del menú */}
      <div className="h421-hang-guia" data-visible={guia.visible} data-apunta={guia.apunta} style={{ left: guia.x, top: guia.y }} aria-hidden>
        <span className="h421-hang-dedo">👈</span>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/the-hang.png" alt="" />
      </div>

      {/* Pestaña lateral */}
      {!abierto && (
        <button className="h421-hang-pestana" onClick={() => setAbierto(true)} onMouseEnter={() => setAsomado(true)} onMouseLeave={() => setAsomado(false)}
          aria-label="Consultar a The Hang">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/the-hang.png" alt="" />
          <span>Consultar</span>
        </button>
      )}

      {/* Ventana de chat */}
      {abierto && (
        <section className="h421-hang-chat" role="dialog" aria-label="Chat con The Hang"
          onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
          onDragLeave={(e) => { if (e.currentTarget === e.target) setArrastrando(false); }}
          onDrop={(e) => { e.preventDefault(); setArrastrando(false); if (e.dataTransfer.files.length) agregarArchivos(e.dataTransfer.files); }}>
          <header className="h421-hang-cabecera">
            <div className="h421-hang-avatar" data-pensando={pensando} data-hablando={hablando !== null}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/the-hang.png" alt="" />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="h421-hang-nombre">The Hang</div>
              <div className="h421-hang-estado">
                <i data-activo={activo !== false} />
                {activo === false ? "Por activar" : pensando ? "Buscando…" : hablando !== null ? (modoVoz ? "Hablando… háblame para interrumpir" : "Hablando…") : escuchando ? "Te escucho…" : modoVoz ? "Modo conversación" : "Asistente de HANGAR 421"}
              </div>
            </div>
            <button className="h421-hang-modo-voz" data-activo={modoVoz} onClick={alternarModoVoz}
              title={modoVoz ? "Salir del modo conversación" : "Platicar por voz con The Hang"}>
              🎧 <span>{modoVoz ? "Conversando" : "Hablar"}</span>
            </button>
            {mensajes.length > 1 && (
              <button className="h421-hang-icono" title="Nueva conversación" onClick={() => { callar(); setMensajes([]); }}>↺</button>
            )}
            <button className="h421-hang-icono" title="Cerrar" aria-label="Cerrar chat" onClick={() => { detenerDictado(); callar(); setAbierto(false); }}>×</button>
          </header>

          <div className="h421-hang-mensajes" ref={listaRef}>
            {mensajes.map((m, i) => (
              <div key={i} className="h421-hang-fila" data-rol={m.rol}>
                {m.rol === "the-hang" && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="h421-hang-mini" src="/the-hang.png" alt="" data-saluda={i === 0} />
                )}
                <div className="h421-hang-burbuja" data-error={!!m.error}>
                  {!!m.adjuntos?.length && (
                    <div className="h421-hang-adjuntos-enviados">
                      {m.adjuntos.map((a, k) => a.vista
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img key={k} src={a.vista} alt={a.nombre} title={a.nombre} />
                        : <span key={k} className="h421-hang-archivo">{a.tipo === "pdf" ? "📄" : "📊"} {a.nombre}</span>)}
                    </div>
                  )}
                  {m.texto && <Formato texto={m.texto} />}
                  {m.tablas?.map((t) => <TablaTheHang key={t.titulo} t={t} />)}
                  {!!m.acciones?.length && (
                    <div className="h421-hang-acciones">
                      {m.acciones.map((a) => <button key={a.href} onClick={() => irA(a.href)}>{a.etiqueta} →</button>)}
                    </div>
                  )}
                  {m.rol === "the-hang" && !m.error && i > 0 && (
                    <button className="h421-hang-leer" onClick={() => leerEnVoz(i, m.texto)} title="Leer en voz alta">{hablando === i ? "⏹ Detener" : "🔊 Escuchar"}</button>
                  )}
                </div>
              </div>
            ))}
            {mensajes.length === 1 && activo !== false && (
              <div className="h421-hang-sugerencias">
                {SUGERENCIAS.map((s) => <button key={s} onClick={() => enviar(s)}>{s}</button>)}
              </div>
            )}
            {activo === false && (
              <div className="h421-hang-aviso">The Hang está casi listo: falta activar su clave de IA en el servidor. Avísale a SoftGala.</div>
            )}
            {pensando && (
              <div className="h421-hang-fila" data-rol="the-hang">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="h421-hang-mini" src="/the-hang.png" alt="" data-saluda="true" />
                <div className="h421-hang-burbuja h421-hang-puntos"><i /><i /><i /></div>
              </div>
            )}
          </div>

          {(adjuntos.length > 0 || preparando) && (
            <div className="h421-hang-adjuntos">
              {adjuntos.map((a, k) => (
                <span key={k} className="h421-hang-adjunto" title={a.nombre}>
                  {a.vista
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={a.vista} alt="" />
                    : <b>{a.tipo === "pdf" ? "📄" : "📊"}</b>}
                  <em>{a.nombre}</em>
                  <button onClick={() => setAdjuntos((l) => l.filter((_, j) => j !== k))} aria-label={`Quitar ${a.nombre}`}>×</button>
                </span>
              ))}
              {preparando && <span className="h421-hang-adjunto"><em>Preparando archivo…</em></span>}
            </div>
          )}

          <footer className="h421-hang-pie" data-arrastrando={arrastrando}>
            <input ref={archivoRef} type="file" multiple accept={ACEPTA} hidden
              onChange={(e) => { if (e.target.files?.length) agregarArchivos(e.target.files); e.target.value = ""; }} />
            <button className="h421-hang-icono" title="Adjuntar foto, video, PDF o Excel" aria-label="Adjuntar archivo" onClick={() => archivoRef.current?.click()} disabled={activo === false}>📎</button>
            <textarea ref={campoRef} rows={1} value={texto} placeholder={escuchando ? "Habla, te escucho…" : "Pregúntale a The Hang…"}
              disabled={activo === false}
              onChange={(e) => setTexto(e.target.value)}
              onPaste={(e) => { const f = Array.from(e.clipboardData.files); if (f.length) { e.preventDefault(); agregarArchivos(f); } }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviar(); } }} />
            <button className="h421-hang-icono h421-hang-mic" data-escuchando={escuchando} title={escuchando ? "Dejar de escuchar" : "Hablar"} aria-label="Dictar con el micrófono"
              onClick={alternarDictado} disabled={activo === false}>🎤</button>
            <button className="h421-hang-enviar" onClick={() => enviar()} disabled={!puedeEnviar} aria-label="Enviar">➤</button>
          </footer>
          {arrastrando && <div className="h421-hang-soltar">Suelta aquí tus fotos, videos o archivos</div>}
        </section>
      )}
    </>
  );
}
