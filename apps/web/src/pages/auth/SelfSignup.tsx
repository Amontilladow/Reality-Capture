import { Controller, useForm } from 'react-hook-form';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { SELF_REQUESTABLE_COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';
import { AuthLayout } from './AuthLayout';
import { getSignupInfo, selfSignup } from '../../lib/api/auth.api';
import { apiErrorMessage } from '../../lib/api/client';
import { useAuthStore } from '../../store/auth.store';
import { Input } from '../../components/ui/Field';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { CategoryRolePicker } from '../../components/ui/CategoryRolePicker';

interface FormValues {
  signupCode: string;
  organizationName: string;
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmPassword: string;
  requestedRole: CompanyRole;
}

// Distinct from AcceptInvitation: there's no pre-created placeholder row or
// per-email token here; the company-wide signup code (shared by an admin,
// e.g. via a link containing ?code=...) is the only credential, and this
// creates a brand new account directly in one step rather than "claiming" a
// row an admin already set up. Same end state either way: the account lands
// on /pending-approval until a company_admin/super_admin approves it.
export default function SelfSignup() {
  const [searchParams] = useSearchParams();
  const codeFromUrl = searchParams.get('code') ?? '';
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);

  const {
    register,
    control,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<FormValues>({ defaultValues: { signupCode: codeFromUrl, requestedRole: 'client_representative' } });

  // A company created by the platform owner has a locked code: its name is filled in and cannot be changed, and the
  // person does not choose a position (the company's super admin sets it). Other companies keep the full form.
  const typedCode = (watch('signupCode') ?? '').trim();
  const info = useQuery({ queryKey: ['signup-info', typedCode], queryFn: () => getSignupInfo(typedCode), enabled: typedCode.length >= 6, retry: false });
  const locked = info.data?.locked === true;

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      selfSignup({
        signupCode: values.signupCode.trim(),
        ...(locked ? {} : { organizationName: values.organizationName }),
        firstName: values.firstName,
        lastName: values.lastName,
        email: values.email,
        password: values.password,
        ...(locked ? {} : { requestedRole: values.requestedRole }),
      }),
    onSuccess: (result) => {
      setSession(result.tokens, result.user);
      navigate('/pending-approval', { replace: true });
    },
  });

  return (
    <AuthLayout title="Create your account" subtitle="Join your company’s Reality Capture workspace.">
      <form onSubmit={handleSubmit((values) => mutation.mutate(values))} className="space-y-4">
        <Input
          label="Company signup code"
          className="font-mono"
          placeholder="e.g. 7K2M9XQP"
          error={errors.signupCode?.message}
          {...register('signupCode', { required: 'Ask your company administrator for this code' })}
        />

        {locked && (
          <div className="space-y-4">
            <Input label="Company" value={info.data?.companyName ?? ''} readOnly disabled hint="Set by your company; it cannot be changed" />
            <p className="text-xs text-ink-500">Your company administrator will set your position when they approve your account.</p>
          </div>
        )}

        {!locked && (
        <div className="space-y-4">
          <Input
            label="Organization name"
            placeholder="e.g. AECOM"
            hint="Your employer, not M4OS's company"
            error={errors.organizationName?.message}
            {...register('organizationName', { required: 'Required', minLength: { value: 2, message: 'Too short' } })}
          />
          <Controller
            control={control}
            name="requestedRole"
            rules={{ required: true }}
            render={({ field }) => (
              <CategoryRolePicker
                roleLabel="Requested role"
                hint="An admin reviews this before you get access"
                roles={SELF_REQUESTABLE_COMPANY_ROLES}
                ref={field.ref}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
              />
            )}
          />
        </div>
        )}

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

        <Input
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@yourcompany.com"
          error={errors.email?.message}
          {...register('email', { required: 'Email is required' })}
        />

        <Input
          label="Password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 12 characters"
          error={errors.password?.message}
          {...register('password', { required: 'Password is required', minLength: { value: 12, message: 'At least 12 characters' } })}
        />

        <Input
          label="Confirm password"
          type="password"
          autoComplete="new-password"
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

      <p className="text-sm text-ink-500 mt-6 text-center">
        Already have an account? <Link to="/login" className="text-blueprint hover:text-blueprint-hover">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
