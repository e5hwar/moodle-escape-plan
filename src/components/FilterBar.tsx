import { useEffect, useMemo, useState } from "react";
import { Dropdown } from "./Dropdown";
import { useTipWhileClosed } from "./HoverTooltip";
import { DropdownSearch } from "./SearchPanelParts";
import { SectionedMultiSelect, FilterNoResults } from "./Filters";
import {
  DateRangePanel,
  allTimeDateRange,
  dateRangeText,
  isAllTimeRange,
  type DateRangeState,
} from "./DateRangeFilter";
import {
  FilterChevronDownIcon,
  FilterChevronLeftIcon,
  FilterChevronRightIcon,
  FilterCloseIcon,
  FilterPlusIcon,
} from "./icons";

/* The Filter bar (2026-12-10) — the ONE filter UI on every list page, picker
   and drawer:

     [ search ................ ] [ 📅 Last 30 days ▾ ] [ Filter ▾ ]
     ┌──────────────────────────────────────────────────────────────┐
     │ Field | is | value × · Field | is any of | a, b × · +   Clear filters │
     └──────────────────────────────────────────────────────────────┘

   - `FilterButton` closes the search toolbar. It opens "Filter by..." — the
     page's fields as plain rows (label · ›) — then a field's checklist: ‹ back
     header, a search for long lists, the shared CheckRows and Apply.
   - `AppliedFilters` is the boxed chip row under the toolbar. A chip reopens
     its field's checklist; × clears it; + is the Filter menu again; "Clear
     filters" clears every field. Nothing applied → no box.
   - The page's main date range is `DateRangeButton` (DateRangeFilter.tsx),
     between the search and Filter. Any further dates are `date` fields here.

   The panels are the filter-family pieces (Figma 772:1108). Each field carries
   its own value and setter, so a page lists its fields and nothing else. */

type Base = {
  key: string;
  label: string;
  /** Hover line (from `FILTER_TIPS`): what the filter does to the list. Shown
   *  on the field's row in the Filter menu and on its applied chip. */
  tip?: string;
};

export type ListFilterField = Base & {
  kind?: "list";
  /** The options, in one or more labelled groups (Created By's "Made in
   *  house" / "B2B customers"). */
  groups: { label?: string; items: string[] }[];
  value: string[];
  onChange: (next: string[]) => void;
  /** Show the checklist's search. Defaults to on for lists longer than 8. */
  searchable?: boolean;
  /** Row / chip text when it differs from the value. */
  labels?: Record<string, string>;
  /** Muted "· …" clause after a row's text. */
  hints?: Record<string, string>;
};

export type DateFilterField = Base & {
  kind: "date";
  value: DateRangeState;
  onChange: (next: DateRangeState) => void;
};

export type FilterField = ListFilterField | DateFilterField;

/* Panels hug their longest row between these, so "No: Can Access on Free
   Trial" stays on one line; a searchable list holds a fixed width so it
   doesn't shrink as the search narrows it. */
const HUG = { minWidth: 240, maxWidth: 400, width: "max-content" } as const;
const SEARCH_WIDTH = 340;

const itemCount = (f: ListFilterField) => f.groups.reduce((n, g) => n + g.items.length, 0);
const isSearchable = (f: ListFilterField) => f.searchable ?? itemCount(f) > 8;

/** Whether a field narrows anything right now. */
export function isFieldApplied(f: FilterField): boolean {
  return f.kind === "date" ? !isAllTimeRange(f.value) : f.value.length > 0;
}

/** Put a field back to "filters nothing". */
export function clearField(f: FilterField) {
  if (f.kind === "date") f.onChange(allTimeDateRange());
  else f.onChange([]);
}

/** "is" for one value, "is any of" for several. */
function operator(f: FilterField) {
  return f.kind !== "date" && f.value.length > 1 ? "is any of" : "is";
}

function valueText(f: FilterField) {
  if (f.kind === "date") return dateRangeText(f.value);
  return f.value.map((v) => f.labels?.[v] ?? v).join(", ");
}

/* ─────────────────────────────────────────────────────────────── */

/** The panel behind the Filter button, the + and every chip. `start` opens it
 *  straight on a field (a chip); back always leads to the field list. */
