import { useDsText } from "../designSystem";
import { useEffect, useMemo, useState } from "react";
import { SUBSCRIPTION_FILTER_OPTIONS, subscriptionFilterLabel, subscriptionText, type User } from "../data/users";
import { PrmModal } from "./PrmModal";
import { TableCols } from "./TableCols";
import { MultiSelectTags } from "./MultiSelectTags";
import { Dropdown } from "./Dropdown";
import { Stepper } from "./Stepper";
import { PillTrigger, SectionedMultiSelect, summarize } from "./Filters";
import { FILTER_TIPS } from "../data/filterTips";
import { EntitySearch, type SearchScope } from "./UsersSearch";
import { TableEmpty } from "./TableEmpty";
import {
  CheckIcon,
  CheckboxDashIcon,
  DropdownCaretIcon,
  SortIcon,
  PagePrevIcon,
  PageNextIcon,
} from "./icons";

/* Grant Additional Attempts — the comp flow on Who Paid and Quiz Attempts.
 *
 * The page's button opens the PICKER first — picking who to comp is the first
 * thing the admin does — and Continue lands on the FORM (a plain PrmModal laid
 * out like Create Scholarship: a `.prm-stack` of label / control / subtext
 * rows). The form's first field is the shared dropdown field holding those
 * users as tags; clicking it opens the picker again, pre-ticked, exactly as
 * the Skill wizard's "Awarding Tasks" field re-opens Select Tasks.
 *
 * Cancel on the picker means two different things by design: on the FIRST pass
 * nothing has been set up yet, so it closes the whole flow; once the form has
 * been reached it just goes back to it, selection untouched.
 *
 * The picker itself is the shared table picker (Figma 682:2321, the `.stm-*`
 * chrome Select Tasks / Select Users / Select Questions all run on): search,
 * filter pills, table, pagination inside PrmModal's `pickFull` shell. It is
 * uncapped — one grant can comp any number of users — so it carries a
 * select-all in the header and counts what's ticked in the pagination row.
 *
 * Its search bar is the page-level one, not a plain input: the same
 * `EntitySearch` combobox the Users page uses, ⌘K badge, `Company:` suggested
 * filter and commit-on-Enter included. That is why the picker filters on a
 * COMMITTED query and why Escape inside the bar reverts the bar rather than
 * closing the modal (App.tsx scopes ⌘K to the topmost open modal for the same
 * reason).
 *
 * Selection is staged the way the other pickers stage theirs — the picker owns
 * its own `picked` and only hands it back on Continue; the form owns the users
 * from then on, and nothing reaches the page until Grant Attempts. */

const PAGE_SIZE = 50;

/** The most free attempts one grant can hand a single user. */
const MAX_GRANT = 10;

/** Named tags the Users field shows before it collapses the rest into "+N".
 *  Two, not the Skill wizard's three: the field is 470px inside the modal and
 *  a third name pushed the "+N" past the caret, where the field clips it. */
const USER_TYPES = ["B2C", "B2B"];
/* Every status the Users page and Who Paid filter on (`subscriptionFilterLabel`),
   so a Company Plan or Cancelled user can be found here too. */
const SUBSCRIPTIONS = SUBSCRIPTION_FILTER_OPTIONS;
const ROLES = ["Self-Learner", "Employee", "Manager", "Admin"];

type SortKey =
  | "name"
  | "email"
  | "phone"
  | "company"
  | "role"
  | "subscription"
  | "attempts";
type SortDir = "asc" | "desc";

/** "1 Attempt" / "3 Attempts" — the Attempts filter's option labels. */
function attemptsLabel(n: number) {
  return `${n} ${n === 1 ? "Attempt" : "Attempts"}`;
}

function companyOf(u: User) {
  return u.userType === "B2B" && u.companyName ? u.companyName : "";
}

