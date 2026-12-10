import { useMemo } from "react";
import { FILTER_TIPS } from "../data/filterTips";
import {
  useCreatedByField,
  tagFields,
} from "./Filters";
import type { FilterField } from "./FilterBar";
import { industryTagLabels, industryTagOptions, useLiveIndustries } from "../data/industries";
import { matchesTagGroups } from "../data/filters";
import {
  CAREER_STAGES,
  CERT_TYPES,
  CERT_VISIBILITIES,
  CERT_ARCHIVED_OPTIONS,
  archivedLabel,
  NO_CAREER_STAGE,
  NO_TYPE,
  type CertColumn,
  type Certification,
} from "../data/certifications";

export type CertFilterState = {
  industries: string[];
  careerStages: string[];
  types: string[];
  creators: string[];
  // Everything below lives under "More Filters".
  visibilities: string[];
  /** "Archived" / "Not Archived" — its own filter, since an archived
   *  Certification is still Visible or Hidden. Optional so a list state
   *  restored from before it existed still reads. */
  archived?: string[];
  tags: string[];
  /** "Incomplete" / "Complete": whether the Certification still has
   *  post-creation setup steps (Industries, Content Links, Award, Feedback
   *  Form) left. The landing banner's "Show All N" applies Incomplete. The
   *  status itself is derived in App.tsx, so `certMatches` leaves this one to
   *  the page (`setupMatches`). */
  setup: string[];
};

export const SETUP_FILTER_OPTIONS = ["Incomplete", "Complete"] as const;

/** The Setup filter's half of `certMatches`, given whether the Certification
 *  has Setup status at all (`eligible`) and still counts as pending (steps
 *  left, not marked done). One without Setup status matches neither option. */
export function setupMatches(
  status: { eligible: boolean; pending: boolean },
  selected: string[],
): boolean {
  if (selected.length === 0) return true;
  if (!status.eligible) return false;
  return selected.includes(status.pending ? "Incomplete" : "Complete");
}

export type CertColumnState = Record<CertColumn, boolean>;

/* An Industry option is a top-level Industry or an "Industry › Sub-Industry"
   label, and matches only Certifications carrying exactly that tag — tagging
   a Sub-Industry does not tag its parent (the backend tagging model). */
function matchesIndustry(cert: Certification, selected: string[]): boolean {
  const labels = industryTagLabels(cert.industries);
  return selected.some((opt) => labels.includes(opt));
}

/** Whether a Certification passes the search query and every filter — the one
 *  rule behind the Certifications table and any picker that reuses its search
 *  bar and filter row (Create Spotlight's Find a Deep Link). */
export function certMatches(c: Certification, query: string, filters: CertFilterState): boolean {
  const q = query.trim().toLowerCase();
  if (q && !(
    c.id.toLowerCase().includes(q) ||
    c.name.toLowerCase().includes(q) ||
    industryTagLabels(c.industries).some((l) => l.toLowerCase().includes(q))
  )) return false;
  if (filters.industries.length && !matchesIndustry(c, filters.industries)) return false;
  if (filters.careerStages.length) {
    const match = c.careerStage
      ? filters.careerStages.includes(c.careerStage)
      : filters.careerStages.includes(NO_CAREER_STAGE);
    if (!match) return false;
  }
  if (filters.types.length) {
    const match = c.type ? filters.types.includes(c.type) : filters.types.includes(NO_TYPE);
    if (!match) return false;
  }
  if (filters.creators.length && !filters.creators.includes(c.createdBy)) return false;
  if (filters.visibilities.length && !filters.visibilities.includes(c.visibility ?? "Visible")) return false;
  const archived = filters.archived ?? [];
  if (archived.length && !archived.includes(archivedLabel(c))) return false;
  /* Each tag group (Audience, Partnership, Trade) is its own filter: a
     record must match one picked tag in EVERY group that has a pick. */
  if (!matchesTagGroups(c.tags, filters.tags)) return false;
  return true;
}

type SetCertFilters = (update: (prev: CertFilterState) => CertFilterState) => void;

type ListKey = "industries" | "careerStages" | "types" | "creators" | "visibilities" | "archived" | "setup";

/** Every Certification filter, in the Filter menu's order. `omit` drops the
 *  ones a picker doesn't offer (most have no Setup). */
export function useCertFilterFields(
  filters: CertFilterState,
  setFilters: SetCertFilters,
  omit: string[] = [],
): FilterField[] {
  const inds = useLiveIndustries();
  const creators = useCreatedByField(filters.creators, (next) =>
    setFilters((prev) => ({ ...prev, creators: next })),
  );
  const industryItems = useMemo(() => industryTagOptions(inds).map((o) => o.label), [inds]);
  const list = (key: ListKey, label: string, items: string[], tip?: string): FilterField => ({
    key,
    label,
    tip,
    groups: [{ items }],
    value: filters[key] ?? [],
    onChange: (next: string[]) => setFilters((prev) => ({ ...prev, [key]: next })),
  });
  const fields: FilterField[] = [
    list("industries", "Industries", industryItems, FILTER_TIPS.certifications.industry),
    list("careerStages", "Career Stage", [...CAREER_STAGES, NO_CAREER_STAGE], FILTER_TIPS.certifications.careerStage),
    list("types", "Type", [...CERT_TYPES, NO_TYPE], FILTER_TIPS.certifications.type),
    creators,
    list("visibilities", "Visibility", [...CERT_VISIBILITIES], FILTER_TIPS.certifications.visibility),
    list("archived", "Archived", [...CERT_ARCHIVED_OPTIONS], FILTER_TIPS.certifications.archived),
    ...tagFields(filters.tags, (update) => setFilters((prev) => ({ ...prev, tags: update(prev.tags) }))),
    list("setup", "Setup", [...SETUP_FILTER_OPTIONS], FILTER_TIPS.certifications.setup),
  ];
  return fields.filter((f) => !omit.includes(f.key));
}

export const NO_CERT_FILTERS: CertFilterState = {
  industries: [],
  careerStages: [],
  types: [],
  creators: [],
  visibilities: [],
  archived: [],
  tags: [],
  setup: [],
};
