import { notFound } from 'next/navigation';
import { jobCardVisible, guardAnyPage, getPrincipal, guardRoute } from '@/lib/authz/server';
import { getVehicleInspection } from '@/lib/actions/vehicle-inspection';
import { getJobCard } from '@/lib/actions/workshop';
import { InspectionWorkspace } from '@/components/InspectionWorkspace';
import { FormFeedbackBanner } from '@/components/FormFeedbackBanner';
import { getApplicableTemplate } from '@/lib/vehicle-inspection-template';
import { BackLink } from '@/components/ui';
import { routeAllowed } from '@/lib/authz/routes';
import { prisma } from '@ejo/database';
import { hasLogin } from '@/lib/staff-rules';

/** The Job Card's check-in inspection. Loads the data; the interactive checklist is InspectionWorkspace. */
export default async function VehicleInspectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; status?: string }>;
}) {
  await guardRoute('/workshop/job-cards/[id]/inspection');
  await guardAnyPage(['workshop.view'], '/workshop');
  const { id: jobCardId } = await params;
  // An id the viewer can't see is a 404.
  if (!(await jobCardVisible(jobCardId, 'page'))) notFound();
  const { error, status } = await searchParams;
  const [jobCard, inspection] = await Promise.all([
    getJobCard(jobCardId),
    getVehicleInspection(jobCardId),
  ]);
  if (!jobCard) notFound();

  // Front Desk inspecting someone else's job does it on their behalf: a reason
  // is asked for when that person has a login (without one, the desk records it for them).
  const me = await getPrincipal();
  const stepOwner = jobCard.assignedTechnician ?? jobCard.supervisor;
  const ownStep = me.isSuperAdmin || [jobCard.supervisor?.id, jobCard.assignedTechnician?.id].includes(me.userId);
  const ownerLogin = stepOwner ? hasLogin((await prisma.user.findUnique({ where: { id: stepOwner.id }, select: { email: true } }))?.email) : false;
  const onBehalfOf = !ownStep && stepOwner && ownerLogin ? `the ${jobCard.assignedTechnician ? 'Technician' : 'Workshop Supervisor'} (${stepOwner.fullName})` : null;
  // Collected or cancelled: the inspection is history (nothing to start, change or cancel).
  const finished = jobCard.status === 'CHECKED_OUT' ? 'checked out' : jobCard.status === 'CANCELLED' ? 'cancelled' : jobCard.status === 'CLOSED' ? 'closed' : null;
  const vehicleHref = routeAllowed(me, `/workshop/vehicles/${jobCard.vehicle.id}/edit`) ? `/workshop/vehicles/${jobCard.vehicle.id}/edit` : null;

  // A vehicle with no type on file is checked as a car (the passenger checklist).
  const vehicleType = jobCard.vehicle.vehicleType ?? 'PASSENGER';
  const template = getApplicableTemplate(vehicleType);

  return (
    <div className="p-4 sm:p-8">
      <BackLink href={`/workshop/job-cards/${jobCardId}`} label="Back to the Job Card" className="mb-4" />

      {error ? (
        <div className="mb-6 max-w-xl">
          <FormFeedbackBanner kind="error" message={error} />
        </div>
      ) : null}
      {status === 'saved' ? (
        <div className="mb-6 max-w-xl">
          <FormFeedbackBanner kind="success" message="Changes saved." />
        </div>
      ) : null}
      {status === 'completed' ? (
        <div className="mb-6 max-w-xl">
          <FormFeedbackBanner kind="success" message="Inspection completed." />
        </div>
      ) : null}
      {status === 'skipped' ? (
        <div className="mb-6 max-w-xl">
          <FormFeedbackBanner kind="success" message="Inspection skipped and recorded." />
        </div>
      ) : null}
      {status === 'inspection_cancelled' ? (
        <div className="mb-6 max-w-xl">
          <FormFeedbackBanner kind="success" message="Inspection cancelled — choose to start or skip again below." />
        </div>
      ) : null}

      <InspectionWorkspace
          jobCardId={jobCardId}
          vehicleHref={vehicleHref}
          finished={finished}
          jobNumber={jobCard.jobNumber}
          vehicleDescription={[jobCard.vehicle.year, jobCard.vehicle.make, jobCard.vehicle.model].filter(Boolean).join(' ') || 'Vehicle'}
          vehicleType={vehicleType}
          template={template}
          inspection={inspection}
          onBehalfOf={onBehalfOf}
        />
    </div>
  );
}
