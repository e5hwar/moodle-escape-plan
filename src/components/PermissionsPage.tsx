import { useDsText } from "../designSystem";
import { FILTER_TIPS } from "../data/filterTips";
import { useEffect, useMemo, useState } from "react";
import {
  ADMIN_ROLES,
  SEED_ADMINS,
  roleOf,
  roleSinceTime,
  todayLabel,
  type AdminAccount,
  type RoleKey,
} from "../data/adminRoles";
import { useUsers } from "../data/users";
import { PrmModal } from "./PrmModal";
import { MultiSelect, RadioCard } from "./NewCompanyWizard";
import { RowMenu } from "./RowMenu";
import { TableCols } from "./TableCols";
import { TableEmpty } from "./TableEmpty";
import { SearchTrailing } from "./SearchPanelParts";
import { AppliedFilters, FilterButton, type FilterField } from "./FilterBar";
import { RowActions, SortableHeader, type SortDir } from "./AwardTableParts";
import { useToast } from "./useToast";
import { useCreateShortcut } from "../hooks/useCreateShortcut";
import { useListState, useResetPageOnChange } from "../hooks/useListState";
import { PageNextIcon, PagePrevIcon, RowDeleteIcon, RowEditIcon, SearchIcon } from "./icons";

/* Product Config › Permissions — giving SkillCat Admins their role.

   Frontend Spec Appendix A (Google Doc, 2026-12-18): every SkillCat Admin has
   ONE role, and roles are fixed in V1 — this tab only assigns them.

   The tab is a list page like Tasks or Scholarships: search + Role filter, the
   shared table, pagination. Add Admins (header CTA, C) is ONE drawer — a
   searchable multi-select dropdown over every user in the system, then the
   role radio cards (user, 2026-12-18: no full-screen table picker). Edit / Change Role opens the same radio
   cards in a drawer. Each card's subtext says what the role is for; there is
   no separate role guide (user, 2026-12-18). */

const PAGE_SIZE = 50;
/* Admin Name · Email · Role · Role Since, then the actions column. */
const COL_WIDTHS = [220, 300, 180, 140];
const ACTIONS_WIDTH = 88;
const TABLE_MIN = COL_WIDTHS.reduce((a, b) => a + b, 0) + ACTIONS_WIDTH;

