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
  const [state, setState] = useState<ActionState>(initial);
  const [pending, setPending] = useState(false);
  const last = useRef<ActionState>(initial);
  const busy = useRef(false);
  const run = useCallback(async (fd: FormData) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    let next: ActionState;
    try {
      next = await fn(last.current, fd);
    } catch {
      next = { ok: false, error: 'We couldn’t save that just now. Please check your connection and try again.', at: Date.now() };
    }
    last.current = next;
    busy.current = false;
    setState(next);
    setPending(false);
  }, [fn]);
  const onSubmit = useCallback((e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void run(new FormData(e.currentTarget));
  }, [run]);
  return { state, run, onSubmit, pending };
}
