import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

interface HealthResponse {
  status: string;
}

export function DashboardPage() {
  const health = useQuery({
    queryKey: ['healthz'],
    queryFn: () => apiGet<HealthResponse>('/healthz'),
  });

  return (
    <section>
      <h1 className="text-2xl font-semibold">Asset Manager</h1>
      <p className="mt-2 text-sm text-slate-600">
        Scaffold build (P0-03). Dashboard widgets arrive with Phase 7.
      </p>
      <p className="mt-4 text-xs text-slate-500">
        API status: {health.isLoading ? 'checking…' : (health.data?.status ?? 'unreachable')}
      </p>
    </section>
  );
}
