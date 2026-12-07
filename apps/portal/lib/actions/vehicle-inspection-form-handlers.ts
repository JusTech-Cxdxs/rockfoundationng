'use server';

import { friendlyError } from '@/lib/errors';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { startVehicleInspection, skipVehicleInspection, cancelVehicleInspection, updateInspectionItems, completeVehicleInspection } from './vehicle-inspection';
import type { InspectionItemInput } from './vehicle-inspection';

function str(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

export async function startVehicleInspectionFormAction(formData: FormData) {
  const jobCardId = str(formData, 'jobCardId');
  try {
    await startVehicleInspection(jobCardId, str(formData, 'onBehalfReason') || undefined);
  } catch (err) {
    const message = friendlyError(err, 'Could not start this inspection.', 'vehicle-inspection-form-handlers');
    redirect(`/workshop/job-cards/${jobCardId}/inspection?error=${encodeURIComponent(message)}`);
  }
  revalidatePath(`/workshop/job-cards/${jobCardId}/inspection`);
  redirect(`/workshop/job-cards/${jobCardId}/inspection`);
}

export async function skipVehicleInspectionFormAction(formData: FormData) {
  const jobCardId = str(formData, 'jobCardId');
  try {
    await skipVehicleInspection(jobCardId, str(formData, 'reason') || undefined);
  } catch (err) {
    const message = friendlyError(err, 'Could not skip this inspection.', 'vehicle-inspection-form-handlers');
    if (str(formData, 'back') === 'job') redirect(`/workshop/job-cards/${jobCardId}?error=${encodeURIComponent(message)}#job-flow`);
    redirect(`/workshop/job-cards/${jobCardId}/inspection?error=${encodeURIComponent(message)}`);
  }
  revalidatePath(`/workshop/job-cards/${jobCardId}/inspection`);
  revalidatePath(`/workshop/job-cards/${jobCardId}`);
  // From the Job Card's flow: back to the Job Card.
  if (str(formData, 'back') === 'job') redirect(`/workshop/job-cards/${jobCardId}?status=flow_inspection_skipped#job-flow`);
  redirect(`/workshop/job-cards/${jobCardId}/inspection?status=skipped`);
}

/** Used from both the Job Card page and the inspection page; a
 * hidden `redirectTo` field says where to go afterwards. */
export async function cancelVehicleInspectionFormAction(formData: FormData) {
  const jobCardId = str(formData, 'jobCardId');
  // Only ever back inside the workshop — never an address taken as-is from the form.
  const fallback = `/workshop/job-cards/${jobCardId}/inspection`;
  const raw = str(formData, 'redirectTo');
  const redirectTo = raw.startsWith('/workshop/') && !raw.startsWith('//') && !raw.includes('://') && !raw.includes('\\') ? (raw.split('?')[0] ?? fallback) : fallback;
  try {
    // The checklist is deleted: only after the confirm step on the page (lib/actions/vehicle-inspection.ts).
    if (str(formData, 'confirm') !== 'yes') throw new Error('Tick the box to confirm: cancelling deletes the checklist recorded so far.');
    await cancelVehicleInspection(jobCardId, str(formData, 'reason') || undefined);
  } catch (err) {
    const message = friendlyError(err, 'Could not cancel this inspection.', 'vehicle-inspection-form-handlers');
    redirect(`${redirectTo}?error=${encodeURIComponent(message)}`);
  }
  revalidatePath(`/workshop/job-cards/${jobCardId}/inspection`);
  revalidatePath(`/workshop/job-cards/${jobCardId}`);
  redirect(`${redirectTo}?status=inspection_cancelled`);
}

/** The checklist on the form: item ids arrive as a hidden comma-separated list. */
function itemsOf(formData: FormData): InspectionItemInput[] {
  const itemIds = str(formData, 'itemIds').split(',').filter(Boolean);
  return itemIds.map((itemId) => ({
    itemId,
    condition: str(formData, `condition-${itemId}`) || undefined,
    severity: (str(formData, `severity-${itemId}`) || undefined) as InspectionItemInput['severity'],
    action: str(formData, `action-${itemId}`) || undefined,
    notes: str(formData, `notes-${itemId}`) || undefined,
  }));
}

/** Saves the whole inspection page in one transaction. */
export async function saveInspectionFormAction(formData: FormData) {
  const inspectionId = str(formData, 'inspectionId');
  const jobCardId = str(formData, 'jobCardId');
  const items = itemsOf(formData);
  try {
    await updateInspectionItems(inspectionId, items);
  } catch (err) {
    const message = friendlyError(err, 'Could not save these changes.', 'vehicle-inspection-form-handlers');
    redirect(`/workshop/job-cards/${jobCardId}/inspection?error=${encodeURIComponent(message)}`);
  }
  revalidatePath(`/workshop/job-cards/${jobCardId}/inspection`);
  redirect(`/workshop/job-cards/${jobCardId}/inspection?status=saved`);
}

/**
 * Complete (or update the completion): the checklist on the page is saved
 * first, in the same press, so an edit made just before is never lost.
 */
export async function completeVehicleInspectionFormAction(formData: FormData) {
  const inspectionId = str(formData, 'inspectionId');
  const jobCardId = str(formData, 'jobCardId');
  const items = itemsOf(formData);
  try {
    if (items.length) await updateInspectionItems(inspectionId, items);
    await completeVehicleInspection(inspectionId, str(formData, 'notes') || undefined, str(formData, 'onBehalfReason') || undefined);
  } catch (err) {
    const message = friendlyError(err, 'Could not complete this inspection.', 'vehicle-inspection-form-handlers');
    redirect(`/workshop/job-cards/${jobCardId}/inspection?error=${encodeURIComponent(message)}`);
  }
  revalidatePath(`/workshop/job-cards/${jobCardId}/inspection`);
  revalidatePath(`/workshop/job-cards/${jobCardId}`);
  redirect(`/workshop/job-cards/${jobCardId}/inspection?status=completed`);
}

/**
 * "Complete" from the Job Card page: the same action as on the
 * inspection page, redirecting back to the Job Card.
 */
export async function completeVehicleInspectionFromJobCardPageFormAction(formData: FormData) {
  const inspectionId = str(formData, 'inspectionId');
  const jobCardId = str(formData, 'jobCardId');
  try {
    await completeVehicleInspection(inspectionId, str(formData, 'notes') || undefined, str(formData, 'onBehalfReason') || undefined);
  } catch (err) {
    const message = friendlyError(err, 'Could not complete this inspection.', 'vehicle-inspection-form-handlers');
    redirect(`/workshop/job-cards/${jobCardId}?error=${encodeURIComponent(message)}`);
  }
  revalidatePath(`/workshop/job-cards/${jobCardId}/inspection`);
  revalidatePath(`/workshop/job-cards/${jobCardId}`);
  redirect(`/workshop/job-cards/${jobCardId}?status=inspection_completed`);
}
