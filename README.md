# SetForge

> Your DJ library, everywhere.

SetForge is a cross-platform DJ library manager: import and organize your
tracks, analyze BPM/key/energy, build playlists, sync across devices and export
to your DJ software.

![SetForge desktop](docs/screenshot.png)

**Status:** v0.1.9 — Aviso de actualizaciones dentro de la app (Windows/Linux), scratch audible y reimportación segura.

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
- Playback uses the best available source: the original local file when it
  exists, or a direct Drive stream for cloud-only tracks (with HTTP Range
  seeking, no full download).
- Hot cue points: create at the playhead, jump to a cue, delete.
- Double-click a track to reveal it in the file manager.
- **Artwork auto-backfill:** missing covers are searched and assigned automatically
  at startup and from **Herramientas › Carátulas faltantes** (local embedded → Deezer → iTunes).
- 7-day retry cache prevents hammering APIs on previously failed lookups.
- Metadata enrichment with album-aware scoring; prefers Deezer genre/album over iTunes.
- Metadata enriched: genre, year, label, album, rating, comments and cover art.
- Analysis results: BPM, musical key, Camelot, energy, waveform, beat offset.
- Cloud sync via Firebase: playlists and cue points per user, local-first SQLite outbox.
- **Cloud audio:** every import uploads a 320 kbps MP3 to Google Drive, inside a
  visible `SETFORGE` folder (`Music`, `Artwork`, `Waveforms`), one file per track.
- Cloud-only tracks stream straight from Drive. **Descargar local** downloads
  them to `SETFORGE/Music`; streaming never writes to disk.
- **Solo local** removes the local record and deletes the physical file, keeping
  the Drive copy available for streaming.
- **Smart Playlists** evaluate every rule combined (Match All / Match Any), including
  cross-playlist rules such as Not In Playlist.
- **Editable track info:** the player's info button opens a panel (artwork, rating,
  favourite, metadata fields and file facts) for the current track. Saving persists
  the edits and re-runs analysis; values typed by hand (BPM, key, energy) win over
  the detector output.

![Track detail with waveform and cue points](docs/track-detail.png)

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
SQLite outbox and a 60-second background worker.

Audio is also backed up to Google Drive at **320 kbps** (MP3), inside a visible
`SETFORGE` folder:

```
SETFORGE/
  Music/       Título [id] (320k).mp3
  Artwork/     carátulas
  Waveforms/   peaks
```

The cloud copy is one file per track: legacy uncompressed uploads are removed
and `drive_file_id` points to the compressed MP3. Tracks that exist only in the
cloud are streamed on demand; **Descargar local** always downloads them to
`SETFORGE/Music`, regardless of the original import folder.

![Ajustes › Cuenta: estado de la nube y de la biblioteca](docs/settings.png)

See [docs/FIREBASE_SETUP.md](docs/FIREBASE_SETUP.md) to create the Firebase
project and configure `apps/desktop/.env`.

Library data lives in the Electron user-data folder:

- Linux: `~/.config/SetForge/setforge.db`
- macOS: `~/Library/Application Support/SetForge/setforge.db`
- Windows: `%APPDATA%\SetForge\setforge.db`

## 📦 Release notes v0.1.9

- **Estado de actualización más claro:** después de buscar actualizaciones, la barra inferior muestra “Última versión en uso (vX)” cuando ya estás al día.

## 📦 Release notes v0.1.8

- **Actualizaciones dentro de la app (Windows y Linux):** SetForge detecta nuevas versiones publicadas y muestra un aviso en la barra inferior. Desde ahí puedes descargar la actualización e instalarla/reiniciar sin ir a GitHub ni instalar manualmente.

## 📦 Release notes v0.1.7

