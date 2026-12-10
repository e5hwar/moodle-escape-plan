import { useDsText, useDesignSystem } from "../designSystem";
import { FILTER_TIPS, CREATED_BY_TIP } from "../data/filterTips";
import { useState, useMemo, useEffect, useLayoutEffect, useRef } from "react";
import { Dropdown } from "./Dropdown";
import { CheckIcon, EditColumnsIcon, DragHandleIcon } from "./icons";
import { DropdownSearch } from "./SearchPanelParts";
import {
  CREATED_BY_IN_HOUSE,
  CREATED_BY_B2B,
  useCertificationOptions,
  DISCOVERABLE_OPTIONS,
  SUBSCRIPTION_OPTIONS,
  TASK_TYPES,
  VISIBILITIES,
  AUDIENCE_OPTIONS,
  TRADE_TAGS,
  PARTNERSHIP_TAGS,
  OPTIONAL_COLUMNS,
  FIXED_COLUMNS,
  type OptionalColumn,
} from "../data/filters";
import { useLiveCompanies } from "../data/companies";
import type { FilterField } from "./FilterBar";

export type FilterState = {
  creators: string[];
  certifications: string[];
  discoverable: string[];
  /** "Requires Subscription?" — see SUBSCRIPTION_OPTIONS. */
  subscription: string[];
  types: string[];
  visibilities: string[];
  tags: string[];
};

export type ColumnState = Record<OptionalColumn, boolean>;

/* ─────────────────────────────────────────────────────────────── */

/* Every filter menu holds a draft and commits it on Apply. Apply is only live
   while the draft actually differs from what's applied — an untouched menu (or
   one toggled back to where it started) leaves the button disabled, which is
   how filter menus behave everywhere else. Selection order is meaningless, so
   the comparison is set-wise. */
export function sameSelection(a: readonly string[], b: readonly string[]) {
  if (a.length !== b.length) return false;
  const seen = new Set(a);
  return b.every((x) => seen.has(x));
}

/* The Created By pill — in-house and B2B creators as two labelled subsections
   with their own All/None. Shared so every list page's Created By filter is the
   same menu (Tasks, Certifications, Hands-On Task Submissions). */
/** Every B2B creator: each company on record (live, so one created this
 *  session is listed) plus the B2B creators the content carries. */
export function useCreatedByB2B(): string[] {
  const companies = useLiveCompanies();
  return useMemo(
    () => [...new Set([...CREATED_BY_B2B, ...companies.map((c) => c.name)])].sort((a, b) => a.localeCompare(b)),
    [companies],
  );
}

/** Column set for a table's Edit Columns menu. Defaults to the Tasks table. */
export type ColumnDef<K extends string> = { key: K; label: string };

/* ─────────────── Column order ───────────────
   Visibility is a Record<key, boolean>; ORDER is a separate array of every
   optional key, which the Edit Columns menu reorders by drag. Tables render by
   walking the order and dropping anything switched off, so a drag in the menu
   moves the real column. */
export function useColumnOrder<K extends string>(defs: readonly ColumnDef<K>[]) {
  return useState<K[]>(() => defs.map((d) => d.key));
}

/** The visible columns, in the user's order. */
export function orderedColumns<K extends string, D extends ColumnDef<K>>(
  defs: readonly D[],
  order: readonly K[],
  visible: Record<string, boolean>,
): D[] {
  const byKey = new Map(defs.map((d) => [d.key, d] as const));
  const seen = new Set<K>();
  const out: D[] = [];
  order.forEach((k) => {
    const d = byKey.get(k);
    if (d && visible[k]) out.push(d);
    seen.add(k);
  });
  // Defs added since the order was captured fall in at the end.
  defs.forEach((d) => {
    if (!seen.has(d.key) && visible[d.key]) out.push(d);
  });
  return out;
}

/** Move `from` to sit where `to` currently is, keeping everything else stable. */
export function moveKey<K extends string>(order: readonly K[], from: K, to: K): K[] {
  const next = [...order];
  const fi = next.indexOf(from);
  const ti = next.indexOf(to);
  if (fi < 0 || ti < 0 || fi === ti) return next;
  next.splice(ti, 0, ...next.splice(fi, 1));
  return next;
}

