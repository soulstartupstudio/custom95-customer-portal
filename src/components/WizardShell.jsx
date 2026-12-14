import { useEffect } from 'react'
import { X, Check, ChevronLeft, ChevronRight } from 'lucide-react'

// Shared frame for the portal's step-by-step flows (Start proposal, Request a shipment), Dex,
// 2 Dec 2026. One look everywhere: an eyebrow + the question of this step, a step bar you can
// click back through, a calm grey body, an optional summary column, and a footer that says why
// you cannot continue yet instead of only greying out the button.
//
// steps: [{ id, label, title, subtitle }]. `aside` renders as a right column on large screens.
export default function WizardShell({
  eyebrow, icon: Icon, steps, step, onStep, onClose, onBack, onNext, nextLabel = 'Next', canNext = true,
  blockedReason = null, busy = false, aside = null, footerLeft = null, children, wide = false,
  // Optional: when given, a blocked Next stays clickable and calls this instead, so the
  // step can mark every missing field at once rather than leaving a dead button.
  onBlockedNext = null,
}) {
  const nextIsLive = canNext || !!onBlockedNext
  const s = steps[step] || {}
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, busy])
  return (
    <div translate="no" className="notranslate fixed inset-0 z-50 bg-black/40 flex items-stretch sm:items-center justify-center sm:p-4" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={s.title || eyebrow}
        className={`w-full ${aside || wide ? 'max-w-5xl' : 'max-w-3xl'} bg-white sm:rounded-2xl shadow-xl h-full sm:h-auto sm:max-h-[92vh] flex flex-col overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-gray-200">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-600 inline-flex items-center gap-1.5">
                {Icon && <Icon size={12} />}{eyebrow} · Step {step + 1} of {steps.length}
              </p>
              <h2 className="text-xl font-semibold text-gray-900 mt-0.5">{s.title || s.label}</h2>
              {s.subtitle && <p className="text-sm text-gray-500 mt-1">{s.subtitle}</p>}
            </div>
            <button onClick={onClose} disabled={busy} className="w-9 h-9 rounded-full hover:bg-gray-100 text-gray-500 flex items-center justify-center shrink-0" aria-label="Close"><X size={18} /></button>
          </div>
          <ol className="mt-4 flex items-center gap-1.5 sm:gap-2">
            {steps.map((st, i) => {
              const done = i < step
              const clickable = done && onStep && !busy
              return (
                <li key={st.id} className={`flex items-center gap-1.5 sm:gap-2 min-w-0 ${i === step ? 'flex-[1.6] sm:flex-1' : 'flex-1'}`}>
                  <button
                    type="button"
                    disabled={!clickable}
                    onClick={() => clickable && onStep(i)}
                    className={`flex items-center gap-1.5 ${i === step ? 'shrink-0' : 'min-w-0'} ${clickable ? 'hover:opacity-80' : 'cursor-default'}`}
                    aria-current={i === step ? 'step' : undefined}
                  >
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 ${
                      done ? 'bg-blue-600 text-white' : i === step ? 'bg-white text-blue-600 ring-2 ring-blue-600' : 'bg-gray-100 text-gray-400'
                    }`}>
                      {done ? <Check size={12} /> : i + 1}
                    </span>
                    <span className={`text-xs truncate ${i === step ? 'font-semibold text-gray-900' : done ? 'text-gray-700' : 'text-gray-400 hidden sm:inline'}`}>{st.label}</span>
                  </button>
                  {i < steps.length - 1 && <span className={`flex-1 h-0.5 rounded-full min-w-[8px] ${done ? 'bg-blue-600' : 'bg-gray-200'}`} />}
                </li>
              )
            })}
          </ol>
        </div>

        <div className="flex-1 min-h-0 flex">
          <div className="flex-1 min-w-0 overflow-y-auto bg-gray-50 px-5 sm:px-6 py-5">{children}</div>
          {aside && <aside className="hidden lg:block w-[320px] shrink-0 border-l border-gray-200 overflow-y-auto bg-white">{aside}</aside>}
        </div>

        <div className="px-5 sm:px-6 py-3.5 border-t border-gray-200 bg-white flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2">
          <button
            type="button"
            onClick={onBack}
            disabled={busy}
            className="inline-flex items-center gap-1 h-10 px-4 rounded-full border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <ChevronLeft size={15} />{step === 0 ? 'Cancel' : 'Back'}
          </button>
          <div className="order-first sm:order-none basis-full sm:basis-auto flex-1 min-w-0 text-left sm:text-right">
            {!canNext && blockedReason ? <span className="text-xs sm:text-sm text-amber-700">{blockedReason}</span> : footerLeft}
          </div>
          <button
            type="button"
            onClick={canNext ? onNext : onBlockedNext || undefined}
            disabled={!nextIsLive || busy}
            className="inline-flex items-center gap-1.5 h-10 px-5 rounded-full bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            {nextLabel}{step < steps.length - 1 && <ChevronRight size={15} />}
          </button>
        </div>
      </div>
    </div>
  )
}
