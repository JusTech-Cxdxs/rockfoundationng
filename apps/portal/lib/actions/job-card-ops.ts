'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { prisma } from '@ejo/database';
import { authorize, authorizeOnJobCard, getPrincipal, reachWhere } from '@/lib/authz/server';
import { coverLabel } from '@/lib/workshop/on-behalf';
import { requireUser } from '@/lib/actions/workshop';
import { writeAuditLog } from '@/lib/workshop-core';
import { friendlyError } from '@/lib/errors';
import { cleanQuickbooksNo, cleanPartNeed, PART_NEED_LIMIT, READY_TO_INVOICE_STATUSES } from '@/lib/job-card-ops-core';

/**
 * The operations-only edition's two links between a Job Card and QuickBooks
 * Desktop, where the client keeps finance and stock:
 *
 *  - the QuickBooks estimate and invoice numbers on a Job Card (Accounts and
 *    the Owner only: 'workshop.quickbooks_ref.manage'), and the Ready to
 *    invoice list built from them;
 *  - the parts a job needs, as plain lines (name, quantity, note): listed by
 *    the job's technician or supervisor ('workshop.parts_needed.edit'), read
 *    by Accounts and the Owner ('workshop.parts_needed.view') to write the
 *    estimate in QuickBooks. No price and no stock anywhere.
 *
 * Every check is on the server, on the Job Card's own branch and assignees.
 */

/** A Job Card that is closed, checked out or cancelled is finished: its parts list no longer changes. */
const PARTS_LOCKED = ['CLOSED', 'CHECKED_OUT', 'CANCELLED'] as const;

const back = (jobCardId: string, error?: string, status?: string) => {
  const q = error ? `?error=${encodeURIComponent(error)}` : status ? `?status=${status}` : '';
  redirect(`/workshop/job-cards/${encodeURIComponent(jobCardId)}${q}#${error ? 'top' : 'operations-links'}`);
};

/** Accounts / the Owner: the QuickBooks estimate and invoice numbers of one Job Card. */
export async function setQuickbooksNumbers(jobCardId: string, estimateNo: string, invoiceNo: string): Promise<void> {
  await authorizeOnJobCard('workshop.quickbooks_ref.manage', jobCardId, 'workshop.setQuickbooksNumbers');
  const user = await requireUser();
  const est = cleanQuickbooksNo(estimateNo);
  const inv = cleanQuickbooksNo(invoiceNo);
  const before = await prisma.jobCard.findUnique({ where: { id: jobCardId }, select: { jobNumber: true, quickbooksEstimateNo: true, quickbooksInvoiceNo: true } });
  if (!before) throw new Error('This Job Card no longer exists — refresh the page.');
  if (before.quickbooksEstimateNo === est && before.quickbooksInvoiceNo === inv) return;
  await prisma.jobCard.update({ where: { id: jobCardId }, data: { quickbooksEstimateNo: est, quickbooksInvoiceNo: inv, quickbooksUpdatedAt: new Date(), quickbooksUpdatedById: user.id } });
  await writeAuditLog({
    userId: user.id, action: 'job_card.quickbooks_numbers_set', entityType: 'JobCard', entityId: jobCardId,
    metadata: { jobNumber: before.jobNumber, estimate: { from: before.quickbooksEstimateNo, to: est }, invoice: { from: before.quickbooksInvoiceNo, to: inv } },
  });
  revalidatePath(`/workshop/job-cards/${jobCardId}`);
  revalidatePath('/workshop/ready-to-invoice');
}

