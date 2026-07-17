// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ApiError } from '@/lib/api';
import { RouteErrorBoundary } from './route-error-boundary';

function CrashingPage(): never {
  throw new ApiError({
    type: 'internal/unexpected',
    title: 'Internal Server Error',
    status: 500,
    traceId: 'trace-p008-test',
  });
}

describe('RouteErrorBoundary (P0-08 AC, NFR-215 #3)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 202 })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders friendly state with Retry and visible traceId on an injected route failure', async () => {
    const router = createMemoryRouter([
      { path: '/', element: <CrashingPage />, errorElement: <RouteErrorBoundary /> },
    ]);
    render(<RouterProvider router={router} />);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(screen.getByTestId('trace-id').textContent).toContain('trace-p008-test');

    // the failure is reported to the client-error intake with the traceId
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const [url, init] = (fetch as unknown as Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/client-errors');
    expect(JSON.parse(String(init.body)) as { traceId?: string }).toMatchObject({
      traceId: 'trace-p008-test',
    });
  });
});