export function EditColumnsButton<C extends Record<string, boolean>>({
  columns,
  setColumns,
  optional = OPTIONAL_COLUMNS as unknown as ColumnDef<keyof C & string>[],
  fixed = FIXED_COLUMNS,
  order,
  onOrderChange,
}: {
  columns: C;
  setColumns: (c: C) => void;
  optional?: ColumnDef<keyof C & string>[];
  fixed?: { label: string }[];
  /** Pass both to enable drag-to-reorder. */
  order?: (keyof C & string)[];
  onOrderChange?: (next: (keyof C & string)[]) => void;
}) {
  return (
    <Dropdown
      width={300}
      align="right"
      trigger={({ toggle }) => (
        <button
          className="edit-columns-btn"
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
          aria-label="Edit columns"
          data-tip="Edit Columns"
        >
          <EditColumnsIcon />
        </button>
      )}
    >
      {() => (
        <ColumnsBody
          value={columns}
          optional={optional}
          fixed={fixed}
          onApply={(c) => setColumns(c)}
          order={order}
          onOrderChange={onOrderChange}
        />
      )}
    </Dropdown>
  );
}

/* ────────────  Multi-select bodies ──────────── */

/* "No Results" inside a filter dropdown — Figma 1565:3023 "Filters Dropdown -
   Search - No Results". The search header and the (disabled) Apply footer stay;
   between them a centred 16px Medium title over a 14px #a8a8a8 line. It holds
   the list's own height from before the search, so the panel doesn't jump when
   the last match goes (the rule the search panels follow, 1565:3111). Used by
   every filter-family dropdown with a search box: the pill checklists and the
   More Filters submenus. */
export function FilterNoResults({ height }: { height?: number }) {
  const t = useDsText();
  return (
    <div className="filter-noresults" role="status" style={height ? { height } : undefined}>
      <div className="filter-noresults-title">{t("No Results Found :(")}</div>
      <div className="filter-noresults-sub">Try changing your search or filters</div>
    </div>
  );
}

/** The list's height while nothing is typed, kept for {@link FilterNoResults}. */
export function useUnfilteredHeight(searching: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  useLayoutEffect(() => {
    if (!searching && ref.current) height.current = ref.current.offsetHeight;
  });
  return [ref, height] as const;
}

export function SectionedMultiSelect({
  sections,
  value,
  onApply,
  searchable = false,
  searchPlaceholder,
  subsectionStyle = false,
  labels,
  hints,
}: {
  sections: { label?: string; items: string[] }[];
  value: string[];
  onApply: (v: string[]) => void;
  searchable?: boolean;
  searchPlaceholder?: string;
  subsectionStyle?: boolean;
  /** Row text when it differs from the value — a Question Bank category's
   *  value is its whole path, but the row shows only the leaf. Search still
   *  runs over the VALUE, so typing a parent finds its children. */
  labels?: Record<string, string>;
  /** Muted "· …" clause after the row text (Figma 1215:1354 / 1201:2151), the
   *  same shape `CascadingSection.hints` uses. A menu with these needs the
   *  node's 384px or the clause wraps. */
  hints?: Record<string, string>;
}) {
  const [draft, setDraft] = useState<string[]>(value);
  const [query, setQuery] = useState("");
  const [listRef, listHeight] = useUnfilteredHeight(!!query.trim());

  useEffect(() => setDraft(value), [value]);

  const filteredSections = useMemo(() => {
    if (!query.trim()) return sections;
    const q = query.toLowerCase();
    return sections
      .map((s) => ({
        ...s,
        items: s.items.filter((i) => i.toLowerCase().includes(q)),
      }))
      .filter((s) => s.items.length > 0);
  }, [sections, query]);

  function toggle(item: string) {
    setDraft((d) =>
      d.includes(item) ? d.filter((x) => x !== item) : [...d, item],
    );
  }

  function selectAll(items: string[]) {
    setDraft((d) => Array.from(new Set([...d, ...items])));
  }

  function selectNone(items: string[]) {
    setDraft((d) => d.filter((x) => !items.includes(x)));
  }

  return (
    <>
      {searchable && (
        <DropdownSearch
          autoFocus
          placeholder={searchPlaceholder}
          value={query}
          onChange={setQuery}
        />
      )}
      {query.trim() && filteredSections.length === 0 ? (
        <FilterNoResults height={listHeight.current} />
      ) : (
      <div className="dropdown-list" ref={listRef}>
        {filteredSections.map((s, i) => (
          <div key={s.label ?? i} className={subsectionStyle ? "dropdown-subsection" : "dropdown-section"}>
            {s.label && (
              <div className={subsectionStyle ? "dropdown-subsection-label" : "dropdown-section-label"}>
                <span>{s.label}</span>
                {s.items.length > 1 && (
                  <span className="dropdown-allnone">
                    <button type="button" onClick={() => selectAll(s.items)}>All</button>
                    <button type="button" onClick={() => selectNone(s.items)}>None</button>
                  </span>
                )}
              </div>
            )}
            {s.items.map((item) => (
              <CheckRow
                key={item}
                label={labels?.[item] ?? item}
                hint={hints?.[item]}
                checked={draft.includes(item)}
                onChange={() => toggle(item)}
              />
            ))}
          </div>
        ))}
      </div>
      )}
      <div className="dropdown-footer">
        <button
          className="btn-apply"
          disabled={sameSelection(draft, value)}
          onClick={() => onApply(draft)}
        >
          Apply
        </button>
      </div>
    </>
  );
}

