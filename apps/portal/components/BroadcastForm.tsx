'use client';

import { useRef, useState } from 'react';
import { SubmitButton } from '@/components/SubmitButton';
import { FormPendingOverlay } from '@/components/FormPendingOverlay';
import { BROADCAST_CATEGORY, DURATIONS, isCustomerAudience } from '@/lib/notification-rules';
import { CustomerMultiPicker } from '@/components/crm/CustomerMultiPicker';
import { RefineTextButton } from '@/components/enyo/RefineTextButton';
import { EDITION } from '@ejo/utils/edition';
import { countBroadcastCustomers } from '@/lib/actions/notifications';

const input = 'w-full rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] bg-[var(--ejo-bg)] px-3 py-2.5 text-sm text-[var(--ejo-text)]';
const label = 'mb-1 block text-xs font-medium text-[var(--ejo-text-muted)]';

type Options = { branches: { id: string; name: string }[]; departments: { id: string; name: string }[]; roles: { slug: string; name: string }[] };

/** Create a broadcast — step by step, with a live preview. "Message all staff"
 * (or a department) starts as an announcement, sent now and by email. A
 * broadcast to customers has a confirm step showing how many customers it
 * reaches; the server checks that number again (createBroadcast). */
export function BroadcastForm({ options, action, initialAudience, initialCustomers, staffMessage = false }: { options: Options; action: (f: FormData) => Promise<void>; initialAudience?: string; initialCustomers?: { id: string; fullName: string }[]; staffMessage?: boolean }) {
  const [category, setCategory] = useState(staffMessage ? 'ANNOUNCEMENT' : '');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [audience, setAudience] = useState(initialAudience ?? '');
  const [when, setWhen] = useState(staffMessage ? 'NOW' : '');
  const [confirm, setConfirm] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const toCustomers = isCustomerAudience(audience);
  const customers = (n: number) => `${n.toLocaleString('en-NG')} customer${n === 1 ? '' : 's'}`;
  const review = async () => {
    const form = formRef.current;
    if (!form || !form.reportValidity()) return;
    setChecking(true);
    setCheckError('');
    try {
      setConfirm(await countBroadcastCustomers(audience, new FormData(form).getAll('audienceIds').map(String)));
    } catch {
      setCheckError('Could not count the customers. Try again.');
    } finally {
      setChecking(false);
    }
  };
  const meta = category ? BROADCAST_CATEGORY[category] : null;
  const choices = audience === 'BRANCH' ? options.branches.map((b) => ({ v: b.id, l: b.name })) : audience === 'DEPARTMENT' ? options.departments.map((d) => ({ v: d.id, l: d.name })) : audience === 'ROLE' ? options.roles.map((r) => ({ v: r.slug, l: r.name })) : [];
  return (
    <form ref={formRef} action={action} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-5">
        <FormPendingOverlay />
        <div>
          <p className={label}>What kind of broadcast?</p>
          <input type="hidden" name="category" value={category} />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {Object.entries(BROADCAST_CATEGORY).map(([k, m]) => (
              <button key={k} type="button" onClick={() => setCategory(k)} className={`rounded-[var(--ejo-radius-md)] border p-3 text-left text-sm ${category === k ? 'border-[var(--ejo-primary)] ring-2 ring-[var(--ejo-primary)]/30' : 'border-[var(--ejo-border)]'}`}>
                <span className="text-lg">{m.icon}</span>
                <span className="block font-medium text-[var(--ejo-text)]">{m.label}</span>
              </button>
            ))}
          </div>
        </div>
        {category ? (
          <>
            <div><label htmlFor="broadcast-form-title" className={label}>Title</label><input id="broadcast-form-title" name="title" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder={category === 'GREETING' ? 'e.g. Happy Independence Day!' : category === 'MAINTENANCE' ? 'e.g. EJO maintenance on Saturday' : category === 'SECURITY_ALERT' ? 'e.g. Fire drill at 2 pm — assemble at the car park' : 'A short headline'} className={input} /></div>
            <div><label htmlFor="broadcast-message" className={label}>Message</label><textarea id="broadcast-message" name="message" required rows={5} value={message} onChange={(e) => setMessage(e.target.value)} className={input} /><RefineTextButton targetId="broadcast-message" /></div>
            <div>
              <label htmlFor="broadcast-form-audience" className={label}>Who is it for?</label>
              <select id="broadcast-form-audience" name="audience" required value={audience} onChange={(e) => { setAudience(e.target.value); setConfirm(null); }} className={input}>
                <option value="" disabled>Choose…</option>
                <option value="ALL">Everyone in the organisation</option>
                {/* One workshop (EDITION.multiBranch off): no branch audience (one already chosen stays readable). */}
                {EDITION.multiBranch || initialAudience === 'BRANCH' ? <option value="BRANCH">Particular branches</option> : null}
                <option value="DEPARTMENT">Particular departments</option>
                <option value="ROLE">Particular roles</option>
                <optgroup label="Customers (their portal dashboard)">
                  <option value="CUSTOMERS_ALL">All customers</option>
                  <option value="CUSTOMERS_SELECTED">Particular customers</option>
                </optgroup>
              </select>
              {isCustomerAudience(audience) ? <p className="mt-1 text-xs text-[var(--ejo-text-muted)]">Shown on the customer portal while it runs — never to staff. Customers whose portal access is off are left out.</p> : null}
            </div>
            {audience === 'CUSTOMERS_SELECTED' ? <CustomerMultiPicker initial={initialCustomers} /> : null}
            {choices.length ? (
              <div className="grid max-h-52 gap-1 overflow-y-auto rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] p-3 sm:grid-cols-2">
                {choices.map((c) => <label key={c.v} className="flex items-center gap-2 text-sm text-[var(--ejo-text)]"><input type="checkbox" name="audienceIds" value={c.v} className="h-4 w-4" />{c.l}</label>)}
              </div>
            ) : audience && audience !== 'ALL' && !isCustomerAudience(audience) ? <p className="text-xs text-[var(--ejo-text-muted)]">None set up yet.</p> : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="broadcast-form-when" className={label}>Starts</label>
                <select id="broadcast-form-when" name="when" required value={when} onChange={(e) => setWhen(e.target.value)} className={input}>
                  <option value="" disabled>Choose…</option>
                  <option value="NOW">Now</option>
                  <option value="LATER">At a set time</option>
                </select>
              </div>
              {when === 'LATER' ? <div><label htmlFor="broadcast-form-startsAt" className={label}>Start date and time</label><input id="broadcast-form-startsAt" name="startsAt" type="datetime-local" required className={input} /></div> : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="broadcast-form-duration" className={label}>Runs for</label>
                <select id="broadcast-form-duration" name="duration" required defaultValue="" className={input}>
                  <option value="" disabled>Choose…</option>
                  {DURATIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="broadcast-form-sendEmail" className={label}>Email it too?</label>
                <select id="broadcast-form-sendEmail" name="sendEmail" required defaultValue={staffMessage ? 'yes' : ''} className={input}>
                  <option value="" disabled>Choose…</option>
                  <option value="yes">{isCustomerAudience(audience) ? 'Yes — email the customers who chose email updates' : 'Yes — email everyone it is for who has a login'}</option>
                  <option value="no">No — dashboard and notifications only</option>
                </select>
              </div>
            </div>
            {!toCustomers ? (
              <SubmitButton label="Publish broadcast" pendingLabel="Publishing…" className="w-full rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-3 text-sm font-medium text-white hover:opacity-90 sm:w-auto" />
            ) : confirm === null ? (
              <div className="space-y-2">
                <button type="button" onClick={review} disabled={checking} className="w-full rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-3 text-sm font-medium text-white hover:opacity-90 disabled:opacity-60 sm:w-auto">{checking ? 'Counting customers…' : 'Publish broadcast'}</button>
                {checkError ? <p role="alert" className="text-xs text-[var(--ejo-error)]">{checkError}</p> : null}
              </div>
            ) : (
              <div role="alertdialog" aria-labelledby="broadcast-confirm-title" data-testid="broadcast-confirm" className="space-y-3 rounded-[var(--ejo-radius-md)] border border-[var(--ejo-warning)]/40 bg-[var(--ejo-warning)]/[0.07] p-4">
                <input type="hidden" name="confirmCustomers" value={confirm} />
                <p id="broadcast-confirm-title" className="text-sm font-semibold text-[var(--ejo-text)]">This goes to {customers(confirm)}.</p>
                <p className="text-xs text-[var(--ejo-text-muted)]">It shows on their customer portal while it runs{audience === 'CUSTOMERS_ALL' ? ' — every customer whose portal access is on' : ''}. Check the message before you publish it.</p>
                <div className="flex flex-wrap gap-2">
                  <SubmitButton label={`Yes, publish to ${customers(confirm)}`} pendingLabel="Publishing…" className="rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-2.5 text-sm font-medium text-white hover:opacity-90" />
                  <button type="button" onClick={() => setConfirm(null)} className="rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] px-4 py-2.5 text-sm font-medium text-[var(--ejo-text)]">Back</button>
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
      <div>
        <p className={label}>Preview</p>
        {meta ? (
          <div className={`rounded-[var(--ejo-radius-lg)] border border-[var(--ejo-border)] border-l-4 ${meta.bar} bg-[var(--ejo-surface)] p-4`}>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.chip}`}>{meta.icon} {meta.label}</span>
            <h3 className="mt-2 text-base font-semibold text-[var(--ejo-text)]">{title || 'Your title'}</h3>
            <p className="mt-2 whitespace-pre-line text-sm text-[var(--ejo-text)]">{message || 'Your message appears here.'}</p>
          </div>
        ) : <p className="text-sm text-[var(--ejo-text-muted)]">Choose a kind of broadcast to see how it will look.</p>}
      </div>
    </form>
  );
}
