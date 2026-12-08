'use server';
import { EDITION } from '@ejo/utils/edition';
import { DESK_APPROVAL_NOTE, dateWhere, isDateField, isStageFilter, stageWhere, STAGE_FILTERS } from '@/lib/job-flow';
import { checkIn, isWashPackage } from '@/lib/workshop/job-types';
import { carWashLine, carWashNextStatuses, carWashPrice } from '@/lib/workshop/car-wash';
import { guaranteeAtCheckout, guaranteeRuns, parsePartWarranty, warrantyTerms, type JobTypeKey } from '@/lib/money/warranty';
import { credited, ownerMustApprove, ownerApprovalWhy, checkPosReference } from '@/lib/money/rules';
import { supervisorWhere, workshopHandSlugs } from '@/lib/duty-roles';
import { dutyRoleSlugs } from '@/lib/duty-roles';
import { NO_CUSTOMER_EMAIL } from '@/lib/customer-email';
import { parseSourceFilter, sourceWhere, type SOURCE_PARAMS } from '@/lib/source-filter';
import { importIdsFor } from '@/lib/source-filter-server';
import { highestBinnedReference, highestSequence } from '@/lib/recycle-bin/numbers';
import { portalBaseUrl, websiteBaseUrl } from '@/lib/portal-url';
import { logFailure } from '@/lib/log';
import { emailColleaguesLater } from '@/lib/workflow-notify';

import { allows, authorize, authorizeOnJobCard, getPrincipal, canSeeRecord, inMyOrganisation, myOrganisationId, orgWhere, refuse, seeJobCard, seeVehicle, seePart, NOT_AVAILABLE, jobCardReach, requireModuleOn } from '@/lib/authz/server';
import { cleanEmail, cleanName, cleanPhone, cleanPrimaryAddress, normaliseTags } from '@/lib/crm';
import { sendCustomerAccessEmail } from '@/lib/customer-access';
import { withdrawOpenSourcing } from '@/lib/sourcing-lifecycle';
import { jobCardInside } from '@/lib/custody';


import { bankDetailsFor } from '@/lib/workshop-core';
import { after } from 'next/server';
import { onJobCheckedOut } from '@/lib/customer-care/server';
import { writeAuditLog, getWorkshopOrgContext, getWorkshopDepartmentFor, isEligibleSupervisor, getWorkshopBranchId, branchInMyOrganisationOrSystem } from '@/lib/workshop-core';

import { cache } from 'react';
import { unstable_cache } from 'next/cache';

/**
 * Workshop server actions: customers, vehicles, Job Cards, estimates,
 * payments, cancellation/close requests and custody.
 *
 * These run as Next.js server actions against @ejo/database rather than
 * calling apps/api: the portal and the API are on different origins, so the
 * portal's httpOnly session cookie cannot be forwarded to it.
 */

import { notifyGateOfRelease } from '@/lib/security-notify';
import { isCustomerLine, coveredLabel, vatSettingFor, BILLING_SETTINGS_SELECT, jobCardTotals, billingOf, paidInFull, balanceDue, depositDueOn, depositFractionFor, paymentApproves, discountNeedsManager, discountPercent, ESTIMATE_TOTALS_SELECT, JOB_CARD_BILLING_SELECT, type BillingTotals } from '@/lib/estimate-billing';
import { ensureInvoice, sendInvoiceEmail, setInvoiceDueDate } from '@/lib/invoices';
import { creditStanding } from '@/lib/credit';
import { CLEARED_CUSTOMER_ANSWER, issueApprovalLink, revokeApprovalLinks, startWorkIfReady } from '@/lib/customer-approval';
import { approvalLinkUrl } from '@ejo/utils/approval-link';
import { financeOn, moduleIsOn } from '@/lib/modules';
import { prisma, JobCardStatus, setAuditActor, setAuditActorResolver, type Prisma } from '@ejo/database';
import { claimed, lockExisting } from '@/lib/integrity';
import { exceedsBalance, NUMBER_CLASH_TRIES, numberClashPause, retryOnNumberClash } from '@/lib/integrity-core';
import { APPROVAL_DEADLINE_WORKING_DAYS, APPROVAL_REMINDER_WORKING_DAYS, CANCELLED_COLLECTION_GRACE_WORKING_DAYS, READY_FOR_COLLECTION_GRACE_WORKING_DAYS } from '@/lib/workshop-constants';
import { workingDaysBetween, addWorkingDays } from '@/lib/utils/working-days';
import { pluralize } from '@/lib/utils/pluralize';
import { getSelectableJobCardStatuses, isReworkTransition as isReworkMove, needsOnBehalf } from '@/lib/job-card-status-rules';
import { checkReason, coverLabel, NO_LOGIN_REASON, onBehalfLine, statusStepRole, type OnBehalf, type StepRole } from '@/lib/workshop/on-behalf';
import { jobPersonKinds, peopleRolesText } from '@/lib/workshop/job-people';
import { hasLogin } from '@/lib/staff-rules';
import type { PermissionKey } from '@/lib/authz/catalogue';
import { PLATFORM_SUPPORT_LABEL } from '@/lib/authz/catalogue';
import { serviceJobCardCycle } from '@/lib/vehicle-service-cycle';
import { custodyReminderState, notDueYetMessage, type CustodyReminderKind } from '@/lib/custody-reminders';
import { estimatePdfFor } from '@/lib/document-pdfs';
import { jobEstimateTotals, nairaForPdf, vatLabel } from '@/lib/pdf/document-props';
import { signedInSession } from '@/lib/session';
import { sendEmail } from '@/lib/email';
import { whatsAppToCustomer, whatsAppToStaff } from '@/lib/whatsapp/send';
import { whatsAppPaymentReceipt } from '@/lib/whatsapp/documents';
import { depositSentence, detailsLine, jobRecord, vehicleText, visitText, waLongDate } from '@/lib/whatsapp/words';
import { renderSupervisorJobCardAssignedEmail } from '@/lib/email-templates/supervisor-job-card-assigned';
import { renderCustomerJobCardAcknowledgmentEmail } from '@/lib/email-templates/customer-job-card-acknowledgment';
import { renderJobCardDecisionEmail } from '@/lib/email-templates/job-card-decision';
import { renderTechnicianJobCardAssignedEmail } from '@/lib/email-templates/technician-job-card-assigned';
import { renderTechnicianResponseEmail } from '@/lib/email-templates/technician-response-notification';
import { renderEstimateSubmittedEmail } from '@/lib/email-templates/estimate-submitted-for-validation';
import { renderEstimateReadyForManagerEmail } from '@/lib/email-templates/estimate-ready-for-manager';
import { renderCustomerEstimateApprovedEmail } from '@/lib/email-templates/customer-estimate-approved';
import { renderEstimateReadyForCustomerNotificationEmail } from '@/lib/email-templates/estimate-ready-for-customer-notification';
import { renderEstimateNudgeEmail } from '@/lib/email-templates/estimate-nudge';
import { renderPaymentRecordedUpdateEmail } from '@/lib/email-templates/payment-recorded-update';
import { renderPaymentRequirementMetEmail } from '@/lib/email-templates/payment-requirement-met';
import { renderPaymentCompletedInFullEmail } from '@/lib/email-templates/payment-completed-in-full';
import { renderCustomerPaymentReceivedEmail } from '@/lib/email-templates/customer-payment-received';
import { renderCancellationRequestedEmail } from '@/lib/email-templates/cancellation-requested';
import { renderCancellationDeclinedEmail } from '@/lib/email-templates/cancellation-declined';
import { renderJobCardCancelledStaffEmail } from '@/lib/email-templates/job-card-cancelled-staff';
import { renderCustomerJobCardCancelledEmail } from '@/lib/email-templates/customer-job-card-cancelled';
import { renderCustomerApprovalReminderEmail } from '@/lib/email-templates/customer-approval-reminder';
import { renderCustomerJobCardClosedEmail } from '@/lib/email-templates/customer-job-card-closed';
import { renderCloseRequestedEmail } from '@/lib/email-templates/close-requested';
import { renderCloseRequestDeclinedEmail } from '@/lib/email-templates/close-request-declined';
import { renderCustomerVehicleCheckedOutEmail } from '@/lib/email-templates/customer-vehicle-checked-out';
import { renderJobCardClosedStaffEmail } from '@/lib/email-templates/job-card-closed-staff';
import { renderVehicleCheckedOutStaffEmail } from '@/lib/email-templates/vehicle-checked-out-staff';
import { renderCustomerCollectionOverdueEmail } from '@/lib/email-templates/customer-collection-overdue';
import { renderCustomerJobWorkUpdateEmail } from '@/lib/email-templates/customer-job-work-update';
import { renderCustomerJobInProgressEmail } from '@/lib/email-templates/customer-job-in-progress';
import { renderCustomerQualityCheckEmail } from '@/lib/email-templates/customer-quality-check';
import { renderCustomerJobCompletedEmail } from '@/lib/email-templates/customer-job-completed';
import { renderCustomerReadyForCollectionEmail } from '@/lib/email-templates/customer-ready-for-collection';
import { formatWeekdayDate, lagosYear } from '@/lib/utils/format-date';
import { customerLinks } from '@/lib/customer-links-core';

class WorkshopActionError extends Error {}

/** The signed-in session — looked up once per request, then reused. */
const sessionForRequest = cache(async () => {
  const session = await signedInSession();
  if (!session?.user?.id) return null;
  // A deactivated person is signed out immediately; an open session (or the
  // 5-minute cookie cache) never outlives the deactivation.
  const u = await prisma.user.findUnique({ where: { id: session.user.id }, select: { isActive: true } });
  return u?.isActive ? session : null;
});

// The audit journal resolves the actor from this request's cached session:
// an actor set inside requireUser() does not flow back to its caller (E2E-09).
// Outside a request (scheduled jobs, after()) there is no actor.
setAuditActorResolver(async () => {
  try {
    const acting = await actingForRequest();
    if (!acting) return null;
    return { userId: acting.id, source: 'portal', organisationId: acting.organisationId };
  } catch {
    return null;
  }
});

/** Who the business rules run as in this request: the signed-in person. */
const actingForRequest = cache(async (): Promise<{ id: string; organisationId: string | null } | null> => {
  const session = await sessionForRequest();
  if (!session?.user?.id) return null;
  const organisationId = (session.user as { organisationId?: string | null }).organisationId ?? null;
  return { id: session.user.id, organisationId };
});

export async function requireUser(): Promise<{ id: string }> {
  const acting = await actingForRequest();
  if (!acting) {
    throw new WorkshopActionError('Not authenticated.');
  }
  // Every write for the rest of this request is attributed to this user in
  // the audit journal (@ejo/database audit-journal).
  setAuditActor(acting.id, 'portal', acting.organisationId);
  return { id: acting.id };
}

export async function currentUserId(): Promise<string> {
  const user = await requireUser();
  return user.id;
}

async function currentUserIsMasterAdminUncached(): Promise<boolean> {
  // The platform support account keeps out of the business's own records
  // (EDITION.platformSupportLimited): it bypasses no workshop rule.
  if (EDITION.platformSupportLimited) return false;
  const user = await requireUser();
  const match = await prisma.userRole.findFirst({
    where: { userId: user.id, role: { isSuperAdmin: true } },
  });
  return Boolean(match);
}


/** Only the Job Card's assigned supervisor, or a Platform Administrator, may approve or reject it. */
export async function requireJobCardApprover(jobCard: { supervisorId: string | null }): Promise<{ id: string }> {
  const user = await requireUser();
  if (jobCard.supervisorId === user.id) {
    return user;
  }
  if (await currentUserIsMasterAdmin()) {
    return user;
  }
  return refuse('workshop.job.supervise', 'requireJobCardApprover', 'Only the assigned supervisor can approve or reject this Job Card.');
}

/**
 * Estimates, their reminders and anything else that carries an amount are
 * Money's (lib/modules.ts): refused while it is switched off, so no ₦ figure
 * is ever emailed from the operations-only edition, even by a direct call.
 */
function requireMoney(): void {
  if (!financeOn()) throw new WorkshopActionError('Estimates and amounts are kept in QuickBooks, not here.');
}

// ---------------------------------------------------------------------------
// FRONT DESK RUNS THE WHOLE JOB (lib/workshop/on-behalf.ts)
// ---------------------------------------------------------------------------

/**
 * Who is covering, when this person may take a step that belongs to the
 * job's supervisor or technician: Front Desk (or the Owner) of the job's
 * branch. Null when they may not.
 */
async function coverLabelFor(branchId: string | null | undefined): Promise<string | null> {
  if (!branchId) return null;
  if (!(await allows('workshop.job_card.create', { branchId }))) return null;
  return coverLabel((await getPrincipal()).roleSlugs);
}

/** A step taken on someone else's behalf: a checked reason, or a refusal. */
async function coverStep(o: { branchId: string | null | undefined; ofRole: StepRole; ofUserId?: string | null; reason?: string | null; key: PermissionKey; where: string; refusal: string }): Promise<OnBehalf | null> {
  const doneBy = await coverLabelFor(o.branchId);
  if (!doneBy) return refuse(o.key, o.where, o.refusal);
  // Nobody is on this step (the supervisor and technician are off by default,
  // or not picked for this job): it is the desk's own step, no reason needed.
  if (!o.ofUserId && !(o.reason ?? '').trim()) return null;
  const owner = o.ofUserId ? await prisma.user.findUnique({ where: { id: o.ofUserId }, select: { fullName: true, email: true } }) : null;
  // A person without a login never does a step themselves: the desk records it for them.
  const given = (o.reason ?? '').trim() || (owner && !hasLogin(owner.email) ? NO_LOGIN_REASON : '');
  const checked = checkReason(given, o.ofRole);
  if (!checked.ok) throw new WorkshopActionError(checked.message);
  return { doneBy, ofRole: o.ofRole, ofName: owner?.fullName ?? null, reason: checked.reason };
}

/** The job's supervisor (or the Platform Administrator), or Front Desk covering with a reason. */
async function asSupervisorOrCover(jobCard: { supervisorId: string | null; branchId: string | null }, reason: string | null | undefined, where: string, refusal: string): Promise<{ user: { id: string }; onBehalf: OnBehalf | null }> {
  const user = await requireUser();
  if (jobCard.supervisorId === user.id || await currentUserIsMasterAdmin()) return { user, onBehalf: null };
  const onBehalf = await coverStep({ branchId: jobCard.branchId, ofRole: 'Workshop Supervisor', ofUserId: jobCard.supervisorId, reason, key: 'workshop.job.supervise', where, refusal });
  return { user, onBehalf };
}

/** The job's technician (or the Platform Administrator), or Front Desk covering with a reason. */
async function asTechnicianOrCover(jobCard: { assignedTechnicianId: string | null; branchId: string | null }, reason: string | null | undefined, where: string, refusal: string): Promise<{ user: { id: string }; onBehalf: OnBehalf | null }> {
  const user = await requireUser();
  if (jobCard.assignedTechnicianId === user.id || await currentUserIsMasterAdmin()) return { user, onBehalf: null };
  const onBehalf = await coverStep({ branchId: jobCard.branchId, ofRole: 'Technician', ofUserId: jobCard.assignedTechnicianId, reason, key: 'workshop.job.work', where, refusal });
  return { user, onBehalf };
}

/**
 * The supervisor or technician hears that their step was done for them (an
 * email they can read without signing in). Never throws.
 */
function tellStepOwner(o: { jobCardId: string; jobNumber: string; branchId: string | null; ownerId: string | null | undefined; actorId: string; what: string; onBehalf: OnBehalf }): void {
  if (!o.ownerId || o.ownerId === o.actorId) return;
  emailColleaguesLater({
    branchId: o.branchId,
    userIds: [o.ownerId],
    exceptUserId: o.actorId,
    path: `/workshop/job-cards/${o.jobCardId}`,
    where: 'workshop.onBehalf',
    notice: {
      subject: `Job Card ${o.jobNumber}: ${o.what}`,
      heading: `${o.what} on Job Card ${o.jobNumber}`,
      intro: `${onBehalfLine(o.onBehalf)}.`,
      facts: [['Job Card', o.jobNumber], ['Step', o.what]],
      status: { label: 'Done for you', tone: 'info' },
      ctaLabel: 'Open the Job Card',
    },
  });
}

/** Runs an estimate line change in one transaction that first re-claims the
 * estimate in the status the editor saw (a no-op write that takes the row
 * lock). A concurrent approval is then either fully before the edit, which
 * is refused, or fully after it: an approved estimate never changes underneath. */
async function withEstimateUnchanged<T>(estimateId: string, seenStatus: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'MANAGER_APPROVED', work: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    claimed(
      await tx.estimate.updateMany({ where: { id: estimateId, status: seenStatus }, data: { status: seenStatus } }),
      'This estimate was just submitted or approved by someone else — refresh the page to see it.',
    );
    return work(tx);
  });
}

/** Emails the Job Card's creator when it is approved or rejected. Fail-soft:
 * an email failure never undoes the decision. */
