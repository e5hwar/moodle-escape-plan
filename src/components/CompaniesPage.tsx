import { useDsText, menuGap } from "../designSystem";
import { FILTER_TIPS } from "../data/filterTips";
import { getUsers } from "../data/users";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  getCompanyBilling,
  matchesTags,
  NO_INDUSTRY,
  NO_PARTNERSHIP,
  getCompanyUsers,
  getStatusPill,
  getCanceledOn,
  getTrialEndDate,
  getDashboardLastAccess,
  getOutstandingBalance,
  getDashboardLastAccessDays,
  getCompanyPrice,
  getCompanyPriceValue,
  getCancelEffectiveDate,
  getStatusTip,
  getSeatEvents,
  getAssignedCsm,
  getAssignedSalesRep,
  isBilledStatus,
  isOverdueStatus,
  TIERS,
  COMPANY_DEFAULT_COLUMNS,
  COMPANY_OPTIONAL_COLUMNS,
  type CompanyColumn,
  getStripeCustomerId,
  freshPaymentLink,
  changeAccountHolder,
  canDeleteCompany,
  hasSubscriptionHistory,
  NO_ASSIGNEE,
  CURRENCY_SYMBOL,
  type Company,
  type CompanyBilling,
  type Tier,
  type SignUpChannel,
} from "../data/companies";
import {
  CalendarIcon,
  SortIcon,
  AddIcon,
  RowEditIcon,
  RowCardIcon,
  RowKebabIcon,
  RowDeleteIcon,
  CopyIcon,
  MenuUserVipIcon,
  MenuMailIcon,
  MenuUsersIcon,
  MenuInvoiceIcon,
  MenuEnterIcon,
  MenuCancelSubIcon,
  RunMoveUpIcon,
  RunMoveDownIcon,
  AlertCircleFilledIcon,
  PagePrevIcon,
  PageNextIcon,
} from "./icons";
import { useCreateShortcut } from "../hooks/useCreateShortcut";
import {
  useCompanyFilterFields,
  NO_COMPANY_FILTERS,
  CompanyEditColumnsButton,
  EMPTY_MORE_FILTERS,
  type CompanyFilterState,
  type CompanyColumnState,
} from "./CompanyFilters";
import { orderedColumns } from "./Filters";
import { CompaniesSearch } from "./CompaniesSearch";
import { defaultDateRange, dateRangeIncludes, DateRangeButton, type DateRangeState } from "./DateRangeFilter";
import { AppliedFilters, FilterButton } from "./FilterBar";
import { useCollapsingHeader } from "../hooks/useCollapsingHeader";
import { PrmModal } from "./PrmModal";
import { CopiedToast } from "./CopiedToast";
import { NoteCard } from "./NoteCard";
import { MultiSelect, RadioCard } from "./NewCompanyWizard";
import { SelectField } from "./SelectField";
import { UserDetailsHover } from "./UserDetailsHover";
import { TableCols } from "./TableCols";
import { TableEmpty } from "./TableEmpty";
import { writeClipboard } from "./CopyCells";
import { useB2BConfig } from "../data/productConfig";

const PAGE_SIZE = 50;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type SortKey = "name" | "email" | "tier" | "status" | "signUp" | "billingCycle" | "payment" | "seats" | "industry" | "partnership" | "seatChanges" | "createdOn" | "canceledOn" | "trialEndDate" | "dashboardLastAccess" | "price" | "salesRep" | "csm";
type SortDir = "asc" | "desc";

// Cheapest plan first, so sorting Tier reads as a ladder rather than A–Z.
const TIER_ORDER: Record<Tier, number> = {
  Essentials: 0,
  Growth: 1,
  Professional: 2,
};

/* Trials and Free Access grants are on no plan at all, so they sort after
   every tier rather than ahead of Essentials. */
const tierRank = (c: Company) => (c.tier ? TIER_ORDER[c.tier] : TIERS.length);

/* The company's net seat movement WITHIN the selected Date Range — the Seat
   Changes column's whole point. Sums only the movements that fall in the
   window, so a narrower range reports a smaller move and a window the account
   didn't move in reports nothing at all. */
/** Whether a company has a seat count at all. Only a billed subscription does
 *  — Free Trial, Trial Expired, Free Access and Free Access Ended carry no
 *  seats and no seat movements. */
function hasSeats(billing: CompanyBilling): boolean {
  return isBilledStatus(billing.status);
}

/** Sort value for Seats: -1 for companies with no seat count, so they land
 *  below a genuine zero-seat subscription instead of tying with it. */
function seatsValue(c: Company): number {
  return hasSeats(getCompanyBilling(c)) ? c.seats : -1;
}

/** Sort value for Seat Changes, on the same rule. Seat movements can be
 *  negative, so seatless companies sort below the most negative real change. */
function seatChangeValue(c: Company, range: DateRangeState): number {
  return hasSeats(getCompanyBilling(c)) ? seatChangeIn(c, range) : -Infinity;
}

function seatChangeIn(c: Company, range: DateRangeState): number {
  return getSeatEvents(c).reduce(
    (n, e) => (dateRangeIncludes(range, e.date) ? n + e.delta : n),
    0,
  );
}

/* The two fixed columns bracket every optional one, so their widths are named
   rather than repeated between the colgroup and the natural-width sum. */
const NAME_WIDTH = 220;
/* Wide enough for the longest status pill: "Free Trial Ends Sep 30, 2026"
   measures 196px ("Past Due · Locks Dec 31, 2026" about the same), plus the cell's 12px padding either side, plus slack. The
   dated pills (652:925) run far longer than the plain ones, and the table's row
   rule clips with an ellipsis rather than wrapping — so a column sized for
   "Active" quietly eats the end of a trial date. */
const STATUS_WIDTH = 232;
const ACTIONS_WIDTH = 40;

/* How the table DRAWS each optional column. The key, the label and the default
   order live with the data (COMPANY_OPTIONAL_COLUMNS) so the Edit Columns menu
   and the table can never disagree about what exists; this map adds only what
   the table itself needs. On-screen order is the `order` state in the component
   — a column switched on joins at the end, and dragging in the menu moves it. */
/** Page state a cell may need beyond the company itself — currently just the
 *  Date Range, which the Seat Changes column reports within. */
type ColContext = { dateRange: DateRangeState };

type CompanyCol = {
  key: CompanyColumn;
  label: string;
  className: string;
  /** Body-cell classes, when they differ from the header's. */
  cellClassName?: string;
  width: number;
  sortKey: SortKey;
  sortable?: boolean;
  /** Header tooltip. */
  tip?: string;
  /** Per-ROW tooltip on the body cell, for cells that abbreviate their value
   *  (the multi-value Industry / Partnership cells list the full set). */
  cellTip?: (c: Company) => string | undefined;
  dateScoped?: boolean;
  render: (c: Company, b: CompanyBilling, ctx: ColContext) => React.ReactNode;
};

