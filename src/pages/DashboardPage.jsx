import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import {
  FileText, Receipt, Palette, FolderKanban, ArrowRight, Sparkles, Mail, Phone, PenLine,
  CheckCircle2, Truck, CalendarDays, Warehouse, Plus, RotateCw,
} from 'lucide-react'
import { Spinner, formatCents, formatDate } from '../components/ui'
import LoyaltyCard from '../components/LoyaltyCard'
import { BrandshopReportNudge } from '../components/BrandshopReportsWidget'
import PartnerPlanUpsell from '../components/PartnerPlanUpsell'
import GettingStarted from '../components/GettingStarted'
import { fetchPortalPlan } from '../lib/portalPlan'
import { hasPartnerPlan, planLabel } from '../lib/planBenefits'
import { fetchMerchCreditBalance } from '../lib/loyalty'
import { LOW_STOCK_THRESHOLD } from '../lib/stock'

// Dashboard (Dex, 2 Dec 2026 makeover, in the style of the proposal and project detail): open
// with what needs the customer now (quotes to approve, designs to review, briefs to finish,
// stock to restock), then the orders on their way, what is coming up and who to call.

// Project journey, same stages as the Projects tab.
const PROJECT_STEPS = [
  ['preparation', 'Preparing'],
  ['pending_invoice_payment', 'Pending payment'],
  ['in_production', 'In production'],
  ['in_transit', 'On its way'],
  ['delivered', 'Delivered'],
]
const DONE_STAGES = ['delivered', 'completed', 'cancelled']
const EVENT_DOT = {
  campaign: 'bg-blue-500', trade_show: 'bg-pink-500', seasonal: 'bg-amber-500', holiday: 'bg-red-500',
  meeting: 'bg-purple-500', deadline: 'bg-rose-600', other: 'bg-gray-400',
}

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const todayStr = () => new Date().toISOString().slice(0, 10)

