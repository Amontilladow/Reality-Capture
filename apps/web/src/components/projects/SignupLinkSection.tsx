import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSignupCode, regenerateSignupCode } from '../../lib/api/tenancy.api';
import { apiErrorMessage } from '../../lib/api/client';

// The company's sign-up link: anyone who opens it can request an account
// in this company (clients, PMC, consultants, contractors, staff). They
// choose their team and position; nobody gets in until a Super Admin
// approves them. Gated server-side to super_admin (TenancyController):
// the code is a credential, so only render this for a Super Admin.
export function SignupLinkSection() {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const codeQuery = useQuery({ queryKey: ['signup-code'], queryFn: getSignupCode });
  const regenerateMutation = useMutation({
    mutationFn: regenerateSignupCode,
    onSuccess: () => { setConfirming(false); return queryClient.invalidateQueries({ queryKey: ['signup-code'] }); },
  });

  const code = codeQuery.data?.signupCode;
  const signupLink = code ? `${window.location.origin}/signup?code=${code}` : null;

  async function copyLink() {
    if (!signupLink) return;
    await navigator.clipboard.writeText(signupLink);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-ink-100">Company-wide sign-up link (the same for every project)</h3>
        <p className="text-xs text-ink-500 mt-2">
          This link adds a person to the company only, not to any project. To bring someone onto a project, use that project’s own join link above.
          They choose their team and position when signing up, then wait for your approval
          (under <strong className="text-ink-300">Pending approvals</strong>).
          {code && <> Company code: <span className="font-mono text-ink-100">{code}</span></>}
        </p>
      </div>

      {codeQuery.isLoading && <p className="text-sm text-ink-500">Loading…</p>}

      {code ? (
        <div className="flex flex-col sm:flex-row gap-2">
          <input readOnly value={signupLink ?? ''} aria-label="Sign-up link" className="field-input flex-1 text-xs font-mono" onFocus={(e) => e.target.select()} />
          <button type="button" onClick={copyLink} className="btn-primary !px-4 !py-2 shrink-0">
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
      ) : !codeQuery.isLoading && (
        <p className="text-sm text-ink-500">No sign-up link yet. Create one below.</p>
      )}

      {regenerateMutation.isError && <p className="field-error">{apiErrorMessage(regenerateMutation.error)}</p>}

      {confirming ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-300">
          <span>Every company link already sent, for all projects, stops working.</span>
          <button type="button" className="btn-primary !px-4 !py-2" disabled={regenerateMutation.isPending} onClick={() => regenerateMutation.mutate()}>
            {regenerateMutation.isPending ? 'Working…' : 'Yes, replace it'}
          </button>
          <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => (code ? setConfirming(true) : regenerateMutation.mutate())}
          className={code ? 'text-xs text-ink-500 hover:text-ink-100 underline underline-offset-2' : 'btn-primary'}
          disabled={regenerateMutation.isPending}
        >
          {code ? 'Replace company link (the old one stops working)' : 'Create sign-up link'}
        </button>
      )}
    </div>
  );
}
