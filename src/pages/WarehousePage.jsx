import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import {
  Package, TruckIcon, X, AlertTriangle, Activity, Plus, MapPin, Zap, Clock,
  ExternalLink, User, Mail, Phone, Calendar, Filter, Search, ArrowRight, Download,
  RefreshCw, XCircle, CheckCircle2, Warehouse, Undo2, ArrowDownToLine, Pencil, Lock,
} from 'lucide-react'
import { PageHeader, StatusBadge, EmptyState, Spinner, formatDate, formatCents, Badge, PrimaryButton, SecondaryButton } from '../components/ui'
import RequestShipmentWizard from '../components/RequestShipmentWizard'
import EditShipmentRequest from '../components/EditShipmentRequest'
import RestockModal from '../components/RestockModal'
import PartnerPlanUpsell from '../components/PartnerPlanUpsell'
import { hasPartnerPlan } from '../lib/planBenefits'
import { loadAllowances, withAllowances } from '../lib/teamAccess'
import { toCsv, downloadCsv, csvDate, csvEur, fileSlug } from '../lib/csv'
import { LOW_STOCK_THRESHOLD, warehouseName } from '../lib/stock'

// Download the rows the customer can currently see (after filters) as a CSV.
function ExportCsvButton({ filename, columns, rows, label = 'Download CSV' }) {
  const disabled = !rows || rows.length === 0
  return (
    <button
      type="button"
      onClick={() => downloadCsv(filename, toCsv(columns, rows))}
      disabled={disabled}
      title={disabled ? 'Nothing to export' : `Download ${rows.length} row${rows.length === 1 ? '' : 's'} as CSV`}
      className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium rounded-full border border-gray-200 bg-white text-gray-700 hover:border-blue-400 hover:text-blue-600 disabled:opacity-40 disabled:cursor-not-allowed"
    >
      <Download size={13} />{label}
    </button>
  )
}

function fullAddress(a) {
  if (!a) return null
  return [
    a.label,
    [a.street, a.house_number].filter(Boolean).join(' '),
    [a.postal_code, a.city].filter(Boolean).join(' '),
    a.country,
  ].filter(Boolean).join(' · ')
}

// --- Inventory card with incoming ETA ---
function InventoryCard({ item, incomingEta, onClick, onRestock }) {
  const available = item.available_qty ?? 0
  const tone = available === 0 ? 'red' : available < LOW_STOCK_THRESHOLD ? 'amber' : 'gray'
  const toneClasses = { red: 'text-red-600', amber: 'text-amber-600', gray: 'text-gray-900' }
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } }}
      className="bg-white rounded-xl border border-gray-200 overflow-hidden text-left hover:border-blue-300 hover:shadow-sm transition-all cursor-pointer"
    >
      <div className="aspect-square bg-gray-50 flex items-center justify-center overflow-hidden">
        {item.product_photo_url ? (
          <img src={item.product_photo_url} alt="" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none' }} />
        ) : (
          <Package size={28} className="text-gray-300" />
        )}
      </div>
      <div className="p-3">
        <div className="text-sm font-medium text-gray-900 truncate">{item.product_name}</div>
        {item.variant && <div className="text-xs text-gray-500 truncate">{item.variant}</div>}
        <div className="mt-0.5 text-[11px] text-gray-500 truncate inline-flex items-center gap-1 max-w-full" title="Stored in">
          <Warehouse size={10} className="shrink-0" />{warehouseName(item.warehouse_key)}
        </div>
        {item.allowance_qty != null && (
          <div className="mt-1 text-[11px] text-blue-700">Your allowance: {item.allowance_left} of {item.allowance_qty} left</div>
        )}
        {item.dept_allowance_qty != null && (
          <div className="mt-0.5 text-[11px] text-indigo-700">Department: {item.dept_allowance_left} of {item.dept_allowance_qty} left</div>
        )}
        <div className="mt-2 flex items-center justify-between">
          <div>
            <div className="text-xs text-gray-400">Available</div>
            <div className={`text-lg font-semibold ${toneClasses[tone]}`}>{available}</div>
          </div>
          {item.incoming_qty > 0 && (
            <div className="text-right">
              <div className="text-xs text-gray-400">Incoming</div>
              <div className="text-sm text-blue-600 font-medium">+{item.incoming_qty}</div>
              {incomingEta && (
                <div className="text-[10px] text-gray-500 mt-0.5 inline-flex items-center gap-0.5">
                  <Clock size={9} />ETA {formatDate(incomingEta)}
                </div>
              )}
            </div>
          )}
        </div>
        {onRestock && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onRestock(item) }}
            className={`mt-2 w-full inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              tone === 'red'
                ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                : tone === 'amber'
                  ? 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100'
                  : 'border-gray-200 bg-white text-gray-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-600'
            }`}
          >
            <RefreshCw size={11} />Restock
          </button>
        )}
      </div>
    </div>
  )
}

