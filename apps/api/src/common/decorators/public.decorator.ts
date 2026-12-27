import { SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
export const IS_PUBLIC_KEY = 'isPublic';
/** Mark an endpoint as public: skips JWT guard */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * True when the route (handler or its controller) is marked @Public(). Every global guard checks this
 * first and lets a public route through untouched.
 */
export function isPublicRoute(reflector: Reflector, context: ExecutionContext): boolean {
  return Boolean(reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]));
}
