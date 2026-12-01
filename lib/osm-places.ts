/**
 * Other businesses on the map from OpenStreetMap (free, no key). Read through the public Overpass
 * API, which allows light fair use. Searches only run when zoomed in to street level and are cached
 * per area. OpenStreetMap has no ratings or reviews; these places are shown as plain pins with
 * their name, address, phone, opening hours and directions, never with a profile or booking.
 */

export interface OsmPlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind?: string;
  address?: string;
  phone?: string;
  hours?: string;
  website?: string;
}

/** Public Overpass servers, tried in order; any one can be busy or refuse a network. */
const OVERPASS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
let preferred = 0;
const PER_SERVER_TIMEOUT_MS = 15000;

/** OpenStreetMap tags per kind of service. Matched by keyword on the category or search text. */
const RULES: { words: string[]; tags: [string, string][] }[] = [
  { words: ['barber', 'hair', 'salon', 'beauty', 'nail', 'makeup', 'bridal'], tags: [['shop', 'hairdresser'], ['shop', 'beauty'], ['shop', 'cosmetics']] },
  { words: ['spa', 'massage', 'wellness'], tags: [['shop', 'massage'], ['leisure', 'spa'], ['shop', 'beauty']] },
  { words: ['fitness', 'gym', 'yoga', 'trainer'], tags: [['leisure', 'fitness_centre'], ['leisure', 'sports_centre']] },
  { words: ['dent'], tags: [['amenity', 'dentist'], ['healthcare', 'dentist']] },
  { words: ['health', 'medical', 'clinic', 'doctor', 'physio', 'skin'], tags: [['amenity', 'clinic'], ['amenity', 'doctors'], ['amenity', 'dentist'], ['healthcare', 'physiotherapist']] },
  { words: ['pet', 'vet', 'dog', 'groom'], tags: [['amenity', 'veterinary'], ['shop', 'pet'], ['shop', 'pet_grooming']] },
  { words: ['car', 'auto', 'mechanic'], tags: [['shop', 'car_repair'], ['amenity', 'car_wash']] },
  { words: ['laundry', 'clean'], tags: [['shop', 'laundry'], ['shop', 'dry_cleaning']] },
  { words: ['home', 'repair', 'plumb', 'electric', 'paint', 'handyman'], tags: [['craft', 'plumber'], ['craft', 'electrician'], ['craft', 'painter'], ['craft', 'carpenter']] },
];

const DEFAULT_TAGS: [string, string][] = [
  ['shop', 'hairdresser'], ['shop', 'beauty'], ['shop', 'massage'], ['leisure', 'fitness_centre'],
  ['amenity', 'dentist'], ['amenity', 'clinic'], ['amenity', 'doctors'], ['amenity', 'veterinary'],
];

const LABELS: Record<string, string> = {
  hairdresser: 'Hair salon', beauty: 'Beauty salon', cosmetics: 'Beauty shop', massage: 'Massage', spa: 'Spa',
  fitness_centre: 'Gym', sports_centre: 'Sports centre', dentist: 'Dentist', clinic: 'Clinic', doctors: 'Doctor',
  physiotherapist: 'Physiotherapy', veterinary: 'Vet', pet: 'Pet shop', pet_grooming: 'Pet grooming',
  car_repair: 'Car repair', car_wash: 'Car wash', laundry: 'Laundry', dry_cleaning: 'Dry cleaning',
  plumber: 'Plumber', electrician: 'Electrician', painter: 'Painter', carpenter: 'Carpenter',
};

export function osmTagsFor(query: string | null | undefined): [string, string][] {
  const q = (query || '').toLowerCase();
  if (!q.trim()) return DEFAULT_TAGS;
  for (const rule of RULES) {
    if (rule.words.some((w) => q.includes(w))) return rule.tags;
  }
  return DEFAULT_TAGS;
}

const cache = new Map<string, OsmPlace[]>();

/** Named businesses of the given kinds inside a bounding box (south, west, north, east). */
export async function fetchOsmPlaces(
  bbox: [number, number, number, number],
  tags: [string, string][],
  signal?: AbortSignal,
): Promise<OsmPlace[]> {
  // Round the box so small pans reuse the cache.
  const r = (n: number) => Math.round(n * 200) / 200;
  const box = [r(bbox[0]) - 0.005, r(bbox[1]) - 0.005, r(bbox[2]) + 0.005, r(bbox[3]) + 0.005];
  const key = `${box.join(',')}|${tags.map((t) => t.join('=')).join(',')}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const b = box.map((n) => n.toFixed(4)).join(',');
  const parts = tags.map(([k, v]) => `nwr["${k}"="${v}"]["name"](${b});`).join('');
  const query = `[out:json][timeout:20];(${parts});out center tags 150;`;
  type Element = { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };
  let json: { elements: Element[] } | null = null;
  let lastError: unknown = null;
  for (let i = 0; i < OVERPASS.length && !json; i++) {
    const idx = (preferred + i) % OVERPASS.length;
    // A slow server is skipped after a few seconds instead of keeping the customer waiting.
    const local = new AbortController();
    const onOuterAbort = () => local.abort();
    signal?.addEventListener('abort', onOuterAbort);
    const timer = setTimeout(() => local.abort(), PER_SERVER_TIMEOUT_MS);
    try {
      const res = await fetch(OVERPASS[idx], {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        signal: local.signal,
      });
      if (!res.ok) throw new Error(`Map data service returned ${res.status}`);
      json = (await res.json()) as { elements: Element[] };
      preferred = idx; // stick with the server that answered
    } catch (e) {
      if (signal?.aborted) throw e;
      lastError = e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onOuterAbort);
    }
  }
  if (!json) throw lastError instanceof Error ? lastError : new Error('Map data service unavailable');
  const places: OsmPlace[] = [];
  for (const el of json.elements || []) {
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    const t = el.tags || {};
    if (lat == null || lng == null || !t.name) continue;
    const kindTag = t.shop || t.amenity || t.leisure || t.healthcare || t.craft || '';
    const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
    const address = [street, t['addr:suburb'] || t['addr:district'], t['addr:city']].filter(Boolean).join(', ');
    places.push({
      id: `${el.type}/${el.id}`,
      name: t['name:en'] || t.name,
      lat,
      lng,
      kind: LABELS[kindTag] || (kindTag ? kindTag.replace(/_/g, ' ') : undefined),
      address: address || undefined,
      phone: t.phone || t['contact:phone'] || undefined,
      hours: t.opening_hours || undefined,
      website: t.website || t['contact:website'] || undefined,
    });
  }
  cache.set(key, places);
  return places;
}
