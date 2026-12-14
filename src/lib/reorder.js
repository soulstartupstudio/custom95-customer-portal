// Start a re-order from anywhere in the portal: My catalogue, a past project's
// "Order again", or the dashboard. The Layout listens and opens the proposal
// wizard straight on its Check & send step with these lines in the cart, instead
// of walking the customer through Basics, Products and Delivery again for an order
// they already placed once. Same event pattern as 'portal:start-proposal'.
export const REORDER_EVENT = 'portal:reorder'

export function startReorder(items, form) {
  window.dispatchEvent(new CustomEvent(REORDER_EVENT, { detail: { items, form } }))
}

// The proposal basics for a re-order, so Check & send has nothing left to fill in.
export function reorderForm(title, { source = 'My catalogue' } = {}) {
  return {
    name: `Re-order — ${title}`,
    occasion: 'Other',
    occasion_other: 'Re-order',
    brief_notes: `Re-order of "${title}" from ${source}.`,
  }
}
