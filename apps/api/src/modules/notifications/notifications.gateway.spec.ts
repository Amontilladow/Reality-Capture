import { NotificationsGateway } from './notifications.gateway';
import type { JwtService } from '@nestjs/jwt';
import type { DatabaseService } from '../../database/database.service';
import type { SessionRevocationService } from '../auth/session-revocation.service';
import type { SessionInvalidationService } from '../auth/session-invalidation.service';

// A deactivated user, a role change or "sign out everywhere" must close the
// user's open notification sockets, the same way the chat socket does.
describe('NotificationsGateway invalidation', () => {
  function makeGateway() {
    let listener: ((userId: string) => void) | undefined;
    const invalidation = { onUserInvalidated: jest.fn((fn: (userId: string) => void) => { listener = fn; }) };
    const gateway = new NotificationsGateway(
      {} as JwtService, {} as DatabaseService, {} as SessionRevocationService,
      invalidation as unknown as SessionInvalidationService,
    );
    const disconnectSockets = jest.fn();
    const inRoom = jest.fn().mockReturnValue({ disconnectSockets });
    gateway.server = { in: inRoom } as never;
    return { gateway, invalidation, inRoom, disconnectSockets, fire: (id: string) => listener?.(id) };
  }

  it('closes every open socket of an invalidated user', () => {
    const { gateway, inRoom, disconnectSockets, fire } = makeGateway();
    gateway.onModuleInit();
    fire('user-1');
    expect(inRoom).toHaveBeenCalledWith('user:user-1');
    expect(disconnectSockets).toHaveBeenCalledWith(true);
  });

  it('does nothing until a user is invalidated', () => {
    const { gateway, invalidation, disconnectSockets } = makeGateway();
    gateway.onModuleInit();
    expect(invalidation.onUserInvalidated).toHaveBeenCalledTimes(1);
    expect(disconnectSockets).not.toHaveBeenCalled();
  });
});
