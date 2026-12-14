import { ArrowRight } from 'lucide-react'

const TONE_STYLES = {
  gray: 'bg-gray-100 text-gray-700 ring-gray-200',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  green: 'bg-green-50 text-green-700 ring-green-200',
  yellow: 'bg-amber-50 text-amber-700 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  purple: 'bg-purple-50 text-purple-700 ring-purple-200',
}

export function Badge({ children, tone = 'gray' }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ring-1 ring-inset ${TONE_STYLES[tone] || TONE_STYLES.gray}`}>
      {children}
    </span>
  )
}

const STATUS_TONES = {
  draft: 'gray', open: 'blue', pending: 'yellow', sent: 'blue',
  approved: 'green', accepted: 'green', won: 'green', completed: 'green', delivered: 'green',
  active: 'blue', in_progress: 'blue', in_production: 'blue', in_transit: 'blue',
  declined: 'red', lost: 'red', cancelled: 'red', low_stock: 'yellow', out_of_stock: 'red',
  brief_pending: 'yellow', revision_requested: 'yellow',
  // Granular project line-item statuses (kept in sync with the team app's list).
  preparation: 'gray', order_placed: 'blue', ordered: 'blue',
  in_transit_warehouse: 'blue', in_transit_office: 'blue', in_transit_customer: 'blue', shipped: 'blue',
  in_transit_warehouse_ondemand: 'blue', warehouse_delivered_ondemand: 'green',
  warehouse_awaiting: 'yellow', warehouse_delivered: 'green', warehouse_in_stock: 'green',
  at_warehouse: 'green', office_in_stock: 'green', delivered_customer: 'green',
  problem: 'red', on_hold: 'yellow',
}

// Customer-friendly labels for the granular line-item statuses (fallback: prettified key).
const STATUS_LABELS = {
  preparation: 'Preparing', order_placed: 'Ordered', ordered: 'Ordered', in_production: 'In production',
  in_transit_warehouse: 'In transit', in_transit_office: 'In transit', in_transit_customer: 'On its way to you',
  in_transit_warehouse_ondemand: 'In transit',
  shipped: 'Shipped', warehouse_awaiting: 'Inbound to warehouse',
  warehouse_delivered: 'In stock', warehouse_in_stock: 'In stock', at_warehouse: 'In stock', office_in_stock: 'In stock',
  // The team app's "on demand" variants mean the same thing to a customer — the
  // on-demand distinction is internal, so don't leak it into their label.
  warehouse_delivered_ondemand: 'In stock',
  delivered_customer: 'Delivered', delivered: 'Delivered', problem: 'Issue', on_hold: 'On hold', cancelled: 'Cancelled',
}

export function StatusBadge({ status }) {
  if (!status) return null
  const tone = STATUS_TONES[status] || 'gray'
  const label = STATUS_LABELS[status] || status.replace(/_/g, ' ')
  return <Badge tone={tone}>{label}</Badge>
}

export function Card({ title, action, children, className = '' }) {
  return (
    <div className={`bg-white rounded-xl border border-gray-200 ${className}`}>
      {title && (
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
          {action}
        </div>
      )}
      <div className="p-5">{children}</div>
    </div>
  )
}

const SECTION_TONES = {
  gray: { bg: 'bg-white border-gray-200', icon: 'text-gray-500 bg-gray-100' },
  blue: { bg: 'bg-blue-50/40 border-blue-100', icon: 'text-blue-600 bg-blue-100' },
  green: { bg: 'bg-green-50/40 border-green-100', icon: 'text-green-600 bg-green-100' },
  purple: { bg: 'bg-purple-50/40 border-purple-100', icon: 'text-purple-600 bg-purple-100' },
  amber: { bg: 'bg-amber-50/40 border-amber-100', icon: 'text-amber-600 bg-amber-100' },
}

export function SectionBlock({ icon: Icon, title, action, children, tone = 'gray' }) {
  const t = SECTION_TONES[tone] || SECTION_TONES.gray
  return (
    <div className={`rounded-xl border ${t.bg} overflow-hidden`}>
      <div className="px-5 py-3 flex items-center justify-between border-b border-gray-100 bg-white/60">
        <div className="flex items-center gap-2">
          {Icon && (
            <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${t.icon}`}>
              <Icon size={14} />
            </div>
          )}
          <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        </div>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </div>
  )
}

