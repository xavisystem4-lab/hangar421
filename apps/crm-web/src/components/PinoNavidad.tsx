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

/** Copos que caen alrededor del pino: x, y inicial, radio, duración. */
const COPOS: [number, number, number, number][] = [
  [14, 10, 1.6, 7], [40, 60, 1.2, 9], [196, 20, 1.8, 8], [178, 90, 1.2, 10], [24, 140, 1.4, 8.5],
  [204, 150, 1.6, 9.5], [60, 30, 1, 11], [160, 40, 1.1, 7.5], [8, 200, 1.3, 9], [212, 210, 1.2, 8],
];

/** Regalos al pie del árbol: x, y, ancho, alto, color de caja, color de moño. */
const REGALOS: [number, number, number, number, string, string][] = [
  [34, 244, 34, 26, "#ff4d5e", "#ffd166"],
  [64, 254, 26, 16, "#4cc9f0", "#ff4d5e"],
  [128, 250, 24, 20, "#ffd166", "#06d6a0"],
  [150, 240, 36, 30, "#06d6a0", "#ff4d5e"],
  [92, 258, 36, 14, "#a78bfa", "#ffd166"],
];

export function PinoNavidad() {
  return (
    <div className="h421-nav-pino" aria-hidden="true">
      <svg viewBox="0 0 220 284" preserveAspectRatio="xMidYMax meet">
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
        {/* Montículo de nieve trasero */}
        <path d="M14 276 Q20 250 64 252 Q96 240 130 248 Q178 240 204 258 Q214 270 206 280 Q110 290 14 276 Z" fill="#e8f4ff" fillOpacity="0.22" />

        {/* Regalos */}
        {REGALOS.map(([x, y, w, h, caja, mono], i) => (
          <g key={i} className="h421-nav-pino-regalo" style={{ animationDelay: `${i * 0.5}s` }}>
            <rect x={x} y={y} width={w} height={h} rx="2.5" fill={caja} fillOpacity="0.45" stroke={caja} strokeOpacity="0.85" strokeWidth="0.9" />
            <rect x={x - 1.5} y={y - 3} width={w + 3} height="5" rx="1.5" fill={caja} fillOpacity="0.6" stroke={caja} strokeWidth="0.7" />
            <rect x={x + w / 2 - 2} y={y - 3} width="4" height={h + 3} fill={mono} fillOpacity="0.85" />
            <path d={`M${x + w / 2} ${y - 3} c -7 -8 -12 -2 -6 1 Z M${x + w / 2} ${y - 3} c 7 -8 12 -2 6 1 Z`} fill={mono} fillOpacity="0.9" stroke={mono} strokeWidth="0.6" />
            <rect x={x + 2} y={y + 2} width={w * 0.35} height={h * 0.3} rx="1.5" fill="#fff" fillOpacity="0.18" />
          </g>
        ))}

        {/* Nieve delante: los regalos quedan medio enterrados */}
        <defs>
          <linearGradient id="nieveFrente" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.85" />
            <stop offset="1" stopColor="#cfe6ff" stopOpacity="0.45" />
          </linearGradient>
        </defs>
        <path d="M8 282 Q4 270 22 268 Q42 262 62 268 Q86 274 110 266 Q138 260 166 268 Q190 262 204 268 Q218 274 210 282 Q110 290 8 282 Z" fill="url(#nieveFrente)" />
        <g fill="#ffffff" fillOpacity="0.75">
          <circle cx="40" cy="276" r="1.2" /><circle cx="96" cy="279" r="1" /><circle cx="150" cy="276" r="1.3" /><circle cx="182" cy="280" r="1" />
        </g>

        {/* Nieve sobre las puntas de las ramas */}
        <g fill="#f8fbff" fillOpacity="0.55">
          <path d="M66 105 Q76 98 88 102 Q84 108 76 107 Q70 109 66 105 Z" />
          <path d="M132 102 Q144 98 154 105 Q148 109 142 107 Q136 108 132 102 Z" />
          <path d="M48 161 Q60 153 72 158 Q66 165 58 163 Q52 165 48 161 Z" />
          <path d="M148 158 Q160 153 172 161 Q166 165 160 163 Q152 165 148 158 Z" />
          <path d="M28 239 Q60 230 92 236 Q110 232 128 236 Q160 230 192 239 Q170 244 150 241 Q110 246 70 241 Q48 244 28 239 Z" />
          <path d="M104 40 Q110 34 116 40 Q110 43 104 40 Z" />
        </g>

        {/* Copos cayendo */}
        {COPOS.map(([x, y, r, d], i) => (
          <circle key={i} className="h421-nav-pino-copo" cx={x} cy={y} r={r} fill="#fff" fillOpacity="0.8"
            style={{ animationDuration: `${d}s`, animationDelay: `${-(i * 1.3)}s` }} />
        ))}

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
