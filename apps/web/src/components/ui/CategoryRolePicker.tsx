import { forwardRef } from 'react';
import { COMPANY_ROLE_PICKER_GROUPS, getOrgCategory, type CompanyRole } from '@engineeringos/types';
import { COMPANY_ROLE_LABELS, ORG_CATEGORY_LABELS } from '../../lib/constants/issue-constants';
import { Listbox } from './Listbox';
import { SelectField } from './Field';

interface Group { id: string; label: string; roles: CompanyRole[] }

/** The roles in `roles` under their picker group ("Team"), in the order
 * COMPANY_ROLE_PICKER_GROUPS lists them: the org categories, with the
 * Engineering Team split by discipline so people pick their real job.
 * Groups with no allowed role are left out. A `current` role that isn't
 * offered (a retired title someone still holds) is kept visible in a group
 * of its own, so the picker never silently shows a different role. */
function groupRoles(roles: readonly CompanyRole[], current: CompanyRole): Group[] {
  const groups: Group[] = COMPANY_ROLE_PICKER_GROUPS
    .map((g) => ({ id: g.id, label: g.label, roles: g.roles.filter((r) => roles.includes(r)) }))
    .filter((g) => g.roles.length > 0);
  if (!groups.some((g) => g.roles.includes(current))) {
    groups.push({ id: `current:${current}`, label: `${ORG_CATEGORY_LABELS[getOrgCategory(current)]} (old title)`, roles: [current] });
  }
  return groups;
}

interface Props {
  /** The selected role; its category is derived from it. */
  value: CompanyRole;
  onChange: (role: CompanyRole) => void;
  onBlur?: () => void;
  /** The roles this picker may offer. */
  roles: readonly CompanyRole[];
  /** 'field': labelled form fields (sign-up, invitation). 'compact': two
   * small inline dropdowns for the admin's member rows. */
  variant?: 'field' | 'compact';
  roleLabel?: string;
  hint?: string;
}

/** Two-step company-role picker: pick the main category (team) first, then
 * a role within it. Changing the category selects that category's first
 * role, so the value is always a real role. The ref lands on the category
 * dropdown, the first field, for react-hook-form focus on error. */
export const CategoryRolePicker = forwardRef<HTMLButtonElement, Props>(function CategoryRolePicker(
  { value, onChange, onBlur, roles, variant = 'field', roleLabel = 'Role', hint },
  ref,
) {
  const groups = groupRoles(roles, value);
  const group = groups.find((g) => g.roles.includes(value))?.id ?? groups[0]?.id ?? '';
  const inGroup = groups.find((g) => g.id === group)?.roles ?? [];
  const pickGroup = (id: string) => {
    const first = groups.find((g) => g.id === id)?.roles[0];
    if (first && first !== value) onChange(first);
  };
  const categoryOptions = groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>);
  const roleOptions = inGroup.map((r) => <option key={r} value={r}>{COMPANY_ROLE_LABELS[r]}</option>);

  if (variant === 'compact') {
    return (
      <>
        <Listbox ref={ref} aria-label="Team" className="field-input !w-auto min-w-0 max-w-full text-xs" value={group}
          onChange={(e) => pickGroup(String(e.target.value))}>
          {categoryOptions}
        </Listbox>
        <Listbox aria-label={roleLabel} className="field-input !w-auto min-w-0 max-w-full text-xs" value={value}
          onChange={(e) => onChange(e.target.value as CompanyRole)}>
          {roleOptions}
        </Listbox>
      </>
    );
  }
  return (
    <div className="space-y-4">
      <SelectField ref={ref} label="Team" value={group} onBlur={onBlur}
        onChange={(e) => pickGroup(String(e.target.value))}>
        {categoryOptions}
      </SelectField>
      <SelectField label={roleLabel} hint={hint} value={value} onBlur={onBlur}
        onChange={(e) => onChange(e.target.value as CompanyRole)}>
        {roleOptions}
      </SelectField>
    </div>
  );
});
