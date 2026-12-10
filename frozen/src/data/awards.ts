import { certifications, seedDaysAgo, type Certification } from "./certifications";
import { buildData, liveCells, progress } from "./certLookup";
import { completionsStore } from "./completions";

// ─────────────────────────────────────────────────────────────────────────────
// Awards (spec §12)
//
// An Award is earned when a user completes the linked Certification. Each Award
// has shared metadata (Merit Tier + the per-user QR / Unique Number minted on
// issuance) and up to two visual appearances — a Card and/or a Certificate.
//
// The Card is ONE fixed SkillCat design for every Award (2026-12-03): the
// app animates it in Rive, which can fill in text but not swap layouts, so an
// Award only says whether it has the Card. The Certificate is rendered from an
// Award Design Template — a reusable visual (background image + positioned
// dynamic fields). One template can back many Awards; editing it updates every
// Award that uses it.
//
// This prototype models the admin data only. The dynamic-field positioning
// editor and the public verification page are out of scope here.
// ─────────────────────────────────────────────────────────────────────────────

export type MeritTier = "Bronze" | "Silver" | "Gold" | "Platinum";
export type AwardStatus = "Active" | "Archived";

export type AwardDesignTemplate = {
  id: string;
  /** Internal name — admins only. */
  name: string;
  /** Stand-in for the uploaded background image filename. */
  background: string;
  /** CSS gradient used to render the thumbnail in this prototype. */
  swatch: string;
  createdBy: string;
  dateCreated: string;
  dateModified: string;
  /** The uploaded background (an object URL in this prototype). Seeds have
   *  none and draw `swatch` in its place. */
  backgroundUrl?: string;
  /** Where the Certificate's fields sit on the background. Seeds fall back to
   *  `defaultCertFields()`. */
  fields?: CertField[];
};

/* ─── Certificate Template Builder ───────────────────────────────────────────
 * The five things an admin can place on a Certificate background (user,
 * 2026-12-07: only these, under these names). Each can be
 * placed once. Position is the field's centre as a fraction of the background
 * (0–1), so a layout survives a replaced image of another size; `size` is in
 * px at a 1000px-wide Certificate (the QR Code's is its side). */
export type CertFieldKey = "name" | "certificate" | "earnedDate" | "awardNumber" | "qrCode";

export type CertField = {
  key: CertFieldKey;
  x: number;
  y: number;
  /** Text: one of `CERT_SIZES`. QR Code: its side, dragged within `CERT_QR_SIZE`. */
  size: number;
  /** One of `CERT_WEIGHTS`. The QR Code ignores it. */
  weight: CertWeight;
  italic: boolean;
  underline: boolean;
  /** "#RRGGBB" */
  color: string;
  /** One of `CERT_FONTS`. The QR Code ignores it. */
  font: string;
  /** Date of Completion only: how the date prints. Unset = "long". */
  dateFormat?: CertDateFormat;
};

/** The fonts a text field can use: the design system's two (user,
 *  2026-12-07 — only Fira Sans and IBM Plex Mono). */
export const CERT_FONTS = ["Fira Sans", "IBM Plex Mono"] as const;

/** The weights both fonts share (Fira Sans also has ExtraBold and Black;
 *  IBM Plex Mono stops at Bold), so a font switch never loses the weight. */
export const CERT_WEIGHTS = [
  { value: 100, label: "Thin" },
  { value: 200, label: "ExtraLight" },
  { value: 300, label: "Light" },
  { value: 400, label: "Regular" },
  { value: 500, label: "Medium" },
  { value: 600, label: "SemiBold" },
  { value: 700, label: "Bold" },
] as const;
export type CertWeight = (typeof CERT_WEIGHTS)[number]["value"];

/** The Size dropdown's options, px at a 1000px-wide Certificate. */
export const CERT_SIZES = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 56, 64, 72, 96] as const;
/** The QR Code is resized by dragging its corners (user, 2026-12-07), its
 *  side kept within these bounds, same units. */
export const CERT_QR_SIZE = { min: 48, max: 240 } as const;

/** The fixed colours of the field colour picker: every SkillCat colour at
 *  100% opacity (Figma SkillCat-UI 18192:36, plus the Course mode accents),
 *  one per hex — 16 neutrals, then the colours. Any other colour is typed as
 *  a hex code. */
