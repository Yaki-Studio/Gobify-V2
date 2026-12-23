function normalize(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenSimilarity(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.85;

  const setA = new Set(na.split(' ').filter(Boolean));
  const setB = new Set(nb.split(' ').filter(Boolean));
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) overlap++;
  }
  return overlap / Math.max(setA.size, setB.size, 1);
}

/**
 * Queries Apple Music / iTunes Search API and verifies that the returned
 * artist actually released the given song (or a closely matching title).
 */
async function lookupVerifiedTrack({ title, artist }) {
  const cleanTitle = String(title || '').replace(/\(.*?\)|\[.*?\]/g, '').trim();
  const cleanArtist = artist && artist !== 'Unknown Artist' ? artist.trim() : '';
  const query = [cleanArtist, cleanTitle].filter(Boolean).join(' ');
  if (!query) return null;

  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=10`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];

    let best = null;
    let bestScore = 0;

    for (const item of results) {
      const titleScore = tokenSimilarity(cleanTitle, item.trackName);
      const artistScore = cleanArtist
        ? tokenSimilarity(cleanArtist, item.artistName)
        : 0.7;

      // Require strong title match AND artist verification when artist is known
      if (titleScore < 0.55) continue;
      if (cleanArtist && artistScore < 0.5) continue;

      const total = titleScore * 0.6 + artistScore * 0.4;
      if (total > bestScore) {
        bestScore = total;
        best = item;
      }
    }

    if (!best) return null;

    const artwork = best.artworkUrl100
      ? best.artworkUrl100.replace('100x100bb', '600x600bb')
      : null;

    return {
      verified: true,
      title: best.trackName,
      artist: best.artistName,
      album: best.collectionName || 'Unknown Album',
      genre: best.primaryGenreName || null,
      releaseDate: best.releaseDate ? best.releaseDate.slice(0, 10) : null,
      artworkUrl: artwork,
      artistId: best.artistId || null
    };
  } catch {
    return null;
  }
}

/**
 * Fetches an artist's verified catalog/top songs from Apple Music / iTunes.
 */
async function lookupArtistCatalog(artistName) {
  if (!artistName || artistName === 'Unknown Artist') return null;
  try {
    const songUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(artistName)}&entity=song&attribute=artistTerm&limit=50`;
    const albumUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(artistName)}&entity=album&attribute=artistTerm&limit=50`;
    const [songRes, albumRes] = await Promise.all([fetch(songUrl), fetch(albumUrl)]);
    if (!songRes.ok) return null;
    const data = await songRes.json();
    const results = (Array.isArray(data.results) ? data.results : []).filter(
      (item) => tokenSimilarity(artistName, item.artistName) >= 0.65
    );

    if (results.length === 0) return null;

    const albumsMap = new Map();
    let totalDiscographySongs = 0;

    if (albumRes.ok) {
      const albumData = await albumRes.json();
      const albumResults = (Array.isArray(albumData.results) ? albumData.results : []).filter(
        (item) => tokenSimilarity(artistName, item.artistName) >= 0.65
      );
      for (const alb of albumResults) {
        if (!alb.collectionName || albumsMap.has(alb.collectionName)) continue;
        const art = alb.artworkUrl100 ? alb.artworkUrl100.replace('100x100bb', '400x400bb') : null;
        albumsMap.set(alb.collectionName, {
          id: alb.collectionId || null,
          name: alb.collectionName,
          artworkUrl: art,
          year: alb.releaseDate ? alb.releaseDate.slice(0, 4) : '',
          trackCount: Number(alb.trackCount) || 0
        });
        totalDiscographySongs += Number(alb.trackCount) || 0;
      }
    }

    const tracks = results.map((item) => {
      const art = item.artworkUrl100 ? item.artworkUrl100.replace('100x100bb', '400x400bb') : null;
      if (item.collectionName && !albumsMap.has(item.collectionName)) {
        albumsMap.set(item.collectionName, {
          id: item.collectionId || null,
          name: item.collectionName,
          artworkUrl: art,
          year: item.releaseDate ? item.releaseDate.slice(0, 4) : ''
        });
      }
      return {
        title: item.trackName,
        artist: item.artistName,
        album: item.collectionName,
        genre: item.primaryGenreName,
        releaseDate: item.releaseDate ? item.releaseDate.slice(0, 10) : '',
        duration: (item.trackTimeMillis || 0) / 1000,
        artworkUrl: art
      };
    });

    const albums = [...albumsMap.values()].sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0));
    return {
      artist: results[0].artistName,
      genre: results[0].primaryGenreName || '',
      artworkUrl: tracks[0]?.artworkUrl || null,
      albums,
      totalAlbums: albums.length,
      totalDiscographySongs: totalDiscographySongs || tracks.length,
      tracks
    };
  } catch {
    return null;
  }
}

async function lookupAlbumTracks(collectionId) {
  if (!collectionId) return [];
  try {
    const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(collectionId)}&entity=song&limit=100`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    const items = Array.isArray(data.results) ? data.results : [];
    return items
      .filter((item) => item.wrapperType === 'track' && item.trackName)
      .map((item) => ({
        title: item.trackName,
        artist: item.artistName,
        album: item.collectionName,
        genre: item.primaryGenreName || '',
        releaseDate: item.releaseDate ? item.releaseDate.slice(0, 10) : '',
        duration: (item.trackTimeMillis || 0) / 1000,
        artworkUrl: item.artworkUrl100 ? item.artworkUrl100.replace('100x100bb', '400x400bb') : null,
        trackNumber: item.trackNumber || 0
      }));
  } catch {
    return [];
  }
}

module.exports = {
  lookupVerifiedTrack,
  lookupArtistCatalog,
  lookupAlbumTracks
};
