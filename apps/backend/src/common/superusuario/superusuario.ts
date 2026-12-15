import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";
import { PrismaService } from "../../prisma/prisma.service";

/**
 * Súper usuario del ERP (Galaviz, 15/12): la configuración de Correo solo la ve y la usa SoftGala,
 * no los administradores del cliente. Se define por correo en SUPERUSUARIOS (separados por coma);
 * por omisión, la cuenta de soporte admin@hangar421.com. El JWT no trae el correo, así que se
 * busca por el id de la sesión (con caché corta).
 */
export const SUPERUSUARIOS_POR_OMISION = "admin@hangar421.com";

export function correosSuperusuario(valor = process.env.SUPERUSUARIOS): Set<string> {
  return new Set(
    String(valor || SUPERUSUARIOS_POR_OMISION)
      .split(/[,;\s]+/)
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean),
  );
}

const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { es: boolean; vence: number }>();

export async function esSuperusuario(prisma: PrismaService, usuarioId: string | undefined): Promise<boolean> {
  if (!usuarioId) return false;
  const guardado = cache.get(usuarioId);
  if (guardado && guardado.vence > Date.now()) return guardado.es;
  const u = await prisma.usuario.findUnique({ where: { id: usuarioId }, select: { email: true, activo: true } });
  const es = !!u?.activo && !!u.email && correosSuperusuario().has(u.email.toLowerCase());
  cache.set(usuarioId, { es, vence: Date.now() + CACHE_MS });
  return es;
}

/** Solo el súper usuario pasa. Las rutas @Public (el callback de Google) no se revisan. */
@Injectable()
export class SuperusuarioGuard implements CanActivate {
  constructor(private reflector: Reflector, private prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const publica = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (publica) return true;
    const { user } = context.switchToHttp().getRequest();
    if (await esSuperusuario(this.prisma, user?.sub)) return true;
    throw new ForbiddenException("Solo el súper usuario (SoftGala) puede configurar el correo.");
  }
}
