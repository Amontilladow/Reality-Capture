import { Module, Global } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import postgres from 'postgres';
import { DatabaseService } from './database.service';
import { buildPgSsl } from './pg-ssl';

// Postgres int8 (oid 20): COUNT(*), SUM(int), BIGINT and BIGSERIAL columns.
// postgres.js returns these as strings by default, but every int8 this
// schema holds (row counts, byte sizes, sequence ids, request numbers) is far
// below 2^53, and the API's response types and the web client treat them as
// numbers. Parse them as numbers once here instead of converting at every
// call site. A value past Number.MAX_SAFE_INTEGER would lose precision, so it
// stays an exact string rather than being silently corrupted.
// numeric/decimal (SUM(bigint), AVG, money) are left as strings on purpose.
export const int8AsNumber = {
  to: 20,
  from: [20],
  serialize: (x: number | bigint | string) => String(x),
  parse: (x: string): number | string => {
    const n = Number(x);
    return Number.isSafeInteger(n) ? n : x;
  },
};

// Global so every module can inject DatabaseService without re-importing DatabaseModule
@Global()
@Module({
  providers: [
    {
      provide: 'PG_CONNECTION',
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        return postgres({
          host: config.get('database.host'),
          port: config.get('database.port'),
          database: config.get('database.name'),
          username: config.get('database.user'),
          password: config.get('database.password'),
          // TLS mode from DB_SSL / DB_SSL_MODE; see pg-ssl.ts.
          ssl: buildPgSsl({
            ssl: config.get('database.ssl'),
            mode: config.get('database.sslMode'),
            caCert: config.get('database.caCert'),
          }),
          max: 20,              // connection pool size
          idle_timeout: 30,     // seconds before idle connection is closed
          connect_timeout: 10,
          // Sent as a startup parameter, so it applies to every connection
          // in the pool (see database.config.ts statementTimeoutMs).
          connection: { statement_timeout: config.get<number>('database.statementTimeoutMs') ?? 60_000 },
          transform: postgres.camel, // snake_case DB columns → camelCase in JS
          types: { bigint: int8AsNumber },
          onnotice: () => {},   // silence NOTICE messages in tests
        });
      },
    },
    DatabaseService,
  ],
  exports: ['PG_CONNECTION', DatabaseService],
})
export class DatabaseModule {}
