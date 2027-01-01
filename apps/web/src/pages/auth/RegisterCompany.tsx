import { useForm } from 'react-hook-form';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { AuthLayout } from './AuthLayout';
import { login, registerCompany } from '../../lib/api/auth.api';
import { apiErrorMessage } from '../../lib/api/client';
import { useAuthStore } from '../../store/auth.store';
import { Input } from '../../components/ui/Field';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';

interface FormValues {
  companyName: string;
  slug: string;
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmPassword: string;
  inviteToken: string;
}

// "Acme Contracting LLC" -> "acme-contracting-llc": the company's short
// web name, which the API requires to be lowercase letters, numbers and
// hyphens (3-100 chars) and unique.
function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

// Invite-only: creates a new company and its first account, which becomes the
// company's Super Admin, then signs straight in. Needs the one-time invitation
// token the platform operator issued for this email address. Everyone else joins afterwards by
// invitation or the company's sign-up code.
export default function RegisterCompany() {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  // The invitation link the operator sends carries the token: /register-company?invite=<token>
  const [searchParams] = useSearchParams();
  const inviteFromUrl = searchParams.get('invite') ?? '';

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    getFieldState,
    formState: { errors },
  } = useForm<FormValues>({ defaultValues: { slug: '', inviteToken: inviteFromUrl } });

  const mutation = useMutation({
    mutationFn: async (v: FormValues) => {
      await registerCompany({
        companyName: v.companyName.trim(),
        slug: v.slug,
        adminEmail: v.email.trim(),
        adminFirstName: v.firstName.trim(),
        adminLastName: v.lastName.trim(),
        adminPassword: v.password,
        inviteToken: v.inviteToken.trim(),
      });
      return login({ email: v.email.trim(), password: v.password });
    },
    onSuccess: (result) => {
      setSession(result.tokens, result.user);
      navigate('/projects', { replace: true });
    },
  });

  const companyField = register('companyName', { required: 'Required', minLength: { value: 2, message: 'Too short' } });

  return (
    <AuthLayout title="Register your company" subtitle="Company registration is by invitation. Use the link or token you were sent; you’ll be the Super Admin.">
      <form onSubmit={handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
        <Input
          label="Invitation token"
          hint="Sent to you by the platform operator. Register with the same email address the invitation was issued for."
          autoComplete="off"
          error={errors.inviteToken?.message}
          {...register('inviteToken', { required: 'An invitation token is required', minLength: { value: 32, message: 'That does not look like a valid token' } })}
        />
        <Input
          label="Company name"
          placeholder="e.g. Acme Contracting"
          error={errors.companyName?.message}
          {...companyField}
          onChange={(e) => {
            void companyField.onChange(e);
            // Keep the web name in step with the company name until the
            // person edits the web name themselves.
            if (!getFieldState('slug').isDirty) setValue('slug', slugify(e.target.value), { shouldValidate: true });
          }}
        />
        <Input
          label="Company web name"
          hint="Lowercase letters, numbers and hyphens. Must be unique."
          error={errors.slug?.message}
          {...register('slug', {
            required: 'Required',
            minLength: { value: 3, message: 'At least 3 characters' },
            maxLength: { value: 100, message: 'At most 100 characters' },
            pattern: { value: /^[a-z0-9-]+$/, message: 'Lowercase letters, numbers and hyphens only' },
          })}
        />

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
          label="Work email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          error={errors.email?.message}
          {...register('email', { required: 'Required' })}
        />
        <Input
          label="Password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 12 characters"
          error={errors.password?.message}
          {...register('password', { required: 'Required', minLength: { value: 12, message: 'At least 12 characters' } })}
        />
        <Input
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          {...register('confirmPassword', {
            required: 'Required',
            validate: (v) => v === watch('password') || 'Passwords do not match',
          })}
        />

        {mutation.isError && <Alert tone="danger">{apiErrorMessage(mutation.error)}</Alert>}

        <Button type="submit" className="w-full" loading={mutation.isPending}>
          {mutation.isPending ? 'Creating company…' : 'Create company'}
        </Button>
      </form>

      <p className="text-sm text-ink-500 mt-6 text-center">
        Joining an existing company? <Link to="/signup" className="text-blueprint hover:text-blueprint-hover">Sign up with its code</Link>
        {' · '}
        <Link to="/login" className="text-blueprint hover:text-blueprint-hover">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
