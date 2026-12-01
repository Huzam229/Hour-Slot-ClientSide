'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { applyEnglishLabels, escapeHtml, frameMap, framePoints, KARACHI, MAP_STYLE_URL } from '@/lib/map-view';
import styles from './LocationMap.module.css';

/**
 * Maps outside Explore (branches, business page, registration, onboarding, service areas).
 * Same free MapLibre + OpenFreeMap look as Explore; no key or account.
 */

export interface MapMarker {
  id?: string | number;
  lat: number;
  lng: number;
  label?: string;
  /** Font Awesome class (e.g. "fa-solid fa-scissors"). Turns the pin into a pill. */
  icon?: string;
  /** Short text shown in the pill next to the icon, e.g. a rating "4.8". */
  badge?: string;
}

interface LocationMapProps {
  markers: MapMarker[];
  /** Live GPS pin, drawn distinctly from business markers. */
  userLocation?: { lat: number; lng: number; accuracy?: number } | null;
  locating?: boolean;
  height?: number | string;
  zoom?: number;
  className?: string;
  /** When true, frame the pins (one city's worth) whenever they change. */
  fitMarkers?: boolean;
  selectedId?: string | number | null;
  onMarkerClick?: (id: string | number) => void;
  showControls?: boolean;
  onLocate?: () => void;
  scrollWheelZoom?: boolean;
}

const PIN_SVG = (fill: string) =>
  `<svg viewBox="0 0 24 36" width="24" height="36" aria-hidden="true"><path d="M12 0C5.373 0 0 5.373 0 12c0 9.5 12 24 12 24s12-14.5 12-24C24 5.373 18.627 0 12 0z" fill="${fill}"/><circle cx="12" cy="12" r="4.4" fill="#fff"/></svg>`;

function idsMatch(a: string | number | null | undefined, b: string | number | null | undefined) {
  return a != null && b != null && String(a) === String(b);
}

// Labels contain business-controlled text. Split on the <br> separators callers add, then escape every part.
function infoHtml(label: string) {
  const parts = label
    .split(/<br\s*\/?>/i)
    .map((p) => p.replace(/<\/?strong>/gi, '').trim())
    .filter(Boolean);
  const title = escapeHtml(parts[0] || label);
  return `<div class="${styles.infoCard}"><p class="${styles.infoTitle}">${title}</p>${parts
    .slice(1)
    .map((l) => `<p class="${styles.infoLine}">${escapeHtml(l)}</p>`)
    .join('')}</div>`;
}

function isRealPoint(lat: number, lng: number) {
  return Number.isFinite(lat) && Number.isFinite(lng) && (Math.abs(lat) >= 0.0001 || Math.abs(lng) >= 0.0001);
}

function createMap(container: HTMLDivElement, center: [number, number], zoom: number, scrollZoom: boolean, onFail: () => void) {
  const map = new maplibregl.Map({
    container,
    style: MAP_STYLE_URL,
    center,
    zoom,
    scrollZoom,
    attributionControl: { compact: true },
    cooperativeGestures: false,
  });
  map.on('load', () => applyEnglishLabels(map));
  map.on('error', (e) => {
    if (!map.isStyleLoaded() && String((e as { error?: Error }).error?.message || '').includes('style')) onFail();
  });
  return map;
}

