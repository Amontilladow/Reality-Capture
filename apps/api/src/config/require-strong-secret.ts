export const MIN_SECRET_LENGTH = 32;

/**
 * Returns the env var's value or throws at startup when it is unset, empty or shorter than MIN_SECRET_LENGTH.
 * Used for secrets with no safe default (JWT signing keys, the credential encryption key): booting with a guessable
 * fallback would issue forgeable tokens or encrypt stored credentials with a key derivable from the repo. The empty-string
 * check matters because docker-compose substitutes '' for an unset variable.
 */
export function requireStrongSecret(envVar: string): string {
  const value = process.env[envVar];
  if (!value || value.length < MIN_SECRET_LENGTH) {
    throw new Error(`${envVar} must be set to a random string of at least ${MIN_SECRET_LENGTH} characters.`);
  }
  return value;
}
