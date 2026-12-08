'use client';

import { useCallback, useRef, useState, type FormEvent } from 'react';
import type { ActionState } from '@/lib/customer-portal/actions';

const initial: ActionState = { ok: false };

type Save = (prev: ActionState, fd: FormData) => Promise<ActionState>;

/**
 * Runs one save and shows its outcome the moment the server answers.
 *
 * Not React's form-action state: its "pending" lasts until the page has
 * also been redrawn with the refreshed data, and once in a while that
 * redraw never finished, leaving the button on "Saving…" although the
 * change was saved. Here the button and the message follow the server's
 * answer only; the page still refreshes on its own afterwards. A second
 * press while a save is on its way does nothing.
 */
export function useSave(fn: Save) {
  return useSaveWith<ActionState>(fn, initial, () => ({ ok: false, error: 'We couldn’t save that just now. Please check your connection and try again.', at: Date.now() }));
}

/**
 * The same, for any form's own answer type (the booking form, the buttons on
 * a support request): `failed` is what to show when the server cannot be reached.
 */
export function useSaveWith<S>(fn: (prev: S, fd: FormData) => Promise<S>, first: S, failed: () => S) {
  const [state, setState] = useState<S>(first);
  const [pending, setPending] = useState(false);
  const last = useRef<S>(first);
  const busy = useRef(false);
  const run = useCallback(async (fd: FormData) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    let next: S;
    try {
      next = await fn(last.current, fd);
    } catch {
      next = failed();
    }
    last.current = next;
    busy.current = false;
    setState(next);
    setPending(false);
  }, [fn, failed]);
  const onSubmit = useCallback((e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // The pressed button's name and value go with the form, as a normal submit would send them.
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const fd = new FormData(e.currentTarget, submitter && submitter.form === e.currentTarget ? submitter : undefined);
    void run(fd);
  }, [run]);
  return { state, run, onSubmit, pending };
}