// Page title in the brand's display face: Anton, uppercase, tight leading —
// the portal kit's `.page-head`. `eyebrow` is the optional Ocean overline that
// sits above it; pages that don't pass one simply get the title.
export function PageHeader({ title, subtitle, action, eyebrow }) {
  return (
    <div className="flex items-start justify-between flex-wrap gap-4">
      <div>
        {eyebrow && <div className="eyebrow mb-1.5">{eyebrow}</div>}
        <h1 className="display text-3xl sm:text-[34px] text-gray-900">{title}</h1>
        {subtitle && <p className="text-sm text-gray-500 mt-2">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 border-dashed p-12 text-center">
      {Icon && <Icon size={32} className="mx-auto text-gray-300 mb-3" />}
      <h3 className="text-sm font-semibold text-gray-900 mb-1">{title}</h3>
      {description && <p className="text-sm text-gray-500 mb-4">{description}</p>}
      {action}
    </div>
  )
}

export function Field({ icon: Icon, label, value }) {
  return (
    <div className="flex items-start gap-3">
      {Icon && <Icon size={16} className="text-gray-400 mt-0.5 flex-shrink-0" />}
      <div className="min-w-0">
        <div className="text-xs text-gray-500">{label}</div>
        <div className="text-sm text-gray-900 truncate">{value || <span className="text-gray-400">—</span>}</div>
      </div>
    </div>
  )
}

export function Spinner() {
  return (
    <div className="flex items-center justify-center py-20">
      <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-500"></div>
    </div>
  )
}

export function PrimaryButton({ children, onClick, type = 'button', disabled = false, className = '' }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-bold hover:bg-blue-700 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed transition-[background-color,transform] duration-150 ${className}`}
    >
      {children}
    </button>
  )
}

export function SecondaryButton({ children, onClick, type = 'button', disabled = false, className = '' }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-2 px-4 py-2 bg-white text-gray-900 border border-gray-200 rounded-lg text-sm font-bold hover:border-gray-900 active:scale-[0.97] disabled:opacity-50 transition-[border-color,transform] duration-150 ${className}`}
    >
      {children}
    </button>
  )
}

// FB-132: never round a price — €5.95 must not show as €6. Whole amounts stay short
// (€1,500); anything with cents shows them (€5.95, €1,487.50), same as the team app.
export function formatCents(cents) {
  if (cents == null) return '—'
  const whole = Math.round(cents) % 100 === 0
  return '€' + (cents / 100).toLocaleString('en-US', whole
    ? { maximumFractionDigits: 0 }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// Per-piece prices and price bands need the cents: a €0.05 postcard or a €2.10
// totebag must not read as "€0" / "€2". Totals keep formatCents.
export function formatCentsExact(cents) {
  if (cents == null) return '—'
  return '€' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/**
 * Mirrors the team app's quote math.
 * Stored `subtotal_cents` is (line items subtotal − discount + delivery).
 * Returns derived parts for transparent customer display.
 */
export function deriveQuoteBreakdown(quote, lineItems = []) {
  const items_subtotal = lineItems.reduce((s, li) => s + (li.total_sales_cents || 0), 0)
  const delivery = quote.delivery_cost_cents || 0
  const stored_subtotal = quote.subtotal_cents || 0
  const after_discount = Math.max(0, stored_subtotal - delivery)
  const discount = Math.max(0, items_subtotal - after_discount)
  return {
    items_subtotal,
    discount,
    delivery,
    after_discount,
    subtotal: stored_subtotal,
    vat_rate: quote.vat_rate,
    // quotes.vat_rate is stored as a fraction (0.21); expose it as a whole
    // percent (21) for display. (Invoices still store a percentage.)
    vat_rate_pct: quote.vat_rate != null ? Math.round(quote.vat_rate * 100) : null,
    vat: quote.vat_amount_cents || 0,
    total: quote.total_cents || 0,
  }
}

// Catalogue categories are typed by hand in the team app, so the same category
// arrives as "Bags" and "bags", "Other" and "other". Show one spelling, and use the
// lowercased value as the key wherever categories are grouped or filtered.
export function categoryLabel(c) {
  const t = String(c ?? '').trim()
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''
}
export const categoryKey = (c) => String(c ?? '').trim().toLowerCase()

export function formatDate(dateStr) {
  if (!dateStr) return null
  return new Date(dateStr).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function Table({ columns, rows, onRowClick, emptyLabel = 'No records.' }) {
  if (!rows?.length) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-sm text-gray-400">
        {emptyLabel}
      </div>
    )
  }
  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50">
              {columns.map((c) => (
                <th key={c.key} className="px-3 sm:px-5 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wide whitespace-nowrap">
                  {c.label}
                </th>
              ))}
              {onRowClick && <th className="w-10"></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={`border-b border-gray-50 last:border-0 ${onRowClick ? 'cursor-pointer hover:bg-gray-50' : ''}`}
              >
                {columns.map((c) => (
                  <td key={c.key} className="px-3 sm:px-5 py-3 text-gray-900 align-top">
                    {c.render ? c.render(row) : row[c.key]}
                  </td>
                ))}
                {onRowClick && (
                  <td className="pr-4 text-gray-400">
                    <ArrowRight size={14} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