export function ColumnsBody<C extends Record<string, boolean>>({
  value,
  optional,
  fixed,
  onApply,
  order,
  onOrderChange,
}: {
  value: C;
  optional: ColumnDef<keyof C & string>[];
  fixed: { label: string }[];
  onApply: (v: C) => void;
  /** Every optional key in display order. Omit to disable reordering. */
  order?: (keyof C & string)[];
  onOrderChange?: (next: (keyof C & string)[]) => void;
}) {
  type K = keyof C & string;
  const canReorder = !!order && !!onOrderChange;
  const seq: K[] = order ?? optional.map((c) => c.key);
  const byKey = new Map(optional.map((c) => [c.key, c] as const));
  const inOrder = seq.map((k) => byKey.get(k)).filter(Boolean) as ColumnDef<K>[];
  optional.forEach((c) => {
    if (!seq.includes(c.key)) inOrder.push(c);
  });

  /* Active columns keep the TABLE's order — the list doubles as the reorder
     handle, so it has to mirror what you see. Available columns have no order
     to preserve, so they read alphabetically: it's a lookup list, and hunting
     for a column name down an arbitrary sequence is the slow way to use it. */
  const active = inOrder.filter((c) => value[c.key]);
  const available = inOrder
    .filter((c) => !value[c.key])
    .sort((a, b) => a.label.localeCompare(b.label));

  /* Drag-to-reorder, same HTML5 pattern the Spotlights queue uses. The source
     key lives in a ref as well as state: state drives the row styling, but the
     ref is what `dropOn` reads, so the drop is correct even when dragstart and
     drop land in the same render tick. */
  const dragRef = useRef<K | null>(null);
  const [dragKey, setDragKey] = useState<K | null>(null);
  const [overKey, setOverKey] = useState<K | null>(null);

  function startDrag(key: K) {
    dragRef.current = key;
    setDragKey(key);
  }

  function endDrag() {
    dragRef.current = null;
    setDragKey(null);
    setOverKey(null);
  }

  function dropOn(target: K) {
    const from = dragRef.current;
    if (from && onOrderChange) onOrderChange(moveKey(seq, from, target));
    endDrag();
  }

  function setAll(on: boolean) {
    const next = { ...value };
    optional.forEach((c) => {
      next[c.key] = on as C[keyof C & string];
    });
    onApply(next);
  }

  const clearAll = () => setAll(false);
  /* "All" adds the Available columns AFTER the active ones, in the order the
     Available list shows them — not back in their default slots between the
     columns already on screen. A table without reordering has no order to
     write, so it only flips visibility. */
  const activateAll = () => {
    if (canReorder) onOrderChange!([...active, ...available].map((c) => c.key));
    setAll(true);
  };

  /* A column switched ON lands LAST in the table (spec review 2026-10-09) —
     never back in its old or default slot. Switching one off leaves the order
     alone; dragging afterwards still moves it anywhere. */
  const setOne = (key: keyof C & string, on: boolean) => {
    if (on && canReorder) onOrderChange!([...inOrder.map((c) => c.key).filter((k) => k !== key), key]);
    onApply({ ...value, [key]: on as C[keyof C & string] });
  };

  return (
    <div className="dropdown-list cols-menu">
      <div className="dropdown-section cols-fixed-section">
        <div className="dropdown-section-label">Fixed columns</div>
        {fixed.map(({ label }) => (
          <div key={label} className="cols-fixed-row">
            {label}
          </div>
        ))}
      </div>

      <div className="dropdown-section">
        <div className="dropdown-section-label">
          <span>Active columns</span>
          {active.length > 0 && (
            <span className="dropdown-allnone">
              <button type="button" onClick={clearAll}>None</button>
            </span>
          )}
        </div>
        {active.length === 0 ? (
          <div className="cols-empty">-</div>
        ) : (
          active.map(({ key, label }) => (
            <CheckRow
              key={key}
              label={label}
              checked
              draggable={canReorder}
              dragging={dragKey === key}
              dropTarget={overKey === key && dragKey !== key}
              onDragStart={() => startDrag(key)}
              onDragEnter={() => setOverKey(key)}
              onDrop={() => dropOn(key)}
              onDragEnd={endDrag}
              onChange={() => setOne(key, false)}
            />
          ))
        )}
      </div>

      <div className="dropdown-section">
        <div className="dropdown-section-label">
          <span>Available columns</span>
          {available.length > 0 && (
            <span className="dropdown-allnone">
              <button type="button" onClick={activateAll}>All</button>
            </span>
          )}
        </div>
        {available.length === 0 ? (
          <div className="cols-empty">-</div>
        ) : (
          available.map(({ key, label }) => (
            <CheckRow
              key={key}
              label={label}
              checked={false}
              onChange={() => setOne(key, true)}
            />
          ))
        )}
      </div>
    </div>
  );
}

