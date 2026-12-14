import { useEffect, useState, lazy, Suspense } from 'react'
import { supabase } from '../lib/supabase'
import {
  LayoutDashboard, FileText, Receipt, Palette, FolderKanban,
  Warehouse, BookOpen, Store, Users, Settings as SettingsIcon, LogOut, Plus, Sparkles, FileSpreadsheet, Menu, X, Handshake, MessageSquarePlus
} from 'lucide-react'
// Pages load on demand. Eagerly importing all fourteen (plus the 1,800-line
// proposal wizard) meant every customer downloaded Brandshop, Warehouse and the
// wizard before anything rendered — even to read the one-screen Your Plan tab.
// Each page is its own chunk now; only the one being viewed is fetched.
const DashboardPage = lazy(() => import('../pages/DashboardPage'))
const SettingsPage = lazy(() => import('../pages/SettingsPage'))
const ProposalsPage = lazy(() => import('../pages/ProposalsPage'))
const QuotesPage = lazy(() => import('../pages/QuotesPage'))
const DesignsPage = lazy(() => import('../pages/DesignsPage'))
const ProjectsPage = lazy(() => import('../pages/ProjectsPage'))
const InvoicesPage = lazy(() => import('../pages/InvoicesPage'))
const WarehousePage = lazy(() => import('../pages/WarehousePage'))
const CataloguePage = lazy(() => import('../pages/CataloguePage'))
const ContactsPage = lazy(() => import('../pages/ContactsPage'))
const BrandshopPage = lazy(() => import('../pages/BrandshopPage'))
const BrandPage = lazy(() => import('../pages/BrandPage'))
const YourPlanPage = lazy(() => import('../pages/YourPlanPage'))
const MerchAuditPage = lazy(() => import('../pages/MerchAuditPage'))
const FeedbackPage = lazy(() => import('../pages/FeedbackPage'))
const StartProposalWizard = lazy(() => import('./StartProposalWizard'))
import { Spinner } from './ui'
import WhatsAppButton from './WhatsAppButton'
import ProposalDraftWidget from './ProposalDraftWidget'
import { readProposalDraft, clearProposalDraft, isDraftMeaningful } from '../lib/proposalDraft'
import { REORDER_EVENT } from '../lib/reorder'
import DraftChoiceDialog from './DraftChoiceDialog'

const tabs = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'plan', label: 'Your Plan', icon: Handshake },
  { id: 'proposals', label: 'Proposals', icon: FileText },
  { id: 'quotes', label: 'Quotes', icon: Receipt },
  { id: 'designs', label: 'Designs', icon: Palette },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'invoices', label: 'Invoices', icon: FileSpreadsheet },
  { id: 'brand', label: 'Brand', icon: Sparkles },
  { id: 'brandshop', label: 'Brandshop', icon: Store, requiresBrandshop: true },
  { id: 'warehouse', label: 'Warehouse', icon: Warehouse },
  { id: 'catalogue', label: 'Catalogue', icon: BookOpen },
  { id: 'contacts', label: 'Team', icon: Users },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
  { id: 'feedback', label: 'Feedback', icon: MessageSquarePlus },
]

// Tabs a URL / saved value may select. 'audit' has no nav entry but is a real page.
const KNOWN_TABS = new Set([...tabs.map((t) => t.id), 'audit'])
const TAB_STORAGE_KEY = 'portal.activeTab'

// Which tab to open on mount: ?tab= in the URL wins (deep links from emails,
// reloads), then the tab this browser tab was last on, then Dashboard.
function initialTab() {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('tab')
    if (fromUrl && KNOWN_TABS.has(fromUrl)) return fromUrl
    const saved = sessionStorage.getItem(TAB_STORAGE_KEY)
    if (saved && KNOWN_TABS.has(saved)) return saved
  } catch { /* storage or URL unavailable */ }
  return 'dashboard'
}