export const CERT_COLORS: string[] = [
  "#000000", "#0D0D0D", "#1B1B1B", "#1D1D1D", "#222222", "#2E2E2E", "#363535", "#404040",
  "#484848", "#737373", "#7A7A7A", "#8A8A8A", "#A8A8A8", "#D9D9D9", "#FCFCFC", "#FFFFFF",
  "#8A3114", "#F05523", "#F8754B", "#FF1F17", "#FF1F31", "#29B673", "#14B867", "#FFC524",
  "#9D88FF", "#6944FF", "#1E90FF",
];

/** Date of Completion's formats (engineering, 2026-12-08). Each option is
 *  labelled by how the sample date prints in it; the first, long, is the
 *  default (2026-12-08). */
export const CERT_DATE_FORMATS = [
  { value: "long", label: "December 7, 2026" },
  { value: "short", label: "Dec 7, 2026" },
  { value: "numeric", label: "12/07/2026" },
  { value: "iso", label: "2026-12-07" },
] as const;
export type CertDateFormat = (typeof CERT_DATE_FORMATS)[number]["value"];

/** The text a field shows on the canvas: its sample, with the Date of
 *  Completion printed in its chosen format. */
export const certFieldText = (f: Pick<CertField, "key" | "dateFormat">) =>
  f.key === "earnedDate"
    ? CERT_DATE_FORMATS.find((d) => d.value === (f.dateFormat ?? "long"))!.label
    : certFieldMeta(f.key).sample;

export const CERT_FIELDS: { key: CertFieldKey; label: string; sample: string; size: number }[] = [
  { key: "name", label: "User’s Name", sample: "Jordan Rivera", size: 48 },
  { key: "certificate", label: "Certification Name", sample: "EPA 608 Universal", size: 28 },
  { key: "earnedDate", label: "Date of Completion", sample: "Dec 7, 2026", size: 16 },
  { key: "awardNumber", label: "Award Number", sample: "SC-AWD-004218", size: 14 },
  { key: "qrCode", label: "QR Code", sample: "", size: 96 },
];

export const certFieldMeta = (key: CertFieldKey) => CERT_FIELDS.find((f) => f.key === key)!;

/** A new field: centred, at its default size, plain. */
export function newCertField(key: CertFieldKey, color = "#1B1B1B"): CertField {
  return {
    key,
    x: 0.5,
    y: 0.5,
    size: certFieldMeta(key).size,
    weight: 400,
    italic: false,
    underline: false,
    color,
    font: CERT_FONTS[0],
  };
}

/** The layout a seed template opens with: light text on its dark swatch. */
export function defaultCertFields(): CertField[] {
  const f = (key: CertFieldKey, x: number, y: number, extra: Partial<CertField> = {}): CertField => ({
    ...newCertField(key, "#F5F0E6"),
    x,
    y,
    ...extra,
  });
  return [
    f("name", 0.5, 0.42, { weight: 700 }),
    f("certificate", 0.5, 0.56),
    f("earnedDate", 0.25, 0.8),
    f("awardNumber", 0.5, 0.8),
    f("qrCode", 0.82, 0.78),
  ];
}

/** PRD-637: the Card is No Card, Standard or EPA. Every Card is the same fixed
 *  Rive design, which fills in text but can't swap layouts; EPA only fills in
 *  three more values, and an empty value hides its label. */
export type CardKind = "None" | "Standard" | "EPA";

export const CARD_LABEL: Record<CardKind, string> = {
  None: "No Card",
  Standard: "Standard",
  EPA: "EPA",
};

export type Award = {
  id: string;
  /** The Certification that triggers this Award. One Award per Certification. */
  certificationId: string;
  meritTier: MeritTier;
  /** The Card: one fixed design, either Standard or EPA (EPA adds the award
   *  number, the EPA registration date and the EPA footer), or none. A new
   *  Award starts without. */
  card: CardKind;
  /** Template backing the Certificate appearance. Optional, and only with a
   *  Card: a Certificate needs one. */
  certificateTemplateId?: string;
  status: AwardStatus;
  createdBy: string;
  /** Users who currently hold this Award (issued instances). */
  holders: number;
  dateCreated: string;
  dateModified: string;
};

// ─── Fixed Merit Tiers (§12.3.1) — cannot be added, removed, or renamed ───────
export const MERIT_TIERS: MeritTier[] = ["Bronze", "Silver", "Gold", "Platinum"];

/** Portfolio display order — Platinum top, Bronze bottom. */
export const MERIT_ORDER: Record<MeritTier, number> = {
  Platinum: 0,
  Gold: 1,
  Silver: 2,
  Bronze: 3,
};

export const MERIT_HEX: Record<MeritTier, string> = {
  Bronze: "#cd7f32",
  Silver: "#c4c7cc",
  Gold: "#e9b949",
  Platinum: "#7fd7d2",
};

