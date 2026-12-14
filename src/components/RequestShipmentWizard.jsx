import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import {
  X, ChevronLeft, ChevronRight, Check, Package, MapPin, Plus, Truck,
  Calendar as CalendarIcon, Zap, Search, Trash2, AlertCircle, Mail, Phone, User, Pencil,
  Leaf, Wallet, Clock, Undo2,
} from 'lucide-react'
import { PrimaryButton, SecondaryButton, formatDate } from './ui'
import AddressEditor from './AddressEditor'
import WizardShell from './WizardShell'
import { isWarehouseOnly, loadAllowances, withAllowances } from '../lib/teamAccess'
import { calcShipment, normalizeCountry, guessProductDims, VAT_RATE, loadShippingConfig, formatEtaDate, etaDateFromDays } from '../lib/shippingCalc'

const STEPS = [
  { id: 'items', label: 'Items', title: 'What do you want to send?', subtitle: 'Pick products from your stock and set how many pieces go out.' },
  { id: 'addresses', label: 'Address', title: 'Where does it go?', subtitle: 'Choose where it goes. The address needs a recipient the courier can reach.' },
  { id: 'shipping', label: 'Shipping & price', title: 'When should it arrive?', subtitle: 'Choose the delivery date and the shipping option. You see the price before you send the request.' },
  { id: 'review', label: 'Review', title: 'Check and send', subtitle: 'We reserve the stock as soon as you send the request.' },
]

const formatEur = (cents) => new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format((cents || 0) / 100)

// ---------- Delivery-date rules ----------
// Counted in working days (Mon–Fri) from today:
//   earlier than +3   → not possible, the wizard cannot continue
//   +3 up to +7       → Express only, the other services cannot be picked
//   later than +7     → every service
// "Deliver ASAP" is at least as urgent as +3, so it is Express only as well.
const MIN_NOTICE_WORKING_DAYS = 3
const EXPRESS_ONLY_WORKING_DAYS = 7
const isExpress = (opt) => opt.id === 'express' || /express/i.test(opt.carrier || '')
const isStandard = (opt) => opt.id === 'standard' || /standard/i.test(opt.carrier || '')

// The Standard service is marked with the word itself instead of a truck icon.
function StandardMark({ active }) {
  return (
    <svg width="52" height="16" viewBox="0 0 52 16" aria-label="Standard" role="img" className="flex-shrink-0 mt-0.5">
      <rect x="0.5" y="0.5" width="51" height="15" rx="4" fill={active ? '#2563eb' : '#f3f4f6'} stroke={active ? '#2563eb' : '#d1d5db'} />
      <text x="26" y="11.2" textAnchor="middle" fontFamily="ui-sans-serif, system-ui, sans-serif" fontSize="7.5" fontWeight="700" letterSpacing="0.6" fill={active ? '#ffffff' : '#4b5563'}>STANDARD</text>
    </svg>
  )
}
// Local yyyy-mm-dd for <input type="date"> (toISOString would shift the day in UTC+ zones).
const toDateInput = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const hasFullContact = (a) => !!a?.contact_name?.trim() && !!a?.contact_phone?.trim() && !!a?.contact_email?.trim()
const addressTitle = (a) => a.label || `${a.street} ${a.house_number || ''}`
const addressLine = (a) => [[a.street, a.house_number].filter(Boolean).join(' '), [a.postal_code, a.city].filter(Boolean).join(' '), a.country].filter(Boolean).join(', ')

