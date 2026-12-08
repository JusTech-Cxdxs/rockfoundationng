'use client';

import { useEffect, useRef, useState } from 'react';
import { SearchableSelect, type SearchableOption } from '@/components/SearchableSelect';
import { SubmitButton } from '@/components/SubmitButton';
import { FormPendingOverlay } from '@/components/FormPendingOverlay';
import { CustomerSearchField } from '@/components/CustomerSearchField';
import { timingNote } from '@/lib/nigeria-calendar';
import { RefineTextButton } from '@/components/enyo/RefineTextButton';
import { listVehiclesForCustomer, type VehicleSearchResult } from '@/lib/actions/workshop';

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480];
const dLabel = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`);

export type AppointmentDefaults = {
  appointmentId: string;
  ownerId: string;
  title: string;
  agenda: string | null;
  date: string;
  time: string;
  duration: number;
  roomId: string | null;
  location: string | null;
  participants: { id: string; fullName: string }[];
  customer: { id: string; fullName: string } | null;
  vehicleId: string | null;
};

/**
 * Book (or change) an appointment, step by step: whose calendar, what, when,
 * where, who else takes part and — optionally — the customer and vehicle it
 * is about (a handover, a fleet review). Nothing is pre-filled when new.
 */
export function AppointmentForm({
  owners,
  rooms,
  action,
  search,
  loadDefaultOptions,
  canPickCustomer,
  defaults,
}: {
  owners: { id: string; fullName: string; mine: boolean }[];
  rooms: { id: string; name: string; capacity: number | null; location: string | null }[];
  action: (f: FormData) => Promise<void>;
  search: (q: string) => Promise<SearchableOption[]>;
  loadDefaultOptions: () => Promise<SearchableOption[]>;
  /** May search customers (workshop or customer records). */
  canPickCustomer: boolean;
  defaults?: AppointmentDefaults;
}) {
  const [where, setWhere] = useState(defaults ? (defaults.roomId ? 'ROOM' : defaults.location === "Host's office" ? 'OFFICE' : 'OTHER') : '');
  const [date, setDate] = useState(defaults?.date ?? '');
  const [time, setTime] = useState(defaults?.time ?? '');
  const [duration, setDuration] = useState(defaults ? String(defaults.duration) : '');
  const note = date && time && duration ? timingNote(new Date(`${date}T${time}:00+01:00`), new Date(new Date(`${date}T${time}:00+01:00`).getTime() + Number(duration) * 60000)) : null;
  const [people, setPeople] = useState<{ key: number; id?: string; label?: string }[]>(defaults?.participants.map((p, i) => ({ key: i, id: p.id, label: p.fullName })) ?? []);
  const [next, setNext] = useState(1000);
  const [about, setAbout] = useState(defaults?.customer ? 'yes' : '');
  const [customerId, setCustomerId] = useState(defaults?.customer?.id ?? '');
  const [vehicles, setVehicles] = useState<VehicleSearchResult[]>([]);
  const [vehicleId, setVehicleId] = useState(defaults?.vehicleId ?? '');
  const request = useRef(0);
  useEffect(() => {
    if (!customerId) { setVehicles([]); return; }
    const id = ++request.current;
    listVehiclesForCustomer(customerId).then((v) => { if (id === request.current) setVehicles(v); }).catch(() => { if (id === request.current) setVehicles([]); });
  }, [customerId]);
  const input = 'w-full rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] bg-[var(--ejo-bg)] px-3 py-2.5 text-sm text-[var(--ejo-text)]';
  const label = 'mb-1 block text-xs font-medium text-[var(--ejo-text-muted)]';
  return (
    <form action={action} className="space-y-5">
      <FormPendingOverlay />
      {defaults ? <input type="hidden" name="appointmentId" value={defaults.appointmentId} /> : null}
      {owners.length === 1 && !defaults ? (
        <>
          <input type="hidden" name="ownerId" value={owners[0]!.id} />
          <p className="text-sm text-[var(--ejo-text)]">Calendar: <span className="font-medium">{owners[0]!.fullName}</span></p>
        </>
      ) : (
        <div>
          <label htmlFor="appointment-form-ownerId" className={label}>Whose calendar</label>
          <select data-search="person" id="appointment-form-ownerId" name="ownerId" required defaultValue={defaults?.ownerId ?? owners.find((o) => o.mine)?.id ?? ''} className={input}>
            <option value="" disabled>Choose…</option>
            {owners.map((o) => <option key={o.id} value={o.id}>{o.fullName}{o.mine ? ' (mine)' : ''}</option>)}
          </select>
        </div>
      )}
      <div><label htmlFor="appointment-form-title" className={label}>Title</label><input id="appointment-form-title" name="title" required maxLength={200} defaultValue={defaults?.title ?? ''} placeholder="e.g. Fleet review with Bolaji Haulage" className={input} /></div>
      <div>
        <label htmlFor="appointment-form-agenda" className={label}>Agenda (optional)</label>
        <textarea id="appointment-form-agenda" name="agenda" rows={2} defaultValue={defaults?.agenda ?? ''} className={input} />
        <RefineTextButton targetId="appointment-form-agenda" label="agenda" />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div><label htmlFor="appointment-form-date" className={label}>Date</label><input id="appointment-form-date" name="date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={input} /></div>
        <div><label htmlFor="appointment-form-time" className={label}>Start time</label><input id="appointment-form-time" name="time" type="time" required value={time} onChange={(e) => setTime(e.target.value)} className={input} /></div>
        <div>
          <label htmlFor="appointment-form-duration" className={label}>Duration</label>
          <select id="appointment-form-duration" name="duration" required value={duration} onChange={(e) => setDuration(e.target.value)} className={input}>
            <option value="" disabled>Choose…</option>
            {(defaults && !DURATIONS.includes(defaults.duration) ? [...DURATIONS, defaults.duration].sort((a, b) => a - b) : DURATIONS).map((m) => <option key={m} value={m}>{dLabel(m)}</option>)}
          </select>
        </div>
      </div>
      {note ? <p className="-mt-2 text-xs text-[var(--ejo-warning-text)]">{note} You can still book it.</p> : null}
      <div>
        <label htmlFor="appointment-form-where" className={label}>Where</label>
        <select id="appointment-form-where" name="where" required value={where} onChange={(e) => setWhere(e.target.value)} className={input}>
          <option value="" disabled>Choose…</option>
          <option value="ROOM" disabled={rooms.length === 0}>A meeting room{rooms.length === 0 ? ' (none set up yet)' : ''}</option>
          <option value="OFFICE">The host&apos;s office</option>
          <option value="OTHER">Somewhere else</option>
        </select>
      </div>
      {where === 'ROOM' ? (
        <div>
          <label htmlFor="appointment-form-roomId" className={label}>Meeting room</label>
          <select id="appointment-form-roomId" name="roomId" required defaultValue={defaults?.roomId ?? ''} className={input}>
            <option value="" disabled>Choose…</option>
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}{r.capacity ? ` — seats ${r.capacity}` : ''}{r.location ? ` · ${r.location}` : ''}</option>)}
          </select>
        </div>
      ) : where === 'OTHER' ? (
        <div><label htmlFor="appointment-form-location" className={label}>Location</label><input id="appointment-form-location" name="location" required maxLength={200} defaultValue={defaults?.location ?? ''} placeholder="e.g. Workshop floor, customer's site at Agbara, video call" className={input} /></div>
      ) : null}
      <div className="space-y-2">
        <p className={label}>Colleagues taking part (optional)</p>
        {people.map((p, i) => (
          <div key={p.key} className="flex items-start gap-2">
            <span className="mt-2.5 w-5 shrink-0 text-xs text-[var(--ejo-text-muted)]">{i + 1}.</span>
            <div className="min-w-0 flex-1">
              <SearchableSelect name="participantIds" required search={search} loadDefaultOptions={loadDefaultOptions} defaultOptionsLabel="Staff" placeholder="Search staff by name…" emptyMessage="No active staff match." minQueryLength={1} defaultValue={p.id} defaultLabel={p.label} />
            </div>
            <button type="button" onClick={() => setPeople((x) => x.filter((y) => y.key !== p.key))} className="mt-2.5 shrink-0 text-xs font-medium text-[var(--ejo-error)]">Remove</button>
          </div>
        ))}
        <button type="button" onClick={() => { setPeople((x) => [...x, { key: next }]); setNext((k) => k + 1); }} className="rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] px-3 py-2 text-xs font-medium text-[var(--ejo-text)]">+ Add a colleague</button>
      </div>
      {canPickCustomer ? (
        <div className="space-y-3">
          <div>
            <label htmlFor="appointment-form-about" className={label}>Is it about a customer or their vehicle?</label>
            <select id="appointment-form-about" value={about} onChange={(e) => { setAbout(e.target.value); if (e.target.value !== 'yes') { setCustomerId(''); setVehicleId(''); } }} className={input}>
              <option value="" disabled>Choose…</option>
              <option value="no">No</option>
              <option value="yes">Yes — a customer (and one of their vehicles)</option>
            </select>
          </div>
          {about === 'yes' ? (
            <div className="space-y-3 rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] p-4">
              <div>
                <span className={label}>Customer</span>
                <CustomerSearchField name="customerId" required onSelect={(id) => { setCustomerId(id); setVehicleId(''); }} defaultValue={defaults?.customer?.id} defaultLabel={defaults?.customer?.fullName} />
              </div>
              {customerId ? (
                vehicles.length ? (
                  <div>
                    <label htmlFor="appointment-form-vehicleId" className={label}>Vehicle (optional)</label>
                    <select id="appointment-form-vehicleId" name="vehicleId" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className={input}>
                      <option value="">Not about one vehicle</option>
                      {vehicles.map((v) => <option key={v.id} value={v.id}>{[v.year, v.make, v.model].filter(Boolean).join(' ') || 'Vehicle'}{v.plateNumber ? ` — ${v.plateNumber}` : ''}</option>)}
                    </select>
                  </div>
                ) : <p className="text-xs text-[var(--ejo-text-muted)]">This customer has no vehicles registered.</p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <SubmitButton label={defaults ? 'Save changes' : 'Book appointment'} pendingLabel="Saving…" className="w-full rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-3 text-sm font-medium text-white hover:opacity-90 sm:w-auto" />
    </form>
  );
}
