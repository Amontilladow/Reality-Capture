import { registerAs } from '@nestjs/config';
import { requireStrongSecret } from './require-strong-secret';

// Both signing secrets are required at startup: a missing value must never fall back to a
// well-known string that would let anyone forge tokens for any user, company or role.
export default registerAs('jwt', () => ({
  accessSecret: requireStrongSecret('JWT_ACCESS_SECRET'),
  refreshSecret: requireStrongSecret('JWT_REFRESH_SECRET'),
  accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
  refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '30d',
}));