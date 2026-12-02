# Privacy and Legal Readiness Checklist (for legal review)

Date: 2 December 2026. This is an information-gathering checklist, not legal advice. It contains no draft legal terms and invents no company details. A qualified lawyer must decide what applies and write the documents.

## 1. Launch blockers for external commercial use

Recorded as blockers. Public marketing that drives signups should not go live until each is resolved or formally waived by the owner.

1. L1. No Privacy Policy exists. The repository's own launch-readiness document records that no privacy policy, terms or data-processing documentation is present.
2. L2. No Terms of Service exist.
3. L3. No support contact, escalation path or incident process is defined (same document).
4. L4. Backup and restore is not confirmed (same document).
5. L5. The database-role isolation gap recorded in the readiness document is unresolved there; confirm current status.
6. L6. The official legal entity details have not been supplied (needed for both documents and for the About page).

## 2. Information the lawyer will need from the owner

1. Legal entity: legal name, registration number, registered address, jurisdiction of incorporation, trading names, contact email and telephone, a privacy or data-protection contact.
2. Target markets and customers: UAE first, then Saudi Arabia, GCC, Europe and others. Counsel decides which regimes apply (candidates to be confirmed by counsel include UAE federal data protection law, DIFC and ADGM regimes if relevant, Saudi PDPL, and the EU GDPR for European users).
3. Commercial model: free trial, subscription, pricing, billing provider (the code contains Stripe-related configuration), invoicing, refunds, term and renewal.
4. Customer types and contracts: business-only or also individuals; whether customers sign their own agreements or a data processing agreement.

## 3. Data the product handles (from the repository; to be confirmed)

Counsel should review each category, who is the controller and who is the processor, purpose, lawful basis, retention and location.

1. Account data: names, emails, roles, password hashes, invitations, signup codes, approval status.
2. Project and site data: projects, buildings, levels, rooms, drawings, documents, RFIs, issues, snags, NCRs, submittals, transmittals, reports, comments and messages.
3. Media: 360° photos, photos, video, screenshots, with timestamps and GPS tags from the mobile capture app.
4. BIM models (IFC files) and derived element data.
5. Notifications: email, web push, and WhatsApp (scaffolded, inert).
6. AI assistant: content sent to a third-party AI provider and a vector store for retrieval; provider terms, retention, and whether customer data is used for training must be checked.
7. Telemetry and monitoring: web-vitals, tracing, audit logs.
8. Cookies and local storage: a session refresh cookie, a theme preference in local storage, service worker for push; assess whether consent notices are needed in target markets.
9. Workforce and time-tracking module (devices, activities, screenshots, productivity): employee-monitoring data carries heightened legal sensitivity in many jurisdictions. Not publicised; needs specific legal review before any customer use.
10. External share links: token-gated RFI, report and document links accessible without an account.

## 4. Subprocessors and locations (from render.yaml and code; to be confirmed)

Hosting and database on Render (region listed as Oregon, United States); object storage on Cloudflare R2; AI provider; email provider (SMTP, not yet chosen); billing provider; any monitoring vendor. Cross-border transfer mechanisms and a published subprocessor list need legal input.

## 5. Privacy Policy: sections to be drafted by counsel

1. Who we are and how to contact us (controller identity, privacy contact).
2. What personal data we collect, by category (section 3), and from whom (customer, its users, third parties on share links).
3. Why we use it and the lawful basis for each purpose.
4. Roles: when we act as controller versus processor for customer project data.
5. Sharing and subprocessors (section 4).
6. International transfers and safeguards.
7. Retention and deletion, including backups and account closure.
8. Security measures (stated only as verified).
9. Data subject rights and how to exercise them, complaint routes.
10. Cookies, local storage and similar technologies.
11. AI features: what is sent to an AI provider and how it is used.
12. Location data from mobile capture.
13. Children: not intended for minors (confirm).
14. Changes to the policy, effective date, version history.

## 6. Terms of Service: sections to be drafted by counsel

1. Parties and acceptance; who may open an account (business use, authority to bind the company).
2. Service description and modules, including any Beta labels and no guarantee for Roadmap items.
3. Accounts, roles, approval process, signup codes, security of credentials.
4. Acceptable use and prohibited content.
5. Customer data: ownership, licence to operate the service, responsibility for lawful capture and consent of people photographed.
6. Intellectual property and feedback.
7. Fees, billing, taxes, trials, renewal, cancellation, refunds.
8. Availability, support and service levels (none are defined today).
9. Security, backups and incident notification.
10. AI features: accuracy limits, human review, third-party provider terms.
11. Third-party integrations and share links.
12. Warranties and disclaimers; limitation of liability; indemnities.
13. Suspension and termination; data return and deletion.
14. Governing law, jurisdiction and dispute resolution.
15. Changes to terms, notices, contact details.

## 7. Related documents to consider

Data processing agreement for business customers; subprocessor list; acceptable use policy; cookie notice; security overview; information on employee-monitoring configuration if the workforce module is ever offered; accessibility statement; support and incident contact page.

## 8. Website items blocked on this checklist

The Privacy Policy and Terms pages, the footer links to them, the About page content, and any signup-driving call to action. The privacy and terms pages must exist before the SEO launch; they have not been created and no text has been drafted.
