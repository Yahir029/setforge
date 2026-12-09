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
  onFolderContextMenu?: (node: LibraryFolder, x: number, y: number) => void
}

export default function CollectionSidebar({
  stats,
  kind,
  onSelectAll,
  onSelectRecent
}: CollectionSidebarProps): ReactNode {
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
      </div>
    </section>
  )
}
