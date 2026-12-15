import { correosSuperusuario, esSuperusuario } from "./superusuario";

describe("súper usuario", () => {
  it("por omisión es admin@hangar421.com; se puede cambiar con SUPERUSUARIOS", () => {
    expect([...correosSuperusuario("")]).toEqual(["admin@hangar421.com"]);
    expect([...correosSuperusuario(" Admin@Hangar421.com, galaviz@softgala.net ")]).toEqual(["admin@hangar421.com", "galaviz@softgala.net"]);
  });

  it("reconoce al súper usuario por su correo y no a los demás administradores", async () => {
    const env = process.env.SUPERUSUARIOS;
    delete process.env.SUPERUSUARIOS;
    try {
      const usuarios: Record<string, any> = {
        galaviz: { email: "admin@hangar421.com", activo: true },
        antonio: { email: "hangar.421coffeebar@gmail.com", activo: true },
        baja: { email: "admin@hangar421.com", activo: false },
      };
      const prisma: any = { usuario: { findUnique: jest.fn(async ({ where }: any) => usuarios[where.id] ?? null) } };
      expect(await esSuperusuario(prisma, "galaviz")).toBe(true);
      expect(await esSuperusuario(prisma, "antonio")).toBe(false);
      expect(await esSuperusuario(prisma, "baja")).toBe(false);
      expect(await esSuperusuario(prisma, undefined)).toBe(false);
    } finally {
      process.env.SUPERUSUARIOS = env;
    }
  });
});
