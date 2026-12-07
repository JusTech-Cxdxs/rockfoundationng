'use client';

import { useId, useState } from 'react';
import { EDITION } from '@ejo/utils/edition';

/**
 * The registration tick box for WhatsApp updates (Customers → Register, the
 * front desk). Always starts unticked: the colleague asks the customer and
 * ticks it only when they agree. Sent as whatsappOptIn=yes; the server
 * records who ticked it and when. Business messages on WhatsApp need the
 * customer's agreement (Meta's policy and the Nigeria Data Protection Act).
 * `initial` restores the colleague's own choice after a failed submit.
 */
export function WhatsAppConsentField({ initial, className }: { phoneField?: string; initial?: boolean; className?: string }) {
  const boxId = useId();
  const hintId = useId();
  const [checked, setChecked] = useState(initial ?? false);

  // The explanation is a description, not part of the box's name, so the
  // label stays short.
  return (
    <div className={className ?? 'flex items-start gap-2 text-sm text-[var(--ejo-text)]'}>
      <input
        id={boxId}
        type="checkbox"
        name="whatsappOptIn"
        value="yes"
        checked={checked}
        onChange={(e) => setChecked(e.target.checked)}
        aria-describedby={hintId}
        data-testid="whatsapp-consent"
        className="mt-0.5 h-4 w-4"
      />
      <div>
        <label htmlFor={boxId}>The customer agreed to get updates on WhatsApp (ask them first)</label>
        <p id={hintId} className="text-xs text-[var(--ejo-text-muted)]">
          {EDITION.money
            ? 'Leave it unticked unless they said yes. Their estimates, invoices, receipts and vehicle updates then go to their WhatsApp as well as by email. They can switch it off in their customer portal.'
            : 'Leave it unticked unless they said yes. Updates on their vehicle then go to their WhatsApp as well as by email. They can switch it off in their customer portal.'}
        </p>
      </div>
    </div>
  );
}
