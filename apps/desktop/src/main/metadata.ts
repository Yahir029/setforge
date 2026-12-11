import { parseFile } from 'music-metadata'
import { downloadArtwork, saveArtworkData } from './artwork'
import {
  getTrack,
  getTracksMissingArtwork,
  markArtworkAttempt,
  saveTrackMetadata,
  type MetadataPatch,
  type MetadataTrack
} from './db'
import { logInfo, logWarn } from './logger'

/**
 * Online metadata completion.
 *
 * SetForge fills the fields that most DJ libraries leave empty (genre, year,
 * label, album, rating and comments) using two public catalogues:
 *
 *  - Deezer: genre, label, release year, album, popularity and cover art.
 *  - iTunes Search: album, genre, release year, track number and cover art.
 *
 * Both APIs are free and keyless. Requests are throttled and failures are
 * ignored so an offline library can still be analysed.
 */

const REQUEST_TIMEOUT_MS = 9_000
const DEEZER_DELAY_MS = 120
const ITUNES_DELAY_MS = 1_100
const METADATA_CONCURRENCY = 4
const MIN_MATCH_SCORE = 0.45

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
  album?: {
    id?: number
    title?: string
    cover_xl?: string
    cover_big?: string
    cover_medium?: string
  }
  artist?: { name?: string }
}

interface DeezerSearchResponse {
  data?: DeezerTrackResult[]
}

interface DeezerAlbumResponse {
  title?: string
  label?: string
  release_date?: string
  cover_xl?: string
  cover_big?: string
  cover_medium?: string
  genres?: { data?: Array<{ name?: string }> }
}

interface ItunesResult {
  trackName?: string
  artistName?: string
  collectionName?: string
  collectionArtistName?: string
  primaryGenreName?: string
  releaseDate?: string
  trackNumber?: number
  artworkUrl100?: string
}

interface ItunesSearchResponse {
  results?: ItunesResult[]
}

interface DeezerMatch {
  info: DeezerAlbumInfo
  coverUrl?: string
  verified: boolean
}

interface ItunesMatch {
  info: ItunesInfo
  coverUrl?: string
  verified: boolean
}

