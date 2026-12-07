import { portalBaseUrl } from '@/lib/portal-url';
import { notFound } from 'next/navigation';
import { jobCardVisible, guardRoute } from '@/lib/authz/server';
import { getJobCard } from '@/lib/actions/workshop';
import { getVehicleInspection } from '@/lib/actions/vehicle-inspection';
import { getOrganisation } from '@/lib/actions/organisation';
import { DocumentHeader, SignatureBlock, DocumentFooter } from '@/components/print/DocumentHeader';
import { PrintOnLoad } from '@/components/print/PrintOnLoad';
import { formatDateTime } from '@/lib/utils/format-date';
import { prisma } from '@ejo/database';
import { hidesCustomerContact } from '@/lib/workshop/customer-contact';

const SEVERITY_LABEL: Record<string, string> = {
  GOOD: 'Good',
  ATTENTION: 'Attention',
  SERVICE_REQUIRED: 'Service Required',
  CRITICAL: 'Critical',
};
const SEVERITY_COLOR: Record<string, string> = {
  GOOD: '#16A34A',
  ATTENTION: '#CA8A04',
  SERVICE_REQUIRED: '#EA580C',
  CRITICAL: '#DC2626',
};

type InspectionItem = { id: string; section: string; name: string; condition: string | null; severity: string | null; action: string | null; notes: string | null };

/** A label above its value. */
function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={{ fontSize: '10px', color: '#94A3B8', fontWeight: 600, letterSpacing: '0.02em' }}>{label}</div>
      <div style={{ fontSize: '13px', fontWeight: 600, color: '#0F172A', marginTop: '1px' }}>{value}</div>
    </div>
  );
}

/** Reviewed or Not Reviewed items, grouped by category as on screen.
 * showNotes is true only for the organisation copy. */
