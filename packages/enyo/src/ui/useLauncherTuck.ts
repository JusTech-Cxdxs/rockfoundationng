'use client';

import { useEffect, useState, type RefObject } from 'react';

const TAPPABLE = 'a[href],button,input,select,textarea,summary,label,[role="button"],[role="link"],[role="tab"],[role="option"],[tabindex]:not([tabindex="-1"])';

/**
 * Phones: the floating Enyo button must never sit on top of a button, link or
 * field the person needs. While they scroll down, or type in a field (the
 * keyboard is open), it tucks away to a thin tab at the screen's right edge
 * (inside the page's side margin); when the page comes to rest it comes back,
 * unless something tappable is under it then, in which case it stays tucked.
 * Tapping the tab still opens Enyo.
 *
 * Wider screens (≥ 640 px) never tuck: there is room beside the content.
 */
export function useLauncherTuck(launcher: RefObject<HTMLElement | null>, active: boolean, query = '(max-width: 639px)'): boolean {
  const [tucked, setTucked] = useState(false);

  useEffect(() => {
    if (!active || typeof window === 'undefined') { setTucked(false); return; }
    const small = window.matchMedia(query);
    let lastY = window.scrollY;
    let rest = 0;
    let typing = false;

    /** Something the person could tap is under the launcher (its own box, wherever it would sit untucked). */
    const covering = (): boolean => {
      const el = launcher.current;
      if (!el) return false;
      const r = el.getBoundingClientRect();
      // Measure where the untucked button sits, even while it is tucked (its transform moves it).
      const tf = getComputedStyle(el).transform;
      const left = r.left - (tf && tf !== 'none' ? new DOMMatrixReadOnly(tf).m41 : 0);
      const points: [number, number][] = [
        [left + r.width / 2, r.top + r.height / 2],
        [left + 4, r.top + 4], [left + r.width - 4, r.top + 4],
        [left + 4, r.bottom - 4], [left + r.width - 4, r.bottom - 4],
        [left - 8, r.top + r.height / 2],
      ];
      return points.some(([x, y]) => document.elementsFromPoint(x, y).some((hit) => {
        if (el.contains(hit) || hit.closest('[data-enyo-launcher-box]')) return false;
        const t = hit.closest(TAPPABLE);
        return Boolean(t && !(t as HTMLElement).closest('[aria-hidden="true"]') && getComputedStyle(t).visibility !== 'hidden');
      }));
    };

    const settle = () => {
      window.clearTimeout(rest);
      rest = window.setTimeout(() => setTucked(small.matches && (typing || covering())), 180);
    };
    const onScroll = () => {
      if (!small.matches) return;
      const y = window.scrollY;
      if (y > lastY + 4) setTucked(true);
      lastY = y;
      settle();
    };
    const isField = (t: EventTarget | null) => t instanceof HTMLElement && t.matches('input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]),textarea,select,[contenteditable="true"]');
    const onFocusIn = (e: FocusEvent) => { if (isField(e.target) && !launcher.current?.contains(e.target as Node)) { typing = true; if (small.matches) setTucked(true); } };
    const onFocusOut = () => { typing = false; settle(); };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', settle);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    small.addEventListener?.('change', settle);
    // Pages change under it (a form opens, a list loads): look again now and then while it rests.
    const watch = window.setInterval(() => { if (small.matches && !document.hidden) settle(); }, 1500);
    settle();
    return () => {
      window.clearTimeout(rest);
      window.clearInterval(watch);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', settle);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      small.removeEventListener?.('change', settle);
    };
  }, [active, launcher, query]);

  return tucked;
}

/** The tucked look: slid right so only a 12 px tab shows at the screen's edge, inside the page margin. */
export const TUCKED_STYLE = { transform: 'translateX(calc(100% + 1rem + env(safe-area-inset-right) - 12px))', opacity: 0.85 } as const;