/** Read-only map showing one or more pins. */
export default function LocationMap({
  markers,
  userLocation = null,
  locating = false,
  height = 280,
  zoom = 13,
  className = '',
  fitMarkers = true,
  selectedId = null,
  onMarkerClick,
  showControls = false,
  onLocate,
  scrollWheelZoom = false,
}: LocationMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const pinRefs = useRef<maplibregl.Marker[]>([]);
  const youRef = useRef<maplibregl.Marker | null>(null);
  const clickRef = useRef(onMarkerClick);
  const markersRef = useRef(markers);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    clickRef.current = onMarkerClick;
  }, [onMarkerClick]);
  useEffect(() => {
    markersRef.current = markers;
  }, [markers]);

  useEffect(() => {
    if (!box.current || mapRef.current) return;
    const first = markersRef.current.find((m) => isRealPoint(m.lat, m.lng));
    const map = createMap(box.current, first ? [first.lng, first.lat] : KARACHI, zoom, scrollWheelZoom, () => setFailed(true));
    if (!showControls) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    mapRef.current = map;
    map.on('load', () => setReady(true));
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- create once
  }, []);

  // pins
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    pinRefs.current.forEach((m) => m.remove());
    pinRefs.current = [];
    for (const m of markers) {
      if (!isRealPoint(m.lat, m.lng)) continue;
      const selected = idsMatch(m.id, selectedId);
      // MapLibre owns the host's position and transform; looks and hover effects go on the inner button.
      const host = document.createElement('div');
      host.className = m.icon ? styles.pinHost : '';
      if (selected) host.style.zIndex = '3';
      const el = document.createElement('button');
      el.type = 'button';
      host.appendChild(el);
      el.setAttribute('aria-label', m.label ? m.label.replace(/<[^>]*>/g, ' ').trim() : 'Location');
      if (m.icon) {
        el.className = `${styles.pill} ${selected ? styles.pillOn : ''}`;
        const icon = m.icon.replace(/[^a-z0-9 -]/gi, '');
        el.innerHTML = `<i class="${icon}" aria-hidden="true"></i>${m.badge ? `<span>${escapeHtml(m.badge)}</span>` : ''}`;
      } else {
        el.className = `${styles.pin} ${selected ? styles.pinOn : ''}`;
        el.style.border = '0';
        el.style.background = 'none';
        el.style.padding = '0';
        el.innerHTML = PIN_SVG(selected ? '#1d4ed8' : '#2563eb');
      }
      const marker = new maplibregl.Marker({ element: host, anchor: 'bottom' }).setLngLat([m.lng, m.lat]);
      if (m.label) {
        marker.setPopup(new maplibregl.Popup({ offset: 30, maxWidth: '260px', className: styles.popWrap }).setHTML(infoHtml(m.label)));
      }
      el.addEventListener('click', () => {
        if (m.id != null) clickRef.current?.(m.id);
      });
      marker.addTo(map);
      if (selected && m.label && !marker.getPopup()?.isOpen()) marker.togglePopup();
      pinRefs.current.push(marker);
    }
  }, [ready, markers, selectedId]);

  // camera
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const pts: [number, number][] = markers.filter((m) => isRealPoint(m.lat, m.lng)).map((m) => [m.lng, m.lat]);
    const anchor: [number, number] | null = userLocation ? [userLocation.lng, userLocation.lat] : null;
    if (pts.length === 1 && !anchor) {
      map.easeTo({ center: pts[0], zoom, duration: 400 });
    } else if (fitMarkers) {
      frameMap(map, framePoints(pts, anchor), zoom);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit when the pin set changes, not on hover
  }, [ready, markers, fitMarkers, zoom, userLocation?.lat, userLocation?.lng]);

  // customer position
  useEffect(() => {
    const map = mapRef.current;
    youRef.current?.remove();
    youRef.current = null;
    if (!ready || !map || !userLocation || !isRealPoint(userLocation.lat, userLocation.lng)) return;
    const el = document.createElement('div');
    el.className = styles.you;
    el.title = 'You are here';
    youRef.current = new maplibregl.Marker({ element: el }).setLngLat([userLocation.lng, userLocation.lat]).addTo(map);
  }, [ready, userLocation?.lat, userLocation?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const heightStyle = typeof height === 'number' ? `${height}px` : height;

  return (
    <div className={`${styles.mapWrap} ${className}`} style={{ height: heightStyle }}>
      <div ref={box} className={styles.map} />
      {failed && <div className={styles.failed}>The map could not load. Check your connection and refresh.</div>}
      {showControls && (
        <div className={styles.controls}>
          <button type="button" className={styles.ctrlBtn} aria-label="Use my location" title="Show my location" onClick={() => onLocate?.()} disabled={locating}>
            <i className={`fa-solid ${locating ? 'fa-spinner fa-spin' : 'fa-location-crosshairs'}`} />
          </button>
          <button type="button" className={styles.ctrlBtn} aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}>+</button>
          <button type="button" className={styles.ctrlBtn} aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}>−</button>
        </div>
      )}
    </div>
  );
}

interface LocationPickerProps {
  address: string;
  latitude: number;
  longitude: number;
  onAddressChange: (address: string) => void;
  onCoordinatesChange: (lat: number, lng: number) => void;
  height?: number;
  /** When true, keep the provided coordinates instead of geocoding the address on open. */
  skipInitialGeocode?: boolean;
}

/**
 * Interactive map picker: type an address to geocode + pin,
 * drag the pin, click the map, or edit lat/lng for precise coordinates.
 */
