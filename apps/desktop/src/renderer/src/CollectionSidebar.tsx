import { useState } from 'react'
import type { ReactNode } from 'react'
import type { LibraryStats } from '@setforge/core'
import type { LibraryFolder } from '../../shared/ipc'

export type CollectionKind = 'all' | 'recent' | 'playlist' | 'folder'

interface CollectionSidebarProps {
  stats: LibraryStats
  folders: LibraryFolder[]
  kind: CollectionKind
  activeFolderPath: string | null
  onSelectAll: () => void
  onSelectRecent: () => void
  onSelectFolder: (path: string, name: string) => void
  onCreateFolder: (parentPath: string, name: string) => Promise<void>
  onRefreshFolders: () => Promise<void>
}

function FolderIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  )
}

function NoteIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18V5l11-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="17" cy="16" r="3" />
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

function DotsIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="19" cy="12" r="1.7" />
    </svg>
  )
}

interface FolderBranchProps {
  node: LibraryFolder
  depth: number
  collapsed: Set<string>
  onToggle: (path: string) => void
  activePath: string | null
  onSelect: (path: string, name: string) => void
}

function FolderBranch({ node, depth, collapsed, onToggle, activePath, onSelect }: FolderBranchProps): ReactNode {
  const open = !collapsed.has(node.path)
  const hasChildren = node.children.length > 0
  const isActive = activePath === node.path
  return (
    <>
      <div className="collection-tree-line">
        <button
          type="button"
          className="tree-caret-btn"
          aria-label={open ? 'Colapsar' : 'Expandir'}
          onClick={() => {
            if (hasChildren) onToggle(node.path)
          }}
          disabled={!hasChildren}
        >
          {hasChildren ? <span className={`tree-caret${open ? ' open' : ''}`}>▸</span> : null}
        </button>
        <button
          type="button"
          className={`collection-tree-row folder${isActive ? ' active' : ''}`}
          style={{ paddingLeft: 4 + depth * 12 }}
          onClick={() => onSelect(node.path, node.name)}
        >
          <FolderIcon />
          <span className="tree-name">{node.name}</span>
          <span className="tree-count">{node.trackCount.toLocaleString('es-MX')}</span>
        </button>
      </div>
      {open && hasChildren ? (
        <div className="collection-tree-children">
          {node.children.map((child) => (
            <FolderBranch
              key={child.path}
              node={child}
              depth={depth + 1}
              collapsed={collapsed}
              onToggle={onToggle}
              activePath={activePath}
              onSelect={onSelect}
            />
          ))}
        </div>
      ) : null}
    </>
  )
}

export default function CollectionSidebar({
  stats,
  folders,
  kind,
  activeFolderPath,
  onSelectAll,
  onSelectRecent,
  onSelectFolder,
  onCreateFolder,
  onRefreshFolders
}: CollectionSidebarProps): ReactNode {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const toggle = (path: string): void => {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const submitCreateFolder = async (): Promise<void> => {
    const name = newFolderName.trim()
    if (!name) return
    const parent = activeFolderPath ?? (folders.length > 0 ? folders[0].path : null)
    if (!parent) return
    await onCreateFolder(parent, name)
    setNewFolderName('')
    setCreatingFolder(false)
  }

  return (
    <section className="sidebar-collection" aria-label="Colección">
      <div className="collection-quick">
        <button type="button" className="collection-quick-row" disabled title="La cola llegará pronto">
          Cola
        </button>
        <button
          type="button"
          className={`collection-quick-row${kind === 'all' ? ' active' : ''}`}
          onClick={onSelectAll}
        >
          Todos los tracks
          <span>{stats.tracks.toLocaleString('es-MX')}</span>
        </button>
        <button
          type="button"
          className={`collection-quick-row${kind === 'recent' ? ' active' : ''}`}
          onClick={onSelectRecent}
        >
          Añadidos recientemente
          <span>{stats.tracks.toLocaleString('es-MX')}</span>
        </button>
        <button type="button" className="collection-quick-row" disabled title="Aún no hay carpeta vigilada">
          Carpeta vigilada
          <em>Inactiva</em>
        </button>
      </div>

      <div className="collection-tree">
        {folders.length === 0 ? (
          <p className="collection-tree-empty">Importa una carpeta para ver su estructura.</p>
        ) : (
          folders.map((root) => (
            <FolderBranch
              key={root.path}
              node={root}
              depth={0}
              collapsed={collapsed}
              onToggle={toggle}
              activePath={activeFolderPath}
              onSelect={onSelectFolder}
            />
          ))
        )}
      </div>

      {folders.length > 0 ? (
        <div className="sidebar-playlist-actions">
          {creatingFolder ? (
            <form
              className="sidebar-folder-create"
              style={{ flex: 1 }}
              onSubmit={(event) => {
                event.preventDefault()
                void submitCreateFolder()
              }}
            >
              <input
                value={newFolderName}
                onChange={(event) => setNewFolderName(event.target.value)}
                placeholder="Nombre de la nueva carpeta"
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
                    setNewFolderName('')
                    setCreatingFolder(false)
                  }}
                >
                  Cancelar
                </button>
              </div>
            </form>
          ) : (
            <button type="button" className="sidebar-new-playlist" onClick={() => setCreatingFolder(true)}>
              <PlusIcon />
              Nueva carpeta
            </button>
          )}

          <div className="sidebar-more-wrap">
            <button
              type="button"
              className="sidebar-playlist-search"
              aria-label="Opciones de carpetas"
              title="Opciones de carpetas"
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
                  Nueva carpeta
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void onRefreshFolders()
                    setMoreOpen(false)
                  }}
                >
                  Refrescar carpetas
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}