import { SUBSCRIPTION_FILTER_OPTIONS } from "../data/users";
import { FILTER_TIPS } from "../data/filterTips";
import { useMemo } from "react";
import { Dropdown } from "./Dropdown";
import { ColumnsBody } from "./Filters";
import type { FilterField } from "./FilterBar";
import { EditColumnsIcon } from "./icons";
import { useLiveCompanies } from "../data/companies";

/* ── Columns: every profile field is an optional column. Name is fixed. ── */
export type UserColumnKey =
  | "email"
  | "phone"
  | "userType"
  | "company"
  | "role"
  | "subscription"
  | "language"
  | "goal"
  | "attribution"
  | "zipCode"
  | "industryPreference"
  | "lastAccess"
  | "dashboardLastAccess"
  | "joinedOn";

export type UserColumnState = Record<UserColumnKey, boolean>;

export const USER_FIXED_COLUMNS: { label: string }[] = [{ label: "Name" }];

export const USER_OPTIONAL_COLUMNS: { key: UserColumnKey; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "userType", label: "User Type" },
  { key: "company", label: "Company" },
  { key: "role", label: "Role" },
  { key: "subscription", label: "Subscription" },
  { key: "language", label: "Language" },
  { key: "goal", label: "Goal" },
  { key: "attribution", label: "Attribution" },
  { key: "zipCode", label: "Zip Code" },
  { key: "industryPreference", label: "Industry Preference" },
  { key: "lastAccess", label: "App Last Access" },
  { key: "dashboardLastAccess", label: "Dashboard Last Access" },
  { key: "joinedOn", label: "Joined SkillCat" },
];

/* ── Filters ── */
export type UserFilterState = {
  types: string[];
  subscriptions: string[];
  companies: string[];
  roles: string[];
  goals: string[];
  industries: string[];
};

/** Role, Goal and Industry Preference — the old "More Filters" menu. Pages that
 *  don't show the backing column pass a narrower list — a filter with no
 *  column behind it has nothing to reveal. */
export type UserMoreFilterKey = "roles" | "goals" | "industries";
const MORE_ALL: UserMoreFilterKey[] = ["roles", "goals", "industries"];

export const USER_TYPES = ["B2C", "B2B"];
/* "None" is the Starter row — no subscription, a dash in the column
   (users.SUBSCRIPTION_FILTER_OPTIONS). */
export const SUBSCRIPTIONS = SUBSCRIPTION_FILTER_OPTIONS;
export const ROLES = ["Self-Learner", "Employee", "Manager", "Admin"];
export const GOALS = ["Looking for First Trades Job", "Exploring Careers in the Skilled Trades", "Focussed on Advancing Career", "Other"];
export const INDUSTRIES = ["HVAC", "Electrical", "Plumbing", "Solar", "Refrigeration", "Appliance Repair"];

/** The Users filters as Filter bar fields, in the Filter menu's order:
 *  `leading` fields (Who Paid's Quiz / Certification Name), User Type,
 *  Subscription, Company, `extra` page fields, then whichever of Role / Goal /
 *  Industry Preference the page offers (`more` — the old More Filters menu;
 *  a filter with no column behind it has nothing to reveal). */
export function useUsersFilterFields(
  filters: UserFilterState,
  setFilters: (update: (prev: UserFilterState) => UserFilterState) => void,
  {
    leading = [],
    extra = [],
    more = MORE_ALL,
  }: { leading?: FilterField[]; extra?: FilterField[]; more?: UserMoreFilterKey[] } = {},
): FilterField[] {
  // Every company — the seed ones and any created this session.
  const live = useLiveCompanies();
  const companyNames = useMemo(() => live.map((c) => c.name), [live]);
  const field = (
    key: keyof UserFilterState,
    label: string,
    items: string[],
    tip: string,
    searchable?: boolean,
  ): FilterField => ({
    key,
    label,
    tip,
    groups: [{ items }],
    value: filters[key],
    onChange: (next: string[]) => setFilters((prev) => ({ ...prev, [key]: next })),
    searchable,
  });
  const moreFields: Record<UserMoreFilterKey, FilterField> = {
    roles: field("roles", "Role", [...ROLES], FILTER_TIPS.users.role),
    goals: field("goals", "Goal", [...GOALS], FILTER_TIPS.users.goal),
    industries: field("industries", "Industry Preference", [...INDUSTRIES], FILTER_TIPS.users.industry),
  };
  return [
    ...leading,
    field("types", "User Type", USER_TYPES, FILTER_TIPS.users.type),
    field("subscriptions", "Subscription", [...SUBSCRIPTIONS], FILTER_TIPS.users.subscription),
    field("companies", "Company", companyNames, FILTER_TIPS.users.company, true),
    ...extra,
    // Fixed order, whatever order the page lists them in.
    ...MORE_ALL.filter((k) => more.includes(k)).map((k) => moreFields[k]),
  ];
}

export function UsersEditColumns<T extends Record<string, boolean>>({
  columns,
  setColumns,
  fixed = USER_FIXED_COLUMNS,
  optional = USER_OPTIONAL_COLUMNS as { key: string; label: string }[],
  order,
  onOrderChange,
}: {
  columns: T;
  setColumns: (c: T) => void;
  /** Override the column definitions to reuse this control on other tables. */
  fixed?: { label: string }[];
  optional?: { key: string; label: string }[];
  /** Pass both to enable drag-to-reorder. */
  order?: string[];
  onOrderChange?: (next: string[]) => void;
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
          onApply={(c) => setColumns(c as T)}
          fixed={fixed}
          optional={optional}
          order={order}
          onOrderChange={onOrderChange as ((n: string[]) => void) | undefined}
        />
      )}
    </Dropdown>
  );
}