export default function Layout({ session, contact, company }) {
  // Team access: a warehouse-only team member gets the Warehouse tab and nothing else (the
  // database enforces the same — see portal_team_access in the team-app migrations).
  const warehouseOnly = contact?.portal_role === 'warehouse'
  const [activeTab, setActiveTab] = useState(() => (warehouseOnly ? 'warehouse' : initialTab()))
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardPrefill, setWizardPrefill] = useState(null) // optional pre-loaded item
  const [wizardPrefillMulti, setWizardPrefillMulti] = useState(null) // { items, form } — e.g. warehouse restock
  const [wizardResume, setWizardResume] = useState(null)   // draft snapshot to resume from
  const [wizardStartAt, setWizardStartAt] = useState(null) // step id to open on ('review' for a re-order)
  // A second proposal opened while another is still in progress runs without
  // autosave, so it never overwrites the one the customer already started.
  const [wizardDetached, setWizardDetached] = useState(false)
  const [draftChoice, setDraftChoice] = useState(null)     // pending open request while a draft exists
  const [catalogueView, setCatalogueView] = useState(() => {
    try { return new URLSearchParams(window.location.search).get('view') === 'mine' ? 'mine' : null } catch { return null }
  })
  const [draft, setDraft] = useState(null)                 // in-progress proposal draft
  const [refreshKey, setRefreshKey] = useState(0)
  const [deepLink, setDeepLink] = useState(null) // { tab, id, review }

  // Read any saved draft on mount / when company changes
  useEffect(() => {
    if (!company?.id) return
    setDraft(readProposalDraft(company.id))
  }, [company?.id])

  // Poll while wizard is open: when it saves, we want to refresh the widget when it closes
  useEffect(() => {
    if (wizardOpen || !company?.id) return
    setDraft(readProposalDraft(company.id))
  }, [wizardOpen, company?.id, refreshKey])

  // Read deep-link params from URL on first load: ?tab=projects&id=<uuid>&review=<token>
  // (the tab itself is picked up by initialTab; this only handles id / review).
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      const tab = params.get('tab')
      const id = params.get('id')
      const review = params.get('review')
      if (tab && KNOWN_TABS.has(tab) && (id || review)) setDeepLink({ tab, id, review })
    } catch { /* ignore */ }
  }, [])

  // Keep the current tab in the URL and in sessionStorage so a reload, or the
  // app remounting, comes back to the same page instead of the Dashboard.
  // Only ?tab= is kept: id / review are one-shot and are dropped here.
  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      // Keep ?sub= on Settings (e.g. the direct-debit return link lands on Settings › Billing).
      const sub = activeTab === 'settings' ? url.searchParams.get('sub') : null
      const view = activeTab === 'catalogue' && catalogueView === 'mine' ? '&view=mine' : ''
      url.search = activeTab === 'dashboard' ? '' : `?tab=${activeTab}${sub ? `&sub=${encodeURIComponent(sub)}` : ''}${view}`
      window.history.replaceState({}, '', url.toString())
      sessionStorage.setItem(TAB_STORAGE_KEY, activeTab)
    } catch { /* ignore */ }
  }, [activeTab, catalogueView])

  // Brandshop is always visible now — non-partners see a Partnership Plan upsell
  // inside the tab (the goal is to drive them onto a plan), rather than hiding it.
  const visibleTabs = warehouseOnly ? tabs.filter((t) => t.id === 'warehouse') : tabs

  // Every way into the wizard goes through launch(). It used to start a fresh session
  // that autosaved over whatever proposal was already in progress, so clicking
  // Re-order (or Start proposal) silently threw away a half-written proposal.
  const launch = ({ prefill = null, multi = null, resume = null, startAt = null, detached = false } = {}) => {
    setWizardPrefill(prefill)
    setWizardPrefillMulti(multi)
    setWizardResume(resume)
    setWizardStartAt(startAt)
    setWizardDetached(detached)
    setWizardOpen(true)
  }
  // If a proposal is already in progress, ask what to do with it first.
  const guardedLaunch = (request) => {
    const existing = company?.id ? readProposalDraft(company.id) : null
    if (existing && isDraftMeaningful(existing)) { setDraftChoice({ request, draft: existing }); return }
    launch(request)
  }
  const openWizard = () => guardedLaunch({})
  const openWizardWithItem = (prefilled) => guardedLaunch({ prefill: prefilled })
  const openWizardWithItems = (items, form) => guardedLaunch({ multi: { items, form } })
  // A re-order skips the questions it has already answered and opens on Check & send.
  const openQuickReorder = (items, form) => guardedLaunch({ multi: { items, form }, startAt: 'review' })
  const resumeWizardFromDraft = () => launch({ resume: draft })
  const discardDraft = () => { clearProposalDraft(company?.id); setDraft(null) }
  const openMyCatalogue = () => { setCatalogueView('mine'); setDeepLink(null); setActiveTab('catalogue') }

  const navigateTo = (tab, id) => {
    setDeepLink(id ? { tab, id } : null)
    setActiveTab(tab)
  }
  const clearDeepLink = () => setDeepLink(null)
  // The Dashboard's empty-state button opens the wizard without needing a prop chain.
  useEffect(() => {
    const onStart = () => openWizard()
    const onReorder = (e) => openQuickReorder(e.detail?.items || [], e.detail?.form || {})
    window.addEventListener('portal:start-proposal', onStart)
    window.addEventListener(REORDER_EVENT, onReorder)
    return () => {
      window.removeEventListener('portal:start-proposal', onStart)
      window.removeEventListener(REORDER_EVENT, onReorder)
    }
  })
  const linkId = (tab) => (deepLink?.tab === tab ? deepLink.id : null)

  const renderContent = () => {
    if (warehouseOnly) return <WarehousePage company={company} contact={contact} warehouseOnly />
    switch (activeTab) {
      case 'dashboard': return <DashboardPage key={refreshKey} session={session} contact={contact} company={company} navigate={setActiveTab} openRecord={navigateTo} onOpenMyCatalogue={openMyCatalogue} />
      case 'proposals': return <ProposalsPage key={refreshKey} company={company} contact={contact} onStartProposal={openWizard} onOpenProject={(id) => navigateTo('projects', id)} deepLinkId={linkId('proposals')} clearDeepLink={clearDeepLink} />
      case 'quotes': return <QuotesPage key={refreshKey} company={company} contact={contact} deepLinkId={linkId('quotes')} clearDeepLink={clearDeepLink} />
      case 'designs': return <DesignsPage key={refreshKey} company={company} contact={contact} deepLinkId={linkId('designs')} clearDeepLink={clearDeepLink} />
      case 'projects': return <ProjectsPage company={company} contact={contact} deepLinkId={linkId('projects')} deepLinkReview={deepLink?.tab === 'projects' ? deepLink?.review : null} clearDeepLink={clearDeepLink} />
      case 'invoices': return <InvoicesPage company={company} contact={contact} />
      case 'brand': return <BrandPage company={company} contact={contact} onStartProposalWithItems={openWizardWithItems} />
      case 'brandshop': return <BrandshopPage company={company} contact={contact} />
      case 'warehouse': return <WarehousePage company={company} contact={contact} onStartProposalWithItems={openWizardWithItems} />
      case 'catalogue': return <CataloguePage company={company} contact={contact} onStartProposalWithItem={openWizardWithItem} onStartProposalWithItems={openWizardWithItems} view={catalogueView} onViewChange={setCatalogueView} />
      case 'contacts': return <ContactsPage company={company} contact={contact} />
      case 'settings': return <SettingsPage company={company} contact={contact} />
      case 'feedback': return <FeedbackPage company={company} deepLinkId={linkId('feedback')} clearDeepLink={clearDeepLink} />
      case 'plan': return <YourPlanPage key={refreshKey} company={company} navigate={setActiveTab} />
      // The Merch Questionnaire has no nav entry of its own — it's reached from Your Plan / Getting Started.
      case 'audit': return <MerchAuditPage company={company} navigate={setActiveTab} />
      default: return null
    }
  }

  const contactName = [contact?.first_name, contact?.last_name].filter(Boolean).join(' ') || session.user.email
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  // Close the mobile nav whenever the active tab changes
  useEffect(() => { setMobileNavOpen(false) }, [activeTab])
  const activeLabel = visibleTabs.find((t) => t.id === activeTab)?.label || ''

  return (
    <div className="min-h-screen flex">
      {/* MOBILE TOP BAR (md:hidden) */}
      <header className="md:hidden fixed top-0 inset-x-0 z-30 bg-black text-white h-14 flex items-center px-3 gap-2">
        <button
          onClick={() => setMobileNavOpen(true)}
          className="p-2 -ml-2 text-white/80 hover:bg-white/10 rounded-lg"
          aria-label="Open menu"
        >
          <Menu size={20} />
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-bold text-white leading-tight">{activeLabel || 'Custom95'}</div>
          <div className="text-[11px] text-white/50 truncate leading-tight">{company?.name || 'Customer Portal'}</div>
        </div>
        {!warehouseOnly && <button
          onClick={openWizard}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-600 text-white rounded-md text-xs font-bold hover:bg-blue-700 active:scale-[0.97] transition-transform duration-150"
        >
          <Plus size={13} />New
        </button>}
      </header>

      {/* MOBILE NAV OVERLAY */}
      {mobileNavOpen && (
        <div className="md:hidden fixed inset-0 z-40 bg-black/40" onClick={() => setMobileNavOpen(false)} />
      )}

      {/* SIDEBAR — fixed on desktop, slide-out on mobile */}
      <aside
        className={`fixed top-0 left-0 z-50 w-64 md:w-56 h-full bg-black text-white flex flex-col transition-transform md:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        <div className="p-5 flex items-start justify-between">
          <div className="min-w-0">
            {/* Supplied wordmark artwork — never retype or redraw it. */}
            <img src="/brand/logo-wordmark-white.svg" alt="Custom95" className="h-5 w-auto" />
            <p className="text-xs text-white/50 mt-2 truncate">{company?.name || 'Customer Portal'}</p>
          </div>
          <button
            onClick={() => setMobileNavOpen(false)}
            className="md:hidden -mr-1 text-white/50 hover:text-white p-1"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>

        {!warehouseOnly && <div className="px-3 pt-3">
          <button
            onClick={() => { setMobileNavOpen(false); openWizard() }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-bold hover:bg-blue-700 active:scale-[0.97] transition-[background-color,transform] duration-150"
          >
            <Plus size={16} />Start proposal
          </button>
        </div>}

        <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
          {visibleTabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                activeTab === id
                  ? 'bg-blue-600 text-white'
                  : 'text-white/75 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>

        <div className="p-3 border-t border-white/15">
          <div className="flex items-center gap-3 px-3 py-2">
            <div className="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center text-white text-xs font-bold">
              {contactName?.[0]?.toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-white truncate">{contactName}</p>
              <p className="text-xs text-white/50 truncate">{session.user.email}</p>
            </div>
            <button
              onClick={() => supabase.auth.signOut()}
              className="text-white/50 hover:text-white"
              title="Sign out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0 md:ml-56 pt-14 md:pt-0">
        <div className="p-4 sm:p-6 max-w-7xl">
          <Suspense fallback={<div className="py-20 flex justify-center"><Spinner /></div>}>
            {renderContent()}
          </Suspense>
        </div>
      </main>

      {!warehouseOnly && <WhatsAppButton url={company?.whatsapp_group_url} />}

      {/* In-progress proposal pill (hidden while the wizard itself is open) */}
      {!warehouseOnly && !wizardOpen && draft && (
        <ProposalDraftWidget
          draft={draft}
          company={company}
          onResume={resumeWizardFromDraft}
          onDiscard={discardDraft}
        />
      )}

      {wizardOpen && (
        <Suspense fallback={null}>
        <StartProposalWizard
          company={company}
          contact={contact}
          prefillItem={wizardPrefill}
          prefillItems={wizardPrefillMulti?.items}
          prefillForm={wizardPrefillMulti?.form}
          resumeDraft={wizardResume}
          startAt={wizardStartAt}
          persistDraft={!wizardDetached}
          onClose={() => {
            setWizardOpen(false)
            setWizardPrefill(null)
            setWizardPrefillMulti(null)
            setWizardResume(null)
            setWizardStartAt(null)
            setWizardDetached(false)
            // The wizard saves on every change, so re-read whatever it left behind
            if (company?.id) setDraft(readProposalDraft(company.id))
          }}
          onCreated={(info) => {
            setRefreshKey((k) => k + 1)
            // A re-order priced from My Catalogue already has its quote sent — take the
            // customer straight to it instead of the proposals list.
            setActiveTab(info?.quoteSent ? 'quotes' : 'proposals')
            setWizardPrefill(null)
            setWizardPrefillMulti(null)
            setWizardResume(null)
            setWizardStartAt(null)
            setWizardDetached(false)
            // A separate proposal sent while another was in progress leaves that one saved.
            setDraft(company?.id ? readProposalDraft(company.id) : null)
          }}
        />
        </Suspense>
      )}

      {draftChoice && (
        <DraftChoiceDialog
          draft={draftChoice.draft}
          request={draftChoice.request}
          onCancel={() => setDraftChoice(null)}
          onContinue={(merged) => { setDraftChoice(null); launch({ resume: merged }) }}
          onSeparate={() => { const r = draftChoice.request; setDraftChoice(null); launch({ ...r, detached: true }) }}
          onStartOver={() => { const r = draftChoice.request; setDraftChoice(null); discardDraft(); launch(r) }}
        />
      )}
    </div>
  )
}
