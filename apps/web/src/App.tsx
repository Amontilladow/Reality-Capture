import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { RealityGate } from './components/layout/RealityGate';
import { ProtectedRoute } from './components/ProtectedRoute';
import { useSessionBootstrap } from './lib/hooks/use-session-bootstrap';
import { useAppFonts } from './lib/hooks/use-app-fonts';
import { useWebVitalsGate } from './lib/hooks/use-web-vitals-gate';
import { LegacyWorkforceRedirect } from './components/LegacyWorkforceRedirect';
import { RouteLoading } from './components/RouteLoading';
import { RequireSuperAdmin } from './components/RequireSuperAdmin';
import { RequirePlatformOwner } from './components/RequirePlatformOwner';
import { useAuthStore } from './store/auth.store';
import { usePlatformOwnerStatus } from './lib/hooks/use-platform-owner';
import { isOwnerEntryHost, ownerEntryTarget, OWNER_HOME } from './lib/owner-entry';

// The public landing page is the first screen for signed-out visitors, so it
// stays in the main bundle. Every other page is its own lazily-loaded chunk: a
// user downloads only the pages they open.
//
// Homepage speed (website upgrade, 26 Dec 2026): the app shell (sidebar,
// chat, assistant mascot, live notifications over socket.io) and the sign-in
// page used to be in that main bundle too, so every visitor to www.m4os.com
// downloaded ~700 kB of application code before the page could respond. They
// are now chunks of their own; the shell loads with the first app page and
// sign-in is fetched in the background once the home page is idle
// (lib/prefetch-routes.ts), so opening it stays instant.
import PublicLandingPage from './pages/PublicLandingPage';
const Login = lazy(() => import('./pages/auth/Login'));
const AppShell = lazy(() => import('./components/layout/AppShell').then((m) => ({ default: m.AppShell })));
const HelpWindowLayout = lazy(() => import('./components/layout/HelpWindowLayout').then((m) => ({ default: m.HelpWindowLayout })));
const ProductPage = lazy(() => import('./marketing/pages/ProductPage'));
const RealityCapturePage = lazy(() => import('./marketing/pages/RealityCapturePage'));
const ResourcesPage = lazy(() => import('./marketing/pages/ResourcesPage'));
const EngineeringOperationsPlatformArticle = lazy(() => import('./marketing/pages/EngineeringOperationsPlatformArticle'));
const DrawingManagementPage = lazy(() => import('./marketing/pages/DrawingManagementPage'));
const BimCoordinationPage = lazy(() => import('./marketing/pages/BimCoordinationPage'));
const ConstructionProjectManagementPage = lazy(() => import('./marketing/pages/ConstructionProjectManagementPage'));
const StatusPage = lazy(() => import('./marketing/pages/StatusPage'));
const DemoPage = lazy(() => import('./marketing/pages/DemoPage'));
const DevelopersPage = lazy(() => import('./marketing/pages/DevelopersPage'));
const ForgotPassword = lazy(() => import('./pages/auth/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/auth/ResetPassword'));
const AcceptInvitation = lazy(() => import('./pages/auth/AcceptInvitation'));
const SelfSignup = lazy(() => import('./pages/auth/SelfSignup'));
const RegisterCompany = lazy(() => import('./pages/auth/RegisterCompany'));
const PendingApproval = lazy(() => import('./pages/PendingApproval'));
const RfiExternalPage = lazy(() => import('./pages/external/RfiExternalPage'));
const QrLinkPage = lazy(() => import('./pages/external/QrLinkPage'));
const ProgressReportExternalPage = lazy(() => import('./pages/external/ProgressReportExternalPage'));
const DocumentExternalPage = lazy(() => import('./pages/external/DocumentExternalPage'));
const SharePage = lazy(() => import('./pages/documents/SharePage'));
const ConverterPage = lazy(() => import('./pages/ConverterPage'));
const PdfForgePage = lazy(() => import('./pages/PdfForgePage'));