- **Scratch audible al arrastrar la onda:** al mover la forma de onda suena el efecto de disco girando, con velocidad y dirección según el arrastre (hacia la izquierda avanza, hacia la derecha retrocede). Funciona con archivos locales y con pistas en streaming de Drive, sin descargarlas. Al soltar, la reproducción continúa en la nueva posición.
- **Reimportar carpetas ya no sobrescribe metadatos:** si una carpeta contiene pistas que ya están en la biblioteca, se conservan tal cual (título, artista, álbum, género, carátula y demás ediciones manuales). Solo se importan los archivos nuevos. La opción de excluir pistas menores de 10 s tampoco elimina pistas que ya existían.
- **Metadatos y carátulas al día:** al guardar cambios en el panel de información, la lista se actualiza al instante y la carátula nueva se muestra sin reiniciar (aunque se guarde con el mismo nombre de archivo). Si una carátula falla, se recupera automáticamente cuando vuelve a estar disponible.
- **Reproductor adaptable:** en pantallas bajas o angostas el reproductor se compacta y la lista de pistas sigue visible; el panel de información mantiene siempre accesibles sus botones de Descartar y Guardar. La ventana inicial se ajusta al tamaño de pantalla.
- **Shuffle sin repeticiones:** cada pista suena una vez por ciclo y al terminar se genera un nuevo orden. Incluye botón de **Repetir** con modos desactivado, toda la lista y una pista (con indicador “1”), y el modo elegido se conserva al reiniciar.
- **Onda en vivo al arrastrar:** la forma de onda y el cabezal de la vista general siguen el punto de arrastre en tiempo real.

## 📦 Release notes v0.1.6

