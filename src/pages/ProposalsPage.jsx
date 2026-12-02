import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import {
  FileText, Plus, Calendar, X, Package, Receipt, Palette, ArrowRight, Truck, MapPin,
  LayoutGrid, List as ListIcon, Clock, Users as UsersIcon, Trash2, FolderKanban,
  User, Mail, Phone, Image as ImageIcon, ChevronDown, ChevronUp,
  CheckCircle2, Eye, PenLine, MessageSquare, Download, Warehouse,
} from 'lucide-react'
import { PageHeader, StatusBadge, EmptyState, Spinner, PrimaryButton, Table, formatCents, formatDate, Badge, SecondaryButton, SectionBlock, deriveQuoteBreakdown } from '../components/ui'
import AddRequestedItem from '../components/AddRequestedItem'
import DesignDrawer from '../components/DesignDrawer'
import { rollingEtaDate, formatEtaDate } from '../lib/eta'
import QuoteDrawer from '../components/QuoteDrawer'
import { fetchDesignMockupUrls } from '../lib/designThumbnails'

const QUOTE_LABELS = { draft: 'Finalising', sent: 'Ready for approval', accepted: 'Accepted', declined: 'Declined' }
const QUOTE_TONES = { draft: 'gray', sent: 'blue', accepted: 'green', declined: 'red' }

function QuantityEditor({ item, onChanged }) {
  const [qty, setQty] = useState(item.quantity ?? '')
  const [saving, setSaving] = useState(false)
  const save = async () => {
    const n = qty === '' ? null : Number(qty)
    if (n === item.quantity) return
    setSaving(true)
    await supabase.from('proposal_requested_items').update({ quantity: n }).eq('id', item.id)
    setSaving(false)
    onChanged?.()
  }
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-gray-500">Qty</span>
      <input
        type="number"
        min="1"
        value={qty}
        onChange={(e) => setQty(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur() }}
        disabled={saving}
        className="w-16 px-1.5 py-0.5 border border-gray-200 rounded text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
    </span>
  )
}

function DeleteItemButton({ item, onDeleted }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const del = async () => {
    setBusy(true)
    await supabase.from('proposal_requested_items').delete().eq('id', item.id)
    setBusy(false)
    onDeleted?.()
  }
  if (!confirming) {
    return (
      <button
        onClick={() => setConfirming(true)}
        className="text-gray-300 hover:text-red-600 transition-colors"
        title="Remove item"
      >
        <Trash2 size={14} />
      </button>
    )
  }
  return (
    <div className="flex items-center gap-1">
      <button onClick={() => setConfirming(false)} className="text-xs text-gray-500 hover:text-gray-700 px-1">Cancel</button>
      <button onClick={del} disabled={busy} className="text-xs font-medium text-red-600 hover:text-red-700 px-1">
        {busy ? '…' : 'Remove'}
      </button>
    </div>
  )
}

// Proposal flow ends when a project is created. Later stages live in the Projects tab.
const JOURNEY = [
  { id: 'inquiry_received', label: 'Inquiry', tone: 'bg-blue-50 border-blue-200', dot: 'bg-blue-500', hint: "We've got your inquiry — preparing your quote" },
  { id: 'discovery', label: 'Quotation', tone: 'bg-blue-50 border-blue-200', dot: 'bg-blue-500', hint: "Your quote is ready for approval" },
  { id: 'quote_approved', label: 'Design pending', tone: 'bg-purple-50 border-purple-200', dot: 'bg-purple-500', hint: "Your design is being created by our Creatives" },
  { id: 'pending_designs', label: 'Design approval', tone: 'bg-amber-50 border-amber-200', dot: 'bg-amber-500', hint: "Your design is ready for approval" },
  { id: 'project', label: 'Project 🎉', tone: 'bg-green-50 border-green-200', dot: 'bg-green-500', hint: "Your project is now in production! Track it in the Projects tab", terminal: true },
]

const DEAD_STATUSES = ['denied', 'not_proceeding', 'on_hold', 'completed']

// Map a proposal status to the journey stage it should sit in. A proposal only
// advances past Discovery once its quote is accepted (quote_approved), so any
// status the portal doesn't explicitly model — e.g. a quote that's been sent but
// not yet accepted — holds at Discovery rather than vanishing or snapping back to
// Inquiry. Dead statuses keep the initial stage (they render their own banner).
function resolveStageId(status) {
  if (JOURNEY.some((s) => s.id === status)) return status
  if (DEAD_STATUSES.includes(status)) return 'inquiry_received'
  return 'discovery'
}

// Work out the journey stage from everything we know — not just proposals.status.
// The team app advances design work on design_tasks (and we record production
// confirmation on the proposal), so a proposal sitting at status 'quote_approved'
// can actually be further along. Precedence: project → design state → quote → status.
function deriveStageId(proposal, { quotes = [], designs = [], linkedProject = null } = {}) {
  const status = proposal?.status
  // 5. Project — a real project exists, production is confirmed, or status says so.
  if (status === 'project' || linkedProject || proposal?.production_confirmed_at) return 'project'

  const active = designs.filter((d) => d && d.status && d.status !== 'cancelled')
  const quoteAccepted = quotes.some((q) => q.status === 'accepted') || status === 'quote_approved'

  // 3–4. Design phases live on design_tasks, not the proposal status.
  if (active.length) {
    // A design is genuinely waiting for the customer to approve → "Design approval" (4).
    if (active.some((d) => d.status === 'submitted')) return 'pending_designs'
    // Every design is approved → the creative phase is done, heading to production (5).
    // (Guarded by an accepted quote so an auto-approved restock design can't jump
    // ahead of the quote.)
    if (quoteAccepted && active.every((d) => d.status === 'approved')) return 'project'
    // Otherwise designs are still being created → "Design pending" (3).
    if (quoteAccepted) return 'quote_approved'
  }

  // 3. Quote accepted but no design signal yet → design pending.
  if (quoteAccepted) return 'quote_approved'
  // 2. Quote sent, awaiting approval.
  if (quotes.some((q) => q.status === 'sent') || status === 'discovery') return 'discovery'
  // 1. Inquiry / unknowns.
  return resolveStageId(status)
}