const ProjectList = lazy(() => import('./pages/projects/ProjectList'));
const NexusChooser = lazy(() => import('./pages/nexus/NexusChooser'));
const AmnexChooser = lazy(() => import('./pages/amnex/AmnexChooser'));
const AmnexPage = lazy(() => import('./pages/amnex/AmnexPage'));
const FormaPage = lazy(() => import('./pages/products/FormaPage'));
const FormaChooser = lazy(() => import('./pages/products/FormaChooser'));
const RealityChooser = lazy(() => import('./pages/captures/RealityChooser'));
const FormaStudio = lazy(() => import('./pages/products/studio/FormaStudio'));
const ScaffoldStudio = lazy(() => import('./pages/products/studio/ScaffoldStudio'));
const WallStudio = lazy(() => import('./pages/products/studio/WallStudio'));
const ProjectDetail = lazy(() => import('./pages/projects/ProjectDetail'));
const IssuesPage = lazy(() => import('./pages/issues/IssuesPage'));
const RfisLandingPage = lazy(() => import('./pages/rfis/RfisLandingPage'));
const RfisPage = lazy(() => import('./pages/rfis/RfisPage'));
const RfiDetailPage = lazy(() => import('./pages/rfis/RfiDetailPage'));
const SnaggingPage = lazy(() => import('./pages/issues/SnaggingPage'));
const SubmittalsPage = lazy(() => import('./pages/documents/SubmittalsPage'));
const DocumentsPage = lazy(() => import('./pages/documents/DocumentsPage'));
const TransmittalsPage = lazy(() => import('./pages/documents/TransmittalsPage'));
const QaInspectionsPage = lazy(() => import('./pages/qaqc/QaInspectionsPage'));
const QaqcLandingPage = lazy(() => import('./pages/qaqc/QaqcLandingPage'));
const QaqcListPage = lazy(() => import('./pages/qaqc/QaqcListPage'));
const QaqcDetailPage = lazy(() => import('./pages/qaqc/QaqcDetailPage'));
const ProgressReportPage = lazy(() => import('./pages/projects/ProgressReportPage'));
const AssistantPage = lazy(() => import('./pages/AssistantPage'));
const ReportsPage = lazy(() => import('./pages/projects/ReportsPage'));
const RiskPage = lazy(() => import('./pages/projects/RiskPage'));
const NexusPage = lazy(() => import('./pages/nexus/NexusPage'));
const MessagesPage = lazy(() => import('./pages/MessagesPage'));
const MyTasksPage = lazy(() => import('./pages/MyTasksPage'));
const RequestsPage = lazy(() => import('./pages/RequestsPage'));
const MyCalendarPage = lazy(() => import('./pages/meetings/MyCalendarPage'));
const SavedItemsPage = lazy(() => import('./pages/documents/SavedItemsPage'));
const WorkforcePage = lazy(() => import('./pages/WorkforcePage'));
const DeveloperSettingsPage = lazy(() => import('./pages/settings/DeveloperSettingsPage'));
const AiSettingsPage = lazy(() => import('./pages/settings/AiSettingsPage'));
const SharePointIntegrationPage = lazy(() => import('./pages/settings/SharePointIntegrationPage'));
const MailIntakePage = lazy(() => import('./pages/settings/MailIntakePage'));
const EmailSettingsPage = lazy(() => import('./pages/settings/EmailSettingsPage'));
const MailPage = lazy(() => import('./pages/MailPage'));
const BuildLensPage = lazy(() => import('./pages/captures/BuildLensPage'));
const HelpPage = lazy(() => import('./pages/HelpPage'));
const ContactSupportPage = lazy(() => import('./pages/ContactSupportPage'));
const EngineeringLibraryPage = lazy(() => import('./pages/documents/EngineeringLibraryPage'));
const PrivateVaultPage = lazy(() => import('./pages/documents/PrivateVaultPage'));
const JoinProjectPage = lazy(() => import('./pages/projects/JoinProjectPage'));
const PlatformCompaniesPage = lazy(() => import('./pages/platform/PlatformCompaniesPage'));
const FutureUpdatesPage = lazy(() => import('./pages/platform/FutureUpdatesPage'));
const WebsiteAdminPage = lazy(() => import('./pages/platform/WebsiteAdminPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));

// These four pull in the heaviest dependencies in the app (Three.js +
// @thatopen/components + @thatopen/fragments for the two BIM routes,
// pdf.js for the drawing viewer) and are far from every user's most common
// path; lazy-loading them keeps those libraries out of the bundle every
// other route has to download and parse. Confirmed by hand: before this,
// the single main JS chunk was ~6.9MB (1.33MB gzipped) regardless of which
// page a user actually landed on first.
const Viewer360 = lazy(() => import('./pages/captures/Viewer360'));
const BimModelsPage = lazy(() => import('./pages/bim/BimModelsPage'));
const BimViewerPage = lazy(() => import('./pages/bim/BimViewerPage'));
const FloorPlanViewer = lazy(() => import('./pages/captures/FloorPlanViewer'));
// BuildLensTimelinePage reuses ThreeJsViewer (the same Three.js panorama
// renderer Viewer360 uses): lazy-loaded for the same bundle-splitting
// reason as the routes above. The BuildLens landing page has no such
// dependency and stays a normal eager import.
const BuildLensTimelinePage = lazy(() => import('./pages/captures/BuildLensTimelinePage'));
// "Buildlense Captures" (nav label; route/component keep the original
// "captures" name) is the camera-location plan-upload-and-pin tool; pulls
// in pdf.js via DrawingViewer just like FloorPlanViewer, so it's lazy-loaded
// the same way. Deliberately separate from FloorPlanViewer: Floor Plans is
// the Issues/Snags pin workflow and stays that way.
const CapturesPage = lazy(() => import('./pages/captures/CapturesPage'));
const RealityPage = lazy(() => import('./pages/captures/RealityPage'));
const SharedCapturePage = lazy(() => import('./pages/captures/SharedCapturePage'));
const CapturesPageClassic = lazy(() => import('./pages/captures/CapturesPageClassic'));
const BuildLensPageClassic = lazy(() => import('./pages/captures/BuildLensPageClassic'));
const BimModelsPageClassic = lazy(() => import('./pages/bim/BimModelsPageClassic'));
// Site Drawing Hub pulls in pdf.js too (SiteDrawingPdfViewer), same
// bundle-splitting reason as the routes above.
const SiteDrawingHubPage = lazy(() => import('./pages/documents/SiteDrawingHubPage'));
const GisPrepPage = lazy(() => import('./pages/GisPrepPage'));
const CadWorkstationsPage = lazy(() => import('./pages/CadWorkstationsPage'));
const ScanSharePage = lazy(() => import('./pages/external/ScanSharePage'));
const ScriptReaderPage = lazy(() => import('./pages/ScriptReaderPage'));
const MeetingsPage = lazy(() => import('./pages/meetings/MeetingsPage'));
const MeetingDetailPage = lazy(() => import('./pages/meetings/MeetingDetailPage'));
const GuestMeetingPage = lazy(() => import('./pages/external/GuestMeetingPage'));
const ReclaimPage = lazy(() => import('./pages/ReclaimPage'));
const RemoteDesktopPage = lazy(() => import('./pages/RemoteDesktopPage'));


// "/" used to redirect straight to /projects unconditionally, which meant
// an unauthenticated visitor landed on nothing before being bounced again
// to /login by ProtectedRoute; there was no public page to read first.
// Now: a signed-in visitor still goes straight into the app (unchanged
// behavior), and a signed-out visitor sees the public marketing page
// instead. Mirrors ProtectedRoute's own isHydrated wait (see auth.store.ts)
// so a fresh page load doesn't flash the marketing page for a split second
// before a valid session is confirmed.
function RootRoute() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const isHydrated = useAuthStore((s) => s.isHydrated);

  if (!isHydrated) return null;
  // The personal entry point (moe.m4os.com, off until VITE_OWNER_ENTRY_HOST is set): same app, same sign-in.
  if (isOwnerEntryHost(window.location.hostname)) return <OwnerEntryRoute signedIn={!!accessToken} />;
  if (accessToken) return <Navigate to="/projects" replace />;
  return <PublicLandingPage />;
}

// "/" on the personal host: sign in as usual, then the owner lands in the owner area and anyone else on their usual
// projects page. Presentation only; the owner area is guarded by the API.
function OwnerEntryRoute({ signedIn }: { signedIn: boolean }) {
  const target = ownerEntryTarget(signedIn, undefined);
  if (target.kind === 'login') return <Navigate to="/login" state={{ from: target.from }} replace />;
  return <OwnerEntrySignedIn />;
}

function OwnerEntrySignedIn() {
  const owner = usePlatformOwnerStatus();
  const target = ownerEntryTarget(true, owner.isError ? false : owner.data?.isOwner);
  if (target.kind === 'wait') return <RouteLoading />;
  if (target.kind === 'owner-home') return <Navigate to={`${OWNER_HOME.pathname}${OWNER_HOME.search}`} replace />;
  return <Navigate to="/projects" replace />;
}

export default function App() {
  // Re-establishes a session from the httpOnly refresh cookie once per full
  // page load; the access token is kept in memory only (see auth.store.ts)
  // and doesn't survive a reload on its own. ProtectedRoute waits on
  // isHydrated before deciding whether to redirect to /login. The refresh is
  // skipped for anonymous visitors on public marketing pages (see
  // lib/session-bootstrap.ts); every other route behaves exactly as before.
  useSessionBootstrap();
  // Inter loads on demand, only on application routes (lib/hooks/use-app-fonts.ts).
  useAppFonts();
  // Core Web Vitals monitoring (production only), skipped on anonymous public marketing pages.
  useWebVitalsGate();

  return (
    <Suspense fallback={<RouteLoading />}>
      <Routes>
        {/* Public marketing pages (prerendered at build time; registry in marketing/page-registry.ts) */}
        <Route path="/product" element={<ProductPage />} />
        <Route path="/product/reality-capture" element={<RealityCapturePage />} />
        <Route path="/resources" element={<ResourcesPage />} />
        <Route path="/resources/what-is-an-engineering-operations-platform" element={<EngineeringOperationsPlatformArticle />} />
        <Route path="/product/drawing-management" element={<DrawingManagementPage />} />
        <Route path="/product/bim-coordination" element={<BimCoordinationPage />} />
        <Route path="/product/construction-project-management" element={<ConstructionProjectManagementPage />} />
        <Route path="/status" element={<StatusPage />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route path="/developers" element={<DevelopersPage />} />

        {/* Public / auth routes */}
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/accept-invitation" element={<AcceptInvitation />} />
        <Route path="/signup" element={<SelfSignup />} />
        {/* Legacy OAuth return path; see components/LegacyWorkforceRedirect.tsx */}
        <Route path="/workforce" element={<LegacyWorkforceRedirect />} />
        <Route path="/register-company" element={<RegisterCompany />} />

        {/* No M4OS account, no session; the opaque token in the URL
            is the only credential. Deliberately outside ProtectedRoute/AppShell:
            nothing else in the app is reachable from here (see
            RfiExternalPage's own comment). */}
        <Route path="/rfi/external/:token" element={<RfiExternalPage />} />
        {/* Share-link / QR code landing page; opens without an account for "anyone with the link" links. */}
        <Route path="/q/:token" element={<QrLinkPage />} />
        <Route path="/m/:token" element={<GuestMeetingPage />} />
        <Route path="/progress-report/:token" element={<ProgressReportExternalPage />} />
        <Route path="/documents/external/:token" element={<DocumentExternalPage />} />

        {/* Peer-to-peer file transfer (apps/p2p-share widget); public so
            recipients without an account can open share links. */}
        <Route path="/share" element={<SharePage />} />

        {/* The 360 viewer and BIM viewer are full-bleed immersive views; no sidebar chrome */}
        <Route element={<ProtectedRoute />}>
          <Route path="/projects/:projectId/viewer/:locationId" element={<Viewer360 />} />
          <Route path="/projects/:projectId/bim/:modelId" element={<BimViewerPage />} />
        </Route>

        {/* Help & training opens in its own tab: authenticated, but full-width
            instead of inside the sidebar shell (HelpWindowLayout). */}
        <Route element={<ProtectedRoute />}>
          <Route element={<HelpWindowLayout />}>
            <Route path="/projects/help" element={<HelpPage />} />
          </Route>
        </Route>

        {/* Needs a valid token (ProtectedRoute) but no AppShell; this is the
            hard-gated dead end a pending-approval user is confined to. */}
        <Route element={<ProtectedRoute />}>
          <Route path="/pending-approval" element={<PendingApproval />} />
        </Route>

        {/* Everything else lives inside the app shell */}
        <Route element={<ProtectedRoute />}>
          <Route element={<AppShell />}>
            <Route path="/projects" element={<ProjectList />} />
            <Route path="/projects/products" element={<Navigate to="/projects" replace />} />
            <Route path="/projects/nexus" element={<NexusChooser />} />
            <Route path="/projects/reality" element={<RealityChooser />} />
            <Route path="/projects/amnex" element={<AmnexChooser />} />
            <Route path="/projects/products/forma" element={<RequirePlatformOwner><FormaChooser /></RequirePlatformOwner>} />
            <Route path="/projects/products/forma/tools" element={<RequirePlatformOwner><FormaPage /></RequirePlatformOwner>} />
            <Route path="/projects/products/forma/design" element={<RequirePlatformOwner><FormaStudio /></RequirePlatformOwner>} />
            <Route path="/projects/products/forma/scaffold" element={<RequirePlatformOwner><ScaffoldStudio /></RequirePlatformOwner>} />
            <Route path="/projects/products/forma/walls" element={<RequirePlatformOwner><WallStudio /></RequirePlatformOwner>} />
            {/* Photos shared into M4OS from another app (VYRA's "Send to M4OS"). */}
            <Route path="/share-capture" element={<SharedCapturePage />} />
            <Route path="/projects/messages" element={<MessagesPage />} />
            {/* Contact & support and Share files keep the app sidebar for
                signed-in people (user test 19 Dec 2026); recipients of a
                share link still use the public /share page. */}
            <Route path="/projects/contact" element={<ContactSupportPage />} />
            <Route path="/projects/share" element={<SharePage embedded />} />
            <Route path="/projects/converter" element={<ConverterPage />} />
            <Route path="/projects/reclaim" element={<ReclaimPage />} />
            <Route path="/projects/peditor" element={<PdfForgePage />} />
            {/* My workspace: personal, so reachable with or without a project
                in view; inside one, the calendar adds that project's deadlines. */}
            <Route path="/projects/my-tasks" element={<MyTasksPage />} />
            <Route path="/projects/requests" element={<RequestsPage />} />
            <Route path="/projects/my-calendar" element={<MyCalendarPage />} />
            <Route path="/projects/saved" element={<SavedItemsPage />} />
            <Route path="/projects/:projectId/my-tasks" element={<MyTasksPage />} />
            <Route path="/projects/:projectId/requests" element={<RequestsPage />} />
            <Route path="/projects/:projectId/my-calendar" element={<MyCalendarPage />} />
            <Route path="/projects/:projectId/saved" element={<SavedItemsPage />} />
            <Route path="/projects/workforce" element={<RequireSuperAdmin><WorkforcePage /></RequireSuperAdmin>} />
            <Route path="/projects/developer" element={<RequireSuperAdmin><RequirePlatformOwner><DeveloperSettingsPage /></RequirePlatformOwner></RequireSuperAdmin>} />
            <Route path="/projects/sharepoint-integration" element={<RequireSuperAdmin><SharePointIntegrationPage /></RequireSuperAdmin>} />
            <Route path="/projects/email-intake" element={<RequireSuperAdmin><MailIntakePage /></RequireSuperAdmin>} />
            <Route path="/projects/ai-settings" element={<AiSettingsPage />} />
            <Route path="/projects/email-settings" element={<EmailSettingsPage />} />
            <Route path="/mail" element={<MailPage />} />
            <Route path="/projects/library" element={<EngineeringLibraryPage />} />
            <Route path="/projects/vault" element={<PrivateVaultPage />} />
            <Route path="/projects/companies" element={<RequirePlatformOwner><PlatformCompaniesPage /></RequirePlatformOwner>} />
            <Route path="/projects/future-updates" element={<RequirePlatformOwner><FutureUpdatesPage /></RequirePlatformOwner>} />
            <Route path="/projects/website" element={<RequirePlatformOwner><WebsiteAdminPage /></RequirePlatformOwner>} />
            <Route path="/join-project" element={<JoinProjectPage />} />
            <Route path="/projects/:projectId/library" element={<EngineeringLibraryPage />} />
            <Route path="/projects/:projectId/vault" element={<PrivateVaultPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/projects/:projectId" element={<ProjectDetail />} />
            <Route path="/projects/:projectId/reality" element={<RealityGate on={<RealityPage />} off={<Navigate to="../captures" relative="path" replace />} />} />
            <Route path="/projects/:projectId/captures" element={<RealityGate on={<CapturesPage />} off={<CapturesPageClassic />} />} />
            <Route path="/projects/:projectId/drawings" element={<FloorPlanViewer />} />
            <Route path="/projects/:projectId/buildlens" element={<RealityGate on={<BuildLensPage />} off={<BuildLensPageClassic />} />} />
            <Route path="/projects/:projectId/buildlens/:locationId" element={<BuildLensTimelinePage />} />
            <Route path="/projects/:projectId/bim" element={<RealityGate on={<BimModelsPage />} off={<BimModelsPageClassic />} />} />
            <Route path="/projects/:projectId/issues" element={<IssuesPage />} />
            <Route path="/projects/:projectId/rfis" element={<RfisLandingPage />} />
            {/* Literal path segments, not a shared :view param; React
                Router ranks a static segment above a dynamic one, so these
                two always win over :rfiId below for the exact strings
                "main"/"subcontractor" (never a real RFI id, always a UUID). */}
            <Route path="/projects/:projectId/rfis/main" element={<RfisPage view="main" />} />
            <Route path="/projects/:projectId/rfis/subcontractor" element={<RfisPage view="subcontractor" />} />
            <Route path="/projects/:projectId/rfis/:rfiId" element={<RfiDetailPage />} />
            <Route path="/projects/:projectId/snagging" element={<SnaggingPage />} />
            <Route path="/projects/:projectId/submittals" element={<SubmittalsPage />} />
            <Route path="/projects/:projectId/documents" element={<DocumentsPage />} />
            <Route path="/projects/:projectId/transmittals" element={<TransmittalsPage />} />
            <Route path="/projects/:projectId/qa-inspections" element={<QaInspectionsPage />} />
            <Route path="/projects/:projectId/qaqc" element={<QaqcLandingPage />} />
            <Route path="/projects/:projectId/qaqc/:recordType" element={<QaqcListPage />} />
            <Route path="/projects/:projectId/qaqc/:recordType/:id" element={<QaqcDetailPage />} />
            <Route path="/projects/:projectId/progress-report" element={<ProgressReportPage />} />
            <Route path="/projects/:projectId/assistant" element={<AssistantPage />} />
            <Route path="/projects/:projectId/risk" element={<RiskPage />} />
            <Route path="/projects/:projectId/nexus" element={<NexusPage />} />
            <Route path="/projects/:projectId/nexus/:tab" element={<NexusPage />} />
            <Route path="/projects/:projectId/amnex" element={<AmnexPage />} />
            <Route path="/projects/:projectId/amnex/:tab" element={<AmnexPage />} />
            <Route path="/projects/:projectId/site-drawings" element={<SiteDrawingHubPage />} />
            <Route path="/projects/:projectId/gis-prep" element={<GisPrepPage />} />
            <Route path="/projects/:projectId/cad-workstations" element={<CadWorkstationsPage />} />
            <Route path="/projects/:projectId/scan" element={<ScanSharePage />} />
            <Route path="/projects/:projectId/script" element={<ScriptReaderPage />} />
            <Route path="/projects/:projectId/meetings" element={<MeetingsPage />} />
            <Route path="/projects/:projectId/meetings/:meetingId" element={<MeetingDetailPage />} />
            <Route path="/projects/:projectId/remote-desktop" element={<RemoteDesktopPage />} />
            <Route path="/projects/:projectId/reports" element={<ReportsPage />} />
          </Route>
        </Route>

        <Route path="/" element={<RootRoute />} />
        <Route path="*" element={<Navigate to="/projects" replace />} />
      </Routes>
    </Suspense>
  );
}
