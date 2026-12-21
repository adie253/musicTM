import CryptoJS from 'crypto-js';

const DES_KEY = '38346591';
const JIOSAAVN_BASE_URL = 'https://www.jiosaavn.com/api.php';

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8',
};

export type AudioQuality = '96' | '160' | '320';

export interface JioSaavnSong {
  id: string;
  title: string;
  artist: string;
  album: string;
  year: string;
  duration: number; // in seconds
  image: string; // HD 500x500 image url
  language: string;
  encryptedMediaUrl: string;
  mediaUrls: {
    '96': string;
    '160': string;
    '320': string;
  };
}

/**
 * Decodes HTML entities like &quot;, &amp;, &#039;
 */
export function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  return str
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

/**
 * Upgrade thumbnail images to high resolution 500x500
 */
export function upgradeImageUrl(url?: string): string {
  if (!url) return '';
  return url
    .replace(/50x50\.jpg/, '500x500.jpg')
    .replace(/150x150\.jpg/, '500x500.jpg')
    .replace(/^http:/, 'https:');
}

/**
 * Decrypts JioSaavn's DES-ECB encrypted media URL
 */
export function decryptMediaUrl(encryptedUrl: string, quality: AudioQuality = '96'): string {
  if (!encryptedUrl) return '';
  try {
    const key = CryptoJS.enc.Utf8.parse(DES_KEY);
    const decrypted = CryptoJS.DES.decrypt(encryptedUrl, key, {
      mode: CryptoJS.mode.ECB,
      padding: CryptoJS.pad.Pkcs7,
    });

    let rawUrl = decrypted.toString(CryptoJS.enc.Utf8);
    if (!rawUrl) return '';

    // Upgrade or switch bitrate
    if (quality === '160') {
      rawUrl = rawUrl.replace('_96.mp4', '_160.mp4');
    } else if (quality === '320') {
      rawUrl = rawUrl.replace('_96.mp4', '_320.mp4');
    }

    return rawUrl.replace(/^http:/, 'https:');
  } catch (err) {
    console.error('Failed to decrypt media URL:', err);
    return '';
  }
}

/**
 * Formats a raw JioSaavn song item into clean song object
 */
export function formatSongItem(item: any): JioSaavnSong | null {
  if (!item) return null;

  const encryptedMediaUrl =
    item.encrypted_media_url || item.more_info?.encrypted_media_url;
  if (!encryptedMediaUrl) return null;

  const durationSec = parseInt(item.duration || item.more_info?.duration || '0', 10);

  const media96 = decryptMediaUrl(encryptedMediaUrl, '96');
  const media160 = decryptMediaUrl(encryptedMediaUrl, '160');
  const media320 = decryptMediaUrl(encryptedMediaUrl, '320');

  const title = decodeHtmlEntities(item.song || item.title || 'Unknown Title');
  const artist = decodeHtmlEntities(
    item.primary_artists ||
      item.more_info?.primary_artists ||
      item.singers ||
      item.music ||
      'Various Artists'
  );
  const album = decodeHtmlEntities(item.album || item.more_info?.album || '');

  return {
    id: item.id || String(Math.random()),
    title,
    artist,
    album,
    year: item.year || item.more_info?.year || '',
    duration: durationSec,
    image: upgradeImageUrl(item.image),
    language: item.language || 'hindi',
    encryptedMediaUrl,
    mediaUrls: {
      '96': media96,
      '160': media160,
      '320': media320,
    },
  };
}

/**
 * Fetch full song details by comma-separated IDs (fills missing encrypted_media_url)
 */