export function GrantAttemptsModal({
  quizName,
  candidates,
  attemptsOf,
  onGrant,
  onClose,
}: {
  /** The Quiz being comped — every grant lands on this one Quiz. */
  quizName: string;
  candidates: User[];
  /** Attempts the user already has on this Quiz, paid or comped. */
  attemptsOf: (userId: string) => number;
  onGrant: (users: User[], count: number) => void;
  onClose: () => void;
}) {
  const t = useDsText();
  const [picked, setPicked] = useState<string[]>([]);
  // The flow opens ON the picker; the form appears behind it after Continue.
  const [picking, setPicking] = useState(true);
  const [reachedForm, setReachedForm] = useState(false);
  const [count, setCount] = useState("1");

  // PrmModal has no key handling of its own, so the owner closes on Escape.
  // While the picker is up it owns the key — this is the modal underneath.
  useEffect(() => {
    if (picking) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, picking]);

  const chosen = useMemo(() => {
    const byId = new Map(candidates.map((u) => [u.id, u] as const));
    return picked.map((id) => byId.get(id)).filter((u): u is User => !!u);
  }, [candidates, picked]);

  const n = parseInt(count, 10);
  const clamped = Number.isFinite(n) ? Math.min(MAX_GRANT, Math.max(1, n)) : 0;
  const valid = chosen.length > 0 && clamped > 0;

  return (
    <>
      {reachedForm && (
      <PrmModal
        drawer
        title={t("Grant Additional Attempts")}
        description={`Give extra attempts on “${quizName}”. The users you pick get them at no charge, logged as an admin grant.`}
        confirmLabel={t("Grant Attempts")}
        confirmDisabled={!valid}
        onCancel={onClose}
        onConfirm={() => valid && onGrant(chosen, clamped)}
      >
        <div className="prm-stack">
          <div className="prm-field">
            <span className="prm-label">
              Users<span className="prm-req">*</span>
            </span>
            {/* The shared dropdown field. It never opens a menu — the empty
                space (and the caret) opens the picker, the same contract the
                Skill wizard's Awarding Tasks field has with Select Tasks. */}
            <div className="multiselect">
              <div className="multiselect-field" onClick={() => setPicking(true)}>
                {chosen.length === 0 ? (
                  <span className="multiselect-placeholder">{t("Select Users")}</span>
                ) : (
                  <MultiSelectTags
                    tags={chosen.map((u) => ({
                      key: u.id,
                      label: u.name,
                      onRemove: () => setPicked((p) => p.filter((x) => x !== u.id)),
                    }))}
                  />
                )}
                <span className="field-chevron">
                  <DropdownCaretIcon />
                </span>
              </div>
            </div>
            <p className="form-help">
              {chosen.length === 0
                ? "Pick one or more users to comp."
                : `${chosen.length} ${chosen.length === 1 ? "user" : "users"} selected.`}{" "}
              Every one of them receives the same grant.
            </p>
          </div>

          <div className="prm-field">
            <span className="prm-label">
              Additional Attempts per User<span className="prm-req">*</span>
            </span>
            <Stepper
              value={count}
              onChange={setCount}
              min={1}
              max={MAX_GRANT}
              ariaLabel="Additional attempts per user"
            />
            <p className="form-help">
              Up to {MAX_GRANT} per grant. Each attempt is added on top of the
              ones the user already has and starts in <em>Not Started</em>.
            </p>
          </div>
        </div>
      </PrmModal>
      )}

      {picking && (
        <SelectGrantUsersModal
          description={`Choose who gets additional attempts on “${quizName}”. You can grant to as many users as you like in one go.`}
          candidates={candidates}
          attemptsOf={attemptsOf}
          value={picked}
          onCancel={() => (reachedForm ? setPicking(false) : onClose())}
          onConfirm={(ids) => {
            setPicked(ids);
            setReachedForm(true);
            setPicking(false);
          }}
        />
      )}
    </>
  );
}

/* ─────────── The picker (Figma 682:2321, `.stm-*` chrome) ───────────
   Shared by both Who Paid pages' comp flows: Grant Free Attempts here (many
   users, with each one's Attempts on the Quiz) and the Certification's Grant
   Access (one user, no Attempts column). */