/** The job's technician or supervisor (or the Owner): one more part the job needs. */
export async function addPartNeeded(jobCardId: string, input: { name: string; quantity: string | number; note?: string }): Promise<void> {
  await authorizeOnJobCard('workshop.parts_needed.edit', jobCardId, 'workshop.addPartNeeded');
  const user = await requireUser();
  const part = cleanPartNeed(input);
  const job = await prisma.jobCard.findUnique({ where: { id: jobCardId }, select: { status: true, jobNumber: true, supervisorId: true, assignedTechnicianId: true, assignedTechnician: { select: { fullName: true } }, _count: { select: { partsNeeded: true } } } });
  if (!job) throw new Error('This Job Card no longer exists — refresh the page.');
  if ((PARTS_LOCKED as readonly string[]).includes(job.status)) throw new Error('This Job Card is finished: its parts list can no longer change.');
  if (job._count.partsNeeded >= PART_NEED_LIMIT) throw new Error(`A Job Card can list at most ${PART_NEED_LIMIT} parts.`);
  const created = await prisma.jobCardPartNeed.create({ data: { jobCardId, name: part.name, quantity: part.quantity, note: part.note, createdById: user.id } });
  // Listed by someone other than the job's technician: the history says for whom ("added by Front Desk for the Technician (Name)").
  const addedFor = job.assignedTechnicianId && job.assignedTechnicianId !== user.id
    ? { by: job.supervisorId === user.id ? 'the Workshop Supervisor' : coverLabel((await getPrincipal()).roleSlugs), ofRole: 'Technician', ofName: job.assignedTechnician?.fullName ?? null }
    : undefined;
  await writeAuditLog({ userId: user.id, action: 'job_card.part_needed_added', entityType: 'JobCard', entityId: jobCardId, metadata: { jobNumber: job.jobNumber, part: part.name, quantity: part.quantity, partNeedId: created.id, addedFor } });
  revalidatePath(`/workshop/job-cards/${jobCardId}`);
}

/** Takes one line off the list (a part listed by mistake). */
export async function removePartNeeded(partNeedId: string): Promise<string> {
  const line = await prisma.jobCardPartNeed.findUnique({ where: { id: partNeedId }, select: { jobCardId: true, name: true, jobCard: { select: { status: true, jobNumber: true } } } });
  if (!line) throw new Error('That line has already been taken off — refresh the page.');
  await authorizeOnJobCard('workshop.parts_needed.edit', line.jobCardId, 'workshop.removePartNeeded');
  const user = await requireUser();
  if ((PARTS_LOCKED as readonly string[]).includes(line.jobCard.status)) throw new Error('This Job Card is finished: its parts list can no longer change.');
  await prisma.jobCardPartNeed.deleteMany({ where: { id: partNeedId, jobCardId: line.jobCardId } });
  await writeAuditLog({ userId: user.id, action: 'job_card.part_needed_removed', entityType: 'JobCard', entityId: line.jobCardId, metadata: { jobNumber: line.jobCard.jobNumber, part: line.name } });
  revalidatePath(`/workshop/job-cards/${line.jobCardId}`);
  return line.jobCardId;
}

export type ReadyToInvoiceRow = { id: string; jobNumber: string; customer: string; vehicle: string; finishedAt: Date | null; status: string; quickbooksEstimateNo: string | null };

/**
 * Accounts' list: Job Cards whose work is finished and that have no
 * QuickBooks invoice number yet — oldest first, within the person's reach.
 * Never an amount.
 */