async function fetchSongsByIds(ids: string[]): Promise<JioSaavnSong[]> {
  if (ids.length === 0) return [];
  const url = `${JIOSAAVN_BASE_URL}?__call=song.getDetails&_format=json&_marker=0&cc=in&pids=${encodeURIComponent(
    ids.slice(0, 25).join(',')
  )}`;
  try {
    const res = await fetch(url, { headers: DEFAULT_HEADERS });
    if (!res.ok) return [];
    const data = await res.json();
    const rawList = Array.isArray(data?.songs)
      ? data.songs
      : Object.values(data || {}).filter((v: any) => v && typeof v === 'object' && v.id);
    const out: JioSaavnSong[] = [];
    for (const item of rawList) {
      const song = formatSongItem(item);
      if (song && song.mediaUrls['96']) out.push(song);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Search JioSaavn for songs matching a query (merges search.getResults + v4 + autocomplete details)
 */
export async function searchSongs(
  query: string,
  page = 1,
  limit = 25
): Promise<JioSaavnSong[]> {
  const n = Math.max(limit, 30);
  const legacyUrl = `${JIOSAAVN_BASE_URL}?__call=search.getResults&_format=json&_marker=0&cc=in&p=${page}&n=${n}&q=${encodeURIComponent(
    query
  )}`;
  const v4Url = `${JIOSAAVN_BASE_URL}?__call=search.getResults&api_version=4&_format=json&_marker=0&ctx=web6dot0&cc=in&p=${page}&n=${n}&q=${encodeURIComponent(
    query
  )}`;

  try {
    const [legacyRes, v4Res, autoData] = await Promise.all([
      fetch(legacyUrl, { headers: DEFAULT_HEADERS }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(v4Url, { headers: DEFAULT_HEADERS }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      page === 1 ? getAutocompleteSuggestions(query).catch(() => null) : Promise.resolve(null),
    ]);

    const seen = new Set<string>();
    const formatted: JioSaavnSong[] = [];
    const missingDetailIds: string[] = [];

    const ingest = (items: any[]) => {
      for (const item of items) {
        if (!item?.id || seen.has(item.id)) continue;
        const song = formatSongItem(item);
        if (song && song.mediaUrls['96']) {
          seen.add(song.id);
          formatted.push(song);
        } else if (item.id) {
          missingDetailIds.push(item.id);
        }
      }
    };

    ingest(v4Res?.results || []);
    ingest(legacyRes?.results || []);

    if (autoData?.songs?.length) {
      for (const s of autoData.songs) {
        if (s.id && !seen.has(s.id)) {
          missingDetailIds.push(s.id);
        }
      }
    }

    if (missingDetailIds.length > 0) {
      const detailed = await fetchSongsByIds([...new Set(missingDetailIds)]);
      for (const song of detailed) {
        if (!seen.has(song.id)) {
          seen.add(song.id);
          formatted.push(song);
        }
      }
    }

    return formatted;
  } catch (error) {
    console.error('JioSaavn search error:', error);
    return [];
  }
}

/**
 * Get trending / top chart songs
 */
export async function getTrendingSongs(limit = 30): Promise<JioSaavnSong[]> {
  try {
    // 1. Fetch top Indian charts
    const chartsRes = await fetch(
      `${JIOSAAVN_BASE_URL}?__call=content.getCharts&api_version=4&_format=json&_marker=0&ctx=web6dot0`,
      { headers: DEFAULT_HEADERS }
    );

    if (chartsRes.ok) {
      const charts = await chartsRes.json();
      if (Array.isArray(charts) && charts.length > 0) {
        // Take the first top playlist (e.g., Hindi India Superhits Top 50 or India Superhits)
        const topChart = charts[0];
        const playlistId = topChart.id;

        const playlistRes = await fetch(
          `${JIOSAAVN_BASE_URL}?__call=playlist.getDetails&_format=json&cc=in&_marker=0&listid=${playlistId}`,
          { headers: DEFAULT_HEADERS }
        );

        if (playlistRes.ok) {
          const playlistData = await playlistRes.json();
          const songs = playlistData.songs || [];
          const formatted: JioSaavnSong[] = [];

          for (const item of songs.slice(0, limit)) {
            const song = formatSongItem(item);
            if (song && song.mediaUrls['96']) {
              formatted.push(song);
            }
          }

          if (formatted.length > 0) return formatted;
        }
      }
    }
  } catch (err) {
    console.warn('Error fetching charts, falling back to search query:', err);
  }

  // Fallback to searching trending hits
  return searchSongs('Top Bollywood Hits 2024', 1, limit);
}

export interface AutocompleteResult {
  songs: Array<{ id: string; title: string; subtitle: string; image: string; url: string }>;
  artists: Array<{ id: string; title: string; subtitle: string; image: string }>;
  albums: Array<{ id: string; title: string; subtitle: string; image: string }>;
}

/**
 * Get autocomplete suggestions as user types
 */
export async function getAutocompleteSuggestions(query: string): Promise<AutocompleteResult> {
  if (!query || !query.trim()) {
    return { songs: [], artists: [], albums: [] };
  }

  const url = `${JIOSAAVN_BASE_URL}?__call=autocomplete.get&_format=json&_marker=0&cc=in&includeMetaTags=1&query=${encodeURIComponent(
    query.trim()
  )}`;

  try {
    const res = await fetch(url, { headers: DEFAULT_HEADERS });
    if (!res.ok) throw new Error(`Autocomplete failed: ${res.status}`);

    const data = await res.json();

    const songs = (data.songs?.data || []).map((s: any) => ({
      id: s.id,
      title: decodeHtmlEntities(s.title),
      subtitle: decodeHtmlEntities(s.description || s.more_info?.singers || s.music || ''),
      image: upgradeImageUrl(s.image),
      url: s.url,
    }));

    const artists = (data.artists?.data || []).map((a: any) => ({
      id: a.id,
      title: decodeHtmlEntities(a.title),
      subtitle: decodeHtmlEntities(a.description || 'Artist'),
      image: upgradeImageUrl(a.image),
    }));

    const albums = (data.albums?.data || []).map((al: any) => ({
      id: al.id,
      title: decodeHtmlEntities(al.title),
      subtitle: decodeHtmlEntities(al.description || al.music || 'Album'),
      image: upgradeImageUrl(al.image),
    }));

    return { songs, artists, albums };
  } catch (err) {
    console.error('Autocomplete error:', err);
    return { songs: [], artists: [], albums: [] };
  }
}

const VIBE_GROUPS: Array<{ tag: string; pattern: RegExp; queryHint: string }> = [
  { tag: 'lofi', pattern: /\b(lo-?fi|slowed|reverb|chillhop)\b/i, queryHint: 'lofi chill' },
  { tag: 'acoustic', pattern: /\b(unplugged|acoustic|piano|stripped)\b/i, queryHint: 'unplugged acoustic' },
  { tag: 'party', pattern: /\b(remix|dj|mashup|club|party|dance|bass)\b/i, queryHint: 'party dance hits' },
  { tag: 'sufi', pattern: /\b(sufi|qawwali|ghazal|kalam)\b/i, queryHint: 'sufi soulful' },
  { tag: 'sad', pattern: /\b(sad|dard|bewafa|tanhai|judai|heartbreak|broken)\b/i, queryHint: 'sad soulful' },
  { tag: 'romantic', pattern: /\b(love|romantic|ishq|pyar|mohabbat|dil)\b/i, queryHint: 'romantic melodies' },
  { tag: 'devotional', pattern: /\b(bhajan|aarti|mantra|chalisa|devotional|shabad)\b/i, queryHint: 'devotional bhajan' },
  { tag: 'hiphop', pattern: /\b(rap|hip-?hop|drill|trap|cypher|freestyle)\b/i, queryHint: 'desi hip hop rap' },
];

function detectVibes(text: string): string[] {
  return VIBE_GROUPS.filter((g) => g.pattern.test(text)).map((g) => g.tag);
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .trim();
}

async function fetchJioSaavnReco(rawSongId: string): Promise<JioSaavnSong[]> {
  if (!rawSongId) return [];
  const url = `${JIOSAAVN_BASE_URL}?__call=reco.getreco&api_version=4&_format=json&_marker=0&ctx=web6dot0&pid=${encodeURIComponent(
    rawSongId
  )}`;
  try {
    const res = await fetch(url, { headers: DEFAULT_HEADERS });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data) ? data : data?.results || data?.songs || [];
    const out: JioSaavnSong[] = [];
    for (const item of list) {
      const song = formatSongItem(item);
      if (song && song.mediaUrls['96']) out.push(song);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Intelligent Next-Song Recommendation Algorithm
 * Uses JioSaavn's native reco engine + vibe/mood/language/era scoring to keep the same vibe.
 */
export async function getSongRecommendations(seed: {
  id?: string;
  title: string;
  artist: string;
  album?: string;
  language?: string;
}): Promise<JioSaavnSong[]> {
  const seedTitleClean = (seed.title || '').toLowerCase().trim();
  const seedTitleKey = normalizeTitleKey(seed.title || '');
  const rawId = seed.id ? seed.id.replace(/^saavn_/, '') : '';

  // Enrich seed metadata if we have a JioSaavn ID
  let seedLanguage = (seed.language || '').toLowerCase().trim();
  let seedYear = 0;
  let seedArtists = (seed.artist || '').toLowerCase();
  if (rawId && seed.id?.startsWith('saavn_')) {
    const details = await fetchSongsByIds([rawId]);
    if (details[0]) {
      if (!seedLanguage) seedLanguage = (details[0].language || '').toLowerCase();
      seedYear = parseInt(details[0].year || '0', 10) || 0;
      if (details[0].artist) seedArtists = details[0].artist.toLowerCase();
    }
  }

  const artistList = (seed.artist || '')
    .split(/[,&/]|feat\.|ft\./i)
    .map((a) => a.trim())
    .filter(Boolean);
  const primaryArtist = artistList[0] || '';
  const secondaryArtist = artistList[1] || '';

  const rawAlbum = (seed.album || '').trim();
  const isSyntheticAlbum = /^(online stream|smart radio|smart autoplay|suggested)$/i.test(rawAlbum);
  const cleanAlbum = isSyntheticAlbum ? '' : rawAlbum;

  const seedVibes = detectVibes(`${seed.title} ${cleanAlbum}`);
  const isSeedVariant = /\b(lofi|lo-fi|slowed|reverb|remix|dj|8d|mashup)\b/i.test(seed.title);

  const queries: string[] = [];
  if (primaryArtist) {
    const vibeHint = seedVibes.length > 0
      ? VIBE_GROUPS.find((g) => g.tag === seedVibes[0])?.queryHint || ''
      : '';
    queries.push(`${primaryArtist}${seedLanguage ? ` ${seedLanguage}` : ''}${vibeHint ? ` ${vibeHint}` : ''} songs`.trim());
  }
  if (secondaryArtist && secondaryArtist.toLowerCase() !== primaryArtist.toLowerCase()) {
    queries.push(`${secondaryArtist}${seedLanguage ? ` ${seedLanguage}` : ''} hits`);
  }
  if (cleanAlbum && cleanAlbum.toLowerCase() !== seedTitleClean) {
    queries.push(`${cleanAlbum} songs`);
  }
  if (seedVibes.length > 0) {
    const hint = VIBE_GROUPS.find((g) => g.tag === seedVibes[0])?.queryHint;
    if (hint) queries.push(`${seedLanguage || 'hindi'} ${hint}`.trim());
  }
  if (queries.length === 0) {
    queries.push(`${seed.title} ${seedLanguage || ''} songs`.trim());
  }

  const seenIds = new Set<string>();
  const seenTitleKeys = new Set<string>();
  if (rawId) seenIds.add(rawId);
  if (seed.id) seenIds.add(seed.id);
  if (seedTitleKey) seenTitleKeys.add(seedTitleKey);

  const candidates = new Map<string, { song: JioSaavnSong; score: number }>();

  const addCandidate = (song: JioSaavnSong, baseBonus: number) => {
    if (seenIds.has(song.id) || seenIds.has(`saavn_${song.id}`)) return;
    const tKey = normalizeTitleKey(song.title);
    if (!tKey || seenTitleKeys.has(tKey)) return;

    let score = baseBonus;
    const candLang = (song.language || '').toLowerCase();
    if (seedLanguage) {
      score += candLang === seedLanguage ? 4 : -4;
    }

    const candArtist = (song.artist || '').toLowerCase();
    if (primaryArtist && candArtist.includes(primaryArtist.toLowerCase())) {
      score += 3;
    } else if (secondaryArtist && candArtist.includes(secondaryArtist.toLowerCase())) {
      score += 2;
    } else if (seedArtists && candArtist && seedArtists.split(',')[0].trim() === candArtist.split(',')[0].trim()) {
      score += 2;
    }

    const candVibes = detectVibes(`${song.title} ${song.album}`);
    if (seedVibes.length > 0 && candVibes.some((v) => seedVibes.includes(v))) {
      score += 3;
    }

    const isCandVariant = /\b(lofi|lo-fi|slowed|reverb|remix|dj|8d|mashup)\b/i.test(song.title);
    if (!isSeedVariant && isCandVariant) {
      score -= 4;
    }

    if (seedYear > 0 && song.year) {
      const candYear = parseInt(song.year, 10) || 0;
      if (candYear > 0 && Math.abs(candYear - seedYear) <= 5) {
        score += 2;
      }
    }

    const existing = candidates.get(song.id);
    if (!existing || existing.score < score) {
      candidates.set(song.id, { song, score });
    }
  };

  // Run native JioSaavn recommendations + vibe searches in parallel
  const [nativeReco, ...searchBatches] = await Promise.all([
    rawId && seed.id?.startsWith('saavn_') ? fetchJioSaavnReco(rawId) : Promise.resolve([]),
    ...queries.slice(0, 3).map((q) => searchSongs(q, 1, 15)),
  ]);

  for (const song of nativeReco) addCandidate(song, 5);
  for (const batch of searchBatches) {
    for (const song of batch) addCandidate(song, 1);
  }

  // Sort by vibe score descending and deduplicate normalized titles
  const ranked: JioSaavnSong[] = [];
  for (const { song } of [...candidates.values()].sort((a, b) => b.score - a.score)) {
    const tKey = normalizeTitleKey(song.title);
    if (seenTitleKeys.has(tKey)) continue;
    seenTitleKeys.add(tKey);
    seenIds.add(song.id);
    ranked.push(song);
    if (ranked.length >= 20) break;
  }

  if (ranked.length < 5) {
    const trending = await getTrendingSongs(12);
    for (const song of trending) {
      if (!seenIds.has(song.id) && !seenIds.has(`saavn_${song.id}`)) {
        const tKey = normalizeTitleKey(song.title);
        if (!seenTitleKeys.has(tKey)) {
          seenTitleKeys.add(tKey);
          seenIds.add(song.id);
          ranked.push(song);
        }
      }
    }
  }

  return ranked;
}
