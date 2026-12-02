import { useEffect, useState } from 'react'
import {
  Lock, ArrowRight, LogIn, LayoutDashboard, FilePlus2, FileText, Receipt, Palette, FolderKanban,
  Warehouse, Truck, BookOpen, Sparkles, Users, FileSpreadsheet, ShieldCheck,
} from 'lucide-react'

// Customer portal onboarding guide (Dex, 2 Dec 2026): /onboarding, behind a simple password
// ("c95.com", checked as a SHA-256 hash), the same light gate as the Porta supplier guide. It keeps
// the guide off search engines; it is not a security boundary. The screenshots in
// /onboarding/*.jpg show the "Mollie" demo account only (Dex chose that, 2 Dec 2026).
// Screenshots: 1280 px wide desktop captures at 2x. Markers are placed in % of the image, so they
// stay on the right spot at any width. Retake them when a screen changes.

const HASH = '03a24c0ea62f5e4fe8f1408643eca1612b6c7a72db7c8d1fdcb0280c0f2dab3c'
const KEY = 'portal-onboarding-ok'
const img = (f) => `/onboarding/${f}`

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export default function Onboarding() {
  const [ok, setOk] = useState(() => { try { return localStorage.getItem(KEY) === HASH } catch { return false } })
  useEffect(() => { document.title = 'Portal guide · Custom95' }, [])
  return ok ? <Guide /> : <Gate onOk={() => setOk(true)} />
}

function Gate({ onOk }) {
  const [pw, setPw] = useState('')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null)
    try {
      if ((await sha256(pw.trim())) === HASH) {
        try { localStorage.setItem(KEY, HASH) } catch { /* remember only when the browser allows */ }
        onOk()
      } else setErr('That password is not right. Ask your Custom95 account manager for it.')
    } catch { setErr('This browser cannot check the password. Try another browser.') }
    setBusy(false)
  }
  return (
    <div className="min-h-dvh bg-gray-50 flex flex-col items-center justify-center px-4 py-10">
      <img src="/brand/logo-wordmark-black.svg" alt="Custom95" className="h-7 mb-8" />
      <form onSubmit={submit} className="w-full max-w-sm bg-white border border-gray-200 rounded-xl shadow-xs p-6">
        <p className="eyebrow mb-1">Customer portal</p>
        <h1 className="text-[22px] font-semibold text-gray-900">Portal guide</h1>
        <p className="text-sm text-gray-600 mt-1">Enter the password from your account manager.</p>
        <label className="block text-xs font-semibold text-gray-700 mt-5 mb-1" htmlFor="pw">Password</label>
        <input id="pw" type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="off"
          className="w-full h-11 rounded-md border border-gray-300 bg-white px-3 text-[16px]" />
        {err && <p role="alert" className="text-sm text-red-700 mt-2">{err}</p>}
        <button disabled={busy || !pw.trim()} className="mt-4 w-full h-11 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-60">
          <Lock size={16} /> Open the guide
        </button>
      </form>
    </div>
  )
}

// ── Content ───────────────────────────────────────────────────────────────

const FLOW = [
  ['Request', 'Start a proposal'],
  ['Quote', 'Approve the price'],
  ['Design', 'Approve the mock-ups'],
  ['Production', 'We make your merch'],
  ['Delivery', 'Track it to your door'],
  ['Reorder', 'Stock and repeat orders'],
]

const TIPS = [
  'Start every new order with Start proposal, so everything about it stays in one place.',
  'Give us your deadline: the date the merch must be with you, not the date of the event.',
  'Approve your quote as soon as it looks right. Design starts after approval.',
  'Review designs in the portal. Approve, or tell us exactly what to change.',
  'Check the delivery address on every proposal before you approve.',
  'Questions? Email or call your account manager. Their details are on every proposal.',
]

