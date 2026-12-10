import { EditColumnsButton } from "./Filters";
import { FILTER_TIPS } from "../data/filterTips";
import type { FilterField } from "./FilterBar";
import { useB2BConfig } from "../data/productConfig";
import {
  TIERS,
  SUBSCRIPTION_STATUSES,
  industryFilterOptions,
  partnershipFilterOptions,
  NO_ASSIGNEE,
  COMPANY_OPTIONAL_COLUMNS,
  COMPANY_FIXED_COLUMNS,
  SIGN_UP_CHANNELS,
  BILLING_CYCLES,
  PAYMENT_COLLECTIONS,
  CSM_OPTIONS,
  SALES_REP_OPTIONS,
  type CompanyColumn,
} from "../data/companies";

export type CompanyFilterState = {
  tiers: string[];
  industries: string[];
  partnerships: string[];
  statuses: string[];
  signUps: string[];
  billingCycles: string[];
  paymentMethods: string[];
  csms: string[];
  salesReps: string[];
};

/* The filters that live behind "More Filters" rather than on their own pill —
 * a slice of the state above, passed around as one object so adding a section
 * is a one-line change here instead of another prop threaded three deep. */
export const MORE_FILTER_KEYS = [
  "signUps",
  "billingCycles",
  "paymentMethods",
  "csms",
  "salesReps",
] as const;

export type CompanyMoreFilters = Pick<CompanyFilterState, (typeof MORE_FILTER_KEYS)[number]>;

export const EMPTY_MORE_FILTERS: CompanyMoreFilters = {
  signUps: [],
  billingCycles: [],
  paymentMethods: [],
  csms: [],
  salesReps: [],
};

export type CompanyColumnState = Record<CompanyColumn, boolean>;

/** The Companies filters as Filter bar fields, in the Filter menu's order.
 *  The date range is not one: it scopes the Seat Changes column rather than
 *  the rows, so it is the page's DateRangeButton. */
export function useCompanyFilterFields(
  filters: CompanyFilterState,
  setFilters: (update: (prev: CompanyFilterState) => CompanyFilterState) => void,
): FilterField[] {
  const cfg = useB2BConfig();
  const field = (key: keyof CompanyFilterState, label: string, items: string[], tip: string): FilterField => ({
    key,
    label,
    tip,
    groups: [{ items }],
    value: filters[key],
    onChange: (next: string[]) => setFilters((prev) => ({ ...prev, [key]: next })),
  });
  return [
    field("tiers", "Tier", [...TIERS], FILTER_TIPS.companies.tier),
    field("statuses", "Status", [...SUBSCRIPTION_STATUSES], FILTER_TIPS.companies.status),
    field("industries", "Trade", industryFilterOptions(cfg.trades), FILTER_TIPS.companies.industry),
    field("partnerships", "Partnership", partnershipFilterOptions(cfg.partnerships), FILTER_TIPS.companies.partnership),
    field("signUps", "Sign-Up Method", [...SIGN_UP_CHANNELS], FILTER_TIPS.companies.signUp),
    field("billingCycles", "Billing Cycle", [...BILLING_CYCLES], FILTER_TIPS.companies.billingCycle),
    field("paymentMethods", "Payment Method", [...PAYMENT_COLLECTIONS], FILTER_TIPS.companies.paymentMethod),
    // The staff lists, plus "None" for accounts nobody owns yet.
    field("csms", "Assigned CSM", [NO_ASSIGNEE, ...CSM_OPTIONS], FILTER_TIPS.companies.csm),
    field("salesReps", "Assigned Sales Rep", [NO_ASSIGNEE, ...SALES_REP_OPTIONS], FILTER_TIPS.companies.salesRep),
  ];
}

export const NO_COMPANY_FILTERS: CompanyFilterState = {
  tiers: [],
  industries: [],
  partnerships: [],
  statuses: [],
  ...EMPTY_MORE_FILTERS,
};


/* Edit Columns — the shared control (Filters.tsx), which already carries the
 * ALL / NONE bulk toggles every other table’s menu has. Companies used to
 * carry its own copy of the body without them. */
export function CompanyEditColumnsButton({
  columns,
  setColumns,
  order,
  onOrderChange,
}: {
  columns: CompanyColumnState;
  setColumns: (c: CompanyColumnState) => void;
  /** Pass both to enable drag-to-reorder in the menu. */
  order?: CompanyColumn[];
  onOrderChange?: (next: CompanyColumn[]) => void;
}) {
  return (
    <EditColumnsButton
      columns={columns}
      setColumns={setColumns}
      optional={COMPANY_OPTIONAL_COLUMNS}
      fixed={COMPANY_FIXED_COLUMNS}
      order={order}
      onOrderChange={onOrderChange}
    />
  );
}