export const MERIT_INTENT: Record<MeritTier, string> = {
  Platinum: "Most significant — EPA 608 Universal, Trade School completions",
  Gold: "Substantial Certifications — NATE RTW, OSHA 10",
  Silver: "Standard Certifications — Electrical Troubleshooting",
  Bronze: "Introductory or shorter Certifications — Intro to HVAC, Trade Math",
};

export const AWARD_STATUSES: AwardStatus[] = ["Active", "Archived"];

// ─── Seed: Award Design Templates ────────────────────────────────────────────
const T = (
  id: string,
  name: string,
  background: string,
  swatch: string,
  dateCreated: string,
  dateModified: string,
): AwardDesignTemplate => ({
  id,
  name,
  background,
  swatch,
  createdBy: "SkillCat",
  dateCreated,
  dateModified,
});

export const designTemplates: AwardDesignTemplate[] = [
  T("DT-01", "EPA Card — 2026 Brand", "epa-card-2026.png", "linear-gradient(135deg, #0e3a3a 0%, #0a1f1f 100%)", "Jan 14, 2026", "Apr 26, 2026"),
  T("DT-02", "EPA Certificate — 2026 Brand", "epa-cert-2026.png", "linear-gradient(135deg, #11302f 0%, #0c1a19 60%, #1a2a14 100%)", "Jan 14, 2026", "Apr 26, 2026"),
  T("DT-03", "Standard Card — Dark", "std-card-dark.png", "linear-gradient(135deg, #2a2a2f 0%, #131315 100%)", "Mar 02, 2024", "Mar 18, 2026"),
  T("DT-04", "Trade School Diploma", "diploma-trade.png", "linear-gradient(135deg, #2e2412 0%, #161009 100%)", "Sep 09, 2024", "Apr 12, 2026"),
  T("DT-05", "NATE Certificate", "nate-cert.png", "linear-gradient(135deg, #1c2740 0%, #0c1320 100%)", "Feb 20, 2024", "Feb 02, 2026"),
  // Unused — demonstrates a template that can be deleted (no Award references it).
  T("DT-06", "Legacy Card — 2024", "legacy-card-2024.png", "linear-gradient(135deg, #3a2a2a 0%, #1a1212 100%)", "Nov 11, 2023", "Nov 11, 2023"),
];

// ─── Seed: Awards (linked to Certifications in data/certifications.ts) ─────────
const A = (
  id: string,
  certificationId: string,
  meritTier: MeritTier,
  certificateTemplateId: string | undefined,
  holders: number,
  dateCreated: string,
  dateModified: string,
  extra: Partial<Award> = {},
): Award => ({
  id,
  certificationId,
  meritTier,
  card: "Standard",
  certificateTemplateId,
  status: "Active",
  createdBy: "SkillCat",
  holders,
  dateCreated,
  dateModified,
  ...extra,
});