const SECTIONS = [
  {
    id: 'sign-in', icon: LogIn, title: 'Sign in',
    intro: 'There is no password. You sign in with a code that we email you. Your account manager invites you first.',
    shots: [{ src: '01-signin.jpg', alt: 'Sign-in screen', small: true }],
    steps: [
      'Go to portal.custom95.com and enter your work email, the address your account manager invited.',
      'Click Send sign-in code. Type the 6-digit code from the email and sign in.',
    ],
    tips: [
      'No code? Check your spam folder, then ask for a new code. Always use the code from the newest email: older codes stop working.',
      'Your company email filter opened the link before you did? Use the 6-digit code instead of the link.',
    ],
  },
  {
    id: 'dashboard', icon: LayoutDashboard, title: 'Dashboard: your overview',
    intro: 'The Dashboard shows where everything stands, the credit you have saved and who to contact.',
    shots: [{ src: '02-dashboard.jpg', alt: 'Dashboard' }],
    steps: [
      'Start proposal: the button for every new order, on every page.',
      'Your open proposals, quotes, designs and projects. The menu on the left opens each list.',
      'Partners: your loyalty credit. Click Use in a proposal to take it off your next order.',
      'Recent activity: the latest quotes, designs and proposals.',
      'Your account manager, one email away.',
    ],
  },
  {
    id: 'start', icon: FilePlus2, title: '1 · Request: start a proposal',
    intro: 'A proposal is your request: what you need, for which occasion and by when. It takes about 3 minutes. We reply with a quote.',
    shots: [{ src: '03-wizard.jpg', alt: 'Start a new proposal', medium: true }],
    steps: [
      'Five short steps: Basics, Items, Delivery, Team and Review.',
      'Give it a name you will recognise, for example "Onboarding kit Q1".',
      'Choose the occasion.',
      'The brief: your brand tone, must-haves and examples you like.',
      'Your deadline: the date the merch must be with you.',
      'Click Next. In Items, pick products from our catalogue or your own catalogue, or describe something new.',
    ],
    tips: [
      'In Delivery you choose one address, a list of recipients, or storage in our warehouse.',
      'Not finished? Your draft is saved in this browser, so you can continue later.',
    ],
  },
  {
    id: 'proposals', icon: FileText, title: 'Your proposals',
    intro: 'Every proposal moves from inquiry to project. Proposals shows them all, sorted by stage.',
    shots: [{ src: '04-proposals.jpg', alt: 'Proposals' }],
    steps: [
      'Pipeline shows the stages side by side. List shows them in one table.',
      'Inquiry: we are preparing your quote.',
      'Click a proposal to open it.',
      'Design approval: designs are waiting for you.',
    ],
  },
  {
    id: 'proposal', icon: FileText, title: 'Inside a proposal',
    intro: 'A proposal opens with what it needs from you. If the blue button is there, that is your next step.',
    shots: [{ src: '05-proposal.jpg', alt: 'A proposal' }],
    steps: [
      'Your next step, for example Review and approve your quote, Review 3 designs or Finish your design brief.',
      'Your deadline, your merch, the quote amount (excl. VAT) and the estimated delivery.',
      'Where we are: the 5 stages from inquiry to project.',
      'A personal note from your account manager.',
      'Your merch: every product with its mock-up, colour, quantity and price. A product that needs you has an orange outline.',
    ],
    tips: [
      'Need one more product? Click Add item to proposal at the end of the list.',
      'Delivery address and your Custom95 team are at the bottom of the proposal.',
    ],
  },
  {
    id: 'quote', icon: Receipt, title: '2 · Quote: approve the price',
    intro: 'The quote shows every product, quantity and price, and the total with VAT. Our designers start once you accept it.',
    shots: [{ src: '06-quote.jpg', alt: 'A quote', medium: true }],
    steps: [
      'The quote status and payment terms.',
      'Every product with its colour, decoration, quantity and unit price.',
      'The subtotal, the VAT and the total.',
      'Click Accept quote. By accepting you agree to the Custom95 terms and conditions.',
      'Something is not right? Click Decline and tell us why. We send you a new quote.',
    ],
    tips: ['All quotes, open and accepted, are also under Quotes in the menu.'],
  },
  {
    id: 'designs', icon: Palette, title: '3 · Design: review your mock-ups',
    intro: 'Our designers make a mock-up of every product: your logo on the real product. Nothing goes into production until you approve it.',
    shots: [
      { src: '07-designs.jpg', alt: 'Designs' },
      { src: '08-design-review.jpg', alt: 'Reviewing a design', medium: true },
    ],
    steps: [
      'Needs your attention: designs waiting for you. Click Open first to start with the oldest.',
      'Needs action shows only the designs that wait for you.',
      'Click a design to open it. You can also open it from its proposal.',
      'The latest mock-up. Look at the logo size, the position and the colours.',
      'Approve: one click, and the design is final.',
      'Request revision: describe the changes. We send a new version.',
      'Not right: we start over with a new direction.',
      'Attach your logo files or other brand assets for the designer.',
    ],
    tips: ['Your logos, fonts and guidelines in Brand › Branding are reused for every new design.'],
  },
  {
    id: 'projects', icon: FolderKanban, title: '4 · Production and 5 · Delivery',
    intro: 'Once the quote and designs are approved, your proposal becomes a project. Here you follow every product from the factory to your door.',
    shots: [{ src: '09-project.jpg', alt: 'A project' }],
    steps: [
      'Where your merch is now and what happens next.',
      'Expected delivery, your merch, the order value (excl. VAT) and the payment status.',
      'The 6 stages: preparing, pending payment, in production, in transit, delivered, completed.',
      'Per product: ordered, in production, on its way, delivered. Click Track for the courier tracking page.',
      'Delivery: your deadline and the address.',
      'Payment: the invoice and the payment terms.',
    ],
    tips: ['A date with * is our estimate. We update it as soon as the factory confirms.'],
  },
  {
    id: 'warehouse', icon: Warehouse, title: '6 · Stock in our warehouse',
    intro: 'Partners can keep merch in our warehouse and ship it whenever they need it: to an office, an event or a new hire.',
    shots: [
      { src: '10-warehouse.jpg', alt: 'Warehouse' },
      { src: '11-shipment.jpg', alt: 'Request a shipment', medium: true },
    ],
    steps: [
      'Request shipment: send stock to any address.',
      'Restock: reorder products that are running low.',
      'Running low and out of stock warnings, with a Restock button.',
      'Inventory, your requests, shipments, shipping costs and every stock movement.',
      'Incoming stock with the expected date.',
      'Four steps: items, address, shipping and price, review.',
      'Click + to add a product and choose how many.',
      'Your cart shows what goes in this shipment.',
      'Click Next to choose the address. You see the shipping price before you send the request.',
    ],
  },
  {
    id: 'catalogue', icon: BookOpen, title: 'Reorder from your catalogue',
    intro: 'Every design you approved is saved in My catalogue. Reorder it in a few clicks, with the same volume pricing.',
    shots: [{ src: '12-mycatalogue.jpg', alt: 'My catalogue' }],
    steps: [
      'My catalogue: your own products. Browse all: our full catalogue with prices, lead times and shipping estimates.',
      'Search your designs.',
      'Click a product to reorder it: choose the quantity and add it to a proposal. The approved design stays exactly the same.',
      'The price per piece at the largest quantity. Bigger orders cost less per piece.',
    ],
  },
  {
    id: 'brand', icon: Sparkles, title: 'Brand: your calendar and brand files',
    intro: 'Plan the moments you need merch for, and keep your brand files in one place.',
    shots: [{ src: '13-brand.jpg', alt: 'Brand calendar' }],
    steps: [
      'Calendar: your campaigns, trade shows, holidays and deadlines for the year.',
      'Branding: your logos, fonts, guidelines and photos. Our designers use them for every design.',
      'Click Add event to add a moment you need merch for.',
      'Filter the calendar by type.',
    ],
  },
  {
    id: 'team', icon: Users, title: 'Your team',
    intro: 'Invite colleagues, so everyone who orders merch has their own login.',
    shots: [{ src: '14-team.jpg', alt: 'Team' }],
    steps: [
      'Click Add team member, enter their name and email. They get an invitation.',
      'Portal access: this colleague can sign in.',
      'Warehouse-only access: a colleague sees only the stock you share and can request shipments. No invoices, designs or settings.',
      'Department allowances: one pool per department, for example 100 hoodies for Events.',
    ],
  },
  {
    id: 'invoices', icon: FileSpreadsheet, title: 'Invoices and your plan',
    intro: 'Invoices shows every invoice from Custom95, open and paid. Download the PDF any time.',
    shots: [],
    steps: [
      'Invoices: what is open, what is paid, and the PDF of every invoice.',
      'Your Plan: your Partnership Plan and what it includes, such as warehousing, fulfilment and 2.5% loyalty credit. Not a partner yet? See the plans there.',
      'Settings: your company details, addresses and billing.',
    ],
  },
]