function ProposalCard({ proposal, onClick, compact = false, linkedProject }) {
  const age = proposal.created_at ? Math.floor((Date.now() - new Date(proposal.created_at).getTime()) / (1000 * 60 * 60 * 24)) : null
  const isProject = proposal.status === 'project' && !!linkedProject
  return (
    <button
      onClick={onClick}
      className="w-full bg-white rounded-lg border border-gray-200 p-3 text-left hover:border-blue-300 hover:shadow-sm transition-all"
    >
      <div className="flex items-start justify-between gap-2 mb-1">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">#{proposal.proposal_number}</div>
        {proposal.value_cents != null && (
          <div className="text-xs font-semibold text-gray-900">{formatCents(proposal.value_cents)}</div>
        )}
      </div>
      <div className="text-sm font-medium text-gray-900 mb-2 line-clamp-2">{proposal.name || `Proposal ${proposal.proposal_number}`}</div>
      {isProject && (
        <div className="mb-2 inline-flex items-center gap-1 text-[10px] font-medium text-green-700 bg-green-50 px-1.5 py-0.5 rounded-full">
          <FolderKanban size={10} />Open project
          <ArrowRight size={10} />
        </div>
      )}
      <div className="flex items-center gap-2 text-[10px] text-gray-500">
        {proposal.deadline_at && (
          <span className="inline-flex items-center gap-1"><Calendar size={10} />{formatDate(proposal.deadline_at)}</span>
        )}
        {proposal.quantity_est && (
          <span className="inline-flex items-center gap-1"><Package size={10} />{proposal.quantity_est}</span>
        )}
        {age != null && !compact && (
          <span className="inline-flex items-center gap-1 text-gray-400"><Clock size={10} />{age}d</span>
        )}
      </div>
    </button>
  )
}

