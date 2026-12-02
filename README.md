# SetForge

> Your DJ library, everywhere.

SetForge is a cross-platform DJ library manager: import and organize your
tracks, analyze BPM/key/energy, build playlists, sync across devices and export
to your DJ software.

![SetForge desktop](docs/screenshot.png)

**Status:** Phase 5 — Firebase cloud sync (in progress).

## What works today

- Recursive import of a music folder (MP3, FLAC, WAV, AIFF, M4A, OGG, OPUS).
- Reads title, artist, album, genre, year, track number, duration, BPM, key and
  embedded artwork with `music-metadata`.
- Local SQLite library with search, pagination and duplicate-safe re-imports.
- Artwork and audio served through a restricted `setforge-media://` protocol
  (with HTTP Range support for seeking).
- BPM (whole-track beat alignment), Camelot key (Krumhansl-Schmuckler), energy
  and beat offset, computed by a custom DSP engine in a worker thread.
- Waveform peaks stored per track and drawn on a canvas with a beat grid.
- Analyze one track (from the detail drawer) or the whole pending library.
- Playback of the original file with a seekable waveform and playhead.
- Hot cue points: create at the playhead, jump to a cue, delete.
- Double-click a track to reveal it in the file manager.

![Track detail with waveform and cue points](docs/screenshot.png)

### Analysis engine

SetForge ships its own analysis code — no Essentia or external analysis service:

- FFmpeg decodes any supported file to mono 11 025 Hz float PCM.
- An FFT onset envelope feeds a tempo autocorrelation with harmonic scoring,
  then a beat-alignment refinement over the whole track.
- Beat offset is placed with a high-resolution attack envelope.
- Key detection uses Krumhansl-Schmuckler profiles; the result is also mapped
  to Camelot (8A, 12B, …) for harmonic mixing.
- Beatless material reports no BPM instead of inventing one.

### Cloud sync (Phase 5)

SetForge syncs playlists and cue points per Firebase user, with a local-first
SQLite outbox and a 60-second background worker. Track files stay local because
their paths are device-specific.

See [docs/FIREBASE_SETUP.md](docs/FIREBASE_SETUP.md) to create the Firebase
project and configure `apps/desktop/.env`.

Library data lives in the Electron user-data folder:

- Linux: `~/.config/SetForge/setforge.db`
- macOS: `~/Library/Application Support/SetForge/setforge.db`
- Windows: `%APPDATA%\SetForge\setforge.db`

## Requirements

- Node.js 22+
- npm 10+

## Scripts

```bash
npm install          # install all workspaces
npm run dev          # run the desktop app in development
npm run build        # build the desktop app
npm run typecheck    # typecheck every workspace
npm run package      # package the app for the current OS
```

## Structure

```
apps/
  desktop/           Electron main, preload and renderer
packages/
  core/              Domain model, types and shared helpers
  audio/             DSP analysis engine (FFmpeg decode, tempo, key, waveform)
  exporters/         Export adapters (M3U, Rekordbox, Traktor, ...)
  sync/              Local-first sync layer (Firebase adapter)
```

## Roadmap

- [x] Phase 0 — monorepo, Electron shell, design foundation
- [x] Phase 1 — library import, SQLite, metadata and artwork
- [x] Phase 2 — BPM/key/energy analysis, waveform, playback and cue points
- [x] Phase 3 — playlists, smart playlists, search and duplicates
- [x] Phase 4 — export to M3U, Rekordbox XML and Traktor NML
- [ ] Phase 5 — Firebase auth and real-time sync (outbox + worker done)
- [ ] Phase 6 — advanced exports (Engine DJ, Serato, Pioneer USB)
- [ ] Phase 7 — mobile app with offline library
- [ ] Phase 8 — playlist matcher and polish

## Name

- Primary domain: `setforge.com` (available at the time of writing)
- Thematic domain: `setforge.dj` (available)
- Bundle/app id: `com.setforge.app`