export default function DashboardPage({ contact, company, navigate, openRecord, onOpenMyCatalogue }) {
  const open = (tab, id) => (openRecord && id ? openRecord(tab, id) : navigate(tab))
  const partner = hasPartnerPlan(company)

  // A new Plan customer's onboarding progress (Getting Started), shown until it's complete.
  const [plan, setPlan] = useState(null)
  useEffect(() => {
    if (!partner) return
    let cancelled = false
    fetchPortalPlan().then((d) => !cancelled && setPlan(d)).catch(() => {})
    return () => { cancelled = true }
  }, [company?.id, partner])

  const [data, setData] = useState(null)
  useEffect(() => {
    if (!company?.id) return
    let cancelled = false
    ;(async () => {
      const cid = company.id
      const [propRes, quoteRes, designRes, projRes, coRes, eventRes, stockRes, credit, myCatRes] = await Promise.all([
        supabase.from('proposals').select('id, proposal_number, name, status').eq('company_id', cid).not('status', 'in', '("denied","not_proceeding","completed","project")'),
        supabase.from('quotes').select('id, proposal_id, status, total_cents, created_at').eq('company_id', cid).eq('status', 'sent'),
        supabase.from('design_tasks').select('id, proposal_id, title, status').eq('company_id', cid).in('status', ['submitted', 'awaiting_brief']),
        supabase.from('projects').select('id, project_number, name, stage').eq('company_id', cid).not('stage', 'in', `(${DONE_STAGES.map((s) => `"${s}"`).join(',')})`).order('created_at', { ascending: false }),
        supabase.from('companies').select('am_user_id').eq('id', cid).single(),
        supabase.from('calendar_events').select('id, title, event_type, event_date, end_date').eq('company_id', cid).gte('event_date', todayStr()).order('event_date').limit(4),
        partner ? supabase.from('warehouse_inventory_client').select('id, product_name, variant, available_qty, incoming_qty').eq('company_id', cid) : Promise.resolve({ data: [] }),
        fetchMerchCreditBalance(cid).catch(() => 0),
        supabase.from('company_catalogue').select('id', { count: 'exact', head: true }).eq('company_id', cid),
      ])
      const projects = projRes.data ?? []
      // Expected delivery per project: the latest open item ETA (the order arrives when its last product does).
      let etaByProject = {}
      if (projects.length) {
        const { data: lines } = await supabase.from('project_line_items_client').select('project_id, eta, eta_confirmed, ata').in('project_id', projects.map((p) => p.id))
        for (const l of lines ?? []) {
          if (l.ata || !l.eta) continue
          const cur = etaByProject[l.project_id]
          if (!cur || String(l.eta) > String(cur.eta)) etaByProject[l.project_id] = { eta: l.eta, confirmed: !!l.eta_confirmed }
        }
      }
      let am = null
      if (coRes.data?.am_user_id) {
        const { data: u } = await supabase.from('users').select('full_name, email, phone, avatar_url').eq('id', coRes.data.am_user_id).single()
        am = u
      }
      if (cancelled) return
      setData({
        proposals: propRes.data ?? [],
        quotes: quoteRes.data ?? [],
        designs: designRes.data ?? [],
        projects,
        etaByProject,
        am,
        events: eventRes.data ?? [],
        stock: stockRes.data ?? [],
        credit: credit || 0,
        myCatalogueCount: myCatRes?.count ?? 0,
      })
    })()
    return () => { cancelled = true }
  }, [company?.id, partner])

  if (!data) return <Spinner />

  const proposalName = (id) => data.proposals.find((p) => p.id === id)?.name
  const proposalNum = (id) => data.proposals.find((p) => p.id === id)?.proposal_number

  // ── What needs the customer, most important first ──
  const actions = []
  for (const q of data.quotes) {
    actions.push({
      key: `q-${q.id}`, icon: Receipt, tone: 'blue',
      title: 'Approve your quote', subtitle: [proposalName(q.proposal_id), `${formatCents(q.total_cents)} incl. VAT`].filter(Boolean).join(' · '),
      cta: 'Review quote', run: () => (q.proposal_id ? open('proposals', q.proposal_id) : open('quotes', q.id)),
    })
  }
  const groupDesigns = (status) => {
    const byProp = {}
    for (const d of data.designs.filter((x) => x.status === status)) (byProp[d.proposal_id || `d-${d.id}`] ||= []).push(d)
    return Object.entries(byProp)
  }
  for (const [key, list] of groupDesigns('submitted')) {
    const propId = list[0].proposal_id
    actions.push({
      key: `d-${key}`, icon: Palette, tone: 'amber',
      title: list.length === 1 ? 'Review a design' : `Review ${list.length} designs`,
      subtitle: propId ? proposalName(propId) || `Proposal #${proposalNum(propId)}` : list[0].title,
      cta: 'Review', run: () => (propId ? open('proposals', propId) : open('designs', list[0].id)),
    })
  }
  for (const [key, list] of groupDesigns('awaiting_brief')) {
    const propId = list[0].proposal_id
    actions.push({
      key: `b-${key}`, icon: PenLine, tone: 'amber',
      title: list.length === 1 ? 'Finish a design brief' : `Finish ${list.length} design briefs`,
      subtitle: propId ? proposalName(propId) : list[0].title,
      cta: 'Finish brief', run: () => (propId ? open('proposals', propId) : open('designs', list[0].id)),
    })
  }
  const lowStock = data.stock.filter((s) => (s.available_qty ?? 0) < LOW_STOCK_THRESHOLD && !(s.incoming_qty > 0))
  if (lowStock.length) {
    const out = new Set(lowStock.filter((s) => (s.available_qty ?? 0) === 0).map((s) => s.product_name)).size
    actions.push({
      key: 'stock', icon: Warehouse, tone: out ? 'red' : 'amber',
      title: `Restock ${plural(new Set(lowStock.map((s) => s.product_name)).size, 'product')}`,
      subtitle: (() => { const names = [...new Set(lowStock.map((s) => s.product_name))]; return `${out ? `${out} out of stock · ` : ''}${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` })(),
      cta: 'Open warehouse', run: () => navigate('warehouse'),
    })
  }

  // ── Hero ──
  const firstName = contact?.first_name || company?.name || 'there'
  const quoteCount = data.quotes.length
  const designCount = data.designs.filter((d) => d.status === 'submitted').length
  const nowLine = actions.length === 0
    ? 'Everything is on track'
    : `${plural(actions.length, 'thing needs', 'things need')} you`
  const nextLine = actions.length === 0
    ? 'Nothing waits for you right now. We email you as soon as something does.'
    : [quoteCount && plural(quoteCount, 'quote') + ' to approve', designCount && plural(designCount, 'design') + ' to review', lowStock.length && 'stock to restock'].filter(Boolean).join(' · ') || 'Start with the first one below.'
  const first = actions[0]
  const upcoming = Object.entries(data.etaByProject).map(([id, e]) => ({ id, ...e })).filter((e) => String(e.eta) >= todayStr()).sort((a, b) => String(a.eta).localeCompare(String(b.eta)))
  const nextDelivery = upcoming[0]
  const facts = [
    ['Open proposals', data.proposals.length, () => navigate('proposals')],
    ['Orders in progress', data.projects.length, () => navigate('projects')],
    ['Next delivery', nextDelivery ? `${formatDate(nextDelivery.eta)}${nextDelivery.confirmed ? '' : '*'}` : 'None planned', () => (nextDelivery ? open('projects', nextDelivery.id) : navigate('projects'))],
    partner || data.credit > 0
      ? ['Credit to spend', formatCents(data.credit), () => document.getElementById('loyalty-card')?.scrollIntoView({ behavior: 'smooth' })]
      : ['Quotes to approve', quoteCount, () => navigate('quotes')],
  ]

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl bg-blue-600 text-white p-6 sm:p-8">
        <div className="relative z-10">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/70 flex items-center gap-2 flex-wrap">
            {planLabel(company) ? <span className="inline-flex items-center gap-1"><Sparkles size={11} />{planLabel(company)} Partner</span> : <span>Customer portal</span>}
            <span aria-hidden="true">·</span>{company?.name}
          </p>
          <h1 className="font-display uppercase text-[30px] sm:text-[40px] leading-none mt-3">{greeting()}, {firstName}</h1>
          <p className="text-lg sm:text-xl font-semibold mt-4">{nowLine}</p>
          <p className="text-sm text-white/80 mt-1">{nextLine}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            {first ? (
              <button onClick={first.run} className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-white text-blue-700 text-sm font-semibold hover:bg-blue-50">
                <first.icon size={16} />{first.title}<ArrowRight size={15} />
              </button>
            ) : (
              <button onClick={() => window.dispatchEvent(new Event('portal:start-proposal'))} className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-white text-blue-700 text-sm font-semibold hover:bg-blue-50">
                <Plus size={16} />Start a proposal<ArrowRight size={15} />
              </button>
            )}
          </div>
          <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-2">
            {facts.map(([label, value, onClick]) => (
              <button key={label} onClick={onClick} className="min-w-0 text-left rounded-xl bg-white/10 hover:bg-white/15 ring-1 ring-white/15 px-3.5 py-3 transition-colors">
                <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-white/65">{label}</span>
                <span className="block text-[17px] font-semibold mt-0.5 truncate">{value}</span>
              </button>
            ))}
          </div>
          {nextDelivery && !nextDelivery.confirmed && <p className="text-[11px] text-white/60 mt-2">* Expected date, not yet confirmed by the factory.</p>}
        </div>
        <div aria-hidden="true" className="absolute -right-24 -top-24 w-80 h-80 rounded-full bg-white/[0.06]" />
        <div aria-hidden="true" className="absolute -right-10 -bottom-32 w-72 h-72 rounded-full bg-white/[0.05]" />
      </section>

      <CoreActions
        partner={partner}
        myCatalogueCount={data.myCatalogueCount}
        stockCount={data.stock.length}
        onStart={() => window.dispatchEvent(new Event('portal:start-proposal'))}
        onReorder={() => (onOpenMyCatalogue ? onOpenMyCatalogue() : navigate('catalogue'))}
        onShip={() => navigate('warehouse')}
      />

      {!partner && <PartnerPlanUpsell variant="banner" />}
      {plan?.onboarding && <GettingStarted onboarding={plan.onboarding} navigate={navigate} />}
      <BrandshopReportNudge company={company} navigate={navigate} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <div className="lg:col-span-2 space-y-5">
          <NeedsYou actions={actions} />
          <OrdersInProgress projects={data.projects} etaByProject={data.etaByProject} onOpen={(id) => open('projects', id)} onAll={() => navigate('projects')} />
        </div>
        <div className="space-y-5">
          <AccountManager am={data.am} />
          <ComingUp events={data.events} onOpen={() => navigate('brand')} />
          <QuickLinks navigate={navigate} />
        </div>
      </div>

      <div id="loyalty-card" className="scroll-mt-20">
        <LoyaltyCard company={company} onUseCredit={() => navigate('proposals')} onBecomePartner={() => navigate('plan')} />
      </div>
    </div>
  )
}

