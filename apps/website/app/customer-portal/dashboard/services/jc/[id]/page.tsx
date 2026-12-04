import { notFound } from 'next/navigation';
import { prisma } from '@ejo/database';
import { requireCustomer } from '@/lib/customer-portal/session';
import { financeInEdition } from '@ejo/utils/edition';
import { customerEstimateLines, jobCardEstimateSelect, jobCardItem, jobCardItemSelect, jobCardSelect, type JobCardItemRow } from '@/lib/customer-portal/data';
import { ServiceDetail } from '@/components/customer/ServiceDetail';

export const metadata = { title: 'Job Card' };

const branchSelect = { name: true, address: true, hotlines: true, email: true, bankName: true, bankAccountName: true, bankAccountNumber: true } as const;
const branchContactSelect = { name: true, address: true, hotlines: true, email: true } as const;

/**
 * One Job Card. Found by id AND the signed-in customer's id — someone
 * else's Job Card is "not found". The estimate shows only once the
 * customer has been notified of it, and only the lines billed to the
 * customer. No internal notes, diagnosis, costs or staff names.
 *
 * Finance off (operations-only edition): progress, the timeline, what was
 * reported and who to call only. The estimate, payments, invoice and the
 * branch's bank account are not read at all.
 */
export default async function JobCardPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireCustomer();
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) notFound();
  const finance = financeInEdition();
  const extra = {
    complaint: true,
    mileageAtCheckIn: true,
    complaints: { orderBy: { sequenceNumber: 'asc' as const }, select: { description: true } },
  };
  if (!finance) {
    const jc = await prisma.jobCard.findFirst({
      where: { id, customerId: me.id },
      select: {
        ...jobCardSelect(false),
        ...extra,
        // With the service interval, for a service Job Card's next-service point. No bank account.
        branch: { select: { ...branchContactSelect, businessUnit: jobCardItemSelect.branch.select.businessUnit } },
      },
    });
    if (!jc) notFound();
    const row: JobCardItemRow = jc;
    return (
      <ServiceDetail
        item={jobCardItem(row, new Date(), false)}
        complaints={jc.complaints.length ? jc.complaints.map((c) => c.description) : jc.complaint ? [jc.complaint] : []}
        lines={null}
        branch={jc.branch ? { name: jc.branch.name, address: jc.branch.address, hotlines: jc.branch.hotlines, email: jc.branch.email, bank: null } : null}
        mileage={jc.mileageAtCheckIn}
      />
    );
  }
  const jc = await prisma.jobCard.findFirst({
    where: { id, customerId: me.id },
    select: {
      ...jobCardItemSelect,
      ...extra,
      // With the service interval, for a service Job Card's next-service point.
      branch: { select: { ...branchSelect, businessUnit: jobCardItemSelect.branch.select.businessUnit } },
      estimate: { select: jobCardEstimateSelect },
    },
  });
  if (!jc) notFound();
  const item = jobCardItem(jc, new Date(), true);
  return (
    <ServiceDetail
      item={item}
      complaints={jc.complaints.length ? jc.complaints.map((c) => c.description) : jc.complaint ? [jc.complaint] : []}
      lines={customerEstimateLines(jc.estimate)}
      branch={jc.branch ? { name: jc.branch.name, address: jc.branch.address, hotlines: jc.branch.hotlines, email: jc.branch.email, bank: { bankName: jc.branch.bankName, accountName: jc.branch.bankAccountName, accountNumber: jc.branch.bankAccountNumber } } : null}
      mileage={jc.mileageAtCheckIn}
    />
  );
}
