import { BadRequestException } from '@nestjs/common';
import type { TransactionSql } from 'postgres';

/** 'YYYY-MM-DD HH:mm' wall clock to a value the TIMESTAMP column stores unchanged. */
export const ts = (d: string | null): string | null => (d ? `${d.replace(' ', 'T')}:00Z` : null);

export const chunks = <T>(list: T[], size = 1000): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Serialises revision numbering and mapping writes per project for the rest of the transaction. */
export const lockProject = async (sql: TransactionSql, projectId: string): Promise<void> => {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`nexus:${projectId}`}))`;
};

/** A reviewer may not approve their own entry; a company super admin may. */
export function assertSecondPerson(createdBy: string | null, user: { id: string; companyRole: string }): void {
  if (createdBy === user.id && user.companyRole !== 'super_admin') {
    throw new BadRequestException('Someone else must review this: you entered it.');
  }
}
