/**
 * Logo de HANGAR 421 para fondos oscuros, opcionalmente con gorro de Navidad sobre la "H".
 * El gorro es un SVG encima del PNG (no se edita la imagen): se quita con `gorro={false}`.
 * Posición calculada sobre logo-light.png (1448×427): la "H" ocupa ~4–15 % del ancho.
 */
export function LogoHangar({ alto = 56, gorro = false }: { alto?: number; gorro?: boolean }) {
  const ancho = (alto * 1448) / 427;
  return (
    <span style={{ position: "relative", display: "inline-block", width: ancho, height: alto }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-light.png" alt="HANGAR 421" style={{ width: "100%", height: "100%", display: "block" }} />
      {gorro && (
        <svg
          viewBox="0 0 120 100"
          aria-hidden="true"
          style={{
            position: "absolute",
            width: ancho * 0.27,
            left: -ancho * 0.045,
            top: -alto * 0.72,
            transform: "rotate(-16deg)",
            filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.45))",
            overflow: "visible",
          }}
        >
          <defs>
            <linearGradient id="gorroRojo" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ff4d4d" />
              <stop offset="1" stopColor="#b3121f" />
            </linearGradient>
          </defs>
          {/* Cono que cae hacia la derecha */}
          <path d="M14 78 C 26 40, 52 12, 86 14 C 100 15, 108 30, 104 44 C 96 34, 86 32, 80 40 C 74 52, 84 66, 92 78 Z" fill="url(#gorroRojo)" />
          {/* Borde de peluche */}
          <rect x="6" y="70" width="96" height="22" rx="11" fill="#f8fafc" />
          <rect x="6" y="70" width="96" height="8" rx="4" fill="#ffffff" opacity="0.7" />
          {/* Pompón */}
          <circle cx="104" cy="46" r="12" fill="#f8fafc" />
          <circle cx="100" cy="42" r="4" fill="#ffffff" />
        </svg>
      )}
    </span>
  );
}
