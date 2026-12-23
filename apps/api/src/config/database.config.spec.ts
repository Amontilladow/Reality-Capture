import databaseConfig from './database.config';

describe('database config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  const vars = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_SSL', 'DB_CA_CERT', 'DB_SSL_MODE', 'DB_STATEMENT_TIMEOUT_MS'];

  it('falls back to local development defaults with a 60s statement timeout', () => {
    for (const v of vars) delete process.env[v];
    expect(databaseConfig()).toEqual({
      host: 'localhost', port: 5432, name: 'engineeringos', user: 'postgres', password: 'postgres', ssl: 'false',
      caCert: undefined, sslMode: undefined, statementTimeoutMs: 60000,
    });
  });

  it('reads every variable, parsing the port and timeout as integers (0 disables the timeout)', () => {
    Object.assign(process.env, {
      DB_HOST: 'db.internal', DB_PORT: '6543', DB_NAME: 'm4os', DB_USER: 'api', DB_PASSWORD: 'pw', DB_SSL: 'true',
      DB_CA_CERT: '-----BEGIN CERTIFICATE-----', DB_SSL_MODE: 'require', DB_STATEMENT_TIMEOUT_MS: '0',
    });
    expect(databaseConfig()).toEqual({
      host: 'db.internal', port: 6543, name: 'm4os', user: 'api', password: 'pw', ssl: 'true',
      caCert: '-----BEGIN CERTIFICATE-----', sslMode: 'require', statementTimeoutMs: 0,
    });
  });
});
