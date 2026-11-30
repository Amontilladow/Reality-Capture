import { forwardRef } from 'react';
import { ORG_CATEGORIES, getOrgCategory, type CompanyRole, type OrgCategory } from '@engineeringos/types';
import { COMPANY_ROLE_LABELS, ORG_CATEGORY_LABELS } from '../../lib/issue-constants';
import { Listbox } from './Listbox';
import { SelectField } from './Field';

/** The roles in `roles` grouped under their org category (main category ->
 * sub roles, e.g. Construction Team -> Construction Manager, Project
 * Manager), in ORG_CATEGORIES order; categories with no allowed role are
 * left out. The grouping is the same COMPANY_ROLE_TO_ORG_CATEGORY map the
 * permission matrix uses, so what a person picks here is what decides
 * their access. */
function groupRolesByCategory(roles: readonly CompanyRole[]): [OrgCategory, CompanyRole[]][] {
  return ORG_CATEGORIES.map((c) => [c, roles.filter((r) => getOrgCategory(r) === c)] as [OrgCategory, CompanyRole[]])
    .filter(([, rs]) => rs.length > 0);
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
  const groups = groupRolesByCategory(roles);
  const category = getOrgCategory(value);
  const inCategory = groups.find(([c]) => c === category)?.[1] ?? [];
  const pickCategory = (c: string) => {
    const first = groups.find(([g]) => g === c)?.[1][0];
    if (first && first !== value) onChange(first);
  };
  const categoryOptions = groups.map(([c]) => <option key={c} value={c}>{ORG_CATEGORY_LABELS[c]}</option>);
  const roleOptions = inCategory.map((r) => <option key={r} value={r}>{COMPANY_ROLE_LABELS[r]}</option>);

  if (variant === 'compact') {
    return (
      <>
        <Listbox ref={ref} aria-label="Team" className="field-input !w-auto text-xs" value={category}
          onChange={(e) => pickCategory(String(e.target.value))}>
          {categoryOptions}
        </Listbox>
        <Listbox aria-label={roleLabel} className="field-input !w-auto text-xs" value={value}
          onChange={(e) => onChange(e.target.value as CompanyRole)}>
          {roleOptions}
        </Listbox>
      </>
    );
  }
  return (
    <div className="space-y-4">
      <SelectField ref={ref} label="Team" value={category} onBlur={onBlur}
        onChange={(e) => pickCategory(String(e.target.value))}>
        {categoryOptions}
      </SelectField>
      <SelectField label={roleLabel} hint={hint} value={value} onBlur={onBlur}
        onChange={(e) => onChange(e.target.value as CompanyRole)}>
        {roleOptions}
      </SelectField>
    </div>
  );
});
