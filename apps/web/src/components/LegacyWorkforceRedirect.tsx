import { Navigate, useLocation } from 'react-router-dom';

// The Google Calendar OAuth callback used to send the browser to /workforce, which is not an
// application route (the page lives at /projects/workforce). The API now redirects to the real
// route; this stays for callbacks already in flight during a release and for any bookmark or
// link that still points at /workforce. Query string (OAuth outcome) and hash are preserved, so
// `?calendar=connected|declined|failed` still reaches the Workforce page.
export function LegacyWorkforceRedirect() {
  const { search, hash } = useLocation();
  return <Navigate to={`/projects/workforce${search}${hash}`} replace />;
}
