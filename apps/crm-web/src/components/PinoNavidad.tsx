/**
 * Pino de Navidad para el espacio libre del menú lateral (Galaviz, 15/12): silueta translúcida
 * con esferas de cristal, foquitos que parpadean y estrella que brilla. Es decoración: no recibe
 * clics y se encoge si el menú necesita el espacio.
 */

const ESFERAS: [number, number, number, string][] = [
  [92, 78, 7, "#ff4d5e"], [128, 92, 6.5, "#4cc9f0"], [80, 122, 7.5, "#ffd166"], [118, 136, 7, "#06d6a0"],
  [150, 150, 6.5, "#ff4d5e"], [66, 168, 7, "#4cc9f0"], [104, 178, 8, "#ff4d5e"], [140, 194, 7, "#ffd166"],
  [58, 212, 6.5, "#06d6a0"], [92, 224, 7.5, "#ffd166"], [160, 232, 7, "#4cc9f0"], [124, 240, 6.5, "#ff4d5e"],
];

/** Guirnalda de foquitos: puntos sobre tres curvas que cruzan el árbol. */
const FOCOS: [number, number][] = [
  [86, 66], [100, 70], [114, 74], [126, 78],
  [70, 112], [86, 118], [102, 122], [118, 124], [134, 124], [146, 122],
  [58, 160], [76, 168], [94, 172], [112, 174], [130, 172], [148, 168], [164, 162],
  [48, 210], [68, 218], [88, 222], [108, 224], [128, 224], [148, 220], [168, 214],
];
const COLORES = ["#ffd166", "#ff4d5e", "#06d6a0", "#4cc9f0"];

export function PinoNavidad() {
  return (
    <div className="h421-nav-pino" aria-hidden="true">
      <svg viewBox="0 0 220 290" preserveAspectRatio="xMidYMax meet">
        <defs>
          <linearGradient id="pinoVerde" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2dd4a3" stopOpacity="0.32" />
            <stop offset="1" stopColor="#0f766e" stopOpacity="0.22" />
          </linearGradient>
          <radialGradient id="esferaBrillo" cx="0.35" cy="0.3" r="0.7">
            <stop offset="0" stopColor="#fff" stopOpacity="0.85" />
            <stop offset="0.35" stopColor="#fff" stopOpacity="0.15" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="estrellaHalo" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffd166" stopOpacity="0.7" />
            <stop offset="1" stopColor="#ffd166" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Silueta en tres pisos, translúcida, con borde suave */}
        <g fill="url(#pinoVerde)" stroke="rgba(167, 243, 208, 0.35)" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M110 36 L152 104 L134 102 L170 160 L150 158 L190 238 L30 238 L70 158 L50 160 L86 102 L68 104 Z" />
        </g>
        {/* Tronco y base */}
        <rect x="98" y="238" width="24" height="22" rx="3" fill="rgba(180, 120, 60, 0.35)" />
        <ellipse cx="110" cy="266" rx="62" ry="7" fill="rgba(255,255,255,0.06)" />

        {/* Guirnalda */}
        <g fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1">
          <path d="M84 64 Q106 80 130 76" />
          <path d="M66 110 Q106 130 150 120" />
          <path d="M54 158 Q110 182 168 160" />
          <path d="M44 208 Q108 232 172 212" />
        </g>
        {FOCOS.map(([x, y], i) => (
          <circle key={i} className="h421-nav-pino-foco" cx={x} cy={y} r="2.6"
            fill={COLORES[i % COLORES.length]} style={{ color: COLORES[i % COLORES.length], animationDelay: `${(i % 5) * 0.35}s` }} />
        ))}

        {/* Esferas de cristal */}
        {ESFERAS.map(([x, y, r, c], i) => (
          <g key={i} className="h421-nav-pino-esfera" style={{ animationDelay: `${(i % 4) * 0.6}s` }}>
            <line x1={x} y1={y - r - 4} x2={x} y2={y - r} stroke="rgba(255,255,255,0.3)" strokeWidth="0.8" />
            <circle cx={x} cy={y} r={r} fill={c} fillOpacity="0.38" stroke={c} strokeOpacity="0.7" strokeWidth="0.8" />
            <circle cx={x} cy={y} r={r} fill="url(#esferaBrillo)" />
          </g>
        ))}

        {/* Estrella */}
        <circle className="h421-nav-pino-halo" cx="110" cy="30" r="22" fill="url(#estrellaHalo)" />
        <path className="h421-nav-pino-estrella" d="M110 14 L114.7 24.6 L126 25.5 L117.4 33 L120 44 L110 38.2 L100 44 L102.6 33 L94 25.5 L105.3 24.6 Z"
          fill="#ffd166" fillOpacity="0.9" stroke="#fff3c4" strokeWidth="0.8" />
      </svg>
    </div>
  );
}
