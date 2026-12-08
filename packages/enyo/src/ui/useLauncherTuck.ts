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
    // Staff pages scroll inside <main>, not the window: follow whatever scrolls (capture), each with its own last position.
    const lastY = new WeakMap<object, number>();
    const yOf = (t: EventTarget | null): [object, number] => (t instanceof Element ? [t, t.scrollTop] : [document, window.scrollY]);
    let rest = 0;
    let typing = false;

    /** Something the person could tap is under the launcher (its own box, wherever it would sit untucked). */
    const covering = (): boolean => {
      const el = launcher.current;
      if (!el) return false;
      // Where the untucked button sits, even while it is tucked: from layout, which ignores its `translate`
      // (the computed `translate` keeps its calc(100% …) text, so it cannot be read back as pixels).
      const r = untucked(el);
      const points: [number, number][] = [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + 4, r.top + 4], [r.left + r.width - 4, r.top + 4],
        [r.left + 4, r.bottom - 4], [r.left + r.width - 4, r.bottom - 4],
        [r.left - 8, r.top + r.height / 2],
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
    const onScroll = (e: Event) => {
      if (!small.matches) return;
      const [key, y] = yOf(e.target);
      if (y > (lastY.get(key) ?? 0) + 4) setTucked(true);
      lastY.set(key, y);
      settle();
    };
    const isField = (t: EventTarget | null) => t instanceof HTMLElement && t.matches('input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]),textarea,select,[contenteditable="true"]');
    const onFocusIn = (e: FocusEvent) => { if (isField(e.target) && !launcher.current?.contains(e.target as Node)) { typing = true; if (small.matches) setTucked(true); } };
    const onFocusOut = () => { typing = false; settle(); };

    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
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
      document.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', settle);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      small.removeEventListener?.('change', settle);
    };
  }, [active, launcher, query]);

  return tucked;
}

/** The element's box on screen as laid out, before any transform or translate (offsets ignore both). */
function untucked(el: HTMLElement): { left: number; top: number; width: number; height: number; bottom: number } {
  let x = 0;
  let y = 0;
  let fixed = false;
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) {
    x += n.offsetLeft + (n === el ? 0 : n.clientLeft);
    y += n.offsetTop + (n === el ? 0 : n.clientTop);
    if (getComputedStyle(n).position === 'fixed') { fixed = true; break; }
  }
  if (!fixed) { x -= window.scrollX; y -= window.scrollY; }
  return { left: x, top: y, width: el.offsetWidth, height: el.offsetHeight, bottom: y + el.offsetHeight };
}

/**
 * The tucked look: slid right so only a 12 px tab shows at the screen's edge, inside the page margin.
 * It uses the separate `translate` property, not `transform`, and switches off any entrance
 * animation: an animation that holds its last frame (e.g. `ejo-rise`, fill-mode both) wins over
 * inline `transform` and `opacity`, which left the button in place while marked tucked.
 */
export const TUCKED_STYLE = { translate: 'calc(100% + 1rem + env(safe-area-inset-right) - 12px) 0', opacity: 0.85, animation: 'none' } as const;
