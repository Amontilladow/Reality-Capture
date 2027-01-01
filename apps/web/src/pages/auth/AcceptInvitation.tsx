import { Controller, useForm } from 'react-hook-form';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { SELF_REQUESTABLE_COMPANY_ROLES, getOrgCategory, type CompanyRole } from '@engineeringos/types';
import { AuthLayout } from './AuthLayout';
import { acceptInvitation, getInvitation } from '../../lib/api/auth.api';
import { COMPANY_ROLE_LABELS, ORG_CATEGORY_LABELS } from '../../lib/constants/issue-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { useAuthStore } from '../../store/auth.store';
import { Input } from '../../components/ui/Field';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { CategoryRolePicker } from '../../components/ui/CategoryRolePicker';

interface FormValues {
  firstName: string;
  lastName: string;
  password: string;
  confirmPassword: string;
  requestedRole: CompanyRole;
}

export default function AcceptInvitation() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);

  const {
    register,
    control,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<FormValues>({ defaultValues: { requestedRole: 'client_representative' } });

  // Does this invitation already carry a position from the inviter? Then it is shown, not chosen.
  const invitation = useQuery({ queryKey: ['invitation', token], queryFn: () => getInvitation(token), enabled: Boolean(token), retry: false });
  const assigned = invitation.data?.position ?? null;

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      acceptInvitation({
        token,
        firstName: values.firstName,
        lastName: values.lastName,
        password: values.password,
        ...(assigned ? {} : { requestedRole: values.requestedRole }),
      }),
    onSuccess: (result) => {
      setSession(result.tokens, result.user);
      // A position that still needs an admin's approval lands on the pending screen; one a super admin assigned
      // goes straight in.
      navigate(result.user.pendingApproval ? '/pending-approval' : '/projects', { replace: true });
    },
  });

  if (!token) {
    return (
      <AuthLayout title="Invalid invitation" subtitle="This invitation link is missing its token.">
        <p className="text-sm text-ink-300">
          Ask your company administrator to resend your invitation.
        </p>
      </AuthLayout>
    );
  }

  if (invitation.isError) {
    return (
      <AuthLayout title="Invitation not available" subtitle="This invitation cannot be used.">
        <Alert tone="danger">{apiErrorMessage(invitation.error)}</Alert>
      </AuthLayout>
    );
  }
  if (invitation.isLoading) return <AuthLayout title="Accept your invitation" subtitle="Checking your invitation…"><span /></AuthLayout>;

  return (
    <AuthLayout title="Accept your invitation" subtitle="Set up your account to join your company's workspace.">
      <form onSubmit={handleSubmit((values) => mutation.mutate(values))} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Input
            label="First name"
            error={errors.firstName?.message}
            {...register('firstName', { required: 'Required', minLength: { value: 2, message: 'Too short' } })}
          />
          <Input
            label="Last name"
            error={errors.lastName?.message}
            {...register('lastName', { required: 'Required', minLength: { value: 2, message: 'Too short' } })}
          />
        </div>

        {assigned ? (
          <div className="space-y-2" data-testid="assigned-position">
            <div className="text-xs text-ink-500">Team</div>
            <div className="field-input !cursor-default opacity-80">{ORG_CATEGORY_LABELS[getOrgCategory(assigned)]}</div>
            <div className="text-xs text-ink-500 pt-2">Your position</div>
            <div className="field-input !cursor-default opacity-80">{COMPANY_ROLE_LABELS[assigned as CompanyRole]}</div>
            <p className="text-xs text-ink-500">Set by the person who invited you. It cannot be changed here.</p>
          </div>
        ) : (
          <Controller
            control={control}
            name="requestedRole"
            rules={{ required: true }}
            render={({ field }) => (
              <CategoryRolePicker
                  roleLabel="Your position"
                  hint="An administrator will review and approve this before you get access"
                  roles={SELF_REQUESTABLE_COMPANY_ROLES}
                  ref={field.ref}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
            )}
          />
        )}

        <Input
          label="Password"
          type="password"
          placeholder="At least 12 characters"
          error={errors.password?.message}
          {...register('password', { required: 'Password is required', minLength: { value: 12, message: 'At least 12 characters' } })}
        />

        <Input
          label="Confirm password"
          type="password"
          error={errors.confirmPassword?.message}
          {...register('confirmPassword', {
            required: 'Please confirm your password',
            validate: (v) => v === watch('password') || 'Passwords do not match',
          })}
        />

        {mutation.isError && <Alert tone="danger">{apiErrorMessage(mutation.error)}</Alert>}

        <Button type="submit" className="w-full" loading={mutation.isPending}>
          {mutation.isPending ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
    </AuthLayout>
  );
}