export function SelectGrantUsersModal({
  title = "Select Users",
  description,
  candidates,
  attemptsOf,
  single,
  value,
  onCancel,
  onConfirm,
}: {
  title?: string;
  description: string;
  candidates: User[];
  /** Attempts the user already has — shown as the last column when given. */
  attemptsOf?: (userId: string) => number;
  /** One user at a time: a tick replaces the last one and there's no
   *  select-all. */
  single?: boolean;
  /** Users already on the field — the picker opens pre-ticked. */
  value: string[];
  onCancel: () => void;
  onConfirm: (ids: string[]) => void;
}) {
  const t = useDsText();
  const [committedQuery, setCommittedQuery] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [subs, setSubs] = useState<string[]>([]);
  const [companies, setCompanies] = useState<string[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [attempts, setAttempts] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>(value);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({
    key: "name",
    dir: "asc",
  });

  // Escape closes the picker, except inside the search bar, where it is the
  // bar's own "abandon this edit" and must not take the modal with it.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if ((e.target as Element | null)?.closest?.(".usearch")) return;
      onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  /* Company names + how many candidates each has — the pill's options and the
     search bar's `Company:` scope share both. */
  const companyOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const u of candidates) {
      const c = companyOf(u);
      if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return { names: [...counts.keys()].sort(), counts };
  }, [candidates]);
  const allCompanies = companyOptions.names;

  /* Attempts options are the counts the candidates actually have on this
     Quiz, low to high ("0 Attempts" first) — so "everyone who has used both
     attempts" is one tick. Only when the picker knows attempts at all. */
  const attemptOptions = useMemo(() => {
    if (!attemptsOf) return [];
    const counts = new Set(candidates.map((u) => attemptsOf(u.id)));
    return [...counts].sort((a, b) => a - b).map(attemptsLabel);
  }, [candidates, attemptsOf]);

  /* One scope, exactly as on the Users page: picking a company in the bar is a
     pending draft until Enter, which moves it into the Company pill below. */
  const scopes: SearchScope[] = [
    {
      token: "Company",
      options: companyOptions.names,
      applied: companies,
      onAppliedChange: (v) => {
        setCompanies(v);
        setPage(1);
      },
      optionsLabel: "Companies",
      example: "Company: Acme Inc.",
      hint: "Filter by Company",
    },
  ];

  const filtered = useMemo(() => {
    const q = committedQuery.trim().toLowerCase();
    return candidates.filter((u) => {
      if (
        q &&
        !(
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.phone.toLowerCase().includes(q) ||
          u.id.toLowerCase().includes(q)
        )
      )
        return false;
      if (types.length && !types.includes(u.userType)) return false;
      if (subs.length && !subs.includes(subscriptionFilterLabel(u))) return false;
      if (roles.length && !roles.includes(u.role)) return false;
      if (companies.length && !companies.includes(companyOf(u))) return false;
      if (
        attemptsOf &&
        attempts.length &&
        !attempts.includes(attemptsLabel(attemptsOf(u.id)))
      )
        return false;
      return true;
    });
  }, [candidates, committedQuery, types, subs, roles, companies, attempts, attemptsOf]);

  const sorted = useMemo(() => {
    const arr = [...filtered].sort((a, b) => {
      switch (sort.key) {
        case "name":
          return a.name.localeCompare(b.name);
        case "email":
          return a.email.localeCompare(b.email);
        case "phone":
          return a.phone.localeCompare(b.phone);
        case "company":
          return companyOf(a).localeCompare(companyOf(b));
        case "role":
          return a.role.localeCompare(b.role);
        case "subscription":
          return a.subscriptionStatus.localeCompare(b.subscriptionStatus);
        case "attempts":
          return attemptsOf ? attemptsOf(a.id) - attemptsOf(b.id) : 0;
      }
    });
    return sort.dir === "desc" ? arr.reverse() : arr;
  }, [filtered, sort, attemptsOf]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const visiblePage = Math.min(page, totalPages);
  const start = (visiblePage - 1) * PAGE_SIZE;
  const rows = sorted.slice(start, start + PAGE_SIZE);

  /* Select-all covers everything the search and filters currently match, not
     just the visible page — filtering down to a company and ticking the header
     is the fast path this modal exists for. */
  const pickedSet = new Set(picked);
  const matchCount = sorted.filter((u) => pickedSet.has(u.id)).length;
  const allOn = sorted.length > 0 && matchCount === sorted.length;
  const someOn = matchCount > 0 && !allOn;

  function toggleAll() {
    const ids = new Set(sorted.map((u) => u.id));
    setPicked((p) =>
      allOn
        ? p.filter((id) => !ids.has(id))
        : [...p, ...sorted.filter((u) => !p.includes(u.id)).map((u) => u.id)],
    );
  }

  function toggle(id: string) {
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : single ? [id] : [...p, id],
    );
  }

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" },
    );
  }

  /** Any filter change can shrink the list under the current page. */
  function resetPage<T>(set: (v: T) => void) {
    return (v: T) => {
      set(v);
      setPage(1);
    };
  }

  return (
    <PrmModal
      drawer
      title={title}
      description={description}
      confirmLabel="Continue"
      confirmDisabled={picked.length === 0}
      pickFull
      onCancel={onCancel}
      onConfirm={() => onConfirm(picked)}
    >
      <div className="stm">
        <div className="stm-toolbar">
          <EntitySearch
            scopes={scopes}
            placeholder={t("Search Users by Name, Email, or Phone...")}
            query={committedQuery}
            onCommit={(q) => {
              setCommittedQuery(q);
              setPage(1);
            }}
          />

          <div className="filters stm-filters">
            <Dropdown
              width={200}
              trigger={({ open, toggle: tg }) => (
                <PillTrigger
                  label={t("User Type")}
                  tip={FILTER_TIPS.userPicker.type}
                  value={summarize(types, USER_TYPES)}
                  open={open}
                  toggle={tg}
                  onClear={() => resetPage(setTypes)([])}
                />
              )}
            >
              {({ close }) => (
                <SectionedMultiSelect
                  sections={[{ items: USER_TYPES }]}
                  value={types}
                  onApply={(v) => {
                    resetPage(setTypes)(v);
                    close();
                  }}
                />
              )}
            </Dropdown>

            <Dropdown
              width={220}
              trigger={({ open, toggle: tg }) => (
                <PillTrigger
                  label="Subscription"
                  tip={FILTER_TIPS.userPicker.subscription}
                  value={summarize(subs, SUBSCRIPTIONS)}
                  open={open}
                  toggle={tg}
                  onClear={() => resetPage(setSubs)([])}
                />
              )}
            >
              {({ close }) => (
                <SectionedMultiSelect
                  sections={[{ items: SUBSCRIPTIONS }]}
                  value={subs}
                  onApply={(v) => {
                    resetPage(setSubs)(v);
                    close();
                  }}
                />
              )}
            </Dropdown>

            <Dropdown
              width={220}
              trigger={({ open, toggle: tg }) => (
                <PillTrigger
                  label="Role"
                  tip={FILTER_TIPS.userPicker.role}
                  value={summarize(roles, ROLES)}
                  open={open}
                  toggle={tg}
                  onClear={() => resetPage(setRoles)([])}
                />
              )}
            >
              {({ close }) => (
                <SectionedMultiSelect
                  sections={[{ items: ROLES }]}
                  value={roles}
                  onApply={(v) => {
                    resetPage(setRoles)(v);
                    close();
                  }}
                />
              )}
            </Dropdown>

            <Dropdown
              width={260}
              trigger={({ open, toggle: tg }) => (
                <PillTrigger
                  label="Company"
                  tip={FILTER_TIPS.userPicker.company}
                  value={summarize(companies, allCompanies)}
                  open={open}
                  toggle={tg}
                  onClear={() => resetPage(setCompanies)([])}
                />
              )}
            >
              {({ close }) => (
                <SectionedMultiSelect
                  sections={[{ items: allCompanies }]}
                  value={companies}
                  onApply={(v) => {
                    resetPage(setCompanies)(v);
                    close();
                  }}
                />
              )}
            </Dropdown>

            {attemptsOf && (
              <Dropdown
                width={200}
                trigger={({ open, toggle: tg }) => (
                  <PillTrigger
                    label="Attempts"
                    tip={FILTER_TIPS.userPicker.attempts}
                    value={summarize(attempts, attemptOptions)}
                    open={open}
                    toggle={tg}
                    onClear={() => resetPage(setAttempts)([])}
                  />
                )}
              >
                {({ close }) => (
                  <SectionedMultiSelect
                    sections={[{ items: attemptOptions }]}
                    value={attempts}
                    onApply={(v) => {
                      resetPage(setAttempts)(v);
                      close();
                    }}
                  />
                )}
              </Dropdown>
            )}
          </div>
        </div>

        <div className="stm-table-wrap">
          {/* Column-width floor, per the shared table convention — below it the
              table scrolls sideways instead of crushing the cells. */}
          <div
            className="table-xscroll"
            style={{ "--table-min": `${tableMin(!!attemptsOf)}px` } as React.CSSProperties}
          >
            <table className="table table-head stm-table gam-table">
              <ColGroup attempts={!!attemptsOf} />
              <thead>
                <tr>
                  <th className="stm-col-check no-sort">
                    {/* Unlike the capped pickers this one HAS a select-all —
                        it covers every row the filters currently match. A
                        single-pick grant has none. */}
                    {!single && (
                    <button
                      className={`checkbox ${allOn ? "checked" : someOn ? "partial" : ""}`}
                      aria-label={allOn ? "Deselect all" : "Select all"}
                      aria-pressed={allOn}
                      disabled={sorted.length === 0}
                      onClick={toggleAll}
                    >
                      {allOn ? <CheckIcon /> : someOn ? <CheckboxDashIcon /> : null}
                    </button>
                    )}
                  </th>
                  <Th col="name" label={t("User Name")} cls="gam-col-name" sort={sort} toggle={toggleSort} />
                  <Th col="email" label="Email" cls="gam-col-email" sort={sort} toggle={toggleSort} />
                  <Th col="phone" label={t("Phone Number")} cls="gam-col-phone" sort={sort} toggle={toggleSort} />
                  <Th col="company" label="Company" cls="gam-col-company" sort={sort} toggle={toggleSort} />
                  <Th col="role" label="Role" cls="gam-col-role" sort={sort} toggle={toggleSort} />
                  <Th col="subscription" label="Subscription" cls="gam-col-plan" sort={sort} toggle={toggleSort} />
                  {attemptsOf && (
                    <Th col="attempts" label="Attempts" cls="gam-col-attempts" sort={sort} toggle={toggleSort} />
                  )}
                </tr>
              </thead>
            </table>

            <div className="tasks-scroll">
              <table className="table table-body stm-table gam-table">
                <ColGroup attempts={!!attemptsOf} />
                <tbody>
                  {rows.map((u) => {
                    const on = pickedSet.has(u.id);
                    return (
                      <tr
                        key={u.id}
                        className={on ? "selected" : ""}
                        onClick={() => toggle(u.id)}
                      >
                        <td className="stm-col-check">
                          {/* A <button>, not a <span> — the shared table reset
                              strips chrome from span/div in data cells, which
                              would leave a bare tick with no box. */}
                          <button
                            className={`checkbox ${on ? "checked" : ""}`}
                            aria-label={on ? "Deselect" : "Select"}
                            aria-pressed={on}
                            tabIndex={-1}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggle(u.id);
                            }}
                          >
                            {on && <CheckIcon />}
                          </button>
                        </td>
                        {/* `col-name` carries the #FFFFFF emphasis and is one
                            of the classes the app-wide "mute every non-Name
                            cell" rule excludes — a local colour would lose to
                            it on specificity. */}
                        <td className="gam-col-name col-name">{u.name}</td>
                        <td className="gam-col-email">{u.email || "—"}</td>
                        <td className="gam-col-phone">{u.phone || "—"}</td>
                        <td className="gam-col-company">{companyOf(u) || "—"}</td>
                        <td className="gam-col-role">{u.role}</td>
                        <td className="gam-col-plan">{subscriptionText(u)}</td>
                        {attemptsOf && <td className="gam-col-attempts">{attemptsOf(u.id)}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rows.length === 0 && <TableEmpty />}
          </div>

          <div className="pagination stm-pagination">
            <span className="stm-picked">{picked.length} Selected</span>
            <span>
              Showing {sorted.length === 0 ? 0 : start + 1} -{" "}
              {Math.min(start + PAGE_SIZE, sorted.length)} of {sorted.length}
            </span>
            <div className="pagination-controls">
              <button
                className="page-btn"
                disabled={visiblePage === 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
              >
                <PagePrevIcon />
              </button>
              <button
                className="page-btn"
                disabled={visiblePage === totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
              >
                <PageNextIcon />
              </button>
            </div>
          </div>
        </div>
      </div>
    </PrmModal>
  );
}

/* The shared width rule (`TableCols`): content-sized base widths — name,
   email, phone, company, role, subscription, attempts — the same user columns as
   Select Users; slack shared in proportion, the check gutter fixed. */
const CHECK_W = 44;
const COL_WIDTHS = [160, 304, 156, 216, 120, 224];
const ATTEMPTS_W = 112;
const colWidths = (attempts: boolean) => (attempts ? [...COL_WIDTHS, ATTEMPTS_W] : COL_WIDTHS);
const tableMin = (attempts: boolean) =>
  CHECK_W + colWidths(attempts).reduce((n, w) => n + w, 0);

function ColGroup({ attempts }: { attempts: boolean }) {
  return <TableCols lead={[CHECK_W]} data={colWidths(attempts)} />;
}

function Th({
  col,
  label,
  cls,
  sort,
  toggle,
}: {
  col: SortKey;
  label: string;
  cls: string;
  sort: { key: SortKey; dir: SortDir };
  toggle: (k: SortKey) => void;
}) {
  const t = useDsText();
  const active = sort.key === col;
  return (
    <th className={cls} onClick={() => toggle(col)}>
      <span className="th-content">
        {t(label)}
        <SortIcon active={active} dir={active ? sort.dir : undefined} />
      </span>
    </th>
  );
}
