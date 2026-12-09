import { useState } from 'react'
import type { ReactNode } from 'react'
import type { PlaylistFolderSummary, PlaylistSummary } from '@setforge/core'

interface PlaylistPanelProps {
  playlists: PlaylistSummary[]
  folders: PlaylistFolderSummary[]
  kind: 'all' | 'recent' | 'playlist' | 'folder'
  activePlaylistId: string | null
  selectedCount: number
  creating: boolean
  onStartCreate: () => void
  onCancelCreate: () => void
  onCreate: (name: string) => Promise<boolean>
  onCreateFolder: (name: string) => Promise<boolean>
  onCreateSmartPlaylist: () => void
  onSelect: (id: string) => void
  onRename: (id: string, name: string) => Promise<boolean>
  onDelete: (id: string) => void
  onAddSelected: (id: string) => void
  onMoveToFolder: (playlistId: string, folderId: string | null) => void
  onDeleteFolder: (id: string) => void
  onBulkDelete: (selection: { playlists: string[]; folders: string[] }) => void
  onSelectAll: () => void
  onRefreshPlaylists: () => void
  onPlaylistContextMenu?: (id: string, x: number, y: number) => void
  onFolderContextMenu?: (id: string, x: number, y: number) => void
  onNotify?: (kind: 'success' | 'error', message: string) => void
}

function NoteIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18V5l11-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="17" cy="16" r="3" />
    </svg>
  )
}

function FolderIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  )
}

function DotsIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="19" cy="12" r="1.7" />
    </svg>
  )
}

function PlusIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function SearchIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

function CloseIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

function CheckIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12l5 5L19 7" />
    </svg>
  )
}