const COL_DRAW: Record<CompanyColumn, Omit<CompanyCol, "key" | "label">> = {
  accountHolder: {
    className: "col-email", width: 195, sortKey: "email", sortable: false,
    render: (c) => <AccountHolderCell company={c} />,
  },
  tier: { className: "col-tier", width: 130, sortKey: "tier", render: (c) => <TierPill tier={c.tier} /> },
  /* Seats are a property of a SUBSCRIPTION: a Free Trial (running or expired)
     or a Free Access grant (running or ended) has no seat count and no seat
     movements, so both columns read an em dash for them — the same billed /
     not-billed split the Tier, Billing Cycle and Payment Method cells use. */
  seats: {
    className: "col-seats", width: 86, sortKey: "seats",
    render: (c, b) => (hasSeats(b) ? c.seats.toLocaleString() : "—"),
  },
  signUp: {
    className: "col-signup", width: 160, sortKey: "signUp",
    render: (_c, b) => <SignUpPill signUp={b.signUp} />,
  },
  billingCycle: { className: "col-cycle", width: 140, sortKey: "billingCycle", render: (_c, b) => billingCycleLabel(b) },
  payment: {
    className: "col-payment", width: 160, sortKey: "payment",
    render: (_c, b) => paymentLabel(b),
  },
  seatChanges: {
    className: "col-seat-changes", width: 160, sortKey: "seatChanges", dateScoped: true,
    render: (c, b, ctx) => (hasSeats(b) ? <SeatChangesCell change={seatChangeIn(c, ctx.dateRange)} /> : "—"),
  },
  /* Both are multi-value. The cell shows the first value with a "+N" badge for
     the rest and lists the whole set on hover, the same atom the Tasks table's
     "Used in" column uses. A company with none on file reads an em dash. */
  industry: {
    className: "col-industry", width: 145, sortKey: "industry",
    cellTip: (c) => tagTip(c.industry),
    render: (c) => <TagCell values={c.industry} />,
  },
  partnership: {
    className: "col-partnership", width: 155, sortKey: "partnership",
    cellTip: (c) => tagTip(c.partnership),
    render: (c) => <TagCell values={c.partnership} />,
  },
  // No calendar glyph any more: Created On is a plain date the range no longer
  // narrows — Seat Changes is the one date-scoped column now.
  createdOn: { className: "col-created", width: 144, sortKey: "createdOn", render: (_c, b) => b.createdOn },
  canceledOn: { className: "col-canceled", width: 136, sortKey: "canceledOn", render: (_c, b) => getCanceledOn(b) },
  trialEndDate: { className: "col-trial-end", width: 146, sortKey: "trialEndDate", render: (_c, b) => getTrialEndDate(b) },
  price: { className: "col-price", width: 110, sortKey: "price", render: (c) => getCompanyPrice(c) },
  // Assigning an owner is optional, so an unassigned account reads an em dash.
  salesRep: { className: "col-sales-rep", width: 175, sortKey: "salesRep", render: (c) => getAssignedSalesRep(c) || "—" },
  csm: { className: "col-csm", width: 165, sortKey: "csm", render: (c) => getAssignedCsm(c) || "—" },
  dashboardLastAccess: {
    className: "col-dashboard-access", width: 150, sortKey: "dashboardLastAccess",
    tip: "Last time a Manager/Admin viewed the Dashboard",
    render: (c) => getDashboardLastAccess(c),
  },
};

const COLS: CompanyCol[] = COMPANY_OPTIONAL_COLUMNS.map((d) => ({ ...d, ...COL_DRAW[d.key] }));

function compare(a: Company, b: Company, key: SortKey, range: DateRangeState): number {
  switch (key) {
    case "name": return a.name.localeCompare(b.name);
    case "email": return a.email.localeCompare(b.email);
    case "tier": return tierRank(a) - tierRank(b);
    case "status": return getCompanyBilling(a).status.localeCompare(getCompanyBilling(b).status);
    case "signUp": return getCompanyBilling(a).signUp.localeCompare(getCompanyBilling(b).signUp);
    case "billingCycle": return getCompanyBilling(a).billingCycle.localeCompare(getCompanyBilling(b).billingCycle);
    case "payment": return paymentLabel(getCompanyBilling(a)).localeCompare(paymentLabel(getCompanyBilling(b)));
    case "seats": return seatsValue(a) - seatsValue(b);
    // Multi-value columns sort on their FIRST value, the one the cell shows;
    // a company with none sorts to the bottom rather than ahead of "Appliance".
    case "industry": return tagSortKey(a.industry).localeCompare(tagSortKey(b.industry));
    case "partnership": return tagSortKey(a.partnership).localeCompare(tagSortKey(b.partnership));
    case "seatChanges": return seatChangeValue(a, range) - seatChangeValue(b, range);
    case "createdOn": return (Date.parse(getCompanyBilling(a).createdOn) || 0) - (Date.parse(getCompanyBilling(b).createdOn) || 0);
    case "canceledOn": return (Date.parse(getCanceledOn(getCompanyBilling(a))) || 0) - (Date.parse(getCanceledOn(getCompanyBilling(b))) || 0);
    case "trialEndDate": return (Date.parse(getTrialEndDate(getCompanyBilling(a))) || 0) - (Date.parse(getTrialEndDate(getCompanyBilling(b))) || 0);
    case "dashboardLastAccess": return (getDashboardLastAccessDays(a) ?? Infinity) - (getDashboardLastAccessDays(b) ?? Infinity);
    case "price": return (getCompanyPriceValue(a) ?? -1) - (getCompanyPriceValue(b) ?? -1);
    case "salesRep": return blankLast(getAssignedSalesRep(a)).localeCompare(blankLast(getAssignedSalesRep(b)));
    case "csm": return blankLast(getAssignedCsm(a)).localeCompare(blankLast(getAssignedCsm(b)));
  }
}

/** Everything a reader set up on the list. App keeps the last one while a
 *  Create / Edit Company Details / Manage Subscription page is open and hands
 *  it back on return, so the list comes back exactly as it was left. */
export type CompaniesListState = {
  query: string;
  filters: CompanyFilterState;
  dateRange: DateRangeState;
  columns: CompanyColumnState;
  order: CompanyColumn[];
  sort: { key: SortKey; dir: SortDir };
  page: number;
  scrollTop: number;
};

type Props = {
  companies: Company[];
  initialQuery?: string;
  /** Companies created this session, newest first. They lead the list,
   *  whatever the sort, as long as they match the search and filters. */
  pinnedIds?: string[];
  /** The list as it was left — restored on mount instead of the defaults. */
  restore?: CompaniesListState | null;
  /** Called as the page unmounts with the state to restore next time. */
  onSaveState?: (state: CompaniesListState) => void;
  onNewCompany: () => void;
  // Opens the full-page Edit Company view (the create wizard's details step).
  onEditCompany: (company: Company) => void;
  onManageSubscription: (company: Company) => void;
  onUpdateCompany: (company: Company) => void;
  /** Removes the company for good — only reachable from a Pending Payment
   *  Setup row, which has never billed and so has nothing to unwind. */
  onDeleteCompany: (company: Company) => void;
  onViewEmployees: (company: Company) => void;
  /** Jump to Product Config → B2B Management, where the lists these forms
   *  pick from (cancellation reasons, industries, partnerships) are edited. */
  onNavigateToProductConfig?: () => void;
  /** A one-line success handed back by a flow that finished here ("Company
   *  Added"), raised as the page's toast on arrival. */
  flash?: string | null;
  onFlashDone?: () => void;
};

