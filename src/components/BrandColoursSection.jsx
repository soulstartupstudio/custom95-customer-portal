import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Plus, Pencil, Trash2, Check, X, Copy, Palette } from 'lucide-react'

// FB-197 (Merel): brand colour codes in the brand kit, e.g. #DAFDC1 & #64B9FF.
// Same component lives in the team app (src/components/BrandColoursSection.jsx) — keep them in sync.
// The DB (table brand_colours) also normalises hex on write; this is the friendly client-side check.

// "dafdc1", "#dafdc1", "#abc" → "#DAFDC1" / "#AABBCC"; anything else → null.
export function normaliseHex(input) {
  let h = String(input || '').trim().replace(/^#/, '').toUpperCase()
  if (/^[0-9A-F]{3}$/.test(h)) h = h.split('').map((c) => c + c).join('')
  return /^[0-9A-F]{6}$/.test(h) ? `#${h}` : null
}

// "#DAFDC1 & #64B9FF" / "dafdc1, 64b9ff" → ['#DAFDC1', '#64B9FF'] (+ the bits that aren't colours)
function parseHexList(text) {
  const parts = String(text || '').split(/[\s,;&/|+]+/).map((s) => s.trim()).filter(Boolean)
  const ok = []; const bad = []
  for (const p of parts) {
    const h = normaliseHex(p)
    if (h) { if (!ok.includes(h)) ok.push(h) } else bad.push(p)
  }
  return { ok, bad }
}

const inputCls = 'text-xs px-2 py-1.5 border border-gray-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-500'

export default function BrandColoursSection({ companyId, canEdit = true, compact = false }) {
  const [colours, setColours] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [draft, setDraft] = useState({ hex: '', name: '', pantone: '' })
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [edit, setEdit] = useState({ name: '', pantone: '' })
  const [copied, setCopied] = useState(null)

  const load = async () => {
    setLoading(true)
    const { data, error: err } = await supabase
      .from('brand_colours')
      .select('id, hex, name, pantone, sort_order, created_at')
      .eq('company_id', companyId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
    if (err) setError(err.message)
    setColours(data ?? [])
    setLoading(false)
  }

  useEffect(() => { if (companyId) load() }, [companyId])

  const parsed = parseHexList(draft.hex)
  const single = parsed.ok.length === 1 && parsed.bad.length === 0 ? parsed.ok[0] : null
  const hexError = draft.hex.trim() && parsed.bad.length
    ? `"${parsed.bad[0]}" isn't a colour code. Use 6 characters like #DAFDC1 (or 3, like #ABC).`
    : null

  const add = async () => {
    if (!parsed.ok.length || parsed.bad.length) return
    const existing = new Set(colours.map((c) => c.hex))
    const fresh = parsed.ok.filter((h) => !existing.has(h))
    if (!fresh.length) { setError(`${parsed.ok.join(', ')} ${parsed.ok.length > 1 ? 'are' : 'is'} already in the brand colours.`); return }
    setSaving(true); setError(null)
    const base = colours.reduce((m, c) => Math.max(m, c.sort_order ?? 0), 0)
    const oneColour = parsed.ok.length === 1
    const rows = fresh.map((hex, i) => ({
      company_id: companyId,
      hex,
      // Name / Pantone only make sense for a single colour.
      name: oneColour ? (draft.name.trim() || null) : null,
      pantone: oneColour ? (draft.pantone.trim() || null) : null,
      sort_order: base + i + 1,
    }))
    const { error: err } = await supabase.from('brand_colours').insert(rows)
    setSaving(false)
    if (err) { setError(err.code === '23505' ? 'That colour is already in the brand colours.' : err.message); return }
    setDraft({ hex: '', name: '', pantone: '' })
    await load()
  }

  const startEdit = (c) => { setEditingId(c.id); setEdit({ name: c.name || '', pantone: c.pantone || '' }) }

  const saveEdit = async (c) => {
    setError(null)
    const { error: err } = await supabase.from('brand_colours')
      .update({ name: edit.name.trim() || null, pantone: edit.pantone.trim() || null })
      .eq('id', c.id)
    if (err) { setError(err.message); return }
    setEditingId(null)
    await load()
  }

  const remove = async (c) => {
    if (!confirm(`Remove ${c.hex}${c.name ? ` (${c.name})` : ''} from the brand colours?`)) return
    setError(null)
    const { error: err } = await supabase.from('brand_colours').delete().eq('id', c.id)
    if (err) { setError(err.message); return }
    setColours((cs) => cs.filter((x) => x.id !== c.id))
  }

  const copy = async (hex) => {
    try { await navigator.clipboard.writeText(hex) } catch { /* clipboard blocked — still show the code */ }
    setCopied(hex)
    setTimeout(() => setCopied((h) => (h === hex ? null : h)), 1200)
  }

  return (
    <div>
      {!compact && (
        <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 mb-2">
          <Palette size={13} className="text-gray-400" />Brand colours
        </div>
      )}

      {loading ? (
        <div className="text-xs text-gray-400">Loading…</div>
      ) : colours.length === 0 ? (
        <div className="text-sm text-gray-400 py-4 text-center border border-dashed border-gray-200 rounded-lg mb-3">
          {canEdit ? 'Add your brand colours, e.g. #DAFDC1' : 'No brand colours yet.'}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 mb-3">
          {colours.map((c) => (
            <div key={c.id} className="border border-gray-200 rounded-lg overflow-hidden bg-white group relative">
              <button
                type="button"
                onClick={() => copy(c.hex)}
                className="block w-full h-16 ring-1 ring-inset ring-black/5"
                style={{ backgroundColor: c.hex }}
                title={`Copy ${c.hex}`}
                aria-label={`Copy ${c.hex}`}
              />
              <div className="p-2">
                <button type="button" onClick={() => copy(c.hex)}
                  className="text-xs font-semibold text-gray-900 font-mono inline-flex items-center gap-1 hover:text-blue-600"
                  title="Copy colour code">
                  {copied === c.hex ? <><Check size={11} className="text-green-600" />Copied</> : <>{c.hex}<Copy size={10} className="text-gray-300" /></>}
                </button>
                {editingId === c.id ? (
                  <div className="mt-1.5 space-y-1.5">
                    <input type="text" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveEdit(c); if (e.key === 'Escape') setEditingId(null) }}
                      placeholder="Name, e.g. Primary green" autoFocus className={`${inputCls} w-full`} />
                    <input type="text" value={edit.pantone} onChange={(e) => setEdit({ ...edit, pantone: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveEdit(c); if (e.key === 'Escape') setEditingId(null) }}
                      placeholder="Pantone, e.g. 2295 C" className={`${inputCls} w-full`} />
                    <div className="flex justify-end gap-1">
                      <button type="button" onClick={() => setEditingId(null)} className="w-6 h-6 rounded-md text-gray-500 hover:bg-gray-100 flex items-center justify-center" title="Cancel"><X size={12} /></button>
                      <button type="button" onClick={() => saveEdit(c)} className="w-6 h-6 rounded-md bg-blue-600 text-white hover:bg-blue-700 flex items-center justify-center" title="Save"><Check size={12} /></button>
                    </div>
                  </div>
                ) : (
                  <>
                    {c.name && <div className="text-[11px] text-gray-700 truncate" title={c.name}>{c.name}</div>}
                    {c.pantone && <div className="text-[10px] text-gray-400 truncate" title={c.pantone}>Pantone {c.pantone.replace(/^pantone\s*/i, '')}</div>}
                  </>
                )}
              </div>
              {canEdit && editingId !== c.id && (
                <div className="absolute top-1.5 right-1.5 flex gap-1 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                  <button type="button" onClick={() => startEdit(c)}
                    className="w-6 h-6 rounded-full bg-white/95 shadow-sm hover:bg-blue-50 text-gray-600 hover:text-blue-600 flex items-center justify-center"
                    title="Edit name / Pantone"><Pencil size={11} /></button>
                  <button type="button" onClick={() => remove(c)}
                    className="w-6 h-6 rounded-full bg-white/95 shadow-sm hover:bg-red-50 text-gray-600 hover:text-red-600 flex items-center justify-center"
                    title="Remove colour"><Trash2 size={11} /></button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {canEdit && (
        <div className="border border-gray-200 rounded-xl p-3 bg-gray-50/40 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="color"
              value={(single || '#FFFFFF').toLowerCase()}
              onChange={(e) => setDraft({ ...draft, hex: e.target.value.toUpperCase() })}
              className="w-9 h-8 p-0.5 border border-gray-200 rounded-md bg-white cursor-pointer shrink-0"
              title="Pick a colour"
              aria-label="Pick a colour"
            />
            <input type="text" value={draft.hex} onChange={(e) => setDraft({ ...draft, hex: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') add() }}
              placeholder="#DAFDC1" aria-label="Colour code"
              className={`${inputCls} font-mono w-full sm:w-32 ${hexError ? 'border-red-300' : ''}`} />
            <input type="text" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') add() }}
              placeholder="Name (optional)" aria-label="Colour name"
              disabled={parsed.ok.length > 1}
              className={`${inputCls} flex-1 min-w-[8rem] disabled:bg-gray-50`} />
            <input type="text" value={draft.pantone} onChange={(e) => setDraft({ ...draft, pantone: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') add() }}
              placeholder="Pantone (optional)" aria-label="Pantone"
              disabled={parsed.ok.length > 1}
              className={`${inputCls} w-full sm:w-36 disabled:bg-gray-50`} />
            <button type="button" onClick={add} disabled={saving || !parsed.ok.length || !!hexError}
              className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed">
              <Plus size={12} />{saving ? 'Adding…' : parsed.ok.length > 1 ? `Add ${parsed.ok.length} colours` : 'Add colour'}
            </button>
          </div>
          {hexError
            ? <p className="text-[11px] text-red-600">{hexError}</p>
            : <p className="text-[10px] text-gray-400">Type or paste a code (DAFDC1, #dafdc1 or #abc all work), or pick one. Paste several at once, e.g. "#DAFDC1 & #64B9FF".</p>}
        </div>
      )}

      {error && <div className="text-sm text-red-600 bg-red-50 rounded-lg p-2 mt-2">{error}</div>}
    </div>
  )
}