// --- Item picker ---
// Shows every orderable stock item (FB-195: no cap, the list scrolls). `heldByInventoryId`:
// pieces this request already holds (editing a pending request), so they count as available.
export function ItemPicker({ company, contact, onAdd, selectedByInventoryId, heldByInventoryId = null }) {
  const [items, setItems] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      // Warehouse-only team members see exactly the items shared with them, capped by
      // what is left of their allowance (the database enforces both).
      const teamMember = isWarehouseOnly(contact)
      let q = supabase
        .from('warehouse_inventory_client')
        .select('id, product_name, sku, variant, product_photo_url, available_qty, on_hand_qty, warehouse_location, unit_weight_grams, unit_volume_ml')
        .eq('company_id', company.id)
        .gt('available_qty', 0)
        .order('product_name')
      if (!teamMember) q = q.eq('portal_orderable', true)
      const { data } = await q
      let rows = data ?? []
      if (teamMember) {
        try { rows = withAllowances(rows, await loadAllowances(contact.id)).filter((i) => (i.available_qty ?? 0) > 0) } catch { /* show stock as is */ }
      }
      if (!cancelled) {
        setItems(rows)
        setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [company.id, contact?.id])

  const filtered = search
    ? items.filter((i) => i.product_name?.toLowerCase().includes(search.toLowerCase()) || i.sku?.toLowerCase().includes(search.toLowerCase()))
    : items

  if (loading) return <div className="text-sm text-gray-400 py-6 text-center">Loading stock…</div>
  if (items.length === 0) {
    return (
      <div className="text-sm text-gray-400 py-6 text-center border border-dashed border-gray-200 rounded-lg">
        Nothing is orderable from stock right now.
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search stock…"
          className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>
      <div className="text-[11px] text-gray-500 px-1">
        {search ? `${filtered.length} of ${items.length} items` : `${items.length} item${items.length === 1 ? '' : 's'} in stock`}{filtered.length > 6 ? ' · scroll to see all' : ''}
      </div>
      <div className="max-h-80 overflow-y-auto space-y-1 border border-gray-200 rounded-lg p-1">
        {filtered.map((item) => {
          const picked = selectedByInventoryId.has(item.id)
          const remaining = item.available_qty + (heldByInventoryId?.get(item.id) || 0) - (selectedByInventoryId.get(item.id) || 0)
          return (
            <button
              key={item.id}
              onClick={() => onAdd(item)}
              disabled={remaining <= 0}
              className={`w-full flex items-center gap-3 p-2 rounded-md text-left ${
                picked ? 'bg-blue-50' : 'hover:bg-gray-50'
              } ${remaining <= 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <div className="w-12 h-12 rounded-md bg-gray-50 flex items-center justify-center overflow-hidden flex-shrink-0">
                {item.product_photo_url ? (
                  <img src={item.product_photo_url} alt="" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none' }} />
                ) : (
                  <Package size={18} className="text-gray-300" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-gray-900 truncate">{item.product_name}</div>
                <div className="text-xs text-gray-500 truncate">{item.variant || item.sku || '—'}</div>
              </div>
              <div className="text-right">
                <div className="text-xs text-gray-500">Available</div>
                <div className="text-sm font-semibold text-gray-900">{remaining}</div>
              </div>
              <div className={`text-xs font-medium ${picked ? 'text-blue-600' : 'text-blue-500'}`}>
                {picked ? <Check size={14} /> : <Plus size={14} />}
              </div>
            </button>
          )
        })}
        {filtered.length === 0 && <div className="text-xs text-gray-400 p-6 text-center">No matches.</div>}
      </div>
    </div>
  )
}

// --- Address picker ---
function AddressPicker({ company, selectedIds, onChange, editTitle = 'Complete recipient contact' }) {
  const [addresses, setAddresses] = useState([])
  const [loading, setLoading] = useState(true)
  const [editingId, setEditingId] = useState(null) // address id being edited, or 'new'
  const [search, setSearch] = useState('')

  // Preselect the address marked Default the first time the list loads, when the
  // courier can use it (recipient name, phone and email). It used to sit unselected
  // under its "Default" badge on every shipment.
  const defaultPickedRef = useRef(selectedIds.length > 0)
  const load = async () => {
    setLoading(true)
    const { data } = await supabase.from('addresses').select('*').eq('company_id', company.id).is('archived_at', null).order('is_default_delivery', { ascending: false })
    const rows = data ?? []
    setAddresses(rows)
    setLoading(false)
    if (!defaultPickedRef.current) {
      defaultPickedRef.current = true
      const def = rows.find((a) => a.is_default_delivery)
      if (def && def.contact_name?.trim() && def.contact_phone?.trim() && def.contact_email?.trim() && !selectedIds.length) onChange([def.id])
    }
  }
  useEffect(() => { load() }, [company.id])

  // Single-select: a shipment request goes to one destination. Picking another
  // replaces the choice; clicking the selected one clears it.
  const toggle = (id) => onChange(selectedIds.includes(id) ? [] : [id])

  // Search across the address fields so customers with many saved addresses can
  // narrow the list quickly.
  const q = search.trim().toLowerCase()
  const filtered = q
    ? addresses.filter((a) =>
        [a.label, a.street, a.house_number, a.postal_code, a.city, a.country, a.contact_name, a.contact_email, a.contact_phone]
          .filter(Boolean).join(' ').toLowerCase().includes(q))
    : addresses

  const handleSaved = (saved) => {
    setAddresses((arr) => {
      const exists = arr.find((a) => a.id === saved.id)
      return exists ? arr.map((a) => a.id === saved.id ? saved : a) : [saved, ...arr]
    })
    if (editingId === 'new') toggle(saved.id) // auto-select the newly added
    setEditingId(null)
  }

  return (
    <div className="space-y-2">
      {/* Search — surfaced once there are enough saved addresses to be worth it */}
      {!loading && addresses.length > 4 && (
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search addresses by name, city, postcode…"
            className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      )}

      {loading ? (
        <div className="text-sm text-gray-400 py-4 text-center">Loading addresses…</div>
      ) : addresses.length === 0 && editingId !== 'new' ? (
        <div className="text-sm text-gray-400 py-4 text-center border border-dashed border-gray-200 rounded-lg">
          No addresses yet. Add one below.
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-sm text-gray-400 py-4 text-center border border-dashed border-gray-200 rounded-lg">
          No addresses match “{search.trim()}”.
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((a) => {
            if (editingId === a.id) {
              return (
                <AddressEditor
                  key={a.id}
                  company={company}
                  address={a}
                  mode="shipment"
                  title={editTitle}
                  onSaved={handleSaved}
                  onCancel={() => setEditingId(null)}
                />
              )
            }
            const active = selectedIds.includes(a.id)
            const hasContactName = !!a.contact_name?.trim()
            // Shipments need all three so the carrier can call AND email the recipient.
            const hasFullContact = hasContactName && !!a.contact_phone?.trim() && !!a.contact_email?.trim()
            return (
              <div
                key={a.id}
                className={`rounded-lg border transition-colors ${
                  active ? 'border-blue-500 bg-blue-50' : 'border-gray-200 bg-white hover:border-gray-300'
                }`}
              >
                <button
                  onClick={() => toggle(a.id)}
                  className="w-full flex items-start gap-3 px-4 py-3 text-left"
                >
                  <div className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ring-1 ring-inset ${active ? 'ring-blue-600' : 'ring-gray-300'}`}>
                    {active && <div className="w-2.5 h-2.5 rounded-full bg-blue-600" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="text-sm font-medium text-gray-900 truncate">{a.label || `${a.street} ${a.house_number || ''}`}</div>
                      {a.is_default_delivery && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">Default</span>}
                      {!hasFullContact && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 inline-flex items-center gap-1"><AlertCircle size={10} />Needs name, phone &amp; email</span>}
                    </div>
                    <div className="text-xs text-gray-500">
                      {[a.street, a.house_number].filter(Boolean).join(' ')}{a.postal_code || a.city ? ', ' : ''}{[a.postal_code, a.city].filter(Boolean).join(' ')}{a.country ? `, ${a.country}` : ''}
                    </div>
                    {a.contact_name && (
                      <div className="text-[11px] text-gray-600 mt-1 flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1"><User size={10} />{a.contact_name}</span>
                        {a.contact_phone && <span className="inline-flex items-center gap-1"><Phone size={10} />{a.contact_phone}</span>}
                        {a.contact_email && <span className="inline-flex items-center gap-1"><Mail size={10} />{a.contact_email}</span>}
                      </div>
                    )}
                  </div>
                </button>
                {(active || !hasFullContact) && (
                  <div className="px-4 pb-3 -mt-1">
                    <button
                      onClick={(e) => { e.stopPropagation(); setEditingId(a.id) }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                    >
                      <Pencil size={11} />
                      {hasFullContact ? 'Edit contact details' : 'Add recipient name / phone / email'}
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {editingId === 'new' ? (
        <AddressEditor
          company={company}
          mode="shipment"
          title="New address"
          onSaved={handleSaved}
          onCancel={() => setEditingId(null)}
        />
      ) : (
        <button
          onClick={() => setEditingId('new')}
          className="w-full flex items-center justify-center gap-2 px-4 py-2 border border-dashed border-gray-300 rounded-lg text-sm text-gray-600 hover:border-blue-400 hover:text-blue-600 transition-colors"
        >
          <Plus size={14} />Add new address
        </button>
      )}
    </div>
  )
}

// --- Return pick-up address popup ---
// Small dialog on top of the wizard: the saved-address list (with search, edit
// and add-new) is too much to unfold inside the address step itself.
function ReturnPickupPopup({ company, initialId, onConfirm, onClose }) {
  const [selectedIds, setSelectedIds] = useState(initialId ? [initialId] : [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const confirm = async () => {
    setBusy(true); setError(null)
    // Re-read the row so contact details edited inside the picker are included.
    const { data, error: err } = await supabase.from('addresses').select('*').eq('id', selectedIds[0]).single()
    setBusy(false)
    if (err) { setError(err.message); return }
    if (!hasFullContact(data)) { setError('Add a contact name, phone and email for this address so the carrier can arrange the pick-up.'); return }
    onConfirm(data)
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-md bg-white rounded-t-xl sm:rounded-xl shadow-xl max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Undo2 size={15} className="text-blue-600" />
            <h3 className="text-sm font-semibold text-gray-900">Pick-up address for the return</h3>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <AddressPicker
            company={company}
            selectedIds={selectedIds}
            onChange={(ids) => { setSelectedIds(ids); setError(null) }}
            editTitle="Complete pick-up contact"
          />
        </div>
        {error && <div className="mx-4 mb-2 text-xs text-red-600 bg-red-50 rounded-lg p-2">{error}</div>}
        <div className="px-4 py-3 border-t border-gray-200 flex items-center justify-end gap-2">
          <SecondaryButton onClick={onClose} disabled={busy}>Cancel</SecondaryButton>
          <PrimaryButton onClick={confirm} disabled={busy || selectedIds.length === 0}>
            {busy ? 'Checking…' : 'Use this address'}
          </PrimaryButton>
        </div>
      </div>
    </div>
  )
}

// --- MAIN WIZARD ---
export default function RequestShipmentWizard({ company, contact, onClose, onCreated, preselect = null }) {
  const [step, setStep] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  // `preselect`: inventory rows picked on the Warehouse page (a product's Ship button). They
  // start in the cart with 1 piece each; the customer sets the quantities here.
  const [items, setItems] = useState(() => (preselect || []).filter((i) => (i.available_qty ?? 0) > 0).map((i) => ({
    inventory_id: i.id, qty: 1, max: i.available_qty, product_name: i.product_name, product_photo_url: i.product_photo_url,
    sku: i.sku, variant: i.variant, unit_weight_grams: i.unit_weight_grams, unit_volume_ml: i.unit_volume_ml,
  }))) // [{ inventory_id, qty, max, product_name, product_photo_url, sku }]
  const [addressIds, setAddressIds] = useState([])
  const [addresses, setAddresses] = useState([])
  // Delivery timing. "No rush" is the default: every service is on offer and the cheapest
  // is picked. ASAP used to be the default, and ASAP only allows Express, so anyone who
  // accepted the defaults paid the highest price for speed they had not asked for.
  const [noRush, setNoRush] = useState(true)
  const [shipAsap, setShipAsap] = useState(false)
  const [shipDate, setShipDate] = useState('')
  const [notes, setNotes] = useState('')
  // Customer's chosen shipping option per address: { [address_id]: option_id }
  const [chosenOptionByAddress, setChosenOptionByAddress] = useState({})
  // Show prices incl. VAT to the customer by default (most relevant for them)
  const [vatInclusive, setVatInclusive] = useState(true)
  const [shipConfig, setShipConfig] = useState(null) // editable boxes / services / country rates
  // Optional return pick-up, booked together with the outbound shipment (address step)
  // FB-191 / Qonto (26 Nov 2026): event name on the shipment, and "What comes back?"
  // (none | all | some). Anything but "none" books the return pick-up below.
  const [eventName, setEventName] = useState('')
  const [isEvent, setIsEvent] = useState(false)
  const [returnChoice, setReturnChoice] = useState('none')
  const [returnItemsNote, setReturnItemsNote] = useState('')
  const returnEnabled = returnChoice !== 'none'
  const [returnDate, setReturnDate] = useState('')
  const [returnSamePlace, setReturnSamePlace] = useState(true) // pick up where we delivered
  const [returnAddress, setReturnAddress] = useState(null) // other pick-up address (full row)
  const [returnPopupOpen, setReturnPopupOpen] = useState(false)
  // Delivery date is chosen a step later, so the order check lives there.
  const returnBeforeDelivery = returnEnabled && !shipAsap && !!shipDate && !!returnDate && returnDate < shipDate
  // Delivery-date rules (see MIN_NOTICE_WORKING_DAYS)
  const minDeliveryDate = toDateInput(etaDateFromDays(MIN_NOTICE_WORKING_DAYS))
  const expressOnlyUntil = toDateInput(etaDateFromDays(EXPRESS_ONLY_WORKING_DAYS))
  const dateTooEarly = !shipAsap && !!shipDate && shipDate < minDeliveryDate
  const expressOnly = shipAsap || (!!shipDate && !dateTooEarly && shipDate <= expressOnlyUntil)
  // A service can be picked when the delivery date allows it: inside the
  // express-only window only Express; otherwise only services whose estimated
  // arrival (today + transit days) is on or before the requested delivery date.
  const optionAllowed = (opt) => {
    if (expressOnly) return isExpress(opt)
    if (!shipAsap && shipDate && opt.etaDate && toDateInput(opt.etaDate) > shipDate) return false
    return true
  }

  // Load the editable shipping config (set up by the team in Warehouse → Shipment rates).
  useEffect(() => {
    let cancelled = false
    loadShippingConfig(supabase).then((cfg) => { if (!cancelled) setShipConfig(cfg) }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (addressIds.length === 0) { setAddresses([]); return }
    supabase.from('addresses').select('*').in('id', addressIds).then(({ data }) => setAddresses(data ?? []))
  }, [addressIds.join(',')])

  const selectedByInventoryId = useMemo(() => {
    const m = new Map()
    for (const it of items) m.set(it.inventory_id, it.qty)
    return m
  }, [items])

  const addItem = (invItem) => {
    setItems((arr) => {
      const existing = arr.find((x) => x.inventory_id === invItem.id)
      if (existing) {
        if (existing.qty < existing.max) {
          return arr.map((x) => x.inventory_id === invItem.id ? { ...x, qty: x.qty + 1 } : x)
        }
        return arr
      }
      return [...arr, {
        inventory_id: invItem.id,
        qty: 1,
        max: invItem.available_qty,
        product_name: invItem.product_name,
        product_photo_url: invItem.product_photo_url,
        sku: invItem.sku,
        variant: invItem.variant,
        unit_weight_grams: invItem.unit_weight_grams,
        unit_volume_ml: invItem.unit_volume_ml,
      }]
    })
  }

  const updateItemQty = (idx, qty) => {
    setItems((arr) => arr.map((x, i) => i === idx ? { ...x, qty: Math.max(1, Math.min(x.max, qty)) } : x))
  }
  const removeItem = (idx) => setItems((arr) => arr.filter((_, i) => i !== idx))

  const canAdvance = () => {
    if (step === 0) return items.length > 0
    if (step === 1) {
      if (addressIds.length === 0) return false
      if (returnEnabled && (!returnDate || (!returnSamePlace && !returnAddress))) return false
      if (returnChoice === 'some' && !returnItemsNote.trim()) return false
      // Every selected destination needs name + phone + email so the carrier
      // can call AND email the recipient when the parcel is on the way.
      return addresses.length === addressIds.length && addresses.every((a) =>
        !!a.contact_name?.trim() && !!a.contact_phone?.trim() && !!a.contact_email?.trim()
      )
    }
    if (step === 2) return allAddressesPriced && (noRush || shipAsap || !!shipDate) && !dateTooEarly && !returnBeforeDelivery
    return true
  }

  const totalUnitsRequested = items.reduce((s, i) => s + i.qty, 0) * Math.max(1, addressIds.length)

  // ── Shipping calculator wiring ────────────────────────────────────────────
  // Resolve per-item weight/volume in priority order:
  //   stored value → preset estimate (from product name) → sensible default.
  // The customer is never asked for a weight: when nothing matches we fall back
  // to an average promo-item profile (~250g / 800ml) so the calculator can
  // always produce a price. The team verifies and updates the real value when
  // the shipment is processed; we never silently overwrite inventory with
  // these last-resort defaults.
  const DEFAULT_FALLBACK_G = 250
  const DEFAULT_FALLBACK_ML = 800
  const calcItems = useMemo(() => {
    return items.map((it) => {
      const guess = guessProductDims(it.product_name)
      let grams, source
      if (it.unit_weight_grams != null) { grams = it.unit_weight_grams; source = 'stored' }
      else if (guess) { grams = guess.grams; source = 'estimated' }
      else { grams = DEFAULT_FALLBACK_G; source = 'fallback' }
      let ml
      if (it.unit_volume_ml != null) ml = it.unit_volume_ml
      else if (guess) ml = guess.ml
      else ml = DEFAULT_FALLBACK_ML
      return { ...it, grams, ml, source, guessLabel: guess?.label || null }
    })
  }, [items])

  // Per-address calculator result + default chosen option
  const perAddress = useMemo(() => {
    return addresses.map((addr) => {
      const country = normalizeCountry(addr.country)
      const calcInput = calcItems
        .filter((x) => x.grams != null)
        .map((x) => ({ weightKg: x.grams / 1000, volumeL: (x.ml ?? 500) / 1000, quantity: x.qty }))
      const result = calcShipment({ items: calcInput, country, config: shipConfig })
      return { addr, country, ...result }
    })
  }, [addresses, calcItems, shipConfig])

  // Auto-pick the cheapest option for each address when the picker first loads.
  useEffect(() => {
    setChosenOptionByAddress((prev) => {
      const next = { ...prev }
      let dirty = false
      for (const p of perAddress) {
        if (p.options.length > 0 && !next[p.addr.id]) {
          const cheapest = [...p.options].sort((a, b) => a.total - b.total)[0]
          next[p.addr.id] = cheapest.id
          dirty = true
        }
      }
      return dirty ? next : prev
    })
  }, [perAddress.map((p) => p.addr.id + ':' + p.options.length).join('|')])

  // Total across addresses based on picked options (excl + incl VAT)
  const grandTotalCents = useMemo(() => {
    let exVat = 0
    for (const p of perAddress) {
      const optId = chosenOptionByAddress[p.addr.id]
      const opt = p.options.find((o) => o.id === optId)
      if (opt) exVat += Math.round(opt.total * 100)
    }
    return { exVat, inclVat: Math.round(exVat * (1 + VAT_RATE)) }
  }, [perAddress, chosenOptionByAddress])

  // When the delivery date rules out the chosen service, move the choice to the
  // cheapest service that is still possible (if any).
  useEffect(() => {
    setChosenOptionByAddress((prev) => {
      const next = { ...prev }
      let dirty = false
      for (const p of perAddress) {
        const chosen = p.options.find((o) => o.id === next[p.addr.id])
        if (chosen && optionAllowed(chosen)) continue
        const fallback = p.options.filter(optionAllowed).sort((a, b) => a.total - b.total)[0]
        if (fallback && fallback.id !== next[p.addr.id]) { next[p.addr.id] = fallback.id; dirty = true }
      }
      return dirty ? next : prev
    })
  }, [expressOnly, shipAsap, shipDate, perAddress])

  // Extra cost of ASAP (Express only) over the cheapest service, across all addresses.
  const asapExtraCents = useMemo(() => {
    let extra = 0
    for (const p of perAddress) {
      const price = (o) => Math.round((vatInclusive ? o.totalInclVat : o.total) * 100)
      const all = p.options.map(price)
      const express = p.options.filter(isExpress).map(price)
      if (!all.length || !express.length) return null
      extra += Math.min(...express) - Math.min(...all)
    }
    return perAddress.length ? extra : null
  }, [perAddress, vatInclusive])

  // Choosing "No rush" again puts every address back on its cheapest service.
  const chooseNoRush = () => {
    setNoRush(true); setShipAsap(false); setShipDate('')
    setChosenOptionByAddress(() => {
      const next = {}
      for (const p of perAddress) {
        const cheapest = [...p.options].sort((a, b) => a.total - b.total)[0]
        if (cheapest) next[p.addr.id] = cheapest.id
      }
      return next
    })
  }

  const allAddressesPriced = perAddress.length > 0 && perAddress.every((p) => {
    const optId = chosenOptionByAddress[p.addr.id]
    const opt = p.options.find((o) => o.id === optId)
    return p.options.length > 0 && optId && opt && optionAllowed(opt)
  })

  const submit = async () => {
    setSubmitting(true); setError(null)
    const quotedAt = new Date().toISOString()
    // The return pick-up also travels in the notes, so it stays readable on the
    // request and on the shipment the team creates from it.
    const returnNote = returnEnabled
      ? [
          `RETURN SHIPMENT — pick-up date: ${returnDate}`,
          returnChoice === 'some' ? `What comes back: some items — ${returnItemsNote.trim()}` : 'What comes back: all items',
          returnSamePlace || !returnAddress
            ? 'Pick-up from: same as delivery address'
            : `Pick-up from: ${[returnAddress.label, addressLine(returnAddress)].filter(Boolean).join(' — ')}\nPick-up contact: ${[returnAddress.contact_name, returnAddress.contact_phone, returnAddress.contact_email].filter(Boolean).join(' · ')}`,
        ].join('\n')
      : null
    const fullNotes = [returnNote, notes.trim()].filter(Boolean).join('\n\n') || null
    // Structured copy for the team app's Pick-up badge (Warehouse → Shipments).
    // Columns come from the team-app migration 20261002_return_pickups.sql; they
    // are only sent for return requests so every other request is unaffected.
    const otherPickup = returnEnabled && !returnSamePlace && returnAddress
    const returnFields = returnEnabled
      ? {
          return_requested: true,
          return_pickup_date: returnDate,
          return_expected: returnChoice,
          return_items_note: returnChoice === 'some' ? returnItemsNote.trim() : null,
          // null address = pick up at the delivery address
          return_pickup_address: otherPickup ? [returnAddress.label, addressLine(returnAddress)].filter(Boolean).join(' — ') : null,
          return_pickup_contact: otherPickup ? [returnAddress.contact_name, returnAddress.contact_phone, returnAddress.contact_email].filter(Boolean).join(' · ') : null,
        }
      : { return_expected: 'none' }
    const requests = []
    for (const p of perAddress) {
      const addr = p.addr
      const optId = chosenOptionByAddress[addr.id]
      const opt = p.options.find((o) => o.id === optId)
      const priceCents = opt ? Math.round((vatInclusive ? opt.totalInclVat : opt.total) * 100) : null
      const { data: req, error: err } = await supabase.from('warehouse_requests').insert({
        company_id: company.id,
        requested_by_contact_id: contact.id,
        request_type: 'shipment',
        status: 'pending',
        ship_to_name: addr.label || addr.contact_name,
        ship_to_address: [addr.street, addr.house_number].filter(Boolean).join(' '),
        ship_to_city: addr.city,
        ship_to_postcode: addr.postal_code,
        ship_to_country: addr.country,
        ship_to_contact_name: addr.contact_name,
        ship_to_contact_phone: addr.contact_phone,
        ship_to_contact_email: addr.contact_email,
        requested_date: shipAsap ? null : shipDate || null,
        ship_asap: shipAsap,
        shipping_speed: opt?.id || null,
        notes: fullNotes,
        event_name: eventName.trim() || null,
        // Locked-in shipping quote from the calculator
        quoted_price_cents: priceCents,
        quoted_price_includes_vat: !!vatInclusive,
        quoted_carrier_name: opt?.carrier || null,
        quoted_service_id: opt?.id || null,
        quoted_service_label: opt?.sub || opt?.carrier || null,
        quoted_speed: opt?.speed || null,
        quoted_box_count: opt?.boxes || null,
        quoted_total_weight_kg: p.totalWeightKg || null,
        quoted_at: opt ? quotedAt : null,
        ...returnFields,
      }).select('id').single()
      if (err) { setSubmitting(false); setError(err.message); return }
      requests.push(req.id)

      const rows = items.map((i) => ({ request_id: req.id, inventory_id: i.inventory_id, qty: i.qty }))
      const { error: itemsErr } = await supabase.from('warehouse_request_items').insert(rows)
      if (itemsErr) { setSubmitting(false); setError(itemsErr.message); return }
    }

    // Persist resolved weight/volume back to the inventory rows so future
    // shipments auto-calculate. Only writes back when the value came from a
    // real preset match (`estimated`) — never the last-resort `fallback`
    // default, so the team always gets a chance to set the true value.
    const persisted = new Set()
    for (const ci of calcItems) {
      if (persisted.has(ci.inventory_id)) continue
      if (ci.source !== 'estimated') continue
      const patch = {}
      if (ci.grams != null) patch.unit_weight_grams = Math.round(ci.grams)
      if (ci.ml != null) patch.unit_volume_ml = Math.round(ci.ml)
      if (Object.keys(patch).length) {
        persisted.add(ci.inventory_id)
        try { await supabase.from('warehouse_inventory').update(patch).eq('id', ci.inventory_id) } catch { /* non-fatal */ }
      }
    }

    setSubmitting(false)
    onCreated?.(requests)
    onClose()
  }

  // Why "Next" is not available yet, in words (WizardShell shows it next to the button).
  const blockedReason = (() => {
    if (step === 0 && !items.length) return 'Add at least one product.'
    if (step === 1) {
      if (!addressIds.length) return 'Choose an address.'
      if (addresses.length === addressIds.length && !addresses.every((a) => a.contact_name?.trim() && a.contact_phone?.trim() && a.contact_email?.trim())) return 'Add a recipient name, phone and email to the address.'
      if (returnChoice === 'some' && !returnItemsNote.trim()) return 'Tell us which items come back.'
      if (returnEnabled && !returnDate) return 'Choose the pick-up date for the return.'
    }
    if (step === 2) {
      if (!noRush && !shipAsap && !shipDate) return 'Choose a delivery date.'
      if (dateTooEarly) return 'That date is too soon. Choose a later date.'
      if (returnBeforeDelivery) return 'The return pick-up is before the delivery.'
      if (!allAddressesPriced) return 'Choose a shipping option.'
    }
    return null
  })()
  const units = items.reduce((s, i) => s + i.qty, 0)

  return (
    <WizardShell
      eyebrow="Request a shipment"
      icon={Truck}
      steps={STEPS}
      step={step}
      onStep={setStep}
      onClose={onClose}
      onBack={step === 0 ? onClose : () => setStep(step - 1)}
      onNext={step < STEPS.length - 1 ? () => setStep(step + 1) : submit}
      nextLabel={step < STEPS.length - 1 ? 'Next' : submitting ? 'Sending…' : 'Send request'}
      canNext={step < STEPS.length - 1 ? canAdvance() : !submitting}
      blockedReason={blockedReason}
      busy={submitting}
      footerLeft={items.length ? (() => {
        // Two sizes of one sock are one product, not "2 products".
        const productCount = new Set(items.map((i) => i.product_name)).size
        const variants = items.length > productCount ? ` in ${items.length} variants` : ''
        return <span className="text-sm text-gray-500">{productCount} product{productCount === 1 ? '' : 's'}{variants} · {units.toLocaleString('en-GB')} pcs{addressIds.length > 1 ? ` × ${addressIds.length} addresses` : ''}</span>
      })() : null}
    >
      {/*
        translate="no" (in WizardShell): this wizard re-renders heavily. Google Translate reparents
        text nodes and React then crashes on removeChild (STELZ report, Aug 2026).
      */}
        <div>
          {step === 0 && (
            <div className="space-y-4">
              <ItemPicker company={company} contact={contact} onAdd={addItem} selectedByInventoryId={selectedByInventoryId} />
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-500 mb-2">
                  In this shipment{items.length > 0 && ` · ${items.length}`}
                </p>
                {items.length === 0 ? (
                  <div className="text-sm text-gray-500 py-6 text-center border border-dashed border-gray-300 rounded-2xl bg-white">
                    Click + next to a product above to add it.
                  </div>
                ) : (
                  <ul className="bg-white rounded-2xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
                    {items.map((it, idx) => (
                      <li key={it.inventory_id} className="flex items-center gap-3 px-3 sm:px-4 py-3">
                        <span className="w-11 h-11 rounded-lg bg-gray-50 overflow-hidden flex items-center justify-center shrink-0">
                          {it.product_photo_url ? <img src={it.product_photo_url} alt="" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none' }} /> : <Package size={16} className="text-gray-300" />}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-semibold text-gray-900 truncate">{it.product_name}</span>
                          <span className="block text-xs text-gray-500">{[it.variant, `${it.max.toLocaleString('en-GB')} available`].filter(Boolean).join(' · ')}</span>
                        </span>
                        <span className="inline-flex items-center rounded-full border border-gray-200 bg-white shrink-0">
                          <button type="button" onClick={() => updateItemQty(idx, it.qty - 1)} disabled={it.qty <= 1} className="w-9 h-9 rounded-full text-gray-600 hover:bg-gray-50 disabled:text-gray-300" aria-label="One less">−</button>
                          <input
                            type="number" min="1" max={it.max} value={it.qty}
                            onChange={(e) => updateItemQty(idx, Number(e.target.value) || 1)}
                            className="w-14 h-9 text-center text-sm font-semibold tabular-nums bg-transparent focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                            aria-label={`Pieces of ${it.product_name}`}
                          />
                          <button type="button" onClick={() => updateItemQty(idx, it.qty + 1)} disabled={it.qty >= it.max} className="w-9 h-9 rounded-full text-gray-600 hover:bg-gray-50 disabled:text-gray-300" aria-label="One more">+</button>
                        </span>
                        <button type="button" onClick={() => updateItemQty(idx, it.max)} className="hidden sm:inline text-xs text-blue-600 hover:underline shrink-0">All</button>
                        <button onClick={() => removeItem(idx)} className="w-8 h-8 rounded-full text-gray-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center shrink-0" aria-label={`Remove ${it.product_name}`}>
                          <Trash2 size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <AddressPicker company={company} selectedIds={addressIds} onChange={setAddressIds} />

              {/* Event name and the returns question only matter for an event; for a plain
                  delivery to an office they were two extra questions on every shipment. */}
              <label className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3 cursor-pointer">
                <span>
                  <span className="block text-sm font-medium text-gray-900">This shipment is for an event</span>
                  <span className="block text-xs text-gray-500">Name it on every box and book a pick-up for what comes back.</span>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={isEvent}
                  onChange={(e) => {
                    setIsEvent(e.target.checked)
                    if (!e.target.checked) { setEventName(''); setReturnChoice('none') }
                  }}
                  className="w-5 h-5 accent-blue-600 shrink-0"
                />
              </label>

              {isEvent && (
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Event name <span className="font-normal text-gray-400">(optional)</span></label>
                <input
                  type="text"
                  value={eventName}
                  onChange={(e) => setEventName(e.target.value)}
                  placeholder="e.g. Shared Plates Dinner"
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                />
                <div className="text-[11px] text-gray-500 mt-1">We write it on every box and use it in every update about this shipment.</div>
              </div>
              )}

              {isEvent && (
              <div className={`rounded-lg border transition-colors ${returnEnabled ? 'border-blue-500 bg-blue-50/50' : 'border-gray-200 bg-white'}`}>
                <div className="px-4 py-3">
                  <div className="text-sm font-medium text-gray-900 flex items-center gap-1.5"><Undo2 size={13} className="text-blue-600" />What comes back after the event?</div>
                  <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="What comes back after the event?">
                    {[['none', 'Nothing'], ['all', 'All items'], ['some', 'Some items']].map(([v, l]) => (
                      <label key={v} className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-sm cursor-pointer ${returnChoice === v ? 'border-blue-500 bg-white text-blue-900' : 'border-gray-200 text-gray-700 hover:border-gray-300 bg-white'}`}>
                        <input type="radio" name="return-choice" className="accent-blue-600" checked={returnChoice === v} onChange={() => setReturnChoice(v)} />
                        {l}
                      </label>
                    ))}
                  </div>
                  {returnChoice === 'some' && (
                    <input
                      type="text"
                      value={returnItemsNote}
                      onChange={(e) => setReturnItemsNote(e.target.value)}
                      placeholder="Which items come back? e.g. the roll-up banner and the fortune wheel"
                      className="mt-2 w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                    />
                  )}
                  {returnEnabled ? (
                    <div className="text-xs text-amber-800 mt-2 flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">Separate cost · quoted separately</span>
                      We collect it and bring it back to the warehouse. The return is not included in the shipping total.
                    </div>
                  ) : (
                    <div className="text-xs text-gray-500 mt-2">Everything stays at the destination. No pick-up is booked.</div>
                  )}
                </div>

                {returnEnabled && (
                  <div className="px-4 pb-4 pt-3 border-t border-blue-200 space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1 flex items-center gap-1">
                        <CalendarIcon size={12} />Pick-up date
                      </label>
                      <input
                        type="date"
                        value={returnDate}
                        onChange={(e) => setReturnDate(e.target.value)}
                        min={new Date().toISOString().split('T')[0]}
                        className="w-full sm:w-56 px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-medium text-gray-900">Pick up at the delivery address</div>
                        <div className="text-xs text-gray-500">Switch off to collect the return from a different address.</div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={returnSamePlace}
                        aria-label="Pick up at the delivery address"
                        // Switching off only takes effect once an address is confirmed in the popup.
                        onClick={() => (returnSamePlace ? setReturnPopupOpen(true) : setReturnSamePlace(true))}
                        className={`relative w-10 h-6 rounded-full flex-shrink-0 transition-colors ${returnSamePlace ? 'bg-blue-600' : 'bg-gray-300'}`}
                      >
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${returnSamePlace ? 'translate-x-4' : ''}`} />
                      </button>
                    </div>

                    {!returnSamePlace && returnAddress && (
                      <div className="flex items-start justify-between gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2">
                        <div className="min-w-0 text-xs">
                          <div className="font-medium text-gray-900 flex items-center gap-1"><MapPin size={11} className="text-gray-400" />{addressTitle(returnAddress)}</div>
                          <div className="text-gray-600">{addressLine(returnAddress)}</div>
                          <div className="text-gray-500 mt-0.5">{[returnAddress.contact_name, returnAddress.contact_phone, returnAddress.contact_email].filter(Boolean).join(' · ')}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setReturnPopupOpen(true)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 flex-shrink-0"
                        >
                          <Pencil size={11} />Change
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              {/* Calculator results per address */}
              {perAddress.map((p) => (
                <div key={p.addr.id} className="border border-gray-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-gray-900 truncate flex items-center gap-1.5">
                        <MapPin size={13} className="text-gray-400" />{p.addr.label || `${p.addr.street} ${p.addr.house_number || ''}`}
                      </div>
                      <div className="text-[11px] text-gray-500">
                        {[p.addr.city, p.country || p.addr.country].filter(Boolean).join(' · ')} · {p.boxes || 0} box{p.boxes === 1 ? '' : 'es'} · {p.totalWeightKg?.toFixed(1) || 0} kg
                      </div>
                    </div>
                  </div>
                  <div className="p-3 space-y-2">
                    {p.options.length === 0 ? (
                      <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 inline-flex items-center gap-1.5">
                        <AlertCircle size={12} />No carrier available for <strong>{p.country || p.addr.country || 'this country'}</strong>. Pick a different destination or contact your account manager.
                      </div>
                    ) : (
                      p.options.filter(optionAllowed).map((opt) => {
                        const active = chosenOptionByAddress[p.addr.id] === opt.id
                        const Icon = isExpress(opt) ? Zap : opt.id === 'hive' ? Leaf : isStandard(opt) ? null : Truck
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setChosenOptionByAddress((prev) => ({ ...prev, [p.addr.id]: opt.id }))}
                            className={`w-full text-left p-3 border-2 rounded-lg transition-colors ${active ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300 bg-white'}`}
                          >
                            <div className="flex items-start gap-3">
                              {Icon ? <Icon size={16} className={active ? 'text-blue-600' : 'text-gray-400'} /> : <StandardMark active={active} />}
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-semibold text-gray-900">{opt.carrier}</span>
                                  {opt.tag === 'cheapest' && <span className="text-[10px] uppercase font-bold tracking-wide bg-green-100 text-green-700 px-1.5 py-0.5 rounded">Cheapest</span>}
                                  {opt.tag === 'fastest' && <span className="text-[10px] uppercase font-bold tracking-wide bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">Fastest</span>}
                                </div>
                                <div className="text-[11px] text-gray-500 mt-0.5 flex items-center gap-2 flex-wrap">
                                  <span className="inline-flex items-center gap-1"><Clock size={10} />{opt.speed}</span>
                                  {opt.etaDate && (<><span>·</span><span className="text-gray-700 font-medium">📅 {formatEtaDate(opt.etaDate)}</span></>)}
                                  <span>·</span>
                                  <span>{opt.boxes} box{opt.boxes === 1 ? '' : 'es'}</span>
                                </div>
                                <div className="text-[10px] text-gray-400 mt-0.5">{opt.sub}</div>
                              </div>
                              <div className="text-right flex-shrink-0">
                                <div className="text-sm font-bold text-gray-900">
                                  {formatEur(Math.round((vatInclusive ? opt.totalInclVat : opt.total) * 100))}
                                </div>
                                <div className="text-[10px] text-gray-500">{vatInclusive ? 'incl. VAT' : 'excl. VAT'}</div>
                              </div>
                            </div>
                          </button>
                        )
                      })
                    )}
                    {p.options.length > 0 && !p.options.some(optionAllowed) && (
                      <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 flex items-center gap-1.5">
                        <AlertCircle size={12} className="flex-shrink-0" />
                        {expressOnly
                          ? <>Express is not available for this destination. Choose a delivery date after {formatEtaDate(etaDateFromDays(EXPRESS_ONLY_WORKING_DAYS))}.</>
                          : <>No service can deliver here by {formatDate(shipDate)}. Choose a later delivery date.</>}
                      </div>
                    )}
                    {p.options.length > 0 && p.options.some(optionAllowed) && p.options.some((o) => !optionAllowed(o)) && (
                      <div className="text-[11px] text-gray-500 flex items-center gap-1.5">
                        <Clock size={11} className="flex-shrink-0" />
                        Only services that can deliver {shipAsap ? 'ASAP' : `by ${formatDate(shipDate)}`} are shown. {expressOnly ? `For other services, choose a delivery date after ${formatEtaDate(etaDateFromDays(EXPRESS_ONLY_WORKING_DAYS))}.` : 'Pick a later delivery date to see more.'}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {/* Grand total + VAT toggle */}
              {allAddressesPriced && (
                <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200 rounded-xl p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-blue-900 uppercase tracking-wide">Total shipping cost</div>
                      <div className="text-[11px] text-blue-700/80 mt-0.5">{addresses.length} address{addresses.length === 1 ? '' : 'es'} · {totalUnitsRequested} units</div>
                      {returnEnabled && (
                        <div className="text-[11px] text-amber-800 mt-1 font-medium">Outbound only · the return shipment is a separate cost, quoted separately.</div>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="text-2xl font-bold text-blue-900">{formatEur(vatInclusive ? grandTotalCents.inclVat : grandTotalCents.exVat)}</div>
                      <button
                        type="button"
                        onClick={() => setVatInclusive((v) => !v)}
                        className="text-[10px] text-blue-700 hover:text-blue-900 underline mt-0.5"
                      >
                        {vatInclusive ? 'incl. VAT — switch to excl.' : 'excl. VAT — switch to incl.'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Date picker */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2 flex items-center gap-1">
                  <CalendarIcon size={14} />When do you need it delivered?
                </label>
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={chooseNoRush}
                    aria-pressed={noRush}
                    className={`w-full px-4 py-3 border rounded-lg text-left transition-colors ${noRush ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'}`}
                  >
                    <div className="flex items-center gap-2">
                      <Truck size={14} className="text-blue-600" />
                      <span className="text-sm font-medium text-gray-900">No rush</span>
                      <span className="text-[10px] uppercase font-bold tracking-wide bg-green-100 text-green-700 px-1.5 py-0.5 rounded">Cheapest</span>
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">Every service is on offer and we pick the cheapest. You see when it arrives above.</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setNoRush(false); setShipAsap(true); setShipDate('') }}
                    aria-pressed={shipAsap}
                    className={`w-full px-4 py-3 border rounded-lg text-left transition-colors ${shipAsap ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'}`}
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <Zap size={14} className="text-blue-600" />
                      <span className="text-sm font-medium text-gray-900">Deliver ASAP</span>
                      {asapExtraCents > 0 && <span className="text-xs font-semibold text-amber-700">+{formatEur(asapExtraCents)} for Express</span>}
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">Express only. We deliver as soon as we can process the request.</div>
                  </button>
                  <div className={`w-full px-4 py-3 border rounded-lg transition-colors ${!noRush && !shipAsap ? 'border-blue-500 bg-blue-50' : 'border-gray-200'}`}>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="radio" checked={!noRush && !shipAsap} onChange={() => { setNoRush(false); setShipAsap(false) }} className="accent-blue-600" />
                      <span className="text-sm font-medium text-gray-900">Specific delivery date</span>
                    </label>
                    <div className="text-xs text-gray-500 mb-2">Day the package should arrive. Earliest possible: {formatEtaDate(etaDateFromDays(MIN_NOTICE_WORKING_DAYS))} ({MIN_NOTICE_WORKING_DAYS} working days from today).</div>
                    <input
                      type="date"
                      value={shipDate}
                      onChange={(e) => { setShipDate(e.target.value); setShipAsap(false); setNoRush(false) }}
                      min={minDeliveryDate}
                      disabled={noRush || shipAsap}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white disabled:opacity-50"
                    />
                  </div>
                  {dateTooEarly && (
                    <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2 flex items-center gap-1.5">
                      <AlertCircle size={12} className="flex-shrink-0" />We need at least {MIN_NOTICE_WORKING_DAYS} working days. The earliest delivery date is {formatEtaDate(etaDateFromDays(MIN_NOTICE_WORKING_DAYS))}.
                    </div>
                  )}
                  {expressOnly && (
                    <div className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-lg p-2 flex items-center gap-1.5">
                      <Zap size={12} className="flex-shrink-0" />{shipAsap ? 'ASAP delivery' : `Delivery within ${EXPRESS_ONLY_WORKING_DAYS} working days`} is only possible with Express. For other services, choose a delivery date after {formatEtaDate(etaDateFromDays(EXPRESS_ONLY_WORKING_DAYS))}.
                    </div>
                  )}
                  {returnBeforeDelivery && (
                    <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 flex items-center gap-1.5">
                      <AlertCircle size={12} className="flex-shrink-0" />The return pick-up ({formatDate(returnDate)}) is before this delivery date. Pick an earlier delivery date or go back and change the pick-up date.
                    </div>
                  )}
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Notes <span className="text-xs font-normal text-gray-400">(optional)</span></label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="Delivery instructions, references, anything else we should know…"
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="bg-gray-50 rounded-lg p-4 space-y-3 text-sm">
                <div>
                  <div className="text-xs font-semibold text-gray-500 mb-2">Items · {items.reduce((s, i) => s + i.qty, 0)} units per address</div>
                  <div className="space-y-1">
                    {items.map((it) => (
                      <div key={it.inventory_id} className="flex items-center justify-between text-xs text-gray-700">
                        <span className="truncate">{it.product_name}{it.variant ? ` · ${it.variant}` : ''}</span>
                        <span className="font-medium">× {it.qty}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-gray-200">
                  <div className="text-xs font-semibold text-gray-500 mb-2">Addresses · {addresses.length}</div>
                  <div className="space-y-2">
                    {addresses.map((a) => (
                      <div key={a.id} className="text-xs">
                        <div className="font-medium text-gray-900 flex items-center gap-1"><MapPin size={10} />{a.label || `${a.street} ${a.house_number || ''}`}</div>
                        <div className="text-gray-600">{[a.street, a.house_number, a.postal_code, a.city, a.country].filter(Boolean).join(', ')}</div>
                        <div className="text-gray-500 flex items-center gap-2 mt-0.5">
                          <span>{a.contact_name}</span>
                          {a.contact_phone && <span>· {a.contact_phone}</span>}
                          {a.contact_email && <span>· {a.contact_email}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {eventName.trim() && (
                  <div className="pt-3 border-t border-gray-200 text-xs">
                    <div className="text-gray-500">Event</div>
                    <div className="text-gray-900 font-medium">{eventName.trim()}</div>
                  </div>
                )}

                {isEvent && !returnEnabled && (
                  <div className="pt-3 border-t border-gray-200 text-xs">
                    <div className="text-gray-500">What comes back</div>
                    <div className="text-gray-900 font-medium">Nothing</div>
                  </div>
                )}

                {returnEnabled && (
                  <div className="pt-3 border-t border-gray-200 text-xs">
                    <div className="text-xs font-semibold text-gray-500 mb-2 flex items-center gap-1"><Undo2 size={11} />Return shipment</div>
                    <div className="text-gray-900 font-medium mb-2">{returnChoice === 'some' ? `Some items come back: ${returnItemsNote.trim()}` : 'All items come back'}</div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="text-gray-500">Pick-up date</div>
                        <div className="text-gray-900 font-medium">{formatDate(returnDate)}</div>
                      </div>
                      <div>
                        <div className="text-gray-500">Pick-up from</div>
                        {returnSamePlace || !returnAddress ? (
                          <div className="text-gray-900 font-medium">Same as delivery address</div>
                        ) : (
                          <>
                            <div className="text-gray-900 font-medium">{addressTitle(returnAddress)}</div>
                            <div className="text-gray-600">{addressLine(returnAddress)}</div>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 flex items-start gap-1.5 text-amber-800">
                      <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">Separate cost</span>
                      <span>The shipping total below covers the outbound shipment only. The return is quoted separately.</span>
                    </div>
                  </div>
                )}

                <div className="pt-3 border-t border-gray-200 space-y-2 text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="text-gray-500">Delivery</div>
                      <div className="text-gray-900 font-medium">{shipAsap ? 'ASAP' : noRush ? 'No rush (cheapest service)' : formatDate(shipDate) || '—'}</div>
                    </div>
                    <div>
                      <div className="text-gray-500">Total units reserved</div>
                      <div className="text-gray-900 font-medium">{totalUnitsRequested}</div>
                    </div>
                  </div>
                  <div>
                    <div className="text-gray-500 mb-1">Carrier per address</div>
                    <div className="space-y-1">
                      {perAddress.map((p) => {
                        const opt = p.options.find((o) => o.id === chosenOptionByAddress[p.addr.id])
                        return (
                          <div key={p.addr.id} className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-gray-700 truncate">{p.addr.label || `${p.addr.city || p.addr.country}`}</span>
                            <span className="font-medium text-gray-900">
                              {opt ? `${opt.carrier} · ${opt.speed} · ${formatEur(Math.round((vatInclusive ? opt.totalInclVat : opt.total) * 100))}` : '—'}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-gray-200">
                    <div className="text-sm font-semibold text-gray-900">Total shipping ({vatInclusive ? 'incl. VAT' : 'excl. VAT'})</div>
                    <div className="text-sm font-bold text-blue-700">{formatEur(vatInclusive ? grandTotalCents.inclVat : grandTotalCents.exVat)}</div>
                  </div>
                  {notes && (
                    <div>
                      <div className="text-gray-500">Notes</div>
                      <div className="text-gray-900 whitespace-pre-wrap">{notes}</div>
                    </div>
                  )}
                </div>
              </div>

              <p className="text-xs text-gray-500">
                {addresses.length > 1
                  ? `We'll create ${addresses.length} shipment requests — one per address, each with the same items.`
                  : `We'll reserve stock and process your shipment.`}
              </p>

              {error && <div className="text-sm text-red-600 bg-red-50 rounded-lg p-3">{error}</div>}
            </div>
          )}
        </div>

        {returnPopupOpen && (
          <ReturnPickupPopup
            company={company}
            initialId={returnAddress?.id}
            onConfirm={(addr) => { setReturnAddress(addr); setReturnSamePlace(false); setReturnPopupOpen(false) }}
            onClose={() => setReturnPopupOpen(false)}
          />
        )}
    </WizardShell>
  )
}
