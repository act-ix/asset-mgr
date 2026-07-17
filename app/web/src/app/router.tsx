import { createBrowserRouter, RouterProvider } from 'react-router';
import { AppLayout } from './layout';
import { DashboardPage } from '@/features/dashboard/dashboard-page';

/**
 * Route table per D§11.1. Only the dashboard shell exists at scaffold time;
 * feature routes are added by their phases (assets P4, reports P7, etc.).
 * Route-level error boundaries (NFR-215 #3) land with P0-08.
 */
const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [{ index: true, element: <DashboardPage /> }],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