export default function PlaylistPanel({
  playlists,
  folders,
  kind,
  activePlaylistId,
  selectedCount,
  creating,
  onStartCreate,
  onCancelCreate,
  onCreate,
  onCreateFolder,
  onCreateSmartPlaylist,
  onSelect,
  onRename,
  onDelete,
  onAddSelected,
  onMoveToFolder,
  onDeleteFolder,
  onBulkDelete,
  onSelectAll,
  onRefreshPlaylists,
  onPlaylistContextMenu,
  onFolderContextMenu,
  onNotify
}: PlaylistPanelProps): ReactNode {
  const [name, setName] = useState('')
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [menuId, setMenuId] = useState<string | null>(null)
  const [moveMenuId, setMoveMenuId] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set())
  const [selectedItems, setSelectedItems] = useState<Set<string>>(() => new Set())
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null)

  const normalizedFilter = filter.trim().toLowerCase()
  const filteredPlaylists = normalizedFilter
    ? playlists.filter((playlist) => playlist.name.toLowerCase().includes(normalizedFilter))
    : playlists
  const filteredFolders = normalizedFilter
    ? folders.filter((folder) => folder.name.toLowerCase().includes(normalizedFilter))
    : folders

  const closeFilter = (): void => {
    setFilter('')
    setFilterOpen(false)
  }

  const allItemIds = (): string[] => [
    ...folders.map((folder) => `f:${folder.id}`),
    ...playlists.map((playlist) => `p:${playlist.id}`)
  ]

  const toggleItemSelection = (id: string): void => {
    setSelectedItems((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAllItems = (): void => {
    setSelectedItems(new Set(allItemIds()))
  }

  const clearSelection = (): void => {
    setSelectedItems(new Set())
  }

  const submitCreate = async (): Promise<void> => {
    const value = name.trim()
    if (!value) return
    const created = await onCreate(value)
    if (created) {
      setName('')
      onCancelCreate()
    }
  }

  const submitCreateFolder = async (): Promise<void> => {
    const value = folderName.trim()
    if (!value) return
    const created = await onCreateFolder(value)
    if (created) {
      setFolderName('')
      setCreatingFolder(false)
    }
  }

  const submitRename = async (): Promise<void> => {
    if (!renameId) return
    const value = renameValue.trim()
    if (!value) return
    const renamed = await onRename(renameId, value)
    if (renamed) {
      setRenameId(null)
      setRenameValue('')
    }
  }

  const toggleFolder = (id: string): void => {
    setCollapsedFolders((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleBulkDelete = (): void => {
    const playlistIds = [...selectedItems]
      .filter((id) => id.startsWith('p:'))
      .map((id) => id.slice(2))
    const folderIds = [...selectedItems]
      .filter((id) => id.startsWith('f:'))
      .map((id) => id.slice(2))
    if (playlistIds.length === 0 && folderIds.length === 0) return
    onBulkDelete({ playlists: playlistIds, folders: folderIds })
    clearSelection()
  }

  const renderPlaylistRow = (playlist: PlaylistSummary, indent: number): ReactNode => {
    const isActive = kind === 'playlist' && activePlaylistId === playlist.id
    const itemId = `p:${playlist.id}`
    const isSelected = selectedItems.has(itemId)
    return (
      <div className="sidebar-playlist-row" key={playlist.id}>
        <button
          type="button"
          className={`sidebar-item-check${isSelected ? ' checked' : ''}`}
          aria-label={isSelected ? 'Deseleccionar' : 'Seleccionar'}
          onClick={(event) => {
            event.stopPropagation()
            toggleItemSelection(itemId)
          }}
        >
          {isSelected ? <CheckIcon /> : null}
        </button>
        {renameId === playlist.id ? (
          <form
            className="sidebar-playlist-rename"
            style={{ marginLeft: indent * 14 }}
            onSubmit={(event) => {
              event.preventDefault()
              void submitRename()
            }}
          >
            <input
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              autoFocus
              aria-label="Nuevo nombre de la playlist"
            />
            <button type="submit" aria-label="Guardar">
              ✓
            </button>
            <button type="button" aria-label="Cancelar" onClick={() => setRenameId(null)}>
              ×
            </button>
          </form>
        ) : (
          <>
            <button
              type="button"
              className={`sidebar-playlist${isActive ? ' active' : ''}`}
              style={{ marginLeft: indent * 14 }}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData('text/x-setforge-playlist', playlist.id)
                event.dataTransfer.effectAllowed = 'move'
              }}
              onClick={() => onSelect(playlist.id)}
              title={playlist.name}
              onContextMenu={(event) => {
                event.preventDefault()
                onPlaylistContextMenu?.(playlist.id, event.clientX, event.clientY)
              }}
            >
              {playlist.isSmart ? <span className="smart-bolt" aria-hidden="true">⚡</span> : <NoteIcon />}
              <span className="sidebar-playlist-name">{playlist.name}</span>
              <span
                className={`playlist-sync-dot ${playlist.syncStatus === 'synced' ? 'synced' : (playlist.syncStatus ?? 'local')}`}
                title={
                  playlist.syncStatus === 'synced'
                    ? 'En la nube (sincronizada)'
                    : playlist.syncStatus === 'pending'
                      ? 'Solo local (pendiente de subir a la nube)'
                      : 'Solo local'
                }
                aria-label={
                  playlist.syncStatus === 'synced'
                    ? 'En la nube (sincronizada)'
                    : playlist.syncStatus === 'pending'
                      ? 'Solo local (pendiente de subir a la nube)'
                      : 'Solo local'
                }
              />
              <span className="sidebar-playlist-count">{playlist.trackCount}</span>
            </button>
            <button
              type="button"
              className="playlist-menu-trigger"
              aria-label={`Opciones de ${playlist.name}`}
              onClick={() => {
                setMenuId(menuId === playlist.id ? null : playlist.id)
                setMoveMenuId(null)
              }}
            >
              <DotsIcon />
            </button>
            {menuId === playlist.id ? (
              <div className="playlist-row-menu sidebar-playlist-menu">
                {moveMenuId === playlist.id ? (
                  <>
                    <span className="sidebar-menu-label">Mover a carpeta</span>
                    <button
                      type="button"
                      onClick={() => {
                        onMoveToFolder(playlist.id, null)
                        setMenuId(null)
                        setMoveMenuId(null)
                      }}
                    >
                      Sin carpeta
                    </button>
                    {folders.map((folder) => (
                      <button
                        key={folder.id}
                        type="button"
                        className={playlist.folderId === folder.id ? 'active' : undefined}
                        onClick={() => {
                          onMoveToFolder(playlist.id, folder.id)
                          setMenuId(null)
                          setMoveMenuId(null)
                        }}
                      >
                        {folder.name}
                      </button>
                    ))}
                    <button type="button" onClick={() => setMoveMenuId(null)}>
                      Volver
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onAddSelected(playlist.id)
                        setMenuId(null)
                      }}
                    >
                      Añadir seleccionados ({selectedCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenameId(playlist.id)
                        setRenameValue(playlist.name)
                        setMenuId(null)
                      }}
                    >
                      Renombrar
                    </button>
                    <button type="button" onClick={() => setMoveMenuId(playlist.id)}>
                      Mover a carpeta
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => {
                        onDelete(playlist.id)
                        setMenuId(null)
                      }}
                    >
                      Eliminar
                    </button>
                  </>
                )}
              </div>
            ) : null}
          </>
        )}
      </div>
    )
  }

  return (
    <section className="sidebar-playlists" aria-label="Playlists">
      <header className="sidebar-playlists-head">
        <span>Playlists</span>
        <em>{playlists.length}</em>
      </header>

      {selectedItems.size > 0 ? (
        <div className="sidebar-bulk-bar">
          <span>{selectedItems.size} seleccionados</span>
          <button type="button" className="danger" onClick={handleBulkDelete}>
            Eliminar
          </button>
          <button type="button" onClick={clearSelection}>
            Limpiar
          </button>
        </div>
      ) : null}

      <div
        className="sidebar-playlist-list"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('text/x-setforge-playlist')) {
            event.preventDefault()
          }
        }}
        onDrop={(event) => {
          const pid = event.dataTransfer.getData('text/x-setforge-playlist')
          if (pid) {
            event.preventDefault()
            setDragOverFolder(null)
            onMoveToFolder(pid, null)
          }
        }}
      >
        {normalizedFilter ? (
          filteredPlaylists.length === 0 ? (
            <p className="sidebar-playlist-empty">Sin resultados</p>
          ) : (
            filteredPlaylists.map((playlist) => renderPlaylistRow(playlist, 0))
          )
        ) : playlists.length === 0 && folders.length === 0 ? (
          <p className="sidebar-playlist-empty">Aún no hay playlists</p>
        ) : (
          <>
            {filteredFolders.map((folder) => {
              const items = playlists.filter((playlist) => playlist.folderId === folder.id)
              const open = !collapsedFolders.has(folder.id)
              const itemId = `f:${folder.id}`
              const isSelected = selectedItems.has(itemId)
              return (
                <div className="sidebar-folder" key={folder.id}>
                  <div className="sidebar-folder-line">
                    <button
                      type="button"
                      className={`sidebar-item-check${isSelected ? ' checked' : ''}`}
                      aria-label={isSelected ? 'Deseleccionar' : 'Seleccionar'}
                      onClick={() => toggleItemSelection(itemId)}
                    >
                      {isSelected ? <CheckIcon /> : null}
                    </button>
                    <button
                      type="button"
                      className={`sidebar-folder-row${dragOverFolder === folder.id ? ' drag-over' : ''}`}
                      onClick={() => toggleFolder(folder.id)}
                      onDragOver={(event) => {
                        if (event.dataTransfer.types.includes('text/x-setforge-playlist')) {
                          event.preventDefault()
                          setDragOverFolder(folder.id)
                        }
                      }}
                      onDragLeave={() => setDragOverFolder((cur) => (cur === folder.id ? null : cur))}
                      onDrop={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        const pid = event.dataTransfer.getData('text/x-setforge-playlist')
                        setDragOverFolder(null)
                        if (pid) {
                          onMoveToFolder(pid, folder.id)
                          setCollapsedFolders((prev) => { const next = new Set(prev); next.delete(folder.id); return next })
                        }
                      }}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        onFolderContextMenu?.(folder.id, event.clientX, event.clientY)
                      }}
                    >
                      <span className={`tree-caret${open ? ' open' : ''}`}>▸</span>
                      <FolderIcon />
                      <span className="sidebar-folder-name">{folder.name}</span>
                      <span
                        className={`playlist-sync-dot ${folder.syncStatus === 'synced' ? 'synced' : (folder.syncStatus ?? 'local')}`}
                        title={
                          folder.syncStatus === 'synced'
                            ? 'En la nube (sincronizada)'
                            : folder.syncStatus === 'pending'
                              ? 'Solo local (pendiente de subir a la nube)'
                              : 'Solo local'
                        }
                        aria-label={
                          folder.syncStatus === 'synced'
                            ? 'En la nube (sincronizada)'
                            : folder.syncStatus === 'pending'
                              ? 'Solo local (pendiente de subir a la nube)'
                              : 'Solo local'
                        }
                      />
                      <span className="sidebar-playlist-count">{items.length}</span>
                    </button>
                    <button
                      type="button"
                      className="playlist-menu-trigger"
                      aria-label={`Opciones de ${folder.name}`}
                      onClick={() => onDeleteFolder(folder.id)}
                      title="Eliminar carpeta"
                    >
                      <DotsIcon />
                    </button>
                  </div>
                  {open
                    ? items.map((playlist) => renderPlaylistRow(playlist, 1))
                    : null}
                </div>
              )
            })}
            {playlists
              .filter((playlist) => !playlist.folderId)
              .map((playlist) => renderPlaylistRow(playlist, 0))}
          </>
        )}
      </div>

      <div className="sidebar-playlist-actions">
        {creatingFolder ? (
          <form
            className="sidebar-playlist-create"
            onSubmit={(event) => {
              event.preventDefault()
              void submitCreateFolder()
            }}
          >
            <input
              value={folderName}
              onChange={(event) => setFolderName(event.target.value)}
              placeholder="Nombre de la carpeta"
              aria-label="Nombre de la nueva carpeta"
              autoFocus
            />
            <div className="sidebar-playlist-create-actions">
              <button type="submit" className="btn btn-primary btn-small">
                Crear
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => {
                  setFolderName('')
                  setCreatingFolder(false)
                }}
              >
                Cancelar
              </button>
            </div>
          </form>
        ) : creating ? (
          <form
            className="sidebar-playlist-create"
            onSubmit={(event) => {
              event.preventDefault()
              void submitCreate()
            }}
          >
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Nombre de la playlist"
              aria-label="Nombre de la nueva playlist"
              autoFocus
            />
            <div className="sidebar-playlist-create-actions">
              <button type="submit" className="btn btn-primary btn-small">
                Crear
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => {
                  setName('')
                  onCancelCreate()
                }}
              >
                Cancelar
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className="sidebar-new-playlist" onClick={onStartCreate}>
            <PlusIcon />
            Nueva playlist
          </button>
        )}

        <div className="sidebar-more-wrap">
          <button
            type="button"
            className={`sidebar-playlist-search${moreOpen ? ' active' : ''}`}
            aria-label="Más opciones"
            title="Más opciones"
            onClick={() => setMoreOpen((value) => !value)}
          >
            <DotsIcon />
          </button>
          {moreOpen ? (
            <div className="playlist-row-menu sidebar-more-menu">
              <button
                type="button"
                onClick={() => {
                  setCreatingFolder(true)
                  setMoreOpen(false)
                }}
              >
                Nueva Carpeta
              </button>
              <button
                type="button"
                onClick={() => {
                  onStartCreate()
                  setMoreOpen(false)
                }}
              >
                Nueva playlist
              </button>
              <button
                type="button"
                onClick={() => {
                  onCreateSmartPlaylist()
                  setMoreOpen(false)
                }}
              >
                Nueva Smart Playlist
              </button>
              <button
                type="button"
                onClick={() => {
                  onRefreshPlaylists()
                  onNotify?.('success', 'Smart Playlists recargadas (próximamente).')
                  setMoreOpen(false)
                }}
              >
                Recargar Smart Playlist
              </button>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className={`sidebar-playlist-search${filterOpen ? ' active' : ''}`}
          aria-label={filterOpen ? 'Cerrar búsqueda de playlists' : 'Buscar playlist'}
          title={filterOpen ? 'Cerrar búsqueda' : 'Buscar playlist'}
          onClick={() => (filterOpen ? closeFilter() : setFilterOpen(true))}
        >
          {filterOpen ? <CloseIcon /> : <SearchIcon />}
        </button>
      </div>

      {filterOpen ? (
        <label className="sidebar-playlist-filter">
          <SearchIcon />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Buscar playlist"
            aria-label="Buscar playlist"
            autoFocus
          />
        </label>
      ) : null}
    </section>
  )
}