export function CompaniesPage({ companies, initialQuery = "", pinnedIds = [], restore = null, onSaveState, onNewCompany, onEditCompany, onManageSubscription, onUpdateCompany, onDeleteCompany, onViewEmployees, onNavigateToProductConfig, flash, onFlashDone }: Props) {
  const t = useDsText();
  const [query, setQuery] = useState(initialQuery || restore?.query || "");
  /* Opens UNFILTERED — every company is listed until the user narrows it. The
     table used to default to Status: Active, which quietly hid trials, grants
     and cancelled accounts from the first screen. This matches what Clear
     Filters resets to, so the opening view and the cleared view agree. */
  const [filters, setFilters] = useState<CompanyFilterState>(
    () =>
      restore?.filters ?? {
        tiers: [],
        industries: [],
        partnerships: [],
        statuses: [],
        ...EMPTY_MORE_FILTERS,
      },
  );
  /* The Date Range does NOT narrow the row set — every company is always
     listed. It scopes the Seat Changes column: that cell sums only the seat
     movements inside this window. The range always has a value (default Last
     30 Days), so the column always has a window to report on. */
  const [dateRange, setDateRange] = useState<DateRangeState>(() => restore?.dateRange ?? defaultDateRange());
  const filterFields = useCompanyFilterFields(filters, setFilters);
  const [columns, setColumns] = useState<CompanyColumnState>(restore?.columns ?? COMPANY_DEFAULT_COLUMNS);
  /* Display order of the optional columns, independent of which are switched
     on. It starts at the data module's order, which is what puts Last Access
     last in the default view. */
  const [order, setOrder] = useState<CompanyColumn[]>(
    () => restore?.order ?? COLS.map((c) => c.key),
  );
  const visibleCols = useMemo(() => orderedColumns(COLS, order, columns), [order, columns]);

  /* Switching a column ON moves it to the END of the row — that is where you
     expect a column you just added to appear. Dragging it in the Edit Columns
     menu afterwards overrides that, and switching one off leaves the order
     alone, so toggling it back on returns it to where you put it. */
  function applyColumns(next: CompanyColumnState) {
    const added = COLS.filter((c) => next[c.key] && !columns[c.key]).map((c) => c.key);
    // The added columns keep their order RELATIVE TO EACH OTHER from the
    // current order — which the menu's All has just set to the Available
    // list's — rather than falling back to the definition order.
    if (added.length)
      setOrder((o) => [...o.filter((k) => !added.includes(k)), ...o.filter((k) => added.includes(k))]);
    setColumns(next);
  }

  // Most recently active first — ascending days-since-access; companies that
  // have never opened the dashboard fall to the bottom.
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>(
    restore?.sort ?? { key: "dashboardLastAccess", dir: "asc" },
  );
  const [page, setPage] = useState(restore?.page ?? 1);
  const [menu, setMenu] = useState<{ company: Company; rect: DOMRect } | null>(null);
  const [holderModal, setHolderModal] = useState<Company | null>(null);
  const [billingModal, setBillingModal] = useState<Company | null>(null);
  const [invoicesModal, setInvoicesModal] = useState<Company | null>(null);
  const [cancelModal, setCancelModal] = useState<Company | null>(null);
  const [deleteModal, setDeleteModal] = useState<Company | null>(null);
  /* Bumped on every copy so a second click restarts the toast rather than
     being swallowed while the first one is still up. */
  const [copiedAt, setCopiedAt] = useState(0);
  /* A success raised on this page itself ("Subscription Cancelled"), shown with
     the same toast a flow's `flash` uses on arrival. */
  const [toast, setToast] = useState<string | null>(null);

  /* C opens Create Company — but not through an open modal, confirm or row
     menu (the hook also refuses while any overlay is in the DOM). */
  const overlayOpen =
    !!menu || !!holderModal || !!billingModal || !!invoicesModal || !!cancelModal || !!deleteModal;
  useCreateShortcut(onNewCompany, !overlayOpen);

  // A later deep link (Users → View Company) re-searches; the first render
  // already has it, and running this on mount would wipe a restored query.
  useOnChange([initialQuery], () => setQuery(initialQuery));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return companies.filter((c) => {
      // Free text matches the company name only; Tier, Status, Trade and
      // Partnership are reached through the bar's prefixes and the pills.
      if (q && !c.name.toLowerCase().includes(q)) return false;
      if (filters.tiers.length && !(c.tier && filters.tiers.includes(c.tier))) return false;
      // Multi-value: a company matches when ANY of its values is picked.
      if (filters.industries.length && !matchesTags(c.industry, filters.industries, NO_INDUSTRY)) return false;
      if (filters.partnerships.length && !matchesTags(c.partnership, filters.partnerships, NO_PARTNERSHIP)) return false;
      if (filters.statuses.length && !filters.statuses.includes(getCompanyBilling(c).status)) return false;
      if (filters.signUps.length && !filters.signUps.includes(getCompanyBilling(c).signUp)) return false;
      if (filters.billingCycles.length) {
        // Match on the displayed cycle; a company that isn't billed reads "—"
        // in the column, so it never matches Monthly/Annual.
        const billing = getCompanyBilling(c);
        if (!isBilledStatus(billing.status)) return false;
        if (!filters.billingCycles.includes(billing.billingCycle)) return false;
      }
      if (filters.paymentMethods.length) {
        // Match on the displayed method, so a company whose Payment Method cell
        // reads "—" never matches Automatic/Invoice.
        const shown = paymentLabel(getCompanyBilling(c));
        if (!filters.paymentMethods.includes(shown)) return false;
      }
      // Nobody assigned matches the filters' "None" option.
      if (filters.csms.length && !filters.csms.includes(getAssignedCsm(c) || NO_ASSIGNEE)) return false;
      if (filters.salesReps.length && !filters.salesReps.includes(getAssignedSalesRep(c) || NO_ASSIGNEE)) {
        return false;
      }
      return true;
    });
    // NOTE: Date Range is deliberately absent here. It scopes the Seat Changes
    // COLUMN, not the row set — every company stays listed whatever window is
    // selected, and only that column's figure narrows with it.
  }, [companies, query, filters]);

  const sorted = useMemo(() => {
    const arr = [...filtered].sort((a, b) => compare(a, b, sort.key, dateRange));
    if (sort.dir === "desc") arr.reverse();
    // Companies created this session lead, newest first, so a new one is in
    // view the moment the list opens. Only those still matching the search
    // and filters — the rest follow in the chosen sort.
    if (pinnedIds.length === 0) return arr;
    const rank = new Map(pinnedIds.map((id, i) => [id, i]));
    const pinned = arr.filter((c) => rank.has(c.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    return [...pinned, ...arr.filter((c) => !rank.has(c.id))];
  }, [filtered, sort, dateRange, pinnedIds]);

  const colContext = useMemo<ColContext>(() => ({ dateRange }), [dateRange]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));

  // Not on mount: a restored list keeps the page it was left on.
  useOnChange([query, sort, filters, dateRange], () => setPage(1));

  const visiblePage = Math.min(page, totalPages);
  const start = (visiblePage - 1) * PAGE_SIZE;
  const paged = sorted.slice(start, start + PAGE_SIZE);

  // The page's one scroller — the Tasks / Certifications collapsing header:
  // the landing header folds away over the first stretch of scroll with the
  // table glued beneath it, and the rows scroll under the pinned header after
  // that. A deep link that arrives with a search (`initialQuery`) opens
  // collapsed, on the table, as it used to skip the landing morph.
  const head = useCollapsingHeader(Boolean(initialQuery));
  const { scrollToFirstRow } = head;

  // A new query, filter, sort, date range or page starts the list at its first
  // row (the same set that resets the page to 1). A collapsed header stays
  // collapsed; one still open is left as it is. On mount a restored list goes
  // back to where it was scrolled instead.
  const scrollTopRef = useRef(0);
  useLayoutEffect(() => {
    const sc = head.scrollRef.current;
    if (sc && restore && !initialQuery) {
      sc.scrollTop = restore.scrollTop;
      scrollTopRef.current = sc.scrollTop;
    }
  }, []);
  useOnChange([query, filters, sort, dateRange, visiblePage], scrollToFirstRow, useLayoutEffect);

  // Hand the list's state back to App as the page unmounts.
  const snapshot = useRef<CompaniesListState | null>(null);
  snapshot.current = { query, filters, dateRange, columns, order, sort, page: visiblePage, scrollTop: 0 };
  useEffect(
    () => () => {
      if (snapshot.current) onSaveState?.({ ...snapshot.current, scrollTop: scrollTopRef.current });
    },
    [],
  );

  // The landing's summary line — the whole book of companies, not the filtered
  // rows (the pagination footer counts those), and how many are Past Due and
  // Locked (the status pill's own definitions).
  const catalog = useMemo(
    () => ({
      companies: companies.length,
      pastDue: companies.filter((c) => getCompanyBilling(c).status === "Past Due").length,
      locked: companies.filter((c) => getCompanyBilling(c).status === "Locked").length,
    }),
    [companies],
  );

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" },
    );
  }

  // Natural table width so columns scroll horizontally instead of crushing on a
  // narrow page. Mirrors the visible columns in <ColGroup>.
  const tableMin =
    NAME_WIDTH +
    STATUS_WIDTH +
    ACTIONS_WIDTH +
    visibleCols.reduce((sum, c) => sum + c.width, 0);

  return (
    <div className="main">
      <div className="workspace">
        {/* The Tasks / Certifications collapsing header: the page is ONE
            scroller — the table's own `.table-xscroll` — opening on the
            landing (the Enlarged Header, the Large search bar) sitting straight
            on top of the real table. See useCollapsingHeader and the
            `.tasks.clh` rules in index.css. */}
        <div className="tasks clh">
          <div className="co-table-col">
            <div
              ref={head.scrollRef}
              onScroll={(e) => { scrollTopRef.current = e.currentTarget.scrollTop; }}
              className="table-xscroll clh-scroll"
              style={{ "--table-min": `${tableMin}px` } as React.CSSProperties}
            >
              <div className="clh-canvas">
                <div ref={head.headerRef} className="clh-head">
                  {/* The header's pieces are its direct children, so each can pin
                      inside it (see the `.tasks.clh` rules). The action button
                      keeps a `.tasks-header` of its own for its button style. */}
                  <header className="tasks-header clh-actions">
                    <div className="tasks-header-actions">
                      <button className="new-task" onClick={onNewCompany}>
                        <AddIcon />
                        {t("Create Company")}
                        <span className="cta-kbd">C</span>
                      </button>
                    </div>
                  </header>
                  <h1 className="tasks-title">{t("Companies")}</h1>
                  {/* The landing's summary line, in the shape of Figma
                      1356:1864 ("3210 Tasks · Across 230 Certifications"):
                      "30 Companies · 2 Past Due · 1 Locked". Each overdue
                      count drops out at zero. It fades as the header
                      collapses. */}
                  <p className="tasks-subtitle clh-sub">
                    {t(
                      plural(catalog.companies, "Company", "Companies") +
                        (catalog.pastDue > 0 ? ` · ${catalog.pastDue} Past Due` : "") +
                        (catalog.locked > 0 ? ` · ${catalog.locked} Locked` : ""),
                    )}
                  </p>

                  <div className="toolbar">
                    <CompaniesSearch
                      tiers={filters.tiers}
                      onTiersChange={(v) => setFilters((prev) => ({ ...prev, tiers: v }))}
                      statuses={filters.statuses}
                      onStatusesChange={(v) => setFilters((prev) => ({ ...prev, statuses: v }))}
                      industries={filters.industries}
                      onIndustriesChange={(v) => setFilters((prev) => ({ ...prev, industries: v }))}
                      partnerships={filters.partnerships}
                      onPartnershipsChange={(v) => setFilters((prev) => ({ ...prev, partnerships: v }))}
                      query={query}
                      onCommit={setQuery}
                    />
                    {/* Scopes the Seat Changes column, not the rows: always
                        set, never cleared by "Clear filters". */}
                    <DateRangeButton value={dateRange} onChange={setDateRange} tip={FILTER_TIPS.companies.dateRange} />
                    <FilterButton fields={filterFields} />
                  </div>

                  <AppliedFilters fields={filterFields} onClearAll={() => setFilters(NO_COMPANY_FILTERS)} />
                </div>

                <table ref={head.theadRef} className="table table-head">
                  <ColGroup cols={visibleCols} />
                  <thead>
                    <tr>
                      {/* The fixed columns lead the table: Company, then Status. */}
                      <SortableHeader col="name" label="Company" className="col-name" sort={sort} toggle={toggleSort} />
                      <SortableHeader col="status" label="Status" className="col-status" sort={sort} toggle={toggleSort} />
                      {visibleCols.map((c) => (
                        <SortableHeader
                          key={c.key}
                          col={c.sortKey}
                          label={c.label}
                          className={c.className}
                          sort={sort}
                          toggle={toggleSort}
                          sortable={c.sortable !== false}
                          tip={c.tip}
                          dateScoped={c.dateScoped}
                        />
                      ))}
                      <th className="col-actions">
                        <CompanyEditColumnsButton
                          columns={columns}
                          setColumns={applyColumns}
                          order={order}
                          onOrderChange={setOrder}
                        />
                      </th>
                    </tr>
                  </thead>
                </table>

                <div className="tasks-scroll">
                  <table className="table table-body">
                    <ColGroup cols={visibleCols} />
                    <tbody>
                      {paged.map((c) => (
                        <CompanyRow
                          key={c.id}
                          company={c}
                          cols={visibleCols}
                          ctx={colContext}
                          onOpenMenu={(rect) => setMenu({ company: c, rect })}
                          menuOpen={menu?.company.id === c.id}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
                {paged.length === 0 && <TableEmpty />}
              </div>
            </div>

            <div className="pagination">
              <span>
                Showing {sorted.length === 0 ? 0 : start + 1} - {Math.min(start + PAGE_SIZE, sorted.length)} of {sorted.length}
              </span>
              <div className="pagination-controls">
                <button className="page-btn" disabled={visiblePage === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><PagePrevIcon /></button>
                <button className="page-btn" disabled={visiblePage === totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}><PageNextIcon /></button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {menu && (
        <CompanyActionsMenu
          company={menu.company}
          rect={menu.rect}
          onClose={() => setMenu(null)}
          onEditCompany={() => onEditCompany(menu.company)}
          onManageSubscription={() => onManageSubscription(menu.company)}
          onEditAccountHolder={() => setHolderModal(menu.company)}
          onAddBillingEmails={() => setBillingModal(menu.company)}
          onCancelSubscription={() => setCancelModal(menu.company)}
          onViewEmployees={() => onViewEmployees(menu.company)}
          onViewInvoices={() => setInvoicesModal(menu.company)}
          onCopyPaymentLink={() => {
            /* The stored link, unless it has passed its 24 hours — then a new
               one is generated, stored on the company, and copied instead. */
            const { company: next, url, renewed } = freshPaymentLink(menu.company);
            if (renewed) onUpdateCompany(next);
            // The toast only says "Copied" when the write went through.
            void writeClipboard(url).then((ok) => {
              if (ok) setCopiedAt(Date.now());
            });
          }}
          onDeleteCompany={() => setDeleteModal(menu.company)}
        />
      )}

      {holderModal && (
        <EditAccountHolderModal
          company={holderModal}
          onClose={() => setHolderModal(null)}
          onSave={(newHolderId, mode) => {
            onUpdateCompany(changeAccountHolder(holderModal, newHolderId, mode));
            setHolderModal(null);
            setToast("Account Holder Updated");
          }}
        />
      )}

      {billingModal && (
        <AddBillingEmailsModal
          company={billingModal}
          onClose={() => setBillingModal(null)}
        />
      )}

      {invoicesModal && (
        <ViewInvoicesModal
          company={invoicesModal}
          onClose={() => setInvoicesModal(null)}
        />
      )}

      {copiedAt > 0 && (
        <CopiedToast key={copiedAt} onDone={() => setCopiedAt(0)} />
      )}
      {flash && <CopiedToast label={flash} ms={4000} onDone={() => onFlashDone?.()} />}
      {toast && <CopiedToast label={toast} ms={4000} onDone={() => setToast(null)} />}

      {deleteModal && (
        <PrmModal
          title={t("Delete Company?")}
          confirmLabel={t("Delete Company")}
          cancelLabel="Cancel"
          danger
          doubleConfirm={
            <>
              <strong>{deleteModal.name}</strong> and its account holder invitation will be
              permanently deleted. This can't be undone.
            </>
          }
          onCancel={() => setDeleteModal(null)}
          onConfirm={() => {
            onDeleteCompany(deleteModal);
            setDeleteModal(null);
            setToast("Company Deleted");
          }}
        >
          {/* One paragraph of CONTENT, so white (Figma 667:884 — only the
              optional description under the title is grey). */}
          <p className="prm-content">
            <strong>{deleteModal.name}</strong> has not added a payment method, so nothing
            has been billed. Deleting removes the company and its account holder invitation
            for good. This cannot be undone. The payment link already shared with them stops
            working.
          </p>
        </PrmModal>
      )}

      {cancelModal && (
        <CancelSubscriptionModal
          company={cancelModal}
          onClose={() => setCancelModal(null)}
          onNavigateToProductConfig={onNavigateToProductConfig}
          onConfirm={(reason) => {
            const before = getCompanyBilling(cancelModal);
            onUpdateCompany({
              ...cancelModal,
              status: "Cancelled",
              /* Cancelling ends the subscription, not the debt: the unpaid
                 invoice keeps the row Past Due / Locked (it outranks Cancels). */
              pastDueSince: before.pastDueSince || undefined,
              cancelsOn: getCancelEffectiveDate(getCompanyBilling(cancelModal)),
              cancellationReason: reason || undefined,
            });
            setCancelModal(null);
            setToast("Subscription Cancelled");
          }}
        />
      )}
    </div>
  );
}

/** Runs `fn` when any of `deps` changes AFTER the first render — never on
 *  mount, StrictMode's second run included, so a restored list keeps the
 *  page, query and scroll it came back with. */
function useOnChange(deps: unknown[], fn: () => void, useEff = useEffect) {
  const prev = useRef<unknown[] | null>(null);
  useEff(() => {
    const p = prev.current;
    prev.current = deps;
    if (p && p.some((d, i) => !Object.is(d, deps[i]))) fn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

function ColGroup({ cols }: { cols: CompanyCol[] }) {
  return (
    <TableCols
      data={[NAME_WIDTH, STATUS_WIDTH, ...cols.map((c) => c.width)]}
      trail={[ACTIONS_WIDTH]}
    />
  );
}

function SortableHeader({
  col, label, className, sort, toggle, sortable = true, tip, dateScoped = false,
}: {
  col: SortKey; label: string; className?: string; sort: { key: SortKey; dir: SortDir }; toggle: (k: SortKey) => void; sortable?: boolean; tip?: string;
  /* Marks the column the Date Range filter narrows the table by — it renders
     the calendar glyph ahead of the label, same treatment as Feedback Forms. */
  dateScoped?: boolean;
}) {
  const t = useDsText();
  const thTip = tip ?? (dateScoped ? "Counted within the selected date range" : undefined);
  const mark = dateScoped ? (
    <span className="th-date-icon"><CalendarIcon /></span>
  ) : null;
  if (!sortable) {
    return (
      <th className={`${className ?? ""} no-sort`.trim()} data-tip={thTip}>
        <span className="th-content">{mark}{t(label)}</span>
      </th>
    );
  }
  const active = sort.key === col;
  return (
    <th className={className} onClick={() => toggle(col)} data-tip={thTip}>
      <span className="th-content">
        {mark}
        {t(label)}
        <SortIcon active={active} dir={active ? sort.dir : undefined} />
      </span>
    </th>
  );
}

/* Multi-value cell (Industry, Partnership) — Figma reuses the Tasks table's
 * "Used in" atom: the first value in full, then a muted "+N" standing for the
 * rest, with the complete list on the cell's hover tooltip. A company with
 * nothing on file gets the same em dash every other empty cell uses. */
function TagCell({ values }: { values: string[] }) {
  if (values.length === 0) return <>—</>;
  return (
    <>
      {values[0]}
      {values.length > 1 && <>{" "}<span className="used-extra">+{values.length - 1}</span></>}
    </>
  );
}

/** The hover for a multi-value cell: every value, one per line, so the "+N"
 *  badge is always resolvable. Nothing to add when there is 0 or 1 value. */
function tagTip(values: string[]): string | undefined {
  return values.length > 1 ? values.join("\n") : undefined;
}

/** Sort key for a multi-value column: the first value, which is the one the
 *  cell actually shows. Empty sorts last in ascending order. */
function tagSortKey(values: string[]): string {
  return values[0] ?? "\uffff";
}

/** Same idea for the optional single-value columns (Assigned CSM / Sales Rep):
 *  unassigned accounts collect at the end rather than at the top. */
function blankLast(value: string): string {
  return value || "\uffff";
}

function TierPill({ tier }: { tier?: Tier }) {
  // A trial or a Free Access grant is on no plan at all — a dash, not a chip.
  if (!tier) return null;
  const slug = tier.toLowerCase().replace(/\s+/g, "-");
  return <span className={`co-tier co-tier--${slug}`}>{tier}</span>;
}

/* Account Holder cell — the column prints the holder's email, and hovering it
 * peeks at who that is (Figma 436:572: name and email, with the header's
 * external-link opening their full profile). The phone is the holder's own,
 * off their user profile — never the company's number (PRD-717) — and the row
 * drops when they have none. No `onEditName`, so the name row
 * carries no pencil: renaming an account holder is the row menu's "Change
 * Account Holder" flow, not an inline edit. */
function AccountHolderCell({ company }: { company: Company }) {
  const holder = currentHolder(company);
  const holderUser = getCompanyUsers(company).find((u) => u.email === company.email);
  return (
    <UserDetailsHover
      user={{
        userId: holderUser?.id,
        userName: holder.name,
        email: holder.email,
        phone: holderPhone(company.email),
      }}
      onOpenProfile={(id) =>
        window.open(
          `${window.location.origin}${window.location.pathname}?profile=${encodeURIComponent(id)}`,
          "_blank",
          "noopener",
        )
      }
    >
      <span className="co-holder-cell">{company.email}</span>
    </UserDetailsHover>
  );
}

/* Seat Changes cell (Figma 927:950) — how the company's seat count moved over
 * the period: "+3 ↑" in green when it grew, "−3 ↓" in red when it shrank, the
 * number hugging its arrow. The Figma frame shows both chips at once to
 * document the two states; a real account only ever moves one way, so only one
 * renders. No movement reads "—", like every other empty cell. */
function SeatChangesCell({ change }: { change: number }) {
  if (change === 0) return <>—</>;
  const up = change > 0;
  return (
    <span className={`co-seat-delta ${up ? "co-seat-delta--up" : "co-seat-delta--down"}`}>
      {up ? `+${change}` : `−${Math.abs(change)}`}
      {up ? <RunMoveUpIcon /> : <RunMoveDownIcon />}
    </span>
  );
}

function StatusPill({ billing }: { billing: CompanyBilling }) {
  const t = useDsText();
  const { tone, label } = getStatusPill(billing);
  // Why it was cancelled / how long until access is cut — the shared `data-tip`
  // tooltip picks this up; statuses with nothing to add render a bare pill.
  const tip = getStatusTip(billing);
  return (
    <span className={`co-status-pill co-status-pill--${tone}`} data-tip={tip ?? undefined}>
      {t(label)}
    </span>
  );
}

// Billing cycle only applies while the subscription bills; a trial or a
// complimentary grant is on no plan and pays nothing, so it reads "—".
function billingCycleLabel(billing: CompanyBilling): string {
  return isBilledStatus(billing.status) ? billing.billingCycle : "—";
}

/* Payment Method shows only where money is actually being collected: an Active
 * subscription, or a cancelled one (scheduled or already in effect — it still
 * settles a final invoice). Deliberately NOT Past Due: that account is defined
 * by the payment that did NOT go through, so naming a method there would read
 * as if collection were working. Every other status is unbilled entirely. */
/* Every BILLED company has a payment method on file — Past Due especially, as
 * that status exists precisely because a charge against that method failed;
 * showing it a dash hid the thing you open the row to check. Trials and Free
 * Access grants collect nothing, so they keep the dash. */
function paymentLabel(billing: CompanyBilling): string {
  return isBilledStatus(billing.status) ? billing.payment : "—";
}

function SignUpPill({ signUp }: { signUp: SignUpChannel }) {
  const self = signUp === "Self Sign-Up";
  return (
    <span className={`co-signup co-signup--${self ? "self" : "internal"}`}>
      {self ? "Self" : "Internal"}
    </span>
  );
}

function CompanyRow({
  company, cols, ctx, onOpenMenu, menuOpen,
}: {
  company: Company;
  /** Page state the date-scoped cells report within. */
  ctx: ColContext;
  /** The visible optional columns, in the user's order. */
  cols: CompanyCol[];
  onOpenMenu: (rect: DOMRect) => void;
  /** This row's 3-dot menu is open — hold the hover treatment. */
  menuOpen: boolean;
}) {
  const t = useDsText();
  const billing = getCompanyBilling(company);
  /* View Company Dashboard is the bar's only quick action, shown exactly when
     the menu offers it — a company waiting on its payment method has neither,
     so its bar is the kebab alone. The kebab always stays: it is the bar's last
     cell, aligned to sit exactly on the resting lone kebab, and without it the
     menu would be unreachable while hovering. */
  const pendingSetup = billing.status === "Pending Payment Setup";
  return (
    <tr className={`is-static${menuOpen ? " menu-open" : ""}`}>
      <td className="col-name">{company.name}</td>
      <td className="col-status"><StatusPill billing={billing} /></td>
      {cols.map((c) => (
        <td
          key={c.key}
          className={c.cellClassName ?? c.className}
          data-tip={c.cellTip?.(company)}
        >
          {c.render(company, billing, ctx)}
        </td>
      ))}
      <td className="col-actions">
        <button
          className="row-action-btn lone-dots"
          aria-label="More"
          onClick={(e) => { e.stopPropagation(); onOpenMenu(e.currentTarget.getBoundingClientRect()); }}
        >
          <RowKebabIcon />
        </button>
        <div className="row-action-bar">
          {!pendingSetup && (
            <button className="row-action-btn" aria-label="View company dashboard" title={t("View Company Dashboard")} onClick={(e) => { e.stopPropagation(); viewDashboard(company); }}>
              <MenuEnterIcon />
            </button>
          )}
          <button
            className="row-action-btn"
            aria-label="More"
            onClick={(e) => { e.stopPropagation(); onOpenMenu(e.currentTarget.getBoundingClientRect()); }}
          >
            <RowKebabIcon />
          </button>
        </div>
      </td>
    </tr>
  );
}

/* ─────────────── Row actions menu (fixed-positioned) ─────────────── */

function CompanyActionsMenu({
  company, rect, onClose, onEditCompany, onManageSubscription, onEditAccountHolder, onAddBillingEmails, onCancelSubscription, onViewEmployees, onViewInvoices, onCopyPaymentLink, onDeleteCompany,
}: {
  company: Company;
  rect: DOMRect;
  onClose: () => void;
  onEditCompany: () => void;
  onManageSubscription: () => void;
  onEditAccountHolder: () => void;
  onAddBillingEmails: () => void;
  onCancelSubscription: () => void;
  onViewEmployees: () => void;
  onViewInvoices: () => void;
  onCopyPaymentLink: () => void;
  onDeleteCompany: () => void;
}) {
  const t = useDsText();
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const billing = getCompanyBilling(company);
  const status = billing.status;
  const pendingSetup = status === "Pending Payment Setup";
  /* A cancellation scheduled for cycle end freezes the plan until it takes
     effect — changing it would quietly undo the cancellation — so Manage
     Subscription leaves the menu until then. */
  const cancelScheduled = billing.cancelling;
  /* A paid subscription can be cancelled whether or not its last invoice was
     paid. Past Due is the case that most often ends in cancellation, and the
     unpaid invoice does not go away with it — the modal's Outstanding Balance
     card says so. Trials, grants and already-cancelled accounts have no
     subscription to end. */
  const canCancel = !cancelScheduled && (status === "Active" || isOverdueStatus(status));
  // Billing emails address invoices, so an account that is not — and will not
  // again be — invoiced has nothing to manage them for.
  const showBillingEmails = !(
    status === "Free Trial" ||
    status === "Trial Expired" ||
    status === "Free Access" ||
    status === "Free Access Ended" ||
    status === "Cancelled"
  );
  // Invoices exist once the company has EVER subscribed, whatever it is on
  // now: a grant or reactivation after a paid plan keeps its past invoices,
  // while a trial or grant from the start never raised one.
  const showInvoices = hasSubscriptionHistory(company);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = el.offsetHeight;
    let top = rect.bottom + menuGap();
    if (top + h > window.innerHeight - 8) top = Math.max(8, rect.top - h - menuGap());
    /* Right-anchored to the trigger — the kebab is the action bar's last cell,
       so the open menu's right edge lines up with the bar's. Using `right`
       rather than (rect.right - measuredWidth) keeps that exact: the first-pass
       width measurement is unreliable, because the fallback `left` shrink-to-
       fits the menu against the viewport before it has been placed. */
    setPos({ top, right: Math.max(8, window.innerWidth - rect.right) });
  }, [rect]);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) onClose();
    }
    function onScroll() { onClose(); }
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") onClose(); }
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const item = (icon: JSX.Element, label: string, onPick: () => void, danger = false) => (
    <button
      className={`u-menu-item${danger ? " u-menu-item--danger" : ""}`}
      onClick={(e) => { e.stopPropagation(); onPick(); onClose(); }}
    >
      <span className="u-menu-item-icon">{icon}</span>
      {t(label)}
    </button>
  );

  return (
    <div
      ref={ref}
      className="u-menu"
      style={{
        top: pos ? pos.top : rect.bottom + menuGap(),
        right: window.innerWidth - rect.right,
        visibility: pos ? "visible" : "hidden",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* An account waiting on its payment method has no running
          subscription and no employees yet, so the full list would be a page
          of dead ends. It gets the things that do apply: fix the details,
          re-send the link, drop the record — and its past invoices, when a
          reactivation brought it here. */}
      {pendingSetup ? (
        <>
          {item(<RowEditIcon />, "Edit Company Details", onEditCompany)}
          {item(<CopyIcon />, "Copy Payment Link", onCopyPaymentLink)}
          {showInvoices && item(<MenuInvoiceIcon />, "View Invoices", onViewInvoices)}
          {/* Only a company created as Pending with nobody in it yet — not a
              trial, grant or cancelled account that moved here. */}
          {canDeleteCompany(company) && item(<RowDeleteIcon />, "Delete Company", onDeleteCompany, true)}
        </>
      ) : (
      <>
      {/* Figma 670:1323 — items only, no company header. Cancel Subscription
          is the design-system danger red (#ff1f31, text and icon). */}
      {item(<RowEditIcon />, "Edit Company Details", onEditCompany)}
      {!cancelScheduled && item(<RowCardIcon />, "Manage Subscription", onManageSubscription)}
      {item(<MenuUserVipIcon />, "Change Account Holder", onEditAccountHolder)}
      {showBillingEmails && item(<MenuMailIcon />, "Manage Billing Emails", onAddBillingEmails)}
      {showInvoices && item(<MenuInvoiceIcon />, "View Invoices", onViewInvoices)}
      {item(<MenuUsersIcon />, "View All Employees", onViewEmployees)}
      {item(<MenuEnterIcon />, "View Company Dashboard", () => viewDashboard(company))}
      {canCancel && item(<MenuCancelSubIcon />, "Cancel Subscription", onCancelSubscription, true)}
      </>
      )}
    </div>
  );
}

// Opens the company's B2B dashboard in its own tab — a placeholder page until
// it is specced (Figma list item 85; App.tsx `?companyDashboard=`).
function viewDashboard(company: Company) {
  window.open(
    `${window.location.origin}${window.location.pathname}?companyDashboard=${encodeURIComponent(company.id)}&name=${encodeURIComponent(company.name)}`,
    "_blank",
    "noopener",
  );
}

/* ─────────────── Change Account Holder modal ─────────────── */

type Holder = { name: string; email: string };

/** The holder's personal phone, off their user profile (B2C or B2B record).
 *  Company Details' Phone Number is the company's and never shows here. */
function holderPhone(email: string): string {
  const e = email.trim().toLowerCase();
  return getUsers().find((u) => u.email.toLowerCase() === e)?.phone ?? "";
}

function currentHolder(company: Company): Holder {
  const derivedName = company.contactName || getCompanyUsers(company)[0]?.name || company.name;
  return {
    name: derivedName,
    email: company.email,
  };
}

type HolderMode = "change" | "replace";

function EditAccountHolderModal({
  company, onClose, onSave,
}: {
  company: Company;
  onClose: () => void;
  /** The employee picked as the new holder, and what becomes of the old one:
   *  "change" keeps them on as an Admin, "replace" removes them. */
  onSave: (newHolderId: string, mode: HolderMode) => void;
}) {
  const t = useDsText();
  const original = useMemo(() => currentHolder(company), [company]);
  // The company's employees — the pool the new account holder is chosen from.
  // A holder must already belong to the company (see the field subtext).
  const employees = useMemo(() => getCompanyUsers(company), [company]);
  // Candidates exclude whoever currently holds the account.
  // Active employees only: an Invited one hasn't signed in yet and a
  // Deactivated one can't, so neither can hold the account.
  const candidates = useMemo(
    () => employees.filter((u) => u.email !== original.email && u.status === "Active"),
    [employees, original.email],
  );
  // SelectField options are plain strings; fall back to "name (email)" only if
  // two employees share a name.
  const optionLabels = useMemo(() => {
    const names = candidates.map((u) => u.name);
    const hasDup = new Set(names).size !== names.length;
    return candidates.map((u) => (hasDup ? `${u.name} (${u.email})` : u.name));
  }, [candidates]);

  const [mode, setMode] = useState<HolderMode>("change");
  const [selectedLabel, setSelectedLabel] = useState("");
  const selected = candidates[optionLabels.indexOf(selectedLabel)] ?? null;

  // The holder's roster record — carries the id the hover card's profile
  // link opens (company employees resolve via findCompanyUserProfile).
  const holderUser = employees.find((u) => u.email === original.email);

  function save() {
    if (!selected) return;
    onSave(selected.id, mode);
  }

  return (
    <PrmModal
      drawer
      title={t("Change Account Holder")}
      description={
        <>
          Current:{" "}
          <UserDetailsHover
            popup
            user={{
              userId: holderUser?.id,
              userName: original.name,
              email: original.email,
              phone: holderPhone(original.email),
            }}
            onOpenProfile={(id) =>
              window.open(
                `${window.location.origin}${window.location.pathname}?profile=${encodeURIComponent(id)}`,
                "_blank",
                "noopener",
              )
            }
          >
            <span className="co-holder-current">{original.name}</span>
          </UserDetailsHover>
        </>
      }
      confirmLabel={t("Save Changes")}
      confirmDisabled={!selected}
      onCancel={onClose}
      onConfirm={save}
    >
      <div className="prm-stack">
        <div className="prm-field">
          <span className="prm-label">{t("What would you like to do?")}</span>
          <div className="radio-card-group">
            <RadioCard
              selected={mode === "change"}
              onSelect={() => setMode("change")}
              title={t("Change the Account Holder")}
              desc={`Hand ownership to another employee. ${original.name} stays in the cohort as an Admin.`}
            />
            <RadioCard
              selected={mode === "replace"}
              onSelect={() => setMode("replace")}
              title={t("Remove from Company & Replace")}
              desc={`Remove ${original.name} from the company entirely and assign a new account holder.`}
            />
          </div>
        </div>

        <div className="prm-field">
          <span className="prm-label">{t("New Account Holder")}<span className="prm-req">*</span></span>
          <SelectField
            value={selectedLabel}
            options={optionLabels}
            onChange={setSelectedLabel}
            placeholder={t("Select an Employee...")}
            searchPlaceholder={t("Search Employees...")}
            /* PRD-720: a company with no other Active employee has no one to
               hand the account to — say so instead of "No matches". */
            emptyText={t("No Other Active Employees")}
            emptyHint={t("Only an active employee can become the Account Holder.")}
            popupMenu
            /* Five rows then scroll, like the country/state pickers — a company
               with a long roster otherwise opens a menu taller than the modal. */
            maxVisibleOptions={5}
            optionSecondary={(label) => {
              const email = candidates[optionLabels.indexOf(label)]?.email;
              return email ? `· ${email}` : null;
            }}
            optionSearchText={(label) => candidates[optionLabels.indexOf(label)]?.email ?? ""}
            optionDetail={(label) => {
              const role = candidates[optionLabels.indexOf(label)]?.role;
              // Only Admins and Managers carry a role tag (Figma 668:943);
              // plain employees show none.
              return role === "Admin" || role === "Manager" ? role : null;
            }}
          />
          <p className="form-help">
            {t("If the employee isn't in the company yet, they need to be added in before they can be set as the Account Holder.")}
          </p>
        </div>
      </div>
    </PrmModal>
  );
}

/* ─────────────── Manage Billing Emails modal ─────────────── */

function AddBillingEmailsModal({ company, onClose }: { company: Company; onClose: () => void }) {
  const t = useDsText();
  const customerId = getStripeCustomerId(company);
  // Placeholder for the Stripe customer page, opened the same way as View
  // Invoices' — its own tab, the Stripe customer id as a URL parameter.
  const stripeUrl = `${window.location.origin}${window.location.pathname}?stripeBillingEmails=${encodeURIComponent(customerId)}`;

  const steps = [
    "Click on the “Open Stripe” button",
    "On the Stripe Customer Page, click on the 3-dot menu and select “Edit Information”",
    "Navigate to the “Billing Email” option.",
    "Here, you can choose the “Add More Recipients” option where you can add more emails",
  ];

  return (
    <PrmModal
      drawer
      title={t("Manage Billing Emails")}
      description="Add/Remove emails that receive invoices"
      confirmLabel="Open Stripe"
      confirmHref={stripeUrl}
      onCancel={onClose}
    >
      <div className="prm-content">
        <p>Configure the emails on Stripe. Here are the steps -</p>
        <ol>
          {steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      </div>
    </PrmModal>
  );
}

/* ─────────────── View Invoices modal ─────────────── */

function ViewInvoicesModal({ company, onClose }: { company: Company; onClose: () => void }) {
  const t = useDsText();
  const customerId = getStripeCustomerId(company);
  // Placeholder for the real Stripe dashboard invoices view — carries the
  // Stripe customer id as a URL parameter, same shape a real redirect would use.
  const stripeUrl = `${window.location.origin}${window.location.pathname}?stripeInvoices=${encodeURIComponent(customerId)}`;

  return (
    <PrmModal
      drawer
      title={t("View Invoices")}
      confirmLabel="Open Stripe"
      confirmHref={stripeUrl}
      onCancel={onClose}
    >
      <p className="prm-content">
        Invoices for <strong>{company.name}</strong> are managed in Stripe. This needs to be
        opened on Stripe to view or download them.
      </p>
    </PrmModal>
  );
}

/* ─────────────── Cancel Subscription modal ─────────────── */

/* Outstanding Balance card — Figma 1031:1036.
 * One line: the glyph, the amount inline in the heading, and a note that the
 * charge still lands at the end of the period. Cancelling ends the
 * subscription, not the debt, and this is where the flow says so.
 *
 * Renders NOTHING when there is no balance — an empty-state card would be a
 * row of reassurance nobody asked for, so the modal simply loses it. */
function OutstandingBalanceCard({ company }: { company: Company }) {
  const bal = getOutstandingBalance(company);
  if (bal.total === 0) return null;

  const amount = `${CURRENCY_SYMBOL[bal.currency]}${bal.total.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  // Figma 1031:1036 — the shared NoteCard in its red tone, the alert glyph in
  // the muted grey.
  return (
    <NoteCard
      tone="danger"
      mutedIcon
      icon={<AlertCircleFilledIcon />}
      title={`Outstanding Balance: ${amount}`}
      body="The customer will be billed at the end of the period."
    />
  );
}
function CancelSubscriptionModal({
  company, onClose, onConfirm, onNavigateToProductConfig,
}: {
  company: Company;
  onClose: () => void;
  onConfirm: (reason: string) => void;
  onNavigateToProductConfig?: () => void;
}) {
  const t = useDsText();
  const billing = getCompanyBilling(company);
  const sym = CURRENCY_SYMBOL[billing.currency];
  /* More than one reason can apply, so this is the shared MultiSelect rather
     than a single-choice dropdown. The record keeps them as one display
     string (the status pill's hover reads "Reason: …"), joined in the order
     they were picked. */
  const [reasons, setReasons] = useState<string[]>([]);
  const reasonText = reasons.join(", ");
  // Product Config's saved list, live.
  const { cancelReasons } = useB2BConfig();

  // Seats ADDED this cycle still bill (prorated) on the upcoming invoice; a
  // company that shed seats has nothing pending. Same source as the balance
  // card, so the form and its confirm cannot disagree about what is owed.
  const balance = getOutstandingBalance(company);
  /* The date this modal PRINTS is the date it stores on confirm. The raw
     nextBillingDate carries no year ("Feb 1"), which read as ambiguous beside
     the fully-qualified access-cutoff date in the Past Due copy. */
  const effectiveDate = getCancelEffectiveDate(billing);
  const pendingSeats = balance.pendingSeats;
  const pendingCharge = balance.pendingSeatCharge;

  return (
    <PrmModal
      drawer
      title={t("Cancel Subscription")}
      description={company.name}
      cancelLabel="Back"
      confirmLabel="Continue"
      onCancel={onClose}
      onConfirm={() => onConfirm(reasonText)}
      /* Continue asks once more in the app's standard stacked confirm, the way
         every Delete / Archive / Revoke does — no separate summary step. */
      doubleConfirmLabel={t("Yes, Cancel Subscription")}
      doubleConfirm={
        <>
          The subscription ends with the current billing cycle ({effectiveDate}) and{" "}
          {company.name} is not billed again after that date
          {pendingSeats > 0
            ? `, apart from ~${sym}${pendingCharge.toLocaleString()} in pending seat charges on the final invoice`
            : ""}
          .
        </>
      }
    >
      {/* 24px between the sentence, the reason field and the balance card —
          tighter than the shared 32px (user, 2026-10-02). */}
      <div className="prm-stack prm-stack--24">
        {/* An Active account keeps working to the cycle end; a Past Due one is
            already inside its grace period and can lose access sooner, so it must
            not be told it keeps "full access" until then. */}
        {billing.status === "Past Due" ? (
          <p className="prm-content">
            <strong>{company.name}</strong> is {billing.daysPastDue}{" "}
            {billing.daysPastDue === 1 ? "day" : "days"} past due. Cancelling schedules the
            subscription to end with the current billing cycle ({effectiveDate}).
            The dashboard locks on {billing.locksOn} if the outstanding invoice goes unpaid.
          </p>
        ) : billing.status === "Locked" ? (
          <p className="prm-content">
            <strong>{company.name}</strong> is {billing.daysPastDue} days past due and its
            dashboard is locked until the outstanding invoice is paid. Cancelling schedules the
            subscription to end with the current billing cycle ({effectiveDate}).
          </p>
        ) : (
          <p className="prm-content">
            <strong>{company.name}</strong> keeps full access until the end of the current
            billing cycle ({effectiveDate}), then the subscription cancels.
          </p>
        )}

        <div className="prm-field">
          <span className="prm-label">{t("Cancellation Reason")}</span>
          {/* `popupMenu` puts the panel on the popup-context surface, the way
              the Change Account Holder picker does inside the same shell. */}
          <MultiSelect
            options={cancelReasons}
            value={reasons}
            onChange={setReasons}
            placeholder={t("Select a reason…")}
            popupMenu
          />
          <p className="form-help co-w-manage-link">
            {t("Manage Cancellation Reasons on")}{" "}
            <a
              href="#"
              className="text-link"
              onClick={(e) => {
                e.preventDefault();
                onNavigateToProductConfig?.();
              }}
            >
              {t("Product Config")}
            </a>
          </p>
        </div>

        <OutstandingBalanceCard company={company} />
      </div>
    </PrmModal>
  );
}
