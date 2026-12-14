import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { teamGridTiers, teamGridTiersByItem } from '../lib/catalogueTiers'
import {
  X, ChevronLeft, ChevronRight, Check, Sparkles, Calendar as CalendarIcon,
  Package, FileText, Plus, Trash2, Search, Upload, Image as ImageIcon, Star,
  MapPin, Users, Mail, Phone,
} from 'lucide-react'
import { PrimaryButton, SecondaryButton, formatCents, formatCentsExact, categoryLabel } from './ui'
import { hasPartnerPlan, requestPlanInterest } from '../lib/planBenefits'
import { fetchMyCatalogueItems, reorderNote, entryTier } from '../lib/myCatalogue'
import { Lock } from 'lucide-react'
import { saveProposalDraft, clearProposalDraft, isDraftMeaningful, PROPOSAL_STEPS, draftStepIndex } from '../lib/proposalDraft'
import { itemLeadDays, orderLeadDays, rollingEtaDate, formatEtaDate } from '../lib/eta'
import { fetchMerchCreditBalance } from '../lib/loyalty'
import { Gift, Briefcase, PartyPopper, ShoppingBag, UserPlus, Mic, TreePine, Rocket, MoreHorizontal, Pencil, AlertTriangle } from 'lucide-react'
import WizardShell from './WizardShell'

// Four steps. "Team" used to be a step of its own for a choice that already has the
// right default (you); it now sits on Check & send. The ids are shared with the
// "Proposal in progress" widget through PROPOSAL_STEPS.
const STEP_COPY = {
  basics: { title: 'What is it for?', subtitle: 'Tell us the occasion and what you have in mind. It takes about 2 minutes.' },
  items: { title: 'What do you need?', subtitle: 'Pick products and quantities, or let our team come up with ideas.' },
  delivery: { title: 'Where does it go?', subtitle: 'One address, a list of recipients, or into our warehouse.' },
  review: { title: 'Check and send', subtitle: 'We reply with a quote. Your account manager follows up within one business day.' },
}
const STEPS = PROPOSAL_STEPS.map((st) => ({ ...st, ...STEP_COPY[st.id] }))
const stepIndex = (id) => STEPS.findIndex((st) => st.id === id)

// Shown on estimates so they match the quote the customer is about to see.
const VAT_RATE = 0.21

const OCCASIONS = [
  'Employee gift', 'Client gift', 'Event merch', 'Swag bag', 'Onboarding kit',
  'Conference', 'Holiday', 'Product launch', 'Other',
]
const OCCASION_ICON = {
  'Employee gift': Gift, 'Client gift': Briefcase, 'Event merch': PartyPopper, 'Swag bag': ShoppingBag,
  'Onboarding kit': UserPlus, Conference: Mic, Holiday: TreePine, 'Product launch': Rocket, Other: MoreHorizontal,
}
// Starters for the brief: clicking one adds the question to the text, so nobody faces an empty box.
const BRIEF_STARTERS = ['Who is it for?', 'What should people feel?', 'Must-haves:', 'Budget per person:', 'Examples we like:']

const SHIPMENT_TYPES = [
  { value: 'one_address', label: 'One address', hint: 'Bulk ship to a single destination' },
  { value: 'multiple', label: 'Multiple addresses', hint: 'Ship to a list of recipients' },
  { value: 'warehouse', label: 'Store in warehouse', hint: 'Hold stock for later fulfilment' },
]

function getTierPrice(tiers, qty) {
  if (!tiers?.length || !qty) return null
  for (const t of tiers) {
    if (t.is_sample_tier) continue
    const from = t.qty_from ?? 0
    const to = t.qty_to ?? Infinity
    if (qty >= from && qty <= to) return t.sales_price_cents
  }
  const sorted = tiers.filter((t) => !t.is_sample_tier).sort((a, b) => (a.qty_from ?? 0) - (b.qty_from ?? 0))
  if (sorted.length && qty < (sorted[0].qty_from ?? 0)) return sorted[0].sales_price_cents
  return null
}

// --- ESTIMATE BREAKDOWN (items step + review) ---
function EstimateBreakdown({ itemsTotal, hasTBD, credit, deliveryFee, vat, total }) {
  return (
    <div className="mt-3 rounded-lg border border-gray-200 bg-white p-3 text-xs space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-gray-500">Items</span>
        <span className="text-gray-900">{formatCentsExact(itemsTotal)}{hasTBD && <span className="text-gray-400"> + TBD items</span>}</span>
      </div>
      {credit > 0 && (
        <div className="flex items-center justify-between">
          <span className="text-emerald-700">Merch credit</span>
          <span className="text-emerald-700">− {formatCentsExact(credit)}</span>
        </div>
      )}
      {deliveryFee > 0 && (
        <div className="flex items-center justify-between">
          <span className="text-gray-500">Delivery</span>
          <span className="text-gray-900">{formatCentsExact(deliveryFee)}</span>
        </div>
      )}
      <div className="flex items-center justify-between">
        <span className="text-gray-500">VAT {Math.round(VAT_RATE * 100)}%</span>
        <span className="text-gray-900">{formatCentsExact(vat)}</span>
      </div>
      <div className="flex items-center justify-between border-t border-gray-100 pt-1 font-semibold">
        <span className="text-gray-700">Estimated total</span>
        <span className="text-gray-900">{formatCentsExact(total)}</span>
      </div>
      <div className="text-[10px] text-gray-400">{hasTBD ? 'Items marked TBD are quoted by our team.' : 'Final amounts on your quote.'}</div>
    </div>
  )
}

