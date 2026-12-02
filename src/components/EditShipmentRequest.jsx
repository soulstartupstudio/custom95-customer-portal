// FB-195 (Qonto DE, Dec 2026): change a shipment request while it is still "Pending review":
// the recipient contact (phone!), the event name, the notes and the items (pieces, add, remove).
// Same limits as the request wizard: stock that is free (plus what this request already holds)
// and, for warehouse-only team members, what is left of their allowance. The database only
// accepts the change while the request is pending (RLS). Items change as delete + insert so the
// stock reservation triggers stay right. Every edit adds a dated line to the notes, so the team
// sees what changed when they pick the request up.
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { X, Package, Trash2, Plus, Pencil, AlertCircle, User, Phone, Mail, MapPin } from 'lucide-react'
import { PrimaryButton, SecondaryButton, formatCents } from './ui'
import { ItemPicker } from './RequestShipmentWizard'
import { isWarehouseOnly, loadAllowances, withAllowances } from '../lib/teamAccess'
import { calcShipment, normalizeCountry, guessProductDims, loadShippingConfig } from '../lib/shippingCalc'

const EDIT_LOG = /^\[Edited in the portal/
const DEFAULT_FALLBACK_G = 250
const DEFAULT_FALLBACK_ML = 800

// The wizard writes the return pick-up block first ("RETURN SHIPMENT — …"). It stays as it is;
// the customer edits their own notes. Earlier edit lines stay too, below the notes.
function splitNotes(notes) {
  let rest = notes || ''
  let returnBlock = ''
  if (rest.startsWith('RETURN SHIPMENT')) {
    const cut = rest.indexOf('\n\n')
    returnBlock = cut < 0 ? rest : rest.slice(0, cut)
    rest = cut < 0 ? '' : rest.slice(cut + 2)
  }
  const lines = rest.split('\n')
  const log = lines.filter((l) => EDIT_LOG.test(l))
  const own = lines.filter((l) => !EDIT_LOG.test(l)).join('\n').trim()
  return { returnBlock, own, log }
}

const inputCls = 'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white'
const fmtDay = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export default function EditShipmentRequest({ request, items: requestItems, company, contact, onClose, onSaved }) {
  const notesParts = useMemo(() => splitNotes(request.notes), [request.notes])
  const [contactName, setContactName] = useState(request.ship_to_contact_name || '')
  const [contactPhone, setContactPhone] = useState(request.ship_to_contact_phone || '')
  const [contactEmail, setContactEmail] = useState(request.ship_to_contact_email || '')
  const [eventName, setEventName] = useState(request.event_name || '')
  const [notes, setNotes] = useState(notesParts.own)
  const [items, setItems] = useState(null) // [{ inventory_id, qty, max, product_name, ... }]
  const [pickerOpen, setPickerOpen] = useState(false)
  const [shipConfig, setShipConfig] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  // Pieces this request holds now, per inventory item (they are reserved, so they count as free).
  const heldByInventoryId = useMemo(() => {
    const m = new Map()
    for (const r of requestItems || []) m.set(r.inventory_id, (m.get(r.inventory_id) || 0) + r.qty)
    return m
  }, [requestItems])

  useEffect(() => {
    let cancelled = false
    loadShippingConfig(supabase).then((cfg) => { if (!cancelled) setShipConfig(cfg) }).catch(() => {})
    ;(async () => {
      const ids = [...heldByInventoryId.keys()]
      let rows = []
      if (ids.length) {
        const { data } = await supabase
          .from('warehouse_inventory_client')
          .select('id, product_name, sku, variant, product_photo_url, available_qty, unit_weight_grams, unit_volume_ml')
          .in('id', ids)
        rows = data ?? []
        if (isWarehouseOnly(contact)) {
          try { rows = withAllowances(rows, await loadAllowances(contact.id)) } catch { /* stock as is */ }
        }
      }
      const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
      if (cancelled) return
      setItems([...heldByInventoryId.entries()].map(([invId, qty]) => {
        const inv = byId[invId] || {}
        return {
          inventory_id: invId, qty,
          max: Math.max(qty, (inv.available_qty ?? 0) + qty),
          product_name: inv.product_name || 'Item', variant: inv.variant, sku: inv.sku,
          product_photo_url: inv.product_photo_url, unit_weight_grams: inv.unit_weight_grams, unit_volume_ml: inv.unit_volume_ml,
        }
      }))
    })()
    return () => { cancelled = true }
  }, [request.id])

  const selectedByInventoryId = useMemo(() => new Map((items || []).map((i) => [i.inventory_id, i.qty])), [items])

  const addItem = (inv) => {
    setItems((arr) => {
      const existing = arr.find((x) => x.inventory_id === inv.id)
      if (existing) return arr.map((x) => (x.inventory_id === inv.id && x.qty < x.max ? { ...x, qty: x.qty + 1 } : x))
      return [...arr, {
        inventory_id: inv.id, qty: 1,
        max: (inv.available_qty ?? 0) + (heldByInventoryId.get(inv.id) || 0),
        product_name: inv.product_name, variant: inv.variant, sku: inv.sku, product_photo_url: inv.product_photo_url,
        unit_weight_grams: inv.unit_weight_grams, unit_volume_ml: inv.unit_volume_ml,
      }]
    })
  }
  const setQty = (invId, qty) => setItems((arr) => arr.map((x) => (x.inventory_id === invId ? { ...x, qty: Math.max(1, Math.min(x.max, qty)) } : x)))
  const removeItem = (invId) => setItems((arr) => arr.filter((x) => x.inventory_id !== invId))

  const itemsChanged = !!items && (items.length !== heldByInventoryId.size || items.some((i) => heldByInventoryId.get(i.inventory_id) !== i.qty))

  // New shipping price for the same service when the items change (the wizard's calculator).
  const newQuote = useMemo(() => {
    if (!itemsChanged || request.quoted_price_cents == null || !shipConfig || !items?.length) return null
    const calcInput = items.map((it) => {
      const guess = guessProductDims(it.product_name)
      const grams = it.unit_weight_grams ?? guess?.grams ?? DEFAULT_FALLBACK_G
      const ml = it.unit_volume_ml ?? guess?.ml ?? DEFAULT_FALLBACK_ML
      return { weightKg: grams / 1000, volumeL: ml / 1000, quantity: it.qty }
    })
    const res = calcShipment({ items: calcInput, country: normalizeCountry(request.ship_to_country), config: shipConfig })
    const opt = res.options.find((o) => o.id === request.quoted_service_id)
    if (!opt) return { unknown: true }
    return {
      cents: Math.round((request.quoted_price_includes_vat ? opt.totalInclVat : opt.total) * 100),
      boxes: opt.boxes || null,
      weightKg: res.totalWeightKg || null,
    }
  }, [itemsChanged, items, shipConfig, request])

  const contactChanges = [
    contactName.trim() !== (request.ship_to_contact_name || '') && 'recipient name',
    contactPhone.trim() !== (request.ship_to_contact_phone || '') && 'phone',
    contactEmail.trim() !== (request.ship_to_contact_email || '') && 'email',
    eventName.trim() !== (request.event_name || '') && 'event name',
    notes.trim() !== notesParts.own && 'notes',
  ].filter(Boolean)
  const dirty = contactChanges.length > 0 || itemsChanged

  const blockedReason = (() => {
    if (!items) return null
    if (!items.length) return 'Keep at least one product.'
    if (!contactName.trim() || !contactPhone.trim() || !contactEmail.trim()) return 'The recipient needs a name, phone and email.'
    if (!/^\S+@\S+\.\S+$/.test(contactEmail.trim())) return 'Check the email address.'
    if (!dirty) return 'Nothing changed yet.'
    return null
  })()

  const save = async () => {
    setSaving(true); setError(null)
    const who = [contact?.first_name, contact?.last_name].filter(Boolean).join(' ') || contact?.email || 'customer'
    const itemNotes = []
    if (itemsChanged) {
      for (const it of items) {
        const before = heldByInventoryId.get(it.inventory_id)
        const name = [it.product_name, it.variant].filter(Boolean).join(' · ')
        if (before == null) itemNotes.push(`+ ${name} ×${it.qty}`)
        else if (before !== it.qty) itemNotes.push(`${name} ${before}→${it.qty}`)
      }
      for (const r of requestItems || []) {
        if (!items.some((i) => i.inventory_id === r.inventory_id)) itemNotes.push(`− ${r.warehouse_inventory?.product_name || 'item'}${r.warehouse_inventory?.variant ? ` · ${r.warehouse_inventory.variant}` : ''}`)
      }
    }
    const changeText = [...contactChanges, ...(itemNotes.length ? [`items (${itemNotes.join(', ')})`] : [])].join(', ')
    const logLine = `[Edited in the portal ${fmtDay(new Date())} by ${who}: ${changeText}]`
    const fullNotes = [notesParts.returnBlock, notes.trim(), [...notesParts.log, logLine].join('\n')].filter(Boolean).join('\n\n')

    // 1) The request itself. updated_at first: it also tells the database this is an edit, so
    //    re-adding items does not send the "new request" email again.
    const patch = {
      ship_to_contact_name: contactName.trim(),
      ship_to_contact_phone: contactPhone.trim(),
      ship_to_contact_email: contactEmail.trim(),
      event_name: eventName.trim() || null,
      notes: fullNotes,
      updated_at: new Date().toISOString(),
    }
    if (newQuote && !newQuote.unknown) {
      patch.quoted_price_cents = newQuote.cents
      patch.quoted_box_count = newQuote.boxes
      patch.quoted_total_weight_kg = newQuote.weightKg
      patch.quoted_at = new Date().toISOString()
    }
    const { data: upd, error: updErr } = await supabase.from('warehouse_requests').update(patch).eq('id', request.id).eq('status', 'pending').select('id')
    if (updErr) { setSaving(false); setError(updErr.message); return }
    if (!upd?.length) {
      setSaving(false)
      setError('We have already picked up this request, so it can no longer be changed here. Contact your account manager for changes.')
      return
    }

    // 2) The items: rows that went or changed are removed, new and changed ones are added.
    if (itemsChanged) {
      const keep = new Map(items.map((i) => [i.inventory_id, i.qty]))
      const drop = (requestItems || []).filter((r) => keep.get(r.inventory_id) !== heldByInventoryId.get(r.inventory_id) || !keep.has(r.inventory_id))
      const add = items.filter((i) => heldByInventoryId.get(i.inventory_id) !== i.qty).map((i) => ({ request_id: request.id, inventory_id: i.inventory_id, qty: i.qty }))
      if (drop.length) {
        const { data: gone, error: delErr } = await supabase.from('warehouse_request_items').delete().in('id', drop.map((r) => r.id)).select('id')
        if (delErr || (gone?.length ?? 0) !== drop.length) {
          setSaving(false)
          setError(delErr?.message || 'Some items could not be changed. Reload the page and try again.')
          onSaved?.({ partial: true })
          return
        }
      }
      if (add.length) {
        const { error: insErr } = await supabase.from('warehouse_request_items').insert(add)
        if (insErr) {
          // Put the removed rows back so the request keeps its original items.
          if (drop.length) await supabase.from('warehouse_request_items').insert(drop.map((r) => ({ request_id: request.id, inventory_id: r.inventory_id, qty: r.qty })))
          setSaving(false)
          setError(`${insErr.message}. The items were not changed; the contact details and notes were saved.`)
          onSaved?.({ partial: true })
          return
        }
      }
    }

    setSaving(false)
    onSaved?.({ partial: false })
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-2xl bg-white rounded-t-xl sm:rounded-xl shadow-xl max-h-[92vh] flex flex-col" onClick={(e) => e.stopPropagation()} translate="no">
        <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <div className="text-xs text-gray-500 flex items-center gap-1"><Pencil size={11} />Edit shipment request</div>
            <h2 className="text-lg font-semibold text-gray-900">{request.event_name || request.ship_to_name || 'Shipment request'}</h2>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><X size={20} /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <p className="text-xs text-gray-500">You can change this request until we approve it. We see every change.</p>

          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-500">Recipient</h3>
            <div className="text-xs text-gray-600 flex items-start gap-1.5 bg-gray-50 rounded-lg p-2.5">
              <MapPin size={12} className="mt-0.5 text-gray-400 flex-shrink-0" />
              <span>
                <span className="font-medium text-gray-900">{request.ship_to_name || 'Delivery address'}</span><br />
                {[request.ship_to_address, [request.ship_to_postcode, request.ship_to_city].filter(Boolean).join(' '), request.ship_to_country].filter(Boolean).join(', ')}
                <span className="block text-gray-500 mt-1">To send it to another address, contact your account manager.</span>
              </span>
            </div>
            <div className="grid sm:grid-cols-3 gap-2">
              <label className="block">
                <span className="text-xs font-medium text-gray-700 flex items-center gap-1 mb-1"><User size={11} />Name</span>
                <input className={inputCls} value={contactName} onChange={(e) => setContactName(e.target.value)} autoComplete="off" />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-gray-700 flex items-center gap-1 mb-1"><Phone size={11} />Phone</span>
                <input className={inputCls} type="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="+49 …" autoComplete="off" />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-gray-700 flex items-center gap-1 mb-1"><Mail size={11} />Email</span>
                <input className={inputCls} type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} autoComplete="off" />
              </label>
            </div>
            <label className="block">
              <span className="text-xs font-medium text-gray-700 mb-1 block">Event name <span className="font-normal text-gray-400">(optional)</span></span>
              <input className={inputCls} value={eventName} onChange={(e) => setEventName(e.target.value)} placeholder="e.g. Shared Plates Dinner" />
            </label>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-500">Items{items ? ` · ${items.length}` : ''}</h3>
              {items && (
                <button type="button" onClick={() => setPickerOpen((v) => !v)} className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700">
                  <Plus size={12} />{pickerOpen ? 'Hide stock' : 'Add items'}
                </button>
              )}
            </div>
            {pickerOpen && (
              <ItemPicker company={company} contact={contact} onAdd={addItem} selectedByInventoryId={selectedByInventoryId} heldByInventoryId={heldByInventoryId} />
            )}
            {!items ? (
              <div className="text-sm text-gray-400 py-4 text-center">Loading items…</div>
            ) : items.length === 0 ? (
              <div className="text-sm text-gray-500 py-4 text-center border border-dashed border-gray-300 rounded-xl">Add at least one product.</div>
            ) : (
              <ul className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
                {items.map((it) => (
                  <li key={it.inventory_id} className="flex items-center gap-3 px-3 py-2.5">
                    <span className="w-10 h-10 rounded-lg bg-gray-50 overflow-hidden flex items-center justify-center shrink-0">
                      {it.product_photo_url ? <img src={it.product_photo_url} alt="" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none' }} /> : <Package size={15} className="text-gray-300" />}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold text-gray-900 truncate">{it.product_name}</span>
                      <span className="block text-xs text-gray-500">{[it.variant, `up to ${it.max.toLocaleString('en-GB')}`].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="inline-flex items-center rounded-full border border-gray-200 bg-white shrink-0">
                      <button type="button" onClick={() => setQty(it.inventory_id, it.qty - 1)} disabled={it.qty <= 1} className="w-8 h-8 rounded-full text-gray-600 hover:bg-gray-50 disabled:text-gray-300" aria-label="One less">−</button>
                      <input
                        type="number" min="1" max={it.max} value={it.qty}
                        onChange={(e) => setQty(it.inventory_id, Number(e.target.value) || 1)}
                        className="w-14 h-8 text-center text-sm font-semibold tabular-nums bg-transparent focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                        aria-label={`Pieces of ${it.product_name}`}
                      />
                      <button type="button" onClick={() => setQty(it.inventory_id, it.qty + 1)} disabled={it.qty >= it.max} className="w-8 h-8 rounded-full text-gray-600 hover:bg-gray-50 disabled:text-gray-300" aria-label="One more">+</button>
                    </span>
                    <button type="button" onClick={() => removeItem(it.inventory_id)} className="w-8 h-8 rounded-full text-gray-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center shrink-0" aria-label={`Remove ${it.product_name}`}>
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {newQuote && !newQuote.unknown && newQuote.cents !== request.quoted_price_cents && (
              <div className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-lg p-2">
                New shipping price for {request.quoted_service_label || request.quoted_carrier_name || 'the same service'}: {formatCents(request.quoted_price_cents)} → <strong>{formatCents(newQuote.cents)}</strong> ({request.quoted_price_includes_vat ? 'incl. VAT' : 'excl. VAT'}).
              </div>
            )}
            {newQuote?.unknown && (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 flex items-center gap-1.5">
                <AlertCircle size={12} className="flex-shrink-0" />We confirm the shipping price for the new items when we approve the request.
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-500">Notes</h3>
            {notesParts.returnBlock && (
              <div className="text-xs text-gray-600 bg-gray-50 rounded-lg p-2.5 whitespace-pre-wrap">{notesParts.returnBlock}</div>
            )}
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Delivery instructions, references, anything else we should know…"
              className={inputCls}
            />
          </section>

          {error && <div className="text-sm text-red-600 bg-red-50 rounded-lg p-3">{error}</div>}
        </div>

        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-end gap-3 flex-wrap">
          {blockedReason && !saving && <span className="text-xs text-gray-500 mr-auto">{blockedReason}</span>}
          <SecondaryButton onClick={onClose} disabled={saving}>Cancel</SecondaryButton>
          <PrimaryButton onClick={save} disabled={saving || !!blockedReason || !items}>{saving ? 'Saving…' : 'Save changes'}</PrimaryButton>
        </div>
      </div>
    </div>
  )
}