export function LocationPicker({
  address,
  latitude,
  longitude,
  onAddressChange,
  onCoordinatesChange,
  height = 260,
  skipInitialGeocode = false,
}: LocationPickerProps) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const geocodeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNextGeocode = useRef(skipInitialGeocode || (Number.isFinite(latitude) && Number.isFinite(longitude)));
  const seededAddress = useRef(address);
  const changeRef = useRef(onCoordinatesChange);
  const [geocoding, setGeocoding] = useState(false);
  const [geoHint, setGeoHint] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    changeRef.current = onCoordinatesChange;
  }, [onCoordinatesChange]);

  const setMarkerPosition = useCallback((lat: number, lng: number, pan = true) => {
    const map = mapRef.current;
    if (!map) return;
    if (!markerRef.current) {
      const marker = new maplibregl.Marker({ color: '#2563eb', draggable: true }).setLngLat([lng, lat]).addTo(map);
      marker.on('dragend', () => {
        const p = marker.getLngLat();
        skipNextGeocode.current = true;
        changeRef.current(Number(p.lat.toFixed(6)), Number(p.lng.toFixed(6)));
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLngLat([lng, lat]);
    }
    if (pan) map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 14), duration: 400 });
  }, []);

  useEffect(() => {
    if (!box.current || mapRef.current) return;
    const startLat = Number.isFinite(latitude) ? latitude : KARACHI[1];
    const startLng = Number.isFinite(longitude) ? longitude : KARACHI[0];
    const map = createMap(box.current, [startLng, startLat], 14, true, () => setFailed(true));
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('click', (e) => {
      skipNextGeocode.current = true;
      changeRef.current(Number(e.lngLat.lat.toFixed(6)), Number(e.lngLat.lng.toFixed(6)));
    });
    mapRef.current = map;
    setMarkerPosition(startLat, startLng, false);
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- create once
  }, []);

  useEffect(() => {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    setMarkerPosition(latitude, longitude, true);
  }, [latitude, longitude, setMarkerPosition]);

  const geocodeAddress = useCallback(async (query: string) => {
    if (!query.trim() || query.trim().length < 4) return;
    setGeocoding(true);
    setGeoHint(null);
    try {
      const res = await fetch(`/api/public/geocode?q=${encodeURIComponent(query.trim())}`, { headers: { Accept: 'application/json' } });
      const data = (await res.json()) as { lat: string; lon: string }[];
      if (data?.[0]) {
        skipNextGeocode.current = true;
        changeRef.current(Number(Number(data[0].lat).toFixed(6)), Number(Number(data[0].lon).toFixed(6)));
        setGeoHint('Pinned from address — drag the marker to fine-tune.');
      } else {
        setGeoHint('No match found. Type a fuller address or place the pin manually.');
      }
    } catch {
      setGeoHint('Geocoding failed. Set the pin on the map or enter coordinates.');
    } finally {
      setGeocoding(false);
    }
  }, []);

  useEffect(() => {
    if (skipNextGeocode.current) {
      skipNextGeocode.current = false;
      return;
    }
    if (skipInitialGeocode && address === seededAddress.current) return;
    if (geocodeTimer.current) clearTimeout(geocodeTimer.current);
    geocodeTimer.current = setTimeout(() => geocodeAddress(address), 1200);
    return () => {
      if (geocodeTimer.current) clearTimeout(geocodeTimer.current);
    };
  }, [address, geocodeAddress, skipInitialGeocode]);

  return (
    <div className={styles.picker}>
      <div className="form-group">
        <label className="form-label" htmlFor="map-address">Address / location</label>
        <input
          id="map-address"
          type="text"
          className="input-field"
          value={address}
          onChange={(e) => onAddressChange(e.target.value)}
          placeholder="Start typing an address…"
          autoComplete="street-address"
        />
        <span className={styles.hint}>
          {geocoding ? 'Looking up location…' : geoHint || 'Map updates when you pause typing. Drag the pin or tap the map for accuracy.'}
        </span>
      </div>

      <div className={styles.pickerMap} style={{ height }} aria-label="Location map">
        <div ref={box} className={styles.map} />
        {failed && <div className={styles.failed}>The map could not load. You can still type the coordinates below.</div>}
      </div>

      <div className={styles.coordsRow}>
        <div className="form-group">
          <label className="form-label" htmlFor="map-lat">Latitude</label>
          <input
            id="map-lat"
            type="number"
            step="0.000001"
            className="input-field"
            value={Number.isFinite(latitude) ? latitude : ''}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (Number.isFinite(v)) {
                skipNextGeocode.current = true;
                onCoordinatesChange(v, longitude);
              }
            }}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="map-lng">Longitude</label>
          <input
            id="map-lng"
            type="number"
            step="0.000001"
            className="input-field"
            value={Number.isFinite(longitude) ? longitude : ''}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (Number.isFinite(v)) {
                skipNextGeocode.current = true;
                onCoordinatesChange(latitude, v);
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}