export function PermissionsSection({
  adding,
  onAddingChange,
}: {
  /** Add Admins is the page header's CTA, so the page owns whether it's open. */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const t = useDsText();
  // Kept for the session, like every list (useListState).
  const [admins, setAdmins] = useListState<AdminAccount[]>("permissions:admins", SEED_ADMINS);
  const [query, setQuery] = useListState("permissions:query", "");
  const [roleFilter, setRoleFilter] = useListState<string[]>("permissions:roles", []);
  const [sort, setSort] = useListState<{ key: string; dir: SortDir }>("permissions:sort", { key: "name", dir: "asc" });
  const [page, setPage] = useListState("permissions:page", 1);
  const [menu, setMenu] = useState<{ rect: DOMRect; admin: AdminAccount } | null>(null);
  const [changing, setChanging] = useState<AdminAccount | null>(null);
  const [removing, setRemoving] = useState<AdminAccount | null>(null);
  const [toast, toastNode] = useToast();
  useResetPageOnChange(setPage, [query, roleFilter, sort]);

  const overlay = adding || !!menu || !!changing || !!removing;
  useCreateShortcut(() => onAddingChange(true), !overlay);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return admins.filter((a) => {
      if (q && !a.name.toLowerCase().includes(q) && !a.email.toLowerCase().includes(q)) return false;
      if (roleFilter.length && !roleFilter.includes(roleOf(a.role).name)) return false;
      return true;
    });
  }, [admins, query, roleFilter]);

  const sorted = useMemo(() => {
    const arr = [...filtered].sort((a, b) => compare(a, b, sort.key));
    return sort.dir === "desc" ? arr.reverse() : arr;
  }, [filtered, sort]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const visiblePage = Math.min(page, totalPages);
  const start = (visiblePage - 1) * PAGE_SIZE;
  const paged = sorted.slice(start, start + PAGE_SIZE);
  const toggleSort = (key: string) =>
    setSort((p) => (p.key === key ? { key, dir: p.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  const filterFields: FilterField[] = [
    {
      key: "role",
      label: "Role",
      tip: FILTER_TIPS.userPicker.role,
      groups: [{ items: ADMIN_ROLES.map((r) => r.name) }],
      value: roleFilter,
      onChange: setRoleFilter,
    },
  ];

  return (
    <div className="pc-table-body pm-body">
      <div className="tasks-content">
      <div className="toolbar">
        <div className="search-wrap">
          <span className="search-icon">
            <SearchIcon />
          </span>
          <input
            className="search-input"
            placeholder={t("Search Admins by Name or Email...")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <SearchTrailing active={!!query} onClear={() => setQuery("")} />
        </div>
        <FilterButton fields={filterFields} />
      </div>

      <AppliedFilters fields={filterFields} onClearAll={() => setRoleFilter([])} />

      <div className="table-xscroll" style={{ "--table-min": `${TABLE_MIN}px` } as React.CSSProperties}>
        <div className="tasks-scroll">
          <table className="table pm-table">
            <TableCols data={COL_WIDTHS} trail={[ACTIONS_WIDTH]} />
            <thead>
              <tr>
                <SortableHeader col="name" label={t("Admin Name")} className="col-name" sort={sort} toggle={toggleSort} />
                <SortableHeader col="email" label="Email" sort={sort} toggle={toggleSort} />
                <SortableHeader col="role" label="Role" sort={sort} toggle={toggleSort} />
                <SortableHeader col="roleSince" label={t("Role Since")} sort={sort} toggle={toggleSort} />
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {paged.map((a) => (
                <tr key={a.id} className={menu?.admin.id === a.id ? "menu-open" : ""}>
                  <td className="col-name">
                    {a.name}
                    {a.isYou && " (You)"}
                  </td>
                  <td>{a.email}</td>
                  <td>{roleOf(a.role).name}</td>
                  <td>{a.roleSince}</td>
                  <RowActions
                    editTitle={t("Change Role")}
                    onEdit={() => setChanging(a)}
                    onMenu={(rect) => setMenu({ rect, admin: a })}
                  />
                </tr>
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
          <button className="page-btn" disabled={visiblePage === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            <PagePrevIcon />
          </button>
          <button className="page-btn" disabled={visiblePage === totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
            <PageNextIcon />
          </button>
        </div>
      </div>
      </div>

      {menu && (
        <RowMenu
          rect={menu.rect}
          onClose={() => setMenu(null)}
          items={[
            { label: "Change Role", icon: <RowEditIcon />, onPick: () => setChanging(menu.admin) },
            { label: "Remove Access", icon: <RowDeleteIcon />, danger: true, onPick: () => setRemoving(menu.admin) },
          ]}
        />
      )}

      {adding && (
        <AddAdminsModal
          admins={admins}
          onCancel={() => onAddingChange(false)}
          onConfirm={(added) => {
            setAdmins((prev) => [...prev, ...added]);
            onAddingChange(false);
            toast(added.length === 1 ? "Admin Added" : `${added.length} Admins Added`);
          }}
        />
      )}

      {changing && (
        <ChangeRoleDrawer
          admin={changing}
          onCancel={() => setChanging(null)}
          onConfirm={(role) => {
            setAdmins((prev) =>
              prev.map((a) => (a.id === changing.id ? { ...a, role, roleSince: todayLabel() } : a)),
            );
            setChanging(null);
            toast("Role Changed");
          }}
        />
      )}

      {removing && (
        <PrmModal
          title={t("Remove Access?")}
          confirmLabel="Remove Access"
          danger
          doubleConfirm={
            removing.isYou ? (
              <>
                You'll be signed out of the Admin straight away and lose your current role,{" "}
                {roleOf(removing.role).name}.
              </>
            ) : (
              <>
                <strong>{removing.name}</strong> will be signed out of the Admin and lose the{" "}
                {roleOf(removing.role).name} role.
              </>
            )
          }
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            setAdmins((prev) => prev.filter((a) => a.id !== removing.id));
            setRemoving(null);
            toast("Access Removed");
          }}
        >
          <div className="prm-content">
            {/* Your own row: the prototype leaves the page as it is (no real sign-out). */}
            <p className="sk-modal-text">
              {removing.isYou ? (
                <>
                  You'll be signed out of the Admin straight away and lose your current role,{" "}
                  {roleOf(removing.role).name}. Another Admin will need to add you again.
                </>
              ) : (
                <>
                  <strong>{removing.name}</strong> will lose the {roleOf(removing.role).name} role and can no
                  longer open the Admin. You can add them again later.
                </>
              )}
            </p>
          </div>
        </PrmModal>
      )}
      {toastNode}
    </div>
  );
}

/** The nine roles as radio cards, each with what the role is for. */
function RoleRadios({
  value,
  current,
  onChange,
}: {
  value: RoleKey | null;
  current?: RoleKey;
  onChange: (role: RoleKey) => void;
}) {
  return (
    <div className="radio-card-group pm-radio-list">
      {ADMIN_ROLES.map((r) => (
        <RadioCard
          key={r.key}
          selected={value === r.key}
          onSelect={() => onChange(r.key)}
          title={r.key === current ? `${r.name} (Current)` : r.name}
          desc={r.desc}
        />
      ))}
    </div>
  );
}

/* Add Admins — one drawer: the users (a searchable multi-select dropdown over
   every user in the system) and the role they get. A user who is already an
   Admin is listed but locked, their role as the row's detail. */
function AddAdminsModal({
  admins,
  onCancel,
  onConfirm,
}: {
  admins: AdminAccount[];
  onCancel: () => void;
  onConfirm: (added: AdminAccount[]) => void;
}) {
  const t = useDsText();
  const users = useUsers();
  const [picked, setPicked] = useState<string[]>([]);
  const [role, setRole] = useState<RoleKey | null>(null);
  useEscape(onCancel);

  /* Dropdown labels must be unique: a name shared by two users carries the
     email too. */
  const { options, idOf, locked } = useMemo(() => {
    const count = new Map<string, number>();
    for (const u of users) count.set(u.name, (count.get(u.name) ?? 0) + 1);
    const adminById = new Map(admins.map((a) => [a.id, a]));
    const idOf = new Map<string, string>();
    const locked: Record<string, { detail: string }> = {};
    const options = [...users]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((u) => {
        const label = (count.get(u.name) ?? 0) > 1 && u.email ? `${u.name} (${u.email})` : u.name;
        idOf.set(label, u.id);
        const a = adminById.get(u.id);
        if (a) locked[label] = { detail: `Already ${roleOf(a.role).name}` };
        return label;
      });
    return { options, idOf, locked };
  }, [users, admins]);

  const blocked = picked.length === 0 ? "Select at least one user" : !role ? "Choose a role" : undefined;
  return (
    <PrmModal
      drawer
      title={t("Add Admins")}
      description="They can open the Admin straight away."
      confirmLabel="Add Admins"
      confirmDisabled={!!blocked}
      confirmTip={blocked}
      onCancel={onCancel}
      onConfirm={() => {
        if (!role) return;
        const since = todayLabel();
        onConfirm(
          picked
            .map((label) => users.find((u) => u.id === idOf.get(label)))
            .filter((u): u is NonNullable<typeof u> => !!u)
            .map((u) => ({ id: u.id, name: u.name, email: u.email, role, roleSince: since })),
        );
      }}
    >
      <div className="prm-field">
        <span className="prm-label">
          {t("Users")}
          <span className="req">*</span>
        </span>
        <MultiSelect
          options={options}
          value={picked}
          onChange={setPicked}
          locked={locked}
          placeholder={t("Select Users")}
          searchPlaceholder={t("Search Users...")}
          popupMenu
        />
      </div>
      <div className="prm-field">
        <span className="prm-label">
          {t("Role")}
          <span className="req">*</span>
        </span>
        <RoleRadios value={role} onChange={setRole} />
      </div>
    </PrmModal>
  );
}

function ChangeRoleDrawer({
  admin,
  onCancel,
  onConfirm,
}: {
  admin: AdminAccount;
  onCancel: () => void;
  onConfirm: (role: RoleKey) => void;
}) {
  const t = useDsText();
  const [role, setRole] = useState<RoleKey>(admin.role);
  useEscape(onCancel);
  const unchanged = role === admin.role;
  return (
    <PrmModal
      drawer
      title={t("Change Role")}
      description={admin.isYou ? "You get the new role straight away." : `${admin.name} gets the new role straight away.`}
      confirmLabel="Change Role"
      confirmDisabled={unchanged}
      confirmTip={unchanged ? "Choose a different role" : undefined}
      onCancel={onCancel}
      onConfirm={() => onConfirm(role)}
    >
      <RoleRadios value={role} current={admin.role} onChange={setRole} />
    </PrmModal>
  );
}

function compare(a: AdminAccount, b: AdminAccount, key: string): number {
  switch (key) {
    case "email":
      return a.email.localeCompare(b.email);
    case "role":
      return roleOf(a.role).name.localeCompare(roleOf(b.role).name) || a.name.localeCompare(b.name);
    case "roleSince":
      return roleSinceTime(a) - roleSinceTime(b);
    default:
      return a.name.localeCompare(b.name);
  }
}

/* PrmModal leaves Escape to its owner. */
function useEscape(fn: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && fn();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fn]);
}
