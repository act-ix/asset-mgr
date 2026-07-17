import { createBrowserRouter, RouterProvider } from 'react-router';
import { AppLayout } from './layout';
import { RouteErrorBoundary } from './route-error-boundary';
import { DashboardPage } from '@/features/dashboard/dashboard-page';

/**
 * Route table per D§11.1. Only the dashboard shell exists at scaffold time;
 * feature routes are added by their phases (assets P4, reports P7, etc.).
 * Every route level carries an error boundary (NFR-215 #3): the child-level
 * boundary renders inside the layout so the shell stays interactive; the
 * root-level one catches layout failures themselves.
 */
const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [{ index: true, element: <DashboardPage />, errorElement: <RouteErrorBoundary /> }],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
