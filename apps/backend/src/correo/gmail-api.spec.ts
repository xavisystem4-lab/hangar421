import { construirMime, correoDelIdToken, firmarState, urlAutorizacionGmail, verificarState } from "./gmail-api";
import { CorreoService } from "./correo.service";

describe("Gmail por API", () => {
  it("el state firmado se verifica, y se rechaza si lo alteran o venció", () => {
    const s = firmarState("empresa-1|https://hangar421-crm.netlify.app", "secreto", 1_000);
    expect(verificarState(s, "secreto", 2_000)).toBe("empresa-1|https://hangar421-crm.netlify.app");
    expect(verificarState(s, "otro-secreto", 2_000)).toBeNull();
    expect(verificarState(s.replace(/^./, "x"), "secreto", 2_000)).toBeNull();
    expect(verificarState(s, "secreto", 1_000 + 16 * 60_000)).toBeNull();
    expect(verificarState("basura", "secreto")).toBeNull();
  });

  it("pide permiso solo para enviar y fuerza el refresh_token", () => {
    const u = new URL(urlAutorizacionGmail("cliente", "https://api/cb", "st", "softgalaweb@gmail.com"));
    expect(u.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/gmail.send");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("login_hint")).toBe("softgalaweb@gmail.com");
  });

  it("lee la cuenta del id_token", () => {
    const carga = Buffer.from(JSON.stringify({ email: "SoftGalaWeb@gmail.com" })).toString("base64url");
    expect(correoDelIdToken(`x.${carga}.y`)).toBe("softgalaweb@gmail.com");
    expect(correoDelIdToken(undefined)).toBeNull();
  });

  it("arma el MIME con asunto en UTF-8, HTML, texto y adjuntos", () => {
    const raw = construirMime({
      de: "softgalaweb@gmail.com", deNombre: "HANGAR 421", para: ["a@b.com", "c@d.com"],
      asunto: "Consumo de leche · Benito Juárez", html: "<b>Hola</b>", texto: "Hola",
      adjuntos: [{ nombre: "reporte.pdf", contenidoBase64: "JVBERi0=", tipo: "application/pdf" }],
    }, "FRONTERA");
    const mime = Buffer.from(raw, "base64url").toString("utf8");
    expect(mime).toContain("From: HANGAR 421 <softgalaweb@gmail.com>");
    expect(mime).toContain("To: a@b.com, c@d.com");
    expect(mime).toContain(`Subject: =?UTF-8?B?${Buffer.from("Consumo de leche · Benito Juárez").toString("base64")}?=`);
    expect(mime).toContain('Content-Type: multipart/mixed; boundary="FRONTERA"');
    expect(mime).toContain(Buffer.from("<b>Hola</b>").toString("base64"));
    expect(mime).toContain('Content-Disposition: attachment; filename="reporte.pdf"');
    expect(mime).toContain("JVBERi0=");
    expect(mime.trimEnd().endsWith("--FRONTERA--")).toBe(true);
  });

  it("con Gmail conectado envía por la API en vez de SMTP", async () => {
    const env = { ...process.env };
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "csec";
    const fetchOriginal = global.fetch;
    const llamadas: string[] = [];
    global.fetch = jest.fn(async (url: any) => {
      llamadas.push(String(url));
      if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
      return new Response("{}", { status: 200 });
    }) as any;
    try {
      const prisma: any = { configuracionCorreo: { findUnique: jest.fn().mockResolvedValue({ activo: true, gmailRefreshCifrado: "cifrado", gmailCuenta: "softgalaweb@gmail.com", remitenteNombre: "HANGAR 421", passwordCifrado: "x", host: "smtp.gmail.com", puerto: 587, seguridad: "STARTTLS", usuario: "softgalaweb@gmail.com" }) } };
      const cifrado: any = { descifrar: jest.fn().mockReturnValue("refresh") };
      const s = new CorreoService(prisma, cifrado);
      const r = await s.enviar({ destinatarios: ["proyectosbgdigital@gmail.com"], asunto: "Prueba", html: "<p>Hola</p>" }, "e");
      expect(r).toEqual({ enviadoA: ["proyectosbgdigital@gmail.com"], proveedor: "gmail", origen: "empresa" });
      expect(llamadas).toEqual(["https://oauth2.googleapis.com/token", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"]);
      // Segundo envío: reutiliza el access_token.
      await s.enviar({ destinatarios: ["a@b.com"], asunto: "Otra", html: "x" }, "e");
      expect(llamadas.filter((u) => u.includes("oauth2"))).toHaveLength(1);
    } finally {
      global.fetch = fetchOriginal;
      process.env = env;
    }
  });
});
