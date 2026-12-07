import { renderEmailLayout, html, greeting, para, details, list, sectionTitle } from './layout';
import { EDITION } from '@ejo/utils/edition';

export type TechnicianJobCardAssignedEmailOptions = {
  technicianName: string;
  jobNumber: string;
  customerName: string;
  vehicleDescription: string;
  complaints: string[];
  supervisorName: string;
  jobCardUrl: string;
  logoUrl: string;
  companyName: string;
  branchName: string;
  departmentName: string;
};

export function renderTechnicianJobCardAssignedEmail(o: TechnicianJobCardAssignedEmailOptions): string {
  // Accepting or declining an assignment is a step of the full flow (money on); in this edition the job card has no such step.
  const respond = EDITION.money;
  const bodyHtml = html`
    ${greeting(o.technicianName)}
    ${para(respond
      ? `${o.supervisorName} has assigned you to Job Card ${o.jobNumber}. Please review the details and accept the assignment, or decline it with a reason.`
      : `${o.supervisorName} has assigned you to Job Card ${o.jobNumber}. Please look at the vehicle and the customer's complaints before you start the work.`)}
    ${details([
      ['Job Card', o.jobNumber],
      ['Customer', o.customerName],
      ['Vehicle', o.vehicleDescription],
      ['Assigned by', o.supervisorName],
    ])}
    ${sectionTitle("Customer's complaints")}
    ${o.complaints.length ? list(o.complaints, true) : para('No complaints recorded.', 'small')}`;
  return renderEmailLayout({
    previewText: respond ? `${o.supervisorName} assigned you to Job Card ${o.jobNumber}. Please accept or decline.` : `${o.supervisorName} assigned you to Job Card ${o.jobNumber}.`,
    companyName: o.companyName,
    logoUrl: o.logoUrl,
    orgContext: [o.branchName, o.departmentName],
    status: respond ? { label: 'Response needed', tone: 'warning' } : { label: 'Assigned to you', tone: 'warning' },
    heading: `You are assigned to ${o.jobNumber}`,
    bodyHtml,
    ctaLabel: respond ? 'Review and respond' : 'Open Job Card',
    ctaUrl: o.jobCardUrl,
    audience: 'staff',
  });
}
