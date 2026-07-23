import { createBrowserRouter, RouterProvider } from 'react-router';
import { AppLayout } from './layout';
import { RouteErrorBoundary } from './route-error-boundary';
import { AssetDetailPage } from '@/features/assets/asset-detail-page';
import { AssetFormPage } from '@/features/assets/asset-form-page';
import { AssetListPage } from '@/features/assets/asset-list-page';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { DecommissionWizardPage } from '@/features/decommission/decommission-wizard-page';
import { LoginPage } from '@/features/auth/login-page';
import { SessionProvider } from '@/features/auth/session-provider';
import { ProfilePage } from '@/features/profile/profile-page';
import { ReportPage } from '@/features/reports/report-page';
import { ReportsIndexPage } from '@/features/reports/reports-index-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { SetupWizardPage } from '@/features/setup/setup-wizard-page';

/**
 * Route table per D§11.1. Only the dashboard shell exists at scaffold time;
 * feature routes are added by their phases (assets P4, reports P7, etc.).
 * Every route level carries an error boundary (NFR-215 #3): the child-level
 * boundary renders inside the layout so the shell stays interactive; the
 * root-level one catches layout failures themselves. /login is the only
 * pre-auth route; everything else lives behind SessionProvider (P3-05).
 */
const router = createBrowserRouter([
  { path: '/login', element: <LoginPage />, errorElement: <RouteErrorBoundary /> },
  // First-run setup wizard (P8-09, FR-183): pre-auth, token-gated.
  { path: '/setup', element: <SetupWizardPage />, errorElement: <RouteErrorBoundary /> },
  {
    path: '/',
    element: (
      <SessionProvider>
        <AppLayout />
      </SessionProvider>
    ),
    errorElement: <RouteErrorBoundary />,
    children: [
      { index: true, element: <DashboardPage />, errorElement: <RouteErrorBoundary /> },
      { path: 'assets', element: <AssetListPage />, errorElement: <RouteErrorBoundary /> },
      { path: 'assets/new', element: <AssetFormPage />, errorElement: <RouteErrorBoundary /> },
      { path: 'assets/:id', element: <AssetDetailPage />, errorElement: <RouteErrorBoundary /> },
      {
        path: 'assets/:id/edit',
        element: <AssetFormPage />,
        errorElement: <RouteErrorBoundary />,
      },
      {
        path: 'assets/:id/decommission',
        element: <DecommissionWizardPage />,
        errorElement: <RouteErrorBoundary />,
      },
      { path: 'reports', element: <ReportsIndexPage />, errorElement: <RouteErrorBoundary /> },
      {
        path: 'reports/:reportKey',
        element: <ReportPage />,
        errorElement: <RouteErrorBoundary />,
      },
      { path: 'profile', element: <ProfilePage />, errorElement: <RouteErrorBoundary /> },
      { path: 'settings', element: <SettingsPage />, errorElement: <RouteErrorBoundary /> },
    ],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
