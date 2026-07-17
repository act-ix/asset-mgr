import { Outlet } from 'react-router';

/** Application shell: sidebar/header land with the Phase 4 UI tasks (D§11.2). */
export function AppLayout() {
  return (
    <div className="min-h-screen bg-white text-slate-900">
      <main className="mx-auto max-w-7xl p-6">
        <Outlet />
      </main>
    </div>
  );
}