const FAQ = [
  ['I did not get the sign-in code.', 'Check your spam folder and that you typed the address your account manager invited. Ask for a new code and use the newest email. Still nothing? Email your account manager.'],
  ['Can I change a proposal after I sent it?', 'Yes. Add products with Add item to proposal, or tell your account manager what to change. After you accept the quote, changes go through your account manager.'],
  ['When does production start?', 'When the quote and all designs are approved. For some orders we ask for payment first: the project then shows Pending payment.'],
  ['Who sees what I do in the portal?', 'Only your colleagues with portal access and the Custom95 team.'],
  ['Something is not clear or does not work.', 'Click Feedback in the menu, or email your account manager.'],
]

// ── Guide ─────────────────────────────────────────────────────────────────

function Guide() {
  return (
    <div className="min-h-dvh bg-gray-50">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-gray-200">
        <div className="max-w-6xl mx-auto h-14 px-4 flex items-center gap-3">
          <img src="/brand/logo-wordmark-black.svg" alt="Custom95" className="h-5" />
          <span className="text-sm text-gray-500 hidden sm:inline">Customer portal guide</span>
          <a href="/" className="ml-auto inline-flex items-center gap-1.5 h-9 px-3 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">Open the portal <ArrowRight size={15} /></a>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 md:flex md:gap-10">
        <nav aria-label="Guide sections" className="hidden md:block w-56 shrink-0">
          <ol className="sticky top-20 py-8 space-y-0.5 text-sm">
            <li><a href="#start-here" className="block px-2 py-1.5 rounded-md text-gray-700 hover:bg-gray-100">Start here</a></li>
            {SECTIONS.map((s) => <li key={s.id}><a href={`#${s.id}`} className="block px-2 py-1.5 rounded-md text-gray-700 hover:bg-gray-100">{s.title}</a></li>)}
            <li><a href="#faq" className="block px-2 py-1.5 rounded-md text-gray-700 hover:bg-gray-100">Questions</a></li>
          </ol>
        </nav>

        <main className="min-w-0 flex-1 py-8 pb-24">
          <section id="start-here" className="scroll-mt-20">
            <p className="eyebrow mb-2">Customer portal</p>
            <h1 className="font-display uppercase text-[34px] md:text-[44px] leading-none text-gray-900">Welcome to your portal</h1>
            <p className="text-[17px] text-gray-700 mt-4 max-w-2xl">The portal is where you order and follow all your Custom95 merch: request a proposal, approve quotes and designs, track production and delivery, manage stock in our warehouse and reorder. This guide takes 10 minutes.</p>

            <div className="mt-8 bg-white border border-gray-200 rounded-xl p-5">
              <p className="text-[15px] font-semibold text-gray-900">Every order, the same 6 steps</p>
              <ol className="mt-4 grid grid-cols-3 md:grid-cols-6 gap-3">
                {FLOW.map(([t, d], i) => (
                  <li key={t} className="flex flex-col items-center text-center">
                    <span className="w-9 h-9 rounded-full bg-blue-600 text-white text-sm font-semibold flex items-center justify-center">{i + 1}</span>
                    <span className="mt-1.5 text-sm font-semibold text-gray-900">{t}</span>
                    <span className="text-xs text-gray-500 leading-snug">{d}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="mt-5 bg-white border border-gray-200 rounded-xl p-5">
              <p className="text-[15px] font-semibold text-gray-900 flex items-center gap-2"><ShieldCheck size={18} className="text-blue-600" /> 6 tips for a smooth order</p>
              <ol className="mt-3 space-y-2">
                {TIPS.map((r, i) => (
                  <li key={r} className="flex gap-3 text-[15px] text-gray-800">
                    <span className="w-6 h-6 shrink-0 rounded-full bg-gray-100 text-gray-700 text-xs font-semibold flex items-center justify-center">{i + 1}</span>{r}
                  </li>
                ))}
              </ol>
            </div>

            <div className="md:hidden mt-5 bg-white border border-gray-200 rounded-xl p-4">
              <p className="text-sm font-semibold text-gray-900 mb-2">In this guide</p>
              <ol className="grid grid-cols-1 gap-0.5 text-sm">
                {SECTIONS.map((s) => <li key={s.id}><a href={`#${s.id}`} className="flex items-center justify-between py-2 text-gray-700 border-b border-gray-100 last:border-0">{s.title}<ArrowRight size={14} className="text-gray-400" /></a></li>)}
              </ol>
            </div>
          </section>

          {SECTIONS.map((s) => <Section key={s.id} s={s} />)}

          <section id="faq" className="scroll-mt-20 mt-16">
            <h2 className="text-[24px] font-semibold tracking-[-0.01em] text-gray-900">Questions</h2>
            <div className="mt-4 divide-y divide-gray-200 bg-white border border-gray-200 rounded-xl">
              {FAQ.map(([q, a]) => (
                <details key={q} className="group px-5 py-4">
                  <summary className="cursor-pointer list-none flex items-center justify-between gap-3 text-[15px] font-medium text-gray-900">{q}<span className="text-gray-400 group-open:rotate-90 transition-transform">›</span></summary>
                  <p className="text-[15px] text-gray-700 mt-2">{a}</p>
                </details>
              ))}
            </div>
            <a href="/" className="mt-8 inline-flex items-center gap-2 h-12 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[15px] font-medium">Open the portal and sign in <ArrowRight size={18} /></a>
          </section>
        </main>
      </div>
    </div>
  )
}

// Steps are numbered across all screenshots of a section, in order, so marker n matches step n.
function Section({ s }) {
  const Icon = s.icon
  let n = 0
  const shots = s.shots.map((sh) => ({ ...sh, marks: (MARKS[sh.src] || []).map((m) => [...m, ++n]) }))
  let k = 0
  const groups = shots.map((sh) => ({ sh, steps: sh.marks.map(() => s.steps[k++]) }))
  const rest = s.steps.slice(k)
  const stepOffset = (gi) => groups.slice(0, gi).reduce((a, g) => a + g.steps.length, 0)
  return (
    <section id={s.id} className="scroll-mt-20 mt-16">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0"><Icon size={20} /></span>
        <h2 className="text-[22px] md:text-[26px] leading-tight font-semibold tracking-[-0.01em] text-gray-900">{s.title}</h2>
      </div>
      <p className="text-[16px] text-gray-700 mt-3 max-w-2xl">{s.intro}</p>

      {groups.map((g, gi) => (
        <div key={g.sh.src} className={`mt-6 grid gap-6 items-start ${g.sh.small || g.sh.medium ? 'lg:grid-cols-[minmax(0,auto)_minmax(0,1fr)]' : ''}`}>
          <Shot sh={g.sh} />
          <Steps steps={g.steps} start={stepOffset(gi)} cols={!(g.sh.small || g.sh.medium)} />
        </div>
      ))}
      {rest.length > 0 && <div className="mt-6"><Steps steps={rest} start={k} cols /></div>}
      {s.tips && (
        <div className="mt-5 rounded-lg border border-blue-100 bg-blue-50 p-4 max-w-3xl">
          <p className="text-sm font-semibold text-blue-800 mb-1">Good to know</p>
          <ul className="list-disc pl-5 space-y-1 text-[15px] text-gray-800">{s.tips.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
      )}
    </section>
  )
}

function Steps({ steps, start, cols }) {
  return (
    <ol className={`grid gap-3 ${cols && steps.length > 3 ? 'md:grid-cols-2 md:gap-x-8' : ''} content-start`}>
      {steps.map((t, i) => (
        <li key={i} className="flex gap-3 text-[15px] leading-relaxed text-gray-800">
          <span className="w-7 h-7 shrink-0 rounded-full bg-amber-500 text-white text-sm font-bold flex items-center justify-center">{start + i + 1}</span>
          <span className="pt-0.5">{t}</span>
        </li>
      ))}
    </ol>
  )
}

function Shot({ sh }) {
  const width = sh.small ? 'w-full max-w-[380px]' : sh.medium ? 'w-full max-w-[520px]' : 'w-full'
  return (
    <figure className={width}>
      <div className="relative overflow-hidden bg-white shadow-md rounded-lg border border-gray-200">
        <img src={img(sh.src)} alt={sh.alt} loading="lazy" className="block w-full h-auto" />
        {sh.marks.map(([x, y, n]) => (
          <span key={n} aria-hidden="true" style={{ left: `${x}%`, top: `${y}%` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 text-[11px] ring-2 sm:w-7 sm:h-7 sm:text-sm sm:ring-[3px] rounded-full bg-amber-500 text-white font-bold flex items-center justify-center ring-white shadow-md">
            {n}
          </span>
        ))}
      </div>
      <figcaption className="text-xs text-gray-500 mt-1.5 text-center">{sh.alt}</figcaption>
    </figure>
  )
}

// Marker positions [x%, y%] per screenshot, in step order (from the capture script).
const MARKS = {
  '01-signin.jpg': [[10.2,  54.4],  [10.2,  67.8]],
  '02-dashboard.jpg': [[18.4,  12.7],  [19.1,  34.3],  [85,  54.9],  [19.1,  81.6],  [77.2,  90.6]],
  '03-wizard.jpg': [[8.9,  16.9],  [5.1,  22.8],  [5.1,  32.7],  [5.1,  54.8],  [5.1,  75.7],  [79.2,  89.9]],
  '04-proposals.jpg': [[4.3,  28.9],  [6.6,  44],  [30.7,  85.1],  [79.7,  44]],
  '05-proposal.jpg': [[5.4,  16.7],  [6.7,  21.6],  [7.7,  34.1],  [13.6,  47.1],  [7.2,  87.3]],
  '06-quote.jpg': [[26.6,  12.9],  [5.4,  22.5],  [5.5,  67],  [5.4,  94.4],  [97,  94.4]],
  '07-designs.jpg': [[84.8,  23.1],  [19.8,  40.8],  [5.5,  75.5]],
  '08-design-review.jpg': [[25.7,  69.3],  [9.1,  75.6],  [39.2,  75.6],  [69.2,  75.6],  [85.4,  90.4]],
  '09-project.jpg': [[5.4,  9.9],  [6.7,  15.6],  [7.7,  27],  [36.4,  75],  [10.2,  83.4],  [55.4,  83.4]],
  '10-warehouse.jpg': [[89.6,  8.8],  [75.7,  8.9],  [8.2,  14.9],  [3.9,  33.6],  [28.9,  85.9]],
  '11-shipment.jpg': [[8.9,  17.3],  [13.7,  31.8],  [5.1,  72.8],  [79.2,  89.7]],
  '12-mycatalogue.jpg': [[27.9,  15.5],  [4.6,  23.2],  [4.6,  54.3],  [19.4,  54.3]],
  '13-brand.jpg': [[3.9,  18],  [22.1,  18],  [84.4,  27],  [10,  34.5]],
  '14-team.jpg': [[79.3,  6.8],  [31,  26.8],  [11.3,  55.6],  [11.3,  83]],
}
