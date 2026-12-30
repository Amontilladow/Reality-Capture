import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException, SetMetadata } from '@nestjs/common';
import { canUseToolboxByRole, hasFullAccessByRole } from '@engineeringos/types';
import { PlatformOwnerService } from './platform-owner.service';

export const PLATFORM_OWNER_ONLY_KEY = 'platformOwnerOnly';
export const ENGINEERING_TOOLS_KEY = 'engineeringTools';

/**
 * Route/controller is reachable ONLY by the verified Platform Owner.
 * 'forbidden' (default): others get 403, for features whose existence they already know (Library delete).
 * 'hidden': others get 404, so the area is not revealed at all (Private Vault, engineering tools).
 */
export const PlatformOwnerOnly = (denial: 'forbidden' | 'hidden' = 'forbidden') => SetMetadata(PLATFORM_OWNER_ONLY_KEY, denial);

/**
 * Route/controller is an Engineering Tool (e.g. GIS preparation): owner-only unless ENGINEERING_TOOLS_PUBLIC=true.
 * The tool's code, routes and data are untouched; this only decides who may call it.
 */
export const EngineeringTool = () => SetMetadata(ENGINEERING_TOOLS_KEY, true);

/** Reality Capture (BIM + Reality, camera map, alignment): owner-only unless REALITY_CAPTURE_PUBLIC=true. */
export const REALITY_CAPTURE_KEY = 'realityCapture';
export const RealityCapture = () => SetMetadata(REALITY_CAPTURE_KEY, true);

/**
 * Used with @UseGuards(PlatformOwnerGuard) next to the decorators above.
 */
@Injectable()
export class PlatformOwnerGuard implements CanActivate {
  constructor(private readonly owner: PlatformOwnerService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const handler = context.getHandler();
    const cls = context.getClass();
    const ownerOnly = Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, handler) ?? Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, cls);
    const tool = Reflect.getMetadata(ENGINEERING_TOOLS_KEY, handler) ?? Reflect.getMetadata(ENGINEERING_TOOLS_KEY, cls);

    const reality = Reflect.getMetadata(REALITY_CAPTURE_KEY, handler) ?? Reflect.getMetadata(REALITY_CAPTURE_KEY, cls);

    if (!ownerOnly && !tool && !reality) return true;
    if (!ownerOnly && reality && this.owner.realityCapturePublic) return true;
    if (!ownerOnly && tool && this.owner.engineeringToolsPublic) return true;
    // The technical and BIM team (by company role) may use the Toolbox tools; owner-only areas stay owner-only.
    if (!ownerOnly && tool && canUseToolboxByRole(req.user?.companyRole)) return true;

    if (!ownerOnly && reality && hasFullAccessByRole(req.user?.companyRole)) return true;

    if (await this.owner.isPlatformOwner(req.user)) {
      req.platformOwner = true;
      return true;
    }
    if (ownerOnly === 'forbidden') {
      throw new ForbiddenException({ code: 'PLATFORM_OWNER_ONLY', message: 'This action is reserved for the Platform Owner.' });
    }
    throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
  }
}
