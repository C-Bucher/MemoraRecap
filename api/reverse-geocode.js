import { metric } from '@vercel/functions';
import { getReadyDb, isDbConfigured } from './_lib/db.js';
import { jsonResponse } from './_lib/http.js';

const BR_STATE_MAP = {
  Acre: 'AC', Alagoas: 'AL', 'Amapá': 'AP', Amazonas: 'AM', Bahia: 'BA',
  'Ceará': 'CE', 'Distrito Federal': 'DF', 'Espírito Santo': 'ES', 'Goiás': 'GO',
  'Maranhão': 'MA', 'Mato Grosso': 'MT', 'Mato Grosso do Sul': 'MS', 'Minas Gerais': 'MG',
  'Pará': 'PA', 'Paraíba': 'PB', 'Paraná': 'PR', Pernambuco: 'PE', 'Piauí': 'PI',
  'Rio de Janeiro': 'RJ', 'Rio Grande do Norte': 'RN', 'Rio Grande do Sul': 'RS',
  'Rondônia': 'RO', Roraima: 'RR', 'Santa Catarina': 'SC', 'São Paulo': 'SP',
  Sergipe: 'SE', Tocantins: 'TO',
};

function formatNominatimLocation(geo) {
  const a = geo?.address;
  if (!a) return null;

  const city = a.city || a.town || a.municipality || a.village || a.county || '';
  const spot =
    a.tourism ||
    a.leisure ||
    a.natural ||
    a.beach ||
    a.suburb ||
    a.neighbourhood ||
    a.city_district ||
    '';

  const countryCode = String(a.country_code || '').toLowerCase();
  const isoSub = String(a['ISO3166-2-lvl4'] || '');

  let region = '';
  if (countryCode === 'br' && /^BR-([A-Z]{2})$/.test(isoSub)) {
    region = isoSub.slice(3);
  } else if (countryCode === 'br' && a.state) {
    region = BR_STATE_MAP[a.state] || a.state;
  } else if (a.country) {
    region = a.country;
  } else if (a.state) {
    region = a.state;
  }

  const cleanSpot = String(spot).trim();
  const cleanCity = String(city).trim();

  if (cleanSpot && cleanCity && cleanSpot.toLowerCase() !== cleanCity.toLowerCase()) {
    const full =
      region && countryCode === 'br'
        ? `${cleanSpot}, ${cleanCity} - ${region}`
        : `${cleanSpot}, ${cleanCity}`;
    if (full.length <= 48) return full;
  }

  if (cleanCity && region) return `${cleanCity}, ${region}`;
  if (cleanCity) return cleanCity;
  if (cleanSpot && region) return `${cleanSpot}, ${region}`;
  if (cleanSpot) return cleanSpot;

  if (geo.display_name) {
    return String(geo.display_name)
      .split(',')
      .slice(0, 2)
      .join(',')
      .trim();
  }
  return null;
}

export async function GET(request) {
  const startedAt = performance.now();
  try {
    const reqUrl = new URL(request.url);
    const lat = Number(reqUrl.searchParams.get('lat'));
    const lon = Number(reqUrl.searchParams.get('lon'));

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      return jsonResponse({ error: 'Coordenadas inválidas.' }, 400);
    }

    const coordKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;

    let sql = null;
    if (isDbConfigured()) {
      try {
        sql = await getReadyDb();
        const cached = await sql`
          SELECT location FROM geo_cache WHERE coord_key = ${coordKey} LIMIT 1
        `;
        if (cached[0]?.location) {
          metric('geocode.reverse', 1, { outcome: 'cache_hit' });
          return jsonResponse({ location: cached[0].location, cached: true });
        }
      } catch (dbErr) {
        console.error('[api/reverse-geocode] cache read failed', dbErr);
        sql = null;
      }
    }

    const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&zoom=16&addressdetails=1`;
    const res = await fetch(nomUrl, {
      headers: {
        'User-Agent': 'MemoraRecap/1.0 (https://github.com/C-Bucher/MemoraRecap)',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      metric('geocode.reverse', 1, { outcome: 'upstream_error' });
      return jsonResponse({ location: null, cached: false });
    }

    const geo = await res.json();
    const location = formatNominatimLocation(geo);

    if (location && sql) {
      try {
        await sql`
          INSERT INTO geo_cache (coord_key, location, created_at)
          VALUES (${coordKey}, ${location}, ${Date.now()})
          ON CONFLICT (coord_key) DO NOTHING
        `;
      } catch (cacheErr) {
        console.error('[api/reverse-geocode] cache write failed', cacheErr);
      }
    }

    metric('geocode.reverse', 1, { outcome: location ? 'hit' : 'miss' });
    return jsonResponse({ location, cached: false });
  } catch (err) {
    console.error('[api/reverse-geocode]', err);
    metric('geocode.reverse', 1, { outcome: 'error' });
    return jsonResponse({ location: null, cached: false });
  } finally {
    metric('geocode.reverse.duration_ms', performance.now() - startedAt);
  }
}
