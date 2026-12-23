import type { AuthenticatedUser } from '@engineeringos/types';
import { PlatformOwnerController } from './platform-owner.controller';
import type { PlatformOwnerService } from './platform-owner.service';

describe('PlatformOwnerController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;

  it.each([
    [true, false],
    [false, true],
  ])('me reports isOwner=%s and engineeringToolsPublic=%s in the same shape for everyone', async (isOwner, pub) => {
    const isPlatformOwner = jest.fn(async () => isOwner);
    const ctrl = new PlatformOwnerController({ isPlatformOwner, engineeringToolsPublic: pub } as unknown as PlatformOwnerService);
    expect(await ctrl.me(u)).toEqual({ data: { isOwner, engineeringToolsPublic: pub }, error: null });
    expect(isPlatformOwner).toHaveBeenCalledWith(u);
  });
});
