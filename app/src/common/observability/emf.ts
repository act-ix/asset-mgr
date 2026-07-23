/**
 * Minimal CloudWatch Embedded Metric Format emitter (NFR-226, D§18).
 * Written straight to stdout so the metrics ride the existing log pipeline;
 * no agent or SDK dependency.
 */
/** One-shot job metric (D§18 alarm inventory: `log_export_failed` etc.).
 *  Alarms fire on N consecutive datapoints, configured infra-side. */
export function emitJobMetric(name: string, value = 1): void {
  const record = {
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [
        {
          Namespace: 'AssetMgr/Jobs',
          Dimensions: [[]],
          Metrics: [{ Name: name, Unit: 'Count' }],
        },
      ],
    },
    [name]: value,
  };
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

export function emitRequestMetric(routeGroup: string, latencyMs: number, status: number): void {
  const record = {
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [
        {
          Namespace: 'AssetMgr/App',
          Dimensions: [['RouteGroup']],
          Metrics: [
            { Name: 'LatencyMs', Unit: 'Milliseconds' },
            { Name: 'Requests', Unit: 'Count' },
            { Name: 'Errors5xx', Unit: 'Count' },
          ],
        },
      ],
    },
    RouteGroup: routeGroup,
    LatencyMs: latencyMs,
    Requests: 1,
    Errors5xx: status >= 500 ? 1 : 0,
  };
  process.stdout.write(`${JSON.stringify(record)}\n`);
}