/* SkillCat DS drag grip (PRD-659 reference): 8×14, two columns of four 2px
   dots on a 4px pitch, drawn in a 16×20 slot. */
function GripDotsIcon() {
  return (
    <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor" aria-hidden="true">
      {[0, 4, 8, 12].map((y) => (
        <g key={y}>
          <rect x="0" y={y} width="2" height="2" rx="0.5" />
          <rect x="6" y={y} width="2" height="2" rx="0.5" />
        </g>
      ))}
    </svg>
  );
}

export function CheckRow({
  label,
  hint,
  checked,
  onChange,
  draggable = false,
  dragging = false,
  dropTarget = false,
  onDragStart,
  onDragEnter,
  onDrop,
  onDragEnd,
}: {
  label: string;
  /** Muted "· …" clause after the label — what the option means when the label
     alone can't say it (e.g. the "None" sentinel). Figma 1201:2151. */
  hint?: string;
  checked: boolean;
  onChange: () => void;
  draggable?: boolean;
  dragging?: boolean;
  dropTarget?: boolean;
  onDragStart?: () => void;
  onDragEnter?: () => void;
  onDrop?: () => void;
  onDragEnd?: () => void;
}) {
  const ds = useDesignSystem();
  return (
    <button
      className={`dropdown-item cols-row ${dragging ? "is-dragging" : ""} ${
        dropTarget ? "is-drop-target" : ""
      }`}
      onClick={onChange}
      // Ticking a row must not pull focus off a search box above it — the
      // search stays live so the user can keep typing. Draggable rows keep
      // their default mousedown, which the HTML5 drag needs.
      onMouseDown={draggable ? undefined : (e) => e.preventDefault()}
      draggable={draggable}
      onDragStart={(e) => {
        // Firefox needs payload set or the drag never starts.
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", label);
        onDragStart?.();
      }}
      onDragEnter={onDragEnter}
      onDragOver={draggable ? (e) => e.preventDefault() : undefined}
      onDrop={(e) => {
        e.preventDefault();
        onDrop?.();
      }}
      onDragEnd={onDragEnd}
    >
      <span className={`checkbox ${checked ? "checked" : ""}`}>
        {checked && <CheckIcon />}
      </span>
      <span className="cols-row-label">
        {label}
        {hint && <span className="cols-row-hint"> · {hint}</span>}
      </span>
      {draggable && (
        <span className="cols-drag-handle" aria-hidden="true">
          {ds === "skillcat" ? <GripDotsIcon /> : <DragHandleIcon />}
        </span>
      )}
    </button>
  );
}

