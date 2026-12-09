import { parseFile } from 'music-metadata'
import { getTrack, saveTrackMetadata, type MetadataPatch, type MetadataTrack } from './db'

/**
 * Online metadata completion.
 *
 * SetForge fills the fields that most DJ libraries leave empty (genre, year,
 * label, album, rating and comments) using two public catalogues:
 *
 *  - Deezer: genre, label, release year, album and popularity.
 *  - iTunes Search: album, genre, release year and track/disc number.
 *
 * Both APIs are free and keyless. Requests are throttled and failures are
 * ignored so an offline library can still be analysed.
 */

const REQUEST_TIMEOUT_MS = 9_000
const DEEZER_DELAY_MS = 120
const ITUNES_DELAY_MS = 1_200

interface DeezerAlbumInfo {
  title?: string
  label?: string
  releaseYear?: number
  genre?: string
  rank?: number
}

interface ItunesInfo {
  album?: string
  albumArtist?: string
  genre?: string
  year?: number
  trackNumber?: number
}

interface DeezerTrackResult {
  title?: string
  rank?: number
  album?: { id?: number; title?: string }
  artist?: { name?: string }
}

interface DeezerSearchResponse {
  data?: DeezerTrackResult[]
}

interface DeezerAlbumResponse {
  title?: string
  label?: string
  release_date?: string
  genres?: { data?: Array<{ name?: string }> }
}

interface ItunesSearchResponse {
  results?: Array<{
    trackName?: string
    artistName?: string
    collectionName?: string
    collectionArtistName?: string
    primaryGenreName?: string
    releaseDate?: string
    trackNumber?: number
  }>
}


