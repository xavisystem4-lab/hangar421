import { BadRequestException } from "@nestjs/common";
import { UsuariosService } from "./usuarios.service";

function servicio(actual: any = { permisosJson: { otro: 1 } }) {
  const prisma: any = {
    usuarioSucursal: {
      findUnique: jest.fn(async () => actual),
      update: jest.fn(async (args: any) => args),
    },
  };
  return { s: new (UsuariosService as any)(prisma), prisma };
}

describe("UsuariosService.actualizarAsignacion", () => {
  it("guarda los permisos de la tablet en permisosJson.terminal sin borrar lo demás", async () => {
    const { s, prisma } = servicio();
    await s.actualizarAsignacion("u", "suc", { permisosTerminal: ["caja:abrir", "nada"] });
    expect(prisma.usuarioSucursal.update.mock.calls[0][0].data).toEqual({ permisosJson: { otro: 1, terminal: ["caja:abrir"] } });
  });

  it("null vuelve a los del rol", async () => {
    const { s, prisma } = servicio({ permisosJson: { terminal: ["caja:abrir"] } });
    await s.actualizarAsignacion("u", "suc", { permisosTerminal: null });
    expect(prisma.usuarioSucursal.update.mock.calls[0][0].data).toEqual({ permisosJson: { terminal: null } });
  });

  it("solo acepta rol, turno, perfil y permisos; rechaza roles inventados", async () => {
    const { s, prisma } = servicio();
    await s.actualizarAsignacion("u", "suc", { rol: "SUPERVISOR", activo: false, sucursalId: "otra" } as any);
    expect(prisma.usuarioSucursal.update.mock.calls[0][0].data).toEqual({ rol: "SUPERVISOR" });
    await expect(s.actualizarAsignacion("u", "suc", { rol: "DUENO" } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.actualizarAsignacion("u", "suc", { permisosTerminal: "caja:abrir" } as any)).rejects.toBeInstanceOf(BadRequestException);
  });
});