// --- Inventory detail (enriched: destination + requester on movements) ---
function InventoryDetail({ item, ordersById, addressesById, requestByOrderId, onClose, onRestock, onShip }) {
  const [movements, setMovements] = useState([])
  useEffect(() => {
    supabase.from('warehouse_movements_client')
      .select('id, movement_type, quantity, notes, movement_date, is_reserved, reservation_label, warehouse_order_id, actor_display_name, actor_role')
      .eq('inventory_item_id', item.id)
      .order('movement_date', { ascending: false })
      .limit(20)
      .then(({ data }) => setMovements(data ?? []))
  }, [item.id])

  const avail = item.available_qty ?? 0
  const tone = avail === 0 ? 'text-red-600' : avail < LOW_STOCK_THRESHOLD ? 'text-amber-700' : 'text-gray-900'
  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-xl bg-gray-50 h-full overflow-y-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 sm:px-6 py-4 bg-white border-b border-gray-200 flex items-center justify-between gap-3 sticky top-0 z-10">
          <div className="min-w-0">
            <p className="text-xs text-gray-500">{[item.sku, warehouseName(item.warehouse_key)].filter(Boolean).join(' · ')}</p>
            <h2 className="text-lg font-semibold text-gray-900 truncate">{item.product_name}{item.variant ? ` · ${item.variant}` : ''}</h2>
          </div>
          <button onClick={onClose} className="w-9 h-9 rounded-full hover:bg-gray-100 text-gray-500 flex items-center justify-center shrink-0" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="p-5 sm:p-6 space-y-5">
          <div className="bg-white rounded-2xl border border-gray-200 p-4 flex gap-4">
            <span className="w-28 h-28 rounded-xl bg-gray-50 overflow-hidden flex items-center justify-center shrink-0">
              {item.product_photo_url ? <img src={item.product_photo_url} alt="" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none' }} /> : <Package size={28} className="text-gray-300" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-gray-500">Available to ship</p>
              <p className={`text-3xl font-semibold tabular-nums ${tone}`}>{avail.toLocaleString('en-GB')}</p>
              {item.description && <p className="text-sm text-gray-600 mt-1">{item.description}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {onShip && avail > 0 && (
                  <button type="button" onClick={() => onShip(item)} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"><TruckIcon size={14} />Ship</button>
                )}
                {onRestock && (
                  <button type="button" onClick={() => onRestock(item)} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full border border-gray-200 bg-white text-gray-800 text-sm font-medium hover:bg-gray-50"><RefreshCw size={13} />Restock</button>
                )}
              </div>
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-2">
            {[
              ['In the warehouse', item.on_hand_qty ?? 0, 'All pieces we hold'],
              ['Reserved', item.reserved_qty ?? 0, 'Set aside for requests'],
              ['Arriving', item.incoming_qty ?? 0, 'On its way to us'],
            ].map(([label, value, hint]) => (
              <div key={label} className="bg-white rounded-xl border border-gray-200 p-3">
                <dt className="text-[11px] text-gray-500">{label}</dt>
                <dd className="text-lg font-semibold text-gray-900 tabular-nums">{Number(value).toLocaleString('en-GB')}</dd>
                <dd className="text-[11px] text-gray-400">{hint}</dd>
              </div>
            ))}
          </dl>
          {item.warehouse_location && <p className="text-xs text-gray-500">Shelf location: {item.warehouse_location}</p>}
          <div>
            <div className="text-xs text-gray-500 mb-2 font-semibold">Recent movements</div>
            {movements.length === 0 ? (
              <div className="text-sm text-gray-400">No movements yet.</div>
            ) : (
              <div className="space-y-2">
                {movements.map((m) => {
                  const order = m.warehouse_order_id ? ordersById[m.warehouse_order_id] : null
                  const addr = order?.shipping_address_id ? addressesById[order.shipping_address_id] : null
                  const req = order ? requestByOrderId[order.id] : null
                  return (
                    <div key={m.id} className="py-2 px-3 text-sm border border-gray-100 rounded">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-gray-900 capitalize">
                            {m.movement_type?.replace(/_/g, ' ')}
                            {m.is_reserved && <span className="text-xs text-amber-600 ml-1">(reserved)</span>}
                          </div>
                          <div className="text-xs text-gray-400">
                            {formatDate(m.movement_date)}
                            {m.reservation_label ? ` · ${m.reservation_label}` : ''}
                            {m.actor_display_name && (
                              <>
                                {' · '}
                                <span className="text-gray-500">by {m.actor_display_name}</span>
                                {m.actor_role && (
                                  <span className={`ml-1 inline-flex items-center text-[9px] uppercase font-medium px-1 py-0.5 rounded-full ring-1 ring-inset ${
                                    m.actor_role === 'team' ? 'text-purple-700 bg-purple-50 ring-purple-200' :
                                    m.actor_role === 'customer' ? 'text-blue-700 bg-blue-50 ring-blue-200' :
                                    'text-gray-600 bg-gray-50 ring-gray-200'
                                  }`}>{m.actor_role}</span>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                        <div className={`font-medium ${m.movement_type === 'inbound' ? 'text-green-700' : 'text-red-600'}`}>
                          {m.movement_type === 'inbound' ? '+' : '-'}{m.quantity}
                        </div>
                      </div>
                      {(addr || req || order) && (
                        <div className="mt-1.5 pt-1.5 border-t border-gray-100 space-y-0.5 text-xs text-gray-500">
                          {order && <div>Order #{order.order_number}</div>}
                          {addr && <div className="flex items-start gap-1"><MapPin size={10} className="mt-0.5 flex-shrink-0" />{fullAddress(addr)}</div>}
                          {req?.requested_by_contact && (
                            <div className="flex items-center gap-1"><User size={10} />Requested by {req.requested_by_contact.first_name} {req.requested_by_contact.last_name}</div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// --- Request card ---
function RequestCard({ request, items, onClick }) {
  const statusTone = { pending: 'yellow', approved: 'blue', fulfilled: 'green', cancelled: 'gray' }[request.status] || 'gray'
  const statusLabel = { pending: 'Pending review', approved: 'Approved', fulfilled: 'Shipped', cancelled: 'Cancelled' }[request.status] || request.status
  const requester = request.requested_by_contact
  return (
    <button onClick={onClick} className="bg-white rounded-xl border border-gray-200 p-4 text-left w-full hover:border-blue-300 hover:shadow-sm transition-all">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-gray-900">{eventNameOf(request) || request.ship_to_name || 'Shipment request'}</h3>
            <Badge tone={statusTone}>{statusLabel}</Badge>
            {request.shipping_speed && <Badge tone={request.shipping_speed === 'express' ? 'purple' : 'gray'}>{request.shipping_speed}</Badge>}
            {request.ship_asap && <Badge tone="blue"><Zap size={10} className="mr-0.5" />ASAP</Badge>}
          </div>
          <div className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
            <MapPin size={11} />
            {[request.ship_to_address, request.ship_to_city, request.ship_to_country].filter(Boolean).join(', ')}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3 text-xs text-gray-600 mt-3 pt-3 border-t border-gray-100">
        <div>
          <div className="text-gray-400">Delivery</div>
          <div className="text-gray-900 font-medium">{request.ship_asap ? 'ASAP' : formatDate(request.requested_date) || '—'}</div>
        </div>
        <div>
          <div className="text-gray-400">Recipient</div>
          <div className="text-gray-900 font-medium truncate">{request.ship_to_contact_name || '—'}</div>
        </div>
        <div>
          <div className="text-gray-400">Requested by</div>
          <div className="text-gray-900 font-medium truncate">
            {requester ? `${requester.first_name} ${requester.last_name}` : '—'}
          </div>
        </div>
      </div>
      {items?.length > 0 && (
        <div className="mt-3 pt-3 border-t border-gray-100">
          <div className="text-xs text-gray-400 mb-1">Items ({items.reduce((s, i) => s + i.qty, 0)} units)</div>
          <div className="space-y-1">
            {items.map((i) => (
              <div key={i.id} className="flex items-center justify-between text-xs">
                <span className="text-gray-700 truncate">{i.warehouse_inventory?.product_name || i.inventory_id}{i.warehouse_inventory?.variant ? ` · ${i.warehouse_inventory.variant}` : ''}</span>
                <span className="font-medium text-gray-900">× {i.qty}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {returnAnswer(request) && (
        <div className="text-xs text-gray-700 mt-3 flex items-center gap-1"><Undo2 size={11} className="text-gray-400" />{returnAnswer(request)}</div>
      )}
      {request.notes && (
        <div className="text-xs text-gray-600 bg-gray-50 rounded p-2 mt-3 whitespace-pre-wrap">{request.notes}</div>
      )}
      <div className="text-[10px] text-gray-400 mt-2">
        Created {formatDate(request.created_at)}
        {request.status === 'pending' && <span className="text-blue-600"> · Open to change it until we approve it</span>}
      </div>
    </button>
  )
}

// A return shipment (booked with "Add a return shipment" in the request wizard) is an
// inbound order the team creates together with the outbound one. The client view has
// no dedicated column for it yet, so it is recognised by the note the team app writes.
const isReturnOrder = (o) => !!o?.return_of_order_id || /^Return of shipment #/i.test(o?.notes || '')
const orderTypeLabel = (o) => (isReturnOrder(o) ? 'return' : o?.order_type)

// FB-191 / Qonto (26 Nov 2026): the event a shipment is for ("#349 · Shared Plates Dinner")
// and the answer to "What comes back?".
const eventNameOf = (x) => String(x?.event_name || '').trim()
const shipmentTitle = (o) => [o?.order_number != null ? `#${o.order_number}` : '', eventNameOf(o)].filter(Boolean).join(' · ')
const returnAnswer = (x) => {
  if (x?.return_expected === 'none') return 'Nothing comes back'
  if (x?.return_expected === 'all') return 'All items come back'
  if (x?.return_expected === 'some') return `Some items come back${String(x?.return_items_note || '').trim() ? `: ${String(x.return_items_note).trim()}` : ''}`
  if (x?.return_requested || x?.return_pickup_date) return 'A return pick-up is booked'
  return null
}
function ReturnBlock({ x }) {
  const what = returnAnswer(x)
  if (!what) return null
  const none = x?.return_expected === 'none'
  return (
    <div>
      <div className="text-xs text-gray-500 mb-1 font-semibold flex items-center gap-1"><Undo2 size={12} />What comes back</div>
      <div className="text-sm text-gray-900 bg-gray-50 rounded-lg p-3">
        {what}
        {!none && x?.return_pickup_date && <span className="text-gray-600"> · pick-up {formatDate(x.return_pickup_date)}</span>}
        {!none && x?.return_label_included === true && <span className="text-gray-600"> · return label is in the box</span>}
      </div>
    </div>
  )
}

// --- Shipment detail drawer ---
function ShipmentDetail({ order, address, items, inventoryById, onClose }) {
  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-2xl bg-white h-full overflow-y-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between sticky top-0 bg-white z-10">
          <div>
            <div className="text-xs text-gray-500">Shipment {shipmentTitle(order)}</div>
            <h2 className="text-lg font-semibold text-gray-900">{orderTypeLabel(order) || 'Shipment'}</h2>
          </div>
          <div className="flex items-center gap-2">
            {order.tracking_url && (
              <a
                href={order.tracking_url.startsWith('http') ? order.tracking_url : `https://${order.tracking_url}`}
                target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 px-3 py-1.5 rounded-lg"
              >
                <ExternalLink size={14} />Track shipment
              </a>
            )}
            <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
          </div>
        </div>
        <div className="p-6 space-y-5">
          <div className="flex items-center gap-2 flex-wrap">
            <StatusBadge status={order.status} />
            {order.carrier_name && <Badge>{order.carrier_name}</Badge>}
          </div>

          <div className="grid grid-cols-2 gap-4 text-sm">
            <div><div className="text-xs text-gray-500">Ordered</div><div className="text-gray-900">{formatDate(order.order_date) || '—'}</div></div>
            <div><div className="text-xs text-gray-500">Requested arrival</div><div className="text-gray-900">{formatDate(order.requested_arrival_date) || '—'}</div></div>
            <div><div className="text-xs text-gray-500">ATSO</div><div className="text-gray-900">{formatDate(order.atso) || '—'}</div></div>
            <div><div className="text-xs text-gray-500">ETA</div><div className="text-gray-900 font-medium">{formatDate(order.eta) || '—'}</div></div>
            <div><div className="text-xs text-gray-500">ATA</div><div className="text-gray-900">{formatDate(order.ata) || '—'}</div></div>
            <div><div className="text-xs text-gray-500">Owner</div><div className="text-gray-900">{order.owner || '—'}</div></div>
          </div>

          {address && (
            <div>
              <div className="text-xs text-gray-500 mb-2 font-semibold flex items-center gap-1"><MapPin size={12} />Shipping to</div>
              <div className="border border-gray-200 rounded-lg p-3 bg-gray-50">
                <div className="text-sm font-medium text-gray-900">{address.label || address.street}</div>
                <div className="text-xs text-gray-600 mt-0.5">
                  {[address.street, address.house_number].filter(Boolean).join(' ')}
                  {(address.postal_code || address.city) && `, ${[address.postal_code, address.city].filter(Boolean).join(' ')}`}
                  {address.country && `, ${address.country}`}
                </div>
                {address.contact_name && (
                  <div className="text-[11px] text-gray-600 mt-2 pt-2 border-t border-gray-200 flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1"><User size={10} />{address.contact_name}</span>
                    {address.contact_phone && <a href={`tel:${address.contact_phone}`} className="inline-flex items-center gap-1 hover:text-blue-600"><Phone size={10} />{address.contact_phone}</a>}
                    {address.contact_email && <a href={`mailto:${address.contact_email}`} className="inline-flex items-center gap-1 hover:text-blue-600"><Mail size={10} />{address.contact_email}</a>}
                  </div>
                )}
              </div>
            </div>
          )}

          {items?.length > 0 && (
            <div>
              <div className="text-xs text-gray-500 mb-2 font-semibold">Items ({items.length})</div>
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-gray-600">Product</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-gray-600">SKU</th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-gray-600">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((m) => {
                      const inv = inventoryById[m.inventory_item_id]
                      return (
                        <tr key={m.id} className="border-t border-gray-100">
                          <td className="px-3 py-2">
                            <div className="text-gray-900">{inv?.product_name || '—'}</div>
                            {inv?.variant && <div className="text-xs text-gray-500">{inv.variant}</div>}
                          </td>
                          <td className="px-3 py-2 text-gray-500 text-xs">{inv?.sku || '—'}</td>
                          <td className="px-3 py-2 text-right font-medium text-gray-900">{Math.abs(m.quantity)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <ReturnBlock x={order} />

          {order.notes && (
            <div>
              <div className="text-xs text-gray-500 mb-1 font-semibold">Notes</div>
              <div className="text-sm text-gray-700 whitespace-pre-wrap bg-gray-50 rounded-lg p-3">{order.notes}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// --- Filters bar ---
function FiltersBar({ products, productId, onProductChange, dateFrom, dateTo, onDateChange, extra }) {
  // Quick periods; the date fields stay for a custom range.
  const iso = (d) => d.toISOString().slice(0, 10)
  const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d) }
  const periods = [['30', 'Last 30 days', daysAgo(30)], ['90', 'Last 3 months', daysAgo(90)], ['365', 'Last 12 months', daysAgo(365)]]
  const activePeriod = !dateTo && periods.find(([, , from]) => from === dateFrom)?.[0]
  const field = 'h-9 px-3 rounded-full border border-gray-200 bg-white text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500'
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select value={productId} onChange={(e) => onProductChange(e.target.value)} className={`${field} max-w-[240px]`} aria-label="Product">
        <option value="">All products</option>
        {products.map((p) => <option key={p.id} value={p.id}>{p.product_name}{p.variant ? ` · ${p.variant}` : ''}</option>)}
      </select>
      {periods.map(([id, label, from]) => (
        <button key={id} type="button" onClick={() => onDateChange(activePeriod === id ? { from: '', to: '' } : { from, to: '' })}
          className={`h-9 px-3.5 rounded-full text-sm font-medium border transition-colors ${activePeriod === id ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300'}`}>
          {label}
        </button>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <input type="date" value={dateFrom} onChange={(e) => onDateChange({ from: e.target.value, to: dateTo })} className={field} aria-label="From" />
        <span className="text-gray-400 text-sm">to</span>
        <input type="date" value={dateTo} onChange={(e) => onDateChange({ from: dateFrom, to: e.target.value })} className={field} aria-label="To" />
      </span>
      {(productId || dateFrom || dateTo) && (
        <button onClick={() => { onProductChange(''); onDateChange({ from: '', to: '' }) }} className="h-9 px-2 text-sm text-gray-500 hover:text-gray-800">Clear</button>
      )}
      <div className="ml-auto">{extra}</div>
    </div>
  )
}

// --- Main page ---
// warehouseOnly: a team member with warehouse-only access — their shared items with what's left
// of their allowance; no restock / proposals (Team access).
// ── Warehouse makeover helpers (Dex, 2 Dec 2026) ─────────────────────────────

const SIZE_RANK = ['XXXS', '3XS', 'XXS', '2XS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL']
const sizeRank = (v) => { const i = SIZE_RANK.indexOf(String(v || '').toUpperCase()); return i < 0 ? 99 : i }

// One card per product: size/colour variants of the same product in the same warehouse together.
function groupProducts(items) {
  const map = new Map()
  for (const i of items) {
    const key = `${i.product_name}|${i.warehouse_key || ''}`
    if (!map.has(key)) map.set(key, { key, name: i.product_name, warehouseKey: i.warehouse_key, photo: i.product_photo_url, variants: [] })
    const g = map.get(key)
    g.variants.push(i)
    if (!g.photo && i.product_photo_url) g.photo = i.product_photo_url
  }
  for (const g of map.values()) g.variants.sort((a, b) => sizeRank(a.variant) - sizeRank(b.variant) || String(a.variant || '').localeCompare(String(b.variant || '')))
  return [...map.values()]
}

const DONE_STATUSES = ['delivered', 'cancelled', 'completed', 'received', 'returned']
const isDoneStatus = (s) => DONE_STATUSES.includes(String(s || '').toLowerCase())
const SHIP_STATUS = {
  pending: ['Requested', 'bg-gray-100 text-gray-700'],
  approved: ['Approved', 'bg-blue-50 text-blue-700'],
  picking: ['Being picked', 'bg-amber-50 text-amber-800'],
  packing: ['Being packed', 'bg-amber-50 text-amber-800'],
  ready: ['Ready to ship', 'bg-amber-50 text-amber-800'],
  shipped: ['Shipped', 'bg-blue-50 text-blue-700'],
  in_transit: ['In transit', 'bg-blue-50 text-blue-700'],
  delivered: ['Delivered', 'bg-green-50 text-green-700'],
  received: ['Received', 'bg-green-50 text-green-700'],
  cancelled: ['Cancelled', 'bg-gray-100 text-gray-500'],
}
function ShipStatus({ status }) {
  const key = String(status || '').toLowerCase().replace(/\s+/g, '_')
  const [label, cls] = SHIP_STATUS[key] || [String(status || '').replace(/_/g, ' '), 'bg-gray-100 text-gray-700']
  return <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${cls}`}>{label}</span>
}
const placeOf = (addr) => (addr ? (addr.label || [addr.city, addr.country].filter(Boolean).join(', ')) : null)
const trackHref = (u) => (u.startsWith('http') ? u : `https://${u}`)

function stockTone(avail) {
  if (avail === 0) return { label: 'Out of stock', pill: 'bg-red-50 text-red-700', num: 'text-red-600' }
  if (avail < LOW_STOCK_THRESHOLD) return { label: 'Running low', pill: 'bg-amber-50 text-amber-800', num: 'text-amber-700' }
  return { label: 'In stock', pill: 'bg-green-50 text-green-700', num: 'text-gray-900' }
}

function ProductCard({ group, incomingEtaByInv, onOpen, onShip, onRestock }) {
  const vs = group.variants
  const available = vs.reduce((s, v) => s + (v.available_qty ?? 0), 0)
  const incoming = vs.reduce((s, v) => s + (v.incoming_qty ?? 0), 0)
  const eta = vs.map((v) => incomingEtaByInv[v.id]).filter(Boolean).sort()[0]
  const worst = Math.min(...vs.map((v) => v.available_qty ?? 0))
  const tone = stockTone(vs.length > 1 ? worst : available)
  const hasVariants = vs.length > 1 || !!vs[0].variant
  const allowance = vs.find((v) => v.allowance_qty != null)
  const dept = vs.find((v) => v.dept_allowance_qty != null)
  return (
    <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden flex flex-col hover:border-blue-300 hover:shadow-sm transition-all">
      <button type="button" onClick={() => onOpen(vs[0])} className="flex gap-4 p-4 text-left">
        <span className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl bg-gray-50 overflow-hidden flex items-center justify-center shrink-0">
          {group.photo ? <img src={group.photo} alt="" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none' }} /> : <Package size={28} className="text-gray-300" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium ${tone.pill}`}>{tone.label}{vs.length > 1 && worst < LOW_STOCK_THRESHOLD ? ' (some sizes)' : ''}</span>
          <span className="block text-[15px] font-semibold text-gray-900 mt-1.5 leading-snug">{group.name}</span>
          <span className="mt-0.5 text-xs text-gray-500 inline-flex items-center gap-1"><Warehouse size={11} className="shrink-0" />{warehouseName(group.warehouseKey)}</span>
          <span className="block mt-2">
            <span className={`text-2xl font-semibold tabular-nums ${vs.length > 1 ? 'text-gray-900' : tone.num}`}>{available.toLocaleString('en-GB')}</span>
            <span className="text-sm text-gray-500"> available</span>
          </span>
          {incoming > 0 && (
            <span className="block text-xs text-blue-700 mt-0.5">+{incoming.toLocaleString('en-GB')} arriving{eta ? ` ${formatDate(eta)}` : ''}</span>
          )}
        </span>
      </button>
      {hasVariants && (
        <div className="px-4 pb-3 flex flex-wrap gap-1.5">
          {vs.map((v) => {
            const a = v.available_qty ?? 0
            const cls = a === 0 ? 'border-red-200 bg-red-50 text-red-700' : a < LOW_STOCK_THRESHOLD ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-gray-200 bg-gray-50 text-gray-800'
            return (
              <button key={v.id} type="button" onClick={() => onOpen(v)} className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-xs ${cls}`} title={`${v.variant || 'Standard'}: ${a} available`}>
                <span className="font-semibold">{v.variant || 'Standard'}</span><span className="tabular-nums">{a}</span>
              </button>
            )
          })}
        </div>
      )}
      {(allowance || dept) && (
        <div className="px-4 pb-3 text-xs space-y-0.5">
          {allowance && <p className="text-blue-700">Your allowance: {vs.reduce((s, v) => s + (v.allowance_left ?? 0), 0)} of {vs.reduce((s, v) => s + (v.allowance_qty ?? 0), 0)} left</p>}
          {dept && <p className="text-indigo-700">Department: {vs.reduce((s, v) => s + (v.dept_allowance_left ?? 0), 0)} of {vs.reduce((s, v) => s + (v.dept_allowance_qty ?? 0), 0)} left</p>}
        </div>
      )}
      <div className="mt-auto grid grid-cols-2 border-t border-gray-100">
        <button type="button" onClick={onShip} disabled={available === 0} className="h-11 inline-flex items-center justify-center gap-1.5 text-sm font-medium text-blue-600 hover:bg-blue-50 disabled:text-gray-300 disabled:hover:bg-transparent">
          <TruckIcon size={15} />Ship
        </button>
        {onRestock ? (
          <button type="button" onClick={onRestock} className="h-11 inline-flex items-center justify-center gap-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 border-l border-gray-100">
            <RefreshCw size={14} />Restock
          </button>
        ) : (
          <button type="button" onClick={() => onOpen(vs[0])} className="h-11 inline-flex items-center justify-center gap-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 border-l border-gray-100">
            Details<ArrowRight size={14} />
          </button>
        )}
      </div>
    </div>
  )
}

function ShipmentRow({ order: o, address, movements, inventoryById, onOpen }) {
  const inbound = o.order_type === 'inbound'
  const ret = isReturnOrder(o)
  const units = movements.reduce((s, m) => s + Math.abs(m.quantity || 0), 0)
  const names = [...new Set(movements.map((m) => inventoryById[m.inventory_item_id]?.product_name).filter(Boolean))]
  const photos = [...new Set(movements.map((m) => inventoryById[m.inventory_item_id]?.product_photo_url).filter(Boolean))].slice(0, 3)
  const title = eventNameOf(o) || (ret ? 'Return to our warehouse' : inbound ? 'Stock arriving at our warehouse' : `To ${placeOf(address) || 'your address'}`)
  const done = isDoneStatus(o.status)
  const dateLabel = done ? (o.delivered_at || o.eta ? `${inbound ? 'Received' : 'Delivered'} ${formatDate(o.delivered_at || o.eta)}` : null) : (o.eta ? `Expected ${formatDate(o.eta)}` : null)
  return (
    <li>
      <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen() }} className="flex items-center gap-3 sm:gap-4 px-4 sm:px-5 py-4 hover:bg-gray-50 cursor-pointer">
        <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${inbound ? 'bg-green-50 text-green-600' : 'bg-blue-50 text-blue-600'}`}>
          {ret ? <Undo2 size={18} /> : inbound ? <ArrowDownToLine size={18} /> : <TruckIcon size={18} />}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[15px] font-semibold text-gray-900 truncate">{title}</span>
          <span className="block text-sm text-gray-500 truncate">
            #{o.order_number}{names.length ? ` · ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}` : ''}{units ? ` · ${units.toLocaleString('en-GB')} pcs` : ''}
          </span>
        </span>
        <span className="hidden md:flex -space-x-2 shrink-0">
          {photos.map((p) => <img key={p} src={p} alt="" className="w-8 h-8 rounded-lg object-cover ring-2 ring-white bg-gray-50" />)}
        </span>
        <span className="text-right shrink-0">
          <ShipStatus status={o.status} />
          {dateLabel && <span className="block text-xs text-gray-500 mt-1">{dateLabel}</span>}
        </span>
        {o.tracking_url ? (
          <a href={trackHref(o.tracking_url)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="hidden sm:inline-flex items-center gap-1 h-8 px-3 rounded-full border border-gray-200 text-sm text-blue-600 hover:bg-blue-50 shrink-0">
            <ExternalLink size={13} />Track
          </a>
        ) : <ArrowRight size={16} className="text-gray-300 shrink-0" />}
      </div>
    </li>
  )
}

function MovementList({ movements, orders, addressesById, inventoryById, onOpenOrder }) {
  const byDay = []
  for (const m of movements) {
    const day = String(m.movement_date || '').slice(0, 10)
    const last = byDay[byDay.length - 1]
    if (last && last.day === day) last.items.push(m)
    else byDay.push({ day, items: [m] })
  }
  return (
    <div className="space-y-5">
      {byDay.map(({ day, items }) => (
        <section key={day}>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-500 mb-2">{formatDate(day)}</p>
          <ul className="bg-white rounded-2xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
            {items.map((m) => {
              const inv = inventoryById[m.inventory_item_id]
              const order = m.warehouse_order_id ? orders.find((o) => o.id === m.warehouse_order_id) : null
              const addr = order?.shipping_address_id ? addressesById[order.shipping_address_id] : null
              const isIn = m.movement_type === 'inbound'
              const what = m.is_reserved
                ? `Reserved${m.reservation_label ? ` for ${m.reservation_label}` : ''}`
                : isIn ? (order && !isDoneStatus(order.status) ? 'On its way to our warehouse' : isReturnOrder(order) ? 'Came back from a return' : 'Arrived at our warehouse')
                : m.movement_type === 'outbound' ? `Shipped${placeOf(addr) ? ` to ${placeOf(addr)}` : ''}`
                : String(m.movement_type || '').replace(/_/g, ' ')
              const who = m.actor_role === 'customer' && m.actor_display_name ? ` · by ${m.actor_display_name}` : ''
              return (
                <li key={m.id} className="flex items-center gap-3 px-4 sm:px-5 py-3">
                  <span className="w-10 h-10 rounded-lg bg-gray-50 overflow-hidden flex items-center justify-center shrink-0">
                    {inv?.product_photo_url ? <img src={inv.product_photo_url} alt="" className="w-full h-full object-cover" /> : <Package size={16} className="text-gray-300" />}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-gray-900 truncate">{inv?.product_name || 'Product'}{inv?.variant ? ` · ${inv.variant}` : ''}</span>
                    <span className="block text-xs text-gray-500 truncate">
                      {what}{who}
                      {order && <> · <button onClick={() => onOpenOrder(order, addr)} className="text-blue-600 hover:underline">#{order.order_number}</button></>}
                    </span>
                  </span>
                  <span className={`text-[15px] font-semibold tabular-nums shrink-0 ${isIn && order && !isDoneStatus(order.status) ? 'text-blue-600' : isIn ? 'text-green-700' : m.is_reserved ? 'text-amber-700' : 'text-gray-900'}`}>
                    {isIn ? '+' : '−'}{Math.abs(m.quantity || 0).toLocaleString('en-GB')}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

export default function WarehousePage({ company, contact, onStartProposalWithItems, warehouseOnly = false }) {
  const [tab, setTab] = useState('inventory')
  const [inventory, setInventory] = useState([])
  const [orders, setOrders] = useState([])
  const [movements, setMovements] = useState([])
  const [requests, setRequests] = useState([])
  const [requestItems, setRequestItems] = useState({})
  const [addressesById, setAddressesById] = useState({})
  const [shipmentMovements, setShipmentMovements] = useState({}) // order_id -> movements[]
  const [incomingEtaByInv, setIncomingEtaByInv] = useState({})
  const [loading, setLoading] = useState(true)
  const [selectedInv, setSelectedInv] = useState(null)
  const [selectedRequest, setSelectedRequest] = useState(null)
  const [editingRequest, setEditingRequest] = useState(null) // { request, items } (FB-195)
  const [selectedShipment, setSelectedShipment] = useState(null)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [restockFor, setRestockFor] = useState(null) // array of inventory ids to preselect in the restock modal
  const [refresh, setRefresh] = useState(0)
  const [shipPreselect, setShipPreselect] = useState(null) // inventory rows to start a shipment with
  const [invSearch, setInvSearch] = useState('')
  const [invFilter, setInvFilter] = useState('all') // all | low | out | incoming

  // Filters (apply to movements + shipments tabs)
  const [productFilter, setProductFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  useEffect(() => {
    if (!company?.id) return
    let cancelled = false
    ;(async () => {
      setLoading(true)

      const [inv, ord, req] = await Promise.all([
        supabase.from('warehouse_inventory_client').select('*').eq('company_id', company.id).order('product_name'),
        supabase.from('warehouse_orders_client').select('*').eq('company_id', company.id).order('order_date', { ascending: false }),
        supabase.from('warehouse_requests').select('*, requested_by_contact:contacts!warehouse_requests_requested_by_contact_id_fkey(id, first_name, last_name, email, profile_image_url)').eq('company_id', company.id).order('created_at', { ascending: false }),
      ])
      if (cancelled) return

      let invRows = inv.data ?? []
      if (warehouseOnly && contact?.id) {
        try { invRows = withAllowances(invRows, await loadAllowances(contact.id)) } catch { /* stock as is */ }
        if (cancelled) return
      }
      setInventory(invRows)
      setOrders(ord.data ?? [])
      setRequests(req.data ?? [])

      const invIds = (inv.data ?? []).map((i) => i.id)
      const ordIds = (ord.data ?? []).map((o) => o.id)

      // Movements for this company's inventory
      let movs = []
      if (invIds.length) {
        const { data } = await supabase
          .from('warehouse_movements_client')
          .select('id, movement_type, quantity, notes, movement_date, inventory_item_id, warehouse_order_id, is_reserved, reservation_label, actor_display_name, actor_role')
          .in('inventory_item_id', invIds)
          .order('movement_date', { ascending: false })
          .limit(500)
        movs = data ?? []
        if (!cancelled) setMovements(movs)
      }

      // Request items + inventory join
      const reqIds = (req.data ?? []).map((r) => r.id)
      if (reqIds.length) {
        const { data: wri } = await supabase
          .from('warehouse_request_items')
          .select('id, request_id, inventory_id, qty, warehouse_inventory:inventory_id(product_name, variant)')
          .in('request_id', reqIds)
        if (!cancelled) {
          const byReq = {}
          for (const r of wri ?? []) {
            (byReq[r.request_id] = byReq[r.request_id] || []).push(r)
          }
          setRequestItems(byReq)
        }
      }

      // Addresses for shipments
      const addrIds = [...new Set((ord.data ?? []).map((o) => o.shipping_address_id).filter(Boolean))]
      if (addrIds.length) {
        const { data: addrs } = await supabase.from('addresses').select('*').in('id', addrIds)
        if (!cancelled) {
          const byId = {}
          for (const a of addrs ?? []) byId[a.id] = a
          setAddressesById(byId)
        }
      }

      // Movements per shipment (for shipment detail item rows)
      if (ordIds.length) {
        const byOrder = {}
        for (const m of movs) {
          if (!m.warehouse_order_id) continue
          (byOrder[m.warehouse_order_id] = byOrder[m.warehouse_order_id] || []).push(m)
        }
        if (!cancelled) setShipmentMovements(byOrder)
      }

      // Incoming ETA per inventory item (earliest eta from inbound orders touching that item)
      const todayStr = new Date().toISOString().slice(0, 10)
      const incoming = (ord.data ?? []).filter((o) => o.order_type === 'inbound' && o.eta && o.eta >= todayStr)
      const etaByInv = {}
      for (const o of incoming) {
        const ms = movs.filter((m) => m.warehouse_order_id === o.id)
        for (const m of ms) {
          const current = etaByInv[m.inventory_item_id]
          if (!current || o.eta < current) etaByInv[m.inventory_item_id] = o.eta
        }
      }
      if (!cancelled) setIncomingEtaByInv(etaByInv)

      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [company?.id, refresh])

  if (loading) return <Spinner />

  // Warehouse-only members: the stock grid shows what is shared with them; items that only appear
  // in a department colleague's order stay in `inventory` for names (Team access › departments).
  const stockItems = warehouseOnly ? inventory.filter((i) => i.shared) : inventory
  // Stock buckets for the inventory overview (out of stock / running low / in stock)
  const outOfStock = stockItems.filter((i) => (i.available_qty ?? 0) === 0)
  const runningLow = stockItems.filter((i) => (i.available_qty ?? 0) > 0 && (i.available_qty ?? 0) < LOW_STOCK_THRESHOLD)
  const inStock = stockItems.filter((i) => (i.available_qty ?? 0) >= LOW_STOCK_THRESHOLD)
  const invById = Object.fromEntries(inventory.map((i) => [i.id, i]))
  const canRestock = !!onStartProposalWithItems
  const openRestock = (invItems) => setRestockFor(invItems.map((i) => i.id))
  const pendingRequests = requests.filter((r) => r.status === 'pending').length

  // Derive "request by order" heuristically: none available — so just an empty map (kept for extensibility)
  const requestByOrderId = {}

  // Filtered movements
  const filteredMovements = movements.filter((m) => {
    if (productFilter && m.inventory_item_id !== productFilter) return false
    if (dateFrom && m.movement_date < dateFrom) return false
    if (dateTo && m.movement_date > dateTo + 'T23:59:59') return false
    return true
  })

  // Filtered shipments (orders)
  const filteredOrders = orders.filter((o) => {
    const matchesDate = (() => {
      if (!dateFrom && !dateTo) return true
      const d = o.order_date?.slice(0, 10)
      if (!d) return true
      if (dateFrom && d < dateFrom) return false
      if (dateTo && d > dateTo) return false
      return true
    })()
    if (!matchesDate) return false
    if (productFilter) {
      const ms = shipmentMovements[o.id] ?? []
      if (!ms.some((m) => m.inventory_item_id === productFilter)) return false
    }
    return true
  })

  // ── CSV exports — each tab downloads exactly the rows the customer sees ──────
  const slug = fileSlug(company?.name)
  const today = new Date().toISOString().slice(0, 10)
  const periodTag = (dateFrom || dateTo) ? `_${dateFrom || 'start'}_to_${dateTo || today}` : ''

  const inventoryCsvColumns = [
    { header: 'Product', value: (r) => r.product_name },
    { header: 'Variant', value: (r) => r.variant },
    { header: 'SKU', value: (r) => r.sku },
    { header: 'On hand', value: (r) => r.on_hand_qty },
    { header: 'Reserved', value: (r) => r.reserved_qty },
    { header: 'Available', value: (r) => r.available_qty },
    { header: 'Incoming', value: (r) => r.incoming_qty },
    { header: 'Warehouse', value: (r) => warehouseName(r.warehouse_key) },
    { header: 'Location', value: (r) => r.warehouse_location },
  ]

  const orderExportRows = filteredOrders.map((o) => {
    const addr = o.shipping_address_id ? addressesById[o.shipping_address_id] : null
    const ms = shipmentMovements[o.id] ?? []
    return {
      order_number: o.order_number,
      order_type: orderTypeLabel(o),
      status: o.status,
      destination: addr ? (addr.label || [addr.city, addr.country].filter(Boolean).join(', ')) : '',
      items: ms.length,
      units: ms.reduce((s, m) => s + Math.abs(m.quantity || 0), 0),
      order_date: o.order_date,
      eta: o.eta,
      carrier: o.carrier_name,
      tracking: o.tracking_number || o.tracking_url || '',
    }
  })
  const orderCsvColumns = [
    { header: 'Order #', value: (r) => r.order_number },
    { header: 'Type', value: (r) => r.order_type },
    { header: 'Status', value: (r) => r.status },
    { header: 'Destination', value: (r) => r.destination },
    { header: 'Items', value: (r) => r.items },
    { header: 'Units', value: (r) => r.units },
    { header: 'Order date', value: (r) => csvDate(r.order_date) },
    { header: 'ETA', value: (r) => csvDate(r.eta) },
    { header: 'Carrier', value: (r) => r.carrier },
    { header: 'Tracking', value: (r) => r.tracking },
  ]

  const movementExportRows = filteredMovements.map((m) => {
    const order = m.warehouse_order_id ? orders.find((o) => o.id === m.warehouse_order_id) : null
    const addr = order?.shipping_address_id ? addressesById[order.shipping_address_id] : null
    return {
      movement_date: m.movement_date,
      product: invById[m.inventory_item_id]?.product_name || '',
      type: m.movement_type,
      reserved: m.is_reserved ? 'yes' : '',
      reservation_label: m.reservation_label || '',
      order_number: order?.order_number || '',
      destination: addr ? (addr.label || [addr.city, addr.country].filter(Boolean).join(', ')) : '',
      actor: m.actor_display_name || '',
      actor_role: m.actor_role || '',
      quantity: (m.movement_type === 'inbound' ? 1 : -1) * (m.quantity || 0),
      notes: m.notes || '',
    }
  })
  const movementCsvColumns = [
    { header: 'Date', value: (r) => csvDate(r.movement_date) },
    { header: 'Item', value: (r) => r.product },
    { header: 'Type', value: (r) => r.type },
    { header: 'Reserved', value: (r) => r.reserved },
    { header: 'Reservation', value: (r) => r.reservation_label },
    { header: 'Order #', value: (r) => r.order_number },
    { header: 'Destination', value: (r) => r.destination },
    { header: 'By', value: (r) => r.actor },
    { header: 'By role', value: (r) => r.actor_role },
    { header: 'Quantity', value: (r) => r.quantity },
    { header: 'Notes', value: (r) => r.notes },
  ]

  // ── Warehouse makeover (Dex, 2 Dec 2026): hero with the stock at a glance, one restock card,
  // products grouped with their sizes, shipments as a readable list, movements per day. ──
  // Products that need attention first (out of stock, then running low), then A–Z.
  const urgency = (g) => { const w = Math.min(...g.variants.map((v) => v.available_qty ?? 0)); return w === 0 ? 0 : w < LOW_STOCK_THRESHOLD ? 1 : 2 }
  const products = groupProducts(stockItems).sort((a, b) => urgency(a) - urgency(b) || a.name.localeCompare(b.name))
  // Stock already on its way does not need another restock.
  const needsRestock = [...outOfStock, ...runningLow].filter((i) => !((i.incoming_qty ?? 0) > 0))
  const restockOut = needsRestock.filter((i) => (i.available_qty ?? 0) === 0)
  const restockProducts = groupProducts(needsRestock)
  const unitsAvailable = stockItems.reduce((s, i) => s + (i.available_qty ?? 0), 0)
  const unitsIncoming = stockItems.reduce((s, i) => s + (i.incoming_qty ?? 0), 0)
  const nextIncoming = Object.values(incomingEtaByInv).sort()[0] || null
  const outboundOpen = orders.filter((o) => o.order_type === 'outbound' && !isDoneStatus(o.status))
  const q = invSearch.trim().toLowerCase()
  const visibleProducts = products.filter((g) => {
    if (q && !`${g.name} ${g.variants.map((v) => `${v.variant || ''} ${v.sku || ''}`).join(' ')}`.toLowerCase().includes(q)) return false
    if (invFilter === 'low') return g.variants.some((v) => (v.available_qty ?? 0) > 0 && (v.available_qty ?? 0) < LOW_STOCK_THRESHOLD)
    if (invFilter === 'out') return g.variants.some((v) => (v.available_qty ?? 0) === 0)
    if (invFilter === 'incoming') return g.variants.some((v) => (v.incoming_qty ?? 0) > 0)
    return true
  })
  const openShip = (variants) => { setShipPreselect(variants || null); setWizardOpen(true) }
  const TABS = [
    { id: 'inventory', label: 'Stock', count: products.length },
    { id: 'requests', label: 'My requests', count: requests.length, dot: pendingRequests > 0 },
    { id: 'orders', label: 'Shipments', count: orders.length },
    { id: 'movements', label: 'Movements', count: movements.length },
    { id: 'spend', label: 'Shipping costs' },
  ]

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl bg-blue-600 text-white p-6 sm:p-8">
        <div className="relative z-10">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/70">Warehouse · {company?.name}</p>
          <h1 className="font-display uppercase text-[30px] sm:text-[40px] leading-none mt-3">Your stock</h1>
          <p className="text-lg sm:text-xl font-semibold mt-4">
            {stockItems.length === 0 ? 'No stock with us yet'
              : restockProducts.length ? `${restockProducts.length} ${restockProducts.length === 1 ? 'product needs' : 'products need'} restocking`
              : 'All stock is at a healthy level'}
          </p>
          <p className="text-sm text-white/80 mt-1">
            {stockItems.length === 0 ? 'Stock shows up here as soon as it arrives at our warehouse.' : 'Ship anything in stock to any address. We pick, pack and send it.'}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button onClick={() => openShip(null)} className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-white text-blue-700 text-sm font-semibold hover:bg-blue-50">
              <TruckIcon size={16} />Request a shipment<ArrowRight size={15} />
            </button>
            {canRestock && stockItems.length > 0 && (
              <button onClick={() => openRestock(needsRestock)} className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-white/10 ring-1 ring-white/30 text-white text-sm font-semibold hover:bg-white/15">
                <RefreshCw size={15} />Restock
              </button>
            )}
          </div>
          <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-2">
            {[
              ['Available now', `${unitsAvailable.toLocaleString('en-GB')} pcs`, `${products.length} product${products.length === 1 ? '' : 's'}`, () => { setTab('inventory'); setInvFilter('all') }],
              ['Arriving', unitsIncoming ? `+${unitsIncoming.toLocaleString('en-GB')} pcs` : 'Nothing', nextIncoming ? `First on ${formatDate(nextIncoming)}` : 'No stock on its way', () => { setTab('inventory'); setInvFilter('incoming') }],
              ['Shipments under way', outboundOpen.length, outboundOpen.length ? 'Follow them in Shipments' : 'None right now', () => setTab('orders')],
              ['Needs restocking', restockProducts.length, needsRestock.length ? `${groupProducts(restockOut).length} out of stock` : 'All good', () => { setTab('inventory'); setInvFilter(restockOut.length ? 'out' : 'low') }],
            ].map(([label, value, sub, onClick]) => (
              <button key={label} onClick={onClick} className="min-w-0 text-left rounded-xl bg-white/10 hover:bg-white/15 ring-1 ring-white/15 px-3.5 py-3 transition-colors">
                <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-white/65">{label}</span>
                <span className="block text-[17px] font-semibold mt-0.5 truncate">{value}</span>
                <span className="block text-[11px] text-white/65 truncate">{sub}</span>
              </button>
            ))}
          </div>
        </div>
        <div aria-hidden="true" className="absolute -right-24 -top-24 w-80 h-80 rounded-full bg-white/[0.06]" />
        <div aria-hidden="true" className="absolute -right-10 -bottom-32 w-72 h-72 rounded-full bg-white/[0.05]" />
      </section>

      {!warehouseOnly && !hasPartnerPlan(company) && <PartnerPlanUpsell variant="banner" feature="Warehousing" icon={Warehouse} />}

      {canRestock && restockProducts.length > 0 && (
        <section className="bg-white rounded-2xl border border-amber-200 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0"><AlertTriangle size={18} /></span>
              <div>
                <p className="text-[15px] font-semibold text-gray-900">Running low: restock in time</p>
                <p className="text-sm text-gray-500">Below {LOW_STOCK_THRESHOLD} pieces. Restocking takes a few weeks, so reorder before you run out.</p>
              </div>
            </div>
            <button onClick={() => openRestock(needsRestock)} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-blue-600 text-white text-sm font-medium hover:bg-blue-700">
              <RefreshCw size={14} />Restock {restockProducts.length === 1 ? 'it' : `these ${restockProducts.length}`}
            </button>
          </div>
          <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
            {restockProducts.map((g) => (
              <button key={g.key} onClick={() => setSelectedInv(g.variants[0])} className="shrink-0 flex items-center gap-2.5 rounded-xl border border-gray-200 bg-gray-50 hover:border-blue-300 pl-1.5 pr-3 py-1.5 text-left">
                <span className="w-10 h-10 rounded-lg bg-white overflow-hidden flex items-center justify-center shrink-0">
                  {g.photo ? <img src={g.photo} alt="" className="w-full h-full object-cover" /> : <Package size={16} className="text-gray-300" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-gray-900 max-w-[180px] truncate">{g.name}</span>
                  <span className="block text-xs">
                    {g.variants.map((v, i) => (
                      <span key={v.id} className={(v.available_qty ?? 0) === 0 ? 'text-red-600' : 'text-amber-700'}>
                        {i > 0 && <span className="text-gray-300"> · </span>}{v.variant ? `${v.variant} ` : ''}{(v.available_qty ?? 0) === 0 ? 'out' : `${v.available_qty} left`}
                      </span>
                    ))}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="flex gap-1 p-1 bg-white border border-gray-200 rounded-full w-fit max-w-full overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`shrink-0 inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-sm font-medium transition-colors ${tab === t.id ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
          >
            {t.label}
            {t.count != null && <span className={`text-xs tabular-nums ${tab === t.id ? 'text-white/70' : 'text-gray-400'}`}>{t.count}</span>}
            {t.dot && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-label="Waiting for review" />}
          </button>
        ))}
      </div>

      {tab === 'inventory' && (
        stockItems.length === 0 ? (
          <EmptyState icon={Package} title="No stock yet" description="Stock shows up here as soon as it arrives at our warehouse. Choose Store in warehouse when you start a proposal." />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input value={invSearch} onChange={(e) => setInvSearch(e.target.value)} placeholder="Search your stock" className="w-full h-10 pl-9 pr-3 rounded-full border border-gray-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              {[
                ['all', 'All'],
                ['low', `Running low${runningLow.length ? ` · ${groupProducts(runningLow).length}` : ''}`],
                ['out', `Out of stock${outOfStock.length ? ` · ${groupProducts(outOfStock).length}` : ''}`],
                ['incoming', 'Arriving'],
              ].map(([id, label]) => (
                <button key={id} onClick={() => setInvFilter(id)} className={`h-9 px-3.5 rounded-full text-sm font-medium border transition-colors ${invFilter === id ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300'}`}>{label}</button>
              ))}
              <div className="ml-auto"><ExportCsvButton filename={`${slug}-inventory-${today}.csv`} columns={inventoryCsvColumns} rows={stockItems} /></div>
            </div>
            {visibleProducts.length === 0 ? (
              <EmptyState icon={Search} title="Nothing matches" description="Try another search or filter." />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                {visibleProducts.map((g) => (
                  <ProductCard
                    key={g.key}
                    group={g}
                    incomingEtaByInv={incomingEtaByInv}
                    onOpen={(v) => setSelectedInv(v)}
                    onShip={() => openShip(g.variants.filter((v) => (v.available_qty ?? 0) > 0))}
                    onRestock={canRestock ? () => openRestock(g.variants) : undefined}
                  />
                ))}
              </div>
            )}
          </div>
        )
      )}

      {tab === 'requests' && (
        requests.length === 0 ? (
          <EmptyState
            icon={TruckIcon}
            title="No shipment requests yet"
            description="Request a shipment from your stock. We reserve the items, pack them and send them to the address you choose."
            action={<PrimaryButton onClick={() => openShip(null)}><Plus size={16} />Request a shipment</PrimaryButton>}
          />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {requests.map((r) => (
              <RequestCard key={r.id} request={r} items={requestItems[r.id]} onClick={() => setSelectedRequest({ request: r, items: requestItems[r.id] })} />
            ))}
          </div>
        )
      )}

      {tab === 'orders' && (
        <>
          <FiltersBar
            products={inventory}
            productId={productFilter}
            onProductChange={setProductFilter}
            dateFrom={dateFrom}
            dateTo={dateTo}
            onDateChange={({ from, to }) => { setDateFrom(from); setDateTo(to) }}
            extra={<ExportCsvButton filename={`${slug}-shipments-${today}${periodTag}.csv`} columns={orderCsvColumns} rows={orderExportRows} />}
          />
          {filteredOrders.length === 0 ? (
            <EmptyState icon={TruckIcon} title={orders.length === 0 ? 'No shipments yet' : 'Nothing matches your filters'} description={orders.length === 0 ? 'Shipments to your addresses and stock arriving at our warehouse show up here.' : 'Change the filters to see more.'} />
          ) : (
            [['Under way', filteredOrders.filter((o) => !isDoneStatus(o.status))], ['Done', filteredOrders.filter((o) => isDoneStatus(o.status))]]
              .filter(([, list]) => list.length)
              .map(([label, list]) => (
                <section key={label}>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-500 mb-2">{label} · {list.length}</p>
                  <ul className="bg-white rounded-2xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
                    {list.map((o) => {
                      const addr = o.shipping_address_id ? addressesById[o.shipping_address_id] : null
                      const ms = shipmentMovements[o.id] ?? []
                      return (
                        <ShipmentRow
                          key={o.id}
                          order={o}
                          address={addr}
                          movements={ms}
                          inventoryById={invById}
                          onOpen={() => setSelectedShipment({ order: o, address: addr, items: ms })}
                        />
                      )
                    })}
                  </ul>
                </section>
              ))
          )}
        </>
      )}

      {tab === 'spend' && (
        <SpendTab
          requests={requests}
          dateFrom={dateFrom}
          dateTo={dateTo}
          onDateChange={({ from, to }) => { setDateFrom(from); setDateTo(to) }}
          filename={`${slug}-shipping-costs-${today}${periodTag}.csv`}
        />
      )}

      {tab === 'movements' && (
        <>
          <FiltersBar
            products={inventory}
            productId={productFilter}
            onProductChange={setProductFilter}
            dateFrom={dateFrom}
            dateTo={dateTo}
            onDateChange={({ from, to }) => { setDateFrom(from); setDateTo(to) }}
            extra={<ExportCsvButton filename={`${slug}-movements-${today}${periodTag}.csv`} columns={movementCsvColumns} rows={movementExportRows} />}
          />
          {filteredMovements.length === 0 ? (
            <EmptyState icon={Activity} title={movements.length === 0 ? 'No movements yet' : 'Nothing matches your filters'} description={movements.length === 0 ? 'Every piece that comes in or goes out shows up here.' : 'Change the filters to see more.'} />
          ) : (
            <MovementList
              movements={filteredMovements}
              orders={orders}
              addressesById={addressesById}
              inventoryById={invById}
              onOpenOrder={(order, addr) => setSelectedShipment({ order, address: addr, items: shipmentMovements[order.id] ?? [] })}
            />
          )}
        </>
      )}

      {selectedInv && (
        <InventoryDetail
          item={selectedInv}
          ordersById={Object.fromEntries(orders.map((o) => [o.id, o]))}
          addressesById={addressesById}
          requestByOrderId={requestByOrderId}
          onClose={() => setSelectedInv(null)}
          onRestock={canRestock ? (item) => { setSelectedInv(null); openRestock([item]) } : undefined}
          onShip={(item) => { setSelectedInv(null); openShip([item]) }}
        />
      )}
      {selectedRequest && (
        <RequestDetail
          request={selectedRequest.request}
          items={selectedRequest.items}
          // Warehouse-only members can change only their own requests (the database says the same).
          canEdit={!warehouseOnly || selectedRequest.request.requested_by_contact_id === contact?.id}
          onEdit={() => { setEditingRequest(selectedRequest); setSelectedRequest(null) }}
          onClose={() => setSelectedRequest(null)}
        />
      )}
      {editingRequest && (
        <EditShipmentRequest
          request={editingRequest.request}
          items={editingRequest.items}
          company={company}
          contact={contact}
          onClose={() => setEditingRequest(null)}
          onSaved={() => setRefresh((r) => r + 1)}
        />
      )}
      {selectedShipment && (
        <ShipmentDetail
          order={selectedShipment.order}
          address={selectedShipment.address}
          items={selectedShipment.items}
          inventoryById={invById}
          onClose={() => setSelectedShipment(null)}
        />
      )}
      {wizardOpen && (
        <RequestShipmentWizard
          company={company}
          contact={contact}
          preselect={shipPreselect}
          onClose={() => { setWizardOpen(false); setShipPreselect(null) }}
          onCreated={() => { setTab('requests'); setRefresh((r) => r + 1) }}
        />
      )}
      {restockFor && (
        <RestockModal
          company={company}
          inventory={inventory}
          preselectedInvIds={restockFor}
          onClose={() => setRestockFor(null)}
          onStart={(items, formPatch) => {
            setRestockFor(null)
            onStartProposalWithItems?.(items, formPatch)
          }}
        />
      )}
    </div>
  )
}

// --- Request detail drawer (full view) ---
// --- Shipping-cost history ---
function SpendTab({ requests, dateFrom = '', dateTo = '', onDateChange, filename = 'shipping-costs.csv' }) {
  // Only requests that carry a quoted price (i.e. went through the calculator)
  const priced = (requests || []).filter((r) => r.quoted_price_cents != null && r.created_at)

  const now = new Date()
  const startOfThisYear = new Date(now.getFullYear(), 0, 1)
  const startOfLast30 = new Date(now.getTime() - 30 * 24 * 3600 * 1000)
  const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1)

  const inWindow = (r, from, to) => {
    const d = new Date(r.created_at)
    return d >= from && (!to || d < to)
  }
  const sum = (rows) => rows.reduce((s, r) => s + (r.quoted_price_cents || 0), 0)

  const thisYear = priced.filter((r) => inWindow(r, startOfThisYear))
  const last30 = priced.filter((r) => inWindow(r, startOfLast30))
  const thisMonth = priced.filter((r) => inWindow(r, startOfThisMonth))

  // The chosen period scopes the detailed list + monthly breakdown + export.
  // The top tiles stay as their own labelled windows (this month / 30d / YTD).
  const rangeRows = priced.filter((r) => {
    const d = String(r.created_at).slice(0, 10)
    if (dateFrom && d < dateFrom) return false
    if (dateTo && d > dateTo) return false
    return true
  })

  const spendCsvColumns = [
    { header: 'Date', value: (r) => csvDate(r.created_at) },
    { header: 'Recipient', value: (r) => r.ship_to_name || '' },
    { header: 'City', value: (r) => r.ship_to_city || '' },
    { header: 'Country', value: (r) => r.ship_to_country || '' },
    { header: 'Carrier', value: (r) => r.quoted_carrier_name || '' },
    { header: 'Service', value: (r) => r.quoted_service_label || '' },
    { header: 'Speed', value: (r) => r.quoted_speed || '' },
    { header: 'Price (EUR)', value: (r) => csvEur(r.quoted_price_cents) },
    { header: 'VAT', value: (r) => (r.quoted_price_includes_vat ? 'incl' : 'excl') },
    { header: 'Status', value: (r) => r.status || '' },
  ]

  // Group by year-month (within the chosen period)
  const byMonth = {}
  for (const r of rangeRows) {
    const d = new Date(r.created_at)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    if (!byMonth[key]) byMonth[key] = []
    byMonth[key].push(r)
  }
  const months = Object.keys(byMonth).sort().reverse()
  const monthMax = Math.max(1, ...months.map((m) => sum(byMonth[m])))

  if (priced.length === 0) {
    return (
      <EmptyState
        icon={TruckIcon}
        title="No priced shipments yet"
        description="Once you request a shipment with the live price calculator, the cost history will appear here."
      />
    )
  }

  return (
    <div className="space-y-5">
      {/* Period + export */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs text-gray-500"><Filter size={12} />Period:</span>
          <input type="date" value={dateFrom} onChange={(e) => onDateChange?.({ from: e.target.value, to: dateTo })} className="px-2 py-1.5 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          <span className="text-gray-400 text-xs">→</span>
          <input type="date" value={dateTo} onChange={(e) => onDateChange?.({ from: dateFrom, to: e.target.value })} className="px-2 py-1.5 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" />
          {(dateFrom || dateTo) && <button onClick={() => onDateChange?.({ from: '', to: '' })} className="text-xs text-gray-500 hover:text-gray-700 ml-1">Clear</button>}
        </div>
        <ExportCsvButton filename={filename} columns={spendCsvColumns} rows={rangeRows} />
      </div>

      {/* Top stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatTile label="This month" value={formatCents(sum(thisMonth))} sub={`${thisMonth.length} shipment${thisMonth.length === 1 ? '' : 's'}`} tone="blue" />
        <StatTile label="Last 30 days" value={formatCents(sum(last30))} sub={`${last30.length} shipment${last30.length === 1 ? '' : 's'}`} tone="indigo" />
        <StatTile label={`Year-to-date · ${now.getFullYear()}`} value={formatCents(sum(thisYear))} sub={`${thisYear.length} shipment${thisYear.length === 1 ? '' : 's'} · avg ${formatCents(thisYear.length ? sum(thisYear) / thisYear.length : 0)}`} tone="green" />
      </div>

      {/* Monthly bar list */}
      <div className="border border-gray-200 rounded-xl bg-white overflow-hidden">
        <div className="px-4 py-2 border-b border-gray-200 bg-gray-50 text-xs font-semibold text-gray-700 uppercase tracking-wide">Spend by month</div>
        <div className="divide-y divide-gray-100">
          {months.map((m) => {
            const total = sum(byMonth[m])
            const pct = Math.max(2, Math.round((total / monthMax) * 100))
            const [y, mm] = m.split('-')
            const label = new Date(Number(y), Number(mm) - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
            return (
              <div key={m} className="px-4 py-2.5 flex items-center gap-3 text-sm">
                <div className="w-20 text-xs font-medium text-gray-600">{label}</div>
                <div className="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden">
                  <div className="h-full bg-blue-500" style={{ width: `${pct}%` }} />
                </div>
                <div className="w-28 text-right text-xs">
                  <div className="font-semibold text-gray-900">{formatCents(total)}</div>
                  <div className="text-[10px] text-gray-500">{byMonth[m].length} shipment{byMonth[m].length === 1 ? '' : 's'}</div>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Full priced-request list */}
      <div className="border border-gray-200 rounded-xl bg-white overflow-hidden">
        <div className="px-4 py-2 border-b border-gray-200 bg-gray-50 text-xs font-semibold text-gray-700 uppercase tracking-wide">All priced shipments{(dateFrom || dateTo) ? ` · ${rangeRows.length} in period` : ''}</div>
        <div className="divide-y divide-gray-100">
          {rangeRows.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map((r) => (
            <div key={r.id} className="px-4 py-3 flex items-start gap-3 text-sm">
              <div className="text-xs text-gray-400 w-20 flex-shrink-0">{formatDate(r.created_at)}</div>
              <div className="flex-1 min-w-0">
                <div className="font-medium text-gray-900 truncate">{r.ship_to_name || r.ship_to_city || 'Shipment'}</div>
                <div className="text-[11px] text-gray-500 truncate">
                  {[r.ship_to_city, r.ship_to_country].filter(Boolean).join(' · ')}
                  {r.quoted_carrier_name && <> · {r.quoted_carrier_name}</>}
                  {r.quoted_speed && <> · {r.quoted_speed}</>}
                </div>
              </div>
              <div className="text-right flex-shrink-0">
                <div className="text-sm font-semibold text-gray-900">{formatCents(r.quoted_price_cents)}</div>
                <div className="text-[10px] text-gray-500">{r.quoted_price_includes_vat ? 'incl. VAT' : 'excl. VAT'}</div>
              </div>
              <StatusBadge status={r.status} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function StatTile({ label, value, sub, tone = 'gray' }) {
  const tones = {
    blue: 'border-blue-200 bg-blue-50 text-blue-900',
    indigo: 'border-indigo-200 bg-indigo-50 text-indigo-900',
    green: 'border-green-200 bg-green-50 text-green-900',
    gray: 'border-gray-200 bg-white text-gray-900',
  }
  return (
    <div className={`rounded-xl border p-4 ${tones[tone] || tones.gray}`}>
      <div className="text-xs font-semibold uppercase tracking-wide opacity-80">{label}</div>
      <div className="mt-1 text-2xl font-bold">{value}</div>
      {sub && <div className="text-xs opacity-70 mt-0.5">{sub}</div>}
    </div>
  )
}

function RequestDetail({ request, items, canEdit = true, onEdit, onClose }) {
  const requester = request.requested_by_contact
  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-2xl bg-white h-full overflow-y-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between sticky top-0 bg-white z-10">
          <div>
            <div className="text-xs text-gray-500">Shipment request{eventNameOf(request) && request.ship_to_name ? ` · ${request.ship_to_name}` : ''}</div>
            <h2 className="text-lg font-semibold text-gray-900">{eventNameOf(request) || request.ship_to_name || 'Request'}</h2>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
        </div>
        <div className="p-6 space-y-5">
          <div className="flex items-center gap-2 flex-wrap">
            <StatusBadge status={request.status} />
            {request.shipping_speed && <Badge tone={request.shipping_speed === 'express' ? 'purple' : 'gray'}>{request.shipping_speed}</Badge>}
            {request.ship_asap && <Badge tone="blue"><Zap size={10} className="mr-0.5" />ASAP</Badge>}
          </div>

          {/* FB-195: change the request while it is pending; after that it is locked, and we say why. */}
          {request.status === 'pending' && canEdit ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5">
              <div className="text-xs text-blue-900">Need to add a phone number, change the items or add a note? You can until we approve the request.</div>
              <PrimaryButton onClick={onEdit} className="shrink-0"><Pencil size={14} />Edit request</PrimaryButton>
            </div>
          ) : request.status === 'pending' ? (
            <div className="text-xs text-gray-600 rounded-lg bg-gray-50 px-3 py-2.5 flex items-center gap-1.5">
              <Lock size={12} className="text-gray-400 flex-shrink-0" />Only the colleague who sent this request can change it.
            </div>
          ) : request.status !== 'cancelled' ? (
            <div className="text-xs text-gray-600 rounded-lg bg-gray-50 px-3 py-2.5 flex items-center gap-1.5">
              <Lock size={12} className="text-gray-400 flex-shrink-0" />
              {request.status === 'approved' ? 'We approved this request and are preparing it, so it can no longer be changed here.' : 'This request has shipped, so it can no longer be changed.'} Need a change? Contact your account manager.
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-4 text-sm">
            <div><div className="text-xs text-gray-500">Delivery date</div><div className="text-gray-900 font-medium">{request.ship_asap ? 'ASAP' : formatDate(request.requested_date) || '—'}</div></div>
            <div><div className="text-xs text-gray-500">Created</div><div className="text-gray-900">{formatDate(request.created_at)}</div></div>
            <div><div className="text-xs text-gray-500">Requested by</div><div className="text-gray-900">{requester ? `${requester.first_name} ${requester.last_name}` : '—'}</div></div>
            <div><div className="text-xs text-gray-500">Handled at</div><div className="text-gray-900">{formatDate(request.handled_at) || '—'}</div></div>
          </div>

          <div>
            <div className="text-xs text-gray-500 mb-2 font-semibold flex items-center gap-1"><MapPin size={12} />Shipping to</div>
            <div className="border border-gray-200 rounded-lg p-3 bg-gray-50">
              <div className="text-sm font-medium text-gray-900">{request.ship_to_name || '—'}</div>
              <div className="text-xs text-gray-600 mt-0.5">
                {[request.ship_to_address, request.ship_to_postcode, request.ship_to_city, request.ship_to_country].filter(Boolean).join(', ')}
              </div>
              {request.ship_to_contact_name && (
                <div className="text-[11px] text-gray-600 mt-2 pt-2 border-t border-gray-200 flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1"><User size={10} />{request.ship_to_contact_name}</span>
                  {request.ship_to_contact_phone && <a href={`tel:${request.ship_to_contact_phone}`} className="inline-flex items-center gap-1 hover:text-blue-600"><Phone size={10} />{request.ship_to_contact_phone}</a>}
                  {request.ship_to_contact_email && <a href={`mailto:${request.ship_to_contact_email}`} className="inline-flex items-center gap-1 hover:text-blue-600"><Mail size={10} />{request.ship_to_contact_email}</a>}
                </div>
              )}
            </div>
          </div>

          {items?.length > 0 && (
            <div>
              <div className="text-xs text-gray-500 mb-2 font-semibold">Items ({items.reduce((s, i) => s + i.qty, 0)} units)</div>
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-gray-600">Product</th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-gray-600">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((i) => (
                      <tr key={i.id} className="border-t border-gray-100">
                        <td className="px-3 py-2 text-gray-900">
                          {i.warehouse_inventory?.product_name || i.inventory_id}
                          {i.warehouse_inventory?.variant && <span className="text-xs text-gray-500 ml-1">· {i.warehouse_inventory.variant}</span>}
                        </td>
                        <td className="px-3 py-2 text-right font-medium text-gray-900">{i.qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <ReturnBlock x={request} />

          {request.notes && (
            <div>
              <div className="text-xs text-gray-500 mb-1 font-semibold">Notes</div>
              <div className="text-sm text-gray-700 whitespace-pre-wrap bg-gray-50 rounded-lg p-3">{request.notes}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