function FilterMenu({
  fields,
  start = null,
  close,
}: {
  fields: FilterField[];
  start?: string | null;
  close: () => void;
}) {
  const [view, setView] = useState<string | null>(start);
  const [query, setQuery] = useState("");
  const field = fields.find((f) => f.key === view);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? fields.filter((f) => f.label.toLowerCase().includes(q)) : fields;
  }, [fields, query]);

  /* Esc closes the panel wherever focus is — a checklist without a search
     keeps focus on the page. Capture phase, so the page's own Esc handlers
     (a modal's close) don't also fire. */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);

  function open(key: string | null) {
    setQuery("");
    setView(key);
  }

  if (field) {
    const back = (
      <button type="button" className="fbar-back" onClick={() => open(null)}>
        <FilterChevronLeftIcon />
        <span>{field.label}</span>
      </button>
    );
    if (field.kind === "date") {
      return (
        <div className="fbar-menu fbar-menu--date">
          {back}
          <DateRangePanel
            applied={field.value}
            onApply={(v) => {
              field.onChange(v);
              close();
            }}
          />
        </div>
      );
    }
    const searchable = isSearchable(field);
    return (
      <div className="fbar-menu" style={searchable ? { width: SEARCH_WIDTH } : HUG}>
        {back}
        {itemCount(field) === 0 ? (
          <div className="dropdown-list">
            <div className="cols-empty">Nothing to filter by yet</div>
          </div>
        ) : (
          <SectionedMultiSelect
            key={field.key}
            sections={field.groups}
            subsectionStyle={field.groups.some((g) => g.label)}
            labels={field.labels}
            hints={field.hints}
            value={field.value}
            searchable={searchable}
            searchPlaceholder="Filter by..."
            onApply={(next) => {
              field.onChange(next);
              close();
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="fbar-menu" style={HUG}>
      <DropdownSearch
        autoFocus
        placeholder="Filter by..."
        value={query}
        onChange={setQuery}
        onKeyDown={(e) => {
          if (e.key === "Enter" && matches[0]) open(matches[0].key);
        }}
      />
      {matches.length === 0 ? (
        <FilterNoResults />
      ) : (
        <div className="dropdown-list fbar-fields">
          {matches.map((f) => (
            <button
              key={f.key}
              type="button"
              className="dropdown-item fbar-field"
              data-tip={f.tip}
              onClick={() => open(f.key)}
            >
              <span className="fbar-field-label">{f.label}</span>
              <span className="fbar-field-chevron">
                <FilterChevronRightIcon />
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────── */

/** The "Filter ▾" button that closes the search toolbar. */
export function FilterButton({
  fields,
  overlay = false,
}: {
  fields: FilterField[];
  /** Portal the panel to the body — for a bar inside a clipping card. */
  overlay?: boolean;
}) {
  if (fields.length === 0) return null;
  return (
    <Dropdown
      width="auto"
      align="right"
      overlay={overlay}
      panelClass="fbar-panel"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          className={`fbar-button ${open ? "open" : ""}`}
          aria-expanded={open}
          onClick={toggle}
        >
          Filter
          <FilterChevronDownIcon />
        </button>
      )}
    >
      {({ close }) => <FilterMenu fields={fields} close={close} />}
    </Dropdown>
  );
}

function FilterChip({
  field,
  fields,
  overlay,
}: {
  field: FilterField;
  fields: FilterField[];
  overlay: boolean;
}) {
  const text = valueText(field);
  return (
    <Dropdown
      width="auto"
      overlay={overlay}
      panelClass={`fbar-panel${field.kind === "date" ? " dropdown--cal drp-panel" : ""}`}
      trigger={({ open, toggle }) => (
        <span className={`fbar-chip ${open ? "open" : ""}`}>
          <ChipMain field={field} text={text} open={open} toggle={toggle} />
          <button
            type="button"
            className="fbar-chip-clear"
            aria-label={`Remove ${field.label} filter`}
            onClick={() => clearField(field)}
          >
            <FilterCloseIcon />
          </button>
        </span>
      )}
    >
      {({ close }) => <FilterMenu fields={fields} start={field.key} close={close} />}
    </Dropdown>
  );
}

/* Its own component so the tip can use the hook that hides it while the
   chip's menu is open (same as the old pills). The value's full text is in the
   chip's aria-label; the tip says what the filter does. */
function ChipMain({
  field,
  text,
  open,
  toggle,
}: {
  field: FilterField;
  text: string;
  open: boolean;
  toggle: () => void;
}) {
  const tip = useTipWhileClosed(field.tip, open);
  return (
    <button
      type="button"
      className="fbar-chip-main"
      onClick={toggle}
      aria-expanded={open}
      aria-label={`${field.label} ${operator(field)} ${text}`}
      data-tip={tip}
    >
      <span className="fbar-chip-seg fbar-chip-label">{field.label}</span>
      <span className="fbar-chip-seg fbar-chip-op">{operator(field)}</span>
      <span className="fbar-chip-seg fbar-chip-value">{text}</span>
    </button>
  );
}

/** The boxed row of applied filters, placed right after the search toolbar.
 *  Renders an empty `.filters` (no box) when nothing is applied, so the page
 *  keeps its search → table rhythm. `className` adds a page's own row class
 *  (a picker's `stm-filters`). `onClearAll` defaults to clearing every field. */
export function AppliedFilters({
  fields,
  onClearAll,
  className = "",
  overlay = false,
}: {
  fields: FilterField[];
  onClearAll?: () => void;
  className?: string;
  /** Portal the panels to the body — for a row inside a clipping card. */
  overlay?: boolean;
}) {
  const applied = fields.filter(isFieldApplied);
  if (applied.length === 0) {
    return <div className={`filters fbar-row fbar-row--empty ${className}`} />;
  }
  return (
    <div className={`filters fbar-row ${className}`}>
      <div className="fbar-box">
        <div className="fbar-chips">
          {applied.map((f) => (
            <FilterChip key={f.key} field={f} fields={fields} overlay={overlay} />
          ))}
          <Dropdown
            width="auto"
            overlay={overlay}
            panelClass="fbar-panel"
            trigger={({ open, toggle }) => (
              <button
                type="button"
                className={`fbar-add ${open ? "open" : ""}`}
                aria-label="Add filter"
                aria-expanded={open}
                onClick={toggle}
              >
                <FilterPlusIcon />
              </button>
            )}
          >
            {({ close }) => <FilterMenu fields={fields} close={close} />}
          </Dropdown>
        </div>
        <button
          type="button"
          className="fbar-clear"
          onClick={() => (onClearAll ? onClearAll() : fields.forEach(clearField))}
        >
          Clear filters
        </button>
      </div>
    </div>
  );
}
