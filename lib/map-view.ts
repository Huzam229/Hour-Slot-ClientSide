import type maplibregl from 'maplibre-gl';

/** Free OpenFreeMap vector style (no key, no account). Used by every map in the app. */
export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
/** [lng, lat] */
export const KARACHI: [number, number] = [67.0011, 24.8607];

/** Distance in metres between two [lng, lat] points. */
export function metres(a: [number, number], b: [number, number]) {
  const R = 6371000;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLng = ((b[0] - a[0]) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[1] * Math.PI) / 180) * Math.cos((b[1] * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** One city's worth of distance: pins further than this from the focus are left out of the framing. */
const CITY_RADIUS_M = 60_000;

/**
 * Which points the map should frame. Fitting every pin means one provider in another city zooms the
 * map out to the whole country and squeezes the local pins into a line. Instead frame one city:
 * around the customer (or searched place) when known, otherwise the city with the most pins.
 * Pins outside it stay on the map; the customer just pans to see them.
 */
export function framePoints(pts: [number, number][], anchor?: [number, number] | null): [number, number][] {
  if (anchor) {
    const near = pts.filter((p) => metres(p, anchor) <= CITY_RADIUS_M);
    if (near.length > 0) return [anchor, ...near];
    // Nothing in the customer's city: show them and the closest pin.
    const closest = pts.reduce<[number, number] | null>(
      (best, p) => (!best || metres(p, anchor) < metres(best, anchor) ? p : best),
      null,
    );
    return closest ? [anchor, closest] : [anchor];
  }
  if (pts.length < 2) return pts;
  let centre = pts[0];
  let bestCount = -1;
  for (const p of pts) {
    const n = pts.filter((q) => metres(p, q) <= CITY_RADIUS_M).length;
    if (n > bestCount) {
      bestCount = n;
      centre = p;
    }
  }
  return pts.filter((p) => metres(p, centre) <= CITY_RADIUS_M);
}

/** Move the camera to frame the given points. */
export function frameMap(map: maplibregl.Map, pts: [number, number][], singleZoom = 14, padding = 70) {
  if (pts.length === 0) return;
  if (pts.length === 1) {
    map.easeTo({ center: pts[0], zoom: singleZoom, duration: 600 });
    return;
  }
  let w = pts[0][0], e = pts[0][0], s = pts[0][1], n = pts[0][1];
  for (const [lng, lat] of pts) {
    w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat);
  }
  const c = map.getContainer();
  const pad = Math.max(10, Math.min(padding, c.clientWidth / 5, c.clientHeight / 5));
  map.fitBounds([[w, s], [e, n]], { padding: pad, maxZoom: 15, duration: 600 });
}

/** One language on the map, like Google: English (or Latin script), falling back to the local name. */
export function applyEnglishLabels(map: maplibregl.Map) {
  for (const layer of map.getStyle().layers || []) {
    if (layer.type !== 'symbol') continue;
    const field = map.getLayoutProperty(layer.id, 'text-field');
    if (!field || !JSON.stringify(field).includes('name')) continue;
    map.setLayoutProperty(layer.id, 'text-field', ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']]);
  }
}

export function escapeHtml(v: string) {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
