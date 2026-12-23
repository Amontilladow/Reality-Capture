import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer, OnGatewayConnection } from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import type { Server, Socket } from 'socket.io';
import { DatabaseService } from '../../database/database.service';
import { SessionRevocationService } from '../auth/session-revocation.service';
import { SessionInvalidationService } from '../auth/session-invalidation.service';
import { authenticateSocket } from '../auth/socket-session';
import { isAllowedSocketOrigin } from '../../config/allowed-origins';
import { errorMessage } from '../../common/exceptions/error-message';

// Master spec section 4/8: "real-time notifications... without requiring a
// page refresh". Mirrors ChatGateway's own connection/auth pattern exactly
// (same handshake check, modules/auth/socket-session.ts) -- see
// its own header comment for the single-instance/no-Redis-adapter caveat,
// which applies here too.
//
// Unlike chat's per-channel rooms, every connected client only ever needs
// its OWN notification stream: one room per user (`user:<id>`), joined once
// on connect. NotificationsService.create() emits into that room right
// after the DB write; a client with no open socket simply never gets the
// event and falls back to the existing 30s poll, so a dropped/missed push
// is never a lost notification, only a delayed one.

@Injectable()
@WebSocketGateway({
  cors: { origin: (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) => cb(null, isAllowedSocketOrigin(origin)), credentials: true },
  namespace: '/notifications',
})
export class NotificationsGateway implements OnGatewayConnection, OnModuleInit {
  private readonly logger = new Logger(NotificationsGateway.name);

  @WebSocketServer() server: Server;

  constructor(
    readonly jwtService: JwtService,
    readonly db: DatabaseService,
    readonly sessionRevocation: SessionRevocationService,
    @Optional() readonly invalidation?: SessionInvalidationService,
  ) {}

  // A role change, deactivation or sign-out everywhere closes this user's open
  // notification sockets, exactly as ChatGateway does; the client reconnects
  // with a fresh token (or is refused at the handshake if deactivated).
  onModuleInit() {
    this.invalidation?.onUserInvalidated((userId) => {
      this.server?.in(`user:${userId}`).disconnectSockets(true);
    });
  }

  // Same checks as the chat socket and REST: valid token, not pending
  // approval, session not expired/revoked/stale, company still active.
  async handleConnection(client: Socket) {
    try {
      const { user } = await authenticateSocket(this, client.handshake.auth?.token as string | undefined);
      client.join(`user:${user.id}`);
    } catch (err) {
      this.logger.warn(`Rejected notifications socket connection: ${errorMessage(err)}`);
      client.disconnect();
    }
  }

  // Called by NotificationsService right after a notification row is
  // inserted; never called directly from a controller.
  emitToUser(userId: string, event: Record<string, unknown>): void {
    this.server?.to(`user:${userId}`).emit('notification:new', event);
  }
}