function Kanban({ proposals, projectsByProposalId, designsByProposalId, quotesByProposalId, onOpen }) {
  const byStage = useMemo(() => {
    const map = Object.fromEntries(JOURNEY.map((j) => [j.id, []]))
    for (const p of proposals) {
      if (DEAD_STATUSES.includes(p.status)) continue
      const stageId = deriveStageId(p, {
        designs: designsByProposalId[p.id] || [],
        quotes: quotesByProposalId[p.id] || [],
        linkedProject: projectsByProposalId[p.id] || null,
      })
      map[stageId].push(p)
    }
    return map
  }, [proposals, designsByProposalId, quotesByProposalId, projectsByProposalId])

  return (
    <div className="overflow-x-auto -mx-4 sm:-mx-6 px-4 sm:px-6 pb-2">
      <div className="flex gap-3 min-w-max">
        {JOURNEY.map((stage, i) => {
          const items = byStage[stage.id] ?? []
          return (
            <div key={stage.id} className={`w-64 flex-shrink-0 rounded-xl border ${stage.tone} p-3`}>
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <div className={`w-2 h-2 rounded-full ${stage.dot}`} />
                  <span className="text-xs font-semibold text-gray-900">{i + 1}. {stage.label}</span>
                </div>
                <span className="text-[10px] font-medium text-gray-500 bg-white px-1.5 py-0.5 rounded-full">{items.length}</span>
              </div>
              <p className="text-[10px] text-gray-600 mb-3">{stage.hint}</p>
              <div className="space-y-2">
                {items.length === 0 ? (
                  <div className="text-[10px] text-gray-400 text-center py-4 bg-white/50 rounded border border-dashed border-gray-200">Nothing here</div>
                ) : (
                  items.map((p) => (
                    <ProposalCard
                      key={p.id}
                      proposal={p}
                      linkedProject={projectsByProposalId[p.id]}
                      onClick={() => onOpen(p)}
                      compact
                    />
                  ))
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Proposal detail (Dex, 2 Dec 2026 makeover — same language as the project detail):
//   1. Hero: name, the one-line "where we are" + what's next, the one action we need from
//      the customer (approve the quote / review designs / finish a brief) and key facts.
//   2. Journey: the five proposal stages with the current one lit.
//   3. Your merch: one card per product with its mock-up (or reference photo), price, colour,
//      sizes and the design status with its action.
//   4. Quote, then delivery + your team side by side, then files.
// ─────────────────────────────────────────────────────────────────────────────

const STAGE_HEADLINE = {
  inquiry_received: { now: "We've got your request", next: 'Next: your account manager prepares your quote.' },
  discovery: { now: "We're preparing your quote", next: "You'll get an email as soon as it's ready." },
  discovery_sent: { now: 'Your quote is ready', next: 'Review and approve it, and our designers get started.' },
  quote_approved: { now: 'Our designers are on it', next: 'Next: you review the mock-ups.' },
  quote_approved_brief: { now: 'We need your design brief', next: 'Finish the brief so our designers can start.' },
  pending_designs: { now: 'Your designs are ready for review', next: 'Approve them, or ask for changes.' },
  project: { now: 'Approved and on its way to production', next: 'Follow it in the Projects tab.' },
  on_hold: { now: 'This proposal is on hold', next: 'Questions? Message your account manager.' },
  closed: { now: 'This proposal is closed', next: 'Want to pick it up again? Message your account manager.' },
}

const SHIPMENT_LABEL = {
  one_address: 'One delivery address',
  multiple: 'Multiple addresses',
  warehouse: 'Stored at the Custom95 warehouse',
}

const DESIGN_STATE = {
  approved: { label: 'Approved design', tone: 'bg-white text-green-700 ring-1 ring-green-200', icon: CheckCircle2 },
  submitted: { label: 'Ready for your review', tone: 'bg-amber-400 text-gray-900', icon: Eye },
  awaiting_brief: { label: 'Brief needed', tone: 'bg-amber-400 text-gray-900', icon: PenLine },
  in_progress: { label: 'Being designed', tone: 'bg-white text-blue-700 ring-1 ring-blue-200', icon: Palette },
  revision_requested: { label: 'Changes in progress', tone: 'bg-white text-blue-700 ring-1 ring-blue-200', icon: Palette },
}

const P_SIZE_ORDER = ['XXXS', '3XS', 'XXS', '2XS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL']
function proposalSizeList(b) {
  if (!b || typeof b !== 'object') return []
  const rank = (k) => { const i = P_SIZE_ORDER.indexOf(String(k).toUpperCase()); return i < 0 ? 100 : i }
  return Object.entries(b).filter(([, v]) => Number(v) > 0).sort((a, c) => rank(a[0]) - rank(c[0]))
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)
const initialsOf = (...parts) => parts.filter(Boolean).map((n) => n[0]).join('').toUpperCase()

function ProposalItemCard({ item, design, line, assets = [], fallbackPhoto, quoteAccepted, onOpenDesign, onChanged }) {
  const isCustomer = item.source === 'customer'
  const picture = design?.display_image || item.reference_url || item.catalogue_items?.main_photo_url || fallbackPhoto || null
  const state = design ? DESIGN_STATE[design.status] : null
  const sizes = proposalSizeList(item.size_breakdown)
  const qty = line?.quantity ?? item.quantity
  const unit = line?.unit_sales_price_cents
  const choices = Array.isArray(item.customization_choices) && item.customization_choices.length
    ? item.customization_choices.map((c) => c.name)
    : item.customization_name ? [item.customization_name] : []
  const needsYou = design && ['submitted', 'awaiting_brief'].includes(design.status)
  return (
    <div className={`bg-white rounded-2xl border overflow-hidden flex flex-col ${needsYou ? 'border-amber-300 ring-2 ring-amber-100' : 'border-gray-200'}`}>
      <button type="button" onClick={() => design && onOpenDesign?.(design)} disabled={!design}
        className="relative block w-full aspect-[4/3] bg-gray-50 group disabled:cursor-default">
        {picture ? (
          <img src={picture} alt={item.description} className="absolute inset-0 w-full h-full object-contain p-3 transition-transform duration-300 group-hover:scale-[1.03]"
            onError={(e) => { e.currentTarget.style.display = 'none' }} />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-400 gap-1.5">
            <Package size={26} />
            <span className="text-xs">{quoteAccepted ? 'Mock-up follows' : 'Mock-up follows after your quote'}</span>
          </div>
        )}
        {state && (
          <span className={`absolute top-3 left-3 inline-flex items-center gap-1 text-[11px] font-semibold rounded-full px-2.5 py-1 ${state.tone}`}>
            <state.icon size={12} />{state.label}
          </span>
        )}
        {design && <span className="absolute bottom-3 right-3 text-[11px] font-medium text-blue-700 bg-white/90 rounded-full px-2.5 py-1 opacity-0 group-hover:opacity-100 transition-opacity">View design →</span>}
      </button>

      <div className="p-4 flex-1 flex flex-col gap-3">
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="text-[15px] font-semibold text-gray-900 leading-snug">{item.description}</div>
            {isCustomer && <DeleteItemButton item={item} onDeleted={onChanged} />}
          </div>
          <div className="mt-1 flex items-center gap-x-2 gap-y-1 flex-wrap text-xs text-gray-500">
            {isCustomer && !line ? <QuantityEditor item={item} onChanged={onChanged} /> : <span className="font-semibold text-gray-900">{qty ?? '—'} pcs</span>}
            {item.colour_choice && <><span>·</span><span>{cap(item.colour_choice)}</span></>}
            {unit > 0 && <><span>·</span><span>{formatCents(unit)} each</span></>}
            {unit > 0 && qty > 0 && <><span>·</span><span>{formatCents(unit * qty)} total</span></>}
          </div>
          {(choices.length > 0 || item.pantone_code) && (
            <div className="mt-2 flex flex-wrap gap-1">
              {choices.map((c) => <span key={c} className="text-[11px] rounded-md bg-gray-50 ring-1 ring-gray-200 px-1.5 py-0.5 text-gray-700">{c}</span>)}
              {item.pantone_code && <span className="text-[11px] rounded-md bg-indigo-50 ring-1 ring-indigo-200 px-1.5 py-0.5 text-indigo-700">PMS {item.pantone_code}</span>}
            </div>
          )}
          {sizes.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {sizes.map(([s, n]) => (
                <span key={s} className="text-[11px] rounded-md bg-gray-50 ring-1 ring-gray-200 px-1.5 py-0.5"><span className="font-semibold text-gray-900">{s}</span> <span className="text-gray-500">{n}</span></span>
              ))}
            </div>
          )}
          {item.notes && <div className="mt-2 text-xs text-gray-600 whitespace-pre-wrap line-clamp-3">{item.notes}</div>}
        </div>

        <div className="mt-auto pt-3 border-t border-gray-100 flex items-center justify-between gap-2 text-xs">
          {!design ? (
            <span className="inline-flex items-center gap-1.5 text-gray-500"><Palette size={13} className="text-gray-400" />{quoteAccepted ? 'Design starts soon' : 'Design starts after quote approval'}</span>
          ) : design.status === 'submitted' ? (
            <button onClick={() => onOpenDesign?.(design)} className="inline-flex items-center gap-1.5 font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full px-3 py-1.5">
              <Eye size={13} />Review design<ArrowRight size={12} />
            </button>
          ) : design.status === 'awaiting_brief' ? (
            <button onClick={() => onOpenDesign?.(design)} className="inline-flex items-center gap-1.5 font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full px-3 py-1.5">
              <PenLine size={13} />Finish brief<ArrowRight size={12} />
            </button>
          ) : design.status === 'approved' ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-green-700"><CheckCircle2 size={13} />Design approved{design.client_approved_at ? ` · ${formatDate(design.client_approved_at)}` : ''}</span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-gray-600"><Palette size={13} className="text-blue-600" />Our designers are working on it</span>
          )}
          {isCustomer && item.status && item.status !== 'pending' && <StatusBadge status={item.status} />}
        </div>

        {assets.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] uppercase tracking-wide text-gray-400 font-semibold mr-0.5">Logos</span>
            {assets.map((a) => (
              <a key={a.id} href={a.signed_url || '#'} target="_blank" rel="noreferrer" title={`${a.file_type} v${a.version}`}
                className="w-9 h-9 rounded-md ring-1 ring-gray-200 bg-gray-50 overflow-hidden flex items-center justify-center hover:ring-blue-300">
                {a.signed_url ? <img src={a.signed_url} alt="" className="w-full h-full object-contain p-0.5" onError={(e) => { e.currentTarget.style.display = 'none' }} /> : <ImageIcon size={13} className="text-gray-400" />}
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function PersonRow({ name, sub, image, initials, actions }) {
  return (
    <div className="flex items-center gap-3">
      <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 text-sm font-semibold overflow-hidden flex-shrink-0">
        {image ? <img src={image} alt="" className="w-full h-full object-cover" /> : initials || '?'}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-gray-900 truncate">{name}</div>
        {sub && <div className="text-xs text-gray-500 truncate">{sub}</div>}
      </div>
      {actions}
    </div>
  )
}

function ProposalDetail({ proposal, company, contact, onClose }) {
  const [items, setItems] = useState([])
  const [teamOnlyItems, setTeamOnlyItems] = useState([])
  const [designs, setDesigns] = useState([])
  const [quotes, setQuotes] = useState([])
  const [quoteLineItems, setQuoteLineItems] = useState({}) // quote_id -> line_items[]
  const [designTeamAssets, setDesignTeamAssets] = useState({}) // design_id -> [{file_type, signed_url, version}]
  const [team, setTeam] = useState([])
  const [am, setAm] = useState(null)
  const [address, setAddress] = useState(null)
  const [files, setFiles] = useState([])
  const [refresh, setRefresh] = useState(0)
  const [nestedDesign, setNestedDesign] = useState(null)
  const [nestedQuote, setNestedQuote] = useState(null)
  const [myCataloguePhotos, setMyCataloguePhotos] = useState({}) // lower-case product name -> photo (My catalogue)

  useEffect(() => {
    (async () => {
      const [fRes, iRes, qRes, tRes, dRes] = await Promise.all([
        supabase.from('proposal_files').select('id, file_name, file_type, storage_url, created_at').eq('proposal_id', proposal.id).order('created_at', { ascending: false }),
        supabase.from('proposal_requested_items').select('*, catalogue_items(main_photo_url, production_time_days)').eq('proposal_id', proposal.id).order('created_at'),
        supabase.from('quotes').select('*').eq('proposal_id', proposal.id).order('created_at', { ascending: false }),
        supabase.from('proposal_contacts').select('role, contacts!proposal_contacts_contact_id_fkey(id, first_name, last_name, role, email, profile_image_url)').eq('proposal_id', proposal.id),
        supabase.from('design_tasks').select('*, proposal_requested_items!proposal_requested_item_id(reference_url, catalogue_items(main_photo_url))').eq('proposal_id', proposal.id).order('created_at'),
      ])
      setFiles(fRes.data ?? [])
      setItems(iRes.data ?? [])
      setQuotes(qRes.data ?? [])
      setTeam(tRes.data ?? [])

      // A product without a design or catalogue photo yet borrows the photo of the same product
      // in the customer's own catalogue (matched on name), so the cards aren't empty boxes.
      if (company?.id) {
        supabase.from('company_catalogue').select('custom_name, custom_photo_url, catalogue_items(name, main_photo_url)').eq('company_id', company.id)
          .then(({ data }) => {
            const map = {}
            for (const r of data ?? []) {
              const photo = r.custom_photo_url || r.catalogue_items?.main_photo_url
              const name = (r.custom_name || r.catalogue_items?.name || '').trim().toLowerCase()
              if (photo && name && !map[name]) map[name] = photo
            }
            setMyCataloguePhotos(map)
          })
      }

      // Designs + mockup URLs
      const mockupUrls = await fetchDesignMockupUrls((dRes.data ?? []).map((d) => d.id))
      const enrichedDesigns = (dRes.data ?? []).map((d) => ({
        ...d,
        display_image: mockupUrls[d.id]
          || d.latest_file_url
          || d.proposal_requested_items?.reference_url
          || d.proposal_requested_items?.catalogue_items?.main_photo_url
          || null,
        has_mockup: !!mockupUrls[d.id],
      }))
      setDesigns(enrichedDesigns)

      // Quote line items (from the client view, which now includes proposal_requested_item_id)
      const qIds = (qRes.data ?? []).map((q) => q.id)
      if (qIds.length) {
        const { data: lineItems } = await supabase
          .from('quote_line_items_client')
          .select('*')
          .in('quote_id', qIds)
          .order('sort_order')
        const allLi = lineItems ?? []
        const byQuote = {}
        for (const li of allLi) (byQuote[li.quote_id] = byQuote[li.quote_id] || []).push(li)
        setQuoteLineItems(byQuote)

        // Team-added items = quote line items not linked to a customer-side proposal_requested_item.
        const customerItemIds = new Set((iRes.data ?? []).map((i) => i.id))
        const teamOnly = allLi.filter((li) =>
          !li.proposal_requested_item_id || !customerItemIds.has(li.proposal_requested_item_id)
        )

        // Photo lookup for team-added catalogue items
        const cataIds = Array.from(new Set(teamOnly.map((li) => li.catalogue_item_id).filter(Boolean)))
        let cataPhotos = {}
        if (cataIds.length) {
          const { data: catas } = await supabase
            .from('catalogue_items')
            .select('id, main_photo_url')
            .in('id', cataIds)
          cataPhotos = Object.fromEntries((catas ?? []).map((c) => [c.id, c.main_photo_url]))
        }

        setTeamOnlyItems(teamOnly.map((li) => ({
          id: `team-${li.id}`,
          source: 'team',
          line_item_id: li.id,
          quote_id: li.quote_id,
          description: li.description,
          quantity: li.quantity,
          notes: li.customization_notes || li.notes,
          catalogue_item_id: li.catalogue_item_id,
          colour_choice: li.selected_colour,
          catalogue_items: cataPhotos[li.catalogue_item_id] ? { main_photo_url: cataPhotos[li.catalogue_item_id] } : null,
        })))
      }

      // Logos & assets per design (file_type IN logo/asset), signed
      const designIds = (dRes.data ?? []).map((d) => d.id)
      if (designIds.length) {
        const { data: rawFiles } = await supabase
          .from('design_files')
          .select('id, design_task_id, file_url, file_type, version, storage_bucket')
          .in('design_task_id', designIds)
          .in('file_type', ['logo', 'asset'])
        const byBucket = {}
        for (const f of rawFiles ?? []) {
          const b = f.storage_bucket || 'designs'
          ;(byBucket[b] = byBucket[b] || []).push(f)
        }
        const byDesign = {}
        for (const [bucket, list] of Object.entries(byBucket)) {
          const paths = list.map((f) => f.file_url)
          const { data: signed } = await supabase.storage.from(bucket).createSignedUrls(paths, 60 * 60)
          const byPath = Object.fromEntries((signed ?? []).filter((s) => !s.error).map((s) => [s.path, s.signedUrl]))
          for (const f of list) {
            (byDesign[f.design_task_id] = byDesign[f.design_task_id] || []).push({ ...f, signed_url: byPath[f.file_url] })
          }
        }
        setDesignTeamAssets(byDesign)
      }

      // Delivery address
      if (proposal.delivery_address_id) {
        const { data } = await supabase.from('addresses').select('*').eq('id', proposal.delivery_address_id).single()
        setAddress(data)
      }

      // AM (owner_user_id)
      if (proposal.owner_user_id) {
        const { data } = await supabase.from('users').select('id, full_name, email, phone, avatar_url, role').eq('id', proposal.owner_user_id).single()
        setAm(data)
      }
    })()
  }, [proposal.id, refresh])

  // Map each item id → its best-matching design.
  // Try (in order): proposal_requested_item_id link → line_item_id link → fuzzy title match.
  const designsByItemId = useMemo(() => {
    const map = {}
    const used = new Set()
    const normTitle = (s) => (s || '')
      .toLowerCase()
      .replace(/^design:\s*/i, '')
      .trim()
    const claim = (key, design) => {
      if (!design || used.has(design.id) || map[key]) return
      map[key] = design
      used.add(design.id)
    }
    // 1. Direct linked-FK matches
    for (const d of designs) {
      if (d.proposal_requested_item_id) claim(d.proposal_requested_item_id, d)
      if (d.line_item_id) claim(`team-${d.line_item_id}`, d)
    }
    // 2. Title fallback — useful when team creates designs without a line_item_id link
    const allItems = [
      ...items.map((i) => ({ key: i.id, name: i.description })),
      ...teamOnlyItems.map((i) => ({ key: i.id, name: i.description })),
    ]
    for (const it of allItems) {
      if (map[it.key]) continue
      const want = normTitle(it.name)
      if (!want) continue
      const match = designs.find((d) => !used.has(d.id) && normTitle(d.title) === want)
      if (match) claim(it.key, match)
    }
    return map
  }, [designs, items, teamOnlyItems])

  const effectiveStageId = deriveStageId(proposal, { quotes, designs })
  const stage = JOURNEY.find((s) => s.id === effectiveStageId) || JOURNEY[0]
  const leadContact = team.find((t) => t.role === 'lead')?.contacts

  // Rolling delivery ETA — gated by the slowest item (production time).
  // Prefers proposal.lead_days if the team has set it; otherwise computes from
  // the catalogue items. Rolls forward each day until the proposal converts to
  // a project (where the ETA gets locked).
  const orderEta = useMemo(() => {
    let leadDays = proposal.lead_days ?? null
    if (leadDays == null) {
      let max = 0
      for (const it of items) {
        const ci = it.catalogue_items
        const d = Number(ci?.production_time_days) || 0
        if (d > max) max = d
      }
      leadDays = max > 0 ? max : null
    }
    if (leadDays == null) return null
    return { days: leadDays, date: rollingEtaDate(leadDays) }
  }, [items, proposal.lead_days])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !nestedDesign && !nestedQuote) onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, nestedDesign, nestedQuote])

  const mergedItems = [...items.map((i) => ({ ...i, source: 'customer' })), ...teamOnlyItems]
  const latestQuote = quotes.find((q) => q.status !== 'declined') || null
  const quoteAccepted = quotes.some((q) => q.status === 'accepted') || proposal.status === 'quote_approved'
  const quoteToApprove = quotes.find((q) => q.status === 'sent') || null
  const designsToReview = designs.filter((d) => d.status === 'submitted')
  const briefsNeeded = designs.filter((d) => d.status === 'awaiting_brief')
  const lineByKey = useMemo(() => {
    const map = {}
    for (const li of (latestQuote ? quoteLineItems[latestQuote.id] : null) ?? []) {
      if (li.proposal_requested_item_id) map[li.proposal_requested_item_id] = li
      map[`team-${li.id}`] = li
    }
    return map
  }, [latestQuote, quoteLineItems])
  const pieces = mergedItems.reduce((a, i) => a + (Number(lineByKey[i.id]?.quantity ?? i.quantity) || 0), 0)

  const isOnHold = proposal.status === 'on_hold'
  const isClosed = ['denied', 'not_proceeding', 'completed'].includes(proposal.status)
  const stageIdx = JOURNEY.findIndex((s) => s.id === effectiveStageId)
  const headline = isOnHold ? STAGE_HEADLINE.on_hold
    : isClosed ? STAGE_HEADLINE.closed
    : effectiveStageId === 'discovery' && quoteToApprove ? STAGE_HEADLINE.discovery_sent
    : effectiveStageId === 'quote_approved' && briefsNeeded.length ? STAGE_HEADLINE.quote_approved_brief
    : STAGE_HEADLINE[effectiveStageId] || { now: stage.label, next: stage.hint }
  const cta = isClosed ? null
    : quoteToApprove ? { label: 'Review and approve your quote', icon: Receipt, run: () => setNestedQuote(quoteToApprove) }
    : designsToReview.length ? { label: designsToReview.length === 1 ? 'Review your design' : `Review ${designsToReview.length} designs`, icon: Eye, run: () => setNestedDesign(designsToReview[0]) }
    : briefsNeeded.length ? { label: 'Finish your design brief', icon: PenLine, run: () => setNestedDesign(briefsNeeded[0]) }
    : null
  const quoteValue = latestQuote?.subtotal_cents > 0 ? formatCents(latestQuote.subtotal_cents)
    : proposal.value_cents > 0 ? `± ${formatCents(proposal.value_cents)}` : 'Follows soon'
  const muted = isOnHold || isClosed

  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-4xl bg-gray-50 h-full overflow-y-auto shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={proposal.name || `Proposal ${proposal.proposal_number}`}>
        {/* ── Hero ── */}
        <div className={`relative overflow-hidden text-white px-6 sm:px-8 pt-6 pb-7 ${muted ? 'bg-gray-500' : 'bg-blue-600'}`}>
          <div className="relative flex items-start justify-between gap-4">
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/80">
              Proposal #{proposal.proposal_number}{proposal.occasion ? ` · ${proposal.occasion}` : ''}
            </div>
            <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center"><X size={17} /></button>
          </div>
          <h2 className="relative display text-[34px] sm:text-[44px] mt-3 break-words">{proposal.name || `Proposal ${proposal.proposal_number}`}</h2>
          <p className="relative mt-3 text-lg sm:text-xl font-semibold">{headline.now}</p>
          {headline.next && <p className="relative text-sm text-white/80 mt-0.5">{headline.next}</p>}
          {cta && (
            <button onClick={cta.run} className="relative mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-white text-blue-700 text-sm font-semibold hover:bg-blue-50 shadow-sm">
              <cta.icon size={15} />{cta.label}<ArrowRight size={14} />
            </button>
          )}

          <div className="relative mt-6 grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              ['Your deadline', formatDate(proposal.deadline_at) || 'Not set yet'],
              ['Your merch', mergedItems.length ? `${mergedItems.length} product${mergedItems.length === 1 ? '' : 's'}${pieces ? ` · ${pieces.toLocaleString('nl-NL')} pcs` : ''}` : 'To be added'],
              ['Quote', quoteValue],
              ['Estimated delivery', orderEta ? formatEtaDate(orderEta.date) : 'After approval'],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl ring-1 ring-white/20 px-3 py-2.5" style={{ background: 'rgba(255,255,255,0.12)' }}>
                <div className="text-[10px] uppercase tracking-[0.14em] text-white/70 font-bold">{label}</div>
                <div className="text-sm sm:text-base font-semibold mt-0.5">{value}</div>
              </div>
            ))}
          </div>
          {latestQuote?.subtotal_cents > 0 && <div className="relative text-[11px] text-white/60 mt-1.5">Quote amount excl. VAT.</div>}
        </div>

        <div className="p-5 sm:p-8 space-y-8">
          {/* ── Journey ── */}
          {!muted && stageIdx >= 0 && (
            <div className="bg-white rounded-2xl border border-gray-200 p-5">
              <div className="eyebrow mb-4">Where we are</div>
              <ol className="grid grid-cols-5 gap-1">
                {JOURNEY.map((s, i) => {
                  const done = i < stageIdx, now = i === stageIdx
                  return (
                    <li key={s.id} className="flex flex-col items-center text-center">
                      <div className="flex items-center w-full">
                        <div className={`h-0.5 flex-1 ${i === 0 ? 'opacity-0' : i <= stageIdx ? 'bg-blue-600' : 'bg-gray-200'}`} />
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold ${done ? 'bg-blue-600 text-white' : now ? 'bg-blue-600 text-white ring-4 ring-blue-100' : 'bg-gray-100 text-gray-400'}`}>
                          {done ? <CheckCircle2 size={15} /> : i + 1}
                        </div>
                        <div className={`h-0.5 flex-1 ${i === JOURNEY.length - 1 ? 'opacity-0' : i < stageIdx ? 'bg-blue-600' : 'bg-gray-200'}`} />
                      </div>
                      <div className={`mt-2 text-[11px] leading-tight ${now ? 'font-bold text-gray-900' : `hidden sm:block ${done ? 'text-gray-700' : 'text-gray-400'}`}`}>{s.label.replace(/\s*🎉/, '')}</div>
                    </li>
                  )
                })}
              </ol>
            </div>
          )}

          {/* Only the customer-visible note. The proposal brief ("Project info (internal)" in the
              team app, incl. the denied / on hold reason) is internal and never rendered here. */}
          {proposal.notes_for_client && (
            <div className="bg-white rounded-2xl border border-gray-200 p-5 flex gap-4">
              <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 text-sm font-semibold overflow-hidden flex-shrink-0">
                {am?.avatar_url ? <img src={am.avatar_url} alt="" className="w-full h-full object-cover" /> : <MessageSquare size={16} />}
              </div>
              <div className="min-w-0">
                <div className="eyebrow">A note from {am?.full_name?.split(' ')[0] || 'your account manager'}</div>
                <div className="text-sm text-gray-800 whitespace-pre-wrap mt-1.5 leading-relaxed">{proposal.notes_for_client}</div>
              </div>
            </div>
          )}

          {/* ── Your merch ── */}
          <section>
            <div className="flex items-end justify-between gap-3 mb-3">
              <div>
                <div className="eyebrow">Your merch</div>
                <h3 className="display text-2xl text-gray-900 mt-1">{mergedItems.length ? `${mergedItems.length} product${mergedItems.length === 1 ? '' : 's'} in this proposal` : 'What would you like to make?'}</h3>
              </div>
              {pieces > 0 && <div className="hidden sm:block text-sm text-gray-500">{pieces.toLocaleString('nl-NL')} pieces in total</div>}
            </div>
            {mergedItems.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
                {mergedItems.map((i) => {
                  const d = designsByItemId[i.id]
                  return (
                    <ProposalItemCard key={i.id} item={i} design={d} line={lineByKey[i.id]} assets={d ? (designTeamAssets[d.id] ?? []) : []}
                      fallbackPhoto={myCataloguePhotos[(i.description || '').trim().toLowerCase()]}
                      quoteAccepted={quoteAccepted} onOpenDesign={setNestedDesign} onChanged={() => setRefresh((r) => r + 1)} />
                  )
                })}
              </div>
            )}
            {!isClosed && (
              <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-3">
                <AddRequestedItem proposalId={proposal.id} company={company} contact={contact} onAdded={() => setRefresh((r) => r + 1)} />
              </div>
            )}
          </section>

          {/* ── Quote ── */}
          <section>
            <div className="eyebrow mb-3">Your quote</div>
            {quotes.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-5 flex items-center gap-3 text-sm text-gray-600">
                <Receipt size={18} className="text-blue-600 flex-shrink-0" />
                Your account manager is preparing the quote. You'll get an email as soon as it's ready.
              </div>
            ) : (
              <div className="space-y-3">
                {quotes.map((q) => {
                  const lineItems = quoteLineItems[q.id] ?? []
                  const b = deriveQuoteBreakdown(q, lineItems)
                  const toApprove = q.status === 'sent'
                  return (
                    <div key={q.id} className={`bg-white rounded-2xl border overflow-hidden ${toApprove ? 'border-amber-300 ring-2 ring-amber-100' : 'border-gray-200'} ${q.status === 'declined' ? 'opacity-60' : ''}`}>
                      <div className="p-5 flex items-start justify-between gap-4 flex-wrap">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge tone={QUOTE_TONES[q.status]}>{QUOTE_LABELS[q.status] || q.status}</Badge>
                            {q.payment_terms && <span className="text-xs text-gray-500">{q.payment_terms}</span>}
                          </div>
                          <div className="display text-3xl text-gray-900 mt-2">{q.total_cents > 0 ? formatCents(b.total) : 'Price pending'}</div>
                          <div className="text-xs text-gray-500 mt-0.5">
                            {q.total_cents > 0 && <>incl. VAT · {formatCents(q.subtotal_cents)} excl. VAT · </>}
                            {q.accepted_at ? `Approved by ${q.accepted_by_name || 'you'} on ${formatDate(q.accepted_at)}` : `Sent ${formatDate(q.sent_at || q.created_at)}`}
                          </div>
                        </div>
                        <button onClick={() => setNestedQuote(q)}
                          className={`inline-flex items-center gap-1.5 text-sm font-semibold rounded-full px-4 py-2 ${toApprove ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-gray-100 text-gray-800 hover:bg-gray-200'}`}>
                          {toApprove ? 'Review and approve' : 'View quote'}<ArrowRight size={14} />
                        </button>
                      </div>
                      {lineItems.length > 0 && (
                        <div className="border-t border-gray-100 px-5 py-4">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="text-[10px] uppercase tracking-[0.12em] text-gray-400">
                                <th className="pb-2 text-left font-bold">Product</th>
                                <th className="pb-2 text-right font-bold w-16">Qty</th>
                                <th className="pb-2 text-right font-bold w-24 hidden sm:table-cell">Each</th>
                                <th className="pb-2 text-right font-bold w-28">Total</th>
                              </tr>
                            </thead>
                            <tbody>
                              {lineItems.map((li) => (
                                <tr key={li.id} className="border-t border-gray-100">
                                  <td className="py-2 pr-2 text-gray-900">{li.description}</td>
                                  <td className="py-2 text-right text-gray-600 tabular-nums">{li.quantity?.toLocaleString('nl-NL')}</td>
                                  <td className="py-2 text-right text-gray-600 tabular-nums hidden sm:table-cell">{formatCents(li.unit_sales_price_cents)}</td>
                                  <td className="py-2 text-right text-gray-900 font-medium tabular-nums">{formatCents(li.total_sales_cents)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <div className="mt-3 pt-3 border-t border-gray-100 flex justify-end">
                            <dl className="text-sm w-full max-w-xs space-y-1">
                              <div className="flex justify-between text-gray-600"><dt>Products</dt><dd className="tabular-nums">{formatCents(b.items_subtotal || b.after_discount)}</dd></div>
                              {b.discount > 0 && <div className="flex justify-between text-gray-600"><dt>Discount</dt><dd className="tabular-nums text-green-700">−{formatCents(b.discount)}</dd></div>}
                              {b.delivery > 0 && <div className="flex justify-between text-gray-600"><dt>Delivery</dt><dd className="tabular-nums">{formatCents(b.delivery)}</dd></div>}
                              <div className="flex justify-between text-gray-600"><dt>VAT{b.vat_rate_pct ? ` (${b.vat_rate_pct}%)` : ''}</dt><dd className="tabular-nums">{formatCents(b.vat)}</dd></div>
                              <div className="flex justify-between font-semibold text-gray-900 pt-1 border-t border-gray-200"><dt>Total</dt><dd className="tabular-nums">{formatCents(b.total)}</dd></div>
                            </dl>
                          </div>
                          {q.notes && (
                            <div className="mt-3 text-xs text-gray-700 bg-gray-50 rounded-xl p-3 whitespace-pre-wrap">
                              <span className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold block mb-0.5">Note on this quote</span>{q.notes}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* ── Delivery + your team ── */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-gray-200 p-5">
              <div className="flex items-center gap-2 mb-3"><Truck size={16} className="text-blue-600" /><div className="eyebrow">Delivery</div></div>
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div>
                  <div className="text-[11px] text-gray-500">Your deadline</div>
                  <div className="text-sm font-semibold text-gray-900">{formatDate(proposal.deadline_at) || 'Not set yet'}</div>
                </div>
                <div>
                  <div className="text-[11px] text-gray-500">Estimated delivery</div>
                  <div className="text-sm font-semibold text-gray-900">{orderEta ? `${formatEtaDate(orderEta.date)}` : 'After approval'}</div>
                </div>
              </div>
              {orderEta && <p className="text-[11px] text-gray-500 -mt-2 mb-4">About {orderEta.days} days from today. The date becomes fixed once the order is a project.</p>}
              <div className="rounded-xl bg-gray-50 p-3.5">
                {proposal.shipment_type === 'warehouse' ? (
                  <>
                    <div className="text-sm font-semibold text-gray-900 flex items-center gap-1.5"><Warehouse size={14} className="text-blue-600" />Custom95 warehouse</div>
                    <div className="text-xs text-gray-600 mt-1">We store your merch and ship it whenever you ask.</div>
                    {proposal.recipient_contact_name && <div className="text-xs text-gray-600 mt-2">Recipient on ship-out: <span className="font-medium text-gray-900">{proposal.recipient_contact_name}</span></div>}
                  </>
                ) : address ? (
                  <div className="text-sm text-gray-700 leading-relaxed">
                    <div className="font-semibold text-gray-900 flex items-center gap-1.5"><MapPin size={13} className="text-blue-600" />{address.label || address.street}</div>
                    <div>{[address.street, address.house_number].filter(Boolean).join(' ')}</div>
                    <div>{[address.postal_code, address.city].filter(Boolean).join(' ')}{address.country ? `, ${address.country}` : ''}</div>
                    {address.contact_name && <div className="text-xs text-gray-500 mt-1">{address.contact_name}{address.contact_phone ? ` · ${address.contact_phone}` : ''}</div>}
                  </div>
                ) : (
                  <div className="text-xs text-gray-500">{SHIPMENT_LABEL[proposal.shipment_type] || 'No delivery address yet'}. Your account manager confirms it with you.</div>
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5">
              <div className="flex items-center gap-2 mb-3"><UsersIcon size={16} className="text-blue-600" /><div className="eyebrow">Your team</div></div>
              <div className="space-y-4">
                {am && (
                  <PersonRow name={am.full_name} sub="Your account manager" image={am.avatar_url} initials={initialsOf(am.full_name)}
                    actions={<div className="flex items-center gap-1.5">
                      {am.email && <a href={`mailto:${am.email}?subject=${encodeURIComponent(`Proposal #${proposal.proposal_number}: ${proposal.name || ''}`)}`} title={`Email ${am.full_name}`} className="w-8 h-8 rounded-full bg-blue-50 text-blue-700 hover:bg-blue-100 flex items-center justify-center"><Mail size={14} /></a>}
                      {am.phone && <a href={`tel:${am.phone}`} title={`Call ${am.full_name}`} className="w-8 h-8 rounded-full bg-blue-50 text-blue-700 hover:bg-blue-100 flex items-center justify-center"><Phone size={14} /></a>}
                    </div>} />
                )}
                {leadContact && (
                  <PersonRow name={`${leadContact.first_name || ''} ${leadContact.last_name || ''}`.trim()} sub="Requested by" image={leadContact.profile_image_url} initials={initialsOf(leadContact.first_name, leadContact.last_name)} />
                )}
                {team.filter((pc) => pc.role !== 'lead' && pc.contacts).length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {team.filter((pc) => pc.role !== 'lead' && pc.contacts).map((pc) => (
                      <span key={pc.contacts.id} className="inline-flex items-center gap-1.5 rounded-full bg-gray-50 ring-1 ring-gray-200 pl-1 pr-2.5 py-0.5 text-xs text-gray-700">
                        <span className="w-5 h-5 rounded-full bg-gray-200 text-[9px] font-semibold flex items-center justify-center overflow-hidden">
                          {pc.contacts.profile_image_url ? <img src={pc.contacts.profile_image_url} alt="" className="w-full h-full object-cover" /> : initialsOf(pc.contacts.first_name, pc.contacts.last_name)}
                        </span>
                        {pc.contacts.first_name} {pc.contacts.last_name}
                      </span>
                    ))}
                  </div>
                )}
                {!am && !leadContact && team.length === 0 && <div className="text-xs text-gray-500">Your account manager will be added here.</div>}
              </div>
            </div>
          </div>

          {files.length > 0 && (
            <section>
              <div className="eyebrow mb-3">Files</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {files.map((f) => (
                  <a key={f.id} href={f.storage_url} target="_blank" rel="noreferrer" className="flex items-center gap-3 p-3 bg-white rounded-xl border border-gray-200 hover:border-blue-300">
                    <FileText size={16} className="text-blue-600" />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-gray-900 truncate">{f.file_name}</div>
                      <div className="text-[11px] text-gray-400">{f.file_type}</div>
                    </div>
                    <Download size={14} className="text-gray-400" />
                  </a>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {nestedDesign && (
        <DesignDrawer
          design={nestedDesign}
          company={company}
          contact={contact}
          onClose={() => setNestedDesign(null)}
          onUpdated={() => { setNestedDesign(null); setRefresh((r) => r + 1) }}
        />
      )}
      {nestedQuote && (
        <QuoteDrawer
          quote={nestedQuote}
          company={company}
          contact={contact}
          onClose={() => setNestedQuote(null)}
          onUpdated={() => { setNestedQuote(null); setRefresh((r) => r + 1) }}
        />
      )}
    </div>
  )
}

export default function ProposalsPage({ company, contact, onStartProposal, onOpenProject, deepLinkId, clearDeepLink }) {
  const [rows, setRows] = useState([])
  const [projectsByProposalId, setProjectsByProposalId] = useState({})
  const [designsByProposalId, setDesignsByProposalId] = useState({})
  const [quotesByProposalId, setQuotesByProposalId] = useState({})
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  // Default to list view on small screens (Kanban is unusable < ~640px)
  const [view, setView] = useState(() => (typeof window !== 'undefined' && window.matchMedia?.('(min-width: 640px)').matches ? 'kanban' : 'list'))

  useEffect(() => {
    if (!company?.id) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      const [propRes, projRes] = await Promise.all([
        supabase.from('proposals')
          .select('id, proposal_number, name, status, type, value_cents, quantity_est, deadline_at, lead_days, occasion, notes_for_client, proposal_heat, created_at, created_by_client, shipment_type, delivery_address_id, delivery_address_ids, owner_user_id, production_confirmed_at, recipient_contact_name, recipient_contact_phone, recipient_contact_email')
          .eq('company_id', company.id)
          .order('created_at', { ascending: false }),
        supabase.from('projects').select('id, project_number, name, stage, proposal_id').eq('company_id', company.id),
      ])
      if (cancelled) return
      const proposals = propRes.data ?? []
      setRows(proposals)
      const byPropId = {}
      for (const p of projRes.data ?? []) {
        if (p.proposal_id) byPropId[p.proposal_id] = p
      }
      setProjectsByProposalId(byPropId)

      // The team app tracks design progress on design_tasks (not proposals.status),
      // so we derive the journey stage from the proposal's designs + quotes too.
      const propIds = proposals.map((p) => p.id)
      if (propIds.length) {
        const [dRes, qRes] = await Promise.all([
          supabase.from('design_tasks').select('proposal_id, status').in('proposal_id', propIds),
          supabase.from('quotes').select('proposal_id, status').in('proposal_id', propIds),
        ])
        if (!cancelled) {
          const dByProp = {}, qByProp = {}
          for (const d of dRes.data ?? []) { if (d.proposal_id) (dByProp[d.proposal_id] = dByProp[d.proposal_id] || []).push(d) }
          for (const q of qRes.data ?? []) { if (q.proposal_id) (qByProp[q.proposal_id] = qByProp[q.proposal_id] || []).push(q) }
          setDesignsByProposalId(dByProp)
          setQuotesByProposalId(qByProp)
        }
      }
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [company?.id])

  // Opened from the Dashboard (Approve your quote / Review designs): open that proposal.
  useEffect(() => {
    if (!deepLinkId || !rows.length) return
    const match = rows.find((r) => r.id === deepLinkId)
    if (match) setSelected(match)
    clearDeepLink?.()
  }, [deepLinkId, rows]) // eslint-disable-line react-hooks/exhaustive-deps

  // If a proposal is "project" stage, clicking it should navigate to the Projects tab.
  const openProposalOrProject = (p) => {
    if (p.status === 'project' && projectsByProposalId[p.id] && onOpenProject) {
      onOpenProject(projectsByProposalId[p.id].id)
    } else {
      setSelected(p)
    }
  }

  if (loading) return <Spinner />

  return (
    <div className="space-y-6">
      <PageHeader
        title="Proposals"
        subtitle="Your pipeline — from inquiry to delivery."
        action={<PrimaryButton onClick={onStartProposal}><Plus size={16} />Start proposal</PrimaryButton>}
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No proposals yet"
          description="Kick off a new proposal and we'll get back to you."
          action={<PrimaryButton onClick={onStartProposal}><Plus size={16} />Start proposal</PrimaryButton>}
        />
      ) : (
        <>
          <div className="flex items-center justify-between">
            <div className="flex gap-1 bg-gray-100 rounded-lg p-1">
              <button
                onClick={() => setView('kanban')}
                className={`px-3 py-1.5 text-sm font-medium rounded-md inline-flex items-center gap-1.5 ${view === 'kanban' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-600'}`}
              >
                <LayoutGrid size={13} />Pipeline
              </button>
              <button
                onClick={() => setView('list')}
                className={`px-3 py-1.5 text-sm font-medium rounded-md inline-flex items-center gap-1.5 ${view === 'list' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-600'}`}
              >
                <ListIcon size={13} />List
              </button>
            </div>
          </div>

          {view === 'kanban' ? (
            <Kanban proposals={rows} projectsByProposalId={projectsByProposalId} designsByProposalId={designsByProposalId} quotesByProposalId={quotesByProposalId} onOpen={openProposalOrProject} />
          ) : (
            <Table
              columns={[
                { key: 'proposal_number', label: '#', render: (r) => <span className="text-gray-500">#{r.proposal_number}</span> },
                { key: 'name', label: 'Name', render: (r) => (
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-gray-900">{r.name || `Proposal ${r.proposal_number}`}</span>
                    {r.status === 'project' && projectsByProposalId[r.id] && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-green-700 bg-green-50 px-1.5 py-0.5 rounded-full">
                        <FolderKanban size={10} />Open project
                      </span>
                    )}
                  </div>
                ) },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                { key: 'value_cents', label: 'Value', render: (r) => <span className="text-gray-600">{formatCents(r.value_cents)}</span> },
                { key: 'deadline_at', label: 'Deadline', render: (r) => <span className="text-gray-500 text-xs"><Calendar size={12} className="inline mr-1" />{formatDate(r.deadline_at) || '—'}</span> },
              ]}
              rows={rows}
              onRowClick={openProposalOrProject}
            />
          )}
        </>
      )}

      {selected && (
        <ProposalDetail
          proposal={selected}
          company={company}
          contact={contact}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}