// --- CATALOGUE PICKER ---
function CataloguePicker({ mode, company, onPick }) {
  const [items, setItems] = useState([])
  const [tiersByItem, setTiersByItem] = useState({})
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      let source
      if (mode === 'mine') {
        const { data } = await supabase
          .from('company_catalogue')
          .select('catalogue_items(*)')
          .eq('company_id', company.id)
        source = (data ?? []).map((r) => r.catalogue_items).filter(Boolean)
      } else {
        const { data } = await supabase
          .from('catalogue_items')
          .select('*')
          .eq('portal_visible', true)
          .eq('active', true)
          .order('name')
          .limit(200)
        source = data ?? []
      }
      if (cancelled) return
      setItems(source)

      const ids = source.map((s) => s.id)
      if (ids.length) {
        // Pull both global tiers AND company-specific tier overrides; the
        // overrides win wholesale (per-item) when they exist.
        const [globalRes, ccRes] = await Promise.all([
          supabase.from('catalogue_pricing_tiers').select('*').in('catalogue_item_id', ids).order('qty_from'),
          supabase.from('company_catalogue').select('id, catalogue_item_id, company_catalogue_pricing_tiers(*)')
            .eq('company_id', company.id).in('catalogue_item_id', ids),
        ])
        if (!cancelled) {
          // Start with global tiers on the team app's grid (sample tier excluded)
          const byItem = teamGridTiersByItem(globalRes.data)
          // Replace per-item if there are company tiers
          for (const row of ccRes.data ?? []) {
            const customTiers = row.company_catalogue_pricing_tiers || []
            if (customTiers.length > 0) byItem[row.catalogue_item_id] = customTiers.sort((a, b) => (a.qty_from ?? 0) - (b.qty_from ?? 0))
          }
          setTiersByItem(byItem)
        }
      }
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [mode, company.id])

  const filtered = search
    ? items.filter((i) => i.name?.toLowerCase().includes(search.toLowerCase()) || i.category?.toLowerCase().includes(search.toLowerCase()))
    : items

  if (loading) return <div className="text-sm text-gray-400 py-6 text-center">Loading products…</div>
  if (items.length === 0) {
    return (
      <div className="text-sm text-gray-400 py-6 text-center border border-dashed border-gray-200 rounded-lg">
        {mode === 'mine' ? 'No saved products yet.' : 'No products available.'}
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
          placeholder="Search…"
          className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>
      <div className="max-h-80 overflow-y-auto space-y-1 border border-gray-200 rounded-lg p-1">
        {filtered.slice(0, 50).map((item) => {
          const tiers = tiersByItem[item.id] ?? []
          const entry = entryTier(tiers, item.moq_sales)
          return (
            <button
              key={item.id}
              onClick={() => onPick(item, tiers)}
              className="w-full flex items-center gap-3 p-2 rounded-md hover:bg-blue-50 text-left"
            >
              <div className="w-12 h-12 rounded-md bg-gray-50 flex items-center justify-center overflow-hidden flex-shrink-0">
                {item.main_photo_url ? (
                  <img src={item.main_photo_url} alt="" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none' }} />
                ) : (
                  <Package size={18} className="text-gray-300" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-gray-900 truncate">{item.name}</div>
                <div className="text-xs text-gray-500 truncate">
                  {categoryLabel(item.category) || 'Product'}
                  {item.moq_sales ? ` · min. ${item.moq_sales} pcs` : ''}
                </div>
              </div>
              <div className="text-right">
                {entry && (
                  <div className="text-xs text-gray-500">
                    <span className="font-medium text-gray-800">{formatCentsExact(entry.price)}</span>{entry.qty ? ` at ${entry.qty} pcs` : ''}
                    {entry.lowest != null && <span className="block text-[10px] text-gray-400">down to {formatCentsExact(entry.lowest)}</span>}
                  </div>
                )}
                <div className="text-xs text-blue-600 font-medium mt-0.5">Add</div>
              </div>
            </button>
          )
        })}
        {filtered.length === 0 && <div className="text-xs text-gray-400 p-6 text-center">No matches.</div>}
      </div>
    </div>
  )
}

// --- MY CATALOGUE PICKER (re-orders: all approved designs, custom + base) ---
function MyCataloguePicker({ company, onPick }) {
  const [items, setItems] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    fetchMyCatalogueItems(company.id).then((arr) => { if (!cancelled) { setItems(arr); setLoading(false) } })
    return () => { cancelled = true }
  }, [company.id])

  const filtered = search
    ? items.filter((i) => (i._design_title || i.name)?.toLowerCase().includes(search.toLowerCase()))
    : items

  if (loading) return <div className="text-sm text-gray-400 py-6 text-center">Loading your designs…</div>
  if (items.length === 0) {
    return (
      <div className="text-sm text-gray-400 py-6 text-center border border-dashed border-gray-200 rounded-lg">
        No approved designs yet — they appear here once a design is approved.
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
          placeholder="Search your designs…"
          className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>
      <div className="max-h-80 overflow-y-auto space-y-1 border border-gray-200 rounded-lg p-1">
        {filtered.slice(0, 50).map((item) => (
          <button
            key={item.id}
            onClick={() => onPick(item)}
            className="w-full flex items-center gap-3 p-2 rounded-md hover:bg-emerald-50 text-left"
          >
            <div className="w-12 h-12 rounded-md bg-gray-50 flex items-center justify-center overflow-hidden flex-shrink-0">
              {item._design_image ? (
                <img src={item._design_image} alt="" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none' }} />
              ) : (
                <Package size={18} className="text-gray-300" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-gray-900 truncate">{item._design_title || item.name}</div>
              <div className="text-xs text-gray-500 truncate">{item._custom ? (item._design_id ? 'Custom design' : 'Your product') : `On ${item.name}`}</div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-emerald-600 font-medium inline-flex items-center gap-1"><Star size={10} />Re-order</div>
              {(() => { const e = entryTier(item._cc_tiers, item.moq_sales); return e ? <div className="text-[10px] text-gray-500">{formatCentsExact(e.price)}{e.qty ? ` at ${e.qty} pcs` : ''}</div> : null })()}
            </div>
          </button>
        ))}
        {filtered.length === 0 && <div className="text-xs text-gray-400 p-6 text-center">No matches.</div>}
      </div>
    </div>
  )
}

// --- CUSTOM ITEM FORM ---
function CustomItemForm({ company, onAdd }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [quantity, setQuantity] = useState('')
  const [referenceUrl, setReferenceUrl] = useState('')
  const [uploadedUrl, setUploadedUrl] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState(null)
  const fileRef = useRef(null)

  const uploadRef = async (file) => {
    if (!file) return
    setUploading(true)
    setError(null)
    const ext = file.name.split('.').pop()
    const path = `${company.id}/inspirations/${crypto.randomUUID()}.${ext}`
    const { error: upErr } = await supabase.storage.from('brand-assets').upload(path, file, {
      contentType: file.type,
      upsert: false,
    })
    if (upErr) { setError(upErr.message); setUploading(false); return }
    const { data } = await supabase.storage.from('brand-assets').createSignedUrl(path, 60 * 60 * 24 * 7)
    setUploadedUrl(data?.signedUrl || null)
    setReferenceUrl(data?.signedUrl || '')
    setUploading(false)
  }

  const canAdd = name.trim().length > 0

  return (
    <div className="border border-gray-200 rounded-lg p-4 space-y-3 bg-white">
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Product name</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Custom branded hoodie"
          className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Quantity</label>
          <input
            type="number"
            min="1"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            placeholder="e.g. 200"
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Price</label>
          <div className="flex items-center gap-1 px-3 py-2 border border-gray-200 rounded-lg text-sm bg-gray-50 text-gray-500">
            <Sparkles size={12} />TBD — we'll quote it
          </div>
        </div>
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Details</label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          placeholder="Material, colours, branding direction, inspiration…"
          className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Reference photo or URL</label>
        <div className="flex items-center gap-2">
          <input
            type="url"
            value={referenceUrl}
            onChange={(e) => { setReferenceUrl(e.target.value); setUploadedUrl(null) }}
            placeholder="https://..."
            className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <label className={`inline-flex items-center gap-1 px-3 py-2 border border-gray-200 rounded-lg text-xs font-medium cursor-pointer hover:bg-gray-50 ${uploading ? 'opacity-50' : ''}`}>
            <Upload size={12} />{uploading ? '…' : 'Upload'}
            <input
              ref={fileRef}
              type="file"
              accept="image/*,.pdf"
              className="hidden"
              onChange={(e) => uploadRef(e.target.files?.[0])}
            />
          </label>
        </div>
        {uploadedUrl && (
          <div className="mt-2 flex items-center gap-2 text-xs text-green-700">
            <ImageIcon size={12} />Reference uploaded
          </div>
        )}
      </div>
      {error && <div className="text-sm text-red-600 bg-red-50 rounded-lg p-2">{error}</div>}
      <PrimaryButton
        onClick={() => {
          onAdd({
            type: 'custom',
            description: name.trim(),
            quantity: quantity ? Number(quantity) : null,
            reference_url: referenceUrl.trim() || null,
            notes: description.trim() || null,
            unit_price_cents: null,
            photo_url: uploadedUrl,
          })
          setName(''); setDescription(''); setQuantity(''); setReferenceUrl(''); setUploadedUrl(null)
          if (fileRef.current) fileRef.current.value = ''
        }}
        disabled={!canAdd || uploading}
        className="w-full justify-center"
      >
        <Plus size={14} />Add custom item
      </PrimaryButton>
    </div>
  )
}

// --- CART ROW with always-visible options ---
function CartRow({ item: it, idx, onUpdate, onRemove }) {
  // The "let our team suggest ideas" line has no quantity/price — it rides along
  // as a text request that the team quotes (price TBD).
  if (it.is_suggestion) {
    return (
      <tr className="border-t border-gray-100 bg-blue-50/40">
        <td className="px-3 py-2" colSpan={4}>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded bg-blue-100 flex items-center justify-center flex-shrink-0"><Sparkles size={14} className="text-blue-600" /></div>
            <div className="min-w-0">
              <div className="text-sm font-medium text-gray-900">Let our team suggest products &amp; ideas</div>
              <div className="text-xs text-gray-500">We'll propose options for your brief and quote them · <span className="text-gray-400">Price TBD</span></div>
            </div>
          </div>
        </td>
        <td className="px-2 py-2">
          <button onClick={() => onRemove(idx)} className="text-gray-400 hover:text-red-600"><Trash2 size={14} /></button>
        </td>
      </tr>
    )
  }
  const hasSizes = (it.available_sizes?.length ?? 0) > 0
  // Price anything that carries tiers — that includes warehouse products the
  // team has priced in the customer's own catalogue, not just catalogue items.
  const baseUnit = it.tiers?.length ? getTierPrice(it.tiers, it.quantity) : null
  const selectedCustomizations = (it.available_customizations || []).filter((c) => (it.customization_choice_ids || []).includes(c.id))
  const surcharge = selectedCustomizations.reduce((s, c) => s + (c.surcharge_cents || 0), 0)
  const setupFee = selectedCustomizations.reduce((s, c) => s + (c.setup_fee_cents || 0), 0)
  const unitPrice = baseUnit != null ? baseUnit + surcharge : null
  const subtotal = unitPrice != null && it.quantity ? unitPrice * it.quantity + setupFee : null
  const belowMoq = !!it.moq && (it.quantity ?? 0) > 0 && (it.quantity ?? 0) < it.moq
  const hasOptions = (it.type === 'catalogue' && (
    (it.available_colours?.length ?? 0) > 0 ||
    hasSizes ||
    (it.available_customizations?.length ?? 0) > 0 ||
    it.pantone_match_available
  )) || (it.type === 'custom' && hasSizes)

  // Helper: write a size→qty into size_breakdown and recompute total
  const setSizeQty = (s, val) => {
    const next = { ...(it.size_breakdown || {}) }
    const n = Number(val)
    if (!val || isNaN(n) || n <= 0) delete next[s]
    else next[s] = n
    const total = Object.values(next).reduce((a, b) => a + (Number(b) || 0), 0)
    const patch = { size_breakdown: Object.keys(next).length ? next : null, quantity: total || null }
    // If PMS was selected and dropping below MOQ, revert to default colour
    if (it.pantone_selected && it.pantone_match_moq && total < it.pantone_match_moq) {
      patch.pantone_selected = false
      patch.pantone_code = null
      patch.colour_choice = it.available_colours?.[0]?.colour_name || null
    }
    onUpdate(idx, patch)
  }

  const pantoneBelowMoq = it.pantone_match_available && it.pantone_match_moq && (it.quantity ?? 0) < it.pantone_match_moq
  const pantoneSelected = !!it.pantone_selected
  const pantoneAvailableNow = it.pantone_match_available && !pantoneBelowMoq

  return (
    <>
      <tr className="border-t border-gray-100">
        <td className="px-3 py-2">
          <div className="flex items-center gap-2">
            {it.photo_url ? (
              <img src={it.photo_url} alt="" className="w-8 h-8 rounded object-cover" onError={(e) => { e.target.style.display = 'none' }} />
            ) : (
              <div className="w-8 h-8 rounded bg-gray-100 flex items-center justify-center">
                <Package size={14} className="text-gray-400" />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-sm font-medium text-gray-900 truncate">{it.description}</div>
              <div className="text-xs text-gray-500 flex items-center gap-1 flex-wrap">
                <span>{it.category || (it.type === 'custom' ? 'Custom' : 'Catalogue')}</span>
                {pantoneSelected
                  ? <><span>·</span><span className="text-indigo-700">PMS {it.pantone_code || '—'}</span></>
                  : it.colour_choice && <><span>·</span><span>{it.colour_choice}</span></>}
                {selectedCustomizations.length > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-gray-700">{selectedCustomizations.map((c) => c.name).join(', ')}{surcharge > 0 && <span className="text-amber-700"> (+{formatCents(surcharge)}/unit)</span>}</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </td>
        <td className="px-3 py-2">
          <input
            type="number"
            min="1"
            value={it.quantity ?? ''}
            disabled={hasSizes && !!it.size_breakdown}
            onChange={(e) => {
              const n = e.target.value ? Number(e.target.value) : null
              const patch = { quantity: n }
              if (it.pantone_selected && it.pantone_match_moq && (n ?? 0) < it.pantone_match_moq) {
                patch.pantone_selected = false
                patch.pantone_code = null
                patch.colour_choice = it.available_colours?.[0]?.colour_name || null
              }
              onUpdate(idx, patch)
            }}
            className={`w-20 px-2 py-1 border rounded text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-500 ${
              (it.quantity ?? 0) > 0 && !belowMoq ? 'border-gray-200' : 'border-amber-400 bg-amber-50'
            }`}
            title={hasSizes && !!it.size_breakdown ? 'Total is the sum of per-size quantities below' : belowMoq ? `Minimum ${it.moq}` : (it.quantity ?? 0) > 0 ? undefined : 'Enter a quantity'}
          />
          {it.moq ? <div className={`text-[10px] mt-0.5 ${belowMoq ? 'text-amber-700 font-medium' : 'text-gray-400'}`}>min {it.moq}</div> : null}
        </td>
        <td className="px-3 py-2 text-right text-xs text-gray-700">
          {unitPrice != null ? formatCentsExact(unitPrice) : <span className="text-gray-400">TBD</span>}
        </td>
        <td className="px-3 py-2 text-right text-xs font-medium text-gray-900">
          {subtotal != null ? formatCents(subtotal) : <span className="text-gray-400">TBD</span>}
        </td>
        <td className="px-2 py-2">
          <button onClick={() => onRemove(idx)} className="text-gray-400 hover:text-red-600">
            <Trash2 size={14} />
          </button>
        </td>
      </tr>
      {hasOptions && (
        <tr className="border-t border-gray-50 bg-gray-50/60">
          <td colSpan={5} className="px-3 py-3">
            <div className="space-y-3">
              {((it.available_colours?.length ?? 0) > 0 || it.pantone_match_available) && (
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-gray-500 mb-1 font-semibold">
                    Colour {pantoneSelected
                      ? <span className="text-indigo-700 font-normal normal-case">· Pantone match{it.pantone_code ? ` · ${it.pantone_code}` : ''}</span>
                      : it.colour_choice && <span className="text-gray-700 font-normal lowercase">· {it.colour_choice}</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(it.available_colours ?? []).map((c) => {
                      const active = !pantoneSelected && it.colour_choice === c.colour_name
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onUpdate(idx, { colour_choice: c.colour_name, pantone_selected: false, pantone_code: null })}
                          className={`w-8 h-8 rounded-md border-2 ${active ? 'border-blue-500 ring-1 ring-blue-200' : 'border-gray-200 hover:border-gray-300'}`}
                          title={c.colour_name}
                          style={{ backgroundColor: c.hex_code || '#E7DACE' }}
                        />
                      )
                    })}
                    {it.pantone_match_available && (
                      <button
                        type="button"
                        disabled={!pantoneAvailableNow}
                        onClick={() => onUpdate(idx, { pantone_selected: true, colour_choice: null })}
                        className={`h-8 px-2 rounded-md border-2 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide transition-colors ${
                          pantoneSelected
                            ? 'border-indigo-500 ring-1 ring-indigo-200 bg-indigo-50 text-indigo-700'
                            : pantoneAvailableNow
                              ? 'border-gray-200 bg-white text-gray-600 hover:border-indigo-300 hover:text-indigo-700'
                              : 'border-dashed border-gray-200 text-gray-300 cursor-not-allowed bg-gray-50'
                        }`}
                        title={pantoneAvailableNow ? 'Match a specific PMS code' : `Pantone match available from ${it.pantone_match_moq} units (you have ${it.quantity ?? 0})`}
                      >
                        <Sparkles size={10} />PMS
                      </button>
                    )}
                  </div>
                  {it.pantone_match_available && (
                    <div className="text-[10px] text-gray-400 mt-1">
                      Pantone (PMS) match {it.pantone_match_moq ? `available from ${it.pantone_match_moq} units` : 'available'}.
                      {!pantoneAvailableNow && it.pantone_match_moq && <span className="text-amber-600"> Increase qty to unlock.</span>}
                    </div>
                  )}
                  {pantoneSelected && pantoneAvailableNow && (
                    <input
                      type="text"
                      autoFocus
                      value={it.pantone_code || ''}
                      onChange={(e) => onUpdate(idx, { pantone_code: e.target.value })}
                      placeholder="e.g. PMS 286 C"
                      className="mt-2 w-full max-w-xs px-3 py-1.5 border border-indigo-200 rounded text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                    />
                  )}
                </div>
              )}
              {hasSizes && (
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-gray-500 mb-1 font-semibold flex items-center gap-2">
                    {/* "Total: 50" above boxes reading 0 looked like a required split that
                        did not add up. Say it is optional and how much is assigned. */}
                    <span>Split per {it._options_label || 'size'} <span className="normal-case font-normal text-gray-400">(optional)</span></span>
                    {(() => {
                      const assigned = Object.values(it.size_breakdown || {}).reduce((a, b) => a + (Number(b) || 0), 0)
                      return (
                        <span className="text-gray-400 normal-case font-normal">
                          {assigned > 0
                            ? <>Total <strong className="text-gray-700">{assigned}</strong> pcs, from the sizes</>
                            : <>Fill in sizes to set the total, or leave empty and we ask later</>}
                          {it.moq ? ` · min ${it.moq}` : ''}
                        </span>
                      )
                    })()}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {it.available_sizes.map((s) => (
                      <label key={s} className="flex flex-col items-center gap-0.5">
                        <span className="text-[10px] uppercase font-semibold text-gray-500">{s}</span>
                        <input
                          type="number"
                          min="0"
                          placeholder="0"
                          value={it.size_breakdown?.[s] ?? ''}
                          onChange={(e) => setSizeQty(s, e.target.value)}
                          className="w-14 px-1.5 py-1 border border-gray-200 rounded text-xs text-center focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}
              {(it.available_customizations?.length ?? 0) > 0 && (
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-gray-500 mb-1 font-semibold">
                    Customizations <span className="text-gray-400 normal-case font-normal">— pick one or more</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {it.available_customizations.map((cz) => {
                      const ids = it.customization_choice_ids || []
                      const active = ids.includes(cz.id)
                      return (
                        <button
                          key={cz.id}
                          type="button"
                          onClick={() => onUpdate(idx, {
                            customization_choice_ids: active ? ids.filter((x) => x !== cz.id) : [...ids, cz.id],
                          })}
                          className={`p-2 rounded border-2 text-left flex items-start gap-2 ${active ? 'border-blue-500 ring-1 ring-blue-200 bg-white' : 'border-gray-200 hover:border-gray-300 bg-white'}`}
                        >
                          <div className={`w-3.5 h-3.5 rounded border-2 mt-0.5 flex-shrink-0 flex items-center justify-center ${active ? 'border-blue-500 bg-blue-500' : 'border-gray-300 bg-white'}`}>
                            {active && <Check size={9} className="text-white" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-gray-900 flex items-center justify-between gap-1">
                              <span className="truncate">{cz.name}</span>
                              {cz.surcharge_cents > 0
                                ? <span className="text-[10px] text-amber-700">+{formatCents(cz.surcharge_cents)}</span>
                                : <span className="text-[10px] text-green-700">Free</span>}
                            </div>
                            {cz.description && <div className="text-[11px] text-gray-500 mt-0.5 line-clamp-1">{cz.description}</div>}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

// --- CART TABLE ---
function Cart({ items, onUpdate, onRemove }) {
  if (items.length === 0) {
    return (
      <div className="text-sm text-gray-400 py-6 text-center border border-dashed border-gray-200 rounded-lg">
        No items added yet — optional.
      </div>
    )
  }
  return (
    <div className="border border-gray-200 rounded-lg overflow-hidden bg-white">
      <table className="w-full text-sm">
        <thead className="bg-gray-50">
          <tr>
            <th className="px-3 py-2 text-left text-xs font-semibold text-gray-600">Item</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-gray-600 w-24">Qty</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-gray-600 w-28">Unit</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-gray-600 w-28">Subtotal</th>
            <th className="w-8"></th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, idx) => (
            <CartRow key={idx} item={it} idx={idx} onUpdate={onUpdate} onRemove={onRemove} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

// --- ADDRESS PICKER ---
function AddressPicker({ company, multi, selectedIds, onChange, onAddressesLoaded }) {
  const [addresses, setAddresses] = useState([])
  const [loading, setLoading] = useState(true)
  const [adding, setAdding] = useState(false)
  const [saveErr, setSaveErr] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const emptyAddr = { label: '', street: '', house_number: '', postal_code: '', city: '', country: '', contact_name: '', contact_phone: '', contact_email: '' }
  const [newAddr, setNewAddr] = useState(emptyAddr)

  const load = async () => {
    setLoading(true)
    const { data } = await supabase
      .from('addresses')
      .select('*')
      .eq('company_id', company.id)
      .is('archived_at', null)
      .order('is_default_delivery', { ascending: false })
    setAddresses(data ?? [])
    onAddressesLoaded?.(data ?? [])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.id])

  const toggle = (id) => {
    if (multi) {
      onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id])
    } else {
      onChange([id])
    }
  }

  const save = async () => {
    // Validate — name+phone+email required for delivery so the team can reach the recipient
    if (!newAddr.street.trim() || !newAddr.city.trim()) { setSaveErr('Street and city are required.'); return }
    if (!newAddr.contact_name.trim()) { setSaveErr('On-site contact name is required.'); return }
    if (!newAddr.contact_phone.trim()) { setSaveErr('On-site contact phone is required.'); return }
    if (!newAddr.contact_email.trim()) { setSaveErr('On-site contact email is required.'); return }
    setSaveErr(null)
    const payload = {
      company_id: company.id,
      address_type: 'delivery',
      label: newAddr.label.trim() || null,
      street: newAddr.street.trim(),
      house_number: newAddr.house_number.trim() || null,
      postal_code: newAddr.postal_code.trim() || null,
      city: newAddr.city.trim(),
      country: newAddr.country.trim() || null,
      contact_name: newAddr.contact_name.trim(),
      contact_phone: newAddr.contact_phone.trim(),
      contact_email: newAddr.contact_email.trim(),
    }
    let res
    if (editingId) {
      res = await supabase.from('addresses').update(payload).eq('id', editingId).select().single()
    } else {
      res = await supabase.from('addresses').insert(payload).select().single()
    }
    if (res.error) { setSaveErr(res.error.message); return }
    setAdding(false)
    setEditingId(null)
    setNewAddr(emptyAddr)
    setAddresses((arr) => editingId ? arr.map((a) => a.id === editingId ? res.data : a) : [res.data, ...arr])
    onAddressesLoaded?.(editingId ? addresses.map((a) => a.id === editingId ? res.data : a) : [res.data, ...addresses])
    if (!editingId) toggle(res.data.id)
  }

  const startEdit = (a) => {
    setNewAddr({
      label: a.label || '', street: a.street || '', house_number: a.house_number || '',
      postal_code: a.postal_code || '', city: a.city || '', country: a.country || '',
      contact_name: a.contact_name || '', contact_phone: a.contact_phone || '', contact_email: a.contact_email || '',
    })
    setEditingId(a.id)
    setAdding(true)
    setSaveErr(null)
  }

  return (
    <div className="space-y-2">
      {loading ? (
        <div className="text-sm text-gray-400 py-4 text-center">Loading addresses…</div>
      ) : addresses.length === 0 ? (
        <div className="text-sm text-gray-400 py-4 text-center border border-dashed border-gray-200 rounded-lg">
          No addresses yet. Add one below.
        </div>
      ) : (
        <div className="space-y-2">
          {addresses.map((a) => {
            const active = selectedIds.includes(a.id)
            const missingContact = !a.contact_name || !a.contact_phone || !a.contact_email
            return (
              <div
                key={a.id}
                className={`rounded-lg border transition-colors ${active ? 'border-blue-500 bg-blue-50' : missingContact ? 'border-amber-300 bg-amber-50/40' : 'border-gray-200 hover:border-gray-300 bg-white'}`}
              >
                <button
                  onClick={() => toggle(a.id)}
                  className="w-full flex items-start gap-3 px-4 py-3 text-left"
                >
                  <div className={`w-5 h-5 ${multi ? 'rounded' : 'rounded-full'} flex items-center justify-center flex-shrink-0 mt-0.5 ring-1 ring-inset ${active ? 'bg-blue-600 ring-blue-600' : 'bg-white ring-gray-300'}`}>
                    {active && <Check size={12} className="text-white" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="text-sm font-medium text-gray-900 truncate">{a.label || `${a.street} ${a.house_number || ''}`}</div>
                      {a.is_default_delivery && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">Default</span>}
                      {missingContact && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">Contact missing</span>}
                    </div>
                    <div className="text-xs text-gray-500">
                      {[a.street, a.house_number].filter(Boolean).join(' ')}{a.postal_code || a.city ? ', ' : ''}{[a.postal_code, a.city].filter(Boolean).join(' ')}{a.country ? `, ${a.country}` : ''}
                    </div>
                    {!missingContact && (
                      <div className="text-[11px] text-gray-500 mt-1">
                        <span className="text-gray-700">{a.contact_name}</span> · {a.contact_phone} · {a.contact_email}
                      </div>
                    )}
                  </div>
                </button>
                {missingContact && (
                  <div className="px-4 pb-2 -mt-1 flex items-center gap-2 text-[11px]">
                    <span className="text-amber-800">Add an on-site contact (name, phone, email) so the team can reach the recipient on delivery day.</span>
                    <button type="button" onClick={() => startEdit(a)} className="text-blue-600 font-medium hover:text-blue-700">Add now</button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {!adding ? (
        <button
          onClick={() => { setAdding(true); setEditingId(null); setNewAddr(emptyAddr); setSaveErr(null) }}
          className="w-full flex items-center justify-center gap-2 px-4 py-2 border border-dashed border-gray-300 rounded-lg text-sm text-gray-600 hover:border-blue-400 hover:text-blue-600 transition-colors"
        >
          <Plus size={14} />Add new address
        </button>
      ) : (
        <div className="border border-blue-200 bg-blue-50/30 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold text-gray-900">{editingId ? 'Edit address' : 'New address'}</div>
            <button onClick={() => { setAdding(false); setEditingId(null); setNewAddr(emptyAddr); setSaveErr(null) }} className="text-gray-400 hover:text-gray-600"><X size={14} /></button>
          </div>
          <input type="text" value={newAddr.label} onChange={(e) => setNewAddr({ ...newAddr, label: e.target.value })} placeholder="Label (e.g. HQ, Warehouse)" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          <div className="grid grid-cols-3 gap-2">
            <input type="text" value={newAddr.street} onChange={(e) => setNewAddr({ ...newAddr, street: e.target.value })} placeholder="Street *" className="col-span-2 px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
            <input type="text" value={newAddr.house_number} onChange={(e) => setNewAddr({ ...newAddr, house_number: e.target.value })} placeholder="Nr." className="px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input type="text" value={newAddr.postal_code} onChange={(e) => setNewAddr({ ...newAddr, postal_code: e.target.value })} placeholder="Postal code" className="px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
            <input type="text" value={newAddr.city} onChange={(e) => setNewAddr({ ...newAddr, city: e.target.value })} placeholder="City *" className="col-span-2 px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          </div>
          <input type="text" value={newAddr.country} onChange={(e) => setNewAddr({ ...newAddr, country: e.target.value })} placeholder="Country" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          <div className="pt-1 border-t border-blue-200">
            <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold py-1.5">On-site contact <span className="text-red-500">*</span></div>
            <input type="text" value={newAddr.contact_name} onChange={(e) => setNewAddr({ ...newAddr, contact_name: e.target.value })} placeholder="Contact name *" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
            <div className="grid grid-cols-2 gap-2 mt-2">
              <input type="tel" value={newAddr.contact_phone} onChange={(e) => setNewAddr({ ...newAddr, contact_phone: e.target.value })} placeholder="Contact phone *" className="px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
              <input type="email" value={newAddr.contact_email} onChange={(e) => setNewAddr({ ...newAddr, contact_email: e.target.value })} placeholder="Contact email *" className="px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
            </div>
            <p className="text-[10px] text-gray-500 mt-1">So the team can reach the recipient on delivery day.</p>
          </div>
          {saveErr && <div className="text-xs text-red-600 bg-red-50 rounded p-2">{saveErr}</div>}
          <PrimaryButton onClick={save} className="w-full justify-center"><Check size={14} />{editingId ? 'Save changes' : 'Save address'}</PrimaryButton>
        </div>
      )}
    </div>
  )
}

// --- TEAM PICKER ---
function TeamPicker({ company, contact, selectedIds, onChange }) {
  const [contacts, setContacts] = useState([])
  const [loading, setLoading] = useState(true)
  const [adding, setAdding] = useState(false)
  const [saveErr, setSaveErr] = useState(null)
  const [form, setForm] = useState({ first_name: '', last_name: '', email: '', phone: '', role: '' })

  const load = async () => {
    setLoading(true)
    const { data } = await supabase
      .from('contacts')
      .select('id, first_name, last_name, role, email, phone, profile_image_url')
      .eq('company_id', company.id)
      .order('last_name', { nullsFirst: false })
    setContacts(data ?? [])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.id])

  const toggle = (id) => {
    onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id])
  }

  const save = async () => {
    if (!form.first_name.trim() || !form.last_name.trim()) { setSaveErr('First and last name are required.'); return }
    setSaveErr(null)
    const { data, error } = await supabase.from('contacts').insert({
      company_id: company.id,
      first_name: form.first_name.trim(),
      last_name: form.last_name.trim(),
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      role: form.role.trim() || null,
      portal_active: true,
    }).select().single()
    if (error) { setSaveErr(error.message); return }
    // Fire invite email asynchronously — don't block the wizard if it fails.
    if (data?.id && data.email) {
      supabase.functions.invoke('portal-invite', { body: { contact_id: data.id } }).catch(() => {})
    }
    setAdding(false)
    setForm({ first_name: '', last_name: '', email: '', phone: '', role: '' })
    setContacts((arr) => [...arr, data])
    toggle(data.id)
  }

  return (
    <div className="space-y-2">
      {loading ? (
        <div className="text-sm text-gray-400 py-4 text-center">Loading team…</div>
      ) : contacts.length === 0 ? (
        <div className="text-sm text-gray-400 py-4 text-center border border-dashed border-gray-200 rounded-lg">
          No teammates yet. Add one below.
        </div>
      ) : (
        <div className="space-y-1.5">
          {contacts.map((c) => {
            const active = selectedIds.includes(c.id)
            const isMe = c.id === contact?.id
            const initials = [c.first_name, c.last_name].filter(Boolean).map((n) => n[0]).join('').toUpperCase()
            return (
              <button
                key={c.id}
                onClick={() => toggle(c.id)}
                disabled={isMe}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg border text-left transition-colors ${
                  active ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300 bg-white'
                } ${isMe ? 'opacity-80' : ''}`}
              >
                <div className={`w-5 h-5 rounded flex items-center justify-center flex-shrink-0 ring-1 ring-inset ${
                  active ? 'bg-blue-600 ring-blue-600' : 'bg-white ring-gray-300'
                }`}>
                  {active && <Check size={12} className="text-white" />}
                </div>
                <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-xs font-semibold text-gray-600 overflow-hidden flex-shrink-0">
                  {c.profile_image_url ? (
                    <img src={c.profile_image_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    initials || '?'
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="text-sm font-medium text-gray-900 truncate">{c.first_name} {c.last_name}</div>
                    {isMe && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">You (lead)</span>}
                  </div>
                  <div className="text-xs text-gray-500 truncate">{c.role}{c.role && c.email ? ' · ' : ''}{c.email}</div>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {!adding ? (
        <button
          onClick={() => setAdding(true)}
          className="w-full flex items-center justify-center gap-2 px-4 py-2 border border-dashed border-gray-300 rounded-lg text-sm text-gray-600 hover:border-blue-400 hover:text-blue-600 transition-colors"
        >
          <Plus size={14} />Add teammate
        </button>
      ) : (
        <div className="border border-blue-200 bg-blue-50/30 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold text-gray-900">New teammate</div>
            <button onClick={() => setAdding(false)} className="text-gray-400 hover:text-gray-600"><X size={14} /></button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input type="text" value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} placeholder="First name *" className="px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
            <input type="text" value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} placeholder="Last name *" className="px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          </div>
          <input type="text" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} placeholder="Role (e.g. Marketing Lead)" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="Email" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          <input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="Phone" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          <p className="text-xs text-gray-500">They'll be added as a contact. Portal access can be granted later by your account manager.</p>
          {saveErr && <div className="text-xs text-red-600 bg-red-50 rounded p-2">{saveErr}</div>}
          <PrimaryButton onClick={save} className="w-full justify-center"><Check size={14} />Save teammate</PrimaryButton>
        </div>
      )}
    </div>
  )
}

// --- RECIPIENT CONTACT PICKER ---
// Warehouse shipments need a recipient contact. Rather than retype someone the
// company already has on file, let them pick a saved contact (which fills the
// name/phone/email fields); the fields stay editable for anything missing or new.
function RecipientContactPicker({ company, selectedId, onPick }) {
  const [contacts, setContacts] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    supabase
      .from('contacts')
      .select('id, first_name, last_name, role, email, phone')
      .eq('company_id', company.id)
      .order('first_name', { nullsFirst: false })
      .then(({ data }) => { if (!cancelled) { setContacts(data ?? []); setLoading(false) } })
    return () => { cancelled = true }
  }, [company.id])

  if (loading) return <div className="text-xs text-gray-400 py-1">Loading contacts…</div>
  if (contacts.length === 0) return null

  return (
    <div>
      <label className="block text-[11px] font-medium text-gray-600 mb-1">Use a saved contact</label>
      <select
        value={selectedId || ''}
        onChange={(e) => onPick(contacts.find((c) => c.id === e.target.value) || null)}
        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        <option value="">Select a person…</option>
        {contacts.map((c) => {
          const nm = [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Unnamed contact'
          const missing = (!c.phone || !c.email) ? ' — needs phone/email' : ''
          return <option key={c.id} value={c.id}>{nm}{c.role ? ` · ${c.role}` : ''}{missing}</option>
        })}
      </select>
      <p className="text-[10px] text-gray-500 mt-1">Or fill in the details below.</p>
    </div>
  )
}

// --- MAIN WIZARD ---
function ReviewBlock({ title, onEdit, children }) {
  return (
    <section className="bg-white rounded-2xl border border-gray-200 p-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-500">{title}</p>
        {onEdit && <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"><Pencil size={12} />Edit</button>}
      </div>
      {children}
    </section>
  )
}

// startAt: step id to open on ('review' for a re-order, whose questions are already answered).
// persistDraft: false when another proposal is already in progress, so this session
// never autosaves over it (see DraftChoiceDialog).
export default function StartProposalWizard({ company, contact, onClose, onCreated, prefillItem, prefillItems, prefillForm, resumeDraft, startAt = null, persistDraft = true }) {
  // With a multi-item prefill (e.g. warehouse restock) the basics are pre-filled,
  // so land straight on the Items step: set quantities, see prices, add more.
  const [step, setStep] = useState(() => {
    if (resumeDraft) return draftStepIndex(resumeDraft)
    if (startAt && stepIndex(startAt) >= 0) return stepIndex(startAt)
    return prefillItems?.length ? stepIndex('items') : 0
  })
  const stepId = STEPS[step]?.id
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null) // { quoteSent: true } once a priced re-order's quote went out
  const [itemMode, setItemMode] = useState('catalogue')
  const [items, setItems] = useState(() => {
    if (resumeDraft?.items) return resumeDraft.items
    if (prefillItems?.length) return prefillItems
    if (!prefillItem) return []
    const item = prefillItem.catalogue_item
    return [{
      type: 'catalogue',
      catalogue_item_id: item.id,
      description: prefillItem.description_override || item.name,
      category: item.category,
      photo_url: prefillItem.photo_url || item.main_photo_url,
      quantity: prefillItem.quantity || item.moq_sales || 50,
      reference_url: prefillItem.design_context?.design_image || null,
      source_design_id: prefillItem.design_context?.design_id || null,
      notes: prefillItem.notes || null,
      tiers: prefillItem.tiers || [],
      _leadDays: itemLeadDays(item, prefillItem.shipping_method),
      colour_choice: prefillItem.colour_choice || null,
      size_breakdown: prefillItem.size_breakdown || null,
      shipping_method: prefillItem.shipping_method || null,
      customization_choice_ids: (prefillItem.customization_choices || []).map((c) => c.id),
      pantone_code: prefillItem.pantone_code || null,
      pantone_selected: !!prefillItem.pantone_selected,
      pantone_match_available: !!item.pantone_match,
      pantone_match_moq: item.pantone_match_moq || null,
      available_colours: prefillItem.available_colours || [],
      available_sizes: prefillItem.available_sizes || (item.size_variants && item.available_sizes ? item.available_sizes.split(/[,\n;]+/).map((s) => s.trim()).filter(Boolean) : []),
      available_customizations: prefillItem.available_customizations || [],
    }]
  })
  const [addressIds, setAddressIds] = useState(resumeDraft?.addressIds ?? [])
  const [addresses, setAddresses] = useState([]) // loaded here; AddressPicker keeps it fresh via onAddressesLoaded

  // Load addresses up front (a re-order opens on Check & send and never mounts the
  // Delivery step's picker) and preselect the address marked Default. It used to sit
  // unselected under a "Default" badge while the summary claimed "One address", so a
  // customer could send a proposal believing it went to their office when none was set.
  // Only a default the courier can use (name, phone and email) is preselected; one
  // without a contact would block Next, which an optional field must not do.
  const defaultPickedRef = useRef(!!resumeDraft)
  const initialShipmentType = useRef(resumeDraft?.form?.shipment_type ?? prefillForm?.shipment_type ?? 'one_address').current
  useEffect(() => {
    if (!company?.id) return
    let cancelled = false
    ;(async () => {
      const { data } = await supabase
        .from('addresses').select('*')
        .eq('company_id', company.id).is('archived_at', null)
        .order('is_default_delivery', { ascending: false })
      if (cancelled) return
      const rows = data ?? []
      setAddresses(rows)
      if (defaultPickedRef.current) return
      defaultPickedRef.current = true
      const def = rows.find((a) => a.is_default_delivery)
      if (initialShipmentType === 'one_address' && def && def.contact_name && def.contact_phone && def.contact_email) {
        setAddressIds((ids) => (ids.length ? ids : [def.id]))
      }
    })()
    return () => { cancelled = true }
  }, [company?.id])
  const [teamIds, setTeamIds] = useState(resumeDraft?.teamIds ?? (contact?.id ? [contact.id] : []))
  // Warehouse storage is a Partnership Plan feature — non-partners can flag interest
  // to their account manager right from here. null | 'sending' | 'sent' | 'error'.
  const [whInterest, setWhInterest] = useState(null)
  const [form, setForm] = useState(resumeDraft?.form ?? {
    name: prefillItem?.catalogue_item ? `${prefillItem.catalogue_item.name} project` : '',
    occasion: '',
    occasion_other: '',
    brief_notes: '',
    deadline_at: '',
    shipment_type: 'one_address',
    delivery_notes: '',
    // Warehouse-shipment recipient contact (proposals.recipient_contact_*)
    recipient_contact_id: '', // local-only: which saved contact is selected (not persisted)
    recipient_contact_name: '',
    recipient_contact_phone: '',
    recipient_contact_email: '',
    ...(prefillForm || {}),
  })

  // Editing a recipient field by hand detaches it from the saved contact.
  const editRecipient = (k, v) => setForm((f) => ({ ...f, [k]: v, recipient_contact_id: '' }))

  const requestWarehousePlan = async () => {
    setWhInterest('sending')
    try { await requestPlanInterest({ feature: 'Warehouse storage' }); setWhInterest('sent') }
    catch { setWhInterest('error') }
  }

  // Loyalty / merch credit the customer can apply to this proposal. We only
  // record the *requested* amount on the proposal (portal can't spend the
  // ledger); the team applies it when they build the quote.
  const [merchBalance, setMerchBalance] = useState(0)
  const [merchCreditApplied, setMerchCreditApplied] = useState(resumeDraft?.merchCreditApplied ?? 0)
  useEffect(() => {
    if (!company?.id) return
    let cancelled = false
    fetchMerchCreditBalance(company.id).then((b) => { if (!cancelled) setMerchBalance(b) })
    return () => { cancelled = true }
  }, [company?.id])

  // Persist to localStorage on every meaningful change so the floating
  // "Proposal in progress" widget can resume from where the customer left off.
  const submittingRef = useRef(false)
  submittingRef.current = submitting
  useEffect(() => {
    if (!company?.id || submittingRef.current || !persistDraft) return
    const snapshot = { step, stepId, form, items, addressIds, teamIds, merchCreditApplied }
    if (isDraftMeaningful(snapshot)) {
      saveProposalDraft(company.id, snapshot)
    }
  }, [company?.id, step, stepId, form, items, addressIds, teamIds, merchCreditApplied, persistDraft])

  // The proposal name follows the occasion ("Employee gift · December 2026") until the
  // customer types their own: inventing a title was busywork that blocked step 1.
  const nameTouchedRef = useRef(!!(resumeDraft?.form?.name?.trim() || prefillForm?.name || prefillItem))
  const autoName = (occasion, other) => {
    const label = occasion === 'Other' ? (other || '').trim() : occasion
    if (!label) return ''
    return `${label} · ${new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`
  }
  // Show every missing field on step 1 at once, after the customer tries to continue,
  // instead of revealing them one by one behind a greyed-out Next.
  const [showBasicsErrors, setShowBasicsErrors] = useState(false)

  const update = (k, v) => {
    if (k === 'name') nameTouchedRef.current = true
    setForm((f) => {
      const next = { ...f, [k]: v }
      if ((k === 'occasion' || k === 'occasion_other') && !nameTouchedRef.current) {
        next.name = autoName(next.occasion, next.occasion_other)
      }
      return next
    })
    if (k === 'shipment_type') setAddressIds([])
  }

  const addFromCatalogue = async (item, tiers) => {
    // Fetch colour + customization options so the wizard cart can offer the choices
    const [csRes, czRes] = await Promise.all([
      supabase.from('catalogue_colour_options').select('id, colour_name, hex_code').eq('catalogue_item_id', item.id).eq('active', true).order('colour_name'),
      supabase.from('catalogue_customizations').select('id, name, description, surcharge_cents, setup_fee_cents, is_default, sort_order').eq('catalogue_item_id', item.id).order('sort_order'),
    ])
    const colours = csRes.data ?? []
    const customizations = czRes.data ?? []
    const defaultCustIds = customizations.filter((c) => c.is_default).map((c) => c.id)
    const sizesParsed = item.size_variants && item.available_sizes
      ? item.available_sizes.split(/[,\n;]+/).map((s) => s.trim()).filter(Boolean) : []
    setItems((arr) => [
      ...arr,
      {
        type: 'catalogue',
        catalogue_item_id: item.id,
        description: item.name,
        category: item.category,
        photo_url: item.main_photo_url,
        quantity: item.moq_sales || 50,
        reference_url: null,
        notes: null,
        tiers,
        // lead time for the rolling ETA (production + shipping)
        _leadDays: itemLeadDays(item),
        // catalogue options (for inline picker)
        available_colours: colours,
        available_sizes: sizesParsed,
        available_customizations: customizations,
        pantone_match_available: !!item.pantone_match,
        pantone_match_moq: item.pantone_match_moq || null,
        // chosen values
        colour_choice: colours[0]?.colour_name || null,
        size_breakdown: null,
        pantone_code: null,
        customization_choice_ids: defaultCustIds,
      },
    ])
  }

  // My-catalogue re-order: drop the saved product straight into the cart with the
  // customer's own price bands, MOQ and the size/variant split it has. Catalogue-
  // backed rows keep volume pricing (company bands win over global ones); custom
  // rows are priced from their bands too, or TBD when the team hasn't set any.
  const addFromMyCatalogue = async (mi) => {
    const optionKeys = mi._available_sizes?.length ? mi._available_sizes : (mi._variants || []).map((v) => v.label)
    const optionLabel = mi._available_sizes?.length ? 'size' : 'variant'
    const common = {
      company_catalogue_id: mi._cc_id || null,
      description: mi._design_title || mi.name,
      moq: mi.moq || null,
      photo_url: mi._design_image || mi.main_photo_url || null,
      reference_url: mi._design_image || null,
      source_design_id: mi._design_id || null,
      notes: reorderNote(mi),
    }
    if (mi._custom) {
      setItems((arr) => [...arr, {
        type: 'custom',
        ...common,
        quantity: optionKeys.length ? null : (mi.moq || 50),
        size_breakdown: null,
        unit_price_cents: null,
        tiers: mi._cc_tiers || [],
        available_sizes: optionKeys,
        _options_label: optionLabel,
      }])
      return
    }
    let tiers = mi._cc_tiers || []
    if (!tiers.length) {
      const { data } = await supabase.from('catalogue_pricing_tiers').select('*').eq('catalogue_item_id', mi.id).order('qty_from')
      tiers = teamGridTiers(data)
    }
    const locked = mi._locked_spec || null
    setItems((arr) => [...arr, {
      type: 'catalogue',
      catalogue_item_id: mi.id,
      ...common,
      category: mi.category,
      quantity: mi.moq || mi.moq_sales || 50,
      tiers,
      _leadDays: itemLeadDays(mi),
      colour_choice: locked?.colour_choice || null,
      size_breakdown: locked?.size_breakdown || null,
      pantone_code: locked?.pantone_code || null,
      pantone_selected: !!locked?.pantone_code,
      // Locked re-order — no option pickers in the cart beyond the product's own split.
      available_colours: [],
      available_sizes: optionKeys,
      _options_label: optionLabel,
      available_customizations: [],
      customization_choice_ids: (locked?.customization_choices || []).map((c) => c.id).filter(Boolean),
    }])
  }

  const addCustom = (item) => setItems((arr) => [...arr, item])
  const updateItem = (idx, patch) => setItems((arr) => arr.map((it, i) => i === idx ? { ...it, ...patch } : it))
  const removeItem = (idx) => setItems((arr) => arr.filter((_, i) => i !== idx))

  const totalCents = useMemo(() => {
    let total = 0
    let hasTBD = false
    for (const it of items) {
      const base = it.tiers?.length ? getTierPrice(it.tiers, it.quantity) : null
      const selected = (it.available_customizations || []).filter((c) => (it.customization_choice_ids || []).includes(c.id))
      const surcharge = selected.reduce((s, c) => s + (c.surcharge_cents || 0), 0)
      const setupFee = selected.reduce((s, c) => s + (c.setup_fee_cents || 0), 0)
      if (base != null && it.quantity) total += (base + surcharge) * it.quantity + setupFee
      else hasTBD = true
    }
    return { total, hasTBD }
  }, [items])

  // Loyalty/merch credit folds into the estimate; capped at the balance and the
  // known (non-TBD) order value, mirroring the team app.
  const maxCredit = Math.max(0, Math.min(merchBalance, totalCents.total))
  const creditApplied = Math.max(0, Math.min(merchCreditApplied, maxCredit))
  const estimateAfterCredit = Math.max(0, totalCents.total - creditApplied)
  // Flat delivery fee the team agreed with this account, and VAT on top, so the
  // estimate matches the quote the customer is about to see.
  const deliveryFee = company?.flat_delivery_fee_cents || 0
  const estimateNet = items.length > 0 ? estimateAfterCredit + deliveryFee : 0
  const estimateVat = Math.round(estimateNet * VAT_RATE)
  const estimateTotal = estimateNet + estimateVat

  // Rolling order ETA — the order is gated by the slowest item.
  const orderEta = useMemo(() => {
    const days = orderLeadDays(items)
    if (days == null) return null
    return { days, date: rollingEtaDate(days) }
  }, [items])

  const needsAddress = form.shipment_type === 'one_address' || form.shipment_type === 'multiple'
  const partner = hasPartnerPlan(company)

  // True when every selected delivery address has on-site contact info
  const selectedAddrsHaveContact = () => {
    if (addressIds.length === 0) return false
    const byId = Object.fromEntries((addresses || []).map((a) => [a.id, a]))
    return addressIds.every((id) => {
      const a = byId[id]
      return !!(a && a.contact_name && a.contact_phone && a.contact_email)
    })
  }
  // The chosen address(es) by name, for the summary and Check & send, instead of
  // "1 address" — so the customer can see where it is actually going.
  const addressSummary = (() => {
    if (!addressIds.length) return null
    const byId = Object.fromEntries((addresses || []).map((a) => [a.id, a]))
    const names = addressIds.map((id) => byId[id]).filter(Boolean)
      .map((a) => [a.label || [a.street, a.house_number].filter(Boolean).join(' '), a.city].filter(Boolean).join(', '))
    if (!names.length) return `${addressIds.length} address${addressIds.length === 1 ? '' : 'es'}`
    return names.length === 1 ? names[0] : `${names[0]} + ${names.length - 1} more`
  })()

  // Every item needs a quantity before we can price / move on — except the
  // "let our team suggest ideas" line, which is intentionally open-ended.
  const allItemsHaveQty = items.length > 0 && items.every((it) => it.is_suggestion || ((it.quantity ?? 0) > 0 && !(it.moq && (it.quantity ?? 0) < it.moq)))

  const hasSuggestion = items.some((it) => it.is_suggestion)
  const toggleSuggestion = () => setItems((arr) =>
    arr.some((it) => it.is_suggestion)
      ? arr.filter((it) => !it.is_suggestion)
      : [...arr, {
          type: 'custom',
          is_suggestion: true,
          description: 'Let our team suggest products & ideas',
          quantity: null,
          unit_price_cents: null,
          reference_url: null,
          notes: null,
          photo_url: null,
        }]
  )

  const canAdvance = () => {
    if (stepId === 'basics') return !!form.name.trim() && !!form.occasion && (form.occasion !== 'Other' || form.occasion_other.trim()) && !!form.brief_notes.trim()
    // Items are optional — a customer may not know yet, or want us to suggest
    // things. If they do add items, each still needs a quantity to be priceable.
    if (stepId === 'items') return items.length === 0 || allItemsHaveQty
    if (stepId === 'delivery') {
      if (!form.shipment_type) return false
      // Warehouse storage is a Partnership Plan feature.
      if (form.shipment_type === 'warehouse') return partner
      // Delivery address is optional (they may not know it yet). But when an
      // address IS selected, it must carry an on-site contact.
      if (form.shipment_type === 'one_address' || form.shipment_type === 'multiple') {
        return addressIds.length === 0 || selectedAddrsHaveContact()
      }
      return true
    }
    return true
  }

  const basicsMissing = {
    name: !form.name.trim(),
    occasion: !form.occasion || (form.occasion === 'Other' && !form.occasion_other.trim()),
    brief: !form.brief_notes.trim(),
  }
  const basicsComplete = !basicsMissing.name && !basicsMissing.occasion && !basicsMissing.brief
  // Mark every missing field and put the cursor in the first one.
  const flagBasics = () => {
    setShowBasicsErrors(true)
    setTimeout(() => {
      const first = basicsMissing.name ? 'pw-name' : basicsMissing.occasion ? 'pw-occasion' : 'pw-brief'
      const el = document.getElementById(first)
      el?.focus?.()
      el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    }, 0)
  }

  const submit = async () => {
    // A proposal opened straight on Check & send (a re-order, or one added to a draft)
    // never passed step 1: make sure the basics are there before sending.
    if (!basicsComplete) { setStep(stepIndex('basics')); flagBasics(); return }
    setSubmitting(true)
    setError(null)
    const occasion = form.occasion === 'Other' ? form.occasion_other.trim() : form.occasion
    const totalQty = items.reduce((sum, it) => sum + (it.quantity || 0), 0)

    const proposalPatch = {
      company_id: company.id,
      name: form.name.trim(),
      status: 'inquiry_received',
      type: 'new_biz',
      occasion,
      quantity_est: totalQty || null,
      deadline_at: form.deadline_at || null,
      // A date the customer typed here is a commitment we're being asked to meet,
      // not the app's ASAP estimate. Without this flag conversion to a project
      // throws it away and re-derives a date from product lead times.
      deadline_is_fixed: !!form.deadline_at,
      brief_notes: form.brief_notes.trim(),
      shipment_type: form.shipment_type,
      delivery_notes: form.delivery_notes.trim() || null,
      created_by_client: true,
      // Assign to the company's account manager so it lands in their pipeline in
      // the team app instead of a general/unowned queue. Null if none yet.
      owner_user_id: company.am_user_id || null,
      // Loyalty/merch credit the customer asked to apply — the team seeds the
      // quote's credit from this (spending happens at quote time).
      requested_merch_credit_cents: creditApplied > 0 ? creditApplied : null,
    }
    if (form.shipment_type === 'one_address' && addressIds[0]) {
      proposalPatch.delivery_address_id = addressIds[0]
    } else if (form.shipment_type === 'multiple' && addressIds.length > 0) {
      proposalPatch.delivery_address_ids = addressIds
    } else if (form.shipment_type === 'warehouse') {
      // Warehouse case has no customer address — capture the recipient contact
      // on the proposal so the team has it when stock ships out later.
      proposalPatch.recipient_contact_name = form.recipient_contact_name.trim() || null
      proposalPatch.recipient_contact_phone = form.recipient_contact_phone.trim() || null
      proposalPatch.recipient_contact_email = form.recipient_contact_email.trim() || null
    }

    let { data: proposal, error: propErr } = await supabase.from('proposals').insert(proposalPatch).select('id').single()
    // If assigning the account manager was rejected (e.g. RLS restricts writing
    // owner_user_id from the portal), retry without it so proposal creation never
    // breaks. A DB trigger from companies.am_user_id is the robust fix.
    if (propErr && proposalPatch.owner_user_id) {
      const { owner_user_id, ...withoutOwner } = proposalPatch
      ;({ data: proposal, error: propErr } = await supabase.from('proposals').insert(withoutOwner).select('id').single())
    }
    if (propErr) { setSubmitting(false); setError(propErr.message); return }

    // Items (trigger handles design_task spawning)
    if (items.length > 0) {
      const rows = items.map((it) => {
        const choices = (it.available_customizations || [])
          .filter((c) => (it.customization_choice_ids || []).includes(c.id))
          .map((c) => ({ id: c.id, name: c.name, surcharge_cents: c.surcharge_cents || 0, setup_fee_cents: c.setup_fee_cents || 0 }))
        return {
          proposal_id: proposal.id,
          company_id: company.id,
          catalogue_item_id: it.catalogue_item_id || null,
          company_catalogue_id: it.company_catalogue_id || null,
          description: it.description,
          quantity: it.quantity || null,
          reference_url: it.reference_url,
          notes: it.notes,
          colour_choice: it.colour_choice || null,
          size_choice: it.size_choice || null,
          shipping_method: it.shipping_method || null,
          customization_choices: choices.length ? choices : null,
          customization_id: choices[0]?.id || null,
          customization_name: choices.length ? choices.map((c) => c.name).join(', ') : null,
          customization_surcharge_cents: choices.length ? choices.reduce((s, c) => s + (c.surcharge_cents || 0), 0) : null,
          size_breakdown: it.size_breakdown || null,
          pantone_code: it.pantone_code?.trim() || null,
          source_design_id: it.source_design_id || null,
          requested_by_contact_id: contact.id,
        }
      })
      const { error: itemsErr } = await supabase.from('proposal_requested_items').insert(rows)
      if (itemsErr) { setSubmitting(false); setError(itemsErr.message); return }
    }

    // Team
    if (teamIds.length > 0) {
      const pcRows = teamIds.map((cid) => ({
        proposal_id: proposal.id,
        contact_id: cid,
        company_id: company.id,
        role: cid === contact.id ? 'lead' : 'collaborator',
        added_by_contact_id: contact.id,
      }))
      const { error: pcErr } = await supabase.from('proposal_contacts').insert(pcRows)
      if (pcErr) { setSubmitting(false); setError(pcErr.message); return }
    }

    // A pure My-Catalogue re-order is priced from the saved bands, so its quote can go
    // out right away: the routine flips it to "sent" (which emails the customer) only
    // when every line carries a price; otherwise it stays a draft for the team.
    let quoteSent = false
    const pureReorder = items.length > 0 && items.every((it) => it.company_catalogue_id)
    if (pureReorder) {
      const { data: sendRes, error: sendErr } = await supabase.rpc('send_customer_quote', { p_proposal_id: proposal.id })
      if (sendErr) console.warn('send_customer_quote failed:', sendErr.message)
      quoteSent = !!sendRes?.sent
    }

    // Submitted — wipe the in-progress draft
    // A separate proposal sent while another was in progress leaves that one saved.
    if (persistDraft) clearProposalDraft(company.id)
    setSubmitting(false)
    if (quoteSent) { setDone({ quoteSent: true }); return }
    onCreated?.()
    onClose()
  }

  if (done?.quoteSent) {
    const finish = () => { onCreated?.({ quoteSent: true }); onClose() }
    return (
      <div translate="no" className="notranslate fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={finish}>
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 text-center space-y-3" onClick={(e) => e.stopPropagation()}>
          <div className="mx-auto w-12 h-12 rounded-full bg-emerald-500 text-white flex items-center justify-center"><Check size={24} /></div>
          <h2 className="text-lg font-semibold text-gray-900">Your quote is ready</h2>
          <p className="text-sm text-gray-600">
            We priced your re-order from your saved prices{deliveryFee > 0 ? ` and added ${formatCentsExact(deliveryFee)} delivery` : ''}.
            Review and accept it under Quotes — production starts once it's accepted and invoiced.
          </p>
          <PrimaryButton onClick={finish} className="w-full justify-center">View quote</PrimaryButton>
        </div>
      </div>
    )
  }

  const occasionLabel = form.occasion === 'Other' ? (form.occasion_other || 'Other') : form.occasion
  const deadlineBeforeEta = !!(form.deadline_at && orderEta && orderEta.date && new Date(`${form.deadline_at}T23:59:59`) < orderEta.date)
  const blockedReason = (() => {
    // Step 1 marks its missing fields in place once the customer presses Next.
    if (stepId === 'basics') return showBasicsErrors ? 'Fill in the fields marked in red.' : null
    if (stepId === 'items' && items.length && !allItemsHaveQty) return 'Enter a quantity (at least the minimum) for every product.'
    if (stepId === 'delivery') {
      if (form.shipment_type === 'warehouse' && !partner) return 'Warehouse storage is part of a Partnership Plan.'
      if (needsAddress && addressIds.length > 0 && !selectedAddrsHaveContact()) return 'Add an on-site contact to the address.'
    }
    return null
  })()
  const priced = items.length > 0 && !totalCents.hasTBD
  const summary = (
    <div className="p-5 space-y-5">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-600">Your request</p>
        <p className="text-[17px] font-semibold text-gray-900 mt-1 break-words">{form.name.trim() || 'New proposal'}</p>
        <p className="text-sm text-gray-500">{[occasionLabel, form.deadline_at ? `needed by ${formatEtaDate(new Date(`${form.deadline_at}T00:00:00`))}` : null].filter(Boolean).join(' · ') || 'Occasion and deadline follow'}</p>
      </div>
      <div>
        <p className="text-xs font-semibold text-gray-700 mb-2">Products{items.length ? ` · ${items.length}` : ''}</p>
        {items.length === 0 ? (
          <p className="text-sm text-gray-400">None yet. You can also let our team suggest products.</p>
        ) : (
          <ul className="space-y-2">
            {items.map((it, i) => (
              <li key={i} className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-lg bg-gray-50 overflow-hidden flex items-center justify-center shrink-0">
                  {it.photo_url ? <img src={it.photo_url} alt="" className="w-full h-full object-cover" /> : it.is_suggestion ? <Sparkles size={14} className="text-blue-500" /> : <Package size={14} className="text-gray-300" />}
                </span>
                <span className="min-w-0 flex-1 text-sm text-gray-800 truncate">{it.is_suggestion ? 'Ideas from our team' : it.description}</span>
                <span className="text-xs text-gray-500 tabular-nums shrink-0">{it.quantity ? `${it.quantity} pcs` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {items.length > 0 && (
        <div className="rounded-xl bg-gray-50 p-3.5">
          <p className="text-xs text-gray-500">{priced ? 'Estimated total incl. VAT' : 'Estimate'}</p>
          <p className="text-xl font-semibold text-gray-900 tabular-nums">{totalCents.total > 0 ? formatCentsExact(estimateTotal) : 'Follows in your quote'}</p>
          {totalCents.hasTBD && totalCents.total > 0 && <p className="text-[11px] text-gray-500">Plus products our team prices for you.</p>}
          {orderEta && (
            <p className={`text-xs mt-2 inline-flex items-center gap-1 ${deadlineBeforeEta ? 'text-amber-700' : 'text-emerald-700'}`}>
              <CalendarIcon size={12} />Delivery around {formatEtaDate(orderEta.date)}
            </p>
          )}
        </div>
      )}
      {step >= stepIndex('delivery') && (
        <div className="text-sm">
          <p className="text-xs font-semibold text-gray-700 mb-1">Delivery</p>
          <p className="text-gray-800">{SHIPMENT_TYPES.find((x) => x.value === form.shipment_type)?.label}</p>
          {needsAddress && <p className="text-gray-600">{addressSummary || 'No address yet: we ask you before shipping'}</p>}
        </div>
      )}
      {merchBalance > 0 && stepId !== 'review' && (
        <p className="text-xs text-emerald-700 inline-flex items-center gap-1"><Gift size={12} />{formatCents(merchBalance)} credit available. Apply it at Review.</p>
      )}
    </div>
  )

  return (
    <WizardShell
      eyebrow="New proposal"
      icon={Sparkles}
      steps={STEPS}
      step={step}
      onStep={setStep}
      onClose={onClose}
      onBack={step === 0 ? onClose : () => setStep(step - 1)}
      onNext={step < STEPS.length - 1 ? () => setStep(step + 1) : submit}
      nextLabel={step < STEPS.length - 1 ? 'Next' : submitting ? 'Sending…' : 'Send proposal'}
      canNext={step < STEPS.length - 1 ? canAdvance() : !submitting}
      blockedReason={blockedReason}
      onBlockedNext={stepId === 'basics' ? flagBasics : null}
      busy={submitting}
      aside={summary}
      footerLeft={(
        <span className="text-sm text-gray-500">
          <span className="lg:hidden">{items.length ? `${items.length} product${items.length === 1 ? '' : 's'}${totalCents.total > 0 ? ` · ${formatCentsExact(estimateTotal)}` : ''}` : ''}</span>
          {!persistDraft && <span className="block text-xs">Not saved as a draft: your other proposal in progress stays saved.</span>}
        </span>
      )}
    >
        <div>
          {stepId === 'basics' && (
            <div className="space-y-5 max-w-2xl">
              <div>
                <label htmlFor="pw-name" className="block text-sm font-semibold text-gray-900 mb-1.5">Name of your proposal</label>
                <input
                  id="pw-name"
                  type="text"
                  value={form.name}
                  onChange={(e) => update('name', e.target.value)}
                  placeholder="Fills in from the occasion. For example: Onboarding kit Q1"
                  aria-invalid={showBasicsErrors && basicsMissing.name ? true : undefined}
                  className={`w-full h-11 px-3.5 border rounded-xl bg-white text-[15px] focus:outline-none focus:ring-2 focus:ring-blue-500 ${showBasicsErrors && basicsMissing.name ? 'border-red-400' : 'border-gray-200'}`}
                />
                {showBasicsErrors && basicsMissing.name && <p className="mt-1.5 text-xs font-medium text-red-600" role="alert">Give your proposal a name.</p>}
              </div>
              <div>
                <p className="block text-sm font-semibold text-gray-900 mb-1.5">What is the occasion?</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {OCCASIONS.map((o, oi) => {
                    const Icon = OCCASION_ICON[o] || MoreHorizontal
                    const on = form.occasion === o
                    return (
                      <button
                        key={o}
                        id={oi === 0 ? 'pw-occasion' : undefined}
                        type="button"
                        onClick={() => update('occasion', o)}
                        aria-pressed={on}
                        className={`flex items-center gap-2.5 h-12 px-3 rounded-xl border text-left text-sm transition-colors bg-white ${on ? 'border-blue-600 ring-1 ring-blue-600 text-blue-700 font-semibold' : 'border-gray-200 hover:border-gray-300 text-gray-800'}`}
                      >
                        <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${on ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'}`}><Icon size={15} /></span>
                        {o}
                      </button>
                    )
                  })}
                </div>
                {showBasicsErrors && basicsMissing.occasion && <p className="mt-1.5 text-xs font-medium text-red-600" role="alert">{form.occasion === 'Other' ? 'Tell us the occasion.' : 'Choose the occasion.'}</p>}
                {form.occasion === 'Other' && (
                  <input
                    type="text"
                    value={form.occasion_other}
                    onChange={(e) => update('occasion_other', e.target.value)}
                    placeholder="What is the occasion?"
                    autoFocus
                    className="w-full mt-2 h-11 px-3.5 border border-gray-200 rounded-xl bg-white text-[15px] focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                )}
              </div>
              <div>
                <label htmlFor="pw-brief" className="block text-sm font-semibold text-gray-900 mb-1.5">Your brief</label>
                <textarea
                  id="pw-brief"
                  value={form.brief_notes}
                  onChange={(e) => update('brief_notes', e.target.value)}
                  rows={5}
                  placeholder="Who is it for, the feeling you want, must-haves, examples you like. A few lines is enough."
                  aria-invalid={showBasicsErrors && basicsMissing.brief ? true : undefined}
                  className={`w-full px-3.5 py-3 border rounded-xl bg-white text-[15px] focus:outline-none focus:ring-2 focus:ring-blue-500 ${showBasicsErrors && basicsMissing.brief ? 'border-red-400' : 'border-gray-200'}`}
                />
                {showBasicsErrors && basicsMissing.brief && <p className="mt-1.5 text-xs font-medium text-red-600" role="alert">Write a short brief. A few lines is enough.</p>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {BRIEF_STARTERS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => update('brief_notes', `${form.brief_notes.trim() ? `${form.brief_notes.replace(/\s+$/, '')}\n` : ''}${q} `)}
                      className="h-8 px-3 rounded-full border border-gray-200 bg-white text-xs text-gray-700 hover:border-blue-300 hover:text-blue-700"
                    >
                      + {q}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label htmlFor="pw-deadline" className="block text-sm font-semibold text-gray-900 mb-1.5">
                  When must it be with you? <span className="font-normal text-gray-400">(optional)</span>
                </label>
                <input
                  id="pw-deadline"
                  type="date"
                  value={form.deadline_at}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => update('deadline_at', e.target.value)}
                  className="w-full sm:w-64 h-11 px-3.5 border border-gray-200 rounded-xl bg-white text-[15px] focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-xs text-gray-500 mt-1.5">The date the merch must arrive, not the date of the event. We plan production back from it.</p>
              </div>
            </div>
          )}

          {stepId === 'items' && (
            <div className="space-y-4">
              {/* Let our team come up with ideas — selectable, becomes a quote line (price TBD) */}
              <button
                type="button"
                onClick={toggleSuggestion}
                className={`w-full flex items-center gap-3 p-3 rounded-xl border-2 text-left transition-colors ${
                  hasSuggestion ? 'border-emerald-500 bg-emerald-50' : 'border-dashed border-blue-300 bg-blue-50/40 hover:bg-blue-50'
                }`}
              >
                <div className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${hasSuggestion ? 'bg-emerald-500 text-white' : 'bg-blue-600 text-white'}`}>
                  {hasSuggestion ? <Check size={16} /> : <Sparkles size={16} />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-gray-900">Not sure what you need? Let our team come up with ideas</div>
                  <div className="text-xs text-gray-600">
                    {hasSuggestion
                      ? "Added to your request — we'll propose products for your brief and quote them."
                      : "We'll suggest products tailored to your brief and quote them — no need to pick anything now."}
                  </div>
                </div>
                <span className={`text-xs font-semibold whitespace-nowrap ${hasSuggestion ? 'text-emerald-700' : 'text-blue-700'}`}>
                  {hasSuggestion ? 'Selected' : 'Select'}
                </span>
              </button>

              <div className="flex gap-1 bg-gray-100 rounded-lg p-1 w-fit">
                {[
                  { id: 'catalogue', label: 'Catalogue' },
                  { id: 'mine', label: 'My catalogue', icon: Star },
                  { id: 'custom', label: 'Custom' },
                ].map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    onClick={() => setItemMode(id)}
                    className={`px-3 py-1.5 text-sm font-medium rounded-md inline-flex items-center gap-1.5 ${
                      itemMode === id ? 'bg-white shadow-sm text-gray-900' : 'text-gray-600'
                    }`}
                  >
                    {Icon && <Icon size={12} />}{label}
                  </button>
                ))}
              </div>
              {itemMode === 'catalogue' && <CataloguePicker mode="all" company={company} onPick={addFromCatalogue} />}
              {itemMode === 'mine' && <MyCataloguePicker company={company} onPick={addFromMyCatalogue} />}
              {itemMode === 'custom' && <CustomItemForm company={company} onAdd={addCustom} />}
              <div className="pt-2">
                <div className="text-xs font-semibold text-gray-600 mb-2">
                  Cart {items.length > 0 && `· ${items.length} ${items.length === 1 ? 'item' : 'items'}`}
                </div>
                <Cart items={items} onUpdate={updateItem} onRemove={removeItem} />
                {items.length > 0 && !allItemsHaveQty && (
                  <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 mt-2 inline-flex items-center gap-1.5">
                    <Package size={12} />Enter a quantity (at least the minimum) for every item to continue.
                  </div>
                )}
                {items.length > 0 && (
                  <EstimateBreakdown itemsTotal={totalCents.total} hasTBD={totalCents.hasTBD} credit={creditApplied} deliveryFee={deliveryFee} vat={estimateVat} total={estimateTotal} />
                )}
              </div>
              {deadlineBeforeEta && (
                <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
                  <p className="text-sm text-amber-900">Your deadline is before the estimated delivery. Send the proposal anyway: your account manager looks for faster products or production.</p>
                </div>
              )}
              {orderEta && (
                <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                  <div className="w-9 h-9 rounded-full bg-emerald-500 text-white flex items-center justify-center flex-shrink-0">
                    <CalendarIcon size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-emerald-900">
                      Estimated delivery ~{orderEta.days} days · {formatEtaDate(orderEta.date)}
                    </div>
                    <div className="text-[11px] text-emerald-700/80">
                      Based on the slowest item. This estimate rolls forward until your quote is accepted, then it's locked.
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {stepId === 'delivery' && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">How should we ship?</label>
                <div className="space-y-2">
                  {SHIPMENT_TYPES.map((s) => {
                    const locked = s.value === 'warehouse' && !partner
                    return (
                      <button
                        key={s.value}
                        type="button"
                        disabled={locked}
                        onClick={() => { if (!locked) update('shipment_type', s.value) }}
                        className={`w-full px-4 py-3 border rounded-lg text-left transition-colors ${
                          locked
                            ? 'border-gray-200 bg-gray-50 cursor-not-allowed'
                            : form.shipment_type === s.value ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
                        }`}
                      >
                        <div className="text-sm font-medium text-gray-900 flex items-center gap-1.5">
                          {locked && <Lock size={12} className="text-gray-400" />}
                          {s.label}
                          {locked && (
                            <span className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[10px] font-semibold">
                              <Sparkles size={9} />Partnership Plan required
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-gray-500">{s.hint}</div>
                      </button>
                    )
                  })}
                </div>
                {!partner && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3 py-2">
                    <p className="text-[11px] text-blue-800">
                      Store stock with us and ship on demand — available on a Custom95 Partnership Plan.
                    </p>
                    {whInterest === 'sent' ? (
                      <span className="text-[11px] font-medium text-green-700 inline-flex items-center gap-1 whitespace-nowrap"><Check size={12} />We'll be in touch</span>
                    ) : (
                      <button
                        type="button"
                        onClick={requestWarehousePlan}
                        disabled={whInterest === 'sending'}
                        className="text-[11px] font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap disabled:opacity-60"
                      >
                        {whInterest === 'sending' ? 'Sending…' : 'Notify my account manager'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {needsAddress && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-1">
                    <MapPin size={14} />
                    {form.shipment_type === 'one_address' ? 'Select delivery address' : 'Select delivery addresses'}
                    <span className="text-xs font-normal text-gray-400 ml-1">(optional)</span>
                  </label>
                  <p className="text-xs text-gray-500 mb-2">
                    Don't know the address yet? You can leave this — we'll confirm it with you before shipping.
                  </p>
                  <AddressPicker
                    company={company}
                    multi={form.shipment_type === 'multiple'}
                    selectedIds={addressIds}
                    onChange={setAddressIds}
                    onAddressesLoaded={setAddresses}
                  />
                  {addressIds.length > 0 && !selectedAddrsHaveContact() && (
                    <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 mt-2 inline-flex items-center gap-1.5">
                      <Users size={12} />Add an on-site contact (name, phone, email) on every selected address to continue.
                    </div>
                  )}
                </div>
              )}

              {form.shipment_type === 'warehouse' && (
                <div className="border border-blue-200 bg-blue-50/40 rounded-lg p-3 space-y-2">
                  <div className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
                    <Users size={14} className="text-blue-600" />Recipient contact <span className="text-xs font-normal text-gray-400">(optional)</span>
                  </div>
                  <p className="text-[11px] text-gray-600">
                    Stock will land at our warehouse. If you know who it later ships to, add them here — otherwise you can leave it and we'll sort it out at fulfilment time.
                  </p>
                  <RecipientContactPicker
                    company={company}
                    selectedId={form.recipient_contact_id}
                    onPick={(c) => {
                      if (!c) { update('recipient_contact_id', ''); return }
                      setForm((f) => ({
                        ...f,
                        recipient_contact_id: c.id,
                        recipient_contact_name: [c.first_name, c.last_name].filter(Boolean).join(' ') || f.recipient_contact_name,
                        recipient_contact_phone: c.phone || '',
                        recipient_contact_email: c.email || '',
                      }))
                    }}
                  />
                  <input
                    type="text"
                    value={form.recipient_contact_name}
                    onChange={(e) => editRecipient('recipient_contact_name', e.target.value)}
                    placeholder="Contact name"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="tel"
                      value={form.recipient_contact_phone}
                      onChange={(e) => editRecipient('recipient_contact_phone', e.target.value)}
                      placeholder="Phone"
                      className="px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                    />
                    <input
                      type="email"
                      value={form.recipient_contact_email}
                      onChange={(e) => editRecipient('recipient_contact_email', e.target.value)}
                      placeholder="Email"
                      className="px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Delivery notes <span className="text-xs font-normal text-gray-400">(optional)</span></label>
                <textarea
                  value={form.delivery_notes}
                  onChange={(e) => update('delivery_notes', e.target.value)}
                  rows={3}
                  placeholder="Specific delivery instructions, split-shipments, etc."
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          )}

          {stepId === 'review' && (
            <div className="space-y-4">
              <ReviewBlock title="Basics" onEdit={() => setStep(stepIndex('basics'))}>
                <p className="text-[15px] font-semibold text-gray-900">{form.name}</p>
                <p className="text-sm text-gray-600">{[occasionLabel, form.deadline_at ? `Must be with you by ${formatEtaDate(new Date(`${form.deadline_at}T00:00:00`))}` : 'No deadline'].join(' · ')}</p>
                <p className="text-sm text-gray-800 whitespace-pre-wrap mt-2">{form.brief_notes}</p>
              </ReviewBlock>
              <ReviewBlock title={`Products (${items.length})`} onEdit={() => setStep(stepIndex('items'))}>
                <div>
                  <Cart items={items} onUpdate={updateItem} onRemove={removeItem} />
                  {totalCents.total > 0 && <EstimateBreakdown itemsTotal={totalCents.total} hasTBD={totalCents.hasTBD} credit={creditApplied} deliveryFee={deliveryFee} vat={estimateVat} total={estimateTotal} />}

                  {/* Loyalty / merch credit — apply available balance to this proposal */}
                  {merchBalance > 0 && (
                    <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-emerald-800 inline-flex items-center gap-1">
                          <Gift size={12} />Loyalty / merch credit
                        </span>
                        <span className="text-[11px] text-emerald-700">{formatCents(merchBalance)} available</span>
                      </div>
                      {maxCredit > 0 ? (
                        <>
                          <div className="mt-2 flex items-center gap-2">
                            <div className="relative flex-1">
                              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-xs">€</span>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={(creditApplied / 100).toFixed(2)}
                                onChange={(e) => setMerchCreditApplied(Math.round((parseFloat(e.target.value) || 0) * 100))}
                                className="w-full pl-6 pr-2 py-1.5 border border-emerald-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => setMerchCreditApplied(maxCredit)}
                              className="text-[11px] font-medium text-emerald-700 hover:underline whitespace-nowrap"
                            >
                              Use max
                            </button>
                          </div>
                          {creditApplied > 0 && (
                            <div className="mt-2 flex items-center justify-between text-xs">
                              <span className="text-emerald-700">− {formatCents(creditApplied)} credit</span>
                              <span className="font-semibold text-gray-900">Estimate after credit: {formatCents(estimateAfterCredit)}</span>
                            </div>
                          )}
                          <p className="mt-1 text-[10px] text-emerald-700/80">Your account manager applies this to your quote.</p>
                        </>
                      ) : (
                        <p className="mt-1 text-[10px] text-emerald-700/80">Add priced items to apply your credit — we'll also apply it on your quote.</p>
                      )}
                    </div>
                  )}
                  {orderEta && (
                    <div className="flex items-center justify-between pt-1 text-xs">
                      <span className="text-gray-500">Estimated delivery</span>
                      <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                        <CalendarIcon size={11} />~{orderEta.days} days · {formatEtaDate(orderEta.date)}
                      </span>
                    </div>
                  )}
                </div>
              </ReviewBlock>
              <ReviewBlock title="Delivery" onEdit={() => setStep(stepIndex('delivery'))}>
                <p className="text-sm text-gray-900">{SHIPMENT_TYPES.find((x) => x.value === form.shipment_type)?.label}</p>
                <p className="text-sm text-gray-600">{needsAddress ? (addressSummary || 'No address yet: we confirm it with you before shipping') : 'Stock goes into our warehouse'}</p>
                {form.delivery_notes && <p className="text-sm text-gray-600 mt-1 whitespace-pre-wrap">{form.delivery_notes}</p>}
              </ReviewBlock>
              {/* Who gets the updates: was a whole step, now answered here, already
                  defaulted to the person sending it. */}
              <ReviewBlock title="Who gets the updates">
                <p className="text-xs text-gray-500 mb-2">They get the emails about this proposal and can approve quotes and designs.</p>
                <TeamPicker company={company} contact={contact} selectedIds={teamIds} onChange={setTeamIds} />
              </ReviewBlock>
              <div className="rounded-xl bg-blue-50 px-4 py-3 text-sm text-blue-900">
                <p className="font-semibold">What happens next</p>
                <p className="mt-0.5">We make a design brief for every product and send you a quote. Your account manager follows up within one business day.</p>
              </div>
              {error && <div className="text-sm text-red-600 bg-red-50 rounded-lg p-3">{error}</div>}
            </div>
          )}
        </div>

    </WizardShell>
  )
}