async function readLocalTags(filePath: string): Promise<MetadataPatch | null> {
  try {
    const metadata = await parseFile(filePath, { duration: false, skipCovers: true })
    const common = metadata.common
    const genre = common.genres?.map((v) => v.trim()).filter(Boolean).join(', ')
    const comment = common.comments?.map((v) => v.text?.trim()).filter(Boolean).join(' ')
    const firstRating = common.rating?.[0]
    const patch: MetadataPatch = {}
    if (genre) patch.genre = genre
    if (common.year && common.year > 0) patch.year = common.year
    if (common.album?.trim()) patch.album = common.album.trim()
    if (common.albumartist?.trim()) patch.albumArtist = common.albumartist.trim()
    const label = common.label?.[0]?.trim()
    if (label) patch.label = label
    if (typeof common.track?.no === 'number' && common.track.no > 0) patch.trackNumber = common.track.no
    if (firstRating?.rating != null) patch.rating = Math.max(0, Math.min(5, Math.round(firstRating.rating * 5)))
    if (comment?.trim()) patch.comment = comment.trim()
    return Object.keys(patch).length > 0 ? patch : null
  } catch {
    return null
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchJson<T>(url: string): Promise<T | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'SetForge/0.1 (metadata completion)' }
    })
    if (!response.ok) return null
    return (await response.json()) as T
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeTitle(value: string): string {
  return normalize(value)
    .replace(/\b(feat|ft|featuring)\b.*$/, '')
    .replace(/\b(radio edit|original mix|extended mix|club mix|remix|remixed|edit)\b.*$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function artistTokens(value: string): string[] {
  return normalize(value)
    .replace(/\b(feat|ft|featuring|and|y)\b/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1)
}

function matchScore(
  title: string,
  artist: string,
  candidateTitle: string,
  candidateArtist: string
): number {
  const wantedTitle = normalizeTitle(title)
  const wantedArtist = artistTokens(artist)
  const foundTitle = normalizeTitle(candidateTitle)
  const foundArtist = artistTokens(candidateArtist)
  if (!wantedTitle || !foundTitle) return 0

  let score = 0
  if (foundTitle === wantedTitle) score += 0.7
  else if (foundTitle.includes(wantedTitle) || wantedTitle.includes(foundTitle)) score += 0.4
  else return 0

  if (wantedArtist.length > 0 && foundArtist.length > 0) {
    const shared = wantedArtist.filter((token) => foundArtist.includes(token)).length
    if (shared === 0) return 0
    score += (shared / wantedArtist.length) * 0.3
    if (normalize(artist) === normalize(candidateArtist)) score += 0.1
  }

  return score
}

function deezerYear(value?: string): number | undefined {
  if (!value) return undefined
  const year = Number.parseInt(value.slice(0, 4), 10)
  return Number.isFinite(year) && year > 1900 ? year : undefined
}

/** Maps Deezer popularity (0..1,000,000) to a 1..5 star estimate. */
function ratingFromRank(rank?: number): number | undefined {
  if (!rank || rank <= 0) return undefined
  return Math.max(1, Math.min(5, Math.round(rank / 160_000)))
}

async function lookupDeezer(title: string, artist: string): Promise<DeezerAlbumInfo | null> {
  const query = encodeURIComponent(`${artist} ${title}`)
  const search = await fetchJson<DeezerSearchResponse>(
    `https://api.deezer.com/search/track?q=${query}&limit=8`
  )
  const candidates = search?.data ?? []
  if (candidates.length === 0) return null

  const best = candidates
    .map((candidate) => ({
      candidate,
      score: matchScore(title, artist, candidate.title ?? '', candidate.artist?.name ?? '')
    }))
    .sort((a, b) => b.score - a.score)[0]

  if (!best || best.score < 0.45) return null

  const albumId = best.candidate.album?.id
  const info: DeezerAlbumInfo = {
    title: best.candidate.album?.title,
    rank: best.candidate.rank
  }

  if (albumId) {
    await sleep(DEEZER_DELAY_MS)
    const album = await fetchJson<DeezerAlbumResponse>(`https://api.deezer.com/album/${albumId}`)
    if (album) {
      info.title = album.title ?? info.title
      info.label = album.label?.trim() || undefined
      info.releaseYear = deezerYear(album.release_date)
      info.genre = album.genres?.data?.find((genre) => genre.name)?.name?.trim()
    }
  }

  return info
}

let itunesChain: Promise<unknown> = Promise.resolve()
let lastItunesCall = 0

function scheduleItunes<T>(task: () => Promise<T>): Promise<T> {
  const run = itunesChain.then(async () => {
    const wait = ITUNES_DELAY_MS - (Date.now() - lastItunesCall)
    if (wait > 0) await sleep(wait)
    lastItunesCall = Date.now()
    return task()
  })
  itunesChain = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

async function lookupItunes(title: string, artist: string): Promise<ItunesInfo | null> {
  const term = encodeURIComponent(`${artist} ${title}`)
  const search = await scheduleItunes(() =>
    fetchJson<ItunesSearchResponse>(
      `https://itunes.apple.com/search?term=${term}&entity=song&limit=8`
    )
  )
  const candidates = search?.results ?? []
  if (candidates.length === 0) return null

  const best = candidates
    .map((candidate) => ({
      candidate,
      score: matchScore(title, artist, candidate.trackName ?? '', candidate.artistName ?? '')
    }))
    .sort((a, b) => b.score - a.score)[0]

  if (!best || best.score < 0.45) return null
  const candidate = best.candidate

  return {
    album: candidate.collectionName?.trim() || undefined,
    albumArtist: (candidate.collectionArtistName ?? candidate.artistName)?.trim() || undefined,
    genre: candidate.primaryGenreName?.trim() || undefined,
    year: deezerYear(candidate.releaseDate),
    trackNumber:
      typeof candidate.trackNumber === 'number' && candidate.trackNumber > 0
        ? candidate.trackNumber
        : undefined
  }
}

function buildPatch(
  current: MetadataTrack,
  deezer: DeezerAlbumInfo | null,
  itunes: ItunesInfo | null
): MetadataPatch {
  const patch: MetadataPatch = {}
  const genre = itunes?.genre ?? deezer?.genre
  const year = itunes?.year ?? deezer?.releaseYear
  const album = itunes?.album ?? deezer?.title
  const label = deezer?.label

  if (!current.album && album) patch.album = album
  if (!current.albumArtist && itunes?.albumArtist) patch.albumArtist = itunes.albumArtist
  if (!current.genre && genre) patch.genre = genre
  if ((!current.year || current.year <= 0) && year) patch.year = year
  if (!current.label && label) patch.label = label
  if (!current.trackNumber && itunes?.trackNumber) patch.trackNumber = itunes.trackNumber
  if (!current.rating) {
    const rating = ratingFromRank(deezer?.rank)
    if (rating) patch.rating = rating
  }
  if (!current.comment) {
    const comment = [genre, label].filter(Boolean).join(' · ')
    if (comment) patch.comment = comment
  }

  return patch
}

/**
 * Completes a single track. Only missing fields are written, so metadata
 * edited by the user is never overwritten.
 */
export async function enrichTrackMetadata(trackId: string): Promise<boolean> {
  const current = getTrack(trackId) as unknown as (MetadataTrack & { filePath?: string | null }) | undefined
  if (!current) return false

  // 1) Fill from local file tags first (works offline, reliable for genre/year).
  if (current.filePath) {
    const local = await readLocalTags(current.filePath)
    if (local) {
      const localPatch: MetadataPatch = {}
      if (!current.album && local.album) localPatch.album = local.album
      if (!current.albumArtist && local.albumArtist) localPatch.albumArtist = local.albumArtist
      if (!current.genre && local.genre) localPatch.genre = local.genre
      if ((!current.year || current.year <= 0) && local.year) localPatch.year = local.year
      if (!current.label && local.label) localPatch.label = local.label
      if (!current.trackNumber && local.trackNumber) localPatch.trackNumber = local.trackNumber
      if (!current.rating && local.rating) localPatch.rating = local.rating
      if (!current.comment && local.comment) localPatch.comment = local.comment
      if (Object.keys(localPatch).length > 0) {
        saveTrackMetadata(trackId, localPatch)
        // refresh current view
        const refreshed = getTrack(trackId) as unknown as (MetadataTrack & { filePath?: string | null }) | undefined
        if (refreshed) Object.assign(current, refreshed)
      }
    }
  }

  const needsDeezer = !current.genre || !current.year || !current.rating || !current.label
  const needsItunes = !current.album || !current.genre || !current.year
  if (!needsDeezer && !needsItunes) return true

  const deezer = needsDeezer ? await lookupDeezer(current.title, current.artist) : null

  // iTunes is only queried when Deezer could not complete the core fields;
  // this keeps large library analyses fast and stays well within rate limits.
  const stillNeedsItunes =
    needsItunes &&
    (!deezer ||
      (!current.album && !deezer.title) ||
      (!current.genre && !deezer.genre) ||
      ((!current.year || current.year <= 0) && !deezer.releaseYear))

  const itunes = stillNeedsItunes ? await lookupItunes(current.title, current.artist) : null

  const patch = buildPatch(current, deezer, itunes)
  if (Object.keys(patch).length === 0) return false

  saveTrackMetadata(trackId, patch)
  return true
}

export async function enrichTracksMetadata(
  tracks: MetadataTrack[],
  onProgress?: (index: number, total: number, track: MetadataTrack) => void
): Promise<number> {
  let completed = 0
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index]
    if (!track) continue
    onProgress?.(index, tracks.length, track)
    try {
      if (await enrichTrackMetadata(track.id)) completed += 1
    } catch {
      // Network failures must never break the analysis run.
    }
    await sleep(DEEZER_DELAY_MS)
  }
  return completed
}
