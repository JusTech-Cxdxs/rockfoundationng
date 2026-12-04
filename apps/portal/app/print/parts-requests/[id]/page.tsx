import { portalBaseUrl } from '@/lib/portal-url';
import { guardModule, guardRoute } from '@/lib/authz/server';
import { notFound } from 'next/navigation';
import { getPartRequestSlip } from '@/lib/actions/sourcing';
import { getOrganisation } from '@/lib/actions/organisation';
import { DocumentHeader, SignatureBlock, DocumentFooter } from '@/components/print/DocumentHeader';
import { PrintOnLoad } from '@/components/print/PrintOnLoad';
import { pluralizeWord, pluralize } from '@/lib/utils/pluralize';
import { formatDateTime } from '@/lib/utils/format-date';

function formatNaira(amount: number): string {
  return `₦${amount.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const STATUS_LABEL: Record<string, string> = {
  PENDING_HOD_APPROVAL: 'Awaiting supervisor approval',
  PENDING_STORE_APPROVAL: 'Awaiting Store approval',
  APPROVED: 'Approved — awaiting release',
  RELEASED: 'Released',
  REJECTED: 'Rejected',
};

/** A label above its value, kept close together. */
function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={{ fontSize: '10px', color: '#94A3B8', fontWeight: 600, letterSpacing: '0.02em' }}>{label}</div>
      <div style={{ fontSize: '13px', fontWeight: 600, color: '#0F172A', marginTop: '1px' }}>{value}</div>
    </div>
  );
}

/** Printed parts request, outside the app layout. Only available once the slip is RELEASED. */
export default async function PrintPartRequestSlipPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ variant?: string }>;
}) {
  await guardRoute('/print/parts-requests/[id]');
  await guardModule('inventory', '/print/parts-requests');
  const { id } = await params;
  const { variant } = await searchParams;
  const isOrgCopy = variant !== 'client';

  const [slip, organisation] = await Promise.all([getPartRequestSlip(id), getOrganisation()]);
  if (!slip || !organisation) notFound();
  if (slip.status !== 'RELEASED') notFound();

  const portalUrl = portalBaseUrl();
  const logoUrl = `${portalUrl}/brand/logo.png`;
  const totalAmount = slip.lines.reduce((sum: number, l: (typeof slip.lines)[number]) => {
    const amount = l.estimateLineItem?.amount;
    return sum + (amount !== null && amount !== undefined ? Number(amount) : 0);
  }, 0);
  const collectorName = slip.receivedByUser?.fullName ?? slip.receivedByName ?? null;
  const source = slip.jobCard;
  const sourceLabel = 'JOB CARD';
  const sourceNumber = slip.jobCard?.jobNumber;
  const vehicleSummary = [source!.vehicle.year, source!.vehicle.make, source!.vehicle.model].filter(Boolean).join(' ') || '—';

  return (
    <div style={{ maxWidth: '780px', margin: '0 auto', padding: '32px 24px', fontFamily: 'Arial, Helvetica, sans-serif', color: '#0F172A' }}>
      <PrintOnLoad />
      <DocumentHeader
        organisation={organisation}
        branch={source!.branch}
        logoUrl={logoUrl}
        documentTitle={isOrgCopy ? 'Store Parts Request' : 'Parts Collection Receipt'}
        referenceNumber={slip.referenceNumber}
        statusLabel={STATUS_LABEL[slip.status] ?? slip.status}
        accentColor="#EC3237"
      />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 24px', marginTop: '20px' }}>
        <Field label={sourceLabel} value={sourceNumber ?? '—'} />
        <Field label="CUSTOMER" value={source!.customer.fullName} />
        <Field label="VEHICLE" value={vehicleSummary} />
        <Field label="PLATE NO." value={source!.vehicle.plateNumber ?? '—'} />
        <Field label="VIN / CHASSIS" value={source!.vehicle.chassisNumber ?? '—'} />
        <Field label="DATE OF REQUEST" value={formatDateTime(new Date(slip.createdAt))} />
        {source!.customer.address ? <Field label="CUSTOMER ADDRESS" value={source!.customer.address} /> : null}
        {isOrgCopy ? (
          <>
            <Field label="REQUESTED BY" value={slip.requestedBy.fullName} />
            <Field label="RELEASED BY" value={slip.releasedBy?.fullName ?? '—'} />
          </>
        ) : null}
      </div>

      <table role="presentation" style={{ width: '100%', borderCollapse: 'collapse', marginTop: '24px', fontSize: '12px' }}>
        <thead>
          <tr style={{ borderBottom: '1.5px solid #0F172A', textAlign: 'left' }}>
            <th style={{ padding: '6px 4px' }}>S/N</th>
            <th style={{ padding: '6px 4px' }}>Part No.</th>
            <th style={{ padding: '6px 4px' }}>Part Name</th>
            <th style={{ padding: '6px 4px' }}>Description</th>
            <th style={{ padding: '6px 4px', textAlign: 'right' }}>Quantity</th>
            <th style={{ padding: '6px 4px', textAlign: 'right' }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {slip.lines.map((line: (typeof slip.lines)[number], i: number) => (
            <tr key={line.id} style={{ borderBottom: '1px solid #E2E8F0' }}>
              <td style={{ padding: '6px 4px' }}>{i + 1}</td>
              <td style={{ padding: '6px 4px' }}>{line.part.partNumber ?? '—'}</td>
              <td style={{ padding: '6px 4px' }}>
                {line.part.name}
                {/* What the line was fulfilled from (batch, serial or GRN), for recalls. */}
                {line.batchConsumptions.map((c: (typeof line.batchConsumptions)[number], j: number) => (
                  <div key={`b${j}`} style={{ fontSize: '10px', color: '#64748B', marginTop: '2px' }}>
                    Batch {c.batch.batchNumber} — {Number(c.quantityTaken)} {pluralizeWord(Number(c.quantityTaken), line.part.baseUnitOfMeasure)}
                    {c.batch.goodsReceiptLine?.goodsReceipt ? ` (${c.batch.goodsReceiptLine.goodsReceipt.referenceNumber})` : ''}
                  </div>
                ))}
                {line.issuedSerials.map((sr: (typeof line.issuedSerials)[number]) => (
                  <div key={`s${sr.serialNumber}`} style={{ fontSize: '10px', color: '#64748B', marginTop: '2px' }}>
                    Serial {sr.serialNumber}
                    {sr.goodsReceiptLine?.goodsReceipt ? ` (${sr.goodsReceiptLine.goodsReceipt.referenceNumber})` : ''}
                  </div>
                ))}
                {line.quantitySources.map((src: (typeof line.quantitySources)[number], j: number) => (
                  <div key={`q${j}`} style={{ fontSize: '10px', color: '#64748B', marginTop: '2px' }}>
                    {src.referenceNumber ? `From ${src.referenceNumber}` : 'No Goods Receipt on record'} — {src.quantity}{' '}
                    {pluralizeWord(src.quantity, line.part.baseUnitOfMeasure)}
                  </div>
                ))}
              </td>
              <td style={{ padding: '6px 4px' }}>{line.estimateLineItem?.description ?? '—'}</td>
              <td style={{ padding: '6px 4px', textAlign: 'right' }}>
                {Number(line.quantityRequested)} {pluralizeWord(Number(line.quantityRequested), line.part.baseUnitOfMeasure)}
              </td>
              <td style={{ padding: '6px 4px', textAlign: 'right' }}>
                {(() => {
                  // Exactly one of the two is set.
                  const amount = line.estimateLineItem?.amount;
                  return amount !== null && amount !== undefined ? formatNaira(Number(amount)) : '—';
                })()}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr style={{ borderTop: '1.5px solid #0F172A', fontWeight: 700 }}>
            <td style={{ padding: '6px 4px' }} colSpan={5}>
              {pluralize(slip.lines.length, 'Part')} total
            </td>
            <td style={{ padding: '6px 4px', textAlign: 'right' }}>{formatNaira(totalAmount)}</td>
          </tr>
        </tfoot>
      </table>

      {isOrgCopy ? (
        <div style={{ marginTop: '24px' }}>
          <div style={{ fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>DOCUMENT TRAIL</div>
          <table role="presentation" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
            <tbody>
              <tr>
                <td style={{ padding: '2px 0', color: '#475569', width: '25%' }}>Requested</td>
                <td style={{ padding: '2px 0' }}>{slip.requestedBy.fullName} — {formatDateTime(new Date(slip.createdAt))}</td>
              </tr>
              {slip.hodApprovedBy ? (
                <tr>
                  <td style={{ padding: '2px 0', color: '#475569' }}>Supervisor approved</td>
                  <td style={{ padding: '2px 0' }}>{slip.hodApprovedBy.fullName} — {slip.hodApprovedAt ? formatDateTime(new Date(slip.hodApprovedAt)) : ''}</td>
                </tr>
              ) : null}
              {slip.storeApprovedBy ? (
                <tr>
                  <td style={{ padding: '2px 0', color: '#475569' }}>Store Approved</td>
                  <td style={{ padding: '2px 0' }}>{slip.storeApprovedBy.fullName} — {slip.storeApprovedAt ? formatDateTime(new Date(slip.storeApprovedAt)) : ''}</td>
                </tr>
              ) : null}
              <tr>
                <td style={{ padding: '2px 0', color: '#475569' }}>Released</td>
                <td style={{ padding: '2px 0' }}>{slip.releasedBy?.fullName ?? '—'} — {slip.releasedAt ? formatDateTime(new Date(slip.releasedAt)) : ''}</td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : null}

      <SignatureBlock
        issuerLabel="Issued By (Store)"
        issuerName={slip.releasedBy?.fullName ?? null}
        collectorLabel="Received By"
        collectorName={collectorName}
      />

      <DocumentFooter organisation={organisation} />
    </div>
  );
}
