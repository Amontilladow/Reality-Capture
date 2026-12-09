import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export const REVISION_CONFLICT_ACTIONS = ['KEEP_EXISTING', 'ACCEPT_AS_REVISION'] as const;
export type RevisionConflictAction = typeof REVISION_CONFLICT_ACTIONS[number];

// An authorised person's decision on two different files claiming one revision.
// KEEP_EXISTING closes the conflict and leaves the stored revision as it is (the
// incoming file stays in storage as evidence). ACCEPT_AS_REVISION stores the incoming
// file as its own revision under a label THE REVIEWER supplies; the system never
// invents one. A note is always required: the decision is audited.
export class ResolveRevisionConflictDto {
  @IsIn(REVISION_CONFLICT_ACTIONS as unknown as string[])
  action!: RevisionConflictAction;

  @IsString() @IsNotEmpty() @MaxLength(2000)
  note!: string;

  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(50)
  revisionNumber?: string;
}
