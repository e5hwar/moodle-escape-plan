/* SkillCat Admin roles — Frontend Spec Appendix A (Google Doc, read
   2026-12-18). In V1 every SkillCat Admin holds exactly ONE role and the roles
   are fixed: the Permissions tab of Product Config only assigns them. Each
   description condenses that role's A.1 Can / Can't. */

export type RoleKey =
  | "view-only"
  | "content-creator"
  | "content-manager"
  | "hands-on-reviewer"
  | "proctor"
  | "support-agent"
  | "support-lead"
  | "sales-rep"
  | "super-admin";

export type AdminRole = {
  key: RoleKey;
  name: string;
  /** The radio card's subtext: what the role is for, and its main limit. */
  desc: string;
};

/* A.1 order. */
export const ADMIN_ROLES: AdminRole[] = [
  {
    key: "view-only",
    name: "View Only",
    desc: "Sees every area of the Admin but can't change anything, log in as a user or open a company's dashboard.",
  },
  {
    key: "content-creator",
    name: "Content Creator",
    desc: "Creates and edits Tasks, Certifications, Awards, Skills, Questions, Industries and Feedback Forms, and reviews Hands-On submissions. Can't set paywalls or proctoring, archive or delete.",
  },
  {
    key: "content-manager",
    name: "Content Manager",
    desc: "Full control of content, including paywalls, proctoring, Deep Links, archiving and deleting. Also manages Quiz attempts, Certification access and user progress.",
  },
  {
    key: "hands-on-reviewer",
    name: "Hands-On Reviewer",
    desc: "Sees everything, and scores Hands-On Task submissions. Can't change anything else.",
  },
  {
    key: "proctor",
    name: "Proctor",
    desc: "Sees everything, and reviews exams, IDs and name change requests, uploads IDs and writes Integrity Notes.",
  },
  {
    key: "support-agent",
    name: "Support Agent",
    desc: "Handles B2C and B2B support: Login As, user details and progress, Quiz attempts, Certification access, Scholarships, cancellations, transfers and merges. Can't refund or manage subscriptions.",
  },
  {
    key: "support-lead",
    name: "Support Lead",
    desc: "Everything a Support Agent and Content Creator can do, plus refunds, all of Companies and most Product Config settings.",
  },
  {
    key: "sales-rep",
    name: "Sales Rep",
    desc: "Runs Companies end to end, including subscriptions and Stripe prices, plus B2B pricing and lists, Login As and Scholarships.",
  },
  {
    key: "super-admin",
    name: "Super Admin",
    desc: "Can do everything, including approving Spotlights and managing roles and Admins.",
  },
];

export const roleOf = (key: RoleKey) => ADMIN_ROLES.find((r) => r.key === key)!;

/* ── SkillCat Admins ─────────────────────────────────────────────────────
   Any user in the system can be made an Admin (Add Admins picks from the
   whole Users roster); `id` is that user's id. The seed is the SkillCat team. */
export type AdminAccount = {
  id: string;
  name: string;
  email: string;
  role: RoleKey;
  /** When the current role was given (Mon D, YYYY). */
  roleSince: string;
  /** The SkillCat Admin using the prototype, shown with "(You)". */
  isYou?: boolean;
};

export const SEED_ADMINS: AdminAccount[] = [
  { id: "a1", name: "Eshwar Rao", email: "eshwar@skillcat.example", role: "super-admin", roleSince: "Mar 4, 2025", isYou: true },
  { id: "a2", name: "Akash Mehta", email: "akash@skillcat.example", role: "super-admin", roleSince: "Jan 12, 2025" },
  { id: "a3", name: "Priyansh Gupta", email: "priyansh@skillcat.example", role: "content-manager", roleSince: "Jun 2, 2025" },
  { id: "a4", name: "Maria Lopez", email: "maria.lopez@skillcat.example", role: "content-creator", roleSince: "Aug 19, 2025" },
  { id: "a5", name: "Dev Patel", email: "dev.patel@skillcat.example", role: "content-creator", roleSince: "Sep 3, 2025" },
  { id: "a6", name: "Jordan Reyes", email: "jordan.reyes@skillcat.example", role: "support-lead", roleSince: "Apr 7, 2025" },
  { id: "a7", name: "Sam Okafor", email: "sam.okafor@skillcat.example", role: "support-agent", roleSince: "Oct 21, 2025" },
  { id: "a8", name: "Lena Fischer", email: "lena.fischer@skillcat.example", role: "support-agent", roleSince: "Nov 30, 2025" },
  { id: "a9", name: "Chris Walker", email: "chris.walker@skillcat.example", role: "sales-rep", roleSince: "Feb 16, 2026" },
  { id: "a10", name: "Nina Alvarez", email: "nina.alvarez@skillcat.example", role: "sales-rep", roleSince: "May 5, 2026" },
  { id: "a11", name: "Tomás Herrera", email: "tomas.herrera@skillcat.example", role: "proctor", roleSince: "Jul 14, 2026" },
  { id: "a12", name: "Grace Kim", email: "grace.kim@skillcat.example", role: "hands-on-reviewer", roleSince: "Sep 22, 2026" },
  { id: "a13", name: "Ben Carter", email: "ben.carter@skillcat.example", role: "view-only", roleSince: "Nov 2, 2026" },
];

/** Today in the spec's date format (0.11). */
export function todayLabel(): string {
  return new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** For sorting the Role Since column. */
export function roleSinceTime(a: AdminAccount): number {
  return Date.parse(a.roleSince) || 0;
}
