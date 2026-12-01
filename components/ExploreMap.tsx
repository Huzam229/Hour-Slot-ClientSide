'use client';

import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { fetchOsmPlaces, osmTagsFor, type OsmPlace } from '@/lib/osm-places';
import { frameMap, framePoints } from '@/lib/map-view';
import styles from './ExploreMap.module.css';

/**
 * Explore map on MapLibre (open source) with OpenFreeMap's free "Liberty" style: vector map with
 * smooth zoom, sharp labels and 3D buildings, no key or account. Blue pills are Duemet providers;
 * grey dots are other businesses from OpenStreetMap (no booking).
 */

const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const KARACHI: [number, number] = [67.0011, 24.8607];
const OTHER_PLACES_MIN_ZOOM = 14;

export interface ExploreMarker {
  id: number;
  lat: number;
  lng: number;
  /** Font Awesome class for the category. */
  icon?: string;
  /** Short text in the pill, e.g. a rating "4.8". */
  badge?: string;
}

interface Props {
  markers: ExploreMarker[];
  userLocation?: { lat: number; lng: number; accuracy?: number } | null;
  /** Shown instead of "You are here" when the point is a searched place. */
  userLocationLabel?: string;
  selectedId?: number | null;
  onMarkerClick?: (id: number) => void;
  onLocate?: () => void;
  locating?: boolean;
  /** Fit the view to all pins when they change. */
  fitMarkers?: boolean;
  /** Fly here at street level whenever `key` changes. */
  focusPoint?: { lat: number; lng: number; key: number } | null;
  /** Category or search text: picks which other places to show. Undefined hides that layer. */
  otherPlacesQuery?: string;
  className?: string;
}