/* ─────────────── Filter bar fields (2026-12-10) ─────────────── */

/** Audience, Trade and Partnership as three Filter bar fields over one shared
 *  `tags` list. `update` maps the previous list to the next, so the three can
 *  never clobber each other. Match with `matchesTagGroups`. */
export function tagFields(
  tags: string[],
  update: (fn: (prev: string[]) => string[]) => void,
): FilterField[] {
  return [
    { key: "audience", label: "Audience", items: AUDIENCE_OPTIONS, tip: FILTER_TIPS.tags.audience },
    { key: "trade", label: "Trade", items: TRADE_TAGS, tip: FILTER_TIPS.tags.trade },
    { key: "partnership", label: "Partnership", items: PARTNERSHIP_TAGS, tip: FILTER_TIPS.tags.partnership },
  ].map((t) => ({
    key: t.key,
    label: t.label,
    tip: t.tip,
    groups: [{ items: t.items }],
    value: tags.filter((x) => t.items.includes(x)),
    onChange: (next: string[]) => update((prev) => [...prev.filter((x) => !t.items.includes(x)), ...next]),
  }));
}

/** The shared Created By field: in-house and B2B creators in two groups. */
export function useCreatedByField(value: string[], onChange: (v: string[]) => void): FilterField {
  const b2b = useCreatedByB2B();
  return {
    key: "creators",
    label: "Created By",
    tip: CREATED_BY_TIP,
    groups: [
      { label: "Made in house", items: CREATED_BY_IN_HOUSE },
      { label: "B2B customers", items: b2b },
    ],
    value,
    onChange,
  };
}

/** The Tasks filters, in the Filter menu's order. `omit` drops fields a
 *  picker doesn't offer. */
export function useTaskFilterFields(
  filters: FilterState,
  setFilters: (update: (prev: FilterState) => FilterState) => void,
  omit: string[] = [],
): FilterField[] {
  const certifications = useCertificationOptions();
  const set = (key: keyof FilterState) => (next: string[]) => setFilters((prev) => ({ ...prev, [key]: next }));
  const creators = useCreatedByField(filters.creators, set("creators"));
  const fields: FilterField[] = [
    { key: "types", label: "Task Type", tip: FILTER_TIPS.tasks.type, groups: [{ items: [...TASK_TYPES] }], value: filters.types, onChange: set("types") },
    {
      key: "certifications",
      label: "Certifications",
      tip: FILTER_TIPS.tasks.certifications,
      groups: [{ items: certifications }],
      value: filters.certifications,
      onChange: set("certifications"),
    },
    creators,
    { key: "visibilities", label: "Visibility", tip: FILTER_TIPS.tasks.visibility, groups: [{ items: [...VISIBILITIES] }], value: filters.visibilities, onChange: set("visibilities") },
    {
      key: "subscription",
      label: "Requires Subscription?",
      tip: FILTER_TIPS.tasks.subscription,
      groups: [{ items: [...SUBSCRIPTION_OPTIONS] }],
      value: filters.subscription,
      onChange: set("subscription"),
    },
    ...tagFields(filters.tags, (fn) => setFilters((prev) => ({ ...prev, tags: fn(prev.tags) }))),
    {
      key: "discoverable",
      label: "Discoverable",
      tip: FILTER_TIPS.tasks.discoverable,
      groups: [{ items: [...DISCOVERABLE_OPTIONS] }],
      value: filters.discoverable,
      onChange: set("discoverable"),
    },
  ];
  return fields.filter((f) => !omit.includes(f.key));
}

export const NO_TASK_FILTERS: FilterState = {
  creators: [],
  certifications: [],
  discoverable: [],
  subscription: [],
  types: [],
  visibilities: [],
  tags: [],
};
