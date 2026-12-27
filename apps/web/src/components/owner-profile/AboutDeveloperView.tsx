import type { ReactNode } from 'react';
import type { OwnerProfilePublicView } from '@engineeringos/types';

// The About the Developer page body, shared by the public page and the owner's preview.
//
// mode 'preview' (owner only): every empty field shows as a clearly marked placeholder, so the owner sees exactly
// what is still missing. mode 'public': empty fields and sections are left out, so a placeholder can never appear
// on the public page. Nothing here invents a personal fact; every word comes from the owner's saved profile.

export type AboutDeveloperMode = 'preview' | 'public';

export function Placeholder({ children }: { children: ReactNode }) {
  return (
    <span data-placeholder="true" className="inline-block rounded border border-dashed border-warn/60 bg-warn/10 px-2 text-sm text-warn">
      Placeholder: {children}
    </span>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="panel p-6 sm:p-8 space-y-4">
      <h2 id={id} className="text-xl font-bold tracking-tight text-ink-100 font-display">{title}</h2>
      {children}
    </section>
  );
}

const has = (s: string | undefined | null) => !!s && s.trim() !== '';

export function AboutDeveloperView({
  profile,
  mode,
  photoUrl,
  cvUrl,
}: {
  profile: OwnerProfilePublicView;
  mode: AboutDeveloperMode;
  photoUrl?: string | null;
  cvUrl?: string | null;
}) {
  const preview = mode === 'preview';
  const text = (value: string, label: string) => (has(value) ? value : preview ? <Placeholder>{label}</Placeholder> : null);
  const profileBlocks = profile.profile.filter((p) => preview || has(p.text));
  const showExperience = preview || profile.experience.length > 0;
  const showAchievements = profile.achievements.length > 0 || preview;
  const showProduct = preview || has(profile.productVision) || has(profile.productMotivation) || has(profile.productUrl);
  const showContact = preview || has(profile.contactEmail) || has(profile.linkedinUrl) || has(profile.contactLinkUrl);

  return (
    <div className="space-y-6">
      {/* A. Hero */}
      <header className="panel p-6 sm:p-10">
        <div className="flex flex-col sm:flex-row gap-6 sm:items-center">
          <div className="shrink-0">
            {profile.hasPhoto && photoUrl ? (
              <img src={photoUrl} alt={`Photograph of ${profile.displayName}`} className="w-32 h-32 sm:w-40 sm:h-40 rounded-full object-cover border border-ink-100/10" />
            ) : preview ? (
              <div className="w-32 h-32 sm:w-40 sm:h-40 rounded-full border-2 border-dashed border-warn/60 bg-warn/10 flex items-center justify-center text-center text-xs text-warn p-4">
                Placeholder: professional photograph
              </div>
            ) : null}
          </div>
          <div className="space-y-2 min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-blueprint">About the Developer</p>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-ink-100 font-display">{profile.displayName}</h1>
            {has(profile.position) && <p className="text-base font-semibold text-ink-300">{profile.position}</p>}
            <p className="text-lg text-ink-100">{text(profile.headline, 'professional headline')}</p>
            <div className="text-sm text-ink-300 max-w-measure whitespace-pre-line">{text(profile.introduction, 'short executive introduction')}</div>
            <div className="flex flex-wrap gap-2 pt-2">
              {profile.hasCv && cvUrl ? (
                <a href={cvUrl} className="btn-primary" rel="noopener" download>Download CV (PDF)</a>
              ) : profile.hasCv && preview ? (
                <span className="btn-primary" aria-disabled="true">Download CV (PDF)</span>
              ) : preview ? (
                <span className="btn-secondary opacity-70" aria-disabled="true">Download CV (no CV uploaded yet)</span>
              ) : null}
              {has(profile.linkedinUrl) ? (
                <a href={profile.linkedinUrl} className="btn-secondary" target="_blank" rel="noopener noreferrer">LinkedIn</a>
              ) : preview ? <Placeholder>LinkedIn profile link</Placeholder> : null}
            </div>
          </div>
        </div>
      </header>

      {/* B. Professional profile */}
      {profileBlocks.length > 0 && (
        <Section id="about-profile" title="Professional profile">
          <dl className="space-y-4">
            {profileBlocks.map((p) => (
              <div key={p.topic}>
                <dt className="text-sm font-semibold text-ink-100">{p.topic}</dt>
                <dd className="text-sm text-ink-300 whitespace-pre-line">{text(p.text, `your own words on ${p.topic.toLowerCase()}`)}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      {/* C. Professional experience */}
      {showExperience && (
        <Section id="about-experience" title="Professional experience">
          {profile.experience.length === 0 && preview && <Placeholder>add your employers, positions, dates, responsibilities and achievements</Placeholder>}
          <ol className="relative border-l border-ink-100/10 ml-2 space-y-6">
            {profile.experience.map((e, i) => (
              <li key={`${e.employer}-${i}`} className="pl-6">
                <span aria-hidden="true" className="absolute -left-1 mt-2 w-2 h-2 rounded-full bg-blueprint" />
                <h3 className="text-base font-semibold text-ink-100">{text(e.position, 'position')}</h3>
                <p className="text-sm text-ink-300">
                  {text(e.employer, 'employer')}
                  {has(e.location) && <> · {e.location}</>}
                </p>
                <p className="text-xs text-ink-500 tabular-nums">
                  {has(e.startDate) || has(e.endDate) || e.current
                    ? `${e.startDate || '?'} – ${e.current ? 'Present' : e.endDate || '?'}`
                    : preview ? <Placeholder>dates</Placeholder> : null}
                </p>
                {e.responsibilities.length > 0 && (
                  <ul className="list-disc pl-6 pt-2 space-y-2 text-sm text-ink-300">{e.responsibilities.map((r) => <li key={r}>{r}</li>)}</ul>
                )}
                {e.achievements.length > 0 && (
                  <div className="pt-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Achievements</p>
                    <ul className="list-disc pl-6 space-y-2 text-sm text-ink-300">{e.achievements.map((a) => <li key={a}>{a}</li>)}</ul>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </Section>
      )}

      {showAchievements && (
        <Section id="about-achievements" title="Professional achievements">
          {profile.achievements.length === 0 ? <Placeholder>achievements you want to show</Placeholder> : (
            <ul className="list-disc pl-6 space-y-2 text-sm text-ink-300">{profile.achievements.map((a) => <li key={a}>{a}</li>)}</ul>
          )}
        </Section>
      )}

      {/* D. Areas of expertise */}
      {profile.expertise.length > 0 && (
        <Section id="about-expertise" title="Areas of expertise">
          <ul className="flex flex-wrap gap-2">
            {profile.expertise.map((x) => (
              <li key={x} className="rounded-full border border-ink-100/10 bg-base-800 px-4 py-2 text-sm text-ink-100">{x}</li>
            ))}
          </ul>
        </Section>
      )}

      {/* E. M4OS: the product */}
      {showProduct && (
        <Section id="about-product" title="M4OS: the product">
          <p className="text-sm text-ink-300 max-w-measure">M4OS is an engineering operations platform for construction companies.</p>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-ink-100">Vision</h3>
            <p className="text-sm text-ink-300 whitespace-pre-line max-w-measure">{text(profile.productVision, 'the vision for M4OS, in your words')}</p>
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-ink-100">Why I built it</h3>
            <p className="text-sm text-ink-300 whitespace-pre-line max-w-measure">{text(profile.productMotivation, 'the motivation behind M4OS, in your words')}</p>
          </div>
          {has(profile.productUrl) && <a href={profile.productUrl} className="text-sm font-semibold text-blueprint hover:underline" rel="noopener">Visit the M4OS website</a>}
        </Section>
      )}

      {/* G. Contact */}
      {showContact && (
        <Section id="about-contact" title="Contact">
          <ul className="space-y-2 text-sm text-ink-300">
            {(preview || has(profile.contactEmail)) && <li>Email: {has(profile.contactEmail) ? <a className="text-blueprint hover:underline" href={`mailto:${profile.contactEmail}`}>{profile.contactEmail}</a> : <Placeholder>professional email</Placeholder>}</li>}
            {(preview || has(profile.linkedinUrl)) && <li>LinkedIn: {has(profile.linkedinUrl) ? <a className="text-blueprint hover:underline" href={profile.linkedinUrl} target="_blank" rel="noopener noreferrer">Profile</a> : <Placeholder>LinkedIn profile link</Placeholder>}</li>}
            {(preview || has(profile.contactLinkUrl)) && (
              <li>{has(profile.contactLinkUrl)
                ? <a className="text-blueprint hover:underline" href={profile.contactLinkUrl} target="_blank" rel="noopener noreferrer">{profile.contactLinkLabel || 'Contact'}</a>
                : <Placeholder>optional contact link</Placeholder>}</li>
            )}
          </ul>
        </Section>
      )}
    </div>
  );
}