export const awards: Award[] = [
  A("AW-101", "C-0421", "Platinum", "DT-02", 4821, "Jan 16, 2026", "Apr 26, 2026", { card: "EPA" }), // EPA 608 Universal
  A("AW-102", "C-0410", "Gold", "DT-05", 2210, "Feb 14, 2024", "Apr 14, 2026"),      // NATE Ready-to-Work
  A("AW-103", "C-0341", "Gold", "DT-04", 6904, "Sep 04, 2023", "Apr 02, 2026"),      // OSHA 10
  A("AW-104", "C-0420", "Silver", undefined, 1530, "Jan 16, 2026", "Apr 26, 2026", { card: "EPA" }),  // EPA 608 Type I
  A("AW-105", "C-0419", "Silver", undefined, 1422, "Jan 16, 2026", "Apr 26, 2026", { card: "EPA" }),  // EPA 608 Type II
  A("AW-106", "C-0418", "Silver", undefined, 998, "Jan 16, 2026", "Apr 26, 2026", { card: "EPA" }),   // EPA 608 Type III
  A("AW-107", "C-0398", "Gold", "DT-04", 1187, "Jan 10, 2024", "Mar 30, 2026"),      // HVAC JobReady
  A("AW-108", "C-0376", "Bronze", undefined, 742, "Nov 16, 2023", "Feb 22, 2026"),   // Brazing Fundamentals
  A("AW-109", "C-0322", "Gold", "DT-04", 533, "Jul 22, 2023", "Dec 04, 2025"),       // Plumbing Apprentice Year 1
  A("AW-110", "C-0242", "Silver", "DT-04", 401, "Jan 20, 2023", "Sep 12, 2025"),     // Solar PV Installer Basics
  A("AW-111", "C-0221", "Gold", "DT-04", 188, "Dec 03, 2022", "Aug 21, 2025"),       // Welding Inspector Prep
  A("AW-112", "C-0405", "Bronze", undefined, 612, "Jan 22, 2024", "Apr 02, 2026"),   // Refrigerant Safety Bundle
  // Confined Space Entry's Award — the one setup step it has done (its
  // Certification is still mid-setup, see data/certifications.ts).
  A("AW-114", "C-0624", "Bronze", undefined, 0, seedDaysAgo(9), seedDaysAgo(9)),
  // Archived Award — its Certification is archived; existing holders keep it.
  A("AW-113", "C-0265", "Bronze", undefined, 96, "Mar 12, 2023", "Oct 08, 2025", { status: "Archived" }),
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

const certById: Record<string, Certification> = Object.fromEntries(
  certifications.map((c) => [c.id, c]),
);

export function certForAward(award: Award): Certification | undefined {
  return certById[award.certificationId];
}

/** Certification name, always resolved live (names are never frozen at issuance). */
export function certName(award: Award): string {
  return certById[award.certificationId]?.name ?? "";
}

export function templateById(
  id: string | undefined,
  list: AwardDesignTemplate[] = designTemplates,
): AwardDesignTemplate | undefined {
  return id ? list.find((t) => t.id === id) : undefined;
}

/** Awards whose Certificate uses a template. The Card is fixed, so only
 *  Certificates reference templates. */
export function awardsUsingTemplate(
  templateId: string,
  list: Award[] = awards,
): Award[] {
  return list.filter((a) => a.certificateTemplateId === templateId);
}

/** How many Awards use a template. */
export function templateUsageCount(
  templateId: string,
  list: Award[] = awards,
): number {
  return awardsUsingTemplate(templateId, list).length;
}

/** Short summary of an Award's appearances, e.g. "Card + Certificate". */
export function appearanceSummary(award: Award): string {
  const card = award.card === "EPA" ? "EPA Card" : "Card";
  const hasCert = !!award.certificateTemplateId;
  if (award.card === "None") return "No Card";
  return hasCert ? `${card} + Certificate` : `${card} only`;
}

/* Award ids are never re-issued, even after a delete — the same rule as
   Certification ids (App's issueCertId). The next id is one past the
   HIGH-WATER MARK: the largest id ever in the seed, the live list, or ever
   issued. The mark is also kept in localStorage, so a reload (which resets the
   list to the seed) can't hand a new Award an id an earlier session used. */
const AWARD_ID_HIGH_WATER_KEY = "frozen:award-id-high-water";
let awardIdHighWater = 0;
function maxAwardIdNumber(list: Award[], floor: number): number {
  return list.reduce((m, a) => {
    const n = Number(/^AW-(\d+)$/.exec(a.id)?.[1]);
    return Number.isFinite(n) && n > m ? n : m;
  }, floor);
}
function readAwardIdHighWater(): number {
  try {
    return Number(window.localStorage.getItem(AWARD_ID_HIGH_WATER_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Issue the next Award id (the seed runs AW-101…114, out of order) and move
 *  the high-water mark past it. Call once per created Award. */
export function issueAwardId(list: Award[]): string {
  const n =
    maxAwardIdNumber(list, maxAwardIdNumber(awards, Math.max(100, awardIdHighWater, readAwardIdHighWater()))) + 1;
  awardIdHighWater = n;
  try {
    window.localStorage.setItem(AWARD_ID_HIGH_WATER_KEY, String(n));
  } catch {
    /* storage unavailable — the module mark still holds for the session */
  }
  return `AW-${n}`;
}

/** How many users have already completed a Certification — what a new Award
 *  issues to retroactively. Read from the Certification Lookup model as Manage
 *  Completions last left it (seeded cells + applied changes + manual
 *  certification decisions). A Certification created this session isn't in
 *  that model, so nobody has completed it yet: 0. */
export function completedUsersCount(certId: string): number {
  const data = buildData();
  const def = data.certsById[certId];
  if (!def) return 0;
  const state = completionsStore.get();
  const cells = liveCells(data, state);
  const taskList = def.taskIds.map((id) => data.tasksById[id]).filter(Boolean);
  return data.employees.filter(
    (e) => progress(cells, state.certs, e.id, taskList, certId).certified,
  ).length;
}

export function fmtHolders(n: number): string {
  return n.toLocaleString();
}
