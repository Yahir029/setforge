import { useState, type ReactNode } from 'react'
import type { SmartRule, SmartRules } from '../../shared/ipc'

const TEXT_FIELDS = ['Album','Artist','Comments','Composer','FilePath','Genre','Grouping','Key','Kind','Label','Mix','Name','Not In Playlist','Remixer','Tags']
const NUM_FIELDS = ['BitRate','BPM','Duration (mins)','Energy','PlayCount','Rating','SampleRate','Size (MB)','Year']
const BOOL_FIELDS = ['Analyzed','Favourite','Orphaned Track']
const DATE_FIELDS = ['DateAdded']
const COLOR_FIELDS = ['Color']

const TEXT_OPS = ['Includes','Equal','Not Equal','Not Include','Starts With','Ends With','Exists','In','Not In']
const NUM_OPS = ['Greater than','Equal','Less than','Range','Greater than or Equal','Less than or Equal','Not Equal']
const BOOL_OPS = ['Is']
const DATE_OPS = ['Greater than','Less than','Equal','Not Equal']
const COLOR_OPS = ['Equal','Not Equal']
const PLAYLIST_OPS = ['Is Not','Is']
const COLORS = ['#ff2d78','#ff5ea8','#ff7ac8','#ff9ad5','#c084fc','#a855f7','#7c3aed','#6366f1','#3b82f6','#38bdf8','#22d3ee','#2dd4bf','#34d399','#4ade80','#a3e635','#facc15','#fbbf24','#fb923c','#f97316','#ef4444','#f87171','#94a3b8','#e5e7eb','#111827','none']