- **Corregir título/artista re-busca la canción correcta:** si una pista no tenía datos y se le completaron metadatos (y carátula) de otra canción, al corregir el nombre o el artista en el panel de información se limpian los datos derivados de la identidad anterior (carátula, género, álbum, artista del álbum, sello, comentarios, año, track # y rating) y se vuelven a buscar en Deezer/iTunes para la canción correcta. Los valores que escribas en ese mismo guardado se conservan, y la carátula solo se acepta de resultados verificados por artista/álbum ya que el artista ahora es conocido.

## 📦 Release notes v0.1.5

- **Botones de Descartar y Guardar y analizar:** ahora están fijos arriba del panel (antes quedaban al final tras hacer scroll) para estar siempre visibles.
- **Actualización real de metadatos tras guardar:** al guardar cambios, la pista se vuelve a analizar y los campos editados (artwork, género, artista, álbum, tiempo, BPM, clave, rating, año y comentarios) se actualizan en la tabla solo si es necesario, sin sobrescribir valores manuales innecesariamente.
- **Corrección de artwork:** la carátula se actualiza correctamente tras el re-análisis, incluso si previamente no tenía carátula o estaba en estado de error.
- Smart Playlists: evaluación correcta de reglas combinadas (Match All/Any), soporte para Energy como regla numérica, listas de texto `In`/`Not In`, y compatibilidad con reglas antiguas sin `match`.

## 📦 Release notes v0.1.4

- **Smart Playlists con todas las reglas:** con Match All se cumplen todas las reglas a la vez y con Match Any basta una; ya no se respeta solo la última regla creada. Incluye soporte para el formato antiguo de reglas (array sin `match`), listas de texto con `In`/`Not In` separadas por coma y reglas numéricas de **Energy**.
- **Panel de información editable:** el botón ⓘ del reproductor abre un panel estilo MIXO por track — carátula, rating por estrellas, favorito, Name, Artist, Album, Composer, Remixer, Grouping, Genre, Label, Tags, BPM, Key, Energy, Year, Track # y Comments — además de duración, bitrate, tamaño, reproducciones, fecha de análisis y ruta del archivo.
- **Guardar y analizar:** al guardar se persisten todos los metadatos editables (incluido `rating`, que antes se descartaba) y la pista se re-analiza con los nuevos valores; el BPM, la clave y la energía escritos a mano se conservan tras el re-análisis.
- **Reproductor más bajo:** menor alto (carátula 76→64px, transportes y márgenes reducidos); el ancho no cambia.

## 📦 Release notes v0.1.3

- **Hotfix Windows:** corrige un fallo al iniciar (`no such column: drive_audio_id`) en bases de datos creadas con v0.1.1.
- La migración v19 ahora añade las columnas de audio en nube de forma defensiva y solo remapea datos cuando existen.
- Mejor diagnóstico de arranque: logs por etapa y cuadro de error si falla la carga de la ventana.

## 📦 Release notes v0.1.2

- **Audio en la nube:** cada pista se sube a Google Drive como **MP3 320 kbps** en `SETFORGE/Music`, con un solo archivo por pista (`Título [id] (320k).mp3`).
- **Sin duplicados:** las copias originales sin comprimir se eliminan automáticamente y `drive_file_id` apunta a la copia comprimida.
- **Streaming desde Drive:** las pistas que no existen en local se reproducen directamente desde la nube, con soporte de `Range` para adelantar/atrasar y sin descargar el archivo.
- **Descargas a `SETFORGE/Music`:** “Descargar local” guarda siempre en `SETFORGE/Music`, sin importar la carpeta de importación original. El streaming no escribe nada en disco.
- **“Solo local” borra el archivo físico:** la pista queda como solo-nube y se conserva la copia de Drive.
- Migración de base de datos (v19): las copias existentes en 192 kbps se vuelven a subir en 320 kbps.
- Descarga y subida protegidas contra carreras entre la importación y el sync automático.

## 📦 Release notes v0.1.1

- **Windows:** el instalador ahora incluye el binario correcto de FFmpeg para Windows. La versión 0.1.0 traía un binario de Linux, por lo que el análisis de BPM/clave fallaba.
- **Importación más rápida en Windows:** ya no se calcula el SHA-256 completo de cada archivo durante la importación.
- **Carátulas automáticas:** las pistas sin artwork se completan solas al iniciar y desde Herramientas › Carátulas faltantes, usando la portada local, Deezer e iTunes.
- **Metadatos más precisos:** mejor coincidencia de álbum/artista, reintento de carátulas fallidas después de 7 días y registro de errores de análisis.
- La vista de biblioteca se actualiza cuando llegan carátulas en segundo plano.
- Corrección de empaquetado: el worker de análisis ya no carga todo el Electron al iniciar.

## Release v0.1.0 ⚠️

> **No uses esta versión en Windows.** El instalador incluye por error el binario de FFmpeg de Linux; el análisis de BPM/clave falla. Descarga **v0.1.1** para Windows.

## Requisitos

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

## Estructura

```
apps/
  desktop/           Electron main, preload y renderer
packages/
  core/              Dominio, tipos y helpers compartidos
  audio/             Motor DSP de análisis (FFmpeg decode, tempo, key, waveform)
  exporters/         Exportadores (M3U, Rekordbox, Traktor, ...)
  sync/              Capa sync local-first (Firebase adapter)
```

## Roadmap

- [x] Phase 0 — monorepo, Electron shell, diseño
- [x] Phase 1 — biblioteca import, SQLite, metadata y artwork
- [x] Phase 2 — BPM/key/energy analysis, waveform, playback y cue points
- [x] Phase 3 — playlists, smart playlists, search y duplicados
- [x] Phase 4 — export a M3U, Rekordbox XML y Traktor NML
- [x] Phase 5 — Firebase auth y sync en tiempo real (outbox + worker)
- [ ] Phase 6 — advanced exports (Engine DJ, Serato, Pioneer USB)
- [ ] Phase 7 — mobile app con offline library
- [ ] Phase 8 — playlist matcher y pulido

## Nombre

- Dominio principal: `setforge.com` (disponible al momento de escribir)
- Dominio temático: `setforge.dj` (disponible)
- Bundle/app id: `com.setforge.app`