function SectionTitle({ eyebrow, title, action }) {
  return (
    <div className="flex items-end justify-between gap-3 mb-3">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-600">{eyebrow}</p>
        <h2 className="font-display uppercase text-[22px] leading-none text-gray-900 mt-1">{title}</h2>
      </div>
      {action}
    </div>
  )
}

const TONE = {
  blue: 'bg-blue-50 text-blue-600',
  amber: 'bg-amber-50 text-amber-600',
  red: 'bg-red-50 text-red-600',
}

function NeedsYou({ actions }) {
  return (
    <section>
      <SectionTitle eyebrow="Your to-do" title={actions.length ? `${actions.length} ${actions.length === 1 ? 'thing needs' : 'things need'} you` : 'Nothing needs you'} />
      {actions.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-6 flex items-center gap-4">
          <span className="w-11 h-11 rounded-full bg-green-50 text-green-600 flex items-center justify-center shrink-0"><CheckCircle2 size={22} /></span>
          <div>
            <p className="text-sm font-semibold text-gray-900">You are all caught up</p>
            <p className="text-sm text-gray-500">Quotes to approve, designs to review and stock to restock show up here.</p>
          </div>
        </div>
      ) : (
        <ul className="bg-white rounded-2xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
          {actions.map((a) => (
            <li key={a.key}>
              <button onClick={a.run} className="w-full flex items-center gap-3 sm:gap-4 px-4 sm:px-5 py-4 text-left hover:bg-gray-50 transition-colors group">
                <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${TONE[a.tone]}`}><a.icon size={18} /></span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-semibold text-gray-900">{a.title}</span>
                  {a.subtitle && <span className="block text-sm text-gray-500 truncate">{a.subtitle}</span>}
                </span>
                <span className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-blue-600 text-white text-sm font-medium group-hover:bg-blue-700 shrink-0">
                  {a.cta}<ArrowRight size={14} />
                </span>
                <ArrowRight size={16} className="sm:hidden text-gray-400 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function OrdersInProgress({ projects, etaByProject, onOpen, onAll }) {
  return (
    <section>
      <SectionTitle
        eyebrow="On the way"
        title="Orders in progress"
        action={projects.length > 0 && <button onClick={onAll} className="text-sm font-medium text-blue-600 hover:text-blue-700 inline-flex items-center gap-1">All projects<ArrowRight size={14} /></button>}
      />
      {projects.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-6 flex items-center gap-4">
          <span className="w-11 h-11 rounded-full bg-gray-100 text-gray-400 flex items-center justify-center shrink-0"><FolderKanban size={20} /></span>
          <div>
            <p className="text-sm font-semibold text-gray-900">No orders in production</p>
            <p className="text-sm text-gray-500">Once you approve a quote and its designs, your order shows up here.</p>
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          {projects.slice(0, 4).map((p) => {
            const idx = Math.max(0, PROJECT_STEPS.findIndex(([id]) => id === p.stage))
            const eta = etaByProject[p.id]
            const dispute = p.stage === 'dispute'
            return (
              <button key={p.id} onClick={() => onOpen(p.id)} className="bg-white rounded-2xl border border-gray-200 hover:border-blue-300 hover:shadow-sm transition-all p-4 sm:p-5 text-left">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-gray-500">Project #{p.project_number}</p>
                    <p className="text-[15px] font-semibold text-gray-900 truncate">{p.name}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs text-gray-500 inline-flex items-center gap-1">{p.stage === 'in_transit' ? <Truck size={12} /> : <CalendarDays size={12} />}Expected</p>
                    <p className="text-sm font-semibold text-gray-900">{eta ? `${formatDate(eta.eta)}${eta.confirmed ? '' : '*'}` : 'Date follows'}</p>
                  </div>
                </div>
                {dispute ? (
                  <p className="mt-3 text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">We are sorting something out with you on this order.</p>
                ) : (
                  <ol className="mt-4 flex items-center gap-1.5" aria-label={`Stage: ${PROJECT_STEPS[idx][1]}`}>
                    {PROJECT_STEPS.map(([id, label], i) => (
                      <li key={id} className="flex-1 min-w-0">
                        <span className={`block h-1.5 rounded-full ${i <= idx ? 'bg-blue-600' : 'bg-gray-200'}`} />
                        <span className={`hidden sm:block mt-1.5 text-[11px] truncate ${i === idx ? 'font-semibold text-gray-900' : 'text-gray-400'}`}>{label}</span>
                      </li>
                    ))}
                  </ol>
                )}
                <p className="sm:hidden mt-2 text-xs font-semibold text-gray-900">{PROJECT_STEPS[idx][1]}</p>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}

function AccountManager({ am }) {
  return (
    <section className="bg-white rounded-2xl border border-gray-200 p-5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-600">Your account manager</p>
      {am ? (
        <>
          <div className="flex items-center gap-3 mt-3">
            <div className="w-14 h-14 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 font-semibold overflow-hidden shrink-0">
              {am.avatar_url ? <img src={am.avatar_url} alt="" className="w-full h-full object-cover" /> : am.full_name?.[0]?.toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-gray-900 truncate">{am.full_name}</p>
              <p className="text-sm text-gray-500">Here for every question</p>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            {am.email && <a href={`mailto:${am.email}`} className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 rounded-full bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"><Mail size={14} />Email</a>}
            {am.phone && <a href={`tel:${am.phone}`} className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 rounded-full border border-gray-200 text-gray-800 text-sm font-medium hover:bg-gray-50"><Phone size={14} />Call</a>}
          </div>
        </>
      ) : (
        <p className="text-sm text-gray-500 mt-3">Your account manager is assigned after your first proposal.</p>
      )}
    </section>
  )
}

function ComingUp({ events, onOpen }) {
  return (
    <section className="bg-white rounded-2xl border border-gray-200 p-5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-600">Coming up</p>
        <button onClick={onOpen} className="text-xs font-medium text-blue-600 hover:text-blue-700">Calendar</button>
      </div>
      {events.length === 0 ? (
        <div className="mt-3">
          <p className="text-sm text-gray-500">Add your events and campaigns, so we can plan the merch in time.</p>
          <button onClick={onOpen} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:text-blue-700"><Plus size={14} />Add an event</button>
        </div>
      ) : (
        <ul className="mt-3 space-y-3">
          {events.map((e) => {
            const d = new Date(`${e.event_date}T00:00:00`)
            return (
              <li key={e.id} className="flex items-center gap-3">
                <span className="w-11 shrink-0 rounded-lg bg-gray-50 ring-1 ring-gray-200 text-center py-1">
                  <span className="block text-[10px] font-semibold uppercase text-gray-500">{d.toLocaleDateString('en-GB', { month: 'short' })}</span>
                  <span className="block text-base font-semibold text-gray-900 leading-tight">{d.getDate()}</span>
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-gray-900 truncate">{e.title}</span>
                  <span className="text-xs text-gray-500 inline-flex items-center gap-1.5 capitalize">
                    <span className={`w-1.5 h-1.5 rounded-full ${EVENT_DOT[e.event_type] || EVENT_DOT.other}`} />{String(e.event_type || 'other').replace(/_/g, ' ')}
                  </span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

// The three things a customer comes to the portal to do, one click each from the
// dashboard. Re-ordering used to be a text link in the fourth card of the right
// column, worded "from your catalogue", that opened the generic product range.
function CoreActions({ partner, myCatalogueCount, stockCount, onStart, onReorder, onShip }) {
  const tiles = [
    { key: 'start', icon: Plus, title: 'Start a proposal', text: 'New merch, from an idea or a product', run: onStart },
    {
      key: 'reorder', icon: RotateCw, title: 'Re-order', run: onReorder,
      text: myCatalogueCount ? `${myCatalogueCount} product${myCatalogueCount === 1 ? '' : 's'} ready: same design, new quantity` : 'Order a product you had before again',
    },
    partner && { key: 'ship', icon: Truck, title: 'Ship from your warehouse', text: stockCount ? `Send stock to any address · ${stockCount} product${stockCount === 1 ? '' : 's'} in stock` : 'Send stock to any address', run: onShip },
  ].filter(Boolean)
  return (
    <section aria-label="Quick actions" className={`grid grid-cols-1 gap-3 ${tiles.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
      {tiles.map(({ key, icon: Icon, title, text, run }) => (
        <button
          key={key}
          onClick={run}
          className="group text-left bg-white rounded-2xl border border-gray-200 p-4 flex items-center gap-3.5 hover:border-blue-600 hover:shadow-sm active:scale-[0.99] transition"
        >
          <span className="w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0"><Icon size={20} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold text-gray-900">{title}</span>
            <span className="block text-xs text-gray-500 mt-0.5">{text}</span>
          </span>
          <ArrowRight size={16} className="text-gray-300 group-hover:text-blue-600 shrink-0" />
        </button>
      ))}
    </section>
  )
}

function QuickLinks({ navigate }) {
  // Re-order and Ship now live in the quick actions under the hero.
  const links = [
    ['All quotes', Receipt, 'quotes'],
    ['All proposals', FileText, 'proposals'],
  ]
  return (
    <section className="bg-white rounded-2xl border border-gray-200 p-2">
      {links.map(([label, Icon, tab]) => (
        <button key={tab} onClick={() => navigate(tab)} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-gray-800 hover:bg-gray-50">
          <Icon size={16} className="text-gray-400" />{label}<ArrowRight size={14} className="ml-auto text-gray-300" />
        </button>
      ))}
    </section>
  )
}
