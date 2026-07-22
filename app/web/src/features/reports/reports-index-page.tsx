import { Link } from 'react-router';
import { REPORT_DEFS } from './report-defs';
import { REPORT_KEYS } from './reports-api';

/** Reports landing page (P7-04, FR-135): one card per report. */
export function ReportsIndexPage() {
  return (
    <section>
      <h1 className="text-2xl font-semibold text-text">Reports</h1>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {REPORT_KEYS.map((key) => {
          const def = REPORT_DEFS[key];
          return (
            <Link
              key={key}
              to={`/reports/${key}`}
              data-testid={`report-card-${key}`}
              className="rounded-lg border border-border-token bg-surface p-4 transition-colors hover:border-primary hover:bg-surface-raised"
            >
              <p className="font-medium text-text">{def.title}</p>
              <p className="mt-1 text-sm text-text-muted">{def.description}</p>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
