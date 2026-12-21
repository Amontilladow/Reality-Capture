import { PageHeader } from '../components/layout/PageHeader';
import { ContactSupportBody } from '../components/contact/ContactForm';
import { useAuthStore } from '../store/auth.store';

export default function ContactSupportPage() {
  const user = useAuthStore((s) => s.user);
  const name = user ? `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() : undefined;
  return (
    <>
      <PageHeader eyebrow="Workspace" title="Contact & support" subtitle="Questions, feedback or a request for your company account." />
      <ContactSupportBody prefill={{ name: name || undefined, email: user?.email }} />
    </>
  );
}
