import { useDsText, menuGap } from "../designSystem";
import { FILTER_TIPS } from "../data/filterTips";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  attemptDuration,
  attemptReviewedOn,
  attemptCertifications,
  attemptQuizName,
  attemptsTaken,
  deleteAttempt as deleteStoredAttempt,
  grantAttempts,
  isTakenAttempt,
  markedCompleteTip,
  useAttemptStore,
  ATTEMPT_STATUSES,
  type Attempt,
  type AttemptStatus,
} from "../data/attempts";
import { isPaid, taskById, useLiveTasks } from "../data/tasks";
import { useCompletions } from "../data/completions";
import { markedCompleteAttempts } from "../data/certLookup";
import { users as allUsers, type User } from "../data/users";
import { todayIso, CURRENT_ADMIN } from "../data/certPurchases";
import { GrantAttemptsModal } from "./GrantAttemptsModal";
import { allTimeDateRange, isAllTimeRange, dateRangeIncludes, type DateRangeState } from "./DateRangeFilter";
import { AppliedFilters, FilterButton, type FilterField } from "./FilterBar";
import { PrmModal } from "./PrmModal";
import { EntitySearch, type SearchScope } from "./UsersSearch";
import { AddIcon, SortIcon, RowKebabIcon, RowExternalLinkIcon, RowDeleteIcon, PagePrevIcon, PageNextIcon } from "./icons";
import { TableCols } from "./TableCols";
import { TableEmpty } from "./TableEmpty";
import { useToast } from "./useToast";
import { useListState, useResetPageOnChange } from "../hooks/useListState";
import { useCertificationOptions } from "../data/filters";

const PAGE_SIZE = 50;

type SortKey =
  | "name"
  | "email"
  | "phone"
  | "quizName"
  | "attemptNumber"
  | "status"
  | "startedAt"
  | "completedAt"
  | "reviewedAt"
  | "duration"
  | "grade";
type SortDir = "asc" | "desc";

/** Whether a row's stamp falls inside a Start / Completion Date range. The stamps are the
 *  page's own "Mon DD, YYYY · h:mm AM" labels, which `Date.parse` can't read —
 *  `stampTime` already knows how, so hand the range an ISO date instead. */
function inRange(range: DateRangeState, stamp: string | null): boolean {
  if (!stamp) return false;
  const t = stampTime(stamp);
  if (!t) return false;
  return dateRangeIncludes(range, new Date(t).toISOString());
}

/** Parse the "Mon DD, YYYY, h:mm AM" stamp to a sortable epoch (older saved
 *  stamps used " · " before the time). */
