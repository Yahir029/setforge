# SetForge

> Your DJ library, everywhere.

SetForge is a cross-platform DJ library manager: import and organize your
tracks, analyze BPM/key/energy, build playlists, sync across devices and export
to your DJ software.

![SetForge desktop](docs/screenshot.png)

**Status:** Phase 1 — local library, import and metadata.

## What works today

- Recursive import of a music folder (MP3, FLAC, WAV, AIFF, M4A, OGG, OPUS).
- Reads title, artist, album, genre, year, track number, duration, BPM, key and
  embedded artwork with `music-metadata`.
- Local SQLite library with search, pagination and duplicate-safe re-imports.
- Artwork served through a restricted `setforge-media://` protocol.
- Double-click a track to reveal it in the file manager.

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
  audio/             Audio analysis (FFmpeg + Essentia.js)
  exporters/         Export adapters (M3U, Rekordbox, Traktor, ...)
  sync/              Local-first sync layer (Firebase adapter)
```

## Roadmap

- [x] Phase 0 — monorepo, Electron shell, design foundation
- [x] Phase 1 — library import, SQLite, metadata and artwork
- [ ] Phase 2 — BPM/key/energy analysis, waveform and cue points
- [ ] Phase 3 — playlists, smart playlists, search and duplicates
- [ ] Phase 4 — export to M3U, Rekordbox XML and Traktor NML
- [ ] Phase 5 — Firebase auth and real-time sync
- [ ] Phase 6 — advanced exports (Engine DJ, Serato, Pioneer USB)
- [ ] Phase 7 — mobile app with offline library
- [ ] Phase 8 — playlist matcher and polish

## Name

- Primary domain: `setforge.com` (available at the time of writing)
- Thematic domain: `setforge.dj` (available)
- Bundle/app id: `com.setforge.app`