function escapeHtml(v: string) {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function otherPlaceHtml(p: OsmPlace) {
  const lines: string[] = [];
  if (p.kind) lines.push(`<p class="${styles.popLine}">${escapeHtml(p.kind)}</p>`);
  if (p.address) lines.push(`<p class="${styles.popLine}">${escapeHtml(p.address)}</p>`);
  if (p.phone) lines.push(`<p class="${styles.popLine}"><i class="fa-solid fa-phone"></i> ${escapeHtml(p.phone)}</p>`);
  if (p.hours) lines.push(`<p class="${styles.popLine}"><i class="fa-regular fa-clock"></i> ${escapeHtml(p.hours)}</p>`);
  const links = [
    `<a href="https://www.openstreetmap.org/directions?to=${p.lat}%2C${p.lng}" target="_blank" rel="noopener noreferrer">Directions</a>`,
  ];
  if (p.website && /^https?:\/\//i.test(p.website)) {
    links.push(`<a href="${escapeHtml(p.website)}" target="_blank" rel="noopener noreferrer nofollow">Website</a>`);
  }
  return `<div class="${styles.pop}">
    <p class="${styles.popTitle}">${escapeHtml(p.name)}</p>
    ${lines.join('')}
    <p class="${styles.popNote}">Not on Duemet yet, so it can't be booked here.</p>
    <p class="${styles.popLinks}">${links.join(' · ')}</p>
  </div>`;
}

function metres(a: [number, number], b: [number, number]) {
  const R = 6371000;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLng = ((b[0] - a[0]) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a[1] * Math.PI) / 180) * Math.cos((b[1] * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export default function ExploreMap({
  markers,
  userLocation = null,
  userLocationLabel,
  selectedId = null,
  onMarkerClick,
  onLocate,
  locating = false,
  fitMarkers = true,
  focusPoint = null,
  otherPlacesQuery,
  className = '',
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const pinRefs = useRef<maplibregl.Marker[]>([]);
  const youRef = useRef<maplibregl.Marker | null>(null);
  const clickRef = useRef(onMarkerClick);
  const markersRef = useRef(markers);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tilted, setTilted] = useState(false);
  const [showOthers, setShowOthers] = useState(true);
  const [othersHint, setOthersHint] = useState<string | null>(null);
  const othersEnabled = otherPlacesQuery !== undefined;

  useEffect(() => {
    clickRef.current = onMarkerClick;
  }, [onMarkerClick]);
  useEffect(() => {
    markersRef.current = markers;
  }, [markers]);

  // ---- create the map once
  useEffect(() => {
    if (!box.current || mapRef.current) return;
    const first = markersRef.current[0];
    const map = new maplibregl.Map({
      container: box.current,
      style: STYLE_URL,
      center: first ? [first.lng, first.lat] : KARACHI,
      zoom: 12,
      attributionControl: { compact: true },
      dragRotate: true,
      pitchWithRotate: true,
    });
    map.on('load', () => {
      // One language on the map, like Google: English (or Latin script), falling back to the local name.
      for (const layer of map.getStyle().layers || []) {
        if (layer.type !== 'symbol') continue;
        const field = map.getLayoutProperty(layer.id, 'text-field');
        if (!field || !JSON.stringify(field).includes('name')) continue;
        map.setLayoutProperty(layer.id, 'text-field', [
          'coalesce',
          ['get', 'name:en'],
          ['get', 'name_en'],
          ['get', 'name:latin'],
          ['get', 'name'],
        ]);
      }
      map.addSource('others', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'others',
        type: 'circle',
        source: 'others',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 5, 18, 8],
          'circle-color': '#64748b',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
          'circle-opacity': 0.92,
        },
      });
      map.on('click', 'others', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const p = JSON.parse(String(f.properties?.json || '{}')) as OsmPlace;
        new maplibregl.Popup({ offset: 10, maxWidth: '260px', className: styles.popWrap })
          .setLngLat([p.lng, p.lat])
          .setHTML(otherPlaceHtml(p))
          .addTo(map);
      });
      map.on('mouseenter', 'others', () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', 'others', () => (map.getCanvas().style.cursor = ''));
      setReady(true);
    });
    map.on('error', (e) => {
      // A missing tile or font is harmless; only a failed style load leaves the map blank.
      if (!map.isStyleLoaded() && String((e as { error?: Error }).error?.message || '').includes('style')) setFailed(true);
    });
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  // ---- Duemet pins
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    pinRefs.current.forEach((m) => m.remove());
    pinRefs.current = markers.map((m) => {
      const selected = m.id === selectedId;
      // MapLibre positions the outer element with its own transform; the pill's look and hover
      // effects live on the inner button so they never move the pin off its coordinates.
      const el = document.createElement('div');
      el.className = styles.pinHost;
      if (selected) el.style.zIndex = '3';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `${styles.pill} ${selected ? styles.pillOn : ''}`;
      const icon = (m.icon || 'fa-solid fa-store').replace(/[^a-z0-9 -]/gi, '');
      btn.innerHTML = `<i class="${icon}" aria-hidden="true"></i>${m.badge ? `<span>${escapeHtml(m.badge)}</span>` : ''}`;
      btn.setAttribute('aria-label', 'Duemet provider');
      el.appendChild(btn);
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        clickRef.current?.(m.id);
      });
      return new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([m.lng, m.lat]).addTo(map);
    });
  }, [markers, selectedId]);

  // ---- fit the view to the pins (and the customer) when the list changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitMarkers) return;
    const pts: [number, number][] = markers.map((m) => [m.lng, m.lat]);
    const anchor: [number, number] | null = userLocation ? [userLocation.lng, userLocation.lat] : null;
    frameMap(map, framePoints(pts, anchor));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit when the result set changes, not on every hover
  }, [markers, fitMarkers, userLocation?.lat, userLocation?.lng]);

  // ---- the customer's position, or a searched place
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    youRef.current?.remove();
    youRef.current = null;
    if (!userLocation) return;
    const el = document.createElement('div');
    el.className = userLocationLabel ? styles.placePin : styles.you;
    if (userLocationLabel) el.innerHTML = '<i class="fa-solid fa-location-dot" aria-hidden="true"></i>';
    youRef.current = new maplibregl.Marker({ element: el, anchor: userLocationLabel ? 'bottom' : 'center' })
      .setLngLat([userLocation.lng, userLocation.lat])
      .setPopup(
        new maplibregl.Popup({ offset: 14, className: styles.popWrap }).setHTML(
          `<div class="${styles.pop}"><p class="${styles.popTitle}">${
            userLocationLabel ? `Searched place` : 'You are here'
          }</p>${userLocationLabel ? `<p class="${styles.popLine}">${escapeHtml(userLocationLabel)}</p>` : ''}</div>`,
        ),
      )
      .addTo(map);
  }, [userLocation?.lat, userLocation?.lng, userLocationLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- pan to the provider the customer is looking at
  useEffect(() => {
    const map = mapRef.current;
    if (!map || selectedId == null) return;
    const m = markersRef.current.find((x) => x.id === selectedId);
    if (m && !map.getBounds().contains([m.lng, m.lat])) map.easeTo({ center: [m.lng, m.lat], duration: 500 });
  }, [selectedId]);

  // ---- searched place
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusPoint) return;
    map.flyTo({ center: [focusPoint.lng, focusPoint.lat], zoom: 15, duration: 1200, essential: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fly only when a new place is picked
  }, [focusPoint?.key]);

  // ---- other places from OpenStreetMap, loaded when the map stops moving
  const othersTags = othersEnabled ? osmTagsFor(otherPlacesQuery).map((t) => t.join('=')).join(',') : '';
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const src = () => map.getSource('others') as maplibregl.GeoJSONSource | undefined;
    const clear = () => src()?.setData({ type: 'FeatureCollection', features: [] });
    if (!othersEnabled || !showOthers) {
      clear();
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the hint when the layer is switched off
      setOthersHint(null);
      return;
    }
    const tags = othersTags.split(',').map((t) => t.split('=') as [string, string]);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let ctrl: AbortController | null = null;
    let inflightKey: string | null = null;

    const run = async () => {
      if (map.getZoom() < OTHER_PLACES_MIN_ZOOM) {
        ctrl?.abort();
        inflightKey = null;
        clear();
        setOthersHint('Zoom in to see other places');
        return;
      }
      const b = map.getBounds();
      const key = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((n) => n.toFixed(3)).join(',');
      if (key === inflightKey) return;
      inflightKey = key;
      setOthersHint('Loading other places…');
      ctrl?.abort();
      ctrl = new AbortController();
      try {
        const places = await fetchOsmPlaces([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()], tags, ctrl.signal);
        const own: [number, number][] = markersRef.current.map((m) => [m.lng, m.lat]);
        const features = places
          .filter((p) => !own.some((o) => metres(o, [p.lng, p.lat]) < 40))
          .map((p) => ({
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] },
            properties: { json: JSON.stringify(p) },
          }));
        src()?.setData({ type: 'FeatureCollection', features });
        setOthersHint(places.length === 0 ? 'No other places listed here' : null);
        inflightKey = null;
      } catch (e) {
        if ((e as { name?: string })?.name === 'AbortError') return;
        inflightKey = null;
        setOthersHint('Other places are unavailable right now');
      }
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, 800);
    };
    schedule();
    map.on('moveend', schedule);
    return () => {
      map.off('moveend', schedule);
      if (timer) clearTimeout(timer);
      ctrl?.abort();
    };
  }, [ready, othersEnabled, showOthers, othersTags]);

  const toggleTilt = () => {
    const map = mapRef.current;
    if (!map) return;
    const next = !tilted;
    setTilted(next);
    map.easeTo({ pitch: next ? 55 : 0, bearing: next ? -15 : 0, zoom: next ? Math.max(map.getZoom(), 16) : map.getZoom(), duration: 800 });
  };

  return (
    <div className={`${styles.wrap} ${className}`}>
      <div ref={box} className={styles.map} />
      {failed && (
        <div className={styles.failed}>
          <i className="fa-solid fa-map-location-dot" aria-hidden /> The map could not load. Check your connection.
        </div>
      )}

      <div className={styles.controls}>
        {onLocate && (
          <button type="button" className={styles.ctrl} onClick={onLocate} disabled={locating} aria-label="Use my location" title="Show my location">
            <i className={`fa-solid ${locating ? 'fa-spinner fa-spin' : 'fa-location-crosshairs'}`} />
          </button>
        )}
        <button type="button" className={styles.ctrl} aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}>+</button>
        <button type="button" className={styles.ctrl} aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}>−</button>
        <button
          type="button"
          className={`${styles.ctrl} ${tilted ? styles.ctrlOn : ''}`}
          aria-label={tilted ? 'Flat view' : '3D view'}
          aria-pressed={tilted}
          title={tilted ? 'Flat view' : '3D buildings'}
          onClick={toggleTilt}
        >
          <span className={styles.ctrlText}>{tilted ? '2D' : '3D'}</span>
        </button>
      </div>

      {othersEnabled && (
        <div className={styles.legend}>
          <span><i className={styles.dotBlue} /> Book on Duemet</span>
          <button
            type="button"
            className={`${styles.legendToggle} ${showOthers ? styles.legendToggleOn : ''}`}
            onClick={() => setShowOthers((v) => !v)}
            aria-pressed={showOthers}
          >
            <i className={styles.dotGrey} /> Other places {showOthers ? 'on' : 'off'}
          </button>
          {showOthers && othersHint && <span className={styles.hint}>{othersHint}</span>}
        </div>
      )}
    </div>
  );
}
