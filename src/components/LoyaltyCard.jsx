import { useEffect, useState } from 'react'
import { Gift, Sparkles, Check, Lock, ArrowRight, Loader2 } from 'lucide-react'
import { formatCents } from './ui'
import { LOYALTY_TIERS, fetchMerchCreditBalance, fetchRollingSpendCents, loyaltyProgress } from '../lib/loyalty'
import { hasPartnerPlan, requestPlanInterest } from '../lib/planBenefits'

// Compact euro formatting for the tier ladder (€10k, €1M) so chips stay tidy.
function shortEur(cents) {
  const eur = cents / 100
  if (eur >= 1000000) return `€${(eur / 1000000).toFixed(eur % 1000000 === 0 ? 0 : 1)}M`
  if (eur >= 1000) return `€${(eur / 1000).toFixed(eur % 1000 === 0 ? 0 : 1)}k`
  return `€${eur}`
}
// Credit amounts in full (€1,250, not €1.3k): these are exact promises.
const creditEur = (cents) => `€${Math.round(cents / 100).toLocaleString('en-GB')}`

// Loyalty programme + merch-credit panel for the customer dashboard. Shows the
// available credit balance and a progress bar toward the next loyalty milestone
// based on rolling 12-month spend. Credit can also be granted manually by the
// team — it all lands in the same balance shown here.
// Loyalty credits are a partner benefit (Dex, 30 Nov 2026): without a plan the card
// becomes "Unlock loyalty credits — become a partner", with what they would have earned.
export default function LoyaltyCard({ company, onUseCredit, onBecomePartner }) {
  const [balance, setBalance] = useState(0)
  const [spend, setSpend] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!company?.id) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      const [bal, sp] = await Promise.all([
        fetchMerchCreditBalance(company.id),
        fetchRollingSpendCents(company.id),
      ])
      if (cancelled) return
      setBalance(bal)
      setSpend(sp)
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [company?.id])

  if (loading) return null

  const { next, pct, toNext, earned } = loyaltyProgress(spend)
  if (!hasPartnerPlan(company)) {
    return <LockedLoyalty spend={spend} earned={earned} next={next} balance={balance} onUseCredit={onUseCredit} onBecomePartner={onBecomePartner} />
  }

  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
          <Sparkles size={14} className="text-amber-500" />Loyalty &amp; credit
        </h3>
        <span className="text-[11px] text-gray-400">Rolling 12-month investment</span>
      </div>

      <div className="p-5 space-y-5">
        {/* Balance */}
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-gray-500">
              <Gift size={13} className="text-emerald-500" />Available credit
            </div>
            <div className="text-3xl font-bold text-gray-900 mt-1">{formatCents(balance)}</div>
            <div className="text-[11px] text-gray-400 mt-0.5">Use it as a discount on your next proposal.</div>
          </div>
          {balance > 0 && onUseCredit && (
            <button
              onClick={onUseCredit}
              className="text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3 py-2 whitespace-nowrap"
            >
              Use in a proposal
            </button>
          )}
        </div>

        {/* Loyalty progress */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-600">
              You've invested <strong className="text-gray-900">{formatCents(spend)}</strong> in the last 12 months
            </span>
            {earned > 0 && (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <Check size={11} />Earned {formatCents(earned)}
              </span>
            )}
          </div>

          {/* Bar */}
          <div className="relative h-2.5 rounded-full bg-gray-100 overflow-hidden">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-amber-400 to-emerald-500 transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>

          {next ? (
            <p className="text-xs text-gray-500">
              Invest <strong className="text-gray-900">{formatCents(toNext)}</strong> more to unlock{' '}
              <strong className="text-emerald-700">{formatCents(next.credit)}</strong> loyalty credit at {shortEur(next.spend)} annual investment.
            </p>
          ) : (
            <p className="text-xs text-emerald-700">You've reached the top loyalty tier — nice work! 🎉</p>
          )}
          <p className="text-[11px] text-gray-400">Partner benefit: 2.5% of what you invest comes back as credit, paid at each milestone. Credit is valid for 6 months.</p>
        </div>

        {/* Tier ladder */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {LOYALTY_TIERS.map((t) => {
            const reached = spend >= t.spend
            const isNext = next && t.spend === next.spend
            return (
              <div
                key={t.spend}
                title={`At ${shortEur(t.spend)} invested: +${formatCents(t.credit)} credit (2.5% of the step)`}
                className={`text-[10px] px-2 py-1 rounded-full border inline-flex items-center gap-1 ${
                  reached
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : isNext
                    ? 'bg-amber-50 border-amber-300 text-amber-700 font-medium'
                    : 'bg-gray-50 border-gray-200 text-gray-400'
                }`}
              >
                {reached && <Check size={9} />}
                {shortEur(t.spend)} → +{creditEur(t.credit)}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// Not a partner: show what loyalty credits would bring, and how to unlock them.
export function LockedLoyalty({ spend, earned, next, balance, onUseCredit, onBecomePartner }) {
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState(null)
  const ask = async () => {
    setSending(true); setError(null)
    try { await requestPlanInterest({ feature: 'Loyalty credits' }); setSent(true) }
    catch (e) { setError(e?.message || 'Could not send your request. Please contact your account manager.') }
    finally { setSending(false) }
  }
  return (
    <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-emerald-50 overflow-hidden">
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center flex-shrink-0">
            <Lock size={18} />
          </div>
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-amber-700 mb-0.5">
              <Sparkles size={11} />Partner benefit
            </div>
            <h3 className="text-base font-semibold text-gray-900">Unlock loyalty credits. Become a partner.</h3>
            <p className="text-sm text-gray-600 mt-0.5">
              Partners get 2.5% of what they invest back as credit for their next orders, paid out at every milestone.
            </p>
          </div>
        </div>

        {/* What they miss out on: the credit they would have as a partner today. */}
        <div className="rounded-xl bg-white border border-amber-200 px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              {earned > 0 ? 'Loyalty credit you are missing out on' : 'Your first loyalty credit as a partner'}
            </div>
            <div className="text-3xl font-bold text-amber-600 mt-1">{creditEur(earned > 0 ? earned : LOYALTY_TIERS[0].credit)}</div>
            <p className="text-xs text-gray-500 mt-1">
              {earned > 0
                ? <>Based on the <strong className="text-gray-900">{formatCents(spend)}</strong> you invested in the last 12 months. As a partner, this would be yours to spend on your next orders.</>
                : <>At {shortEur(LOYALTY_TIERS[0].spend)} invested. You invested {formatCents(spend)} in the last 12 months.</>}
            </p>
          </div>
          {next && earned > 0 && (
            <div className="text-xs text-gray-600 sm:text-right shrink-0 sm:pl-4 sm:border-l sm:border-amber-100">
              Next milestone {shortEur(next.spend)}:<br /><strong className="text-amber-700">+{creditEur(next.credit)}</strong> more
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {LOYALTY_TIERS.map((t) => (
            <div key={t.spend} title={`At ${shortEur(t.spend)} invested: +${formatCents(t.credit)} credit`}
              className={`text-[10px] px-2 py-1 rounded-full border inline-flex items-center gap-1 ${spend >= t.spend ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-gray-50 border-gray-200 text-gray-400'}`}>
              <Lock size={9} />{shortEur(t.spend)} → +{creditEur(t.credit)}
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onBecomePartner && (
            <button onClick={onBecomePartner} className="inline-flex items-center gap-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-4 py-2">
              Become a partner<ArrowRight size={14} />
            </button>
          )}
          {sent ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-green-100 text-green-800 text-sm font-medium"><Check size={15} />Request sent. We'll be in touch.</span>
          ) : (
            <button onClick={ask} disabled={sending} className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg px-4 py-2 disabled:opacity-60">
              {sending && <Loader2 size={14} className="animate-spin" />}Ask my account manager
            </button>
          )}
        </div>
        {error && <p className="text-xs text-red-600">{error}</p>}

        {balance > 0 && (
          <div className="flex items-center justify-between gap-3 pt-3 border-t border-amber-100">
            <span className="text-xs text-gray-600 inline-flex items-center gap-1.5"><Gift size={13} className="text-emerald-500" />You still have <strong className="text-gray-900">{formatCents(balance)}</strong> credit to use.</span>
            {onUseCredit && <button onClick={onUseCredit} className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap">Use in a proposal</button>}
          </div>
        )}
      </div>
    </div>
  )
}
