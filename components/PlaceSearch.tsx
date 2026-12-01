'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';
import styles from './PlaceSearch.module.css';

export interface PlacePick {
  lat: number;
  lon: number;
  /** Short name for the chip, e.g. "Clifton, Karachi". */
  label: string;
}

type NominatimRow = { lat: string; lon: string; display_name: string; type?: string; class?: string };

/** "Gulberg III, Lahore, Punjab, Pakistan" -> title "Gulberg III", detail "Lahore, Punjab, Pakistan". */
function split(display: string) {
  const parts = display.split(',').map((p) => p.trim()).filter(Boolean);
  return { title: parts[0] || display, detail: parts.slice(1).join(', ') };
}

function shortLabel(display: string) {
  const parts = display.split(',').map((p) => p.trim()).filter(Boolean);
  return parts.slice(0, 2).join(', ');
}

/**
 * Search any place on the free OpenStreetMap place search (through our backend, which caches and
 * keeps to the one-request-a-second rule). Suggestions appear after a short pause in typing.
 */
export default function PlaceSearch({ onPick, className }: { onPick: (p: PlacePick) => void; className?: string }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<NominatimRow[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  async function lookup(text: string) {
    const mine = ++seq.current;
    setBusy(true);
    setNote(null);
    try {
      const res = await apiFetch<NominatimRow[]>(`/api/public/geocode?limit=5&q=${encodeURIComponent(text)}`, { skipAuth: true });
      if (mine !== seq.current) return;
      // The same mall or area often comes back as several map objects; keep one per name and spot.
      const seen = new Set<string>();
      const unique = (res || []).filter((r) => {
        const key = `${split(r.display_name).title.toLowerCase()}|${Number(r.lat).toFixed(2)},${Number(r.lon).toFixed(2)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      setRows(unique);
      setActive(-1);
      setOpen(true);
      if (unique.length === 0) setNote('No place found. Try adding the city.');
    } catch {
      if (mine !== seq.current) return;
      setRows([]);
      setOpen(true);
      setNote('Place search is busy. Try again in a moment.');
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }

  function onChange(text: string) {
    setQ(text);
    if (timer.current) clearTimeout(timer.current);
    if (text.trim().length < 3) {
      seq.current++;
      setRows([]);
      setOpen(false);
      setBusy(false);
      return;
    }
    // Wait for a pause in typing: the free service allows about one search a second.
    timer.current = setTimeout(() => lookup(text.trim()), 700);
  }

  function pick(r: NominatimRow) {
    const lat = Number(r.lat);
    const lon = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    setQ(shortLabel(r.display_name));
    setOpen(false);
    onPick({ lat, lon, label: shortLabel(r.display_name) });
  }

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <div ref={box} className={`${styles.wrap} ${className || ''}`}>
      <form
        className={styles.bar}
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (active >= 0 && rows[active]) pick(rows[active]);
          else if (rows[0] && open) pick(rows[0]);
          else if (q.trim().length >= 3) lookup(q.trim());
        }}
      >
        <i className={`fa-solid ${busy ? 'fa-spinner fa-spin' : 'fa-map-location-dot'}`} aria-hidden />
        <input
          value={q}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => rows.length > 0 && setOpen(true)}
          onKeyDown={(e) => {
            if (!open || rows.length === 0) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(rows.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          placeholder="Search any place: area, street, landmark"
          role="combobox"
          aria-label="Search any place on the map"
          aria-autocomplete="list"
          aria-expanded={open}
        />
        {q && (
          <button
            type="button"
            className={styles.clear}
            aria-label="Clear place search"
            onClick={() => {
              seq.current++;
              setQ('');
              setRows([]);
              setOpen(false);
              setBusy(false);
            }}
          >
            <i className="fa-solid fa-xmark" />
          </button>
        )}
      </form>
      {open && (rows.length > 0 || note) && (
        <ul className={styles.list} role="listbox">
          {rows.map((r, i) => {
            const { title, detail } = split(r.display_name);
            return (
              <li key={`${r.lat},${r.lon},${i}`} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  className={`${styles.item} ${i === active ? styles.itemOn : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(r)}
                >
                  <i className="fa-solid fa-location-dot" aria-hidden />
                  <span>
                    <strong>{title}</strong>
                    {detail && <em>{detail}</em>}
                  </span>
                </button>
              </li>
            );
          })}
          {note && <li className={styles.note}>{note}</li>}
          <li className={styles.credit}>Places from OpenStreetMap</li>
        </ul>
      )}
    </div>
  );
}
