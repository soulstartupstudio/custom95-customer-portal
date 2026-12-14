import { useEffect, useRef } from 'react'
import { FileText, X } from 'lucide-react'
import { PROPOSAL_STEPS, draftStepIndex } from '../lib/proposalDraft'

// Shown when the customer starts something new (Start proposal, Re-order, Restock…)
// while another proposal is still in progress. The portal keeps one draft per
// company, and every new session used to autosave over it, so a half-written
// proposal vanished the moment the customer clicked Re-order. Now they choose:
//
//   with products  → add them to the proposal in progress, or start a separate one
//                    (that one runs without autosave, so the saved proposal is kept)
//   without        → continue the saved proposal, or start a new one (discards it)
//
// request: { prefill, multi: { items, form }, startAt } — what the customer asked to open.
export default function DraftChoiceDialog({ draft, request, onCancel, onContinue, onSeparate, onStartOver }) {
  const primaryRef = useRef(null)
  useEffect(() => {
    primaryRef.current?.focus()
    const onKey = (e) => { if (e.key === 'Escape') onCancel?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const name = draft?.form?.name?.trim() || 'Untitled proposal'
  const draftItems = draft?.items || []
  const stepIdx = draftStepIndex(draft)
  const newItems = request?.multi?.items || []
  const isReorder = request?.startAt === 'review'
  const hasNewItems = newItems.length > 0
  const what = newItems.length === 1 ? (newItems[0].description || 'this product') : `${newItems.length} products`

  // Adding lands on Check & send for a re-order (everything is decided), otherwise on
  // Products so the customer sees what was added.
  const addToDraft = () => onContinue?.({
    ...draft,
    items: [...draftItems, ...newItems],
    stepId: isReorder ? 'review' : 'items',
  })

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-labelledby="draft-choice-title" className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 pt-5 pb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Proposal in progress</p>
            <h2 id="draft-choice-title" className="text-lg font-semibold text-gray-900 mt-1">
              {hasNewItems ? `Add ${what} to your proposal in progress?` : 'You have a proposal in progress'}
            </h2>
          </div>
          <button onClick={onCancel} className="w-9 h-9 rounded-full hover:bg-gray-100 text-gray-500 flex items-center justify-center shrink-0" aria-label="Close"><X size={18} /></button>
        </div>

        <div className="mx-5 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 flex items-center gap-3">
          <span className="w-9 h-9 rounded-lg bg-white border border-gray-200 flex items-center justify-center shrink-0"><FileText size={16} className="text-blue-600" /></span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-gray-900 truncate">{name}</p>
            <p className="text-xs text-gray-500">
              Step {stepIdx + 1} of {PROPOSAL_STEPS.length} · {draftItems.length} product{draftItems.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>

        <div className="p-5 space-y-2">
          {hasNewItems ? (
            <>
              <button ref={primaryRef} onClick={addToDraft} className="w-full h-11 rounded-full bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 active:scale-[0.98] transition">
                Add to “{name}”
              </button>
              <button onClick={onSeparate} className="w-full h-11 rounded-full border border-gray-300 bg-white text-sm font-bold text-gray-900 hover:border-gray-900 transition">
                {isReorder ? 'Re-order it on its own' : 'Start a separate proposal'}
              </button>
              <p className="text-xs text-gray-500 text-center pt-1">Either way, “{name}” stays saved. You can pick it up any time.</p>
            </>
          ) : request?.prefill ? (
            <>
              <button ref={primaryRef} onClick={onSeparate} className="w-full h-11 rounded-full bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 active:scale-[0.98] transition">
                Start a separate proposal
              </button>
              <button onClick={() => onContinue?.(draft)} className="w-full h-11 rounded-full border border-gray-300 bg-white text-sm font-bold text-gray-900 hover:border-gray-900 transition">
                Continue “{name}” instead
              </button>
              <p className="text-xs text-gray-500 text-center pt-1">“{name}” stays saved either way.</p>
            </>
          ) : (
            <>
              <button ref={primaryRef} onClick={() => onContinue?.(draft)} className="w-full h-11 rounded-full bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 active:scale-[0.98] transition">
                Continue “{name}”
              </button>
              <button onClick={onStartOver} className="w-full h-11 rounded-full border border-gray-300 bg-white text-sm font-bold text-gray-900 hover:border-gray-900 transition">
                Start a new one
              </button>
              <p className="text-xs text-gray-500 text-center pt-1">Starting a new one discards “{name}”.</p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