interface EnrichResult {
  metadata: boolean
  artwork: boolean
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
      headers: {
        'User-Agent': 'SetForge/0.1 (metadata completion)',
        Accept: 'application/json'
      }
    })
    if (!response.ok) {
      logWarn('[metadata] Respuesta no válida', response.status, url)
      return null
    }
    return (await response.json()) as T
  } catch (error) {
    logWarn('[metadata] Error de red', { url, error })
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

function normalizeAlbum(value: string): string {
  return normalize(value)
    .replace(/\s*-\s*(single|ep)\b.*$/, '')
    .replace(/\b(deluxe|remaster(ed)?|edition|bonus track)\b.*$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function artistTokens(value: string): string[] {
  return normalize(value)
    .replace(/\b(feat|ft|featuring|and|y)\b/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0)
}

function usableArtist(value: string): string {
  const normalized = normalize(value)
  if (
    !normalized ||
    ['artista desconocido', 'unknown artist', 'unknown', 'desconocido', 'various artists', 'varios artistas'].includes(
      normalized
    )
  ) {
    return ''
  }
  return value
}

interface MatchScore {
  score: number
  verified: boolean
  albumMatch: boolean
}

/**
 * Scores a catalogue candidate against the local track. The result is
 * `verified` when the artist or the album matches, which allows accepting
 * title-only results for artists tagged as "Artista desconocido".
 */
function matchScore(
  title: string,
  artist: string,
  album: string | null | undefined,
  candidateTitle: string,
  candidateArtist: string,
  candidateAlbum: string | null | undefined,
  ignoreArtist = false
): MatchScore {
  const wantedTitle = normalizeTitle(title)
  const foundTitle = normalizeTitle(candidateTitle)
  if (!wantedTitle || !foundTitle) return { score: 0, verified: false, albumMatch: false }

  let score = 0
  if (foundTitle === wantedTitle) score += 0.7
  else if (foundTitle.includes(wantedTitle) || wantedTitle.includes(foundTitle)) score += 0.4
  else return { score: 0, verified: false, albumMatch: false }

  const wantedArtist = artistTokens(artist)
  const foundArtist = artistTokens(candidateArtist)
  const wantedAlbum = album ? normalizeAlbum(album) : ''
  const foundAlbum = candidateAlbum ? normalizeAlbum(candidateAlbum) : ''
  const albumMatch = Boolean(wantedAlbum && foundAlbum && wantedAlbum === foundAlbum)

  let verified = albumMatch

  if (wantedArtist.length > 0 && foundArtist.length > 0) {
    const shared = wantedArtist.filter((token) => foundArtist.includes(token)).length
    if (shared > 0) {
      score += (shared / wantedArtist.length) * 0.3
      verified = true
      if (normalize(artist) === normalize(candidateArtist)) score += 0.1
    } else if (!albumMatch && !ignoreArtist) {
      return { score: 0, verified: false, albumMatch: false }
    }
  } else if (wantedArtist.length === 0) {
    // The local artist is unknown; an exact title match is all we can verify.
    verified = true
  } else if (!albumMatch && !ignoreArtist) {
    // Artist has no usable tokens (e.g. a single symbol) and the album does not
    // corroborate the match. Skip it to avoid attaching wrong data.
    return { score: 0, verified: false, albumMatch: false }
  }

  if (albumMatch) score += 0.2

  return { score, verified, albumMatch }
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

function bestDeezerCover(album?: DeezerTrackResult['album']): string | undefined {
  return album?.cover_xl ?? album?.cover_big ?? album?.cover_medium
}

async function lookupDeezer(
  title: string,
  artist: string,
  album: string | null | undefined,
  ignoreArtist = false
): Promise<DeezerMatch | null> {
  const query = encodeURIComponent(artist ? `${artist} ${title}` : title)
  const search = await fetchJson<DeezerSearchResponse>(
    `https://api.deezer.com/search/track?q=${query}&limit=12`
  )
  const candidates = search?.data ?? []
  if (candidates.length === 0) return null

  const best = candidates
    .map((candidate) => ({
      candidate,
      ...matchScore(
        title,
        artist,
        album,
        candidate.title ?? '',
        candidate.artist?.name ?? '',
        candidate.album?.title,
        ignoreArtist
      )
    }))
    .filter((entry) => entry.score >= MIN_MATCH_SCORE)
    .sort((a, b) => b.score - a.score || (b.candidate.rank ?? 0) - (a.candidate.rank ?? 0))[0]

  if (!best) return null

  const info: DeezerAlbumInfo = {
    title: best.candidate.album?.title,
    rank: best.candidate.rank
  }
  let coverUrl = bestDeezerCover(best.candidate.album)

  const albumId = best.candidate.album?.id
  if (albumId) {
    await sleep(DEEZER_DELAY_MS)
    const details = await fetchJson<DeezerAlbumResponse>(`https://api.deezer.com/album/${albumId}`)
    if (details) {
      info.title = details.title ?? info.title
      info.label = details.label?.trim() || undefined
      info.releaseYear = deezerYear(details.release_date)
      info.genre = details.genres?.data?.find((genre) => genre.name)?.name?.trim()
      coverUrl = details.cover_xl ?? details.cover_big ?? details.cover_medium ?? coverUrl
    }
  }

  return {
    info,
    coverUrl,
    verified: best.verified && (!ignoreArtist || best.albumMatch)
  }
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

function itunesArtwork(url?: string): string | undefined {
  if (!url) return undefined
  // Apple returns 100x100 thumbnails; request a larger version of the same art.
  return url.replace(/\d+x\d+bb/, '600x600bb')
}

async function lookupItunes(
  title: string,
  artist: string,
  album: string | null | undefined,
  ignoreArtist = false
): Promise<ItunesMatch | null> {
  const term = encodeURIComponent(artist ? `${artist} ${title}` : title)
  const search = await scheduleItunes(() =>
    fetchJson<ItunesSearchResponse>(
      `https://itunes.apple.com/search?term=${term}&entity=song&limit=12`
    )
  )
  const candidates = search?.results ?? []
  if (candidates.length === 0) return null

  const best = candidates
    .map((candidate) => ({
      candidate,
      ...matchScore(
        title,
        artist,
        album,
        candidate.trackName ?? '',
        candidate.artistName ?? '',
        candidate.collectionName,
        ignoreArtist
      )
    }))
    .filter((entry) => entry.score >= MIN_MATCH_SCORE)
    .sort((a, b) => b.score - a.score)[0]

  if (!best) return null
  const candidate = best.candidate

  return {
    info: {
      album: candidate.collectionName?.trim() || undefined,
      albumArtist: (candidate.collectionArtistName ?? candidate.artistName)?.trim() || undefined,
      genre: candidate.primaryGenreName?.trim() || undefined,
      year: deezerYear(candidate.releaseDate),
      trackNumber:
        typeof candidate.trackNumber === 'number' && candidate.trackNumber > 0
          ? candidate.trackNumber
          : undefined
    },
    coverUrl: itunesArtwork(candidate.artworkUrl100),
    verified: best.verified && (!ignoreArtist || best.albumMatch)
  }
}

function buildPatch(
  current: MetadataTrack,
  deezer: DeezerAlbumInfo | null,
  itunes: ItunesInfo | null
): MetadataPatch {
  const patch: MetadataPatch = {}
  // Prefer Deezer for genre/album because its album genres are more specific
  // than the broad iTunes categories ("Dance", "Pop", ...).
  const genre = deezer?.genre ?? itunes?.genre
  const year = deezer?.releaseYear ?? itunes?.year
  const album = deezer?.title ?? itunes?.album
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

function isMissing(value: string | null | undefined): boolean {
  return !value || value.trim() === ''
}

function needsOnlineMetadata(track: MetadataTrack): boolean {
  return (
    isMissing(track.genre) ||
    !track.year ||
    track.year <= 0 ||
    isMissing(track.album) ||
    isMissing(track.label)
  )
}

interface LocalTags {
  patch: MetadataPatch | null
  picture?: { format: string; data: Uint8Array }
}

async function readLocalTags(filePath: string, includePicture: boolean): Promise<LocalTags> {
  try {
    const metadata = await parseFile(filePath, { duration: false, skipCovers: !includePicture })
    const common = metadata.common
    const genre = common.genres?.map((value) => value.trim()).filter(Boolean).join(', ')
    const comment = common.comments?.map((value) => value.text?.trim()).filter(Boolean).join(' ')
    const firstRating = common.rating?.[0]
    const patch: MetadataPatch = {}
    if (genre) patch.genre = genre
    if (common.year && common.year > 0) patch.year = common.year
    if (common.album?.trim()) patch.album = common.album.trim()
    if (common.albumArtist?.trim()) patch.albumArtist = common.albumArtist.trim()
    const label = common.labels?.[0]?.trim()
    if (label) patch.label = label
    if (typeof common.trackNumber === 'number' && common.trackNumber > 0) {
      patch.trackNumber = common.trackNumber
    }
    if (firstRating?.rating != null) {
      patch.rating = Math.max(0, Math.min(5, Math.round(firstRating.rating * 5)))
    }
    if (comment?.trim()) patch.comment = comment.trim()
    return {
      patch: Object.keys(patch).length > 0 ? patch : null,
      picture: common.picture?.[0]
    }
  } catch {
    return { patch: null }
  }
}

function localPatchFor(current: MetadataTrack, local: MetadataPatch): MetadataPatch {
  const patch: MetadataPatch = {}
  if (!current.album && local.album) patch.album = local.album
  if (!current.albumArtist && local.albumArtist) patch.albumArtist = local.albumArtist
  if (!current.genre && local.genre) patch.genre = local.genre
  if ((!current.year || current.year <= 0) && local.year) patch.year = local.year
  if (!current.label && local.label) patch.label = local.label
  if (!current.trackNumber && local.trackNumber) patch.trackNumber = local.trackNumber
  if (!current.rating && local.rating) patch.rating = local.rating
  if (!current.comment && local.comment) patch.comment = local.comment
  return patch
}

/**
 * Completes a single track. Only missing fields are written, so metadata
 * edited by the user is never overwritten. Cover art is taken from the local
 * file when present, otherwise from Deezer/iTunes.
 *
 * With `forceOnline` (the user just corrected the title/artist in the info
 * panel) the catalogues run FIRST and the local file tags only fill whatever
 * is still empty afterwards — the file's own tags may be exactly the stale
 * data that produced the wrong artwork/genre/album in the first place.
 */
export async function enrichTrackMetadata(
  trackId: string,
  opts?: { forceOnline?: boolean }
): Promise<EnrichResult> {
  const current = getTrack(trackId) as unknown as (MetadataTrack & { filePath?: string | null }) | undefined
  if (!current) return { metadata: false, artwork: false }

  let metadataChanged = false
  let artworkChanged = false

  const needsArtwork = () => !current.artworkPath
  const initialNeedsArtwork = needsArtwork()
  const applyLocal = async (allowPicture: boolean): Promise<void> => {
    if (!current.filePath) return
    const local = await readLocalTags(current.filePath, allowPicture)
    if (local.patch) {
      const patch = localPatchFor(current, local.patch)
      if (Object.keys(patch).length > 0) {
        saveTrackMetadata(trackId, patch)
        Object.assign(current, patch)
        metadataChanged = true
      }
    }
    if (allowPicture && local.picture?.data?.length) {
      const filename = await saveArtworkData(trackId, local.picture.data, local.picture.format)
      if (filename) {
        current.artworkPath = filename
        artworkChanged = true
      }
    }
  }

  // 1) Fill from local file tags/cover first (works offline and is reliable).
  //    Skipped up-front when forceOnline: online results take priority and
  //    local tags only backfill what the catalogues could not provide.
  if (!opts?.forceOnline) {
    await applyLocal(initialNeedsArtwork)
  }

  const artist = usableArtist(current.artist)
  const onlineMetadata = needsOnlineMetadata(current)
  const onlineArtwork = needsArtwork()

  if (!onlineMetadata && !onlineArtwork) {
    if (opts?.forceOnline) await applyLocal(initialNeedsArtwork)
    return { metadata: metadataChanged, artwork: artworkChanged }
  }

  // 2) Look up Deezer first (rich album data and covers).
  let deezer = await lookupDeezer(current.title, artist, current.album)

  // If the strict artist+title search found nothing, retry title-only so a
  // missing cover can still be recovered. These results never overwrite
  // metadata unless the artist or album corroborates the match.
  if (!deezer && onlineArtwork && artist) {
    deezer = await lookupDeezer(current.title, '', current.album, true)
  }

  const deezerVerified = deezer?.verified ? deezer.info : null

  // 3) iTunes only when Deezer could not complete (rate limited on purpose).
  const stillNeedsCore =
    onlineMetadata &&
    (!deezerVerified ||
      (!current.album && !deezerVerified.title) ||
      (!current.genre && !deezerVerified.genre) ||
      ((!current.year || current.year <= 0) && !deezerVerified.releaseYear))
  const neededCover = onlineArtwork && !deezer?.coverUrl

  let itunes: ItunesMatch | null = null
  if (stillNeedsCore || neededCover) {
    itunes = await lookupItunes(current.title, artist, current.album)
    if (!itunes && (neededCover || stillNeedsCore) && artist) {
      itunes = await lookupItunes(current.title, '', current.album, true)
    }
  }

  const itunesVerified = itunes?.verified ? itunes.info : null

  if (onlineMetadata) {
    const patch = buildPatch(current, deezerVerified, itunesVerified)
    if (Object.keys(patch).length > 0) {
      saveTrackMetadata(trackId, patch)
      Object.assign(current, patch)
      metadataChanged = true
    }
  }

  if (onlineArtwork) {
    // When the artist is known (e.g. the user just corrected it), only accept
    // covers from a verified match. Accepting a title-only cover here is what
    // attached another song's artwork in the first place.
    const deezerCover = deezer && (!artist || deezer.verified) ? deezer.coverUrl : undefined
    const itunesCover = itunes && (!artist || itunes.verified) ? itunes.coverUrl : undefined
    const coverUrl = deezerCover ?? itunesCover
    if (coverUrl) {
      const filename = await downloadArtwork(trackId, coverUrl)
      if (filename) {
        current.artworkPath = filename
        artworkChanged = true
      }
    }
    // Even when no cover was found, remember the attempt so repeated analyses
    // don't hammer the APIs for tracks the catalogues don't know.
    markArtworkAttempt(trackId)
  }

  // With forceOnline the local tags run last: they only backfill fields the
  // catalogues could not provide (and the embedded cover when no online
  // cover was found), never overriding a verified online value.
  if (opts?.forceOnline) {
    await applyLocal(!current.artworkPath)
  }

  return { metadata: metadataChanged, artwork: artworkChanged }
}

export interface MetadataEnrichmentSummary {
  metadata: number
  artwork: number
}

export async function enrichTracksMetadata(
  tracks: MetadataTrack[],
  onProgress?: (index: number, total: number, track: MetadataTrack) => void,
  opts?: { forceOnline?: boolean }
): Promise<MetadataEnrichmentSummary> {
  let metadata = 0
  let artwork = 0
  let failures = 0
  let cursor = 0

  const worker = async (): Promise<void> => {
    while (cursor < tracks.length) {
      const index = cursor++
      const track = tracks[index]
      if (!track) continue
      onProgress?.(index, tracks.length, track)
      try {
        const result = await enrichTrackMetadata(track.id, opts)
        if (result.metadata) metadata += 1
        if (result.artwork) artwork += 1
      } catch (error) {
        failures += 1
        logWarn('[metadata] No se pudo completar la pista', track.title, error)
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(METADATA_CONCURRENCY, tracks.length) }, () => worker())
  )

  logInfo('[metadata] Pasada completada', {
    tracks: tracks.length,
    metadata,
    artwork,
    failures
  })

  return { metadata, artwork }
}

/** Finds and downloads covers for tracks that don't have one yet. */
export async function backfillMissingArtwork(
  limit = 40
): Promise<MetadataEnrichmentSummary & { checked: number }> {
  const tracks = getTracksMissingArtwork(limit)
  if (tracks.length === 0) return { checked: 0, metadata: 0, artwork: 0 }
  logInfo('[metadata] Buscando carátulas faltantes', { tracks: tracks.length })
  const summary = await enrichTracksMetadata(tracks)
  return { checked: tracks.length, ...summary }
}