export async function listReadyToInvoice(): Promise<ReadyToInvoiceRow[]> {
  await authorize('workshop.quickbooks_ref.manage', undefined, 'workshop.listReadyToInvoice');
  const reach = await reachWhere('workshop.quickbooks_ref.manage');
  const rows = await prisma.jobCard.findMany({
    // completedAt: the work was finished (a cancelled job handed back is checked out without it, and is not invoiced).
    where: { ...reach, status: { in: [...READY_TO_INVOICE_STATUSES] }, completedAt: { not: null }, OR: [{ quickbooksInvoiceNo: null }, { quickbooksInvoiceNo: '' }] },
    orderBy: [{ completedAt: 'asc' }, { createdAt: 'asc' }],
    take: 500,
    select: {
      id: true, jobNumber: true, status: true, completedAt: true, checkedOutAt: true, quickbooksEstimateNo: true,
      customer: { select: { fullName: true } },
      vehicle: { select: { plateNumber: true, make: true, model: true, year: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    jobNumber: r.jobNumber,
    customer: r.customer.fullName,
    vehicle: [r.vehicle.plateNumber, [r.vehicle.year, r.vehicle.make, r.vehicle.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || 'Vehicle',
    finishedAt: r.completedAt ?? r.checkedOutAt,
    status: r.status,
    quickbooksEstimateNo: r.quickbooksEstimateNo,
  }));
}

export type PartsNeededRow = {
  id: string; jobNumber: string; customer: string; vehicle: string; status: string; quickbooksEstimateNo: string | null;
  inspection: { status: string } | null;
  parts: { id: string; name: string; quantity: number; note: string | null; addedAt: Date }[];
};

/**
 * The parts-needed lists, one per Job Card still in the workshop (Accounts
 * and the Owner): what to put on the QuickBooks estimate and buy.
 * Oldest first, within the person's reach. Names and quantities only.
 */
export async function listPartsNeeded(): Promise<PartsNeededRow[]> {
  await authorize('workshop.quickbooks_ref.manage', undefined, 'workshop.listPartsNeeded');
  const reach = await reachWhere('workshop.quickbooks_ref.manage');
  const rows = await prisma.jobCard.findMany({
    where: { ...reach, status: { notIn: [...PARTS_LOCKED] }, partsNeeded: { some: {} } },
    orderBy: [{ createdAt: 'asc' }],
    take: 300,
    select: {
      id: true, jobNumber: true, status: true, quickbooksEstimateNo: true, inspection: { select: { status: true } },
      customer: { select: { fullName: true } },
      vehicle: { select: { plateNumber: true, make: true, model: true, year: true } },
      partsNeeded: { orderBy: { createdAt: 'asc' }, take: PART_NEED_LIMIT, select: { id: true, name: true, quantity: true, note: true, createdAt: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    jobNumber: r.jobNumber,
    customer: r.customer.fullName,
    vehicle: [r.vehicle.plateNumber, [r.vehicle.year, r.vehicle.make, r.vehicle.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || 'Vehicle',
    status: r.status,
    quickbooksEstimateNo: r.quickbooksEstimateNo,
    inspection: r.inspection ? { status: r.inspection.status } : null,
    parts: r.partsNeeded.map((p) => ({ id: p.id, name: p.name, quantity: Number(p.quantity), note: p.note, addedAt: p.createdAt })),
  }));
}

// ── Form handlers ──────────────────────────────────────────────────────────

export async function setQuickbooksNumbersFormAction(formData: FormData): Promise<void> {
  const jobCardId = String(formData.get('jobCardId') ?? '');
  try {
    await setQuickbooksNumbers(jobCardId, String(formData.get('quickbooksEstimateNo') ?? ''), String(formData.get('quickbooksInvoiceNo') ?? ''));
  } catch (err) {
    back(jobCardId, friendlyError(err, 'Could not save the QuickBooks numbers.', 'job-card-ops'));
  }
  back(jobCardId, undefined, 'quickbooks_saved');
}

export async function addPartNeededFormAction(formData: FormData): Promise<void> {
  const jobCardId = String(formData.get('jobCardId') ?? '');
  try {
    await addPartNeeded(jobCardId, { name: String(formData.get('name') ?? ''), quantity: String(formData.get('quantity') ?? '1'), note: String(formData.get('note') ?? '') });
  } catch (err) {
    back(jobCardId, friendlyError(err, 'Could not add the part.', 'job-card-ops'));
  }
  back(jobCardId, undefined, 'part_added');
}

export async function removePartNeededFormAction(formData: FormData): Promise<void> {
  const jobCardId = String(formData.get('jobCardId') ?? '');
  try {
    await removePartNeeded(String(formData.get('partNeedId') ?? ''));
  } catch (err) {
    back(jobCardId, friendlyError(err, 'Could not take the part off the list.', 'job-card-ops'));
  }
  back(jobCardId, undefined, 'part_removed');
}