function fieldType(field: string): 'text'|'num'|'bool'|'date'|'color' {
  if (NUM_FIELDS.includes(field)) return 'num'
  if (BOOL_FIELDS.includes(field)) return 'bool'
  if (DATE_FIELDS.includes(field)) return 'date'
  if (COLOR_FIELDS.includes(field)) return 'color'
  return 'text'
}
function opsFor(field: string): string[] {
  if (field === 'Not In Playlist') return PLAYLIST_OPS
  const t = fieldType(field)
  if (t === 'num') return field === 'BPM' ? [...NUM_OPS, 'Is Around'] : NUM_OPS
  if (t === 'bool') return BOOL_OPS
  if (t === 'date') return DATE_OPS
  if (t === 'color') return COLOR_OPS
  return TEXT_OPS
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function nowLocalDateTime(): string {
  const now = new Date()
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}T${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`
}

function splitDateTime(value: unknown): { date: string; time: string } {
  const raw = String(value ?? '').trim()
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}(?::\d{2})?))?/)
  if (match) {
    const date = match[1]
    const time = (match[2] ?? '00:00:00')
    const normalizedTime = time.length === 5 ? `${time}:00` : time.slice(0, 8)
    return { date, time: normalizedTime }
  }
  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) {
    return {
      date: `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`,
      time: `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}:${pad2(parsed.getSeconds())}`
    }
  }
  return { date: '', time: '' }
}

function combineDateTime(date: string, time: string): string {
  if (!date) return ''
  return `${date}T${time || '00:00:00'}`
}

function defaultValue(field: string): any {
  const t = fieldType(field)
  if (field === 'Analyzed') return 'false'
  if (t === 'bool') return 'true'
  if (t === 'color') return 'none'
  if (t === 'date') return nowLocalDateTime()
  return ''
}

function defaultOperator(field: string): string {
  if (field === 'Not In Playlist') return 'Is Not'
  const t = fieldType(field)
  if (t === 'num' || t === 'date') return 'Greater than'
  if (t === 'bool') return 'Is'
  return 'Equal'
}

function isRuleValid(rule: SmartRule): boolean {
  if (!rule.field || !rule.operator) return false
  const t = fieldType(rule.field)
  if (rule.operator === 'Exists') {
    if (t === 'text') {
      return rule.value == null || rule.value === '' || rule.value === 'true' || rule.value === 'false' || typeof rule.value === 'boolean'
    }
    return true
  }
  if (rule.field === 'Not In Playlist') return String(rule.value ?? '').trim().length > 0
  if (t === 'bool') return rule.value === 'true' || rule.value === 'false' || typeof rule.value === 'boolean'
  if (t === 'color') return typeof rule.value === 'string' && rule.value.length > 0
  if (t === 'date') {
    return Boolean(rule.value) && !Number.isNaN(new Date(String(rule.value)).getTime())
  }
  if (t === 'num') {
    if (rule.operator === 'Range') {
      const rawMin = (rule.value as any)?.min
      const rawMax = (rule.value as any)?.max
      if (rawMin == null || rawMax == null || rawMin === '' || rawMax === '') return false
      return !Number.isNaN(Number(rawMin)) && !Number.isNaN(Number(rawMax))
    }
    const raw = String(rule.value ?? '').trim()
    return raw.length > 0 && !Number.isNaN(Number(raw))
  }
  return String(rule.value ?? '').trim().length > 0
}

interface Props {
  initialName?: string
  initialRules?: SmartRules | null
  playlists?: Array<{ id: string; name: string }>
  onClose: () => void
  onSave: (name: string, rules: SmartRules) => Promise<void>
}

export default function SmartPlaylistModal({ initialName = '', initialRules, playlists = [], onClose, onSave }: Props): ReactNode {
  const [name, setName] = useState(initialName)
  const [match, setMatch] = useState<'all'|'any'>(initialRules?.match ?? 'all')
  const [rules, setRules] = useState<SmartRule[]>(initialRules?.rules?.length ? initialRules.rules : [])
  const [saving, setSaving] = useState(false)
  const [showRulePicker, setShowRulePicker] = useState(false)

  const canSave = name.trim().length > 0 && rules.length > 0 && rules.every(isRuleValid)

  const addRule = (field: string) => {
    setRules((prev) => [...prev, { field, operator: defaultOperator(field), value: defaultValue(field) }])
    setShowRulePicker(false)
  }
  const updateRule = (i: number, patch: Partial<SmartRule>) => setRules((prev) => prev.map((r, idx) => idx === i ? { ...r, ...patch } : r))
  const removeRule = (i: number) => setRules((prev) => prev.filter((_, idx) => idx !== i))
  const onFieldChange = (i: number, field: string) => {
    updateRule(i, { field, operator: defaultOperator(field), value: defaultValue(field) })
  }

  const save = async () => {
    if (!canSave || saving) return
    setSaving(true)
    try { await onSave(name.trim(), { match, rules }) } finally { setSaving(false) }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card smart-modal" onClick={(e) => { e.stopPropagation(); if (showRulePicker) setShowRulePicker(false) }}>
        <div className="smart-head">
          <span className="smart-head-icon">⚡</span>
          <h3>{initialName ? 'Editar Smart Playlist' : 'Nueva Smart Playlist'}</h3>
        </div>

        <div className="smart-body">
        <label className="smart-label">Nombre de la lista
          <input className="smart-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre..." />
        </label>

        <div className="smart-match">
          <button type="button" className={`smart-match-btn${match === 'all' ? ' active' : ''}`} onClick={() => setMatch('all')}>Match All</button>
          <button type="button" className={`smart-match-btn${match === 'any' ? ' active' : ''}`} onClick={() => setMatch('any')}>Match Any</button>
        </div>

        <div className="smart-rules">
          {rules.length === 0 ? <div className="smart-empty">Añade reglas para definir esta lista inteligente.</div> : rules.map((rule, i) => {
            const t = fieldType(rule.field)
            const ops = opsFor(rule.field)
            return (
              <div className="smart-rule" key={i}>
                <select className="smart-select" value={rule.field} onChange={(e) => onFieldChange(i, e.target.value)}>
                  <optgroup label="Texto">{TEXT_FIELDS.map(f => <option key={f} value={f}>{f}</option>)}</optgroup>
                  <optgroup label="Numérico">{NUM_FIELDS.map(f => <option key={f} value={f}>{f}</option>)}</optgroup>
                  <optgroup label="Booleano">{BOOL_FIELDS.map(f => <option key={f} value={f}>{f}</option>)}</optgroup>
                  <optgroup label="Especial">{[...COLOR_FIELDS, ...DATE_FIELDS].map(f => <option key={f} value={f}>{f}</option>)}</optgroup>
                </select>

                <select className="smart-select" value={rule.operator} onChange={(e) => {
                  const op = e.target.value
                  const patch: Partial<SmartRule> = { operator: op }
                  if (op === 'Exists') patch.value = t === 'text' ? 'true' : ''
                  else if (op === 'Range' && typeof rule.value !== 'object') patch.value = { min: '', max: '' }
                  else if (op !== 'Range' && typeof rule.value === 'object') patch.value = ''
                  updateRule(i, patch)
                }}>
                  {ops.map(op => <option key={op} value={op}>{op}</option>)}
                </select>

                <div className="smart-value">
                  {rule.operator === 'Exists' && t === 'text' ? (
                    <select className="smart-select" value={rule.value === 'false' || rule.value === false ? 'false' : 'true'} onChange={(e) => updateRule(i, { value: e.target.value })}>
                      <option value="true">True</option>
                      <option value="false">False</option>
                    </select>
                  ) : rule.operator === 'Exists' ? <span className="smart-muted">—</span>
                  : rule.field === 'Not In Playlist' ? (
                    <select className="smart-select" value={String(rule.value ?? '')} onChange={(e) => updateRule(i, { value: e.target.value })}>
                      <option value="">Seleccionar playlist...</option>
                      {playlists.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  ) : t === 'bool' ? (
                    <select className="smart-select" value={String(rule.value)} onChange={(e) => updateRule(i, { value: e.target.value })}>
                      <option value="true">True</option>
                      <option value="false">False</option>
                    </select>
                  ) : t === 'date' ? (
                    <div className="smart-range">
                      {(() => {
                        const parts = splitDateTime(rule.value)
                        return (
                          <>
                            <input
                              className="smart-input"
                              type="date"
                              value={parts.date}
                              onChange={(e) => updateRule(i, { value: combineDateTime(e.target.value, parts.time) })}
                            />
                            <input
                              className="smart-input"
                              type="time"
                              step={1}
                              value={parts.time}
                              onChange={(e) => updateRule(i, { value: combineDateTime(parts.date, e.target.value) })}
                            />
                          </>
                        )
                      })()}
                    </div>
                  ) : t === 'color' ? (
                    <div className="smart-colors">
                      {COLORS.map(c => c === 'none' ? (
                        <button key={c} type="button" className={`smart-color none${rule.value === c ? ' sel' : ''}`} onClick={() => updateRule(i, { value: c })}>Sin color</button>
                      ) : (
                        <button key={c} type="button" className={`smart-color${rule.value === c ? ' sel' : ''}`} style={{ background: c }} onClick={() => updateRule(i, { value: c })} />
                      ))}
                    </div>
                  ) : t === 'num' && rule.operator === 'Range' ? (
                    <div className="smart-range">
                      <input className="smart-input" type="number" placeholder="Min" value={(rule.value as any)?.min ?? ''} onChange={(e) => updateRule(i, { value: { ...(typeof rule.value === 'object' ? rule.value : {}), min: e.target.value } })} />
                      <input className="smart-input" type="number" placeholder="Max" value={(rule.value as any)?.max ?? ''} onChange={(e) => updateRule(i, { value: { ...(typeof rule.value === 'object' ? rule.value : {}), max: e.target.value } })} />
                    </div>
                  ) : t === 'num' ? (
                    <input className="smart-input" type="number" value={String(rule.value ?? '')} onChange={(e) => updateRule(i, { value: e.target.value })} placeholder="0" />
                  ) : (
                    <input className="smart-input" type="text" placeholder={rule.operator === 'In' ? 'valor1, valor2...' : 'Escribe aquí...'} value={String(rule.value ?? '')} onChange={(e) => updateRule(i, { value: e.target.value })} />
                  )}
                </div>

                <button type="button" className="smart-remove" onClick={() => removeRule(i)} aria-label="Eliminar regla">×</button>
              </div>
            )
          })}
        </div>

        <div className="smart-add-wrap">
          <button type="button" className="smart-add-rule" onClick={() => setShowRulePicker((v) => !v)}>+ Añadir regla</button>
        </div>
        </div>

        {showRulePicker ? (
          <div className="smart-rule-picker-backdrop" onClick={(e) => { e.stopPropagation(); setShowRulePicker(false) }}>
            <div className="smart-rule-picker" onClick={(e) => e.stopPropagation()}>
              <div className="smart-rule-picker-title">Seleccionar regla</div>
              <div className="smart-rule-picker-grid">
                <div className="smart-rule-picker-group">
                  <div className="smart-rule-picker-label">Texto</div>
                  {TEXT_FIELDS.map((f) => <button key={f} type="button" className="smart-rule-picker-item" onClick={() => addRule(f)}>{f}</button>)}
                </div>
                <div className="smart-rule-picker-group">
                  <div className="smart-rule-picker-label">Numérico</div>
                  {NUM_FIELDS.map((f) => <button key={f} type="button" className="smart-rule-picker-item" onClick={() => addRule(f)}>{f}</button>)}
                </div>
                <div className="smart-rule-picker-group">
                  <div className="smart-rule-picker-label">Booleano</div>
                  {BOOL_FIELDS.map((f) => <button key={f} type="button" className="smart-rule-picker-item" onClick={() => addRule(f)}>{f}</button>)}
                </div>
                <div className="smart-rule-picker-group">
                  <div className="smart-rule-picker-label">Especial</div>
                  {[...COLOR_FIELDS, ...DATE_FIELDS].map((f) => <button key={f} type="button" className="smart-rule-picker-item" onClick={() => addRule(f)}>{f}</button>)}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <div className="smart-actions">
          <button type="button" className="smart-cancel" onClick={onClose}>CANCELAR</button>
          <button type="button" className="smart-save" disabled={!canSave || saving} onClick={() => void save()}>
            {saving ? 'GUARDANDO...' : 'GUARDAR'}
          </button>
        </div>
      </div>
    </div>
  )
}
