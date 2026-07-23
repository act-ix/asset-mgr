import { useQuery } from '@tanstack/react-query';
import { formatMoney } from '@/lib/format';
import {
  DATA_DESTRUCTION_LABELS,
  PARTS_LABELS,
  centsOf,
  fetchDecommission,
  moneyFromCents,
} from './decommission-api';

const TYPE_LABELS: Record<string, string> = {
  SOLD: 'Sold',
  DISPOSED: 'Disposed',
  WRITTEN_OFF: 'Written Off',
};

/**
 * Read-only decommission record on the asset detail page (P8-02, FR-154).
 * Buyer contact rows only render when the server sent them — View Only
 * responses omit the fields entirely (NFR-207), never the UI's decision.
 */
export function DecommissionRecordCard({ assetId }: { assetId: string }) {
  const record = useQuery({
    queryKey: ['decommission', assetId],
    queryFn: () => fetchDecommission(assetId),
  });

  if (record.isLoading) {
    return <p className="text-sm text-text-muted">Loading decommission record…</p>;
  }
  if (record.isError || !record.data) {
    return <p className="text-sm text-text-muted">Decommission record unavailable.</p>;
  }
  const d = record.data;

  const rows: [string, React.ReactNode][] = [
    ['Type', TYPE_LABELS[d.decommissionType]],
    ['Decommissioned on', d.decommissionDate],
    ['Frozen book value', formatMoney(d.bookValueAtDecommission)],
  ];

  if (d.decommissionType === 'SOLD') {
    if (d.buyerName !== undefined) rows.push(['Buyer', d.buyerName]);
    if (d.buyerEmail !== undefined || d.buyerPhone !== undefined || d.buyerAddress !== undefined) {
      rows.push([
        'Buyer contact',
        [d.buyerEmail, d.buyerPhone, d.buyerAddress].filter(Boolean).join(' · '),
      ]);
    }
    rows.push(['Sale price', d.salePrice && formatMoney(d.salePrice)]);
    rows.push(['Sale date', d.saleDate]);
    if (d.salePrice) {
      const gain = centsOf(d.salePrice) - centsOf(d.bookValueAtDecommission);
      rows.push([
        gain >= 0n ? 'Realized gain' : 'Realized loss',
        <span
          key="gain"
          className={
            gain < 0n ? 'text-red-700 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-300'
          }
        >
          {formatMoney(moneyFromCents(gain < 0n ? -gain : gain))}
        </span>,
      ]);
    }
    rows.push([
      'Parts included',
      d.partsIncluded &&
        d.partsIncluded.map((p) => PARTS_LABELS[p] ?? p).join(', ') +
          (d.partsIncludedOther ? ` · ${d.partsIncludedOther}` : ''),
    ]);
    rows.push(['Transaction number', d.salesTransactionNumber]);
  } else if (d.decommissionType === 'DISPOSED') {
    rows.push(['Disposal company', d.disposalCompany]);
    rows.push(['Company contact', d.disposalCompanyContact]);
    rows.push(['Disposal date', d.disposalDate]);
    rows.push(['Disposal cost', d.disposalCost && formatMoney(d.disposalCost)]);
    if (d.disposalCost) {
      rows.push([
        'Total loss',
        <span key="loss" className="text-red-700 dark:text-red-300">
          {formatMoney(
            moneyFromCents(centsOf(d.bookValueAtDecommission) + centsOf(d.disposalCost)),
          )}
        </span>,
      ]);
    }
    rows.push([
      'Data destruction',
      d.dataDestruction && (DATA_DESTRUCTION_LABELS[d.dataDestruction] ?? d.dataDestruction),
    ]);
    rows.push(['Certificate received', d.destructionCertReceived ? 'Yes' : 'No']);
    rows.push(['Invoice number', d.disposalInvoiceNumber]);
  } else {
    rows.push(['Write-off date', d.writeoffDate]);
    rows.push(['Circumstances', d.writeoffCircumstances]);
    rows.push(['Incident report', d.incidentReportRef]);
    rows.push(['Remote wipe performed', d.remoteWipePerformed ? 'Yes' : 'No']);
  }
  rows.push(['Notes', d.notes]);

  return (
    <dl
      data-testid="decommission-record"
      className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm"
    >
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-text-muted">{label}</dt>
          <dd className="text-text">
            {value === null || value === undefined || value === '' || value === false ? (
              <span className="text-text-muted">—</span>
            ) : (
              value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
