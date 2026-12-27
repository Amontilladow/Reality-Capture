import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { Public, isPublicRoute } from './public.decorator';
import { WRITE_METHODS } from '../http/write-methods';

// isPublicRoute() is the shared first check of every global guard; the guards' own specs stub
// Reflector.getAllAndOverride, so this proves the helper against the real Reflector and decorator.
class MixedController {
  @Public()
  open(): void { /* route body not needed */ }

  closed(): void { /* route body not needed */ }
}

@Public()
class PublicController {
  anything(): void { /* route body not needed */ }
}

const ctx = (cls: object, handler: object) =>
  ({ getHandler: () => handler, getClass: () => cls }) as unknown as ExecutionContext;

describe('isPublicRoute', () => {
  const reflector = new Reflector();

  it('is true for a @Public() handler', () => {
    expect(isPublicRoute(reflector, ctx(MixedController, MixedController.prototype.open))).toBe(true);
  });

  it('is true for any handler of a @Public() controller', () => {
    expect(isPublicRoute(reflector, ctx(PublicController, PublicController.prototype.anything))).toBe(true);
  });

  it('is false for an unmarked handler on an unmarked controller', () => {
    expect(isPublicRoute(reflector, ctx(MixedController, MixedController.prototype.closed))).toBe(false);
  });
});

describe('WRITE_METHODS', () => {
  it('holds exactly the data-changing HTTP methods', () => {
    expect([...WRITE_METHODS].sort()).toEqual(['DELETE', 'PATCH', 'POST', 'PUT']);
    expect(WRITE_METHODS.has('GET')).toBe(false);
  });
});
