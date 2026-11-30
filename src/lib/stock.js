// Shared stock thresholds for the warehouse + restock views.
// An item whose available stock is below this (but above 0) is "running low".
export const LOW_STOCK_THRESHOLD = 35

// Which warehouse an item is stored in (warehouse_inventory_client.warehouse_key). Customer-facing
// names: where the stock physically is, not our partners' internal names.
const WAREHOUSE_NAMES = {
  on_demand_warehouse: 'Netherlands (Hoofddorp)',
  leon_warehouse: 'Germany (Neuss)',
  office: 'Custom95 office (Amsterdam)',
}
export const warehouseName = (key) => WAREHOUSE_NAMES[key || 'on_demand_warehouse'] || 'Netherlands (Hoofddorp)'