function ItemsZone({
  title,
  backgroundColor,
  borderColor,
  items,
  showNotes,
}: {
  title: string;
  backgroundColor: string;
  borderColor: string;
  items: InspectionItem[];
  showNotes: boolean;
}) {
  const bySection = new Map<string, InspectionItem[]>();
  for (const item of items) {
    const list = bySection.get(item.section) ?? [];
    list.push(item);
    bySection.set(item.section, list);
  }
  return (
    <div style={{ marginTop: '20px', padding: '14px 16px', border: `1px solid ${borderColor}`, borderRadius: '8px', backgroundColor, breakInside: 'avoid' }}>
      <div style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A', marginBottom: '8px' }}>{title}</div>
      {[...bySection.entries()].map(([section, sectionItems]) => (
        <div key={section} style={{ marginTop: '12px', breakInside: 'avoid' }}>
          <div style={{ fontSize: '10px', fontWeight: 700, color: '#475569', marginBottom: '3px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
            {section}
          </div>
          <table role="presentation" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
            <thead>
              <tr style={{ borderBottom: '1.5px solid #0F172A', textAlign: 'left' }}>
                <th style={{ padding: '5px 4px' }}>Item</th>
                <th style={{ padding: '5px 4px' }}>Condition</th>
                <th style={{ padding: '5px 4px' }}>Severity</th>
                <th style={{ padding: '5px 4px' }}>Action</th>
                {showNotes ? <th style={{ padding: '5px 4px' }}>Notes</th> : null}
              </tr>
            </thead>
            <tbody>
              {sectionItems.map((item) => (
                <tr key={item.id} style={{ borderBottom: '1px solid #E2E8F0' }}>
                  <td style={{ padding: '5px 4px', fontWeight: 600 }}>{item.name}</td>
                  <td style={{ padding: '5px 4px' }}>{item.condition ?? '—'}</td>
                  <td style={{ padding: '5px 4px', fontWeight: 600, color: item.severity ? SEVERITY_COLOR[item.severity] : '#94A3B8' }}>
                    {item.severity ? SEVERITY_LABEL[item.severity] : 'Not Reviewed'}
                  </td>
                  <td style={{ padding: '5px 4px' }}>{item.action ?? '—'}</td>
                  {showNotes ? <td style={{ padding: '5px 4px' }}>{item.notes ?? '—'}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/**
 * Printed vehicle inspection, rendered from the database on each request.
 * A skipped inspection has nothing to print; the audit trail records the skip.
 */
export default async function PrintVehicleInspectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ variant?: string }>;
}) {
  await guardRoute('/print/vehicle-inspections/[id]');
  const { id } = await params;
  const { variant } = await searchParams;
  const isOrgCopy = variant !== 'client';

  // An id the viewer can't see is a 404.
  if (!(await jobCardVisible(id, '[id]'))) notFound();
  const [jobCard, inspection, organisation] = await Promise.all([
    getJobCard(id),
    getVehicleInspection(id),
    getOrganisation(),
  ]);
  if (!jobCard || !organisation) notFound();
  if (!inspection || inspection.status === 'SKIPPED') notFound();

  const portalUrl = portalBaseUrl();
  const logoUrl = `${portalUrl}/brand/logo.png`;
  const vehicleSummary = [jobCard.vehicle.year, jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || '—';
  const statusLabel = inspection.status === 'COMPLETED' ? 'Completed' : 'In Progress';

  // Done by Front Desk for the technician (or supervisor): both names, from the inspection's history.
  const covered = await prisma.auditLog.findMany({ where: { entityType: 'VehicleInspection', entityId: inspection.id, action: { in: ['vehicle_inspection.started', 'vehicle_inspection.completed'] } }, orderBy: { createdAt: 'desc' }, select: { metadata: true } });
  const forWhom = covered.map((c) => (c.metadata as { onBehalf?: { ofRole?: unknown; ofName?: unknown } } | null)?.onBehalf).find((o) => o && typeof o.ofRole === 'string');
  const inspectedBy = forWhom ? `${inspection.inspectedBy.fullName}, for the ${String(forWhom.ofRole)}${typeof forWhom.ofName === 'string' && forWhom.ofName ? ` (${forWhom.ofName})` : ''}` : inspection.inspectedBy.fullName;
  // Technicians see no customer address (lib/workshop/customer-contact.ts).
  const hideContact = await hidesCustomerContact();

  const reviewedItems = inspection.items.filter((i: InspectionItem) => i.severity);
  const notReviewedItems = inspection.items.filter((i: InspectionItem) => !i.severity);

  return (
    <div style={{ maxWidth: '780px', margin: '0 auto', padding: '32px 24px', fontFamily: 'Arial, Helvetica, sans-serif', color: '#0F172A' }}>
      <PrintOnLoad />
      <DocumentHeader
        organisation={organisation}
        branch={jobCard.branch}
        logoUrl={logoUrl}
        documentTitle="Vehicle Inspection Report"
        referenceNumber={jobCard.jobNumber}
        statusLabel={statusLabel}
        accentColor="#EC3237"
      />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 24px', marginTop: '20px' }}>
        <Field label="CUSTOMER" value={jobCard.customer.fullName} />
        {jobCard.customer.address && !hideContact ? <Field label="CUSTOMER ADDRESS" value={jobCard.customer.address} /> : null}
        <Field label="VEHICLE" value={vehicleSummary} />
        <Field label="PLATE NO." value={jobCard.vehicle.plateNumber ?? '—'} />
        <Field label="VIN / CHASSIS" value={jobCard.vehicle.chassisNumber ?? '—'} />
        <Field label="MILEAGE AT CHECK-IN" value={jobCard.mileageAtCheckIn != null ? `${jobCard.mileageAtCheckIn.toLocaleString('en-NG')} km` : '—'} />
        <Field label="DEPARTMENT" value={jobCard.department?.name ?? '—'} />
        <Field label="SUPERVISOR IN CHARGE" value={jobCard.supervisor?.fullName ?? 'Not yet assigned'} />
        <Field label="INSPECTED BY" value={inspectedBy} />
        <Field label="TECHNICIAN IN CHARGE" value={jobCard.assignedTechnician?.fullName ?? 'Not yet assigned'} />
        <Field
          label={inspection.status === 'COMPLETED' ? 'COMPLETED ON' : 'STARTED ON'}
          value={inspection.status === 'COMPLETED' && inspection.completedAt ? formatDateTime(inspection.completedAt) : formatDateTime(new Date())}
        />
      </div>

      {reviewedItems.length > 0 ? (
        <ItemsZone title="Reviewed" backgroundColor="#F0FDF4" borderColor="#BBF7D0" items={reviewedItems} showNotes={isOrgCopy} />
      ) : (
        <div style={{ marginTop: '20px', padding: '14px 16px', border: '1px solid #E2E8F0', borderRadius: '8px', backgroundColor: '#F8FAFC', fontSize: '12px', color: '#475569' }}>
          No items have been reviewed on this inspection yet.
        </div>
      )}

      {isOrgCopy && notReviewedItems.length > 0 ? (
        <ItemsZone title="Not Reviewed" backgroundColor="#FFFBEB" borderColor="#FDE68A" items={notReviewedItems} showNotes />
      ) : null}

      {inspection.notes ? (
        <div style={{ marginTop: '16px' }}>
          <div style={{ fontSize: '11px', fontWeight: 700, color: '#475569' }}>OVERALL NOTES</div>
          <div style={{ fontSize: '12px', color: '#0F172A', marginTop: '2px' }}>{inspection.notes}</div>
        </div>
      ) : null}

      <SignatureBlock
        issuerLabel="Inspected By"
        issuerName={inspectedBy}
        collectorLabel="Customer / Supervisor Acknowledgement"
        collectorName={null}
      />

      <DocumentFooter organisation={organisation} />
    </div>
  );
}
