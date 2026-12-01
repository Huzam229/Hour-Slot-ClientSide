'use client';

import { useEffect } from 'react';

/**
 * App-wide smooth scrolling for horizontal rows (category chips, carousels, tab strips).
 * Mark a scrollable row with `data-hscroll` and, on desktop:
 * - the mouse wheel glides it sideways instead of jumping ~100px per notch;
 * - click-and-drag scrolls it (a drag never fires the click under the mouse).
 * Touch and trackpads keep native scrolling. At either end the wheel scrolls the page again.
 * Rows that run their own drag (data-hscroll="wheel") only get the wheel part.
 */
type State = { target: number; frame: number };

export default function SmoothHScroll() {
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const states = new WeakMap<HTMLElement, State>();
    const stateOf = (el: HTMLElement) => {
      let s = states.get(el);
      if (!s) {
        s = { target: el.scrollLeft, frame: 0 };
        states.set(el, s);
      }
      return s;
    };
    const max = (el: HTMLElement) => el.scrollWidth - el.clientWidth;

    const glide = (el: HTMLElement, x: number) => {
      const s = stateOf(el);
      s.target = Math.max(0, Math.min(max(el), x));
      if (reduced) {
        el.scrollLeft = s.target;
        return;
      }
      if (s.frame) return;
      let last = performance.now();
      const step = (t: number) => {
        const dt = Math.min(48, t - last);
        last = t;
        const diff = s.target - el.scrollLeft;
        if (Math.abs(diff) < 0.6) {
          el.scrollLeft = s.target;
          s.frame = 0;
          return;
        }
        // Frame-rate independent ease-out.
        el.scrollLeft += diff * (1 - Math.pow(0.82, dt / 16.7));
        s.frame = requestAnimationFrame(step);
      };
      s.frame = requestAnimationFrame(step);
    };

    const rowFrom = (t: EventTarget | null) =>
      (t instanceof Element ? t.closest<HTMLElement>('[data-hscroll]') : null);

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      const el = rowFrom(e.target);
      if (!el || max(el) <= 0) return;
      // Trackpad sideways swipes are already smooth.
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1;
      const delta = e.deltaY * unit;
      const s = stateOf(el);
      const from = s.frame ? s.target : el.scrollLeft;
      if ((delta < 0 && from <= 0) || (delta > 0 && from >= max(el) - 1)) return; // hand back to the page
      e.preventDefault();
      glide(el, from + delta);
    };

    let drag: { el: HTMLElement; x: number; left: number; moved: boolean } | null = null;
    let swallowClick = false;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      const el = rowFrom(e.target);
      if (!el || el.dataset.hscroll === 'wheel' || max(el) <= 0) return;
      const s = stateOf(el);
      cancelAnimationFrame(s.frame);
      s.frame = 0;
      drag = { el, x: e.clientX, left: el.scrollLeft, moved: false };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 5) return;
      drag.moved = true;
      drag.el.style.cursor = 'grabbing';
      drag.el.style.userSelect = 'none';
      drag.el.scrollLeft = drag.left - dx;
      stateOf(drag.el).target = drag.el.scrollLeft;
    };
    const onUp = () => {
      if (!drag) return;
      swallowClick = drag.moved;
      drag.el.style.cursor = '';
      drag.el.style.userSelect = '';
      drag = null;
      setTimeout(() => { swallowClick = false; }, 0);
    };
    const onClick = (e: MouseEvent) => {
      if (swallowClick && rowFrom(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        swallowClick = false;
      }
    };

    document.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('wheel', onWheel);
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.removeEventListener('click', onClick, true);
    };
  }, []);

  return null;
}