function stampTime(s: string | null): number {
  if (!s) return 0;
  const t = new Date(s.replace(" · ", ", ")).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function durationMinutes(a: Attempt): number {
  if (!a.completedAt || !a.startedAt) return -1;
  return Math.round((stampTime(a.completedAt) - stampTime(a.startedAt)) / 60000);
}

type ColMeta = {
  key: SortKey;
  label: string;
  className: string;
  width: number;
  sortable?: boolean;
  /** Click-to-copy cell (CopyCells.tsx) — the Email/Phone opt-in Exam Reviews
   *  and both Who Paid tables already carry. */
  copyable?: boolean;
  /** Tooltip text for the cell — the one place a rejection reason is shown. */
  tip?: (a: Attempt) => string | undefined;
  render: (a: Attempt) => React.ReactNode;
};

/* Every empty data cell reads as an em dash, the app's standing empty-cell
   convention (see ReviewHandsOnPage). Here that is the In Progress row: an
   attempt still running has no Completed stamp, no Duration and no Grade.
   CopyCells treats "—" as no value, so a dashed cell stays inert instead of
   copying a dash. */
function orDash(node: React.ReactNode): React.ReactNode {
  return node === null || node === undefined || node === "" ? "—" : node;
}

/* Status is the shared "Table Pills" set (Figma 652:925 — `.co-status-pill`,
   the same pills Manage Companies and Manage IDs use): a 10% wash behind the
   colour at full strength. Green reads as cleared, red as thrown out, yellow as
   still running, and Failed takes the neutral #737373 pill — a finished attempt
   that simply didn't make the mark is not an alarm. The two undecided states
   split the greys and the warm tone between them: In Review is yellow (someone
   still has to look at it), In Progress the lighter #a8a8a8 secondary (nothing
   to look at yet). The Rejected pill keeps the cell's rejection-reason
   tooltip. Marked Complete is green too — it counts as complete — and its
   hover names the admin who marked it and when. */
const STATUS_TONE: Record<AttemptStatus, string> = {
  "In Progress": "secondary",
  Passed: "green",
  Failed: "grey",
  "In Review": "yellow",
  Rejected: "red",
  "Marked Complete": "green",
};

/* Plain-text columns otherwise, per the table convention. */
const COLS: ColMeta[] = [
  { key: "name", label: "Name", className: "col-name", width: 190, render: (a) => a.name },
  { key: "email", label: "Email", className: "att-col-email", width: 220, sortable: false, copyable: true, render: (a) => a.email },
  { key: "phone", label: "Phone Number", className: "att-col-phone", width: 170, sortable: false, copyable: true, render: (a) => a.phone },
  { key: "quizName", label: "Quiz Name", className: "att-col-quiz", width: 230, render: (a) => attemptQuizName(a) },
  { key: "attemptNumber", label: "Attempt", className: "att-col-attempt", width: 110, render: (a) => orDash(a.attemptNumber === null ? "" : `#${a.attemptNumber}`) },
  {
    /* `col-status` is what re-enables the pill chrome past the table's
       strip-all-spans rule — see the `.co-status-pill` block in index.css. */
    key: "status", label: "Status", className: "col-status att-col-status", width: 160,
    tip: (a) => a.rejectionReason ?? markedCompleteTip(a),
    render: (a) => (
      <span className={`co-status-pill co-status-pill--${STATUS_TONE[a.status]}`}>{a.status}</span>
    ),
  },
  { key: "startedAt", label: "Started", className: "att-col-date", width: 200, render: (a) => orDash(a.startedAt) },
  { key: "completedAt", label: "Completed", className: "att-col-date", width: 200, render: (a) => orDash(a.completedAt) },
  /* Only a reviewed Quiz's decided attempts have one — every other row dashes
     (see `attemptReviewedOn`), which is most of them on an ordinary Quiz. */
  { key: "reviewedAt", label: "Reviewed On", className: "att-col-date", width: 200, render: (a) => orDash(attemptReviewedOn(a)) },
  { key: "duration", label: "Duration", className: "att-col-duration", width: 110, render: (a) => orDash(attemptDuration(a)) },
  /* Sized to the header, not the data: a grade is at most "100%". The mini
     progress bar this cell used to draw was inert anyway — the plain-text
     column convention flattens any span inside a data cell. */
  {
    key: "grade", label: "Grade", className: "att-col-grade", width: 90,
    render: (a) => orDash(a.grade === null ? "" : `${a.grade}%`),
  },
];

/* Natural table width — the actions cell included — so the table scrolls
   horizontally rather than crushing columns on a narrow page. */
const TABLE_MIN = COLS.reduce((s, c) => s + c.width, 0) + 40;

type Filters = {
  quizzes: string[];
  certifications: string[];
  statuses: AttemptStatus[];
  /* Attempt is a checklist of the numbers present in the data; the two dates
     are ranges, null until one is picked (All Time stores as null). */
  attemptNumbers: string[];
  startedRange: DateRangeState | null;
  completedRange: DateRangeState | null;
};

export function AttemptsPage({
  taskId,
  onBack,
  initialNameFilter,
  extraAttempts,
  initialStatusFilter,
}: {
  /** The Quiz selected on the Tasks page — pre-fills the Quiz filter, and is
   *  the Quiz Additional Attempts grants on. Keyed by id, so a renamed Quiz
   *  keeps its attempts. */
  taskId: string;
  /** Omit when opened as a standalone tab (e.g. from Manage Completions) — the
   *  Tasks crumb then stops being a link. */
  onBack?: () => void;
  /** Pre-fills the search box — used to land on a single employee's attempts. */
  initialNameFilter?: string;
  /** Real attempt rows for the pre-filled employee/quiz — shown ahead of the mock seed data. */
  extraAttempts?: Attempt[];
  /** Pre-fills the Status filter — used to land straight on rejected attempts. */
  initialStatusFilter?: AttemptStatus;
}) {
  const t = useDsText();
  const [toast, toastNode] = useToast();
  /* The one attempts store Who Paid reads too, so a delete here shows there.
     A deep link's own rows (built from Manage User Progress data) ride on
     top; deleting one of those only drops it from this page. */
  const store = useAttemptStore();
  const library = useLiveTasks();
  const [droppedExtra, setDroppedExtra] = useState<ReadonlySet<string>>(() => new Set());
  /* Quizzes an admin marked complete on Manage Completions (shared across
     tabs), so a mark — or its undoing — shows here without a reload. */
  const completions = useCompletions();
  const marked = useMemo(() => markedCompleteAttempts(completions), [completions]);
  const list = useMemo(
    () => [...(extraAttempts ?? []).filter((a) => !droppedExtra.has(a.id)), ...marked, ...store.attempts],
    [extraAttempts, droppedExtra, marked, store.attempts],
  );
  const quizName = taskById(taskId)?.name ?? extraAttempts?.[0]?.quizName ?? "";
  /* Additional Attempts only mean something on a FREE Quiz with a LIMITED
     number of attempts: an unlimited Quiz has nothing to add to, and a paid
     Quiz's extra attempts are granted from Who Paid (Grant Additional
     Attempts). `maxAttempts` left unset is the wizard's default, 3. */
  const quiz = library.find((t) => t.id === taskId) ?? taskById(taskId);
  const canGrantHere = !!quiz && !isPaid(quiz) && quiz.maxAttempts !== null;
  const [granting, setGranting] = useState(false);
  /* Kept for the session, per Quiz (spec review 2026-10-09: every list
     restores). A deep link to one learner or one status starts fresh. */
  const ls = `attempts:${taskId}`;
  const fresh = !!initialNameFilter || !!initialStatusFilter || !!extraAttempts?.length;
  const [filters, setFilters] = useListState<Filters>(`${ls}:filters`, {
    quizzes: [quizName],
    certifications: [],
    statuses: initialStatusFilter ? [initialStatusFilter] : [],
    attemptNumbers: [],
    startedRange: null,
    completedRange: null,
  }, fresh);
  // Commit-on-Enter, like every other page on this bar: `search` is what the
  // table filters on, never the half-typed draft inside the component.
  const [search, setSearch] = useListState(`${ls}:search`, initialNameFilter ?? "", fresh);
  /* Newest attempt first — an admin opens this page to see what just came in,
     and Started is the one stamp EVERY row has (an In Progress attempt has no
     completion to sort by, so sorting on that buried them all at one end). */
  const [sort, setSort] = useListState<{ key: SortKey; dir: SortDir }>(`${ls}:sort`, {
    key: "startedAt",
    dir: "desc",
  }, fresh);
  const [page, setPage] = useListState(`${ls}:page`, 1, fresh);
  const [menu, setMenu] = useState<{ attempt: Attempt; rect: DOMRect } | null>(null);
  // The attempt awaiting the delete confirm, if any.
  const [deleting, setDeleting] = useState<Attempt | null>(null);
  /* Deleting an attempt on a PAID Quiz hands the purchase back (see
     `deleteAttempt` in data/attempts.ts), and the confirm says so. Rows the
     page was handed by a deep link aren't in the store, so they hold none. */
  const deletingTask = deleting ? library.find((t) => t.id === deleting.taskId) ?? taskById(deleting.taskId) : undefined;
  const deletingPaid =
    !!deleting &&
    !!deleting.userId &&
    !!deletingTask &&
    isPaid(deletingTask) &&
    !extraAttempts?.some((x) => x.id === deleting.id);

  /* The attempt screen is out of scope here: an admin opening an attempt will
     land on the very page the learner saw, so there is nothing separate to
     build. Until that page is wired up, View Attempt opens the new tab it
     eventually will — carrying the note instead of a half-built viewer, so the
     entry point already behaves like the real one (a tab of its own, this page
     left exactly as it was) rather than a modal alert that blocks it. */
  function viewAttempt() {
    openAttemptPlaceholder();
  }

  /* The Task this page was opened from may be outside the mock attempt set, so
     union it (and its certifications) into the filter options — otherwise the
     applied pill offers no way back to its own value. */
  const quizOptions = useMemo(
    () =>
      [...new Set([quizName, ...library.filter((t) => t.type === "Quiz").map((t) => t.name)])]
        .filter(Boolean)
        .sort(),
    [quizName, library],
  );
  /* Complete sources (spec review 2026-10-09), not the values the rows in
     view hold: every attempt number on record (whichever Quiz is picked) and
     every Certification. A pick with no rows shows the no-matches state. */
  const attemptOptions = useMemo(
    () =>
      [...new Set(list.flatMap((a) => (a.attemptNumber === null ? [] : [a.attemptNumber])))]
        .sort((a, b) => a - b)
        .map((n) => `#${n}`),
    [list],
  );
  const certOptions = useCertificationOptions();

  const scopes: SearchScope[] = [
    {
      token: "Quiz",
      options: quizOptions,
      applied: filters.quizzes,
      onAppliedChange: (v) => setFilters((f) => ({ ...f, quizzes: v })),
      optionsLabel: "Quizzes",
      example: "Quiz: EPA 608 Type I Final Exam",
      hint: "Filter by Quiz",
    },
    {
      token: "Certification",
      options: certOptions,
      applied: filters.certifications,
      onAppliedChange: (v) => setFilters((f) => ({ ...f, certifications: v })),
      optionsLabel: "Certifications",
      example: "Certification: EPA 608 Universal",
      hint: "Filter by Certification",
    },
  ];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Digits only — and only when the query HAS digits: every phone number
    // "includes" the empty string, so a name query would match every row.
    const qDigits = q.replace(/\D/g, "");
    return list.filter((a) => {
      if (filters.quizzes.length && !filters.quizzes.includes(attemptQuizName(a))) return false;
      if (filters.statuses.length && !filters.statuses.includes(a.status)) return false;
      if (filters.certifications.length) {
        const certs = attemptCertifications(a.taskId);
        if (!filters.certifications.some((c) => certs.includes(c))) return false;
      }
      if (filters.attemptNumbers.length && !filters.attemptNumbers.includes(`#${a.attemptNumber}`))
        return false;
      if (filters.startedRange && !isAllTimeRange(filters.startedRange) && !inRange(filters.startedRange, a.startedAt)) return false;
      /* A running attempt has no completion, so a Completion Date range
         excludes it rather than treating "no date" as a match. */
      if (filters.completedRange && !isAllTimeRange(filters.completedRange) && !inRange(filters.completedRange, a.completedAt)) return false;
      if (q && !(
        a.name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        (!!qDigits && a.phone.replace(/\D/g, "").includes(qDigits)) ||
        attemptQuizName(a).toLowerCase().includes(q)
      )) return false;
      return true;
    });
  }, [list, filters, search]);

  const sorted = useMemo(() => {
    const arr = [...filtered].sort((a, b) => {
      switch (sort.key) {
        case "name": return a.name.localeCompare(b.name);
        case "email": return a.email.localeCompare(b.email);
        case "phone": return a.phone.localeCompare(b.phone);
        case "quizName": return attemptQuizName(a).localeCompare(attemptQuizName(b));
        case "attemptNumber": return (a.attemptNumber ?? 0) - (b.attemptNumber ?? 0);
        case "status": return a.status.localeCompare(b.status);
        /* A Marked Complete row has no start, so it sorts by when it was
           marked rather than sinking to one end of the default sort. */
        case "startedAt": return stampTime(a.startedAt ?? a.completedAt) - stampTime(b.startedAt ?? b.completedAt);
        case "completedAt": return stampTime(a.completedAt) - stampTime(b.completedAt);
        case "reviewedAt": return stampTime(attemptReviewedOn(a)) - stampTime(attemptReviewedOn(b));
        case "duration": return durationMinutes(a) - durationMinutes(b);
        case "grade": return (a.grade ?? -1) - (b.grade ?? -1);
      }
    });
    return sort.dir === "desc" ? arr.reverse() : arr;
  }, [filtered, sort]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  useResetPageOnChange(setPage, [filters, search, sort]);
  const visiblePage = Math.min(page, totalPages);
  const start = (visiblePage - 1) * PAGE_SIZE;
  const paged = sorted.slice(start, start + PAGE_SIZE);

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" },
    );
  }

  function deleteAttempt(a: Attempt) {
    if (extraAttempts?.some((x) => x.id === a.id)) {
      setDroppedExtra((prev) => new Set(prev).add(a.id));
    } else {
      deleteStoredAttempt(a);
    }
    setDeleting(null);
    toast("Attempt Deleted");
  }

  /* Additional Attempts: the same two-stage flow as Who Paid's — pick users,
     then how many — on the Quiz this page opened on. */
  function grantAdditional(picked: User[], count: number) {
    grantAttempts(taskId, picked.map((u) => u.id), count, todayIso(), CURRENT_ADMIN);
    setGranting(false);
    toast("Additional Attempts Granted");
  }

  /* The Filter bar's fields: the old pills, then what sat under More Filters.
     A date field reads an unset (null) range as All Time and stores All Time
     back as null, so "no range" still matches rows without that stamp. */
  const set = <K extends keyof Filters>(key: K) => (next: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: next }));
  const dateField = (key: "startedRange" | "completedRange", label: string, tip: string): FilterField => ({
    key,
    kind: "date",
    label,
    tip,
    value: filters[key] ?? allTimeDateRange(),
    onChange: (v) => set(key)(isAllTimeRange(v) ? null : v),
  });
  const filterFields: FilterField[] = [
    { key: "quizzes", label: "Quiz Name", tip: FILTER_TIPS.quizAttempts.quiz, groups: [{ items: quizOptions }], value: filters.quizzes, onChange: set("quizzes") },
    { key: "certifications", label: "Certification", tip: FILTER_TIPS.quizAttempts.certification, groups: [{ items: certOptions }], value: filters.certifications, onChange: set("certifications") },
    {
      key: "statuses",
      label: "Status",
      tip: FILTER_TIPS.quizAttempts.status,
      groups: [{ items: [...ATTEMPT_STATUSES] }],
      value: filters.statuses,
      onChange: (v) => set("statuses")(v as AttemptStatus[]),
    },
    { key: "attemptNumbers", label: "Attempt #", tip: FILTER_TIPS.quizAttempts.attempt, groups: [{ items: attemptOptions }], value: filters.attemptNumbers, onChange: set("attemptNumbers") },
    dateField("startedRange", "Start Date", FILTER_TIPS.quizAttempts.started),
    dateField("completedRange", "Completion Date", FILTER_TIPS.quizAttempts.completed),
  ];

  function clearFilters() {
    setFilters({
      quizzes: [],
      certifications: [],
      statuses: [],
      attemptNumbers: [],
      startedRange: null,
      completedRange: null,
    });
  }

  return (
    <div className="main">
      <div className="workspace">
        <div className="tasks">
          {/* Reached from a Task's "View Attempts" action, so the Tasks crumb
              is the way back. Opened as a standalone tab there is nowhere to
              go back to, and the trail never names the page itself (Figma
              1356:1828), so there is no crumb row at all. */}
          {onBack && (
            <nav className="rvc-crumbs" aria-label="Breadcrumb">
              <button className="rvc-crumb" onClick={onBack} title={t("Back to Tasks")}>
                Tasks
              </button>
            </nav>
          )}
          <header className="tasks-header">
            <div className="rvc-pagehead">
              <h1 className="tasks-title">{t("Quiz Attempts")}</h1>
            </div>
            {canGrantHere && (
              <div className="tasks-header-actions">
                <button className="new-task" onClick={() => setGranting(true)}>
                  <AddIcon />
                  {t("Additional Attempts")}
                </button>
              </div>
            )}
          </header>

          <div className="tasks-row">
            <div className="tasks-content">
              <div className="toolbar">
                {/* The shared page search — same component (and suggested-filter
                    panel) as Users and Who Paid; its scopes feed the Quiz Name and
                    Certification fields, as Company: feeds the Users company field. */}
                <EntitySearch
                  scopes={scopes}
                  placeholder={t("Search Users by Name, Email, or Phone...")}
                  query={search}
                  onCommit={setSearch}
                />
                <FilterButton fields={filterFields} />
              </div>

              <AppliedFilters fields={filterFields} onClearAll={clearFilters} />

              {/* Same split head/body table as the Hands-On review queue: one
                  scroll container, a sticky header table, and the row-end
                  chevron that swaps for the labelled action bar on hover. */}
              <div className="table-xscroll" style={{ "--table-min": `${TABLE_MIN}px` } as React.CSSProperties}>
                <table className="table table-head">
                  <ColGroup />
                  <thead>
                    <tr>
                      {COLS.map((c) => (
                        <SortableHeader
                          key={c.key}
                          col={c.key}
                          label={c.label}
                          className={c.className}
                          sort={sort}
                          toggle={toggleSort}
                          sortable={c.sortable}
                        />
                      ))}
                      <th className="col-actions" />
                    </tr>
                  </thead>
                </table>

                <div className="tasks-scroll">
                  <table className="table table-body">
                    <ColGroup />
                    <tbody>
                      {paged.map((a) => (
                        <AttemptRow
                          key={a.id}
                          attempt={a}
                          onView={viewAttempt}
                          onOpenMenu={(rect) => setMenu({ attempt: a, rect })}
                          menuOpen={menu?.attempt.id === a.id}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
                {paged.length === 0 && <TableEmpty />}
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
      </div>

      {menu && (
        <AttemptActionsMenu
          rect={menu.rect}
          onClose={() => setMenu(null)}
          onView={viewAttempt}
          onDelete={() => setDeleting(menu.attempt)}
        />
      )}

      {granting && (
        <GrantAttemptsModal
          quizName={quizName}
          candidates={allUsers}
          attemptsOf={(userId) => attemptsTaken(store, taskId, userId)}
          onGrant={grantAdditional}
          onClose={() => setGranting(false)}
        />
      )}

      {deleting && (
        <PrmModal
          title={t("Delete Attempt")}
          confirmLabel={t("Delete Attempt")}
          danger
          doubleConfirm={
            deletingPaid ? (
              <>
                {deleting.name}'s attempt #{deleting.attemptNumber}, with its answers and grade,
                will be permanently deleted and their cooldown reset. They keep the purchase and
                can re-attempt without paying. This can't be undone.
              </>
            ) : (
              <>
                {deleting.name}'s attempt #{deleting.attemptNumber}, with its answers and grade,
                will be permanently deleted and their cooldown reset. This can't be undone.
              </>
            )
          }
          onCancel={() => setDeleting(null)}
          onConfirm={() => deleteAttempt(deleting)}
        >
          {/* Body copy is children, not `description` — the shell's own
              convention for a confirm (Figma 483:588). */}
          <p className="prm-content">
            {deleting.name}'s attempt #{deleting.attemptNumber} on “{attemptQuizName(deleting)}”
            is removed, along with its answers and grade, and their cooldown resets so they
            can start the next attempt straight away. Any later attempts move up a number.
            This can't be undone.
          </p>
          {/* A paid Quiz keeps the purchase: the Who Paid row stays and goes
              back to Not Started, so the attempt can be retaken for free. */}
          {deletingPaid && (
            <p className="prm-content">
              {t("The attempt was paid for, so the purchase stays: its Who Paid row returns to Not Started and they can re-attempt without paying again.")}
            </p>
          )}
        </PrmModal>
      )}

      {toastNode}
    </div>
  );
}

/* View Attempt opens the learner-facing attempt page in its own tab — a
   placeholder page until it is specced (Figma list item 86; App.tsx
   `?viewAttempt=`). */
function openAttemptPlaceholder() {
  window.open(`${window.location.origin}${window.location.pathname}?viewAttempt=1`, "_blank", "noopener");
}

function ColGroup() {
  return (
    <TableCols data={COLS.map((c) => c.width)} trail={[40]} />
  );
}

function AttemptRow({
  attempt: a,
  onView,
  onOpenMenu,
  menuOpen,
}: {
  attempt: Attempt;
  onView: () => void;
  onOpenMenu: (rect: DOMRect) => void;
  /** This row's 3-dot menu is open — hold the hover treatment. */
  menuOpen: boolean;
}) {
  const t = useDsText();
  const cells = COLS.map((c) => (
    <td key={c.key} className={c.className} data-tip={c.tip?.(a)} data-copyable={c.copyable ? "" : undefined}>
      {c.render(a)}
    </td>
  ));
  /* A Marked Complete row is no attempt — nothing to view or delete, so it
     has no row actions and doesn't open on click. Undoing the mark is Manage
     Completions' job. */
  if (!isTakenAttempt(a)) {
    return (
      <tr className="is-static">
        {cells}
        <td className="col-actions" />
      </tr>
    );
  }
  return (
    <tr className={menuOpen ? "menu-open" : ""} onClick={onView}>
      {cells}
      {/* Row-end affordance: a centred kebab at rest, swapped on row hover for
          the two-cell bar of Figma 781:1490 — "View Attempt ↗" then the kebab.
          The bar's kebab is its LAST cell, and `.row-action-bar` is anchored so
          that cell's glyph lands on the actions-cell centre — i.e. exactly on
          the resting kebab, so the swap doesn't move the glyph. It also puts
          the shared `.menu-open :last-child` outline on the right cell. Per
          782:1647 only the hovered cell turns orange. */}
      <td className="col-actions">
        <button
          className="row-action-btn lone-dots"
          aria-label="More"
          onClick={(e) => { e.stopPropagation(); onOpenMenu(e.currentTarget.getBoundingClientRect()); }}
        >
          <RowKebabIcon />
        </button>
        <div className="row-action-bar">
          <button
            className="row-action-btn row-action-btn--label"
            onClick={(e) => { e.stopPropagation(); onView(); }}
          >
            {t("View Attempt")}
            <RowExternalLinkIcon />
          </button>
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

/* ────────── Three-dot row actions menu (Figma 782:1656) ────────── */

function AttemptActionsMenu({
  rect,
  onClose,
  onView,
  onDelete,
}: {
  rect: DOMRect;
  onClose: () => void;
  onView: () => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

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

  return (
    <div
      ref={ref}
      className="u-menu"
      style={{
        top: pos ? pos.top : rect.bottom + menuGap(),
        right: window.innerWidth - rect.right,
        visibility: pos ? "visible" : "hidden",
      }}
    >
      {/* Two items and no head block — 782:1656 is just the actions. */}
      <button
        className="u-menu-item"
        onClick={(e) => { e.stopPropagation(); onView(); onClose(); }}
      >
        <span className="u-menu-item-icon"><RowExternalLinkIcon /></span>
        View Attempt
      </button>
      {/* Any attempt can be deleted — running, passed or failed. */}
      <button
        className="u-menu-item u-menu-item--danger"
        onClick={(e) => { e.stopPropagation(); onDelete(); onClose(); }}
      >
        <span className="u-menu-item-icon"><RowDeleteIcon /></span>
        Delete Attempt
      </button>
    </div>
  );
}

function SortableHeader({
  col,
  label,
  className,
  sort,
  toggle,
  sortable = true,
}: {
  col: SortKey;
  label: string;
  className: string;
  sort: { key: SortKey; dir: SortDir };
  toggle: (k: SortKey) => void;
  sortable?: boolean;
}) {
  const t = useDsText();
  if (!sortable) {
    return (
      <th className={`${className} no-sort`}>
        <span className="th-content">{t(label)}</span>
      </th>
    );
  }
  const active = sort.key === col;
  return (
    <th className={className} onClick={() => toggle(col)}>
      <span className="th-content">
        {t(label)}
        <SortIcon active={active} dir={active ? sort.dir : undefined} />
      </span>
    </th>
  );
}