async function notifyJobCardCreatorOfDecision(params: {
  jobCardId: string;
  jobNumber: string;
  decision: 'APPROVED' | 'REJECTED';
  approverId: string;
  rejectionReason?: string;
  notes?: string;
}): Promise<void> {
  try {
    const jobCard = await prisma.jobCard.findUnique({
      where: { id: params.jobCardId },
      select: {
        customer: { select: { fullName: true } },
        createdBy: { select: { id: true, fullName: true, email: true } },
        department: { select: { name: true } },
      },
    });
    if (!jobCard) return;
    const approver = await prisma.user.findUnique({
      where: { id: params.approverId },
      select: { fullName: true },
    });
    const orgContext = await getWorkshopOrgContext(jobCard.department?.name);
    const portalUrl = portalBaseUrl();
    await whatsAppToStaff({
      to: [jobCard.createdBy], key: 'staff_update', related: { type: 'JobCard', id: params.jobCardId },
      values: {
        what: params.decision === 'APPROVED' ? `Job Card ${params.jobNumber} approved` : `Job Card ${params.jobNumber} returned for correction`,
        details: detailsLine([['Customer', jobCard.customer.fullName], ['By', approver?.fullName ?? 'Supervisor'], ['Reason', params.rejectionReason]]),
        link: `${portalUrl}/workshop/job-cards/${params.jobCardId}`,
      },
    });

    await sendEmail(
      jobCard.createdBy.email,
      params.decision === 'APPROVED'
        ? `Job Card ${params.jobNumber} approved`
        : `Job Card ${params.jobNumber} returned for correction`,
      renderJobCardDecisionEmail({
        decision: params.decision,
        recipientName: jobCard.createdBy.fullName,
        jobNumber: params.jobNumber,
        customerName: jobCard.customer.fullName,
        approverName: approver?.fullName ?? 'Supervisor',
        rejectionReason: params.rejectionReason,
        notes: params.notes,
        jobCardUrl: `${portalUrl}/workshop/job-cards/${params.jobCardId}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
        departmentName: orgContext.departmentName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send Job Card decision email to creator', params.jobNumber, err);
  }
}

/** Found via the Workshop department, not a hard-coded id or name. */



export type EligibleSupervisor = { id: string; fullName: string; email: string };
export type EligibleSupervisorResult = {
  supervisors: EligibleSupervisor[];
  // True when nobody holds the Workshop Supervisor role in this department yet
  // and the list is Platform Administrators standing in. The UI must say so.
  usingFallback: boolean;
};

/** Who the pickers offer as a Job Card's supervisor: the Owner and the
 * branch's Workshop Supervisors (or Front Desk while that role is off), as
 * lib/duty-roles.ts decides. With nobody yet, the platform administrators,
 * flagged with `usingFallback: true`. Shared by the opening picker and the
 * reassignment picker so the rule lives in one place. */
async function listEligibleSupervisorsForDepartmentId(departmentId: string): Promise<EligibleSupervisorResult> {
  const dept = await prisma.department.findUnique({ where: { id: departmentId }, select: { branchId: true, branch: { select: { businessUnit: { select: { organisationId: true } } } } } });
  const organisationId = dept?.branch.businessUnit.organisationId;
  const departmentSupervisors = organisationId ? await prisma.user.findMany({
    where: await supervisorWhere(organisationId, dept?.branchId ?? null),
    orderBy: { fullName: 'asc' },
    select: { id: true, fullName: true, email: true },
  }) : [];
  if (departmentSupervisors.length > 0) {
    return { supervisors: departmentSupervisors, usingFallback: false };
  }
  const masterAdmins = await prisma.user.findMany({
    where: {
      isActive: true,
      roles: { some: { role: { isSuperAdmin: true } } },
    },
    orderBy: { fullName: 'asc' },
    select: { id: true, fullName: true, email: true },
  });
  return { supervisors: masterAdmins, usingFallback: true };
}

/** Opening picker: the supervisors for a new Job Card of this kind of work. */
export async function listEligibleSupervisors(kind?: string | null): Promise<EligibleSupervisorResult> {
  await requireUser();
  const department = await getWorkshopDepartmentFor(kind);
  return listEligibleSupervisorsForDepartmentId(department.id);
}

/** Reassignment picker: the Job Card's department is already known. */
export async function listEligibleSupervisorsForJobCard(jobCardId: string): Promise<EligibleSupervisorResult> {
  await requireUser();
  await seeJobCard(jobCardId, 'listEligibleSupervisorsForJobCard');
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: { departmentId: true },
  });
  if (!jobCard?.departmentId) {
    return { supervisors: [], usingFallback: false };
  }
  return listEligibleSupervisorsForDepartmentId(jobCard.departmentId);
}


// ---------------------------------------------------------------------------
// CUSTOMERS
// ---------------------------------------------------------------------------

/**
 * Customers and vehicles are the desk's (Front Desk, the Administrator, the
 * Owner / GMD): the floor (supervisor, technician) sees its own jobs only,
 * Accounts its lists. The same rule as the pages (lib/authz/routes.ts).
 */
async function requireDesk(where: string) {
  const user = await requireUser();
  if ((await allows('workshop.customer.manage')) || (await allows('crm.view')) || (await allows('workshop.job_card.create'))) return user;
  return refuse('workshop.customer.manage', where, "You don't have access to customers and vehicles.");
}

export async function listCustomers(search?: string) {
  await requireDesk('listCustomers');
  return prisma.customer.findMany({
    where: search
      ? {
          ...(await orgWhere()),
          OR: [
            { fullName: { contains: search, mode: 'insensitive' } },
            { email: { contains: search, mode: 'insensitive' } },
            { phone: { contains: search, mode: 'insensitive' } },
          ],
        }
      : await orgWhere(),
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      _count: { select: { vehicles: true, jobCards: true } },
      createdBy: { select: { fullName: true } },
    },
  });
}

export type CustomerSearchResult = {
  id: string;
  fullName: string;
  email: string | null; // null: no email on file (an imported customer)
  phone: string | null;
};

const PICKER_RESULT_LIMIT = 20;

/**
 * Typeahead search for SearchableSelect. Separate from listCustomers(),
 * which serves the full table page. Queries the whole customer table and
 * returns the top 20 matches; a blank query returns nothing.
 */
export async function searchCustomers(query: string): Promise<CustomerSearchResult[]> {
  await requireDesk('searchCustomers');
  const q = query.trim();
  if (!q) return [];
  return prisma.customer.findMany({
    where: {
      ...(await orgWhere()),
      OR: [
        { fullName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ],
    },
    orderBy: { fullName: 'asc' },
    take: PICKER_RESULT_LIMIT,
    select: { id: true, fullName: true, email: true, phone: true },
  });
}

/** Default picker suggestions before anything is typed: most recently registered customers. */
export async function listRecentCustomers(): Promise<CustomerSearchResult[]> {
  await requireUser();
  return prisma.customer.findMany({
    where: await orgWhere(),
    orderBy: { createdAt: 'desc' },
    take: 8,
    select: { id: true, fullName: true, email: true, phone: true },
  });
}

export type CreateCustomerInput = {
  customerType: 'INDIVIDUAL' | 'ORGANIZATION';
  fullName: string;
  /** Primary address, required from v28 (one short line, max 80 characters). */
  address: string;
  email: string;
  /** Primary phone, required from v28. */
  phone: string;
  altPhone?: string;
  tags?: string[];
  /** The customer agrees to receive updates on WhatsApp (the registration tick box; recorded with who and when). */
  whatsappOptIn?: boolean;
};

/** Returns the existing customer with this email, or creates one, so a
 * returning customer never gets a duplicate record. New customers need a
 * primary address and phone, and receive a welcome email with a one-time
 * set-password link (never a password). Front desk registers customers;
 * CRM managers and administrators may too. */
export async function findOrCreateCustomer(input: CreateCustomerInput) {
  if (!(await allows('workshop.customer.manage'))) await authorize('crm.manage', undefined, 'findOrCreateCustomer', 'Only front desk, managers and administrators can register customers.');
  const currentUser = await requireUser();
  const email = cleanEmail(input.email);
  const fullName = cleanName(input.fullName, input.customerType === 'ORGANIZATION' ? 'Organisation name' : 'Customer name');

  const existing = await prisma.customer.findUnique({ where: { email } });
  if (existing) {
    // Never hand back (or attach work to) another organisation's customer.
    if (!(await inMyOrganisation(existing.organisationId))) {
      throw new WorkshopActionError('That email address is already registered on the platform — use a different email for this customer.');
    }
    return { customer: existing, wasExisting: true, welcomeEmailSent: false };
  }

  // Required for new customers (older records may lack them).
  const address = cleanPrimaryAddress(input.address);
  const phone = cleanPhone(input.phone, { required: true, label: 'Phone number' })!;
  const altPhone = cleanPhone(input.altPhone, { required: false, label: 'Second phone number' });
  const tags = normaliseTags(input.tags ?? []);

  const branchId = await getWorkshopBranchId();
  const branch = await prisma.branch.findUniqueOrThrow({
    where: { id: branchId },
    select: { businessUnit: { select: { organisationId: true } } },
  });

  const customer = await prisma.customer.create({
    data: {
      organisationId: branch.businessUnit.organisationId,
      customerType: input.customerType,
      fullName,
      address,
      email,
      phone,
      altPhone,
      tags,
      createdById: currentUser.id,
      // WhatsApp agreement, as the colleague recorded it on the form (off unless ticked).
      ...(input.whatsappOptIn === true ? { whatsappOptIn: true, whatsappOptInAt: new Date(), whatsappOptInById: currentUser.id } : {}),
    },
  });

  await writeAuditLog({
    userId: currentUser.id,
    organisationId: customer.organisationId,
    action: 'customer.created',
    entityType: 'Customer',
    entityId: customer.id,
    metadata: { actor: 'staff', fullName: customer.fullName, email: customer.email, customerType: customer.customerType, phone, address, whatsappOptIn: input.whatsappOptIn === true },
  });

  const welcome = await sendCustomerAccessEmail(customer.id, 'welcome', currentUser.id);

  return { customer, wasExisting: false, welcomeEmailSent: welcome.sent };
}

// ---------------------------------------------------------------------------
// VEHICLES
// ---------------------------------------------------------------------------

export type VehicleSearchResult = {
  id: string;
  plateNumber: string | null;
  chassisNumber: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  vehicleType: 'PASSENGER' | 'COMMERCIAL' | null;
};

/**
 * A customer's vehicles for the Job Card picker. Scoped to one customer, so
 * no search is needed; `take: 50` is only a safety cap. Includes
 * vehicleType so the picker can load the right supervisors straight away.
 */
export async function listVehiclesForCustomer(customerId: string): Promise<VehicleSearchResult[]> {
  await requireDesk('listVehiclesForCustomer');
  if (!customerId) return [];
  return prisma.customerVehicle.findMany({
    where: { customerId, customer: await orgWhere() },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, plateNumber: true, chassisNumber: true, make: true, model: true, year: true, vehicleType: true },
  });
}

export async function listAllVehicles(search?: string, vehicleType?: 'PASSENGER' | 'COMMERCIAL', origin: Partial<Record<(typeof SOURCE_PARAMS)[number], string>> = {}) {
  await requireDesk('listAllVehicles');
  const q = search?.trim();
  const fence = await orgWhere();
  // Where each vehicle came from (created here or imported, which import) and when it entered EJO.
  const sf = parseSourceFilter(origin);
  const byOrigin = sourceWhere(sf, await importIdsFor(fence.organisationId ?? (await myOrganisationId()), sf)) as Prisma.CustomerVehicleWhereInput;
  return prisma.customerVehicle.findMany({
    where: {
      customer: fence,
      ...byOrigin,
      ...(vehicleType ? { vehicleType } : {}),
      ...(q
        ? {
            OR: [
              { plateNumber: { contains: q, mode: 'insensitive' } },
              { chassisNumber: { contains: q, mode: 'insensitive' } },
              { make: { contains: q, mode: 'insensitive' } },
              { model: { contains: q, mode: 'insensitive' } },
              // The vehicle's number in the old system, with or without its leading zeros.
              { externalId: { in: [q, q.replace(/^0+(?=\w)/, '')] } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      customer: { select: { fullName: true, email: true } },
      createdBy: { select: { fullName: true } },
    },
  });
}

export async function getVehicle(id: string) {
  await requireDesk('getVehicle');
  // Another organisation's vehicle behaves as "not found".
  return prisma.customerVehicle.findFirst({
    where: { id, customer: await orgWhere() },
    include: {
      customer: { select: { fullName: true, organisationId: true } },
      createdBy: { select: { fullName: true } },
    },
  });
}

export type CreateVehicleInput = {
  customerId: string;
  make?: string;
  model?: string;
  vehicleType?: 'PASSENGER' | 'COMMERCIAL';
  year?: number;
  plateNumber?: string;
  chassisNumber?: string;
  engineNumber?: string;
  engineType?: string;
  mileage?: number;
};

/** Nigerian plates are written like "LAG 123 AA". Stored uppercased with
 * single spaces so "lag 123  aa" and "LAG 123 AA" count as the same plate. */
function normalizePlate(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, ' ');
}

/** VINs are 17 characters with no spaces. Stored uppercased for duplicate matching. */
function normalizeChassis(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, '');
}

export async function createVehicle(input: CreateVehicleInput) {
  await authorize('workshop.customer.manage', undefined, 'createVehicle');
  const currentUser = await requireUser();
  if (!input.customerId) {
    throw new WorkshopActionError('A vehicle must belong to a customer.');
  }
  const owner = await prisma.customer.findFirst({ where: { id: input.customerId, ...(await orgWhere()) }, select: { id: true } });
  if (!owner) throw new WorkshopActionError('That customer could not be found.');

  // Enforced server-side; the form's `required` attributes can be bypassed.
  // Mileage and engine number stay optional (mileage is captured at Job Card
  // check-in; engine numbers are sometimes unavailable).
  const make = input.make?.trim();
  const model = input.model?.trim();
  const plateNumberRaw = input.plateNumber?.trim();
  const chassisNumberRaw = input.chassisNumber?.trim();
  if (!make || !model || !input.year || !plateNumberRaw || !chassisNumberRaw || !input.vehicleType) {
    throw new WorkshopActionError('Vehicle type, make, model, year, plate number, and chassis/VIN are all required to register a vehicle.');
  }

  const plateNumber = normalizePlate(plateNumberRaw);
  const chassisNumber = normalizeChassis(chassisNumberRaw);

  if (chassisNumber.length !== 17) {
    throw new WorkshopActionError('Chassis / VIN must be exactly 17 characters.');
  }

  // Friendly error before the unique constraint, which still catches two
  // submissions racing past this check.
  const existingByPlate = await prisma.customerVehicle.findUnique({ where: { plateNumber } });
  if (existingByPlate) {
    throw new WorkshopActionError(`A vehicle with plate number "${plateNumber}" is already registered.`);
  }
  const existingByChassis = await prisma.customerVehicle.findUnique({ where: { chassisNumber } });
  if (existingByChassis) {
    throw new WorkshopActionError(`A vehicle with chassis/VIN "${chassisNumber}" is already registered.`);
  }

  const vehicle = await prisma.customerVehicle.create({
    data: {
      customerId: input.customerId,
      make,
      model,
      vehicleType: input.vehicleType,
      year: input.year,
      plateNumber,
      chassisNumber,
      engineNumber: input.engineNumber?.trim() || null,
      engineType: input.engineType?.trim() || null,
      mileage: input.mileage ?? null,
      createdById: currentUser.id,
    },
  });
  // "Vehicle registered": the first entry on the vehicle's trail.
  await writeAuditLog({
    userId: currentUser.id,
    action: 'vehicle.created',
    entityType: 'CustomerVehicle',
    entityId: vehicle.id,
    metadata: { plateNumber: vehicle.plateNumber, chassisNumber: vehicle.chassisNumber, make: vehicle.make, model: vehicle.model, year: vehicle.year, customerId: vehicle.customerId },
  });
  return vehicle;
}

export type UpdateVehicleInput = {
  id: string;
  make?: string;
  model?: string;
  vehicleType?: 'PASSENGER' | 'COMMERCIAL';
  year?: number;
  plateNumber?: string;
  chassisNumber?: string;
  engineNumber?: string;
  engineType?: string;
  mileage?: number;
  serviceIntervalKm?: number;
  serviceIntervalDays?: number;
};

/** Same validation as createVehicle(); duplicate checks exclude this vehicle's own row. */
export async function updateVehicle(input: UpdateVehicleInput): Promise<void> {
  await authorize('workshop.customer.manage', undefined, 'updateVehicle');
  const currentUser = await requireUser();
  const existing = await prisma.customerVehicle.findFirst({ where: { id: input.id, customer: await orgWhere() } });
  if (!existing) {
    throw new WorkshopActionError('Vehicle not found.');
  }

  const make = input.make?.trim();
  const model = input.model?.trim();
  const plateNumberRaw = input.plateNumber?.trim();
  const chassisNumberRaw = input.chassisNumber?.trim();
  if (!make || !model || !input.year || !plateNumberRaw || !chassisNumberRaw || !input.vehicleType) {
    throw new WorkshopActionError('Vehicle type, make, model, year, plate number, and chassis/VIN are all required.');
  }

  const plateNumber = normalizePlate(plateNumberRaw);
  const chassisNumber = normalizeChassis(chassisNumberRaw);

  if (chassisNumber.length !== 17) {
    throw new WorkshopActionError('Chassis / VIN must be exactly 17 characters.');
  }

  const existingByPlate = await prisma.customerVehicle.findUnique({ where: { plateNumber } });
  if (existingByPlate && existingByPlate.id !== input.id) {
    throw new WorkshopActionError(`A vehicle with plate number "${plateNumber}" is already registered.`);
  }
  const existingByChassis = await prisma.customerVehicle.findUnique({ where: { chassisNumber } });
  if (existingByChassis && existingByChassis.id !== input.id) {
    throw new WorkshopActionError(`A vehicle with chassis/VIN "${chassisNumber}" is already registered.`);
  }

  await prisma.customerVehicle.update({
    where: { id: input.id },
    data: {
      make,
      model,
      vehicleType: input.vehicleType,
      year: input.year,
      plateNumber,
      chassisNumber,
      engineNumber: input.engineNumber?.trim() || null,
      engineType: input.engineType?.trim() || null,
      mileage: input.mileage ?? null,
      serviceIntervalKm: input.serviceIntervalKm ?? null,
      serviceIntervalDays: input.serviceIntervalDays ?? null,
    },
  });

  await writeAuditLog({
    userId: currentUser.id,
    action: 'vehicle.updated',
    entityType: 'CustomerVehicle',
    entityId: input.id,
    metadata: { plateNumber, make, model },
  });
}

/** Who last performed `action` on the entity and when, read from AuditLog
 * rather than a separate updatedBy column. Null if there is no such entry. */
export async function getLastEditInfo(entityType: string, entityId: string, action: string): Promise<{ userName: string; at: Date } | null> {
  await requireUser();
  // Only for records the person can see (today: vehicles and parts).
  if (entityType === 'CustomerVehicle') await seeVehicle(entityId, 'getLastEditInfo');
  else if (entityType === 'Part') await seePart(entityId, 'getLastEditInfo');
  else throw new Error(NOT_AVAILABLE);
  const entry = await prisma.auditLog.findFirst({
    where: { entityType, entityId, action },
    orderBy: { createdAt: 'desc' },
    select: { userId: true, createdAt: true },
  });
  if (!entry) return null;
  if (!entry.userId) return { userName: 'Unknown', at: entry.createdAt };
  const user = await prisma.user.findUnique({ where: { id: entry.userId }, select: { fullName: true } });
  return { userName: user?.fullName ?? 'Unknown', at: entry.createdAt };
}

/**
 * The names a record's history shows. The platform team is shown to the
 * workshop as "Platform support", as on the audit trail and notifications;
 * the platform team itself sees the names.
 */
async function historyNames(userIds: string[]): Promise<Map<string, { id: string; fullName: string }>> {
  if (!userIds.length) return new Map();
  const [users, viewerIsPlatform] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, roles: { select: { role: { select: { isSuperAdmin: true } } } } } }),
    currentUserIsMasterAdmin(),
  ]);
  return new Map(users.map((u: (typeof users)[number]) => [u.id, {
    id: u.id,
    fullName: !viewerIsPlatform && u.roles.some((r: { role: { isSuperAdmin: boolean } }) => r.role.isSuperAdmin) ? PLATFORM_SUPPORT_LABEL : u.fullName,
  }]));
}

export type VehicleAuditEntry = {
  id: string;
  action: string;
  createdAt: Date;
  metadata: unknown;
  user: { fullName: string } | null;
};

/** The vehicle's full audit history. Not capped. */
export async function getVehicleAuditTrail(vehicleId: string): Promise<VehicleAuditEntry[]> {
  await requireUser();
  await seeVehicle(vehicleId, 'getVehicleAuditTrail');
  const entries = await prisma.auditLog.findMany({
    where: { entityType: 'CustomerVehicle', entityId: vehicleId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const userIds = [
    ...new Set(entries.map((e: (typeof entries)[number]) => e.userId).filter((id: string | null): id is string => Boolean(id))),
  ];
  const userById = await historyNames(userIds);
  return entries.map((e: (typeof entries)[number]) => ({
    id: e.id,
    action: e.action,
    createdAt: e.createdAt,
    metadata: e.metadata,
    user: e.userId ? (userById.get(e.userId) ?? null) : null,
  }));
}

// ---------------------------------------------------------------------------
// JOB CARDS
// ---------------------------------------------------------------------------

/** JC-<year>-<sequence>, e.g. "JC-2026-000042".
 *
 * The next number comes from the highest jobNumber this year, not a row
 * count: a count undercounts once any Job Card is deleted and then repeats
 * the same number on every retry. The sequence is zero-padded to 6 digits,
 * so a descending string sort matches numeric order. Concurrent creates can
 * still collide; createJobCard retries on that.
 */
/** What the customer owes on a Job Card right now: its estimate through the
 * one shared calculation (lib/estimate-billing → @ejo/utils/billing). */
async function jobCardTotalsNow(jobCardId: string): Promise<BillingTotals> {
  const jc = await prisma.jobCard.findUnique({ where: { id: jobCardId }, select: { estimate: { select: ESTIMATE_TOTALS_SELECT }, ...JOB_CARD_BILLING_SELECT } });
  return jobCardTotals(jc?.estimate, jc ? billingOf(jc) : null);
}

async function generateJobNumber(): Promise<string> {
  const year = lagosYear();
  const prefix = `JC-${year}-`;
  const latest = await prisma.jobCard.findFirst({
    where: { jobNumber: { startsWith: prefix } },
    orderBy: { jobNumber: 'desc' },
    select: { jobNumber: true },
  });
  // A binned number stays reserved (lib/recycle-bin/numbers.ts).
  const binned = await highestBinnedReference('JobCard', prefix);
  const nextSequence = highestSequence(prefix, [latest?.jobNumber, binned]) + 1;
  return `${prefix}${String(nextSequence).padStart(6, '0')}`;
}

export async function listJobCards(status?: JobCardStatus, search?: string, vehicleType?: 'PASSENGER' | 'COMMERCIAL') {
  await requireUser();
  const q = search?.trim();
  const reach = await jobCardReach();

  return prisma.jobCard.findMany({
    where: {
      ...reach,
      ...(status ? { status } : {}),
      ...(vehicleType ? { vehicle: { vehicleType } } : {}),
      ...(q
        ? {
            OR: [
              { jobNumber: { contains: q, mode: 'insensitive' } },
              { customer: { fullName: { contains: q, mode: 'insensitive' } } },
              { vehicle: { plateNumber: { contains: q, mode: 'insensitive' } } },
              { vehicle: { chassisNumber: { contains: q, mode: 'insensitive' } } },
              { assignedTechnician: { fullName: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      customer: { select: { fullName: true, phone: true } },
      vehicle: { select: { id: true, make: true, model: true, plateNumber: true, vehicleType: true } },
      assignedTechnician: { select: { fullName: true } },
    },
  });
}

export type JobCardListFilters = {
  stage?: string; dateField?: string; from?: string; to?: string;
  technicianId?: string; supervisorId?: string; createdById?: string; comebacks?: boolean;
};

/**
 * The Job Cards list with the stage and date filters every count in the app
 * links to (lib/job-flow.ts), and the total, so the number on a tile always
 * equals the list it opens. Up to 300 rows are shown.
 */
export async function listJobCardsFiltered(search: string | undefined, vehicleType: 'PASSENGER' | 'COMMERCIAL' | undefined, f: JobCardListFilters) {
  await requireUser();
  const q = search?.trim();
  const reach = await jobCardReach();
  const and: Prisma.JobCardWhereInput[] = [reach];
  if (isStageFilter(f.stage)) and.push(stageWhere(f.stage) as Prisma.JobCardWhereInput);
  if (isDateField(f.dateField)) and.push(dateWhere(f.dateField, f.from, f.to) as Prisma.JobCardWhereInput);
  if (f.technicianId) and.push({ assignedTechnicianId: f.technicianId });
  if (f.supervisorId) and.push({ supervisorId: f.supervisorId });
  if (f.createdById) and.push({ createdById: f.createdById });
  if (f.comebacks) and.push({ comebackOfId: { not: null } });
  if (vehicleType) and.push({ vehicle: { vehicleType } });
  if (q) {
    and.push({
      OR: [
        { jobNumber: { contains: q, mode: 'insensitive' } },
        { customer: { fullName: { contains: q, mode: 'insensitive' } } },
        { vehicle: { plateNumber: { contains: q, mode: 'insensitive' } } },
        { vehicle: { chassisNumber: { contains: q, mode: 'insensitive' } } },
        { assignedTechnician: { fullName: { contains: q, mode: 'insensitive' } } },
      ],
    });
  }
  const where: Prisma.JobCardWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.jobCard.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: {
        customer: { select: { fullName: true, phone: true } },
        vehicle: { select: { id: true, make: true, model: true, plateNumber: true, vehicleType: true } },
        assignedTechnician: { select: { fullName: true } },
        inspection: { select: { status: true } },
      },
    }),
    prisma.jobCard.count({ where }),
  ]);
  return { rows, total };
}

/** How many Job Cards are at each stage, within the person's reach (the tabs above the list). */
export async function countJobCardsByStage(): Promise<Record<string, number>> {
  await requireUser();
  const reach = await jobCardReach();
  const keys = STAGE_FILTERS.map((s) => s.key);
  const counts = await Promise.all(keys.map((k) => prisma.jobCard.count({ where: { AND: [reach, stageWhere(k) as Prisma.JobCardWhereInput] } })));
  return Object.fromEntries(keys.map((k, i) => [k, counts[i]!]));
}

async function getJobCardUnscoped(id: string) {
  await requireUser();
  return prisma.jobCard.findUnique({
    where: { id },
    include: {
      customer: true,
      vehicle: true,
      // The employee ID shows beside the name, and stays after a person is deleted permanently.
      assignedTechnician: { select: { id: true, fullName: true, employeeId: true } },
      supervisor: { select: { id: true, fullName: true, employeeId: true } },
      approvedBy: { select: { id: true, fullName: true } },
      department: { select: { id: true, name: true } },
      createdBy: { select: { id: true, fullName: true } },
      // The organisation's billing switches travel with the branch (lib/estimate-billing billingOf).
      branch: { select: { name: true, address: true, hotlines: true, email: true, businessUnit: { select: { organisation: { select: BILLING_SETTINGS_SELECT } } } } },
      complaints: { orderBy: { sequenceNumber: 'asc' } },
      // Estimate lines and payments, for the Vehicle Collection Receipt.
      estimate: { include: { lineItems: { orderBy: { createdAt: 'asc' } } } },
      payments: { orderBy: { recordedAt: 'asc' }, include: { recordedBy: { select: { fullName: true } } } },
      refunds: { orderBy: { recordedAt: 'asc' }, include: { recordedBy: { select: { fullName: true } } } },
      // Used only to tell whether the Job Card was ever cancelled (for the
      // receipt's cancelled variant). After checkout its status is CHECKED_OUT
      // either way, so this is the only place that fact survives.
      cancellationRequests: {
        where: { status: 'APPROVED' },
        orderBy: { decidedAt: 'desc' },
        take: 1,
        select: {
          reason: true,
          decidedAt: true,
          requestedBy: { select: { fullName: true } },
          decidedBy: { select: { fullName: true } },
        },
      },
      // Store Parts Request numbers, listed on the receipt's organisation copy.
      partRequestSlips: { select: { referenceNumber: true } },
      // A comeback: the earlier job this visit puts right under warranty.
      comebackOf: { select: { id: true, jobNumber: true } },
    },
  });
}

export type JobCardAuditEntry = {
  id: string;
  action: string;
  createdAt: Date;
  metadata: unknown;
  user: { fullName: string } | null;
};

/** The Job Card's audit trail (AuditLog rows for this entity), newest first. */
export async function getJobCardAuditTrail(jobCardId: string): Promise<JobCardAuditEntry[]> {
  await requireUser();
  await seeJobCard(jobCardId, 'getJobCardAuditTrail');
  // Not capped: a 50-row cap once hid a busy Job Card's earliest entries,
  // including its creation. The UI decides how many to show.
  const entries = await prisma.auditLog.findMany({
    where: { entityType: 'JobCard', entityId: jobCardId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const userIds = [
    ...new Set(
      entries.map((e: (typeof entries)[number]) => e.userId).filter((id: string | null): id is string => Boolean(id)),
    ),
  ];
  const userById = await historyNames(userIds);
  return entries.map((e: (typeof entries)[number]) => ({
    id: e.id,
    action: e.action,
    createdAt: e.createdAt,
    metadata: e.metadata,
    user: e.userId ? (userById.get(e.userId) ?? null) : null,
  }));
}

export type CreateJobCardInput = {
  customerId: string;
  vehicleId: string;
  complaints: string[];
  /** Required with finance on; optional in the operations-only edition (picked later on the Job Card, if the job needs one). */
  supervisorId?: string | null;
  mileageAtCheckIn?: number;
  /** What kind of visit (lib/workshop/job-types.ts). SERVICE and
   * SERVICE_AND_REPAIR start the vehicle's next-service count once checked
   * out (Service Tracker, reminders, the customer's "next service"). */
  jobType: string;
  /** Check-in: fuel in eighths (0–8) and what was left in the vehicle. */
  fuelLevel?: number | null;
  itemsInVehicle?: string | null;
  /** Spraying only: the colour, its paint code and the panels. */
  sprayColour?: string | null;
  sprayColourCode?: string | null;
  sprayPanels?: string[];
  /** Car wash only: the package. */
  washPackage?: string | null;
  /** A comeback: the earlier Job Card on this vehicle whose guarantee this visit is under. */
  comebackOfId?: string | null;
  /** Opened from a workshop booking: the booking is marked arrived and linked to this Job Card. */
  appointmentId?: string | null;
};


export async function createJobCard(input: CreateJobCardInput) {
  await authorize('workshop.job_card.create', undefined, 'createJobCard');
  const user = await requireUser();
  if (!input.customerId || !input.vehicleId) {
    throw new WorkshopActionError('Choose the customer and the vehicle to open a Job Card.');
  }
  // Operations-only edition: no supervisor approval step; a supervisor is optional.
  const opsCheckIn = !financeOn();
  if (!input.supervisorId && !opsCheckIn) {
    throw new WorkshopActionError('A supervisor must be assigned to open a Job Card.');
  }
  if (input.mileageAtCheckIn !== undefined && input.mileageAtCheckIn !== null && (!Number.isInteger(input.mileageAtCheckIn) || input.mileageAtCheckIn < 0 || input.mileageAtCheckIn > 5_000_000)) {
    throw new WorkshopActionError('Enter the mileage as a whole number of kilometres.');
  }
  // What front desk entered for this kind of visit: checked, and the reason
  // written for a car wash or a service when left blank (lib/workshop/job-types.ts).
  const checked = checkIn({ ...input, complaints: input.complaints });
  if (typeof checked === 'string') throw new WorkshopActionError(checked);
  const visit = checked;
  const complaints = visit.complaints;

  // The department follows the work (lib/workshop/routing.ts), never client
  // input. The vehicle must belong to this organisation.
  const vehicle = await prisma.customerVehicle.findFirst({
    where: { id: input.vehicleId, customer: await orgWhere() },
    select: { vehicleType: true, make: true, model: true, plateNumber: true, customerId: true },
  });
  if (!vehicle) {
    throw new WorkshopActionError('That vehicle could not be found.');
  }
  // The Job Card is always filed under the vehicle's owner.
  if (vehicle.customerId !== input.customerId) {
    throw new WorkshopActionError('That vehicle belongs to a different customer — choose the customer again.');
  }
  const department = await getWorkshopDepartmentFor(visit.jobType);

  if (input.supervisorId) {
    const fits = opsCheckIn
      // Anyone on the staff list, with or without a login (as on the paper job card).
      ? await prisma.user.findFirst({ where: { id: input.supervisorId, isActive: true, deletedAt: null, accountType: 'EMPLOYEE', ...(await myOrganisationId().then((o) => (o ? { organisationId: o } : {}))), NOT: { roles: { some: { role: { isSuperAdmin: true } } } } }, select: { id: true } })
      : await isEligibleSupervisor(input.supervisorId, department.id);
    if (!fits) throw new WorkshopActionError('The selected person cannot supervise Job Cards in this workshop.');
  }

  const branchId = await getWorkshopBranchId();
  const isService = visit.isService;
  const now = new Date();

  // A comeback is only on this vehicle's own earlier, checked-out job whose
  // guarantee still runs (lib/money/warranty.ts), never chosen freely.
  let comebackOf: { id: string; jobNumber: string } | null = null;
  if (input.comebackOfId) {
    const prior = await prisma.jobCard.findFirst({
      where: { id: input.comebackOfId, vehicleId: input.vehicleId, status: JobCardStatus.CHECKED_OUT, customer: await orgWhere() },
      select: { id: true, jobNumber: true, warrantyUntil: true, warrantyUntilKm: true },
    });
    if (!prior || !guaranteeRuns(prior, now, input.mileageAtCheckIn ?? null)) {
      throw new WorkshopActionError('That earlier Job Card is no longer under the workshop’s guarantee — open this visit as a new job.');
    }
    comebackOf = { id: prior.id, jobNumber: prior.jobNumber };
  }

  // A car wash with a list price is a quick check-in (lib/workshop/car-wash.ts):
  // priced, approved by the person opening it and started at once.
  const org = await prisma.branch.findUnique({ where: { id: branchId }, select: { businessUnit: { select: { organisation: { select: { carWashPrices: true, vatEnabled: true, vatRate: true } } } } } });
  const settings = org?.businessUnit.organisation;
  const washPrice = visit.jobType === 'CAR_WASH' && !comebackOf ? carWashPrice(settings?.carWashPrices, visit.washPackage) : null;
  const quickWash = washPrice !== null && isWashPackage(visit.washPackage) ? carWashLine(visit.washPackage, washPrice) : null;
  // Operations-only edition: a car wash with a package starts at once, with no price (finance is in QuickBooks).
  const quickStart = Boolean(quickWash) || (!financeOn() && visit.jobType === 'CAR_WASH' && !comebackOf && isWashPackage(visit.washPackage));

  // Retries only on a jobNumber collision (two creates reading the same
  // latest number). Any other error is re-thrown immediately.
  // On success we break out with `created` so the notification emails below
  // run once, outside the retry loop.
  async function attemptCreate(jobNumber: string) {
    return prisma.$transaction(async (tx) => {
    // One open Job Card per vehicle: the vehicle row is locked while this is
    // decided, so a double click (or two desks at once) opens exactly one.
    await lockExisting(tx, 'customerVehicle', [input.vehicleId], 'That vehicle could not be found.');
    const open = await tx.jobCard.findFirst({ where: { vehicleId: input.vehicleId, status: { notIn: [JobCardStatus.CANCELLED, JobCardStatus.CLOSED, JobCardStatus.CHECKED_OUT] } }, select: { jobNumber: true } });
    if (open) throw new WorkshopActionError(`This vehicle already has an open Job Card (${open.jobNumber}) — continue on that one.`);
    return tx.jobCard.create({
      data: {
        jobNumber,
        branchId,
        departmentId: department.id,
        customerId: input.customerId,
        vehicleId: input.vehicleId,
        supervisorId: input.supervisorId || null,
        mileageAtCheckIn: input.mileageAtCheckIn ?? null,
        // No approval step in the operations-only edition: the job is ready to work on once checked in.
        ...(opsCheckIn && !quickStart ? { approvalStatus: 'APPROVED' as const, approvedById: user.id, approvedAt: now, approvalNotes: DESK_APPROVAL_NOTE } : {}),
        isService,
        jobType: visit.jobType,
        fuelLevel: visit.fuelLevel,
        itemsInVehicle: visit.itemsInVehicle,
        sprayColour: visit.sprayColour,
        sprayColourCode: visit.sprayColourCode,
        sprayPanels: visit.sprayPanels,
        washPackage: visit.washPackage,
        comebackOfId: comebackOf?.id ?? null,
        createdById: user.id,
        status: quickStart ? JobCardStatus.IN_PROGRESS : JobCardStatus.CHECKED_IN,
        ...(quickStart && !(financeOn() && quickWash) ? {
          approvalStatus: 'APPROVED' as const, approvedById: user.id, approvedAt: now, workStartedAt: now,
          approvalNotes: 'Quick car wash: started at check-in.',
        } : {}),
        ...(financeOn() && quickWash ? {
          approvalStatus: 'APPROVED' as const, approvedById: user.id, approvedAt: now, workStartedAt: now,
          approvalNotes: 'Quick car wash: priced from the price list and started at check-in.',
          // The price list is the approved estimate; the customer asked for it at the desk.
          estimate: {
            create: {
              status: 'MANAGER_APPROVED' as const, submittedAt: now, approvedAt: now, approvedById: user.id, managerApprovedAt: now, managerApprovedById: user.id,
              customerNotifiedAt: now, customerNotifiedById: user.id, customerApprovedAt: now, customerApprovedVia: 'COUNTER', customerApprovedByStaffId: user.id,
              vatRate: settings?.vatEnabled ? Number(settings.vatRate) : 0,
              createdById: user.id,
              lineItems: { create: [{ ...quickWash, enteredById: user.id }] },
            },
          },
        } : {}),
        complaints: {
          create: complaints.map((description, i) => ({
            sequenceNumber: i + 1,
            description,
          })),
        },
      },
      include: {
        customer: { select: { fullName: true, email: true } },
        supervisor: { select: { fullName: true, email: true } },
        complaints: { orderBy: { sequenceNumber: 'asc' } },
      },
    });
    });
  }

  const MAX_ATTEMPTS = NUMBER_CLASH_TRIES;
  let created: Awaited<ReturnType<typeof attemptCreate>> | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const jobNumber = await generateJobNumber();
    try {
      created = await attemptCreate(jobNumber);
      break;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      const target = (err as { meta?: { target?: unknown } } | null)?.meta?.target;
      // `meta.target` is usually an array of column names on Postgres, but can
      // be a string; accept both.
      const isJobNumberCollision =
        code === 'P2002' &&
        ((Array.isArray(target) && target.includes('jobNumber')) ||
          (typeof target === 'string' && target.includes('jobNumber')));
      if (isJobNumberCollision && attempt < MAX_ATTEMPTS) {
        await numberClashPause(attempt);
        continue;
      }
      throw err;
    }
  }

  if (!created) {
    throw new WorkshopActionError('Could not generate a unique Job Card number after several attempts — please try again.');
  }

  // Notify the assigned supervisor (a quick car wash needs nobody's review).
  // Fail-soft: an email failure never undoes the creation.
  if (!quickStart && created.supervisor) try {
    const orgContext = await getWorkshopOrgContext(department.name);
    const portalUrl = portalBaseUrl();
    await whatsAppToStaff({
      to: [created.supervisor], key: 'staff_assigned', related: { type: 'JobCard', id: created.id },
      values: { what: `Job Card ${created.jobNumber}, to supervise`, details: detailsLine([['Customer', created.customer.fullName], ['Vehicle', vehicleText(vehicle)]]), link: `${portalUrl}/workshop/job-cards/${created.id}` },
    });
    await sendEmail(
      created.supervisor!.email,
      `New Job Card ${created.jobNumber} assigned to you`,
      renderSupervisorJobCardAssignedEmail({
        supervisorName: created.supervisor!.fullName,
        jobNumber: created.jobNumber,
        customerName: created.customer.fullName,
        vehicleDescription: [vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'Vehicle',
        complaints: created.complaints.map((c: (typeof created.complaints)[number]) => c.description),
        jobCardUrl: `${portalUrl}/workshop/job-cards/${created.id}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
        departmentName: orgContext.departmentName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send supervisor notification email for Job Card', created.jobNumber, err);
  }

  // Customer email in its own try/catch so one failure doesn't stop the other.
  // Links go to the website, where the customer's dashboard lives.
  try {
    const orgContext = await getWorkshopOrgContext(department.name);
    const websiteUrl = websiteBaseUrl();
    await whatsAppToCustomer({
      customerId: input.customerId, key: 'job_checked_in', related: { type: 'JobCard', id: created.id },
      values: { vehicle: vehicleText(vehicle), visit: visitText(visit.jobType), record: jobRecord(created.jobNumber), link: customerLinks(websiteUrl).jobCard(created.id) },
    });
    await sendEmail(
      created.customer.email,
      `Your vehicle is checked in — Job Card ${created.jobNumber}`,
      renderCustomerJobCardAcknowledgmentEmail({
        customerName: created.customer.fullName,
        jobNumber: created.jobNumber,
        vehicleDescription: [vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'Vehicle',
        complaints: created.complaints.map((c: (typeof created.complaints)[number]) => c.description),
        dashboardUrl: `${customerLinks(websiteUrl).jobCard(created.id)}`,
        logoUrl: `${websiteUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
        departmentName: orgContext.departmentName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send customer acknowledgment email for Job Card', created.jobNumber, err);
  }

  await writeAuditLog({
    userId: user.id,
    action: 'job_card.created',
    entityType: 'JobCard',
    entityId: created.id,
    metadata: { jobNumber: created.jobNumber, departmentId: department.id, supervisorId: input.supervisorId, isService, jobType: visit.jobType, ...(comebackOf ? { comebackOf: comebackOf.jobNumber } : {}), ...(quickWash ? { quickCarWash: quickWash.description, price: quickWash.amount } : {}) },
  });

  // Opened from a booking: the booking is marked arrived and points to this
  // Job Card (only a booking of this organisation that is still open; a
  // booking by someone new takes the customer and vehicle chosen here).
  if (input.appointmentId && /^[a-z0-9]{20,40}$/.test(input.appointmentId)) {
    const linked = await prisma.appointment.updateMany({
      where: { id: input.appointmentId, ...(await orgWhere()), status: { in: ['REQUESTED', 'CONFIRMED'] }, jobCardId: null },
      data: { status: 'ARRIVED', jobCardId: created.id, customerId: input.customerId, vehicleId: input.vehicleId },
    });
    if (linked.count) await writeAuditLog({ userId: user.id, action: 'appointment.arrived', entityType: 'Appointment', entityId: input.appointmentId, metadata: { jobNumber: created.jobNumber } });
  }


  return created;
}

export async function updateJobCardStatus(id: string, status: JobCardStatus, collectedByName?: string, reworkReason?: string, onBehalfReason?: string) {
  return moveJobCardStatus(id, status, collectedByName, reworkReason, onBehalfReason, false);
}

/**
 * One status move, with every check of updateJobCardStatus. `quiet`: the
 * customer is not messaged for this move (the short job flow passes through
 * final checks and completed on its way to Ready for collection, and the
 * customer hears once, at Ready for collection).
 */
async function moveJobCardStatus(id: string, status: JobCardStatus, collectedByName: string | undefined, reworkReason: string | undefined, onBehalfReason: string | undefined, quiet: boolean) {
  const user = await requireUser();
  const jobCard = await prisma.jobCard.findUnique({
    where: { id },
    select: {
      status: true,
      jobNumber: true,
      departmentId: true,
      branchId: true,
      workStartedAt: true,
      completedAt: true,
      checkedOutAt: true,
      isService: true,
      jobType: true,
      mileageAtCheckIn: true,
      createdById: true,
      supervisorId: true,
      assignedTechnicianId: true,
      customerId: true,
      // Approved credit notes lower what is owed (lib/money/rules.ts credited).
      creditNotes: { where: { status: 'APPROVED' }, select: { amount: true } },
      branch: { select: { businessUnit: { select: { organisation: { select: { ...BILLING_SETTINGS_SELECT, warrantyTerms: true } } } } } },
      department: { select: { name: true } },
      customer: { select: { fullName: true, email: true } },
      vehicle: { select: { make: true, model: true, plateNumber: true } },
      estimate: { select: { ...ESTIMATE_TOTALS_SELECT, customerApprovedVia: true } },
      payments: { select: { amount: true } },
      refunds: { select: { amount: true } },
    },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  // Only someone who may see this Job Card (its branch, their organisation)
  // can move it. A refusal is audited and reads as "not available".
  await authorizeOnJobCard('workshop.job_card.view', id, 'workshop.updateJobCardStatus');
  // Re-saving the current status is a no-op: no reset of the collection
  // clock, no overwritten collector, no audit entry.
  if (jobCard.status === status) {
    return (await prisma.jobCard.findUnique({ where: { id } }))!;
  }
  // CLOSED and CANCELLED are only set by the Owner approval flows
  // (approveCloseRequest, approveCancellationRequest), never here.
  if (status === JobCardStatus.CLOSED) {
    throw new WorkshopActionError('A Job Card is closed by approving a close request, not directly — see Request Close.');
  }
  if (status === JobCardStatus.CANCELLED) {
    throw new WorkshopActionError('A Job Card is cancelled by approving a cancellation request, not directly — see Request Cancellation.');
  }
  // A cancelled Job Card is terminal; the only remaining step is handing the
  // vehicle back (CHECKED_OUT).
  if (jobCard.status === JobCardStatus.CANCELLED && status !== JobCardStatus.CHECKED_OUT) {
    throw new WorkshopActionError('This Job Card is cancelled — the only status change available is checking the vehicle out.');
  }
  // A cancelled Job Card that took money can't hand the vehicle back until
  // Accounts has refunded all of it, so a refund is never forgotten.
  if (jobCard.status === JobCardStatus.CANCELLED && status === JobCardStatus.CHECKED_OUT) {
    // (Operations-only edition: no money is taken in EJO, so nothing waits for a refund here.)
    // Handing a cancelled vehicle back is the front desk's step for that
    // branch (same rule as a cancelled Vehicle Service).
    await authorizeOnJobCard('workshop.job_card.create', id, 'workshop.handBackCancelledJobCard');
    const paid = jobCard.payments.reduce((sum: number, p: { amount: unknown }) => sum + Number(p.amount), 0);
    const refunded = jobCard.refunds.reduce((sum: number, r: { amount: unknown }) => sum + Number(r.amount), 0);
    const owed = Math.round((paid - refunded) * 100) / 100;
    if (financeOn() && owed > 0) {
      throw new WorkshopActionError(`₦${owed.toLocaleString('en-NG', { minimumFractionDigits: 2 })} paid on this Job Card must be refunded (recorded under Refunds) before the vehicle can be handed back.`);
    }
  }
  // No checkout while money is owed. Cancelled Job Cards are exempt: nothing
  // is being paid for, the vehicle is only waiting to be collected. An
  // organisation on credit may leave with a balance once invoiced, within
  // its credit limit (a Job Card the Owner has closed has had that decision).
  // Operations-only edition (finance in QuickBooks): no payment step at checkout.
  if (
    financeOn()
    && status === JobCardStatus.CHECKED_OUT
    && jobCard.status !== JobCardStatus.CANCELLED
  ) {
    const totalEstimate = jobCardTotals(jobCard.estimate, billingOf(jobCard)).total;
    // Paid, plus approved credit notes (money the customer no longer owes).
    const totalPaid = jobCard.payments.reduce((sum: number, p: { amount: unknown }) => sum + Number(p.amount), 0) + credited(jobCard.creditNotes);
    if (!paidInFull(totalPaid, totalEstimate)) {
      await leaveOnCredit(id, balanceDue(totalEstimate, totalPaid), user.id, {
        checkLimit: jobCard.status !== JobCardStatus.CLOSED,
        refusal: 'Payment must be completed in full before this Job Card can be checked out.',
      });
    }
  }
  const priorStatus = jobCard.status;
  // The collector's name is required on checkout, as on a parts release.
  if (status === JobCardStatus.CHECKED_OUT && priorStatus !== JobCardStatus.CHECKED_OUT && !collectedByName?.trim()) {
    throw new WorkshopActionError('The name of whoever is collecting the vehicle is required to check it out.');
  }
  // Enforce the standard forward progression server-side. Platform Administrator
  // bypasses it. CHECKED_OUT and cancellation moves are covered by the guards
  // above; this only handles plain single-step moves.
  // Front Desk (or the Owner) covering a step that is the supervisor's or the technician's.
  let onBehalf: OnBehalf | null = null;
  if (priorStatus !== status && priorStatus !== JobCardStatus.CANCELLED) {
    const isMasterAdmin = await currentUserIsMasterAdmin();
    if (!isMasterAdmin) {
      const managers = await listEligibleManagersForBranch(jobCard.branchId);
      const roleContext = {
        isMasterAdmin: false,
        isSupervisor: jobCard.supervisorId === user.id,
        isAssignedTechnician: jobCard.assignedTechnicianId === user.id,
        isEligibleManager: managers.supervisors.some((m) => m.id === user.id),
        mayCover: Boolean(await coverLabelFor(jobCard.branchId)),
      };
      if (needsOnBehalf(priorStatus, status, roleContext)) {
        const ofRole = statusStepRole(priorStatus, status, Boolean(jobCard.assignedTechnicianId));
        onBehalf = await coverStep({
          branchId: jobCard.branchId,
          ofRole,
          ofUserId: ofRole === 'Technician' ? jobCard.assignedTechnicianId : jobCard.supervisorId,
          reason: onBehalfReason ?? reworkReason,
          key: 'workshop.job.work',
          where: 'updateJobCardStatus',
          refusal: 'This step is taken by the job\'s supervisor or technician.',
        });
      }
      // A quick car wash (priced at the desk, lib/workshop/car-wash.ts) goes
      // straight from the wash to completed and on to checked out once paid:
      // front desk and the people on it move it.
      const quickWash = jobCard.jobType === 'CAR_WASH' && (!financeOn() || jobCard.estimate?.customerApprovedVia === 'COUNTER');
      const mayMoveWash = quickWash && (roleContext.isSupervisor || roleContext.isAssignedTechnician || roleContext.isEligibleManager || await allows('workshop.job_card.create', { branchId: jobCard.branchId }));
      const allowed = quickWash
        ? [...new Set([...(mayMoveWash ? carWashNextStatuses(priorStatus) : []), ...getSelectableJobCardStatuses(priorStatus, roleContext)])] as JobCardStatus[]
        : getSelectableJobCardStatuses(priorStatus, roleContext);
      if (!allowed.includes(status)) {
        throw new WorkshopActionError(`This Job Card can't move from ${priorStatus} to ${status} directly — choose one of the next steps offered on the page.`);
      }
    }
  }
  // Rework is the one allowed backward move (see job-card-status-rules.ts).
  // It needs a reason and is logged as its own action.
  const isReworkTransition = isReworkMove(priorStatus, status);
  if (isReworkTransition && !reworkReason?.trim()) {
    throw new WorkshopActionError('A reason is required to send this Job Card back for rework.');
  }
  // Reworking a vehicle whose close is already being decided would leave
  // the Owner approving a close for unfinished work.
  if (isReworkTransition) {
    const pendingClose = await prisma.closeRequest.findFirst({ where: { jobCardId: id, status: 'PENDING' }, select: { id: true } });
    if (pendingClose) {
      throw new WorkshopActionError('A close request is pending for this Job Card — decline it first, then send the vehicle back for rework.');
    }
  }
  // Compare-and-set: the move only happens if the Job Card is still in the
  // status this person saw. Two concurrent moves can't both win, and a
  // cancellation approved meanwhile can't be overwritten.
  claimed(await prisma.jobCard.updateMany({
    where: { id, status: priorStatus },
    data: {
      status,
      readyForCollectionAt: isReworkTransition && priorStatus === JobCardStatus.READY_FOR_COLLECTION ? null : status === JobCardStatus.READY_FOR_COLLECTION ? new Date() : undefined,
      // Set only on first arrival at each status, never overwritten by a later
      // return (e.g. IN_PROGRESS again after AWAITING_PARTS).
      workStartedAt: status === JobCardStatus.IN_PROGRESS && !jobCard.workStartedAt ? new Date() : undefined,
      // Rework after sign-off reopens the work: completion and
      // ready-for-collection are cleared so they record the final finish
      // (the audit trail keeps each pass).
      completedAt: isReworkTransition && priorStatus !== JobCardStatus.QUALITY_CHECK ? null : status === JobCardStatus.COMPLETED && !jobCard.completedAt ? new Date() : undefined,
      checkedOutAt: status === JobCardStatus.CHECKED_OUT && !jobCard.checkedOutAt ? new Date() : undefined,
      // The workshop's guarantee on this job is fixed as the vehicle leaves
      // (never on a cancelled job: no work was done).
      ...(status === JobCardStatus.CHECKED_OUT && priorStatus !== JobCardStatus.CANCELLED && !jobCard.checkedOutAt ? (() => {
        const g = guaranteeAtCheckout(warrantyTerms(jobCard.branch.businessUnit.organisation.warrantyTerms)[jobCard.jobType as JobTypeKey] ?? { days: null, km: null }, new Date(), jobCard.mileageAtCheckIn);
        return { warrantyUntil: g.until, warrantyUntilKm: g.untilKm };
      })() : {}),
      collectedByName: status === JobCardStatus.CHECKED_OUT ? collectedByName?.trim() : undefined,
    },
  }));
  const result = (await prisma.jobCard.findUnique({ where: { id } }))!;

  // Completing the work issues the customer's invoice in the same step
  // (once: a second completion, e.g. after rework, finds the one already
  // issued). A failure never undoes the completion; "Issue invoice" on the
  // Job Card page catches up.
  // Operations-only edition: invoices are written in QuickBooks, not here.
  if (financeOn() && status === JobCardStatus.COMPLETED && priorStatus !== JobCardStatus.COMPLETED) {
    try {
      const issued = await ensureInvoice(id, user.id);
      if (issued?.created) await sendInvoiceEmail(issued.invoice.id);
    } catch (err) {
      logFailure('Failed to issue the invoice on completion', id, err);
    }
  }

  // Security expects the vehicle at the gate: checkout or hand-back.
  if (status === JobCardStatus.CHECKED_OUT && priorStatus !== JobCardStatus.CHECKED_OUT) {
    await notifyGateOfRelease(id, user.id);
    // Customer care: "How did we do?" and the after-the-job call (once the response has gone).
    if (priorStatus !== JobCardStatus.CANCELLED) {
      const care = () => onJobCheckedOut(id);
      try { after(care); } catch { void care(); }
    }
  }

  // Customer emails on an actual transition into these statuses only.
  // AWAITING_PARTS is internal and sends no customer email.
  if (!quiet && priorStatus !== status && (
    status === JobCardStatus.IN_PROGRESS
    || status === JobCardStatus.QUALITY_CHECK
    || status === JobCardStatus.COMPLETED
    || status === JobCardStatus.READY_FOR_COLLECTION
  )) {
    try {
      const orgContext = await getWorkshopOrgContext(jobCard.department?.name);
      const websiteUrl = websiteBaseUrl();
      const vehicleDescription = [jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle';
      const dashboardUrl = `${customerLinks(websiteUrl).jobCard(id)}`;
      const logoUrl = `${websiteUrl}/brand/emblem.png`;
      // Has this Job Card been sent back for rework before? (This move isn't
      // counted; its audit entry is written after these emails.)
      const reworkedBefore =
        isReworkTransition ||
        (await prisma.auditLog.count({ where: { entityType: 'JobCard', entityId: id, action: 'job_card.rework_requested' } })) > 0;
      const shared = {
        customerName: jobCard.customer.fullName,
        jobNumber: jobCard.jobNumber,
        vehicleDescription,
        dashboardUrl,
        logoUrl,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
      };

      // The same moment on WhatsApp (when the customer agreed to it): one message per email below.
      const wa = { customerId: jobCard.customerId, related: { type: 'JobCard', id }, vehicle: vehicleText(jobCard.vehicle), record: jobRecord(jobCard.jobNumber), link: dashboardUrl };
      const waBase = { customerId: wa.customerId, related: wa.related };

      // After a rework, tell the customer it's a rework, not "work has started" again.
      if (status === JobCardStatus.IN_PROGRESS && isReworkTransition) {
        await whatsAppToCustomer({ ...waBase, key: 'job_work_update', values: { vehicle: wa.vehicle, record: wa.record, link: wa.link, update: 'during our final checks we found something we want to put right before we hand the vehicle back, so it has gone back into the workshop for that work.' } });
        await sendEmail(
          jobCard.customer.email,
          `An update on your vehicle — Job Card ${jobCard.jobNumber}`,
          renderCustomerJobWorkUpdateEmail({ ...shared, kind: 'REWORK' }),
        );
      } else if (status === JobCardStatus.IN_PROGRESS && priorStatus === JobCardStatus.AWAITING_PARTS) {
        await whatsAppToCustomer({ ...waBase, key: 'job_work_update', values: { vehicle: wa.vehicle, record: wa.record, link: wa.link, update: 'the parts we were waiting for have arrived, and work has started again.' } });
        await sendEmail(
          jobCard.customer.email,
          `Work on your vehicle has resumed — Job Card ${jobCard.jobNumber}`,
          renderCustomerJobWorkUpdateEmail({ ...shared, kind: 'RESUMED' }),
        );
      } else if (status === JobCardStatus.IN_PROGRESS) {
        await whatsAppToCustomer({ ...waBase, key: 'job_work_started', values: { vehicle: wa.vehicle, record: wa.record, link: wa.link } });
        await sendEmail(
          jobCard.customer.email,
          `Work on your vehicle has started — Job Card ${jobCard.jobNumber}`,
          renderCustomerJobInProgressEmail(shared),
        );
      } else if (status === JobCardStatus.QUALITY_CHECK) {
        // After a rework the customer already knows checks are under way; no
        // duplicate quality-check email.
        if (!reworkedBefore) {
          await whatsAppToCustomer({ ...waBase, key: 'job_quality_check', values: { vehicle: wa.vehicle, record: wa.record, link: wa.link } });
          await sendEmail(
            jobCard.customer.email,
            `Your vehicle is in final quality checks — Job Card ${jobCard.jobNumber}`,
            renderCustomerQualityCheckEmail(shared),
          );
        }
      } else if (status === JobCardStatus.COMPLETED) {
        await whatsAppToCustomer({ ...waBase, key: 'job_completed', values: { vehicle: wa.vehicle, record: wa.record, link: wa.link } });
        await sendEmail(
          jobCard.customer.email,
          `Your vehicle passed its quality inspection — Job Card ${jobCard.jobNumber}`,
          renderCustomerJobCompletedEmail({ ...shared, afterRework: reworkedBefore }),
        );
      } else {
        const dueDate = addWorkingDays(new Date(), READY_FOR_COLLECTION_GRACE_WORKING_DAYS);
        await whatsAppToCustomer({ ...waBase, key: 'ready_for_collection', values: { vehicle: wa.vehicle, record: wa.record, branch: orgContext.branchName || 'the branch', collectBy: waLongDate(dueDate) } });
        await sendEmail(
          jobCard.customer.email,
          `Your vehicle is ready for collection — Job Card ${jobCard.jobNumber}`,
          renderCustomerReadyForCollectionEmail({
            ...shared,
            dueDate: formatWeekdayDate(dueDate),
            afterRework: reworkedBefore,
          }),
        );
      }
    } catch (err) {
      logFailure('Failed to send status-lifecycle email', id, status, err);
    }
  }

  // Colleagues whose step it now is. Quality check: the supervisor passes it
  // or sends it back (with no supervisor, the branch the Owner). Rework: the
  // technician redoes the work. Never the person who made the move.
  if (priorStatus !== status && status === JobCardStatus.QUALITY_CHECK) {
    const managers = jobCard.supervisorId ? [] : (await listEligibleManagersForBranch(jobCard.branchId).catch(() => ({ supervisors: [] as { id: string }[] }))).supervisors.map((m: { id: string }) => m.id);
    emailColleaguesLater({
      branchId: jobCard.branchId,
      userIds: [jobCard.supervisorId, ...managers],
      exceptUserId: user.id,
      path: `/workshop/job-cards/${id}`,
      where: 'job_card.quality_check',
      notice: {
        subject: `Ready for quality check — Job Card ${jobCard.jobNumber}`,
        heading: 'A vehicle is ready for quality check',
        intro: `The work on Job Card ${jobCard.jobNumber} is done and waiting for its quality check.`,
        facts: [['Job Card', jobCard.jobNumber], ['Customer', jobCard.customer.fullName], ['Vehicle', [jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle']],
        next: 'Inspect the work, then mark it Completed — or send it back for rework with the reason.',
        status: { label: 'Quality check', tone: 'info' },
        ctaLabel: 'Open the Job Card',
      },
    });
  }
  if (priorStatus !== status && isReworkTransition) {
    emailColleaguesLater({
      branchId: jobCard.branchId,
      userIds: [jobCard.assignedTechnicianId],
      exceptUserId: user.id,
      path: `/workshop/job-cards/${id}`,
      where: 'job_card.rework',
      notice: {
        subject: `Rework needed — Job Card ${jobCard.jobNumber}`,
        heading: 'A job was sent back for rework',
        intro: `Job Card ${jobCard.jobNumber} did not pass its quality check and is back with you.`,
        facts: [['Job Card', jobCard.jobNumber], ['Vehicle', [jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle'], ...(reworkReason?.trim() ? [['What to fix', reworkReason.trim().slice(0, 300)] as [string, string]] : [])],
        next: 'Fix what was found, then move the Job Card back to Quality check.',
        status: { label: 'Rework', tone: 'warning' },
        ctaLabel: 'Open the Job Card',
      },
    });
  }

  // CHECKED_OUT emails the customer and every staff party on the Job Card
  // (creator, supervisor, technician, branch the Owner), once per transition.
  // CLOSED never reaches here; its emails are sent from approveCloseRequest.
  if (priorStatus !== status && status === JobCardStatus.CHECKED_OUT) {
    try {
      const orgContext = await getWorkshopOrgContext(jobCard.department?.name);
      const websiteUrl = websiteBaseUrl();
      const portalUrl = portalBaseUrl();
      const vehicleDescription = [jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle';
      const dashboardUrl = `${websiteUrl}/customer-portal/dashboard`;
      const jobCardUrl = `${portalUrl}/workshop/job-cards/${id}`;
      const websiteLogoUrl = `${websiteUrl}/brand/emblem.png`;
      const portalLogoUrl = `${portalUrl}/brand/emblem.png`;
      const realCollectedByName = result.collectedByName ?? collectedByName?.trim() ?? 'the customer';
      // A Job Card opened as a service (not a cancelled hand-back): tell the customer when the next service is due.
      const nextService = jobCard.isService && priorStatus !== JobCardStatus.CANCELLED ? await serviceJobCardCycle(id).catch(() => null) : null;
      const longDate = (d: Date) => formatWeekdayDate(d);

      const dueKm = nextService?.nextServiceDueOdometer != null ? `${nextService.nextServiceDueOdometer.toLocaleString('en-NG')} km` : null;
      const dueOn = nextService?.nextServiceDueDate ? longDate(nextService.nextServiceDueDate) : null;
      await whatsAppToCustomer({
        customerId: jobCard.customerId, key: 'vehicle_collected', related: { type: 'JobCard', id },
        values: {
          vehicle: vehicleText(jobCard.vehicle), record: jobRecord(jobCard.jobNumber), collectedBy: realCollectedByName,
          nextService: dueKm || dueOn ? `due ${[dueKm ? `at ${dueKm}` : null, dueOn ? `by ${dueOn}` : null].filter(Boolean).join(' or ')}${dueKm && dueOn ? ', whichever comes first' : ''}. We will remind you as it gets close.` : 'we will remind you when it is due.',
        },
      });
      await sendEmail(
        jobCard.customer.email,
        `Collected, thank you — Job Card ${jobCard.jobNumber} is closed`,
        renderCustomerVehicleCheckedOutEmail({
          customerName: jobCard.customer.fullName,
          jobNumber: jobCard.jobNumber,
          vehicleDescription,
          collectedByName: realCollectedByName,
          dashboardUrl,
          logoUrl: websiteLogoUrl,
          companyName: orgContext.companyName,
          branchName: orgContext.branchName,
          nextServiceDueMileage: nextService?.nextServiceDueOdometer != null ? `${nextService.nextServiceDueOdometer.toLocaleString('en-NG')} km` : null,
          nextServiceDueDate: nextService?.nextServiceDueDate ? longDate(nextService.nextServiceDueDate) : null,
        }),
      );

      const recipientIds = new Set<string>();
      if (jobCard.createdById) recipientIds.add(jobCard.createdById);
      if (jobCard.supervisorId) recipientIds.add(jobCard.supervisorId);
      if (jobCard.assignedTechnicianId) recipientIds.add(jobCard.assignedTechnicianId);
      const managers = await listEligibleManagersForBranch(jobCard.branchId);
      for (const m of managers.supervisors) recipientIds.add(m.id);

      const staffRecipients = await prisma.user.findMany({
        where: { id: { in: Array.from(recipientIds) } },
        select: { id: true, fullName: true, email: true },
      });

      for (const recipient of staffRecipients) {
        await sendEmail(
          recipient.email,
          `Vehicle checked out — Job Card ${jobCard.jobNumber}`,
          renderVehicleCheckedOutStaffEmail({
            recipientName: recipient.fullName,
            jobNumber: jobCard.jobNumber,
            customerName: jobCard.customer.fullName,
            collectedByName: realCollectedByName,
            jobCardUrl,
            logoUrl: portalLogoUrl,
            companyName: orgContext.companyName,
            branchName: orgContext.branchName,
            departmentName: orgContext.departmentName,
          }),
        );
      }
    } catch (err) {
      logFailure('Failed to send checkout email chain', id, status, err);
    }
  }

  await writeAuditLog({
    userId: user.id,
    action: isReworkTransition ? 'job_card.rework_requested' : 'job_card.status_updated',
    entityType: 'JobCard',
    entityId: id,
    metadata: isReworkTransition
      ? { from: priorStatus, to: status, reason: reworkReason?.trim(), onBehalf: onBehalf ?? undefined }
      : { from: priorStatus, to: status, onBehalf: onBehalf ?? undefined },
  });
  if (onBehalf) {
    tellStepOwner({
      jobCardId: id, jobNumber: jobCard.jobNumber, branchId: jobCard.branchId, actorId: user.id, onBehalf,
      ownerId: onBehalf.ofRole === 'Technician' ? jobCard.assignedTechnicianId : jobCard.supervisorId,
      what: isReworkTransition ? 'Sent back for rework' : `Moved to ${status.replace(/_/g, ' ').toLowerCase()}`,
    });
  }

  return result;
}

// ---------------------------------------------------------------------------
// THE SHORT JOB FLOW (operations-only edition, lib/job-flow.ts)
// ---------------------------------------------------------------------------

export type JobFlowAction = 'start_work' | 'wait_parts' | 'resume_work' | 'work_done' | 'ready' | 'collected';
const FLOW_ACTIONS: readonly JobFlowAction[] = ['start_work', 'wait_parts', 'resume_work', 'work_done', 'ready', 'collected'];

/**
 * One tap on the Job Card's flow: start the work, wait for parts, carry on,
 * mark it ready for collection, or record it collected and closed. Every
 * hop goes through the same checks as any status change (moveJobCardStatus):
 * who may move it, the on-behalf reason when the step is someone else's
 * (a supervisor or technician with a login), the audit trail and the
 * customer's messages. "Ready for collection" passes through final checks
 * and completed in one go; the customer hears once, at ready. "Collected and
 * closed" closes the job at the desk and checks the vehicle out; before
 * Accounts has put the QuickBooks invoice number on it, a reason is asked
 * (the job stays on Accounts' Ready to invoice list).
 */
export async function runJobFlowStep(jobCardId: string, action: JobFlowAction, input: { reason?: string; technicianReason?: string; collectedBy?: string } = {}): Promise<void> {
  if (!(FLOW_ACTIONS as readonly string[]).includes(action)) throw new WorkshopActionError('That step is not part of the job flow.');
  await authorizeOnJobCard('workshop.job_card.view', jobCardId, 'workshop.runJobFlowStep');
  const read = () => prisma.jobCard.findUnique({ where: { id: jobCardId }, select: { status: true, jobNumber: true, quickbooksInvoiceNo: true, assignedTechnicianId: true } });
  const job = await read();
  if (!job) throw new WorkshopActionError('Job Card not found.');
  const reason = input.reason?.trim() || undefined;
  // "Ready for collection" can pass through the technician's step (work done)
  // and the supervisor's (sign-off): each hop is recorded for its own person
  // (lib/workshop/on-behalf.ts). The desk gives one reason for both; it is
  // recorded against each (a separate technician reason is still taken).
  const technicianReason = input.technicianReason?.trim() || reason;
  const reasonFor = (from: JobCardStatus, to: JobCardStatus) => statusStepRole(from, to, Boolean(job.assignedTechnicianId)) === 'Technician' ? technicianReason : reason;
  const S = JobCardStatus;
  switch (action) {
    case 'start_work':
      if (job.status !== S.CHECKED_IN && job.status !== S.AWAITING_CUSTOMER_APPROVAL) throw new WorkshopActionError('The work on this Job Card has already started.');
      await moveJobCardStatus(jobCardId, S.IN_PROGRESS, undefined, undefined, reason, false);
      return;
    case 'wait_parts':
      if (job.status !== S.IN_PROGRESS) throw new WorkshopActionError('Only work in progress can wait for parts.');
      await moveJobCardStatus(jobCardId, S.AWAITING_PARTS, undefined, undefined, reason, false);
      return;
    case 'resume_work':
      if (job.status !== S.AWAITING_PARTS) throw new WorkshopActionError('This Job Card is not waiting for parts.');
      await moveJobCardStatus(jobCardId, S.IN_PROGRESS, undefined, undefined, reason, false);
      return;
    case 'work_done':
      // The technician's own last step: the supervisor (or the desk) then checks it and marks it ready.
      if (job.status === S.AWAITING_PARTS) await moveJobCardStatus(jobCardId, S.IN_PROGRESS, undefined, undefined, reason, true);
      else if (job.status !== S.IN_PROGRESS) throw new WorkshopActionError('Only work in progress can be marked done.');
      await moveJobCardStatus(jobCardId, S.QUALITY_CHECK, undefined, undefined, reason, false);
      return;
    case 'ready': {
      const path: JobCardStatus[] = [S.IN_PROGRESS, S.QUALITY_CHECK, S.COMPLETED, S.READY_FOR_COLLECTION];
      let at = job.status === S.AWAITING_PARTS ? -1 : path.indexOf(job.status);
      if (at < 0 && job.status !== S.AWAITING_PARTS) throw new WorkshopActionError('Start the work first; a job is ready for collection once the work is done.');
      if (job.status === S.AWAITING_PARTS) { await moveJobCardStatus(jobCardId, S.IN_PROGRESS, undefined, undefined, reasonFor(S.AWAITING_PARTS, S.IN_PROGRESS), true); at = 0; }
      for (let i = at + 1; i < path.length; i++) {
        const from = path[i - 1]!;
        const to = path[i]!;
        await moveJobCardStatus(jobCardId, to, undefined, undefined, reasonFor(from, to), to !== S.READY_FOR_COLLECTION);
      }
      return;
    }
    case 'collected': {
      const collectedBy = input.collectedBy?.trim();
      if (!collectedBy) throw new WorkshopActionError('Write the name of whoever is collecting the vehicle.');
      if (job.status !== S.READY_FOR_COLLECTION && job.status !== S.CLOSED) throw new WorkshopActionError('A vehicle is collected once it is Ready for collection.');
      const noInvoice = !job.quickbooksInvoiceNo?.trim();
      // Accounts' step: the QuickBooks invoice number. Collected before it, the desk says why (on Accounts' behalf).
      if (noInvoice && (reason ?? '').length < 3) throw new WorkshopActionError('There is no QuickBooks invoice number on this Job Card yet. Give a short reason for letting the vehicle go before Accounts has invoiced it.');
      // One customer email for the whole step: "collected, thank you" (it says the job is closed). "How did we do?" follows the next morning.
      if (job.status === S.READY_FOR_COLLECTION) await closeAtDesk(jobCardId, noInvoice ? `Collected before the QuickBooks invoice number: ${reason}` : undefined, false);
      await moveJobCardStatus(jobCardId, S.CHECKED_OUT, collectedBy, undefined, undefined, false);
      if (noInvoice) {
        const user = await requireUser();
        await writeAuditLog({ userId: user.id, action: 'job_card.collected_before_invoice', entityType: 'JobCard', entityId: jobCardId, metadata: { jobNumber: job.jobNumber, onBehalf: { doneBy: (await coverLabelFor(null)) ?? 'Front Desk', ofRole: 'Accounts', reason } } });
      }
      return;
    }
  }
}

/**
 * Active workshop staff of the organisation, with or without a login, to put
 * on a job as supervisor or technician (lib/workshop/job-people.ts): each
 * says which list it belongs on. The people already on a job are added by
 * the Job Card page, so they always stay selectable.
 */
export type JobPeopleCandidate = { id: string; fullName: string; employeeId: string | null; department: string | null; hasLogin: boolean; asTechnician: boolean; asSupervisor: boolean };
export async function listJobPeopleCandidates(): Promise<JobPeopleCandidate[]> {
  await requireUser();
  const org = await myOrganisationId();
  if (!org) return [];
  const rows = await prisma.user.findMany({
    where: { organisationId: org, isActive: true, deletedAt: null, accountType: 'EMPLOYEE', NOT: { roles: { some: { role: { isSuperAdmin: true } } } } },
    orderBy: { fullName: 'asc' },
    take: 500,
    select: { id: true, fullName: true, employeeId: true, email: true, department: { select: { name: true, slug: true } }, roles: { select: { role: { select: { slug: true } } } } },
  });
  return rows
    .map((u) => {
      const kinds = jobPersonKinds({ departmentSlug: u.department?.slug ?? null, departmentName: u.department?.name ?? null, roleSlugs: u.roles.map((r) => r.role.slug) });
      return { id: u.id, fullName: u.fullName, employeeId: u.employeeId, department: u.department?.name ?? null, hasLogin: hasLogin(u.email), asTechnician: kinds.technician, asSupervisor: kinds.supervisor };
    });
}

/**
 * Front Desk (or the Owner) writes the job's supervisor and technician on
 * the Job Card, as on the paper job card: anyone on the staff list, with or
 * without a login. Nobody has to accept it or sign in. Audited; people with
 * a login are emailed.
 */
export async function setJobPeople(jobCardId: string, input: { supervisorId?: string | null; technicianId?: string | null }): Promise<void> {
  await authorizeOnJobCard('workshop.job_card.create', jobCardId, 'workshop.setJobPeople');
  const user = await requireUser();
  const job = await prisma.jobCard.findUnique({ where: { id: jobCardId }, select: { status: true, jobNumber: true, branchId: true, supervisorId: true, assignedTechnicianId: true } });
  if (!job) throw new WorkshopActionError('Job Card not found.');
  if (['CLOSED', 'CHECKED_OUT', 'CANCELLED'].includes(job.status)) throw new WorkshopActionError('This Job Card is finished — the people on it can no longer change.');
  const org = await myOrganisationId();
  // Workshop staff only (lib/workshop/job-people.ts); whoever is already on the job may stay.
  const pick = async (raw: string | null | undefined, as: 'technician' | 'supervisor', current: string | null): Promise<{ id: string; fullName: string; email: string | null } | null> => {
    const id = (raw ?? '').trim();
    if (!id) return null;
    const u = await prisma.user.findFirst({ where: { id, isActive: true, deletedAt: null, ...(org ? { organisationId: org } : {}), NOT: { roles: { some: { role: { isSuperAdmin: true } } } } }, select: { id: true, fullName: true, email: true, department: { select: { name: true, slug: true } }, roles: { select: { role: { select: { slug: true } } } } } });
    if (!u) throw new WorkshopActionError('Choose someone from the staff list.');
    const kinds = jobPersonKinds({ departmentSlug: u.department?.slug ?? null, departmentName: u.department?.name ?? null, roleSlugs: u.roles.map((r) => r.role.slug) });
    if (id !== current && !kinds[as]) throw new WorkshopActionError(`${u.fullName} is not on the workshop staff: choose the ${as} from the list.`);
    return { id: u.id, fullName: u.fullName, email: u.email };
  };
  const supervisor = await pick(input.supervisorId, 'supervisor', job.supervisorId);
  const technician = await pick(input.technicianId, 'technician', job.assignedTechnicianId);
  const data = {
    supervisorId: supervisor?.id ?? null,
    assignedTechnicianId: technician?.id ?? null,
    // Written by the desk, as on the paper job card: nothing for them to accept.
    technicianAcceptanceStatus: technician ? ('ACCEPTED' as const) : null,
    technicianRespondedAt: technician && technician.id !== job.assignedTechnicianId ? new Date() : undefined,
    technicianRejectionReason: null,
  };
  if (data.supervisorId === job.supervisorId && data.assignedTechnicianId === job.assignedTechnicianId) return;
  claimed(await prisma.jobCard.updateMany({ where: { id: jobCardId, status: job.status, supervisorId: job.supervisorId, assignedTechnicianId: job.assignedTechnicianId }, data }), 'The people on this Job Card were just changed by someone else — refresh the page.');
  await writeAuditLog({
    userId: user.id, action: 'job_card.people_set', entityType: 'JobCard', entityId: jobCardId,
    metadata: { jobNumber: job.jobNumber, supervisor: supervisor?.fullName ?? null, technician: technician?.fullName ?? null, previousSupervisorId: job.supervisorId, previousTechnicianId: job.assignedTechnicianId },
  });
  // Each person newly put on the job hears it, for the role(s) they now hold on it.
  // Only those with a login have an address to email; a no-login record is told at the desk.
  const told = [supervisor, technician].filter((x): x is NonNullable<typeof x> => Boolean(x) && hasLogin(x!.email) && x!.id !== user.id && x!.id !== job.supervisorId && x!.id !== job.assignedTechnicianId);
  const by = (await coverLabelFor(job.branchId)) ?? 'Front Desk';
  const byText = by.charAt(0).toUpperCase() + by.slice(1);
  for (const person of told.filter((t, i) => told.findIndex((x) => x.id === t.id) === i)) {
    emailColleaguesLater({
      branchId: job.branchId,
      userIds: [person.id],
      exceptUserId: user.id,
      path: `/workshop/job-cards/${jobCardId}`,
      where: 'workshop.setJobPeople',
      notice: {
        subject: `You are on Job Card ${job.jobNumber}`,
        heading: `You are on Job Card ${job.jobNumber}`,
        intro: `${byText} put you on Job Card ${job.jobNumber} as its ${peopleRolesText(person.id === supervisor?.id, person.id === technician?.id)}.`,
        facts: [['Job Card', job.jobNumber], ['Supervisor', supervisor?.fullName ?? '—'], ['Technician', technician?.fullName ?? '—']],
        status: { label: 'Assigned', tone: 'info' },
        ctaLabel: 'Open the Job Card',
      },
    });
  }
}

/** The supervisor (or Platform Administrator) confirms the Job Card is correctly
 * opened. Separate from `status`. */
export async function approveJobCard(jobCardId: string, notes?: string, onBehalfReason?: string): Promise<void> {
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: { supervisorId: true, jobNumber: true, approvalStatus: true, branchId: true },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  // The supervisor approves; Front Desk may approve on their behalf, with a reason.
  const { user: approver, onBehalf } = await asSupervisorOrCover(jobCard, onBehalfReason ?? notes, 'approveJobCard', 'Only the assigned supervisor can approve or reject this Job Card.');

  // Compare-and-set on the decision this person saw (and on the supervisor):
  // a racing approve/reject or reassignment can't both land.
  claimed(await prisma.jobCard.updateMany({
    where: { id: jobCardId, approvalStatus: jobCard.approvalStatus, supervisorId: jobCard.supervisorId },
    data: {
      approvalStatus: 'APPROVED',
      approvedById: approver.id,
      approvedAt: new Date(),
      rejectionReason: null,
      approvalNotes: notes?.trim() || null,
    },
  }));

  await writeAuditLog({
    userId: approver.id,
    action: 'job_card.approved',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: notes?.trim() || onBehalf ? { notes: notes?.trim() || undefined, onBehalf: onBehalf ?? undefined } : undefined,
  });
  if (onBehalf) tellStepOwner({ jobCardId, jobNumber: jobCard.jobNumber, branchId: jobCard.branchId, ownerId: jobCard.supervisorId, actorId: approver.id, what: 'Job Card approved', onBehalf });

  await notifyJobCardCreatorOfDecision({
    jobCardId,
    jobNumber: jobCard.jobNumber,
    decision: 'APPROVED',
    approverId: approver.id,
    notes,
  });
}

/** Returns the Job Card to its creator. `reason` is the short text shown on
 * the status badge; `notes` is optional detail. */
export async function rejectJobCard(jobCardId: string, reason: string, notes?: string): Promise<void> {
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw new WorkshopActionError('A reason is required to reject a Job Card.');
  }
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: { supervisorId: true, jobNumber: true, approvalStatus: true, branchId: true },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  // Front Desk may reject on the supervisor's behalf: the rejection reason is the reason.
  const { user: approver, onBehalf } = await asSupervisorOrCover(jobCard, trimmedReason, 'rejectJobCard', 'Only the assigned supervisor can approve or reject this Job Card.');

  claimed(await prisma.jobCard.updateMany({
    where: { id: jobCardId, approvalStatus: jobCard.approvalStatus, supervisorId: jobCard.supervisorId },
    data: {
      approvalStatus: 'REJECTED',
      approvedById: approver.id,
      approvedAt: new Date(),
      rejectionReason: trimmedReason,
      approvalNotes: notes?.trim() || null,
      // Cleared so the creator can route the Job Card to another supervisor.
      // Who rejected it and why stays in the fields above and the audit log.
      supervisorId: null,
    },
  }));

  await writeAuditLog({
    userId: approver.id,
    action: 'job_card.rejected',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: { reason: trimmedReason, notes: notes?.trim() || undefined, onBehalf: onBehalf ?? undefined },
  });
  if (onBehalf) tellStepOwner({ jobCardId, jobNumber: jobCard.jobNumber, branchId: jobCard.branchId, ownerId: jobCard.supervisorId, actorId: approver.id, what: 'Job Card rejected', onBehalf });

  await notifyJobCardCreatorOfDecision({
    jobCardId,
    jobNumber: jobCard.jobNumber,
    decision: 'REJECTED',
    approverId: approver.id,
    rejectionReason: trimmedReason,
    notes,
  });
}

/** Routes a Job Card to a different supervisor, typically after a
 * rejection. Only the creator or a Platform Administrator may do this.
 * Resets approval to PENDING and clears the previous decision, as
 * assignTechnician() does for acceptance. */
export async function reassignSupervisor(jobCardId: string, newSupervisorId: string, reason?: string): Promise<void> {
  const user = await requireUser();
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: {
      createdById: true,
      branchId: true,
      departmentId: true,
      jobNumber: true,
      supervisorId: true,
      approvalStatus: true,
      customer: { select: { fullName: true } },
      vehicle: { select: { make: true, model: true } },
      complaints: { orderBy: { sequenceNumber: 'asc' } },
    },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  // The creator, Front Desk or the Owner of the job's branch (so no job ever
  // waits on the Platform Administrator), or the Platform Administrator.
  if (jobCard.createdById !== user.id && !(await currentUserIsMasterAdmin()) && !(await coverLabelFor(jobCard.branchId))) {
    return refuse('workshop.job_card.create', 'reassignSupervisor', 'Only this Job Card\'s creator, Front Desk or the Owner can reassign the supervisor.');
  }
  if (!jobCard.departmentId) {
    throw new WorkshopActionError('This Job Card has no Workshop department set — cannot validate supervisor eligibility.');
  }
  if (!(await isEligibleSupervisor(newSupervisorId, jobCard.departmentId))) {
    throw new WorkshopActionError('The selected supervisor is not eligible for this Job Card\'s Workshop department.');
  }

  // Replacing a supervisor already on the job (not filling an empty slot)
  // needs a short reason, kept in the history.
  let why: string | undefined;
  if (jobCard.supervisorId && jobCard.supervisorId !== newSupervisorId) {
    const checked = checkReason(reason, 'Workshop Supervisor');
    if (!checked.ok) throw new WorkshopActionError('Give a short reason for changing the supervisor.');
    why = checked.reason;
  }
  // A job already approved stays approved: the new supervisor takes it on
  // from where it is. Otherwise the new supervisor reviews it.
  const keepApproval = jobCard.approvalStatus === 'APPROVED';

  // Only if the supervisor is still the one this person saw; a decision or
  // another reassignment in the meantime wins.
  claimed(await prisma.jobCard.updateMany({
    where: { id: jobCardId, supervisorId: jobCard.supervisorId },
    data: keepApproval
      ? { supervisorId: newSupervisorId }
      : {
          supervisorId: newSupervisorId,
          approvalStatus: 'PENDING',
          approvedById: null,
          approvedAt: null,
          rejectionReason: null,
          approvalNotes: null,
        },
  }));

  await writeAuditLog({
    userId: user.id,
    action: 'job_card.supervisor_reassigned',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: { newSupervisorId, previousSupervisorId: jobCard.supervisorId ?? undefined, reason: why },
  });
  // The supervisor it was taken from hears that it is no longer theirs.
  if (jobCard.supervisorId && jobCard.supervisorId !== newSupervisorId) {
    emailColleaguesLater({
      branchId: jobCard.branchId,
      userIds: [jobCard.supervisorId],
      exceptUserId: user.id,
      path: `/workshop/job-cards/${jobCardId}`,
      where: 'job_card.supervisor_reassigned',
      notice: {
        subject: `Job Card ${jobCard.jobNumber} has a new supervisor`,
        heading: 'A Job Card was given to another supervisor',
        intro: `Job Card ${jobCard.jobNumber} (${jobCard.customer.fullName}) now has another supervisor. You no longer need to approve or supervise it.`,
        status: { label: 'Reassigned', tone: 'neutral' },
        ctaLabel: 'Open the Job Card',
      },
    });
  }

  try {
    const supervisor = await prisma.user.findUnique({
      where: { id: newSupervisorId },
      select: { fullName: true, email: true },
    });
    if (!supervisor) return;
    const department = await prisma.department.findUnique({
      where: { id: jobCard.departmentId },
      select: { name: true },
    });
    const orgContext = await getWorkshopOrgContext(department?.name);
    const portalUrl = portalBaseUrl();
    await whatsAppToStaff({
      to: [{ id: newSupervisorId }], key: 'staff_assigned', related: { type: 'JobCard', id: jobCardId },
      values: { what: `Job Card ${jobCard.jobNumber}, to supervise`, details: detailsLine([['Customer', jobCard.customer.fullName], ['Vehicle', vehicleText(jobCard.vehicle)]]), link: `${portalUrl}/workshop/job-cards/${jobCardId}` },
    });
    await sendEmail(
      supervisor.email,
      `New Job Card ${jobCard.jobNumber} assigned to you`,
      renderSupervisorJobCardAssignedEmail({
        supervisorName: supervisor.fullName,
        jobNumber: jobCard.jobNumber,
        customerName: jobCard.customer.fullName,
        vehicleDescription: [jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle',
        complaints: jobCard.complaints.map((c: (typeof jobCard.complaints)[number]) => c.description),
        jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCardId}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
        departmentName: orgContext.departmentName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send supervisor reassignment email for Job Card', jobCard.jobNumber, err);
  }
}

/** Assigns a technician and resets acceptance to PENDING; a previous
 * technician's response doesn't carry over. Emails the technician (fail-soft). */
export async function assignTechnician(jobCardId: string, technicianId: string, onBehalfReason?: string) {
  // This job's supervisor (Platform Administrator always) assigns its
  // technician; Front Desk may do it on the supervisor's behalf, with a reason.
  await authorizeOnJobCard('workshop.job_card.view', jobCardId, 'assignTechnician');
  const current = await prisma.jobCard.findUnique({ where: { id: jobCardId }, select: { status: true, supervisorId: true, branchId: true, jobNumber: true } });
  if (!current) throw new WorkshopActionError('Job Card not found.');
  const { user: actor, onBehalf } = await asSupervisorOrCover(current, onBehalfReason, 'assignTechnician', 'Only the assigned supervisor can assign the technician on this Job Card.');
  if (!onBehalf && current.supervisorId === actor.id) await authorizeOnJobCard('workshop.technician.assign', jobCardId, 'assignTechnician');
  if (['CLOSED', 'CHECKED_OUT', 'CANCELLED'].includes(current.status)) throw new WorkshopActionError('This Job Card is finished — the technician can no longer change.');
  const org = (await prisma.user.findUnique({ where: { id: actor.id }, select: { organisationId: true } }))?.organisationId;
  const hands = org ? await workshopHandSlugs(org) : [];
  const tech = await prisma.user.findFirst({ where: { id: technicianId, isActive: true, ...(org ? { organisationId: org } : {}), roles: { some: { role: { OR: [{ slug: { in: hands } }, { isSuperAdmin: true }] } } } }, select: { id: true } });
  if (!tech) throw new WorkshopActionError('Choose an active technician (or supervisor) — only workshop staff can be assigned to a job.');
  // Compare-and-set: still the same supervisor, and not finished meanwhile.
  claimed(await prisma.jobCard.updateMany({
    where: { id: jobCardId, status: current.status, supervisorId: current.supervisorId },
    data: {
      assignedTechnicianId: technicianId,
      technicianAcceptanceStatus: 'PENDING',
      technicianRespondedAt: null,
      technicianRejectionReason: null,
    },
  }));
  const jobCard = await prisma.jobCard.findUniqueOrThrow({
    where: { id: jobCardId },
    select: {
      id: true,
      jobNumber: true,
      customer: { select: { fullName: true } },
      supervisor: { select: { fullName: true } },
      department: { select: { name: true } },
      vehicle: { select: { make: true, model: true } },
      complaints: { orderBy: { sequenceNumber: 'asc' } },
    },
  });

  const assignedTo = await prisma.user.findUnique({ where: { id: technicianId }, select: { fullName: true } });
  await writeAuditLog({
    userId: actor.id,
    action: 'job_card.technician_assigned',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: { jobNumber: jobCard.jobNumber, technicianId, technicianName: assignedTo?.fullName ?? null, onBehalf: onBehalf ?? undefined },
  });
  if (onBehalf) tellStepOwner({ jobCardId, jobNumber: jobCard.jobNumber, branchId: current.branchId, ownerId: current.supervisorId, actorId: actor.id, what: `Technician assigned (${assignedTo?.fullName ?? 'technician'})`, onBehalf });

  try {
    const technician = await prisma.user.findUnique({
      where: { id: technicianId },
      select: { fullName: true, email: true },
    });
    if (!technician) return jobCard;
    const orgContext = await getWorkshopOrgContext(jobCard.department?.name);
    const portalUrl = portalBaseUrl();
    await whatsAppToStaff({
      to: [{ id: technicianId }], key: 'staff_assigned', related: { type: 'JobCard', id: jobCard.id },
      values: { what: `Job Card ${jobCard.jobNumber}, to work on`, details: detailsLine([['Customer', jobCard.customer.fullName], ['Vehicle', vehicleText(jobCard.vehicle)], ['Supervisor', jobCard.supervisor?.fullName]]), link: `${portalUrl}/workshop/job-cards/${jobCard.id}` },
    });
    await sendEmail(
      technician.email,
      `You are assigned to Job Card ${jobCard.jobNumber}`,
      renderTechnicianJobCardAssignedEmail({
        technicianName: technician.fullName,
        jobNumber: jobCard.jobNumber,
        customerName: jobCard.customer.fullName,
        vehicleDescription: [jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle',
        complaints: jobCard.complaints.map((c: (typeof jobCard.complaints)[number]) => c.description),
        supervisorName: jobCard.supervisor?.fullName ?? 'Supervisor',
        jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCard.id}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
        departmentName: orgContext.departmentName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send technician assignment email for Job Card', jobCard.jobNumber, err);
  }

  return jobCard;
}

/** Emails the supervisor when the technician accepts or rejects. */
async function notifySupervisorOfTechnicianResponse(params: {
  jobCardId: string;
  jobNumber: string;
  response: 'ACCEPTED' | 'REJECTED';
  technicianId: string;
  rejectionReason?: string;
}): Promise<void> {
  try {
    const jobCard = await prisma.jobCard.findUnique({
      where: { id: params.jobCardId },
      select: {
        customer: { select: { fullName: true } },
        supervisor: { select: { fullName: true, email: true } },
        department: { select: { name: true } },
      },
    });
    if (!jobCard?.supervisor) return;
    const technician = await prisma.user.findUnique({
      where: { id: params.technicianId },
      select: { fullName: true },
    });
    const orgContext = await getWorkshopOrgContext(jobCard.department?.name);
    const portalUrl = portalBaseUrl();

    await whatsAppToStaff({
      to: [jobCard.supervisor], key: 'staff_update', related: { type: 'JobCard', id: params.jobCardId },
      values: {
        what: params.response === 'ACCEPTED' ? `Assignment accepted on Job Card ${params.jobNumber}` : `Assignment declined on Job Card ${params.jobNumber}`,
        details: detailsLine([['Technician', technician?.fullName ?? 'Technician'], ['Customer', jobCard.customer.fullName], ['Reason', params.rejectionReason]]),
        link: `${portalUrl}/workshop/job-cards/${params.jobCardId}`,
      },
    });
    await sendEmail(
      jobCard.supervisor.email,
      params.response === 'ACCEPTED'
        ? `Assignment accepted on Job Card ${params.jobNumber}`
        : `Assignment declined on Job Card ${params.jobNumber}`,
      renderTechnicianResponseEmail({
        response: params.response,
        supervisorName: jobCard.supervisor.fullName,
        jobNumber: params.jobNumber,
        customerName: jobCard.customer.fullName,
        technicianName: technician?.fullName ?? 'Technician',
        rejectionReason: params.rejectionReason,
        jobCardUrl: `${portalUrl}/workshop/job-cards/${params.jobCardId}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
        departmentName: orgContext.departmentName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send technician response email to supervisor', params.jobNumber, err);
  }
}

export async function acceptTechnicianAssignment(jobCardId: string, onBehalfReason?: string): Promise<void> {
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: { assignedTechnicianId: true, jobNumber: true, technicianAcceptanceStatus: true, branchId: true },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  if (!jobCard.assignedTechnicianId) throw new WorkshopActionError('No technician is assigned to this Job Card yet.');
  // The technician accepts; Front Desk may accept on their behalf, with a reason.
  const { user: technician, onBehalf } = await asTechnicianOrCover(jobCard, onBehalfReason, 'acceptTechnicianAssignment', 'Only the assigned technician can respond to this assignment.');

  // Only if the technician is still the one this person saw: if the
  // supervisor reassigned the job meanwhile, this must not mark the new
  // technician as having accepted.
  claimed(await prisma.jobCard.updateMany({
    where: { id: jobCardId, assignedTechnicianId: jobCard.assignedTechnicianId, technicianAcceptanceStatus: jobCard.technicianAcceptanceStatus },
    data: {
      technicianAcceptanceStatus: 'ACCEPTED',
      technicianRespondedAt: new Date(),
      technicianRejectionReason: null,
    },
  }), 'This assignment changed just now — refresh the page to see who it is assigned to.');

  await writeAuditLog({
    userId: technician.id,
    action: 'assignment.accepted',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: onBehalf ? { onBehalf } : undefined,
  });
  if (onBehalf) tellStepOwner({ jobCardId, jobNumber: jobCard.jobNumber, branchId: jobCard.branchId, ownerId: jobCard.assignedTechnicianId, actorId: technician.id, what: 'Assignment accepted', onBehalf });

  await notifySupervisorOfTechnicianResponse({
    jobCardId,
    jobNumber: jobCard.jobNumber,
    response: 'ACCEPTED',
    technicianId: jobCard.assignedTechnicianId,
  });
}

export async function rejectTechnicianAssignment(jobCardId: string, reason: string): Promise<void> {
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw new WorkshopActionError('A reason is required to reject an assignment.');
  }
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: { assignedTechnicianId: true, jobNumber: true, technicianAcceptanceStatus: true, branchId: true },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  if (!jobCard.assignedTechnicianId) throw new WorkshopActionError('No technician is assigned to this Job Card yet.');
  // Front Desk may turn it down on the technician's behalf: the reason given is the reason.
  const { user: technician, onBehalf } = await asTechnicianOrCover(jobCard, trimmedReason, 'rejectTechnicianAssignment', 'Only the assigned technician can respond to this assignment.');

  // Only if the technician is still the one this person saw; never unassign
  // someone the supervisor assigned a moment ago.
  claimed(await prisma.jobCard.updateMany({
    where: { id: jobCardId, assignedTechnicianId: jobCard.assignedTechnicianId, technicianAcceptanceStatus: jobCard.technicianAcceptanceStatus },
    data: {
      // Back to unassigned so the supervisor can pick someone else. The
      // rejection (who, when, why) is kept in the audit log.
      assignedTechnicianId: null,
      technicianAcceptanceStatus: null,
      technicianRespondedAt: null,
      technicianRejectionReason: null,
    },
  }), 'This assignment changed just now — refresh the page to see who it is assigned to.');

  await writeAuditLog({
    userId: technician.id,
    action: 'assignment.rejected',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: { reason: trimmedReason, onBehalf: onBehalf ?? undefined },
  });
  if (onBehalf) tellStepOwner({ jobCardId, jobNumber: jobCard.jobNumber, branchId: jobCard.branchId, ownerId: jobCard.assignedTechnicianId, actorId: technician.id, what: 'Assignment turned down', onBehalf });

  await notifySupervisorOfTechnicianResponse({
    jobCardId,
    jobNumber: jobCard.jobNumber,
    response: 'REJECTED',
    technicianId: jobCard.assignedTechnicianId,
    rejectionReason: trimmedReason,
  });
}

/** People who can be assigned to a Job Card, with their role names shown (lib/duty-roles.ts, workshopHandSlugs). */

export async function listTechnicianCandidates() {
  await requireUser();
  const select = { id: true, fullName: true, roles: { select: { role: { select: { name: true } } } } } as const;
  const hands = await prisma.user.findMany({
    // Technicians, and whoever supervises (a supervisor can do anything a technician can): the roles switched on.
    where: { isActive: true, ...(await orgWhere()), roles: { some: { role: { slug: { in: await workshopHandSlugs((await getPrincipal()).organisationId ?? '') } } } } },
    orderBy: { fullName: 'asc' },
    select,
  });
  if (hands.length) return hands;
  // Nobody holds a workshop role yet: Front Desk and the Owner can take the job.
  const desk = await prisma.user.findMany({
    where: { isActive: true, ...(await orgWhere()), roles: { some: { role: { slug: { in: ['owner', 'front-desk'] } } } } },
    orderBy: { fullName: 'asc' },
    select,
  });
  if (desk.length) return desk;
  // A brand-new installation with nobody yet: the Platform Administrator can take the job (lib/master-fallback.ts).
  const org = (await getPrincipal()).organisationId;
  return prisma.user.findMany({
    where: { isActive: true, roles: { some: { role: { isSuperAdmin: true } } }, ...(org ? { OR: [{ organisationId: org }, { organisationId: null }] } : {}) },
    orderBy: { fullName: 'asc' },
    select,
  });
}

// ---------------------------------------------------------------------------
// DASHBOARD
// ---------------------------------------------------------------------------

export async function getWorkshopDashboardCounts() {
  await requireUser();
  // Uses the shared definitions in lib/custody.ts (the same "active" and
  // "still inside" as the custody pages and Security dashboard) and the same
  // reach (a branch-scoped person counts their branch).
  const reach = await jobCardReach();
  const [activeJobCards, totalCustomers, totalVehicles, inWorkshop] = await Promise.all([
    // "In the workshop": exactly the Job Cards list's stage filter, which the tile opens.
    prisma.jobCard.count({ where: { AND: [reach, stageWhere('open') as Prisma.JobCardWhereInput] } }),
    prisma.customer.count({ where: await orgWhere() }),
    prisma.customerVehicle.count({ where: { customer: await orgWhere() } }),
    prisma.jobCard.count({ where: { ...reach, ...jobCardInside() } }),
  ]);
  return { activeJobCards, totalCustomers, totalVehicles, inWorkshop };
}

// ---------------------------------------------------------------------------
// ESTIMATES: one per Job Card, with line items of type Store Part, External
// Part, External Job, Internal Job, Labour or Sundry.
//
// DRAFT: technician and supervisor build it; prices may be blank.
// SUBMITTED: every line must be priced (checked on submit).
// APPROVED: supervisor sign-off. MANAGER_APPROVED: the Owner's sign-off,
// after which the creator sends it to the customer.
// ---------------------------------------------------------------------------

export type EstimateLineItemType = 'STORE_PART' | 'EXTERNAL_PART' | 'EXTERNAL_JOB' | 'INTERNAL_JOB' | 'LABOUR' | 'SUNDRY';

/** Line type names for server-side error messages. The UI labels live in
 * the page component and can't be imported into a 'use server' file. */
const ESTIMATE_LINE_TYPE_DISPLAY: Record<EstimateLineItemType, string> = {
  STORE_PART: 'Store Part',
  EXTERNAL_PART: 'External Part',
  EXTERNAL_JOB: 'External Job',
  INTERNAL_JOB: 'Internal Job',
  LABOUR: 'Labour',
  SUNDRY: 'Sundry',
};

export type EstimateLineItemInput = {
  type: EstimateLineItemType;
  description: string;
  quantity: number;
  /** Optional while DRAFT; required by submitEstimateForValidation(). */
  unitPrice?: number;
  /** STORE_PART only: the generic part type requested (e.g. "Fuel Filter"),
   * which Store later matches to a catalogue Part. `description` is filled
   * from the type's name. */
  partTypeId?: string;
  /** Non-STORE_PART lines only. A Store Part's unit is set when Store matches it. */
  unitOfMeasure?: string;
  /** Part lines: the part's own warranty, printed on the invoice (lib/money/warranty.ts). */
  warrantyMonths?: string | number | null;
  warrantyKm?: string | number | null;
};

/** Who may add to or edit an estimate: the assigned supervisor, the assigned
 * technician, or a Platform Administrator. Every line records who entered or
 * last changed it. */
async function requireEstimateContributor(jobCard: {
  supervisorId: string | null;
  assignedTechnicianId: string | null;
}): Promise<{ id: string }> {
  const user = await requireUser();
  if (jobCard.supervisorId === user.id || jobCard.assignedTechnicianId === user.id) {
    return user;
  }
  if (await currentUserIsMasterAdmin()) {
    return user;
  }
  return refuse('workshop.estimate.edit', 'requireEstimateContributor', 
    'Only the assigned supervisor or the assigned technician can work on this estimate.',
  );
}

/** Who may set the price on a line type. A technician may price only what
 * they sourced outside (EXTERNAL_PART, EXTERNAL_JOB); Store parts, labour
 * and sundry are priced by the supervisor. Checked only when a price is
 * being set. */
async function requirePricingAuthority(
  type: EstimateLineItemType,
  jobCard: { supervisorId: string | null; assignedTechnicianId: string | null },
  userId: string,
): Promise<void> {
  if (await currentUserIsMasterAdmin()) return;
  if (userId === jobCard.supervisorId) return;
  const technicianPriceableTypes: EstimateLineItemType[] = ['EXTERNAL_PART', 'EXTERNAL_JOB'];
  if (userId === jobCard.assignedTechnicianId && technicianPriceableTypes.includes(type)) return;
  return refuse('workshop.estimate.edit', 'requirePricingAuthority', 
    type === 'EXTERNAL_PART' || type === 'EXTERNAL_JOB'
      ? 'Only the assigned technician or supervisor can set a price for an external part or job.'
      : 'Only the assigned supervisor can set a price for this line — the technician can add the description and quantity, but not the price.',
  );
}

export async function getJobCardEstimate(jobCardId: string) {
  await requireUser();
  await seeJobCard(jobCardId, 'getJobCardEstimate');
  // Operations-only edition: amounts stay in QuickBooks and never leave the server.
  if (!financeOn()) return null;
  return prisma.estimate.findUnique({
    where: { jobCardId },
    include: {
      lineItems: {
        orderBy: { createdAt: 'asc' },
        include: {
          enteredBy: { select: { fullName: true } },
          partType: { select: { name: true, category: { select: { name: true } } } },
          matchedPart: { select: { name: true, sellingPrice: true, baseUnitOfMeasure: true } },
        },
      },
      approvedBy: { select: { fullName: true } },
      managerApprovedBy: { select: { fullName: true } },
      matchingRequestedBy: { select: { fullName: true } },
      customerApprovedByStaff: { select: { fullName: true } },
    },
  });
}

/** Adds a line, creating the estimate on first use. Only on a Job Card its
 * supervisor has approved. `amount` is always computed here from
 * quantity × unitPrice (null while the price is blank), never taken from
 * the client. */
export async function addEstimateLineItem(jobCardId: string, input: EstimateLineItemInput): Promise<void> {
  requireMoney();
  // A Store Part line's description comes from its PartType below, not from
  // the client. Other line types need a non-empty description.
  let description = input.description.trim();
  // Store Part lines need the Store; with the Store switched off (the
  // Autocare edition) parts are added as External Part lines and priced here.
  if (input.type === 'STORE_PART' && !moduleIsOn('inventory')) {
    throw new WorkshopActionError('Store Part lines are not used here. Add the part as an External Part line with its price.');
  }
  if (input.type !== 'STORE_PART' && !description) {
    throw new WorkshopActionError('A description is required for this line item.');
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new WorkshopActionError('Quantity must be a positive number.');
  }
  if (input.unitPrice !== undefined && (!Number.isFinite(input.unitPrice) || input.unitPrice < 0)) {
    throw new WorkshopActionError('Unit price must be zero or a positive number.');
  }

  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: { supervisorId: true, assignedTechnicianId: true, jobNumber: true, approvalStatus: true, comebackOfId: true },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  if (jobCard.approvalStatus !== 'APPROVED') {
    throw new WorkshopActionError('This Job Card must be approved by its supervisor before an estimate can be started.');
  }
  // A part's own warranty (part lines only).
  const isPart = input.type === 'STORE_PART' || input.type === 'EXTERNAL_PART';
  const pw = isPart ? parsePartWarranty(input.warrantyMonths, input.warrantyKm) : { months: null, km: null };
  if (typeof pw === 'string') throw new WorkshopActionError(pw);
  const contributor = await requireEstimateContributor(jobCard);

  const estimate = await prisma.estimate.upsert({
    where: { jobCardId },
    update: {},
    create: { jobCardId, createdById: contributor.id },
    select: { id: true, status: true, lineItems: { select: { type: true } } },
  });
  if (estimate.status !== 'DRAFT') {
    throw new WorkshopActionError('This estimate has already been submitted and can no longer have lines added — edit an existing line instead.');
  }
  // Only Sundry is limited to one line; Labour can have several (e.g.
  // "Labour for Service" and "Labour for Brake").
  const cappedTypes: EstimateLineItemType[] = ['SUNDRY'];
  if (cappedTypes.includes(input.type) && estimate.lineItems.some((li: { type: string }) => li.type === input.type)) {
    throw new WorkshopActionError(
      `A ${ESTIMATE_LINE_TYPE_DISPLAY[input.type]} line already exists on this estimate — edit it instead of adding another.`,
    );
  }
  if (input.unitPrice !== undefined) {
    // A Store Part price only comes from Store matching
    // (matchEstimateStorePartLine), never typed here, even by a supervisor.
    if (input.type === 'STORE_PART') {
      throw new WorkshopActionError('A Store Part line is priced when Store matches it to a catalogue part, not typed in.');
    }
    await requirePricingAuthority(input.type, jobCard, contributor.id);
  }
  // The part type can't be filled in later the way a price can, so it is
  // required when the line is added.
  if (input.type === 'STORE_PART' && !input.partTypeId) {
    throw new WorkshopActionError('A Store Part line must specify which Part Type is needed.');
  }
  if (input.type === 'STORE_PART' && input.partTypeId) {
    // Description from the PartType, not from the client.
    const partType = await prisma.partType.findUnique({ where: { id: input.partTypeId }, select: { name: true } });
    if (!partType) {
      throw new WorkshopActionError('That Part Type no longer exists.');
    }
    description = partType.name;
  }
  if (input.type === 'STORE_PART' && input.unitOfMeasure) {
    // A Store Part's unit comes from the matched part, never from here.
    throw new WorkshopActionError('A Store Part line\'s unit is set automatically once Store matches it, not entered directly.');
  }

  const amount = input.unitPrice !== undefined ? Math.round(input.quantity * input.unitPrice * 100) / 100 : null;

  await withEstimateUnchanged(estimate.id, 'DRAFT', (tx) => tx.estimateLineItem.create({
    data: {
      estimateId: estimate.id,
      type: input.type,
      description,
      quantity: input.quantity,
      unitPrice: input.unitPrice ?? null,
      amount,
      enteredById: contributor.id,
      partTypeId: input.type === 'STORE_PART' ? input.partTypeId : null,
      unitOfMeasure: input.type === 'STORE_PART' ? null : input.unitOfMeasure?.trim() || null,
      warrantyMonths: pw.months,
      warrantyKm: pw.km,
      // A comeback puts earlier work right under the workshop's warranty: its
      // lines are not charged unless the Owner decides otherwise (and the
      // Owner approves the estimate: lib/money/rules.ts ownerMustApprove).
      ...(jobCard.comebackOfId ? { billTo: 'WARRANTY' as const, billToNote: 'Comeback under the workshop’s guarantee' } : {}),
    },
  }));

  await writeAuditLog({
    userId: contributor.id,
    action: 'estimate.line_item_added',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: { type: input.type, description, quantity: input.quantity, unitPrice: input.unitPrice, amount },
  });
}

export type EstimateLineItemUpdateInput = {
  description: string;
  quantity: number;
  unitPrice?: number;
  /** Non-STORE_PART lines only (as in EstimateLineItemInput). */
  unitOfMeasure?: string;
};

/** Edits a line's description, quantity and/or price. Allowed while DRAFT or
 * SUBMITTED (the supervisor may correct a submitted estimate); locked once
 * approved. */
export async function updateEstimateLineItem(lineItemId: string, input: EstimateLineItemUpdateInput): Promise<void> {
  const description = input.description.trim();
  if (!description) {
    throw new WorkshopActionError('A description is required for this line item.');
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new WorkshopActionError('Quantity must be a positive number.');
  }
  if (input.unitPrice !== undefined && (!Number.isFinite(input.unitPrice) || input.unitPrice < 0)) {
    throw new WorkshopActionError('Unit price must be zero or a positive number.');
  }

  const lineItem = await prisma.estimateLineItem.findUnique({
    where: { id: lineItemId },
    select: {
      type: true,
      estimateId: true,
      matchedPartId: true,
      discountAmount: true,
      matchedPart: { select: { sellingPrice: true, name: true } },
      estimate: {
        select: {
          jobCardId: true,
          status: true,
          jobCard: { select: { supervisorId: true, assignedTechnicianId: true } },
        },
      },
    },
  });
  if (!lineItem) {
    throw new WorkshopActionError('Estimate line item not found.');
  }
  // Once the supervisor has approved it, the Owner decides on exactly what
  // the supervisor saw; no edits in between (same rule as Vehicle Service).
  if (lineItem.estimate.status === 'MANAGER_APPROVED' || lineItem.estimate.status === 'APPROVED') {
    throw new WorkshopActionError(lineItem.estimate.status === 'APPROVED'
      ? 'This estimate has been approved by the supervisor and is waiting for the Owner — it can no longer be edited. Ask the Owner to send it back if it needs changing.'
      : 'This estimate has already been fully approved and can no longer be edited.');
  }
  const editor = await requireEstimateContributor(lineItem.estimate.jobCard);
  if (input.unitPrice !== undefined) {
    if (lineItem.type === 'STORE_PART') {
      throw new WorkshopActionError('A Store Part line is priced when Store matches it to a catalogue part, not typed in.');
    }
    await requirePricingAuthority(lineItem.type, lineItem.estimate.jobCard, editor.id);
  }
  if (input.unitOfMeasure !== undefined && lineItem.type === 'STORE_PART') {
    throw new WorkshopActionError('A Store Part line\'s unit is set automatically once Store matches it, not entered directly.');
  }

  // While the estimate is open, a matched Store Part line follows the part's
  // current selling price; changing the quantity reprices without re-matching.
  let unitPrice = input.unitPrice;
  let amount: number | null = input.unitPrice !== undefined ? Math.round(input.quantity * input.unitPrice * 100) / 100 : null;
  if (lineItem.type === 'STORE_PART' && lineItem.matchedPartId) {
    if (lineItem.matchedPart?.sellingPrice === null || lineItem.matchedPart?.sellingPrice === undefined) {
      throw new WorkshopActionError(`${lineItem.matchedPart?.name ?? 'This Part'} no longer has a selling price set — set one before this line can be updated.`);
    }
    unitPrice = Number(lineItem.matchedPart.sellingPrice);
    amount = Math.round(input.quantity * unitPrice * 100) / 100;
  }

  await withEstimateUnchanged(lineItem.estimateId, lineItem.estimate.status, (tx) => tx.estimateLineItem.update({
    where: { id: lineItemId },
    data: {
      description,
      quantity: input.quantity,
      unitPrice: unitPrice ?? null,
      amount,
      // A line made cheaper keeps its discount no larger than itself.
      ...(lineItem.discountAmount !== null && amount !== null && Number(lineItem.discountAmount) > amount ? { discountAmount: amount > 0 ? amount : null } : {}),
      ...(lineItem.type !== 'STORE_PART' ? { unitOfMeasure: input.unitOfMeasure?.trim() || null } : {}),
    },
  }));

  await writeAuditLog({
    userId: editor.id,
    action: 'estimate.line_item_updated',
    entityType: 'JobCard',
    entityId: lineItem.estimate.jobCardId,
    metadata: { type: lineItem.type, description, quantity: input.quantity, unitPrice, amount },
  });
}

/** Whoever entered a line, the assigned supervisor, or a Master
 * Administrator may remove it. Locked once approved. */
export async function deleteEstimateLineItem(lineItemId: string): Promise<void> {
  const lineItem = await prisma.estimateLineItem.findUnique({
    where: { id: lineItemId },
    select: {
      enteredById: true,
      description: true,
      estimateId: true,
      estimate: {
        select: {
          jobCardId: true,
          status: true,
          jobCard: { select: { supervisorId: true } },
        },
      },
    },
  });
  if (!lineItem) {
    throw new WorkshopActionError('Estimate line item not found.');
  }
  // Once the supervisor has approved it, the Owner decides on exactly what
  // the supervisor saw; no edits in between (same rule as Vehicle Service).
  if (lineItem.estimate.status === 'MANAGER_APPROVED' || lineItem.estimate.status === 'APPROVED') {
    throw new WorkshopActionError(lineItem.estimate.status === 'APPROVED'
      ? 'This estimate has been approved by the supervisor and is waiting for the Owner — it can no longer be edited. Ask the Owner to send it back if it needs changing.'
      : 'This estimate has already been fully approved and can no longer be edited.');
  }
  const user = await requireUser();
  const isOwnEntry = lineItem.enteredById === user.id;
  const isSupervisor = lineItem.estimate.jobCard.supervisorId === user.id;
  const isMasterAdmin = await currentUserIsMasterAdmin();
  if (!isOwnEntry && !isSupervisor && !isMasterAdmin) {
    return refuse('workshop.estimate.edit', 'deleteEstimateLineItem', 'Only whoever entered this line or the assigned supervisor can remove it.');
  }

  await withEstimateUnchanged(lineItem.estimateId, lineItem.estimate.status, (tx) => tx.estimateLineItem.delete({ where: { id: lineItemId } }));

  await writeAuditLog({
    userId: user.id,
    action: 'estimate.line_item_removed',
    entityType: 'JobCard',
    entityId: lineItem.estimate.jobCardId,
    metadata: { description: lineItem.description },
  });
}

const DISCOUNT_EDITABLE = ['DRAFT', 'SUBMITTED'] as const;
const discountLockedMessage = (status: string) => status === 'APPROVED'
  ? 'This estimate is waiting for the Owner — discounts can no longer change. Ask the Owner to send it back if it needs changing.'
  : 'This estimate has already been fully approved — discounts can no longer change.';
const nairaText = (value: number) => `₦${value.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A discount amount as typed: two decimals, never negative. */
function cleanDiscount(amount: number): number {
  if (!Number.isFinite(amount) || amount < 0) throw new WorkshopActionError('Enter a discount of zero or more.');
  return Math.round(amount * 100) / 100;
}

/**
 * A discount on one estimate line, with the reason. Only lines the customer
 * pays (a goodwill or internal line is already free to them), by whoever may
 * price that line, while the estimate is a draft or with its supervisor.
 * Never more than the line's amount; 0 removes it. Audited.
 */
export async function setEstimateLineDiscount(lineItemId: string, amount: number, reason: string): Promise<void> {
  const discount = cleanDiscount(amount);
  const why = reason.trim().slice(0, 300);
  const line = await prisma.estimateLineItem.findUnique({
    where: { id: lineItemId },
    select: { type: true, description: true, amount: true, billTo: true, discountAmount: true, estimateId: true, estimate: { select: { jobCardId: true, status: true, jobCard: { select: { supervisorId: true, assignedTechnicianId: true } } } } },
  });
  if (!line) throw new WorkshopActionError('Estimate line item not found.');
  if (!(DISCOUNT_EDITABLE as readonly string[]).includes(line.estimate.status)) throw new WorkshopActionError(discountLockedMessage(line.estimate.status));
  const editor = await requireEstimateContributor(line.estimate.jobCard);
  await requirePricingAuthority(line.type, line.estimate.jobCard, editor.id);
  if (!isCustomerLine(line)) throw new WorkshopActionError('This line is not charged to the customer, so there is nothing to discount.');
  if (line.amount === null) throw new WorkshopActionError('Price this line before giving a discount on it.');
  if (discount > Number(line.amount)) throw new WorkshopActionError(`A discount can't be more than the line itself (${nairaText(Number(line.amount))}).`);
  if (discount > 0 && !why) throw new WorkshopActionError('Give the reason for this discount.');
  await withEstimateUnchanged(line.estimateId, line.estimate.status as 'DRAFT' | 'SUBMITTED', (tx) => tx.estimateLineItem.update({ where: { id: lineItemId }, data: { discountAmount: discount > 0 ? discount : null } }));
  await writeAuditLog({
    userId: editor.id,
    action: discount > 0 ? 'estimate.line_discount_set' : 'estimate.line_discount_removed',
    entityType: 'JobCard',
    entityId: line.estimate.jobCardId,
    metadata: { description: line.description, from: line.discountAmount === null ? null : Number(line.discountAmount), to: discount > 0 ? discount : null, reason: why || undefined },
  });
}

/**
 * A discount on the whole estimate (taken off the customer's subtotal), with
 * the reason. Whoever works on the estimate may set it while it is a draft
 * or with its supervisor; never more than the subtotal. Above the
 * organisation's limit (Billing & tax) — or any discount, with no limit set —
 * the Owner approves it in the same step as the estimate's final approval.
 * Every change clears an earlier approval. 0 removes it. Audited.
 */
export async function setEstimateDiscount(jobCardId: string, amount: number, reason: string): Promise<void> {
  const discount = cleanDiscount(amount);
  const why = reason.trim().slice(0, 300);
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: { supervisorId: true, assignedTechnicianId: true, estimate: { select: { id: true, status: true, discountAmount: true, discountReason: true, lineItems: ESTIMATE_TOTALS_SELECT.lineItems } }, ...JOB_CARD_BILLING_SELECT },
  });
  if (!jobCard?.estimate) throw new WorkshopActionError('This Job Card has no estimate yet.');
  const estimate = jobCard.estimate;
  if (!(DISCOUNT_EDITABLE as readonly string[]).includes(estimate.status)) throw new WorkshopActionError(discountLockedMessage(estimate.status));
  const editor = await requireEstimateContributor(jobCard);
  if (discount > 0 && !why) throw new WorkshopActionError('Give the reason for this discount.');
  const t = jobCardTotals({ lineItems: estimate.lineItems }, billingOf(jobCard));
  if (discount > t.subtotal) throw new WorkshopActionError(`A discount can't be more than the customer's subtotal (${nairaText(t.subtotal)}).`);
  const needsManager = discountNeedsManager({ subtotal: t.subtotal, discountAmount: discount }, billingOf(jobCard).discountApprovalPercent);
  await withEstimateUnchanged(estimate.id, estimate.status as 'DRAFT' | 'SUBMITTED', (tx) => tx.estimate.update({
    where: { id: estimate.id },
    data: { discountAmount: discount > 0 ? discount : null, discountReason: discount > 0 ? why : null, discountApprovedById: null, discountApprovedAt: null },
  }));
  await writeAuditLog({
    userId: editor.id,
    action: discount > 0 ? 'estimate.discount_set' : 'estimate.discount_removed',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: {
      from: estimate.discountAmount === null ? null : Number(estimate.discountAmount),
      to: discount > 0 ? discount : null,
      reason: why || undefined,
      percentOfSubtotal: discountPercent({ subtotal: t.subtotal, discountAmount: discount }),
      needsManager,
    },
  });
}

/** An informal "please take a look" email while the estimate is being
 * built. Unlike submitEstimateForValidation() it never changes status.
 * Audited even if the email fails. */
async function sendEstimateNudge(params: {
  jobCardId: string;
  fromRole: 'supervisor' | 'technician';
  fromUserId: string;
  toUserId: string;
  note?: string;
}): Promise<void> {
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: params.jobCardId },
    select: {
      jobNumber: true,
      customer: { select: { fullName: true } },
      department: { select: { name: true } },
    },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }

  await writeAuditLog({
    userId: params.fromUserId,
    action: params.fromRole === 'supervisor' ? 'estimate.nudge_to_technician' : 'estimate.nudge_to_supervisor',
    entityType: 'JobCard',
    entityId: params.jobCardId,
    metadata: params.note?.trim() ? { notes: params.note.trim() } : undefined,
  });

  try {
    const [fromUser, toUser] = await Promise.all([
      prisma.user.findUnique({ where: { id: params.fromUserId }, select: { fullName: true } }),
      prisma.user.findUnique({ where: { id: params.toUserId }, select: { fullName: true, email: true } }),
    ]);
    if (!toUser) return;
    const orgContext = await getWorkshopOrgContext(jobCard.department?.name);
    const portalUrl = portalBaseUrl();
    await whatsAppToStaff({
      to: [{ id: params.toUserId }], key: 'staff_update', related: { type: 'JobCard', id: params.jobCardId },
      values: { what: `Please look at the estimate on Job Card ${jobCard.jobNumber}`, details: detailsLine([['From', fromUser?.fullName ?? 'A team member'], ['Customer', jobCard.customer.fullName], ['Note', params.note]]), link: `${portalUrl}/workshop/job-cards/${params.jobCardId}` },
    });
    await sendEmail(
      toUser.email,
      `Please look at the estimate — Job Card ${jobCard.jobNumber}`,
      renderEstimateNudgeEmail({
        recipientName: toUser.fullName,
        fromName: fromUser?.fullName ?? 'A team member',
        fromRole: params.fromRole,
        jobNumber: jobCard.jobNumber,
        customerName: jobCard.customer.fullName,
        note: params.note,
        jobCardUrl: `${portalUrl}/workshop/job-cards/${params.jobCardId}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
        departmentName: orgContext.departmentName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send estimate nudge email', params.jobCardId, err);
  }
}

/** The technician nudges the supervisor to check the estimate. */
export async function notifySupervisorAboutEstimate(jobCardId: string, note?: string): Promise<void> {
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: { supervisorId: true, assignedTechnicianId: true },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  const user = await requireUser();
  const isMasterAdmin = await currentUserIsMasterAdmin();
  if (user.id !== jobCard.assignedTechnicianId && !isMasterAdmin) {
    return refuse('workshop.estimate.edit', 'notifySupervisorAboutEstimate', 'Only the assigned technician can notify the supervisor about this estimate.');
  }
  if (!jobCard.supervisorId) {
    throw new WorkshopActionError('This Job Card has no supervisor assigned yet.');
  }
  await sendEstimateNudge({
    jobCardId,
    fromRole: 'technician',
    fromUserId: user.id,
    toUserId: jobCard.supervisorId,
    note,
  });
}

/** The supervisor nudges the technician to review or price the estimate. */
export async function notifyTechnicianAboutEstimate(jobCardId: string, note?: string): Promise<void> {
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: { supervisorId: true, assignedTechnicianId: true },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  const user = await requireJobCardApprover(jobCard);
  if (!jobCard.assignedTechnicianId) {
    throw new WorkshopActionError('This Job Card has no technician assigned yet.');
  }
  await sendEstimateNudge({
    jobCardId,
    fromRole: 'supervisor',
    fromUserId: user.id,
    toUserId: jobCard.assignedTechnicianId,
    note,
  });
}

/** Sends the estimate to the supervisor for validation. Every line must be
 * priced from this point. */
export async function submitEstimateForValidation(jobCardId: string): Promise<void> {
  requireMoney();
  const estimate = await prisma.estimate.findUnique({
    where: { jobCardId },
    select: {
      id: true,
      status: true,
      jobCard: {
        select: {
          jobNumber: true,
          supervisorId: true,
          assignedTechnicianId: true,
          department: { select: { name: true } },
          customer: { select: { fullName: true } },
          supervisor: { select: { fullName: true, email: true } },
        },
      },
      lineItems: { select: { id: true, type: true, matchedPartId: true, quantity: true, unitPrice: true, amount: true, billTo: true, description: true, matchedPart: { select: { sellingPrice: true } } } },
    },
  });
  if (!estimate) {
    throw new WorkshopActionError('This Job Card has no estimate yet.');
  }
  if (estimate.status !== 'DRAFT') {
    throw new WorkshopActionError('This estimate has already been submitted.');
  }
  if (estimate.lineItems.length === 0) {
    throw new WorkshopActionError('Add at least one line item before submitting the estimate.');
  }
  // Who may submit is checked before anything is written.
  const user = await requireEstimateContributor(estimate.jobCard);

  // Read, reprice, check and submit as one step with the estimate locked: a
  // line added or changed at the same moment either lands before (and is
  // checked here) or is refused because the estimate is no longer a draft.
  await withEstimateUnchanged(estimate.id, 'DRAFT', async (tx) => {
    const lines = await tx.estimateLineItem.findMany({
      where: { estimateId: estimate.id },
      select: { id: true, type: true, matchedPartId: true, quantity: true, unitPrice: true, amount: true, description: true, matchedPart: { select: { sellingPrice: true } } },
    });
    if (lines.length === 0) {
      throw new WorkshopActionError('Add at least one line item before submitting the estimate.');
    }
    // A matched Store Part line has tracked the current selling price while
    // in draft; submission fixes that price on the estimate.
    for (const li of lines as (typeof lines)[number][]) {
      if (li.type === 'STORE_PART' && li.matchedPartId && li.matchedPart?.sellingPrice !== null && li.matchedPart?.sellingPrice !== undefined) {
        const liveUnitPrice = Number(li.matchedPart.sellingPrice);
        const liveAmount = Math.round(li.quantity * liveUnitPrice * 100) / 100;
        if (Number(li.unitPrice ?? -1) !== liveUnitPrice || Number(li.amount ?? -1) !== liveAmount) {
          await tx.estimateLineItem.update({ where: { id: li.id }, data: { unitPrice: liveUnitPrice, amount: liveAmount } });
        }
        // Also corrected in memory for the "missing prices" check below.
        (li as { unitPrice: unknown }).unitPrice = liveUnitPrice;
      }
    }
    const missingPricesOn = lines.filter((li: { unitPrice: unknown }) => li.unitPrice === null);
    if (missingPricesOn.length > 0) {
      throw new WorkshopActionError(
        `Every line needs a price before submitting — missing on: ${missingPricesOn.map((li: { description: string }) => li.description).join(', ')}.`,
      );
    }
    claimed(await tx.estimate.updateMany({
      where: { id: estimate.id, status: 'DRAFT' },
      data: { status: 'SUBMITTED', submittedAt: new Date() },
    }), 'This estimate was just submitted by someone else — refresh the page.');
  });

  await writeAuditLog({
    userId: user.id,
    action: 'estimate.submitted',
    entityType: 'JobCard',
    entityId: jobCardId,
  });

  // Notify the supervisor (fail-soft).
  try {
    if (!estimate.jobCard.supervisor) return;
    // Independent lookups for the email — run together.
    const [submitter, orgContext] = await Promise.all([prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }), getWorkshopOrgContext(estimate.jobCard.department?.name)]);
    const portalUrl = portalBaseUrl();
    const total = (await jobCardTotalsNow(jobCardId)).total;
    await whatsAppToStaff({
      to: [estimate.jobCard.supervisor], key: 'staff_approval', related: { type: 'JobCard', id: jobCardId },
      values: { what: `the estimate on Job Card ${estimate.jobCard.jobNumber}, to validate`, details: detailsLine([['Customer', estimate.jobCard.customer.fullName], ['Total', nairaText(total)], ['Submitted by', submitter?.fullName]]), link: `${portalUrl}/workshop/job-cards/${jobCardId}` },
    });
    await sendEmail(
      estimate.jobCard.supervisor.email,
      `Estimate for Job Card ${estimate.jobCard.jobNumber} needs your validation`,
      renderEstimateSubmittedEmail({
        supervisorName: estimate.jobCard.supervisor.fullName,
        jobNumber: estimate.jobCard.jobNumber,
        customerName: estimate.jobCard.customer.fullName,
        submittedByName: submitter?.fullName ?? 'A team member',
        totalAmount: `₦${total.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCardId}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
        departmentName: orgContext.departmentName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send estimate-submitted email to supervisor', jobCardId, err);
  }
}

/** the Owner for the branch (the Owner covers both Passenger and
 * Commercial departments, so eligibility is by branch). Falls back to
 * Platform Administrators like the supervisor list. */
async function listEligibleManagersForBranchUncached(branchId: string): Promise<EligibleSupervisorResult> {
  await requireUser();
  return managersForBranchShared(branchId);
}

/** The Owners rarely change, so the list is cached across requests for
 * up to 60 seconds. Only ids, names and emails, which staff already see on
 * the approval screens. */
const managersForBranchShared = unstable_cache(async (branchId: string): Promise<EligibleSupervisorResult> => {
  // The Owner approves; an Owner usually has no branch of their own, so the
  // branch's business is what matters.
  const org = await prisma.branch.findUnique({ where: { id: branchId }, select: { businessUnit: { select: { organisationId: true } } } });
  const branchManagers = org ? await prisma.user.findMany({
    where: {
      organisationId: org.businessUnit.organisationId,
      isActive: true,
      roles: { some: { role: { slug: 'owner' } } },
    },
    orderBy: { fullName: 'asc' },
    select: { id: true, fullName: true, email: true },
  }) : [];
  if (branchManagers.length > 0) {
    return { supervisors: branchManagers, usingFallback: false };
  }
  const masterAdmins = await prisma.user.findMany({
    where: { isActive: true, roles: { some: { role: { isSuperAdmin: true } } } },
    orderBy: { fullName: 'asc' },
    select: { id: true, fullName: true, email: true },
  });
  return { supervisors: masterAdmins, usingFallback: true };
}, ['branch-managers-v1'], { revalidate: 60, tags: ['org-structure'] });

/** There is no single assigned manager: any eligible manager for the branch
 * (or a Platform Administrator) may act, and the first to act completes the step. */
type ManagerPermission = 'workshop.close.approve' | 'workshop.estimate.final_approve' | 'store.prs.approve_hod';

export async function requireEligibleManager(branchId: string, key: ManagerPermission = 'workshop.close.approve'): Promise<{ id: string }> {
  const user = await requireUser();
  // Authorization Catalogue (Owner by default, plus Roles-page
  // grants; Platform Administrator always), checked against the record's branch.
  await authorize(key, { branchId, homeBranch: true }, `manager:${key}`, 'Only the Owner can approve this.');
  return user;
}

/** The assigned supervisor (or a Platform Administrator) approves a submitted
 * estimate. That is its final approval unless the Owner must decide
 * (lib/money/rules.ts ownerMustApprove: the Owner approves every estimate
 * when set, above an amount, a discount above the limit, lines the business
 * pays for, a comeback); then it goes to the Owner. When the Owner checks it
 * themselves, that check is the Owner's approval too. */
export async function approveEstimate(jobCardId: string): Promise<void> {
  const estimate = await prisma.estimate.findUnique({
    where: { jobCardId },
    select: {
      id: true,
      status: true,
      discountAmount: true,
      discountApprovedAt: true,
      vatRate: true,
      lineItems: { select: { type: true, matchedPartId: true, description: true, amount: true, billTo: true, discountAmount: true } },
      jobCard: {
        select: {
          supervisorId: true,
          branchId: true,
          jobNumber: true,
          comebackOfId: true,
          createdBy: { select: { fullName: true, email: true } },
          customer: { select: { fullName: true } },
          branch: { select: { name: true, businessUnit: { select: { organisation: { select: { name: true, ...BILLING_SETTINGS_SELECT, ownerApprovesEstimates: true, ownerApprovalAbove: true } } } } } },
        },
      },
    },
  });
  if (!estimate) {
    throw new WorkshopActionError('This Job Card has no estimate yet.');
  }
  if (estimate.status !== 'SUBMITTED') {
    throw new WorkshopActionError('This estimate has not been submitted for validation yet.');
  }
  // Every Store Part line must be matched (and so priced by Store) before
  // supervisor sign-off. With the Store switched off nothing waits on it.
  const unmatchedStoreParts = estimate.lineItems.filter(
    (li: (typeof estimate.lineItems)[number]) => moduleIsOn('inventory') && li.type === 'STORE_PART' && !li.matchedPartId,
  );
  if (unmatchedStoreParts.length > 0) {
    throw new WorkshopActionError(
      `${pluralize(unmatchedStoreParts.length, 'Store Part line')} still ${unmatchedStoreParts.length === 1 ? 'needs' : 'need'} to be matched by Store before this estimate can be approved.`,
    );
  }
  const user = await requireJobCardApprover(estimate.jobCard);
  await authorize('workshop.estimate.approve', { branchId: estimate.jobCard.branchId, assigneeIds: [estimate.jobCard.supervisorId] }, 'approveEstimate');

  // Does the Owner need to decide? (Settings → Billing, and the estimate itself.)
  const settings = estimate.jobCard.branch.businessUnit.organisation;
  const totals = jobCardTotals(estimate, settings);
  const reasons = ownerMustApprove({
    setting: settings, total: totals.total, lines: estimate.lineItems, comeback: Boolean(estimate.jobCard.comebackOfId),
    discountNeedsOwner: !estimate.discountApprovedAt && discountNeedsManager(totals, settings.discountApprovalPercent),
  });
  // The Owner checking it themselves gives the final approval in the same
  // step, except for a discount above the limit, which they approve explicitly.
  const ownerChecking = reasons.length > 0 && !reasons.includes('DISCOUNT') && await allows('workshop.estimate.final_approve', { branchId: estimate.jobCard.branchId });
  const final = reasons.length === 0 || ownerChecking;
  const approvedAt = new Date();

  claimed(await prisma.estimate.updateMany({
    where: { id: estimate.id, status: 'SUBMITTED' },
    data: final
      ? {
        status: 'MANAGER_APPROVED', approvedAt, approvedById: user.id, managerApprovedAt: approvedAt, managerApprovedById: user.id,
        // The VAT is fixed now: the price the customer is sent never changes with the settings.
        vatRate: settings.vatEnabled ? Number(settings.vatRate) : 0,
      }
      : { status: 'APPROVED', approvedAt, approvedById: user.id },
  }), 'This estimate was just approved or changed by someone else — refresh the page.');

  await writeAuditLog({
    userId: user.id,
    action: 'estimate.approved',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: final ? { finalApproval: true, ownerApproval: ownerChecking ? 'given by the Owner checking it' : 'not needed' } : { waitingForOwner: ownerApprovalWhy(reasons) },
  });
  if (final) {
    await writeAuditLog({ userId: user.id, action: 'estimate.manager_approved', entityType: 'JobCard', entityId: jobCardId, metadata: { inOneStep: true } });
    await tellCreatorEstimateReady(jobCardId, estimate.jobCard, user.id);
    return;
  }

  // Notify the Owner after the approval is committed (fail-soft).
  try {
    const managers = await listEligibleManagersForBranch(estimate.jobCard.branchId);
    if (managers.supervisors.length === 0) return;
    const approver = await prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } });
    const total = (await jobCardTotalsNow(jobCardId)).total;
    const portalUrl = portalBaseUrl();
    const companyName = estimate.jobCard.branch.businessUnit.organisation.name;
    const branchName = estimate.jobCard.branch.name;
    await whatsAppToStaff({
      to: managers.supervisors, key: 'staff_approval', related: { type: 'JobCard', id: jobCardId },
      values: { what: `the estimate on Job Card ${estimate.jobCard.jobNumber}, for final approval`, details: detailsLine([['Customer', estimate.jobCard.customer.fullName], ['Total', nairaText(total)], ['Validated by', approver?.fullName]]), link: `${portalUrl}/workshop/job-cards/${jobCardId}` },
    });
    for (const manager of managers.supervisors) {
      await sendEmail(
        manager.email,
        `Estimate for Job Card ${estimate.jobCard.jobNumber} needs your approval`,
        renderEstimateReadyForManagerEmail({
          managerName: manager.fullName,
          jobNumber: estimate.jobCard.jobNumber,
          customerName: estimate.jobCard.customer.fullName,
          approvedByName: approver?.fullName ?? 'The supervisor',
          totalAmount: `₦${total.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCardId}`,
          logoUrl: `${portalUrl}/brand/emblem.png`,
          companyName,
          branchName,
        }),
      );
    }
  } catch (err) {
    logFailure('Failed to send estimate-ready-for-manager email', jobCardId, err);
  }
}

/** The Owner's sign-off. The Job Card's creator is then told the
 * estimate is ready; sending it to the customer is a separate, explicit
 * step (notifyCustomerOfApprovedEstimate).
 *
 * A whole-estimate discount above the organisation's limit (or any, with no
 * limit set) is approved here too, but only when the Owner ticks to
 * approve it (`approveDiscount`): never silently. Without the tick the
 * estimate is refused; the Owner can send it back instead. */
export async function approveEstimateAsManager(jobCardId: string, approveDiscount = false): Promise<void> {
  const estimate = await prisma.estimate.findUnique({
    where: { jobCardId },
    select: {
      id: true,
      status: true,
      approvedById: true,
      discountAmount: true,
      discountReason: true,
      discountApprovedAt: true,
      lineItems: ESTIMATE_TOTALS_SELECT.lineItems,
      jobCard: {
        select: {
          branchId: true,
          jobNumber: true,
          createdBy: { select: { fullName: true, email: true } },
          customer: { select: { fullName: true } },
          branch: { select: { name: true, businessUnit: { select: { organisation: { select: { name: true, ...BILLING_SETTINGS_SELECT } } } } } },
        },
      },
    },
  });
  if (!estimate) {
    throw new WorkshopActionError('This Job Card has no estimate yet.');
  }
  if (estimate.status !== 'APPROVED') {
    throw new WorkshopActionError('This estimate has not been approved by its supervisor yet.');
  }
  const user = await requireEligibleManager(estimate.jobCard.branchId, 'workshop.estimate.final_approve');
  await authorize('workshop.estimate.final_approve', { branchId: estimate.jobCard.branchId }, 'approveEstimateAsManager');
  // The supervisor's check and the final approval are two people, unless the
  // person is the Owner (who answers for both in this workshop).
  if (estimate.approvedById === user.id && !(await currentUserIsMasterAdmin()) && !(await getPrincipal()).roleSlugs.includes('owner')) {
    throw new WorkshopActionError('You checked this estimate as its supervisor — the Owner gives the final approval.');
  }
  // The discount rule (Billing & tax): above the limit, the Owner approves it explicitly.
  const settings = estimate.jobCard.branch.businessUnit.organisation;
  const totals = jobCardTotals(estimate, settings);
  const discountToApprove = !estimate.discountApprovedAt && discountNeedsManager(totals, settings.discountApprovalPercent);
  if (discountToApprove && !approveDiscount) {
    throw new WorkshopActionError(`This estimate carries a discount of ${nairaText(totals.discountAmount)} (${discountPercent(totals)}% of the customer's subtotal), which needs your approval. Tick "Approve the discount" to approve both, or send the estimate back.`);
  }
  const approvedAt = new Date();

  claimed(await prisma.estimate.updateMany({
    // The discount must still be the one the Owner saw.
    where: { id: estimate.id, status: 'APPROVED', discountAmount: estimate.discountAmount },
    data: {
      status: 'MANAGER_APPROVED', managerApprovedAt: approvedAt, managerApprovedById: user.id,
      // The VAT is fixed now: the price the customer is sent never changes with the settings.
      vatRate: settings.vatEnabled ? Number(settings.vatRate) : 0,
      ...(discountToApprove ? { discountApprovedById: user.id, discountApprovedAt: approvedAt } : {}),
    },
  }), 'This estimate was just approved or changed by someone else — refresh the page.');

  await writeAuditLog({
    userId: user.id,
    action: 'estimate.manager_approved',
    entityType: 'JobCard',
    entityId: jobCardId,
  });
  if (discountToApprove) {
    await writeAuditLog({
      userId: user.id,
      action: 'estimate.discount_approved',
      entityType: 'JobCard',
      entityId: jobCardId,
      metadata: { amount: totals.discountAmount, percentOfSubtotal: discountPercent(totals), reason: estimate.discountReason ?? undefined, limitPercent: settings.discountApprovalPercent },
    });
  }

  // Tell the Job Card's creator; they decide when the customer is notified
  // (notifyCustomerOfApprovedEstimate). Fail-soft.
  await tellCreatorEstimateReady(jobCardId, estimate.jobCard, user.id);
}

/** The estimate is fully approved: its Job Card's creator sends it to the customer when ready (fail-soft). */
async function tellCreatorEstimateReady(
  jobCardId: string,
  jc: { jobNumber: string; createdBy: { fullName: string; email: string }; customer: { fullName: string }; branch: { name: string; businessUnit: { organisation: { name: string } } } },
  approverId: string,
): Promise<void> {
  try {
    const approver = await prisma.user.findUnique({ where: { id: approverId }, select: { fullName: true } });
    const total = (await jobCardTotalsNow(jobCardId)).total;
    const portalUrl = portalBaseUrl();
    await whatsAppToStaff({
      to: [jc.createdBy], key: 'staff_update', related: { type: 'JobCard', id: jobCardId },
      values: { what: `The estimate on Job Card ${jc.jobNumber} is approved and ready to send to the customer`, details: detailsLine([['Customer', jc.customer.fullName], ['Total', nairaText(total)], ['Approved by', approver?.fullName ?? 'The Owner']]), link: `${portalUrl}/workshop/job-cards/${jobCardId}` },
    });
    await sendEmail(
      jc.createdBy.email,
      `Estimate for Job Card ${jc.jobNumber} approved — ready to send`,
      renderEstimateReadyForCustomerNotificationEmail({
        recipientName: jc.createdBy.fullName,
        jobNumber: jc.jobNumber,
        customerName: jc.customer.fullName,
        approvedByManagerName: approver?.fullName ?? 'The Owner',
        totalAmount: `₦${total.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCardId}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: jc.branch.businessUnit.organisation.name,
        branchName: jc.branch.name,
      }),
    );
  } catch (err) {
    logFailure('Failed to send estimate-ready-for-customer-notification email', jobCardId, err);
  }
}

/**
 * The Owner sends a supervisor-approved estimate back with a reason. It
 * returns to SUBMITTED for edits and needs supervisor approval again, so the
 * Owner always decides on what the supervisor last approved.
 */
export async function returnEstimateForChanges(jobCardId: string, reason: string): Promise<void> {
  const why = reason.trim().slice(0, 500);
  if (why.length < 3) throw new WorkshopActionError('Say what needs to change.');
  const estimate = await prisma.estimate.findUnique({ where: { jobCardId }, select: { id: true, status: true, jobCard: { select: { branchId: true, jobNumber: true, supervisorId: true, assignedTechnicianId: true } } } });
  if (!estimate) throw new WorkshopActionError('This Job Card has no estimate yet.');
  if (estimate.status !== 'APPROVED') throw new WorkshopActionError('Only an estimate waiting for the Owner can be sent back.');
  const user = await requireEligibleManager(estimate.jobCard.branchId, 'workshop.estimate.final_approve');
  await authorize('workshop.estimate.final_approve', { branchId: estimate.jobCard.branchId }, 'returnEstimateForChanges');
  claimed(await prisma.estimate.updateMany({
    where: { id: estimate.id, status: 'APPROVED' },
    // Open for editing again: the VAT follows the settings until the Owner approves it once more, and the customer answers the changed estimate afresh.
    data: { status: 'SUBMITTED', approvedAt: null, approvedById: null, vatRate: null, ...CLEARED_CUSTOMER_ANSWER },
  }), 'This estimate was just approved or changed by someone else — refresh the page.');
  await prisma.estimateApprovalLink.updateMany({ where: { estimateId: estimate.id, usedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  // The estimate PDF links sent on WhatsApp stop opening too: the estimate will change.
  await prisma.documentLink.updateMany({ where: { kind: 'ESTIMATE', recordId: jobCardId, revokedAt: null }, data: { revokedAt: new Date() } });
  await writeAuditLog({ userId: user.id, action: 'estimate.returned_for_changes', entityType: 'JobCard', entityId: jobCardId, metadata: { reason: why } });
  // The supervisor (who approves it again) and the technician (who edits it) hear at once.
  emailColleaguesLater({
    branchId: estimate.jobCard.branchId,
    userIds: [estimate.jobCard.supervisorId, estimate.jobCard.assignedTechnicianId],
    exceptUserId: user.id,
    path: `/workshop/job-cards/${jobCardId}`,
    where: 'estimate.returned_for_changes',
    notice: {
      subject: `Estimate sent back — Job Card ${estimate.jobCard.jobNumber}`,
      heading: 'The Owner sent an estimate back',
      intro: `The Owner sent the estimate on Job Card ${estimate.jobCard.jobNumber} back for changes before approving it.`,
      facts: [['Job Card', estimate.jobCard.jobNumber], ['What to change', why]],
      next: 'Change the estimate, then the supervisor approves it again and, when the Owner must decide, it comes back to the Owner.',
      status: { label: 'Sent back', tone: 'warning' },
      ctaLabel: 'Open the Job Card',
    },
  });
}

/** Sends the Owner-approved estimate to the customer. Only the Job Card's
 * creator or a Platform Administrator, and only after Owner approval. Not automatic:
 * approval means the numbers are right, not that the customer should be told yet. */
export async function notifyCustomerOfApprovedEstimate(jobCardId: string): Promise<void> {
  await requireModuleOn('money', 'notifyCustomerOfApprovedEstimate'); // the estimate is sent from QuickBooks in the operations-only edition
  const estimate = await prisma.estimate.findUnique({
    where: { jobCardId },
    select: {
      id: true,
      status: true,
      customerNotifiedAt: true,
      discountAmount: true,
      vatRate: true,
      jobCard: {
        select: {
          createdById: true,
          customerId: true,
          jobNumber: true,
          vehicle: { select: { make: true, model: true, plateNumber: true, chassisNumber: true } },
          customer: { select: { fullName: true, email: true, address: true, customerType: true } },
          branch: { select: { id: true, name: true, address: true, hotlines: true, email: true, businessUnit: { select: { organisation: { select: { name: true, ...BILLING_SETTINGS_SELECT } } } } } },
        },
      },
      lineItems: { orderBy: { createdAt: 'asc' }, select: { type: true, description: true, quantity: true, amount: true, unitOfMeasure: true, billTo: true, discountAmount: true } },
    },
  });
  if (!estimate) {
    throw new WorkshopActionError('This Job Card has no estimate yet.');
  }
  if (estimate.status !== 'MANAGER_APPROVED') {
    throw new WorkshopActionError('This estimate has not been fully approved yet.');
  }
  const user = await requireUser();
  const isMasterAdmin = await currentUserIsMasterAdmin();
  if (user.id !== estimate.jobCard.createdById && !isMasterAdmin) {
    return refuse('workshop.customer.notify', 'notifyCustomerOfApprovedEstimate', 'Only whoever created this Job Card can notify the customer.');
  }
  if (estimate.customerNotifiedAt) {
    throw new WorkshopActionError('The customer has already been notified about this estimate.');
  }

  await prisma.$transaction(async (tx) => {
    // Exactly once: a second click (or a second person) finds it already
    // notified and stops, so the customer never gets the estimate twice.
    claimed(await tx.estimate.updateMany({
      where: { id: estimate.id, status: 'MANAGER_APPROVED', customerNotifiedAt: null },
      data: { customerNotifiedAt: new Date(), customerNotifiedById: user.id },
    }), 'The customer was just notified about this estimate by someone else — refresh the page.');
    // Notifying the customer moves the Job Card to awaiting approval, unless it
    // was cancelled or finished meanwhile.
    claimed(await tx.jobCard.updateMany({
      where: { id: jobCardId, status: { notIn: [JobCardStatus.CANCELLED, JobCardStatus.CLOSED, JobCardStatus.CHECKED_OUT] } },
      data: { status: JobCardStatus.AWAITING_CUSTOMER_APPROVAL },
    }), 'This Job Card was just cancelled or closed — refresh the page.');
  });

  await writeAuditLog({
    userId: user.id,
    action: 'estimate.customer_notified',
    entityType: 'JobCard',
    entityId: jobCardId,
  });

  try {
    // The customer sees three figures: Parts & Services (all parts and work
    // types combined), Labour and Sundry, then any discount and VAT. Never
    // the internal line types. The same figures as the attached PDF.
    // The deposit, when one applies to this customer (the one rule; never for an organisation).
    const billing = { discountAmount: estimate.discountAmount, vat: vatSettingFor(estimate, estimate.jobCard.branch.businessUnit.organisation), depositFraction: depositFractionFor(estimate.jobCard.branch.businessUnit.organisation, String(estimate.jobCard.customer.customerType)) };
    const t = jobEstimateTotals(estimate.lineItems, billing);
    const formatNaira = nairaForPdf;
    // The secure link to approve or decline online: the token is only in this email.
    const approvalUrl = await issueApprovalLink(estimate.id, user.id)
      .then((l) => approvalLinkUrl(websiteBaseUrl(), l.token))
      .catch((err) => { logFailure('Failed to make the estimate approval link', jobCardId, err); return null; });

    const websiteUrl = websiteBaseUrl();
    const vehicleDescription = [estimate.jobCard.vehicle.make, estimate.jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle';
    const paymentRemarkSuggestion = [estimate.jobCard.jobNumber, vehicleDescription, estimate.jobCard.vehicle.plateNumber]
      .filter(Boolean)
      .join(' ');

    const rawLineItems = estimate.lineItems as { description: string; quantity: number; unitOfMeasure: string | null; amount: unknown; billTo?: string | null }[];

    // On WhatsApp too (when the customer agreed): the same figures, the same approval link, and the estimate PDF.
    await whatsAppToCustomer({
      customerId: estimate.jobCard.customerId, key: 'estimate_ready', related: { type: 'JobCard', id: jobCardId },
      values: { vehicle: vehicleText(estimate.jobCard.vehicle), record: jobRecord(estimate.jobCard.jobNumber), total: nairaText(t.total), deposit: depositSentence(t.minimumDeposit), link: approvalUrl ?? customerLinks(websiteUrl).jobCard(jobCardId) },
      document: { kind: 'ESTIMATE', recordId: jobCardId, number: estimate.jobCard.jobNumber, createdById: user.id },
    });
    await sendEmail(
      estimate.jobCard.customer.email,
      `Estimate ready for ${estimate.jobCard.jobNumber} — ${[vehicleDescription, estimate.jobCard.vehicle.plateNumber ? `(${estimate.jobCard.vehicle.plateNumber})` : ''].filter(Boolean).join(' ')}`,
      renderCustomerEstimateApprovedEmail({
        customerName: estimate.jobCard.customer.fullName,
        jobNumber: estimate.jobCard.jobNumber,
        vehicleDescription,
        plateNumber: estimate.jobCard.vehicle.plateNumber,
        lineItems: rawLineItems.map((li) => ({
          description: li.description,
          quantity: li.quantity,
          unitOfMeasure: li.unitOfMeasure,
          amount: isCustomerLine(li) ? formatNaira(Number(li.amount ?? 0)) : coveredLabel(li.billTo),
        })),
        servicesSubtotal: t.services > 0 ? formatNaira(t.services) : undefined,
        labourSubtotal: t.labour > 0 ? formatNaira(t.labour) : undefined,
        sundrySubtotal: t.sundry > 0 ? formatNaira(t.sundry) : undefined,
        discountAmount: t.discounts > 0 ? `−${formatNaira(t.discounts)}` : undefined,
        vatLabel: t.vatRate > 0 ? vatLabel(t.vatRate) : undefined,
        vatAmount: t.vatRate > 0 ? formatNaira(t.vatAmount) : undefined,
        totalAmount: formatNaira(t.total),
        minimumDepositAmount: t.minimumDeposit > 0 ? formatNaira(t.minimumDeposit) : null,
        depositPercent: t.depositPercent,
        approvalUrl,
        ...(await bankDetailsFor(estimate.jobCard.branch.id)),
        paymentRemarkSuggestion,
        dashboardUrl: `${customerLinks(websiteUrl).jobCard(jobCardId)}`,
        logoUrl: `${websiteUrl}/brand/emblem.png`,
        companyName: estimate.jobCard.branch.businessUnit.organisation.name,
        branchName: estimate.jobCard.branch.name,
      }),
      await (async () => {
        // PDF attachment: lib/document-pdfs estimatePdfFor, the one drawing of
        // this estimate from the same billing rules as the figures above; the
        // secure WhatsApp link (/d/<token>) opens this same PDF.
        try {
          const made = await estimatePdfFor(jobCardId);
          if (!made) return undefined;
          return [{ filename: made.fileName, content: made.pdf, contentType: 'application/pdf' }];
        } catch (pdfErr) {
          // A failed PDF never blocks the email.
          logFailure('Failed to generate estimate PDF attachment', jobCardId, pdfErr);
          return undefined;
        }
      })(),
    );
  } catch (err) {
    logFailure('Failed to send customer estimate-approved email', jobCardId, err);
  }
}


// ---------------------------------------------------------------------------
// PAYMENTS: recorded by Accounts from proof of a bank transfer or cash at the
// cashier (who, how much, which method). A Job Card can take several
// payments (deposit, then balance).
// ---------------------------------------------------------------------------

export type PaymentMethod = 'BANK_TRANSFER' | 'CASH' | 'POS';

/** Who records payments for the branch: Accounts while that role is on,
 * otherwise Front Desk (with the Platform Administrator fallback). */
export async function listEligibleFinanceOfficersForBranch(branchId: string): Promise<EligibleSupervisorResult> {
  await requireUser();
  // Never another organisation's staff list (names and emails).
  if (!(await branchInMyOrganisationOrSystem(branchId))) return { supervisors: [], usingFallback: false };
  const org = await prisma.branch.findUnique({ where: { id: branchId }, select: { businessUnit: { select: { organisationId: true } } } });
  const payers = org ? await dutyRoleSlugs(org.businessUnit.organisationId, 'accounts') : ['accounts'];
  const branchFinance = await prisma.user.findMany({
    where: {
      branchId,
      isActive: true,
      roles: { some: { role: { slug: { in: payers } } } },
    },
    orderBy: { fullName: 'asc' },
    select: { id: true, fullName: true, email: true },
  });
  if (branchFinance.length > 0) {
    return { supervisors: branchFinance, usingFallback: false };
  }
  const masterAdmins = await prisma.user.findMany({
    where: { isActive: true, roles: { some: { role: { isSuperAdmin: true } } } },
    orderBy: { fullName: 'asc' },
    select: { id: true, fullName: true, email: true },
  });
  return { supervisors: masterAdmins, usingFallback: true };
}

export async function requireEligibleFinanceOfficer(branchId: string, key: 'workshop.payment.record' | 'workshop.refund.record' = 'workshop.payment.record'): Promise<{ id: string }> {
  const user = await requireUser();
  await authorize(key, { branchId, homeBranch: true }, `finance:${key}`, 'Only a Accounts for this branch can do this.');
  return user;
}

export async function getJobCardPayments(jobCardId: string) {
  await requireUser();
  await seeJobCard(jobCardId, 'getJobCardPayments');
  // Operations-only edition: amounts stay in QuickBooks and never leave the server.
  if (!financeOn()) return [];
  return prisma.payment.findMany({
    where: { jobCardId },
    orderBy: { recordedAt: 'asc' },
    include: { recordedBy: { select: { fullName: true } } },
  });
}

/** RCT-2026-000001: the customer's receipt for one Job Card payment, given
 * inside recordPayment's locked step. Payments recorded before receipts
 * existed have none. */
async function generateReceiptNumber(db: Pick<typeof prisma, 'payment'>): Promise<string> {
  const prefix = `RCT-${lagosYear()}-`;
  const latest = await db.payment.findFirst({ where: { receiptNumber: { startsWith: prefix } }, orderBy: { receiptNumber: 'desc' }, select: { receiptNumber: true } });
  return `${prefix}${String(highestSequence(prefix, [latest?.receiptNumber]) + 1).padStart(6, '0')}`;
}

/** Records one payment toward a Job Card.
 *
 * `amount` is exactly what is recorded; the UI's suggestions (the deposit,
 * full, remaining balance) only prefill the field. Amounts that would take
 * the total past the estimate are refused. There is no per-payment minimum:
 * what matters is the cumulative total.
 *
 * Paying at the counter while the estimate awaits the customer counts as
 * their approval (DEPOSIT): the payment that reaches the deposit when one
 * applies (depositFractionFor), else the first money in. Work starts (the
 * Job Card moves to IN_PROGRESS) once the customer has approved — by link,
 * portal, phone or this payment — and any deposit is paid. A Job Card that
 * left on credit takes payments until it is paid. */
export async function recordPayment(
  jobCardId: string,
  amount: number,
  method: PaymentMethod,
  notes?: string,
  idempotencyKey?: string,
  posReferenceRaw?: string,
): Promise<void> {
  // Catalogue check first (who may attempt this); branch eligibility and
  // workflow state are checked below.
  await authorize('workshop.payment.record', undefined, 'recordPayment');
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new WorkshopActionError('Enter a valid payment amount.');
  }
  if (!['CASH', 'BANK_TRANSFER', 'POS'].includes(method)) throw new WorkshopActionError('Choose how the customer paid.');
  // A POS (card) payment carries the terminal's transaction reference.
  const pos = checkPosReference(method, posReferenceRaw);
  if (pos && typeof pos === 'object') throw new WorkshopActionError(pos.error);
  const posReference = typeof pos === 'string' ? pos : null;
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: {
      branchId: true,
      status: true,
      jobNumber: true,
      createdById: true,
      supervisorId: true,
      assignedTechnicianId: true,
      workStartedAt: true,
      customer: { select: { fullName: true, email: true } },
      department: { select: { name: true } },
      estimate: { select: ESTIMATE_TOTALS_SELECT },
      ...JOB_CARD_BILLING_SELECT,
      payments: { select: { amount: true } },
      creditNotes: { where: { status: 'APPROVED' }, select: { amount: true } },
      invoice: { select: { id: true } },
    },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  // Payments are accepted up to the full amount after the deposit has moved
  // the Job Card to IN_PROGRESS: the balance is often settled while parts are
  // awaited, after quality check, or at collection, and close/checkout require
  // full payment. Overpayment is still refused, and the automatic move to
  // IN_PROGRESS only happens from AWAITING_CUSTOMER_APPROVAL. A Job Card that
  // was closed or checked out on credit (its invoice issued, a balance left)
  // still takes payments until it is paid.
  const PAYABLE_STATUSES: JobCardStatus[] = [
    JobCardStatus.AWAITING_CUSTOMER_APPROVAL,
    JobCardStatus.IN_PROGRESS,
    JobCardStatus.AWAITING_PARTS,
    JobCardStatus.QUALITY_CHECK,
    JobCardStatus.COMPLETED,
    JobCardStatus.READY_FOR_COLLECTION,
  ];
  const ON_ACCOUNT_STATUSES: JobCardStatus[] = [JobCardStatus.CLOSED, JobCardStatus.CHECKED_OUT];
  const payable = (status: JobCardStatus, invoiced: boolean) => PAYABLE_STATUSES.includes(status) || (invoiced && ON_ACCOUNT_STATUSES.includes(status));
  if (!payable(jobCard.status, Boolean(jobCard.invoice))) {
    throw new WorkshopActionError('Payments can be recorded from the moment the customer is notified until the vehicle is ready for collection (or, on credit, until its invoice is paid).');
  }
  const user = await requireEligibleFinanceOfficer(jobCard.branchId, 'workshop.payment.record');
  // Same form submitted again (e.g. after a dropped connection): if it is the
  // same payment, it is already done; if the key was reused for something
  // different, refuse.
  if (idempotencyKey) {
    const done = await prisma.payment.findUnique({ where: { idempotencyKey }, select: { jobCardId: true, amount: true, method: true } });
    if (done) {
      if (done.jobCardId === jobCardId && Number(done.amount) === amount && done.method === method) return;
      throw new WorkshopActionError('This form was already used for a different payment — refresh the page and enter it again.');
    }
  }
  // Duplicate guard: same amount, method and recorder within 20 seconds is a
  // double click or a resend after a dropped connection.
  if (await prisma.payment.findFirst({ where: { jobCardId, amount, method, recordedById: user.id, recordedAt: { gte: new Date(Date.now() - 20000) } }, select: { id: true } })) {
    throw new WorkshopActionError('This payment was just recorded — check the payments list before recording it again.');
  }

  // The total after discounts and VAT: the one shared calculation, as on every screen and document.
  const total = jobCardTotals(jobCard.estimate, billingOf(jobCard)).total;
  // Approved credit notes count as settled: the customer no longer owes them.
  const alreadyPaid = jobCard.payments.reduce((sum: number, p: { amount: unknown }) => sum + Number(p.amount ?? 0), 0) + credited(jobCard.creditNotes);
  const formatNaira = (value: number) => `₦${value.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  if (total > 0 && paidInFull(alreadyPaid, total)) {
    throw new WorkshopActionError('This estimate has already been paid in full — nothing left to record.');
  }

  const roundedAmount = Math.round(amount * 100) / 100;
  const roundedTotal = Math.round(total * 100) / 100;
  if (exceedsBalance(alreadyPaid, roundedAmount, roundedTotal)) {
    const remaining = balanceDue(roundedTotal, alreadyPaid);
    throw new WorkshopActionError(
      `This amount exceeds the remaining balance on this estimate. Please review — up to ${formatNaira(remaining)} can be recorded.`,
    );
  }

  // Two cashiers at once: the checks above are only a fast answer. The
  // decision is made again here with the Job Card row locked, against the
  // payments as they are now, so two payments can never both fit into the
  // same remaining balance. The receipt number is given in the same step
  // (two cashiers at the same instant: the second simply gets the next one).
  const settled = await retryOnNumberClash('receiptNumber', () => prisma.$transaction(async (tx) => {
    await lockExisting(tx, 'jobCard', [jobCardId], 'This Job Card no longer exists — refresh the page.');
    // The same form, resent while the first was still saving: already recorded.
    if (idempotencyKey && (await tx.payment.findUnique({ where: { idempotencyKey }, select: { id: true } }))) return null;
    const now = await tx.jobCard.findUnique({
      where: { id: jobCardId },
      select: { status: true, workStartedAt: true, customer: { select: { customerType: true } }, estimate: { select: { ...ESTIMATE_TOTALS_SELECT, id: true, customerApprovedAt: true } }, ...JOB_CARD_BILLING_SELECT, payments: { select: { amount: true } }, creditNotes: { where: { status: 'APPROVED' }, select: { amount: true } }, invoice: { select: { id: true } } },
    });
    if (!now || !payable(now.status, Boolean(now.invoice))) {
      throw new WorkshopActionError('This Job Card changed while you were recording the payment — refresh the page.');
    }
    const totalNow = jobCardTotals(now.estimate, billingOf(now)).total;
    const paidNow = now.payments.reduce((sum: number, p: { amount: unknown }) => sum + Number(p.amount ?? 0), 0) + credited(now.creditNotes);
    if (exceedsBalance(paidNow, roundedAmount, totalNow)) {
      const remaining = balanceDue(totalNow, paidNow);
      throw new WorkshopActionError(
        `Another payment was recorded on this Job Card just now. Up to ${formatNaira(remaining)} can still be recorded — refresh to see it.`,
      );
    }
    // The deposit for this customer (the one rule; 0 when none applies).
    const depositNow = depositDueOn(totalNow, billingOf(now), String(now.customer.customerType)).amount;
    const afterNow = Math.round((paidNow + roundedAmount) * 100) / 100;
    const metDeposit = depositNow > 0 && !paidInFull(paidNow, depositNow) && paidInFull(afterNow, depositNow);
    const metTotal = !paidInFull(paidNow, totalNow) && paidInFull(afterNow, totalNow);
    // Paying at the counter while the estimate awaits the customer is their go-ahead.
    const approvesNow = now.status === JobCardStatus.AWAITING_CUSTOMER_APPROVAL && Boolean(now.estimate) && !now.estimate!.customerApprovedAt
      && paymentApproves({ total: totalNow, deposit: depositNow, paidBefore: paidNow, paidAfter: afterNow });
    const receiptNumber = await generateReceiptNumber(tx);
    const payment = await tx.payment.create({
      data: {
        idempotencyKey: idempotencyKey || null,
        jobCardId,
        amount: roundedAmount,
        method,
        posReference,
        notes: notes?.trim() || null,
        recordedById: user.id,
        receiptNumber,
      },
      select: { id: true, receiptNumber: true },
    });
    if (approvesNow) {
      claimed(await tx.estimate.updateMany({
        where: { id: now.estimate!.id, customerApprovedAt: null },
        data: { customerApprovedAt: new Date(), customerApprovedVia: 'DEPOSIT', customerDeclinedAt: null, customerDeclineNote: null },
      }));
      await revokeApprovalLinks(tx, now.estimate!.id);
    }
    // Approved (now or earlier) and any deposit paid: work starts — the same
    // compare-and-set move as an approval by link, portal or phone.
    const autoApprove = await startWorkIfReady(tx, jobCardId);
    return {
      approvedByPayment: approvesNow,
      newTotal: afterNow,
      totalNow,
      autoApprove,
      justMetDeposit: metDeposit,
      justCompletedFull: metTotal,
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber!,
    };
  }));
  if (!settled) return;
  const newTotal = settled.newTotal;
  const shouldAutoApprove = settled.autoApprove;
  const { justMetDeposit, justCompletedFull } = settled;

  await writeAuditLog({
    userId: user.id,
    action: 'payment.recorded',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: { amount: roundedAmount, method, notes: notes?.trim() || undefined, receiptNumber: settled.receiptNumber },
  });
  await writeAuditLog({
    userId: user.id,
    action: 'receipt.issued',
    entityType: 'Payment',
    entityId: settled.paymentId,
    metadata: { receiptNumber: settled.receiptNumber, jobCardId, jobNumber: jobCard.jobNumber, amount: roundedAmount },
  });
  if (settled.approvedByPayment) {
    await writeAuditLog({ userId: user.id, action: 'estimate.customer_approved', entityType: 'JobCard', entityId: jobCardId, metadata: { via: 'DEPOSIT', receiptNumber: settled.receiptNumber, workStarted: shouldAutoApprove } });
  }
  if (shouldAutoApprove) {
    await writeAuditLog({
      userId: user.id,
      action: 'payment.approved',
      entityType: 'JobCard',
      entityId: jobCardId,
      metadata: { totalPaid: newTotal },
    });
  }

  // "Payment recorded" goes to Accounts and the Owner only. Other parties
  // only hear about the milestones below.
  try {
    const orgContext = await getWorkshopOrgContext(jobCard.department?.name);
    const portalUrl = portalBaseUrl();
    const balance = balanceDue(settled.totalNow, newTotal);

    const recipientIds = new Set<string>();
    const managers = await listEligibleManagersForBranch(jobCard.branchId);
    for (const m of managers.supervisors) recipientIds.add(m.id);
    const financeOfficers = await listEligibleFinanceOfficersForBranch(jobCard.branchId);
    for (const f of financeOfficers.supervisors) recipientIds.add(f.id);

    const recipients = await prisma.user.findMany({
      where: { id: { in: Array.from(recipientIds) } },
      select: { id: true, fullName: true, email: true },
    });

    for (const recipient of recipients) {
      await sendEmail(
        recipient.email,
        `Payment recorded on Job Card ${jobCard.jobNumber}`,
        renderPaymentRecordedUpdateEmail({
          recipientName: recipient.fullName,
          jobNumber: jobCard.jobNumber,
          customerName: jobCard.customer.fullName,
          amountReceived: formatNaira(roundedAmount),
          totalPaidSoFar: formatNaira(newTotal),
          totalEstimate: formatNaira(settled.totalNow),
          balanceRemaining: balance > 0 ? formatNaira(balance) : undefined,
          jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCardId}`,
          logoUrl: `${portalUrl}/brand/emblem.png`,
          companyName: orgContext.companyName,
          branchName: orgContext.branchName,
          departmentName: orgContext.departmentName,
        }),
      );
    }
  } catch (err) {
    logFailure('Failed to send payment-recorded update emails', jobCardId, err);
  }

  // Milestone emails to every party on the Job Card, sent only by the
  // payment that crosses the line. If one payment crosses both thresholds,
  // only "paid in full" is sent.
  if (justMetDeposit || justCompletedFull) {
    try {
      const orgContext = await getWorkshopOrgContext(jobCard.department?.name);
      const portalUrl = portalBaseUrl();

      const recipientIds = new Set<string>();
      if (jobCard.createdById) recipientIds.add(jobCard.createdById);
      if (jobCard.supervisorId) recipientIds.add(jobCard.supervisorId);
      if (jobCard.assignedTechnicianId) recipientIds.add(jobCard.assignedTechnicianId);
      const managers = await listEligibleManagersForBranch(jobCard.branchId);
      for (const m of managers.supervisors) recipientIds.add(m.id);
      const financeOfficers = await listEligibleFinanceOfficersForBranch(jobCard.branchId);
      for (const f of financeOfficers.supervisors) recipientIds.add(f.id);

      const recipients = await prisma.user.findMany({
        where: { id: { in: Array.from(recipientIds) } },
        select: { id: true, fullName: true, email: true },
      });

      // "Deposit paid, work can start" matters on a phone; "paid in full" is a record (email only).
      if (!justCompletedFull) {
        await whatsAppToStaff({
          to: recipients, key: 'staff_update', related: { type: 'JobCard', id: jobCardId },
          values: { what: `Deposit paid, work can start on Job Card ${jobCard.jobNumber}`, details: detailsLine([['Customer', jobCard.customer.fullName], ['Paid so far', formatNaira(newTotal)], ['Estimate', formatNaira(settled.totalNow)]]), link: `${portalUrl}/workshop/job-cards/${jobCardId}` },
        });
      }
      for (const recipient of recipients) {
        if (justCompletedFull) {
          await sendEmail(
            recipient.email,
            `Job Card ${jobCard.jobNumber} paid in full`,
            renderPaymentCompletedInFullEmail({
              recipientName: recipient.fullName,
              jobNumber: jobCard.jobNumber,
              customerName: jobCard.customer.fullName,
              totalPaid: formatNaira(newTotal),
              jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCardId}`,
              logoUrl: `${portalUrl}/brand/emblem.png`,
              companyName: orgContext.companyName,
              branchName: orgContext.branchName,
              departmentName: orgContext.departmentName,
            }),
          );
        } else {
          await sendEmail(
            recipient.email,
            `Deposit paid, work can start — Job Card ${jobCard.jobNumber}`,
            renderPaymentRequirementMetEmail({
              recipientName: recipient.fullName,
              jobNumber: jobCard.jobNumber,
              customerName: jobCard.customer.fullName,
              totalPaidSoFar: formatNaira(newTotal),
              totalEstimate: formatNaira(settled.totalNow),
              jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCardId}`,
              logoUrl: `${portalUrl}/brand/emblem.png`,
              companyName: orgContext.companyName,
              branchName: orgContext.branchName,
              departmentName: orgContext.departmentName,
            }),
          );
        }
      }
    } catch (err) {
      logFailure('Failed to send payment milestone emails', jobCardId, err);
    }
  }

  try {
    const orgContext = await getWorkshopOrgContext(jobCard.department?.name);
    const websiteUrl = websiteBaseUrl();
    const balance = balanceDue(settled.totalNow, newTotal);
    // On WhatsApp too (when the customer agreed), with the receipt PDF.
    await whatsAppPaymentReceipt(settled.paymentId, user.id);
    await sendEmail(
      jobCard.customer.email,
      `Payment received — Job Card ${jobCard.jobNumber}`,
      renderCustomerPaymentReceivedEmail({
        customerName: jobCard.customer.fullName,
        jobNumber: jobCard.jobNumber,
        receiptNumber: settled.receiptNumber,
        amountReceived: formatNaira(roundedAmount),
        totalPaidSoFar: formatNaira(newTotal),
        totalEstimate: formatNaira(settled.totalNow),
        balanceRemaining: balance > 0 ? formatNaira(balance) : undefined,
        dashboardUrl: `${customerLinks(websiteUrl).jobCard(jobCardId)}`,
        logoUrl: `${websiteUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send customer payment-received email', jobCardId, err);
  }
}

// ---------------------------------------------------------------------------
// CANCELLATION: the creator, the assigned supervisor or a Platform Administrator
// raises a request with a reason (however the customer asked), and a
// Owner approves or declines it. JobCard.status only changes on
// approval, so a decline has nothing to revert.
// ---------------------------------------------------------------------------

async function requireJobCardCreatorOrSupervisor(jobCard: {
  createdById: string;
  supervisorId: string | null;
}): Promise<{ id: string }> {
  const user = await requireUser();
  if (user.id === jobCard.createdById || user.id === jobCard.supervisorId) {
    return user;
  }
  if (await currentUserIsMasterAdmin()) {
    return user;
  }
  return refuse('workshop.close.request', 'requireJobCardCreatorOrSupervisor', 
    "Only this Job Card's creator or its assigned supervisor can request cancellation.",
  );
}

/**
 * A Job Card leaving with a balance (checkout, close): only for an
 * organisation customer on credit. Its invoice is issued if it is not yet
 * (as on completion), with the due date of the payment terms, and — when
 * `checkLimit` — the organisation's unpaid invoices, this one included, must
 * stay within its credit limit. Anyone else must pay in full (`refusal`).
 */
async function leaveOnCredit(jobCardId: string, balance: number, userId: string, o: { checkLimit: boolean; refusal: string }): Promise<{ balance: number; owedIncludingThis: number; limit: number | null; withinLimit: boolean }> {
  const standing = await creditStanding(jobCardId, balance);
  if (!standing.onCredit) throw new WorkshopActionError(o.refusal);
  if (o.checkLimit && !standing.withinLimit) {
    const naira = (n: number) => `₦${n.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    throw new WorkshopActionError(`This would take ${standing.companyName ?? 'the organisation'} to ${naira(standing.owedIncludingThis)} unpaid, over its credit limit of ${naira(standing.limit ?? 0)}. Record a payment first, or the Owner can close it over the limit.`);
  }
  const issued = await ensureInvoice(jobCardId, userId);
  if (!issued) throw new WorkshopActionError('The invoice could not be issued for this Job Card, so it cannot leave on credit — check that its estimate is approved and the work is finished.');
  await setInvoiceDueDate(issued.invoice.id, standing.paymentTermsDays ?? 0);
  if (issued.created) await sendInvoiceEmail(issued.invoice.id);
  return { balance, owedIncludingThis: standing.owedIncludingThis, limit: standing.limit, withinLimit: standing.withinLimit };
}

export async function getCancellationRequests(jobCardId: string) {
  await requireUser();
  await seeJobCard(jobCardId, 'getCancellationRequests');
  return prisma.cancellationRequest.findMany({
    where: { jobCardId },
    orderBy: { requestedAt: 'desc' },
    include: {
      requestedBy: { select: { fullName: true } },
      decidedBy: { select: { fullName: true } },
    },
  });
}

/** Logs the request and notifies the Owner. Status is unchanged. */
export async function requestJobCardCancellation(jobCardId: string, reason: string): Promise<void> {
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw new WorkshopActionError('A reason is required to request cancellation.');
  }
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: {
      status: true,
      branchId: true,
      jobNumber: true,
      createdById: true,
      supervisorId: true,
      customer: { select: { fullName: true } },
      department: { select: { name: true } },
    },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  if (jobCard.status === JobCardStatus.CANCELLED || jobCard.status === JobCardStatus.CLOSED || jobCard.status === JobCardStatus.CHECKED_OUT) {
    throw new WorkshopActionError('This Job Card is already cancelled, closed or checked out.');
  }
  const user = await requireJobCardCreatorOrSupervisor(jobCard);

  // Checked and created with the Job Card locked, so two people asking at
  // the same moment can't open two pending requests.
  await prisma.$transaction(async (tx) => {
    await lockExisting(tx, 'jobCard', [jobCardId]);
    const existingPending = await tx.cancellationRequest.findFirst({
      where: { jobCardId, status: 'PENDING' },
      select: { id: true },
    });
    if (existingPending) {
      throw new WorkshopActionError('A cancellation request is already pending for this Job Card.');
    }
    await tx.cancellationRequest.create({
      data: { jobCardId, reason: trimmedReason, requestedById: user.id },
    });
  });

  await writeAuditLog({
    userId: user.id,
    action: 'cancellation.requested',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: { reason: trimmedReason },
  });

  try {
    // Independent lookups for the email, run in parallel.
    const [requester, orgContext] = await Promise.all([prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }), getWorkshopOrgContext(jobCard.department?.name)]);
    const portalUrl = portalBaseUrl();
    const managers = await listEligibleManagersForBranch(jobCard.branchId);
    await whatsAppToStaff({
      to: managers.supervisors, key: 'staff_approval', related: { type: 'JobCard', id: jobCardId },
      values: { what: `a request to cancel Job Card ${jobCard.jobNumber}`, details: detailsLine([['Customer', jobCard.customer.fullName], ['Requested by', requester?.fullName], ['Reason', trimmedReason]]), link: `${portalUrl}/workshop/job-cards/${jobCardId}` },
    });
    for (const manager of managers.supervisors) {
      await sendEmail(
        manager.email,
        `Cancellation request needs your decision — Job Card ${jobCard.jobNumber}`,
        renderCancellationRequestedEmail({
          managerName: manager.fullName,
          jobNumber: jobCard.jobNumber,
          customerName: jobCard.customer.fullName,
          requestedByName: requester?.fullName ?? 'A team member',
          reason: trimmedReason,
          jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCardId}`,
          logoUrl: `${portalUrl}/brand/emblem.png`,
          companyName: orgContext.companyName,
          branchName: orgContext.branchName,
        }),
      );
    }
  } catch (err) {
    logFailure('Failed to send cancellation-requested emails', jobCardId, err);
  }
}

/** The Owner approves: the Job Card becomes CANCELLED and staff and the
 * customer are emailed. */
export async function approveCancellationRequest(requestId: string, decisionNotes?: string): Promise<void> {
  const request = await prisma.cancellationRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true,
      requestedById: true,
      status: true,
      reason: true,
      jobCardId: true,
      jobCard: {
        select: {
          branchId: true,
          jobNumber: true,
          createdById: true,
          supervisorId: true,
          assignedTechnicianId: true,
          customerId: true,
          customer: { select: { fullName: true, email: true } },
          vehicle: { select: { make: true, model: true, plateNumber: true } },
          department: { select: { name: true } },
        },
      },
    },
  });
  if (!request) {
    throw new WorkshopActionError('Cancellation request not found.');
  }
  if (request.status !== 'PENDING') {
    throw new WorkshopActionError('This cancellation request has already been decided.');
  }
  // Re-checked at decision time: a Job Card closed or checked out since the
  // request was raised can't be cancelled.
  const current = await prisma.jobCard.findUnique({ where: { id: request.jobCardId }, select: { status: true } });
  if (current?.status === JobCardStatus.CLOSED || current?.status === JobCardStatus.CHECKED_OUT) {
    throw new WorkshopActionError('This Job Card has since been closed or checked out, so it can no longer be cancelled — decline this request.');
  }
  const user = await requireEligibleManager(request.jobCard.branchId, 'workshop.close.approve');
  // Segregation of duties: whoever asked for this cannot also approve it.
  if (request.requestedById === user.id && !(await currentUserIsMasterAdmin())) {
    throw new WorkshopActionError('You asked for this — another Owner decides it.');
  }

  // All-or-nothing, and each step only from the state it was decided on: a
  // close approved at the same moment, or a second click, stops this with
  // nothing changed. A Job Card can never end up both closed and cancelled.
  let withdrawn: Awaited<ReturnType<typeof withdrawOpenSourcing>> | undefined;
  await prisma.$transaction(async (tx) => {
    // Lock the Job Card first so a concurrent close and cancellation queue on
    // it instead of deadlocking on each other's request rows.
    await lockExisting(tx, 'jobCard', [request.jobCardId]);
    claimed(await tx.cancellationRequest.updateMany({
      where: { id: requestId, status: 'PENDING' },
      data: {
        status: 'APPROVED',
        decidedById: user.id,
        decidedAt: new Date(),
        decisionNotes: decisionNotes?.trim() || null,
      },
    }), 'This cancellation request was just decided by someone else — refresh the page.');
    claimed(await tx.jobCard.updateMany({
      where: { id: request.jobCardId, status: { notIn: [JobCardStatus.CANCELLED, JobCardStatus.CLOSED, JobCardStatus.CHECKED_OUT] } },
      data: { status: JobCardStatus.CANCELLED },
    }), 'This Job Card was just closed or checked out, so it can no longer be cancelled — refresh the page.');
    // A pending close request can no longer happen; resolve it so it doesn't
    // stay in the Owner' notifications.
    await tx.closeRequest.updateMany({
      where: { jobCardId: request.jobCardId, status: 'PENDING' },
      data: { status: 'DECLINED', decidedById: user.id, decidedAt: new Date(), decisionNotes: 'Superseded — the Job Card was cancelled.' },
    });
    // Withdraw parts requests and outside purchases still open for it, and
    // return reserved stock to the shelf.
    withdrawn = await withdrawOpenSourcing(tx, { jobCardId: request.jobCardId }, user.id, 'Withdrawn automatically — the Job Card was cancelled.');
  });

  await writeAuditLog({
    userId: user.id,
    action: 'cancellation.approved',
    entityType: 'JobCard',
    entityId: request.jobCardId,
    metadata: { withdrawn: withdrawn && withdrawn.slips.length ? withdrawn : undefined, reason: request.reason, notes: decisionNotes?.trim() || undefined },
  });

  try {
    // Independent lookups for the email, run in parallel.
    const [approver, orgContext] = await Promise.all([prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }), getWorkshopOrgContext(request.jobCard.department?.name)]);
    const portalUrl = portalBaseUrl();

    const recipientIds = new Set<string>();
    if (request.jobCard.createdById) recipientIds.add(request.jobCard.createdById);
    if (request.jobCard.supervisorId) recipientIds.add(request.jobCard.supervisorId);
    if (request.jobCard.assignedTechnicianId) recipientIds.add(request.jobCard.assignedTechnicianId);
    const managers = await listEligibleManagersForBranch(request.jobCard.branchId);
    for (const m of managers.supervisors) recipientIds.add(m.id);

    const recipients = await prisma.user.findMany({
      where: { id: { in: Array.from(recipientIds) } },
      select: { id: true, fullName: true, email: true },
    });

    for (const recipient of recipients) {
      await sendEmail(
        recipient.email,
        `Job Card ${request.jobCard.jobNumber} cancelled`,
        renderJobCardCancelledStaffEmail({
          recipientName: recipient.fullName,
          jobNumber: request.jobCard.jobNumber,
          customerName: request.jobCard.customer.fullName,
          approvedByName: approver?.fullName ?? 'The Owner',
          reason: request.reason,
          jobCardUrl: `${portalUrl}/workshop/job-cards/${request.jobCardId}`,
          logoUrl: `${portalUrl}/brand/emblem.png`,
          companyName: orgContext.companyName,
          branchName: orgContext.branchName,
          departmentName: orgContext.departmentName,
        }),
      );
    }
  } catch (err) {
    logFailure('Failed to send staff cancellation-broadcast emails', request.jobCardId, err);
  }

  try {
    const orgContext = await getWorkshopOrgContext(request.jobCard.department?.name);
    const websiteUrl = websiteBaseUrl();
    await whatsAppToCustomer({ customerId: request.jobCard.customerId, key: 'job_cancelled', related: { type: 'JobCard', id: request.jobCardId }, values: { record: jobRecord(request.jobCard.jobNumber), vehicle: vehicleText(request.jobCard.vehicle) } });
    await sendEmail(
      request.jobCard.customer.email,
      `Your Job Card ${request.jobCard.jobNumber} has been cancelled`,
      renderCustomerJobCardCancelledEmail({
        customerName: request.jobCard.customer.fullName,
        jobNumber: request.jobCard.jobNumber,
        vehicleDescription: [request.jobCard.vehicle.make, request.jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle',
        dashboardUrl: `${customerLinks(websiteUrl).jobCard(request.jobCardId)}`,
        logoUrl: `${websiteUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send customer cancellation email', request.jobCardId, err);
  }
}

/**
 * Operations-only edition: with no payment to check, closing a finished job
 * needs no Owner decision. Front Desk (or the Owner) closes it straight from
 * Ready for Collection. The close is still recorded as an approved close
 * request, so the history and reports read the same as an Owner's close.
 */
export async function closeJobCardDirectly(jobCardId: string, notes?: string): Promise<void> {
  await closeAtDesk(jobCardId, notes, true);
}

/**
 * The close itself. When the vehicle is collected in the same step (the job
 * flow's "Collected and closed"), the customer is not told separately that it
 * is closed: the one "collected, thank you" email says so.
 */
async function closeAtDesk(jobCardId: string, notes: string | undefined, tellCustomer: boolean): Promise<void> {
  if (financeOn()) {
    throw new WorkshopActionError('Closing at the desk is only for the operations edition — request the close instead.');
  }
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: {
      status: true,
      branchId: true,
      jobNumber: true,
      createdById: true,
      supervisorId: true,
      assignedTechnicianId: true,
      customerId: true,
      customer: { select: { fullName: true, email: true } },
      vehicle: { select: { make: true, model: true, plateNumber: true } },
      department: { select: { name: true } },
    },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  const master = await currentUserIsMasterAdmin();
  if (!master && !(await coverLabelFor(jobCard.branchId))) {
    await refuse('workshop.job_card.create', 'closeJobCardDirectly', 'Only Front Desk or the Owner can close a Job Card at the desk.');
  }
  if (jobCard.status !== JobCardStatus.READY_FOR_COLLECTION) {
    throw new WorkshopActionError('A Job Card can only be closed once it is Ready for Collection. To stop it before then, request a cancellation instead.');
  }
  const user = await requireUser();
  const now = new Date();
  const note = notes?.trim() || null;

  let withdrawn: Awaited<ReturnType<typeof withdrawOpenSourcing>> | undefined;
  await prisma.$transaction(async (tx) => {
    await lockExisting(tx, 'jobCard', [jobCardId]);
    claimed(await tx.jobCard.updateMany({
      where: { id: jobCardId, status: JobCardStatus.READY_FOR_COLLECTION },
      data: { status: JobCardStatus.CLOSED, closedAt: now },
    }), 'This Job Card is no longer Ready for Collection (it was just changed) — refresh the page.');
    // A close already asked for is settled by this one; otherwise one is recorded.
    const pending = await tx.closeRequest.updateMany({
      where: { jobCardId, status: 'PENDING' },
      data: { status: 'APPROVED', decidedById: user.id, decidedAt: now, decisionNotes: note ?? 'Closed at the desk.' },
    });
    if (pending.count === 0) {
      await tx.closeRequest.create({
        data: { jobCardId, requestedById: user.id, status: 'APPROVED', decidedById: user.id, decidedAt: now, decisionNotes: note ?? 'Closed at the desk.' },
      });
    }
    await tx.cancellationRequest.updateMany({
      where: { jobCardId, status: 'PENDING' },
      data: { status: 'DECLINED', decidedById: user.id, decidedAt: now, decisionNotes: 'Superseded — the Job Card was closed.' },
    });
    withdrawn = await withdrawOpenSourcing(tx, { jobCardId }, user.id, 'Withdrawn automatically — the Job Card was closed.');
  });

  await writeAuditLog({
    userId: user.id,
    action: 'job_card.status_updated',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: { withdrawn: withdrawn && withdrawn.slips.length ? withdrawn : undefined, from: 'READY_FOR_COLLECTION', to: 'CLOSED', closedAtDesk: true, notes: note ?? undefined },
  });

  await notifyJobCardClosed(jobCardId, jobCard, user.id, { customer: tellCustomer });
}

/** The Owner declines. Status is untouched; only the requester is notified. */
export async function declineCancellationRequest(requestId: string, decisionNotes?: string): Promise<void> {
  const request = await prisma.cancellationRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true,
      status: true,
      requestedById: true,
      jobCardId: true,
      jobCard: {
        select: {
          branchId: true,
          jobNumber: true,
          customer: { select: { fullName: true } },
          department: { select: { name: true } },
        },
      },
    },
  });
  if (!request) {
    throw new WorkshopActionError('Cancellation request not found.');
  }
  if (request.status !== 'PENDING') {
    throw new WorkshopActionError('This cancellation request has already been decided.');
  }
  const user = await requireEligibleManager(request.jobCard.branchId, 'workshop.close.approve');

  claimed(await prisma.cancellationRequest.updateMany({
    where: { id: requestId, status: 'PENDING' },
    data: {
      status: 'DECLINED',
      decidedById: user.id,
      decidedAt: new Date(),
      decisionNotes: decisionNotes?.trim() || null,
    },
  }), 'This cancellation request was just decided by someone else — refresh the page.');

  await writeAuditLog({
    userId: user.id,
    action: 'cancellation.declined',
    entityType: 'JobCard',
    entityId: request.jobCardId,
    metadata: { notes: decisionNotes?.trim() || undefined },
  });

  try {
    const [decliner, requester] = await Promise.all([
      prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }),
      prisma.user.findUnique({ where: { id: request.requestedById }, select: { fullName: true, email: true } }),
    ]);
    if (!requester) return;
    const orgContext = await getWorkshopOrgContext(request.jobCard.department?.name);
    const portalUrl = portalBaseUrl();
    await whatsAppToStaff({
      to: [{ id: request.requestedById }], key: 'staff_update', related: { type: 'JobCard', id: request.jobCardId },
      values: { what: `Your request to cancel Job Card ${request.jobCard.jobNumber} was declined`, details: detailsLine([['Customer', request.jobCard.customer.fullName], ['By', decliner?.fullName ?? 'The Owner'], ['Note', decisionNotes?.trim()]]), link: `${portalUrl}/workshop/job-cards/${request.jobCardId}` },
    });
    await sendEmail(
      requester.email,
      `Cancellation request declined — Job Card ${request.jobCard.jobNumber}`,
      renderCancellationDeclinedEmail({
        recipientName: requester.fullName,
        jobNumber: request.jobCard.jobNumber,
        customerName: request.jobCard.customer.fullName,
        declinedByName: decliner?.fullName ?? 'The Owner',
        decisionNotes,
        jobCardUrl: `${portalUrl}/workshop/job-cards/${request.jobCardId}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send cancellation-declined email', request.jobCardId, err);
  }
}

export async function getCloseRequests(jobCardId: string) {
  await requireUser();
  await seeJobCard(jobCardId, 'getCloseRequests');
  return prisma.closeRequest.findMany({
    where: { jobCardId },
    orderBy: { requestedAt: 'desc' },
    include: {
      requestedBy: { select: { fullName: true } },
      decidedBy: { select: { fullName: true } },
    },
  });
}

/** Logs a close request and notifies the Owner. Status is
 * unchanged until the Owner approves. */
export async function requestJobCardClose(jobCardId: string): Promise<void> {
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: {
      status: true,
      branchId: true,
      jobNumber: true,
      createdById: true,
      supervisorId: true,
      customer: { select: { fullName: true } },
      department: { select: { name: true } },
      estimate: { select: ESTIMATE_TOTALS_SELECT },
      ...JOB_CARD_BILLING_SELECT,
      payments: { select: { amount: true } },
      creditNotes: { where: { status: 'APPROVED' }, select: { amount: true } },
    },
  });
  if (!jobCard) {
    throw new WorkshopActionError('Job Card not found.');
  }
  if (jobCard.status === JobCardStatus.CANCELLED || jobCard.status === JobCardStatus.CLOSED || jobCard.status === JobCardStatus.CHECKED_OUT) {
    throw new WorkshopActionError('This Job Card is already cancelled, closed, or checked out.');
  }
  // Close means the work is finished and handed over, so only from Ready for
  // Collection. A Job Card abandoned earlier is cancelled, not closed.
  if (jobCard.status !== JobCardStatus.READY_FOR_COLLECTION) {
    throw new WorkshopActionError('A close can only be requested once this Job Card is Ready for Collection. To stop a Job Card before then, request a cancellation instead.');
  }
  const user = await requireJobCardCreatorOrSupervisor(jobCard);
  // Same full-payment rule as checkout, checked now so a request that could
  // never be approved isn't sent to the Owner. An organisation on credit:
  // its invoice is issued now, and the Owner deciding sees whether it fits
  // the credit limit (only the Owner can close over it).
  const totalEstimate = jobCardTotals(jobCard.estimate, billingOf(jobCard)).total;
  const totalPaid = jobCard.payments.reduce((sum: number, p: { amount: unknown }) => sum + Number(p.amount), 0) + credited(jobCard.creditNotes);
  // Operations-only edition: payment is QuickBooks' business; closing never waits for it.
  if (financeOn() && !paidInFull(totalPaid, totalEstimate)) {
    await leaveOnCredit(jobCardId, balanceDue(totalEstimate, totalPaid), user.id, {
      checkLimit: false,
      refusal: 'Payment must be completed in full before a close can be requested.',
    });
  }

  // Checked and created with the Job Card locked: never two pending closes.
  await prisma.$transaction(async (tx) => {
    await lockExisting(tx, 'jobCard', [jobCardId]);
    const existingPending = await tx.closeRequest.findFirst({
      where: { jobCardId, status: 'PENDING' },
      select: { id: true },
    });
    if (existingPending) {
      throw new WorkshopActionError('A close request is already pending for this Job Card.');
    }
    await tx.closeRequest.create({
      data: { jobCardId, requestedById: user.id },
    });
  });

  await writeAuditLog({
    userId: user.id,
    action: 'close.requested',
    entityType: 'JobCard',
    entityId: jobCardId,
  });

  try {
    // Independent lookups for the email, run in parallel.
    const [requester, orgContext] = await Promise.all([prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }), getWorkshopOrgContext(jobCard.department?.name)]);
    const portalUrl = portalBaseUrl();
    const managers = await listEligibleManagersForBranch(jobCard.branchId);
    await whatsAppToStaff({
      to: managers.supervisors, key: 'staff_approval', related: { type: 'JobCard', id: jobCardId },
      values: { what: `a request to close Job Card ${jobCard.jobNumber}`, details: detailsLine([['Customer', jobCard.customer.fullName], ['Requested by', requester?.fullName]]), link: `${portalUrl}/workshop/job-cards/${jobCardId}` },
    });
    for (const manager of managers.supervisors) {
      await sendEmail(
        manager.email,
        `Close request needs your decision — Job Card ${jobCard.jobNumber}`,
        renderCloseRequestedEmail({
          managerName: manager.fullName,
          jobNumber: jobCard.jobNumber,
          customerName: jobCard.customer.fullName,
          requestedByName: requester?.fullName ?? 'A team member',
          jobCardUrl: `${portalUrl}/workshop/job-cards/${jobCardId}`,
          logoUrl: `${portalUrl}/brand/emblem.png`,
          companyName: orgContext.companyName,
          branchName: orgContext.branchName,
        }),
      );
    }
  } catch (err) {
    logFailure('Failed to send close-requested emails', jobCardId, err);
  }
}

/** The Owner approves: the Job Card becomes CLOSED (set here, since
 * updateJobCardStatus refuses CLOSED) and staff and the customer are emailed. */
export async function approveCloseRequest(requestId: string, decisionNotes?: string, overCreditLimit = false): Promise<void> {
  // Catalogue check first (who may attempt this); branch eligibility and
  // workflow state are checked below.
  await authorize('workshop.close.approve', undefined, 'approveCloseRequest');
  const request = await prisma.closeRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true,
      requestedById: true,
      status: true,
      jobCardId: true,
      jobCard: {
        select: {
          status: true,
          branchId: true,
          jobNumber: true,
          createdById: true,
          supervisorId: true,
          assignedTechnicianId: true,
          customerId: true,
          customer: { select: { fullName: true, email: true } },
          vehicle: { select: { make: true, model: true, plateNumber: true } },
          department: { select: { name: true } },
        },
      },
    },
  });
  if (!request) {
    throw new WorkshopActionError('Close request not found.');
  }
  if (request.status !== 'PENDING') {
    throw new WorkshopActionError('This close request has already been decided.');
  }
  // Re-checked at decision time: the Job Card may have gone back for rework.
  if (request.jobCard.status !== JobCardStatus.READY_FOR_COLLECTION) {
    throw new WorkshopActionError('This Job Card is no longer Ready for Collection, so it cannot be closed — decline this request.');
  }
  const user = await requireEligibleManager(request.jobCard.branchId, 'workshop.close.approve');
  // Segregation of duties: whoever asked for this cannot also approve it.
  if (request.requestedById === user.id && !(await currentUserIsMasterAdmin())) {
    throw new WorkshopActionError('You asked for this — another Owner decides it.');
  }
  // Money is checked again at the decision: paid in full, or an organisation
  // on credit (invoiced). Over its credit limit only the Owner's explicit
  // tick closes it, and that is recorded.
  const money = await prisma.jobCard.findUnique({ where: { id: request.jobCardId }, select: { estimate: { select: ESTIMATE_TOTALS_SELECT }, ...JOB_CARD_BILLING_SELECT, payments: { select: { amount: true } }, creditNotes: { where: { status: 'APPROVED' }, select: { amount: true } } } });
  const owedTotal = money ? jobCardTotals(money.estimate, billingOf(money)).total : 0;
  const owedPaid = (money?.payments ?? []).reduce((sum: number, p: { amount: unknown }) => sum + Number(p.amount), 0) + credited(money?.creditNotes ?? []);
  // Operations-only edition: closing never waits for a payment (finance is in QuickBooks).
  const credit = !financeOn() || paidInFull(owedPaid, owedTotal)
    ? null
    : await leaveOnCredit(request.jobCardId, balanceDue(owedTotal, owedPaid), user.id, {
        checkLimit: !overCreditLimit,
        refusal: 'Payment must be completed in full before this Job Card can be closed — decline this request until the balance is paid.',
      });

  // Same all-or-nothing, compare-and-set shape as approving a cancellation.
  let withdrawn: Awaited<ReturnType<typeof withdrawOpenSourcing>> | undefined;
  await prisma.$transaction(async (tx) => {
    // Lock the Job Card first so a concurrent close and cancellation queue on
    // it instead of deadlocking on each other's request rows.
    await lockExisting(tx, 'jobCard', [request.jobCardId]);
    claimed(await tx.closeRequest.updateMany({
      where: { id: requestId, status: 'PENDING' },
      data: {
        status: 'APPROVED',
        decidedById: user.id,
        decidedAt: new Date(),
        decisionNotes: decisionNotes?.trim() || null,
      },
    }), 'This close request was just decided by someone else — refresh the page.');
    claimed(await tx.jobCard.updateMany({
      where: { id: request.jobCardId, status: JobCardStatus.READY_FOR_COLLECTION },
      data: { status: JobCardStatus.CLOSED, closedAt: new Date() },
    }), 'This Job Card is no longer Ready for Collection (it was just changed) — refresh the page.');
    // A pending cancellation can no longer happen; resolve it.
    await tx.cancellationRequest.updateMany({
      where: { jobCardId: request.jobCardId, status: 'PENDING' },
      data: { status: 'DECLINED', decidedById: user.id, decidedAt: new Date(), decisionNotes: 'Superseded — the Job Card was closed.' },
    });
    // Withdraw parts requests and outside purchases still open for it, and
    // return reserved stock to the shelf.
    withdrawn = await withdrawOpenSourcing(tx, { jobCardId: request.jobCardId }, user.id, 'Withdrawn automatically — the Job Card was closed.');
  });

  await writeAuditLog({
    userId: user.id,
    action: 'job_card.status_updated',
    entityType: 'JobCard',
    entityId: request.jobCardId,
    metadata: { withdrawn: withdrawn && withdrawn.slips.length ? withdrawn : undefined, from: 'READY_FOR_COLLECTION', to: 'CLOSED', notes: decisionNotes?.trim() || undefined, ...(credit ? { onCredit: { balance: credit.balance, owedIncludingThis: credit.owedIncludingThis, limit: credit.limit } } : {}) },
  });
  if (credit && !credit.withinLimit) {
    await writeAuditLog({ userId: user.id, action: 'credit.closed_over_limit', entityType: 'JobCard', entityId: request.jobCardId, metadata: { owedIncludingThis: credit.owedIncludingThis, limit: credit.limit, notes: decisionNotes?.trim() || undefined } });
  }

  await notifyJobCardClosed(request.jobCardId, request.jobCard, user.id);
}

type ClosedJobCard = {
  branchId: string;
  jobNumber: string;
  createdById: string;
  supervisorId: string | null;
  assignedTechnicianId: string | null;
  customerId: string;
  customer: { fullName: string; email: string | null };
  vehicle: { make: string | null; model: string | null; plateNumber: string | null };
  department: { name: string } | null;
};

/** The customer and the staff on the job hear that it is closed. Never throws. */
async function notifyJobCardClosed(jobCardId: string, jobCard: ClosedJobCard, approverId: string, opts: { customer: boolean } = { customer: true }): Promise<void> {
  const request = { jobCardId, jobCard };
  const user = { id: approverId };
  try {
    // Independent lookups for the email, run in parallel.
    const [approver, orgContext] = await Promise.all([prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }), getWorkshopOrgContext(request.jobCard.department?.name)]);
    const websiteUrl = websiteBaseUrl();
    const portalUrl = portalBaseUrl();
    const vehicleDescription = [request.jobCard.vehicle.make, request.jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle';

    if (opts.customer) await whatsAppToCustomer({ customerId: request.jobCard.customerId, key: 'job_closed', related: { type: 'JobCard', id: request.jobCardId }, values: { record: jobRecord(request.jobCard.jobNumber), vehicle: vehicleText(request.jobCard.vehicle), link: `${websiteUrl}/customer-portal/dashboard` } });
    if (opts.customer) await sendEmail(
      request.jobCard.customer.email,
      `Your Job Card ${request.jobCard.jobNumber} is closed`,
      renderCustomerJobCardClosedEmail({
        customerName: request.jobCard.customer.fullName,
        jobNumber: request.jobCard.jobNumber,
        vehicleDescription,
        dashboardUrl: `${websiteUrl}/customer-portal/dashboard`,
        logoUrl: `${websiteUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
      }),
    );

    const recipientIds = new Set<string>();
    if (request.jobCard.createdById) recipientIds.add(request.jobCard.createdById);
    if (request.jobCard.supervisorId) recipientIds.add(request.jobCard.supervisorId);
    if (request.jobCard.assignedTechnicianId) recipientIds.add(request.jobCard.assignedTechnicianId);
    const managers = await listEligibleManagersForBranch(request.jobCard.branchId);
    for (const m of managers.supervisors) recipientIds.add(m.id);

    const staffRecipients = await prisma.user.findMany({
      where: { id: { in: Array.from(recipientIds) } },
      select: { id: true, fullName: true, email: true },
    });

    for (const recipient of staffRecipients) {
      await sendEmail(
        recipient.email,
        `Job Card ${request.jobCard.jobNumber} closed`,
        renderJobCardClosedStaffEmail({
          recipientName: recipient.fullName,
          jobNumber: request.jobCard.jobNumber,
          customerName: request.jobCard.customer.fullName,
          closedByName: approver?.fullName ?? 'The Owner',
          jobCardUrl: `${portalUrl}/workshop/job-cards/${request.jobCardId}`,
          logoUrl: `${portalUrl}/brand/emblem.png`,
          companyName: orgContext.companyName,
          branchName: orgContext.branchName,
          departmentName: orgContext.departmentName,
        }),
      );
    }
  } catch (err) {
    logFailure('Failed to send close-approval emails', request.jobCardId, err);
  }
}

/** The Owner declines. Status is untouched; only the requester is notified. */
export async function declineCloseRequest(requestId: string, decisionNotes?: string): Promise<void> {
  const request = await prisma.closeRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true,
      status: true,
      requestedById: true,
      jobCardId: true,
      jobCard: {
        select: {
          branchId: true,
          jobNumber: true,
          customer: { select: { fullName: true } },
          department: { select: { name: true } },
        },
      },
    },
  });
  if (!request) {
    throw new WorkshopActionError('Close request not found.');
  }
  if (request.status !== 'PENDING') {
    throw new WorkshopActionError('This close request has already been decided.');
  }
  const user = await requireEligibleManager(request.jobCard.branchId, 'workshop.close.approve');

  claimed(await prisma.closeRequest.updateMany({
    where: { id: requestId, status: 'PENDING' },
    data: {
      status: 'DECLINED',
      decidedById: user.id,
      decidedAt: new Date(),
      decisionNotes: decisionNotes?.trim() || null,
    },
  }), 'This close request was just decided by someone else — refresh the page.');

  await writeAuditLog({
    userId: user.id,
    action: 'close.declined',
    entityType: 'JobCard',
    entityId: request.jobCardId,
    metadata: { notes: decisionNotes?.trim() || undefined },
  });

  try {
    const [decliner, requester] = await Promise.all([
      prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }),
      prisma.user.findUnique({ where: { id: request.requestedById }, select: { fullName: true, email: true } }),
    ]);
    if (!requester) return;
    const orgContext = await getWorkshopOrgContext(request.jobCard.department?.name);
    const portalUrl = portalBaseUrl();
    await whatsAppToStaff({
      to: [{ id: request.requestedById }], key: 'staff_update', related: { type: 'JobCard', id: request.jobCardId },
      values: { what: `Your request to close Job Card ${request.jobCard.jobNumber} was declined`, details: detailsLine([['Customer', request.jobCard.customer.fullName], ['By', decliner?.fullName ?? 'The Owner'], ['Note', decisionNotes?.trim()]]), link: `${portalUrl}/workshop/job-cards/${request.jobCardId}` },
    });
    await sendEmail(
      requester.email,
      `Close request declined — Job Card ${request.jobCard.jobNumber}`,
      renderCloseRequestDeclinedEmail({
        recipientName: requester.fullName,
        jobNumber: request.jobCard.jobNumber,
        customerName: request.jobCard.customer.fullName,
        declinedByName: decliner?.fullName ?? 'The Owner',
        decisionNotes,
        jobCardUrl: `${portalUrl}/workshop/job-cards/${request.jobCardId}`,
        logoUrl: `${portalUrl}/brand/emblem.png`,
        companyName: orgContext.companyName,
        branchName: orgContext.branchName,
      }),
    );
  } catch (err) {
    logFailure('Failed to send close-declined email', request.jobCardId, err);
  }
}

// ---------------------------------------------------------------------------
// WORKSHOP CUSTODY: vehicles on site and not checked out, grouped for the
// "Vehicles In Custody" dashboard, plus the approval-deadline and
// collection reminders.
// ---------------------------------------------------------------------------

export type WorkshopCustodyEntry = {
  id: string;
  vehicleId: string;
  vehicleType: string | null;
  jobNumber: string;
  /** Opened as a routine service (shown with a Service badge). */
  isService?: boolean;
  /** What the visit is for (lib/workshop/job-types.ts), shown as a badge. */
  jobType?: string;
  customerId?: string;
  customerName: string;
  vehicleDescription: string;
  status: string;
  /** Working days since the category's anchor: customer notified (awaiting
   * approval), cancellation approved (cancelled), or moved to Ready for
   * Collection. Always 0 for In Service. */
  daysElapsed: number;
  /** Grace period in working days; set for the three action-required categories only. */
  totalGraceWorkingDays?: number;
  /** max(0, totalGraceWorkingDays - daysElapsed). */
  daysRemaining?: number;
  /** Reminders sent so far, counted from the audit trail. */
  remindersSent?: number;
  /** Staged reminder state (lib/custody-reminders): next number, whether it
   * can be sent now or from when, and who sent the last one. */
  reminder?: { sent: number; nextNumber: number; dueNow: boolean; dueFrom: string; lastSentByName: string | null; lastSentAt: string | null };
  /** ISO date the category's clock started (notified / cancelled / ready). */
  anchorAt?: string;
  /** ISO date the deadline falls on (all three action-required categories). */
  dueDate?: string;
  isOverdue: boolean;
  /** Set on an awaiting-approval entry with a cancellation request pending,
   * so the Owner can approve or decline it from the dashboard. */
  pendingCancellationRequest?: { id: string; reason: string; requestedByName: string };
  /** The customer's phones and the vehicle, for the WhatsApp message beside each emailed reminder. */
  whatsApp?: { phone: string | null; altPhone: string | null; organisation: boolean; plateNumber: string | null; make: string | null; model: string | null };
};

const CUSTODY_REMINDER_ACTIONS = ['approval.reminder_sent', 'collection.overdue_notice_sent', 'collection.ready_reminder_sent'] as const;

/** Data for the "Vehicles In Custody" dashboard: awaiting customer
 * approval, cancelled but not collected, and ready but not collected (each
 * with a deadline, days remaining and reminder count), plus In Service for
 * everything else still being worked on. */
export async function getWorkshopCustodySummary(search?: string): Promise<{
  total: number;
  awaitingApproval: WorkshopCustodyEntry[];
  cancelledPendingCollection: WorkshopCustodyEntry[];
  readyForCollection: WorkshopCustodyEntry[];
  inService: WorkshopCustodyEntry[];
}> {
  await requireUser();
  const trimmedSearch = search?.trim();
  const jobCards = await prisma.jobCard.findMany({
    where: {
      // Only CHECKED_OUT means the vehicle has left. CLOSED is an administrative
      // sign-off and the vehicle may still be in the yard.
      status: { not: JobCardStatus.CHECKED_OUT },
      ...(await jobCardReach()),
      ...(trimmedSearch
        ? {
            OR: [
              { jobNumber: { contains: trimmedSearch, mode: 'insensitive' } },
              { customer: { fullName: { contains: trimmedSearch, mode: 'insensitive' } } },
              { vehicle: { plateNumber: { contains: trimmedSearch, mode: 'insensitive' } } },
              { vehicle: { chassisNumber: { contains: trimmedSearch, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      jobNumber: true,
      isService: true,
      jobType: true,
      status: true,
      readyForCollectionAt: true,
      customer: { select: { id: true, fullName: true, phone: true, altPhone: true, customerType: true } },
      vehicle: { select: { id: true, make: true, model: true, plateNumber: true, vehicleType: true } },
      estimate: { select: { customerNotifiedAt: true } },
      // All requests: gives both the latest approval (cancelled entries) and any
      // pending request (awaiting-approval entries) from one query.
      cancellationRequests: {
        orderBy: { requestedAt: 'desc' },
        select: {
          id: true,
          status: true,
          reason: true,
          decidedAt: true,
          requestedBy: { select: { fullName: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const now = new Date();
  const awaitingApproval: WorkshopCustodyEntry[] = [];
  const cancelledPendingCollection: WorkshopCustodyEntry[] = [];
  const readyForCollection: WorkshopCustodyEntry[] = [];
  const inService: WorkshopCustodyEntry[] = [];

  for (const jc of jobCards as Array<{
    id: string;
    jobNumber: string;
    isService: boolean;
    jobType: string;
    status: string;
    readyForCollectionAt: Date | null;
    customer: { id: string; fullName: string; phone: string | null; altPhone: string | null; customerType: string };
    vehicle: { id: string; make: string | null; model: string | null; plateNumber: string | null; vehicleType: string | null };
    estimate: { customerNotifiedAt: Date | null } | null;
    cancellationRequests: { id: string; status: string; reason: string; decidedAt: Date | null; requestedBy: { fullName: string } }[];
  }>) {
    const vehicleDescription = [jc.vehicle.make, jc.vehicle.model].filter(Boolean).join(' ') || 'Vehicle';
    const base = {
      id: jc.id,
      vehicleId: jc.vehicle.id,
      vehicleType: jc.vehicle.vehicleType ?? null,
      jobNumber: jc.jobNumber,
      isService: jc.isService,
      jobType: jc.jobType,
      customerId: jc.customer.id,
      customerName: jc.customer.fullName,
      vehicleDescription,
      status: jc.status,
      // For "Send on WhatsApp" beside the emailed reminders (no usable phone, no button).
      whatsApp: { phone: jc.customer.phone, altPhone: jc.customer.altPhone, organisation: String(jc.customer.customerType) === 'ORGANIZATION', plateNumber: jc.vehicle.plateNumber, make: jc.vehicle.make, model: jc.vehicle.model },
    };

    if (jc.status === JobCardStatus.AWAITING_CUSTOMER_APPROVAL && jc.estimate?.customerNotifiedAt) {
      const anchor = jc.estimate.customerNotifiedAt;
      const daysElapsed = workingDaysBetween(anchor, now);
      const dueDate = addWorkingDays(anchor, APPROVAL_DEADLINE_WORKING_DAYS);
      const pending = jc.cancellationRequests.find((r) => r.status === 'PENDING');
      awaitingApproval.push({
        anchorAt: anchor ? new Date(anchor).toISOString() : undefined,
        ...base,
        daysElapsed,
        totalGraceWorkingDays: APPROVAL_DEADLINE_WORKING_DAYS,
        daysRemaining: Math.max(0, APPROVAL_DEADLINE_WORKING_DAYS - daysElapsed),
        dueDate: dueDate.toISOString(),
        isOverdue: daysElapsed >= APPROVAL_DEADLINE_WORKING_DAYS,
        pendingCancellationRequest: pending ? { id: pending.id, reason: pending.reason, requestedByName: pending.requestedBy.fullName } : undefined,
      });
    } else if (jc.status === JobCardStatus.CANCELLED) {
      const approved = jc.cancellationRequests.find((r) => r.status === 'APPROVED');
      const anchor = approved?.decidedAt;
      const daysElapsed = anchor ? workingDaysBetween(anchor, now) : 0;
      const dueDate = anchor ? addWorkingDays(anchor, CANCELLED_COLLECTION_GRACE_WORKING_DAYS) : undefined;
      cancelledPendingCollection.push({
        anchorAt: anchor ? new Date(anchor).toISOString() : undefined,
        ...base,
        daysElapsed,
        totalGraceWorkingDays: CANCELLED_COLLECTION_GRACE_WORKING_DAYS,
        daysRemaining: Math.max(0, CANCELLED_COLLECTION_GRACE_WORKING_DAYS - daysElapsed),
        dueDate: dueDate?.toISOString(),
        isOverdue: daysElapsed >= CANCELLED_COLLECTION_GRACE_WORKING_DAYS,
      });
    } else if (jc.status === JobCardStatus.READY_FOR_COLLECTION && jc.readyForCollectionAt) {
      const anchor = jc.readyForCollectionAt;
      const daysElapsed = workingDaysBetween(anchor, now);
      const dueDate = addWorkingDays(anchor, READY_FOR_COLLECTION_GRACE_WORKING_DAYS);
      readyForCollection.push({
        anchorAt: anchor ? new Date(anchor).toISOString() : undefined,
        ...base,
        daysElapsed,
        totalGraceWorkingDays: READY_FOR_COLLECTION_GRACE_WORKING_DAYS,
        daysRemaining: Math.max(0, READY_FOR_COLLECTION_GRACE_WORKING_DAYS - daysElapsed),
        dueDate: dueDate.toISOString(),
        isOverdue: daysElapsed >= READY_FOR_COLLECTION_GRACE_WORKING_DAYS,
      });
    } else {
      inService.push({ ...base, daysElapsed: 0, isOverdue: false });
    }
  }

  // One batched query for every action-required entry's reminder history.
  const actionRequiredIds = [...awaitingApproval, ...cancelledPendingCollection, ...readyForCollection].map((e) => e.id);
  if (actionRequiredIds.length > 0) {
    // Every reminder sent (with who and when); the audit trail is the source of
    // truth for the reminder state.
    const sentLog = await prisma.auditLog.findMany({
      where: { entityId: { in: actionRequiredIds }, action: { in: [...CUSTODY_REMINDER_ACTIONS] } },
      orderBy: { createdAt: 'asc' },
      select: { entityId: true, action: true, createdAt: true, userId: true },
    });
    const senderIds = [...new Set(sentLog.map((l: { userId: string | null }) => l.userId).filter((id: string | null): id is string => Boolean(id)))];
    const senders = senderIds.length ? await prisma.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, fullName: true } }) : [];
    const senderName = new Map(senders.map((u: { id: string; fullName: string }) => [u.id, u.fullName]));
    const stage = (entries: WorkshopCustodyEntry[], kind: CustodyReminderKind, action: string) => {
      for (const entry of entries) {
        if (!entry.anchorAt) continue;
        const mine = sentLog.filter((l: { entityId: string | null; action: string }) => l.entityId === entry.id && l.action === action);
        const state = custodyReminderState(kind, new Date(entry.anchorAt), mine.map((l: { createdAt: Date }) => l.createdAt), now);
        const last = mine[mine.length - 1];
        entry.reminder = {
          sent: state.sent,
          nextNumber: state.nextNumber,
          dueNow: state.dueNow,
          dueFrom: state.dueFrom.toISOString(),
          lastSentByName: last?.userId ? senderName.get(last.userId) ?? null : null,
          lastSentAt: last ? new Date(last.createdAt).toISOString() : null,
        };
      }
    };
    stage(awaitingApproval, 'APPROVAL', 'approval.reminder_sent');
    stage(cancelledPendingCollection, 'CANCELLED_COLLECTION', 'collection.overdue_notice_sent');
    stage(readyForCollection, 'COLLECTION', 'collection.ready_reminder_sent');
    const counts = await prisma.auditLog.groupBy({
      by: ['entityId'],
      where: { entityId: { in: actionRequiredIds }, action: { in: [...CUSTODY_REMINDER_ACTIONS] } },
      _count: { _all: true },
    });
    // AuditLog.entityId is nullable in the schema, though the where clause
    // above guarantees it here.
    const countByEntityId = new Map<string, number>(
      counts
        .filter((c: { entityId: string | null; _count: { _all: number } }): c is { entityId: string; _count: { _all: number } } => c.entityId !== null)
        .map((c: { entityId: string; _count: { _all: number } }) => [c.entityId, c._count._all]),
    );
    for (const entry of [...awaitingApproval, ...cancelledPendingCollection, ...readyForCollection]) {
      entry.remindersSent = countByEntityId.get(entry.id) ?? 0;
    }
  }

  awaitingApproval.sort((a, b) => b.daysElapsed - a.daysElapsed);
  cancelledPendingCollection.sort((a, b) => b.daysElapsed - a.daysElapsed);
  readyForCollection.sort((a, b) => b.daysElapsed - a.daysElapsed);

  return { total: jobCards.length, awaitingApproval, cancelledPendingCollection, readyForCollection, inService };
}

/** Reminds a customer whose estimate is awaiting approval. Repeatable; each
 * send is audited (`approval.reminder_sent`), which is where the dashboard
 * count comes from. `reminderSentAt` holds the latest send. Used by the
 * front desk (workshop.customer.notify) and by runApprovalDeadlineChecks(). */
export async function sendApprovalReminder(jobCardId: string): Promise<void> {
  // The reminder carries the estimate's total, deposit and approval link: Money only.
  requireMoney();
  await authorizeOnJobCard('workshop.customer.notify', jobCardId, 'sendApprovalReminder');
  const user = await requireUser();
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: {
      status: true,
      jobNumber: true,
      customerId: true,
      customer: { select: { fullName: true, email: true, customerType: true } },
      vehicle: { select: { make: true, model: true, plateNumber: true } },
      estimate: {
        select: {
          id: true,
          customerNotifiedAt: true,
          customerApprovedAt: true,
          ...ESTIMATE_TOTALS_SELECT,
        },
      },
      ...JOB_CARD_BILLING_SELECT,
    },
  });
  if (!jobCard || jobCard.status !== JobCardStatus.AWAITING_CUSTOMER_APPROVAL || !jobCard.estimate?.customerNotifiedAt) {
    throw new WorkshopActionError('This Job Card is not currently awaiting customer approval.');
  }

  const total = jobCardTotals(jobCard.estimate, billingOf(jobCard)).total;
  // The deposit for this customer (the one rule; none for an organisation or when switched off).
  const deposit = depositDueOn(total, billingOf(jobCard), String(jobCard.customer.customerType));
  const dueDate = addWorkingDays(jobCard.estimate.customerNotifiedAt, APPROVAL_DEADLINE_WORKING_DAYS);
  const formatNaira = (value: number) => `₦${value.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const websiteUrl = websiteBaseUrl();
  const orgContext = await getWorkshopOrgContext();

  // No email on file (an imported customer): stop before anything is recorded as sent.
  if (!jobCard.customer.email) throw new WorkshopActionError(NO_CUSTOMER_EMAIL);

  await prisma.estimate.update({ where: { id: jobCard.estimate.id }, data: { reminderSentAt: new Date() } });

  // Staged reminders (lib/custody-reminders): refused until due.
  const priorSends = await prisma.auditLog.findMany({ where: { entityId: jobCardId, action: 'approval.reminder_sent' }, select: { createdAt: true } });
  const reminderState = custodyReminderState('APPROVAL', jobCard.estimate.customerNotifiedAt, priorSends.map((r: { createdAt: Date }) => r.createdAt));
  if (!reminderState.dueNow) {
    throw new WorkshopActionError(notDueYetMessage('APPROVAL', reminderState));
  }

  await writeAuditLog({
    userId: user.id,
    action: 'approval.reminder_sent',
    entityType: 'JobCard',
    entityId: jobCardId,
  });

  // Counted after the audit entry above, so this send is included.
  const reminderNumber = await prisma.auditLog.count({
    where: { entityId: jobCardId, action: 'approval.reminder_sent' },
  });
  // Not answered yet: a fresh approval link (the older one stops working).
  const approvalUrl = jobCard.estimate.customerApprovedAt
    ? null
    : await issueApprovalLink(jobCard.estimate.id, user.id).then((l) => approvalLinkUrl(websiteUrl, l.token)).catch((err) => { logFailure('Failed to make the estimate approval link', jobCardId, err); return null; });

  await whatsAppToCustomer({
    customerId: jobCard.customerId, key: 'estimate_reminder', related: { type: 'JobCard', id: jobCardId },
    values: { vehicle: vehicleText(jobCard.vehicle), record: jobRecord(jobCard.jobNumber), start: deposit.amount > 0 ? `Work starts once you approve it and the deposit of ${formatNaira(deposit.amount)} is received.` : 'Work starts as soon as you approve it.', answerBy: waLongDate(dueDate), link: approvalUrl ?? customerLinks(websiteUrl).jobCard(jobCardId) },
  });
  await sendEmail(
    jobCard.customer.email,
    `Reminder: your estimate is waiting — Job Card ${jobCard.jobNumber}`,
    renderCustomerApprovalReminderEmail({
      customerName: jobCard.customer.fullName,
      jobNumber: jobCard.jobNumber,
      vehicleDescription: [jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle',
      totalEstimate: formatNaira(total),
      minimumDepositAmount: deposit.amount > 0 ? formatNaira(deposit.amount) : null,
      depositPercent: Math.round(deposit.fraction * 100),
      approvalUrl,
      dueDate: formatWeekdayDate(dueDate),
      reminderNumber,
      dashboardUrl: `${customerLinks(websiteUrl).jobCard(jobCardId)}`,
      logoUrl: `${websiteUrl}/brand/emblem.png`,
      companyName: orgContext.companyName,
      branchName: orgContext.branchName,
    }),
  );
}

/** Platform Administrator's manual "run today's checks": sends due approval reminders
 * and counts Job Cards past the deadline. Never cancels anything; that
 * stays the Owner-approved cancellation request, so staff can still extend
 * grace when a customer asks. */
export async function runApprovalDeadlineChecks(): Promise<{ remindersSent: number; overdueCount: number }> {
  if (!(await currentUserIsMasterAdmin())) {
    throw new WorkshopActionError('You do not have permission to run this check.');
  }

  const candidates = await prisma.jobCard.findMany({
    where: { status: JobCardStatus.AWAITING_CUSTOMER_APPROVAL },
    select: {
      id: true,
      estimate: { select: { customerNotifiedAt: true, reminderSentAt: true } },
    },
  });

  const now = new Date();
  let remindersSent = 0;
  let overdueCount = 0;

  for (const jc of candidates as Array<{ id: string; estimate: { customerNotifiedAt: Date | null; reminderSentAt: Date | null } | null }>) {
    if (!jc.estimate?.customerNotifiedAt) continue;
    const daysElapsed = workingDaysBetween(jc.estimate.customerNotifiedAt, now);

    // Past the deadline: count it for review, never auto-cancel.
    if (daysElapsed >= APPROVAL_DEADLINE_WORKING_DAYS) {
      overdueCount += 1;
    } else if (daysElapsed >= APPROVAL_REMINDER_WORKING_DAYS && !jc.estimate.reminderSentAt) {
      try {
        await sendApprovalReminder(jc.id);
        remindersSent += 1;
      } catch (err) {
        logFailure('Failed to send approval reminder', jc.id, err);
      }
    }
  }

  return { remindersSent, overdueCount };
}

/** Manually notifies the customer of a cancelled Job Card's uncollected
 * vehicle. Only an eligible Owner (or Platform Administrator). Never automatic. */
export async function notifyOverdueCancelledVehicle(jobCardId: string, notes?: string): Promise<void> {
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: {
      status: true,
      branchId: true,
      jobNumber: true,
      customerId: true,
      customer: { select: { fullName: true, email: true } },
      vehicle: { select: { make: true, model: true, plateNumber: true } },
      cancellationRequests: {
        where: { status: 'APPROVED' },
        orderBy: { decidedAt: 'desc' },
        take: 1,
        select: { decidedAt: true },
      },
    },
  });
  if (!jobCard || jobCard.status !== JobCardStatus.CANCELLED) {
    throw new WorkshopActionError('This Job Card is not currently cancelled.');
  }
  const anchor = jobCard.cancellationRequests[0]?.decidedAt;
  if (!anchor) {
    throw new WorkshopActionError('No cancellation record found for this Job Card.');
  }
  const user = await requireEligibleManager(jobCard.branchId, 'workshop.close.approve');
  // Staged reminders (lib/custody-reminders): refused until due.
  const priorSends = await prisma.auditLog.findMany({ where: { entityId: jobCardId, action: 'collection.overdue_notice_sent' }, select: { createdAt: true } });
  const reminderState = custodyReminderState('CANCELLED_COLLECTION', anchor, priorSends.map((r: { createdAt: Date }) => r.createdAt));
  if (!reminderState.dueNow) {
    throw new WorkshopActionError(notDueYetMessage('CANCELLED_COLLECTION', reminderState));
  }
  const daysElapsed = workingDaysBetween(anchor, new Date());

  // No email on file (an imported customer): stop before anything is recorded as sent.
  if (!jobCard.customer.email) throw new WorkshopActionError(NO_CUSTOMER_EMAIL);

  await writeAuditLog({
    userId: user.id,
    action: 'collection.overdue_notice_sent',
    entityType: 'JobCard',
    entityId: jobCardId,
    metadata: { daysElapsed, notes: notes?.trim() || undefined },
  });

  // Counted after the audit entry above, so this send is included.
  const reminderNumber = await prisma.auditLog.count({
    where: { entityId: jobCardId, action: 'collection.overdue_notice_sent' },
  });

  const websiteUrl = websiteBaseUrl();
  const orgContext = await getWorkshopOrgContext();
  await whatsAppToCustomer({ customerId: jobCard.customerId, key: 'cancelled_vehicle_waiting', related: { type: 'JobCard', id: jobCardId }, values: { vehicle: vehicleText(jobCard.vehicle), branch: orgContext.branchName || 'the branch', record: jobRecord(jobCard.jobNumber) } });
  await sendEmail(
    jobCard.customer.email,
    `Please collect your vehicle — Job Card ${jobCard.jobNumber}`,
    renderCustomerCollectionOverdueEmail({
      customerName: jobCard.customer.fullName,
      jobNumber: jobCard.jobNumber,
      vehicleDescription: [jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle',
      daysSinceCancellationLabel: pluralize(daysElapsed, 'working day'),
      reminderNumber,
      dashboardUrl: `${customerLinks(websiteUrl).jobCard(jobCardId)}`,
      logoUrl: `${websiteUrl}/brand/emblem.png`,
      companyName: orgContext.companyName,
      branchName: orgContext.branchName,
    }),
  );
}

/** Reminds a customer whose vehicle is ready for collection. Repeatable and
 * audited (`collection.ready_reminder_sent`); front desk
 * (workshop.customer.notify). Reuses the original "ready for collection" email. */
export async function sendReadyForCollectionReminder(jobCardId: string): Promise<void> {
  const user = await requireUser();
  // Telling the customer is front-desk work, on a Job Card within reach.
  await authorizeOnJobCard('workshop.customer.notify', jobCardId, 'sendReadyForCollectionReminder');
  const jobCard = await prisma.jobCard.findUnique({
    where: { id: jobCardId },
    select: {
      status: true,
      jobNumber: true,
      readyForCollectionAt: true,
      customerId: true,
      customer: { select: { fullName: true, email: true } },
      vehicle: { select: { make: true, model: true, plateNumber: true } },
    },
  });
  if (!jobCard || jobCard.status !== JobCardStatus.READY_FOR_COLLECTION || !jobCard.readyForCollectionAt) {
    throw new WorkshopActionError('This Job Card is not currently ready for collection.');
  }

  const dueDate = addWorkingDays(jobCard.readyForCollectionAt, READY_FOR_COLLECTION_GRACE_WORKING_DAYS);
  const websiteUrl = websiteBaseUrl();
  const orgContext = await getWorkshopOrgContext();

  // Staged reminders (lib/custody-reminders): refused until due.
  const priorSends = await prisma.auditLog.findMany({ where: { entityId: jobCardId, action: 'collection.ready_reminder_sent' }, select: { createdAt: true } });
  const reminderState = custodyReminderState('COLLECTION', jobCard.readyForCollectionAt, priorSends.map((r: { createdAt: Date }) => r.createdAt));
  if (!reminderState.dueNow) {
    throw new WorkshopActionError(notDueYetMessage('COLLECTION', reminderState));
  }

  // No email on file (an imported customer): stop before anything is recorded as sent.
  if (!jobCard.customer.email) throw new WorkshopActionError(NO_CUSTOMER_EMAIL);

  await writeAuditLog({
    userId: user.id,
    action: 'collection.ready_reminder_sent',
    entityType: 'JobCard',
    entityId: jobCardId,
  });

  // Counted after the audit entry above, so this send is included.
  const reminderNumber = await prisma.auditLog.count({
    where: { entityId: jobCardId, action: 'collection.ready_reminder_sent' },
  });

  await whatsAppToCustomer({ customerId: jobCard.customerId, key: 'ready_for_collection', related: { type: 'JobCard', id: jobCardId }, values: { vehicle: vehicleText(jobCard.vehicle), branch: orgContext.branchName || 'the branch', record: jobRecord(jobCard.jobNumber), collectBy: waLongDate(dueDate) } });
  await sendEmail(
    jobCard.customer.email,
    `Reminder: your vehicle is ready for collection — Job Card ${jobCard.jobNumber}`,
    renderCustomerReadyForCollectionEmail({
      customerName: jobCard.customer.fullName,
      jobNumber: jobCard.jobNumber,
      vehicleDescription: [jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle',
      dueDate: formatWeekdayDate(dueDate),
      reminderNumber,
      dashboardUrl: `${customerLinks(websiteUrl).jobCard(jobCardId)}`,
      logoUrl: `${websiteUrl}/brand/emblem.png`,
      companyName: orgContext.companyName,
      branchName: orgContext.branchName,
    }),
  );
}


// Cached per request.
const currentUserIsMasterAdminCached = cache(currentUserIsMasterAdminUncached);
export async function currentUserIsMasterAdmin(): Promise<boolean> {
  return currentUserIsMasterAdminCached();
}


// Cached per request.
const listEligibleManagersForBranchCached = cache(listEligibleManagersForBranchUncached);
export async function listEligibleManagersForBranch(branchId: string): Promise<EligibleSupervisorResult> {
  if (!(await branchInMyOrganisationOrSystem(branchId))) return { supervisors: [], usingFallback: false };
  return listEligibleManagersForBranchCached(branchId);
}

/** Only within the person's scope (branch); out of scope behaves as "not found". */
export async function getJobCard(id: string) {
  const rec = await getJobCardUnscoped(id);
  if (!rec) return rec;
  const r = rec as { branchId?: string | null; supervisorId?: string | null; assignedTechnicianId?: string | null; createdById?: string | null };
  // Assignment-aware: a technician opens the jobs given to them (and ones they opened), nothing else.
  const allowed = await canSeeRecord('workshop.job_card.view', { branchId: r.branchId ?? null, assigneeIds: [r.supervisorId, r.assignedTechnicianId], ownerIds: [r.createdById] }, `JobCard:${id}`);
  return allowed ? rec : null;
}
