import { useSyncExternalStore } from "react";
import type { User } from "./users";
import { DEFAULT_PARTNERSHIPS, DEFAULT_TRADES, getB2BConfig } from "./productConfig";

/* The paid PLAN a company is on. Free Trial and Free Access are NOT tiers —
 * they are subscription STATUSES (see SubscriptionStatus), and a company in one
 * of those states carries no tier at all (Company.tier is optional). */
export type Tier = "Essentials" | "Growth" | "Professional";

export type BillingCycle = "Monthly" | "Annual";
/** An ISO 4217 code. The platform publishes default rates in USD and CAD only
 *  (see DEFAULT_RATES), but a company can be billed in any currency, so this is
 *  the open code rather than that pair — `defaultRate` and `currencySymbol`
 *  each fall back for a currency the rate table doesn't cover. */
export type Currency = string;
export type SignUpChannel = "Self Sign-Up" | "Internal Sign-Up";
/* How the company pays. "Invoice" is billed by emailed invoice rather than a
 * card on file — it was called "Manual" until the Payment Method column named
 * the two options for admins. */
export type PaymentCollection = "Automatic" | "Invoice";
export type TaxStatus = "Taxable" | "Tax Exempt" | "Reverse Charge";
/** Headcount band, for segmentation. */
export type CompanySize = "0-25" | "25-50" | "50-100" | "100-200" | "200+";
export type SubscriptionStatus =
  | "Active"
  /** Created on an automatic-payment subscription, but the account holder has
   *  not yet added a payment method through the Stripe link. The plan is fully
   *  configured — tier, seats, cycle, price — it simply has not billed yet. */
  | "Pending Payment Setup"
  /** An invoice is unpaid past its due date (30 days after it went out), for
   *  up to LOCK_AFTER_DAYS days. The company still has full access. */
  | "Past Due"
  /** Still unpaid more than LOCK_AFTER_DAYS days past due (day 61 after the
   *  invoice went out): the Company Dashboard is blocked until it is paid. */
  | "Locked"
  | "Free Trial"
  | "Trial Expired"
  | "Free Access"
  | "Free Access Ended"
  | "Cancelled";
// Mirrors the B2B roles used across the app (Manage Users): Admins and
// Managers carry a role tag in pickers; plain Employees show none.
export type CompanyRole = "Account Holder" | "Admin" | "Manager" | "Employee";

export type CompanyUser = {
  /** "U-9<company digits><index>" — resolvable via findCompanyUserProfile, so
   *  a company employee's profile link works like a Manage Users one. */
  id: string;
  name: string;
  email: string;
  role: CompanyRole;
  region: string;
  seat: "Assigned" | "Unassigned";
  status: "Active" | "Invited" | "Deactivated";
  lastActive: string;
};

export type Company = {
  id: string;
  name: string;
  email: string;
  /** Absent exactly when the subscription doesn't bill — a company on a trial
   *  (running or ended) or a Free Access grant (running or ended) is on no
   *  plan at all, so its Tier cell reads "—". See isBilledStatus. */
  tier?: Tier;
  seats: number;
  /** A company can work in several trades, or have none on file yet. The
   *  Industry column shows the first with a "+N" for the rest, or an em dash
   *  when the list is empty. */
  industry: string[];
  /** Partnership programmes the company belongs to. Same multi-value shape as
   *  `industry`; most companies belong to none. */
  partnership: string[];
  address?: string;
  /** Structured address captured by the Create Company form (Figma 101:337). The
   *  flat `address` above is kept as a composed one-line string for display. */
  addressParts?: {
    country?: string;
    line1?: string;
    line2?: string;
    city?: string;
    pin?: string;
    state?: string;
  };
  contactName?: string;
  phone?: string;
  /** "YYYY-MM-DD" — the day the company was actually created, stored by the
   *  wizard. Seed companies have none and fall back to a date derived from
   *  their id, so the Date Range presets always have rows in range. */
  createdAt?: string;
  // Optional billing/subscription fields. When absent (seed data), they are
  // derived deterministically by getCompanyBilling(); when a company is created
  // through the wizard, the chosen values are stored here and take precedence.
  billingCycle?: BillingCycle;
  currency?: Currency;
  signUp?: SignUpChannel;
  payment?: PaymentCollection;
  status?: SubscriptionStatus;
  seatsUsed?: number;
  /** Per seat, in the unit `billingCycle` bills in: per month on Monthly, per
   *  year on Annual (see DEFAULT_RATES). */
  ratePerSeat?: number;
  taxStatus?: TaxStatus;
  companySize?: CompanySize;
  /** The company's website, as typed (e.g. "acme.com"). Mandatory and unique
   *  across companies (compared by `normalizeWebsite`). Absent on seed data,
   *  which derives one from the account email's domain — see
   *  `getCompanyWebsite`. */
  website?: string;
  /** Date a scheduled cancellation takes effect, as "Mon D, YYYY" (e.g.
   *  "Aug 27, 2026"). Set when a subscription is cancelled through the UI. The
   *  date is the source of truth for which pill shows: before it the status
   *  reads "Cancels Aug 27, 2026", on or after it just "Cancelled". */
  cancelsOn?: string;
  /** "YYYY-MM-DD" — the due date of the company's OLDEST unpaid invoice, the
   *  one that decides Past Due vs Locked. Absent on seed data, which derives it
   *  from a declared "Past Due" / "Locked" status; stored when the declared
   *  status moves on (a cancellation) so the unpaid invoice isn't forgotten.
   *  An unpaid invoice outranks a scheduled cancellation: Locked > Past Due >
   *  Cancels <date> > Active. */
  pastDueSince?: string;
  /** "YYYY-MM-DD" — the day a Free Trial ends, stamped by the wizard when the
   *  trial starts (today + Product Config's B2B trial length). The preview
   *  prints the same date, so the two can't disagree. Seed trials derive one. */
  trialEndDate?: string;
  /** The Stripe payment link sent to the account holder of an automatic-pay
   *  subscription, generated ONCE when the subscription is created (or a
   *  trial / grant converts to one) and stored — it never follows a rename or
   *  an Account Holder change. Links expire after 24 hours; Copy Payment Link
   *  regenerates an expired one (see freshPaymentLink). */
  paymentLink?: string;
  /** When `paymentLink` was generated, as epoch milliseconds. */
  paymentLinkCreatedAt?: number;
  /** Created straight into Pending Payment Setup (a new auto-pay company), as
   *  opposed to a trial / grant / cancelled account that moved there. Only
   *  these can be deleted — see canDeleteCompany. */
  createdPending?: boolean;
  /** The Account Holder was an existing SkillCat user picked on Admin Account
   *  (their Users id), not a new invite — so they are Active from the start. */
  existingAdminId?: string;
  /** Has been on a paid Subscription at some point, so it has Stripe invoices,
   *  whatever its status now — set when a subscribed account moves onto Free
   *  Access, a reactivation or the like. See hasSubscriptionHistory. */
  subscribedBefore?: boolean;
  /** The company's employee roster once someone has changed it here (Change
   *  Account Holder). Absent, the roster is derived — see getCompanyUsers. */
  roster?: CompanyUser[];
  /** End date for a Free Access grant (e.g. "Aug 27, 2026"). Required whenever
   *  status is "Free Access". */
  freeAccessEndDate?: string;
  /** Why the subscription was cancelled — the Cancellation Reasons picked in
   *  the Cancel Subscription flow (Product Config's list). Optional: none
   *  picked leaves it unset and the status pill has no hover. */
  cancellationReason?: string;
  /** Customer Success Manager assigned to this account. */
  assignedCsm?: string;
  /** Sales representative assigned to this account. */
  assignedSalesRep?: string;
};

/* ── The one clock ──
 * Every date this module and the Company wizard work out — trial ends, cancel
 * dates, billing boundaries, the preview timeline — counts from the real
 * current day. (There used to be a fixed "today" of Jun 24, 2026 beside the
 * real clock, and the two disagreed.) */
export function appToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

const pad2 = (n: number) => String(n).padStart(2, "0");
/** A local date as "YYYY-MM-DD" (never toISOString — UTC can slip a day). */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Today as "YYYY-MM-DD" — the stamp the wizard writes on a new company. */
export function todayStamp(): string {
  return isoDate(appToday());
}

/** The day a trial started today ends — what the wizard previews AND stores. */
export function trialEndFrom(start: Date, days: number): Date {
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + days);
}

/* ── Payment links ──
 * Stand-in for the Stripe call that creates a payment link: a random URL,
 * generated once and stored on the company. */
export const PAYMENT_LINK_TTL_MS = 24 * 60 * 60 * 1000;

export function newPaymentLink(now = Date.now()): Pick<Company, "paymentLink" | "paymentLinkCreatedAt"> {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code = "";
  for (let i = 0; i < 14; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return { paymentLink: `https://buy.stripe.com/${code}`, paymentLinkCreatedAt: now };
}

/** The company's link if it is still live; otherwise a new one. `renewed` says
 *  whether `company` carries a new link the caller has to store. */
export function freshPaymentLink(company: Company, now = Date.now()): { company: Company; url: string; renewed: boolean } {
  const live =
    company.paymentLink &&
    company.paymentLinkCreatedAt !== undefined &&
    now - company.paymentLinkCreatedAt < PAYMENT_LINK_TTL_MS;
  if (live) return { company, url: company.paymentLink!, renewed: false };
  const next = { ...company, ...newPaymentLink(now) };
  return { company: next, url: next.paymentLink!, renewed: true };
}

export const TAX_STATUSES: TaxStatus[] = ["Taxable", "Tax Exempt", "Reverse Charge"];
export const COMPANY_SIZES: CompanySize[] = ["0-25", "25-50", "50-100", "100-200", "200+"];

export const TIERS: Tier[] = ["Essentials", "Growth", "Professional"];

export const SUBSCRIPTION_STATUSES: SubscriptionStatus[] = [
  "Active",
  "Pending Payment Setup",
  "Past Due",
  "Locked",
  "Free Trial",
  "Trial Expired",
  "Free Access",
  "Free Access Ended",
  "Cancelled",
];

/* Statuses that actually collect money. Everything else — a running trial, an
 * expired one, a complimentary grant, a grant that has ended — pays nothing and
 * is on no plan at all, so its Tier, Billing Cycle, Payment Method and Price
 * all read "—" (Company.tier is absent for exactly these). A Canceled
 * subscription billed right up to its effective date, so it counts. */
export function isBilledStatus(status: SubscriptionStatus): boolean {
  return (
    status === "Active" ||
    status === "Pending Payment Setup" ||
    status === "Past Due" ||
    status === "Locked" ||
    status === "Cancelled"
  );
}

export const SIGN_UP_CHANNELS: SignUpChannel[] = ["Self Sign-Up", "Internal Sign-Up"];

/* Internal owners assignable to an account (Figma 101:337 — Company details).
 * They live here rather than in the wizard so the Companies table's Assigned
 * CSM / Assigned Sales Rep columns can seed a value for companies created
 * before the fields existed. */
// Alphabetical, the way the pickers list them.
export const CSM_OPTIONS = ["Corinne Hayes", "Leanna Olbinsky", "Simran Phulwani"];
export const SALES_REP_OPTIONS = ["Brendan Arsenault", "Elliot Ling", "Ruchir Shah"];
/** The filters' option for an account nobody has been assigned to — "None",
 *  the same word every Companies pill uses for "no value". */
export const NO_ASSIGNEE = "None";

export const PAYMENT_COLLECTIONS: PaymentCollection[] = ["Automatic", "Invoice"];

/* An invoice is due 30 days after it goes out; Stripe marks it past due after
 * that. A Past Due company keeps everything for LOCK_AFTER_DAYS more days, then
 * its dashboard locks — day 61 after the invoice went out. Drives both the
 * Past Due pill's "Locks <date>" and the Locked status, so they can't disagree. */
export const LOCK_AFTER_DAYS = 30;

/** True for the two overdue statuses — an unpaid invoice past its due date. */
export function isOverdueStatus(status: SubscriptionStatus): boolean {
  return status === "Past Due" || status === "Locked";
}

/* Columns shown in the Manage Companies table. Only Company and Status are
 * fixed; everything else is toggleable via the Edit Columns button. Fixed
 * columns always lead the table, so the optional ones follow them — Account
 * Holder, Tier and Seats are optional but ON by default, which makes the
 * default table read Company · Status · Account Holder · Tier · Seats. */
export type CompanyColumn =
  | "accountHolder"
  | "tier"
  | "seats"
  | "seatChanges"
  | "payment"
  | "industry"
  | "partnership"
  | "signUp"
  | "billingCycle"
  | "createdOn"
  | "canceledOn"
  | "trialEndDate"
  | "dashboardLastAccess"
  | "price"
  | "salesRep"
  | "csm";

/* Listed in the order the table renders them — after the fixed columns — so
 * the Edit Columns menu reads left-to-right the way the table does. */
export const COMPANY_OPTIONAL_COLUMNS: { key: CompanyColumn; label: string }[] = [
  { key: "accountHolder", label: "Account Holder" },
  { key: "tier", label: "Tier" },
  { key: "seats", label: "Seats" },
  { key: "seatChanges", label: "Seat Changes" },
  { key: "signUp", label: "Sign-Up Method" },
  { key: "billingCycle", label: "Billing Cycle" },
  { key: "payment", label: "Payment Method" },
  { key: "industry", label: "Trade" },
  { key: "partnership", label: "Partnership" },
  { key: "createdOn", label: "Created On" },
  { key: "canceledOn", label: "Cancelled On" },
  { key: "trialEndDate", label: "Trial End Date" },
  { key: "price", label: "Price" },
  { key: "salesRep", label: "Assigned Sales Rep" },
  { key: "csm", label: "Assigned CSM" },
  { key: "dashboardLastAccess", label: "Last Access" },
];

export const COMPANY_FIXED_COLUMNS: { label: string }[] = [
  { label: "Company" },
  { label: "Status" },
];

/* The table's starting columns — Account Holder, Tier, Seats, Seat Changes and
 * the trailing Last Access on, the rest off. Exported so the page and the
 * landing-morph preview can't drift apart. */
export const COMPANY_DEFAULT_COLUMNS: Record<CompanyColumn, boolean> = {
  accountHolder: true,
  tier: true,
  seats: true,
  seatChanges: true,
  signUp: false,
  billingCycle: false,
  payment: false,
  industry: false,
  partnership: false,
  createdOn: false,
  canceledOn: false,
  trialEndDate: false,
  price: false,
  salesRep: false,
  csm: false,
  dashboardLastAccess: true,
};

export const companies: Company[] = [
  /* Created through the wizard on an automatic-payment subscription and still
     waiting for the account holder to add a card. Every plan column is filled —
     it is a fully configured subscription that simply has not billed yet. Its
     creation date is stamped at load so it stays the most recent row however
     long this seed data lives. */
  {
    id: "CO-090",
    name: "Cascade Mechanical Group",
    email: "ops@cascademech.com",
    tier: "Growth",
    seats: 24,
    seatsUsed: 24,
    industry: ["Commercial HVAC", "Commercial Plumbing"],
    partnership: ["NexStar"],
    address: "412 SW Alder St, Portland, Oregon, 97204, United States",
    addressParts: {
      country: "United States",
      line1: "412 SW Alder St",
      city: "Portland",
      pin: "97204",
      state: "Oregon",
    },
    contactName: "Marisol Vega",
    phone: "+1 (503) 555-0142",
    createdAt: todayStamp(),
    status: "Pending Payment Setup",
    createdPending: true,
    ...newPaymentLink(),
    billingCycle: "Monthly",
    currency: "USD",
    signUp: "Internal Sign-Up",
    payment: "Automatic",
    ratePerSeat: 40,
    taxStatus: "Taxable",
    assignedCsm: "Leanna Olbinsky",
    assignedSalesRep: "Brendan Arsenault",
  },
  {
    id: "CO-001",
    name: "ARS Cooling & Heating",
    email: "admin@arscooling.com",
    tier: "Professional",
    seats: 120,
    industry: ["Residential HVAC", "Commercial HVAC"],
    partnership: ["Preferred Partner", "NGO Partner"],
    address: "1820 Market St, Denver, Colorado, 80202, United States",
    addressParts: {
      country: "United States",
      line1: "1820 Market St",
      city: "Denver",
      pin: "80202",
      state: "Colorado",
    },
  },
  {
    id: "CO-002",
    name: "Brennan HVAC Solutions",
    email: "training@brennanhvac.com",
    tier: "Growth",
    seats: 45,
    industry: ["Residential HVAC"],
    partnership: [],
    address: "455 W Grand Ave, Chicago, Illinois, 60654, United States",
    addressParts: {
      country: "United States",
      line1: "455 W Grand Ave",
      city: "Chicago",
      pin: "60654",
      state: "Illinois",
    },
  },
  {
    id: "CO-003",
    name: "Comfort First Services",
    email: "hr@comfortfirst.com",
    tier: "Essentials",
    seats: 18,
    // An unpaid invoice — the overdue states need a row each to show.
    status: "Past Due",
    industry: ["Residential HVAC"],
    partnership: [],
    address: "2100 Ross Ave, Dallas, Texas, 75201, United States",
    addressParts: {
      country: "United States",
      line1: "2100 Ross Ave",
      city: "Dallas",
      pin: "75201",
      state: "Texas",
    },
  },
  {
    id: "CO-004",
    name: "Delta Electrical Group",
    email: "ops@deltaelectrical.com",
    tier: "Professional",
    seats: 200,
    industry: [],
    partnership: ["Elite Partner"],
    address: "88 Pine St, Seattle, Washington, 98101, United States",
    addressParts: {
      country: "United States",
      line1: "88 Pine St",
      city: "Seattle",
      pin: "98101",
      state: "Washington",
    },
  },
  {
    id: "CO-005",
    name: "EverClean Plumbing",
    email: "admin@evercleanplumbing.com",
    tier: "Growth",
    seats: 60,
    industry: ["Residential Plumbing"],
    partnership: [],
    address: "301 Congress Ave, Austin, Texas, 78701, United States",
    addressParts: {
      country: "United States",
      line1: "301 Congress Ave",
      city: "Austin",
      pin: "78701",
      state: "Texas",
    },
  },
  {
    id: "CO-006",
    name: "FastFix Appliance Repair",
    email: "team@fastfixappliance.com",
    seats: 5,
    industry: ["MultiFamily Maintenance"],
    partnership: [],
    address: "1500 Peachtree St NE, Atlanta, Georgia, 30309, United States",
    addressParts: {
      country: "United States",
      line1: "1500 Peachtree St NE",
      city: "Atlanta",
      pin: "30309",
      state: "Georgia",
    },
    status: "Free Trial",
  },
  {
    id: "CO-007",
    name: "Green Shield Solar",
    email: "training@greenshieldsolar.com",
    tier: "Essentials",
    seats: 22,
    industry: [],
    partnership: [],
    address: "700 N Central Ave, Phoenix, Arizona, 85004, United States",
    addressParts: {
      country: "United States",
      line1: "700 N Central Ave",
      city: "Phoenix",
      pin: "85004",
      state: "Arizona",
    },
  },
  {
    id: "CO-008",
    name: "Harbor City Mechanical",
    email: "hr@harborcitymech.com",
    tier: "Professional",
    seats: 85,
    industry: ["Commercial HVAC", "Commercial Plumbing", "Hotel Maintenance"],
    partnership: ["Preferred Partner"],
    address: "250 Summer St, Boston, Massachusetts, 02210, United States",
    addressParts: {
      country: "United States",
      line1: "250 Summer St",
      city: "Boston",
      pin: "02210",
      state: "Massachusetts",
    },
  },
  {
    id: "CO-009",
    name: "Integrity Roofing",
    email: "admin@integrityroofing.com",
    seats: 8,
    industry: [],
    partnership: [],
    address: "1201 S Main St, Charlotte, North Carolina, 28203, United States",
    addressParts: {
      country: "United States",
      line1: "1201 S Main St",
      city: "Charlotte",
      pin: "28203",
      state: "North Carolina",
    },
    status: "Trial Expired",
  },
  {
    id: "CO-010",
    name: "Jetstream Air Systems",
    email: "ops@jetstreamair.com",
    tier: "Growth",
    seats: 37,
    industry: ["Commercial HVAC"],
    partnership: [],
    address: "410 Nicollet Mall, Minneapolis, Minnesota, 55401, United States",
    addressParts: {
      country: "United States",
      line1: "410 Nicollet Mall",
      city: "Minneapolis",
      pin: "55401",
      state: "Minnesota",
    },
  },
  {
    id: "CO-011",
    name: "Keystone Electrical",
    email: "safety@keystoneelectrical.com",
    tier: "Essentials",
    seats: 14,
    industry: [],
    partnership: [],
    address: "900 Elm St, Manchester, New Hampshire, 03101, United States",
    addressParts: {
      country: "United States",
      line1: "900 Elm St",
      city: "Manchester",
      pin: "03101",
      state: "New Hampshire",
    },
  },
  {
    id: "CO-012",
    name: "LightPath Solar Co.",
    email: "admin@lightpathsolar.com",
    seats: 10,
    industry: [],
    partnership: ["NGO Partner"],
    address: "333 W Washington St, Indianapolis, Indiana, 46204, United States",
    addressParts: {
      country: "United States",
      line1: "333 W Washington St",
      city: "Indianapolis",
      pin: "46204",
      state: "Indiana",
    },
    status: "Free Access",
    freeAccessEndDate: "2026-11-30",
  },
  {
    id: "CO-013",
    name: "Metro Pipe & Drain",
    email: "training@metropipe.com",
    tier: "Growth",
    seats: 50,
    industry: [],
    partnership: [],
    address: "1600 Smith St, Houston, Texas, 77002, United States",
    addressParts: {
      country: "United States",
      line1: "1600 Smith St",
      city: "Houston",
      pin: "77002",
      state: "Texas",
    },
  },
  {
    id: "CO-014",
    name: "NorthStar Refrigeration",
    email: "hr@northstarrefrig.com",
    tier: "Professional",
    seats: 95,
    industry: ["Commercial HVAC"],
    partnership: ["Elite Partner"],
    address: "525 B St, San Diego, California, 92101, United States",
    addressParts: {
      country: "United States",
      line1: "525 B St",
      city: "San Diego",
      pin: "92101",
      state: "California",
    },
  },
  {
    id: "CO-015",
    name: "Onyx Commercial Services",
    email: "admin@onyxcommercial.com",
    tier: "Growth",
    seats: 42,
    industry: ["Commercial HVAC", "Hotel Maintenance"],
    partnership: [],
    address: "200 E Pratt St, Baltimore, Maryland, 21202, United States",
    addressParts: {
      country: "United States",
      line1: "200 E Pratt St",
      city: "Baltimore",
      pin: "21202",
      state: "Maryland",
    },
  },
  {
    id: "CO-016",
    name: "PeakFit Construction",
    email: "learn@peakfitconstruction.com",
    seats: 3,
    industry: ["MultiFamily Maintenance"],
    partnership: [],
    address: "1100 Walnut St, Kansas City, Missouri, 64106, United States",
    addressParts: {
      country: "United States",
      line1: "1100 Walnut St",
      city: "Kansas City",
      pin: "64106",
      state: "Missouri",
    },
    status: "Free Trial",
  },
  {
    id: "CO-017",
    name: "QuickSpark Electrical",
    email: "admin@quickspark.com",
    tier: "Essentials",
    seats: 28,
    industry: [],
    partnership: [],
    address: "77 E Broad St, Columbus, Ohio, 43215, United States",
    addressParts: {
      country: "United States",
      line1: "77 E Broad St",
      city: "Columbus",
      pin: "43215",
      state: "Ohio",
    },
  },
  {
    id: "CO-018",
    name: "Reliable Fire Protection",
    email: "training@reliablefire.com",
    tier: "Professional",
    seats: 130,
    industry: ["Hotel Maintenance"],
    partnership: ["Preferred Partner", "Elite Partner"],
    address: "600 Grant St, Pittsburgh, Pennsylvania, 15219, United States",
    addressParts: {
      country: "United States",
      line1: "600 Grant St",
      city: "Pittsburgh",
      pin: "15219",
      state: "Pennsylvania",
    },
  },
  {
    id: "CO-019",
    name: "Sunridge Utilities",
    email: "ops@sunridgeutils.com",
    seats: 15,
    industry: [],
    partnership: ["NGO Partner"],
    address: "150 S State St, Salt Lake City, Utah, 84111, United States",
    addressParts: {
      country: "United States",
      line1: "150 S State St",
      city: "Salt Lake City",
      pin: "84111",
      state: "Utah",
    },
    status: "Free Access",
    freeAccessEndDate: "2027-02-28",
    // Paid before the grant, so its old invoices stand (View Invoices).
    subscribedBefore: true,
  },
  {
    id: "CO-020",
    name: "Total Comfort HVAC",
    email: "hr@totalcomforthvac.com",
    tier: "Growth",
    seats: 55,
    industry: ["Residential HVAC"],
    partnership: [],
    address: "400 Capitol Mall, Sacramento, California, 95814, United States",
    addressParts: {
      country: "United States",
      line1: "400 Capitol Mall",
      city: "Sacramento",
      pin: "95814",
      state: "California",
    },
  },
  {
    id: "CO-021",
    name: "United Mechanical",
    email: "admin@unitedmechanical.com",
    tier: "Professional",
    seats: 175,
    // An unpaid invoice — the overdue states need a row each to show.
    status: "Locked",
    industry: ["Commercial HVAC", "Residential Plumbing"],
    partnership: ["Elite Partner", "NGO Partner"],
    address: "2 S Biscayne Blvd, Miami, Florida, 33131, United States",
    addressParts: {
      country: "United States",
      line1: "2 S Biscayne Blvd",
      city: "Miami",
      pin: "33131",
      state: "Florida",
    },
  },
  {
    id: "CO-022",
    name: "Valley View Plumbing",
    email: "training@valleyviewplumbing.com",
    tier: "Essentials",
    seats: 20,
    industry: ["Residential Plumbing"],
    partnership: [],
    address: "222 W Las Colinas Blvd, Irving, Texas, 75039, United States",
    addressParts: {
      country: "United States",
      line1: "222 W Las Colinas Blvd",
      city: "Irving",
      pin: "75039",
      state: "Texas",
    },
  },
  {
    id: "CO-023",
    name: "Wattwise Energy",
    email: "learn@wattwise.com",
    seats: 6,
    industry: [],
    partnership: ["NGO Partner"],
    address: "500 Woodward Ave, Detroit, Michigan, 48226, United States",
    addressParts: {
      country: "United States",
      line1: "500 Woodward Ave",
      city: "Detroit",
      pin: "48226",
      state: "Michigan",
    },
    status: "Trial Expired",
  },
  {
    id: "CO-024",
    name: "Xcel Roofing & Sheet Metal",
    email: "admin@xcelmetal.com",
    tier: "Growth",
    seats: 33,
    industry: ["MultiFamily Maintenance"],
    partnership: [],
    address: "1 Riverfront Plaza, Newark, New Jersey, 07102, United States",
    addressParts: {
      country: "United States",
      line1: "1 Riverfront Plaza",
      city: "Newark",
      pin: "07102",
      state: "New Jersey",
    },
  },
  {
    id: "CO-025",
    name: "Zephyr Climate Control",
    email: "hr@zephyrclimate.com",
    tier: "Professional",
    seats: 110,
    industry: ["Residential HVAC", "Commercial HVAC"],
    partnership: ["Preferred Partner"],
    address: "320 S Boston Ave, Tulsa, Oklahoma, 74103, United States",
    addressParts: {
      country: "United States",
      line1: "320 S Boston Ave",
      city: "Tulsa",
      pin: "74103",
      state: "Oklahoma",
    },
  },
  {
    // Subscription scheduled to cancel at the end of the cycle — demonstrates
    // the grey "Cancels on …" status pill (vs. an already-ended "Cancelled").
    id: "CO-026",
    name: "Apex Mechanical Group",
    email: "billing@apexmech.com",
    tier: "Growth",
    seats: 40,
    industry: ["Commercial HVAC"],
    partnership: [],
    address: "501 Union St, Nashville, Tennessee, 37219, United States",
    addressParts: {
      country: "United States",
      line1: "501 Union St",
      city: "Nashville",
      pin: "37219",
      state: "Tennessee",
    },
    // No stored date: a seed's scheduled cancellation lands on its next
    // cycle boundary, worked out from today (getCompanyBilling).
    status: "Cancelled",
  },
  {
    // Cancellation that has already taken effect — demonstrates the plain
    // "Cancelled" pill (same grey tone as the scheduled "Cancels …" one above).
    id: "CO-029",
    name: "Bluecrest Plumbing Co.",
    email: "accounts@bluecrestplumbing.com",
    tier: "Essentials",
    seats: 18,
    industry: ["Commercial Plumbing"],
    partnership: [],
    address: "210 N Tucker Blvd, St. Louis, Missouri, 63101, United States",
    addressParts: {
      country: "United States",
      line1: "210 N Tucker Blvd",
      city: "St. Louis",
      pin: "63101",
      state: "Missouri",
    },
    status: "Cancelled",
    // A billing boundary — everyone bills on the 1st (Section 21.5).
    cancelsOn: "Mar 1, 2026",
  },
  /* PRD-720 — an Active company with no one to hand the account to: its other
     two employees are Invited and Deactivated, so Change Account Holder opens
     on "No Other Active Employees". The roster is fixed, not derived. */
  {
    id: "CO-030",
    name: "Lone Pine Electric",
    email: "owner@lonepineelectric.com",
    tier: "Essentials",
    seats: 5,
    seatsUsed: 3,
    industry: [],
    partnership: [],
    address: "120 E Main St, Bozeman, Montana, 59715, United States",
    addressParts: {
      country: "United States",
      line1: "120 E Main St",
      city: "Bozeman",
      pin: "59715",
      state: "Montana",
    },
    contactName: "Dale Hendricks",
    status: "Active",
    roster: [
      { id: "U-90300", name: "Dale Hendricks", email: "owner@lonepineelectric.com", role: "Account Holder", region: "Headquarters", seat: "Assigned", status: "Active", lastActive: "3d ago" },
      { id: "U-90301", name: "Kyle Brandt", email: "kyle.brandt@lonepineelectric.com", role: "Employee", region: "Headquarters", seat: "Assigned", status: "Invited", lastActive: "—" },
      { id: "U-90302", name: "Rosa Iturbe", email: "rosa.iturbe@lonepineelectric.com", role: "Employee", region: "Headquarters", seat: "Assigned", status: "Deactivated", lastActive: "61d ago" },
    ],
  },
  {
    // Free Access grant that has run past its end date — demonstrates the
    // grey "Free Access Ended" status pill.
    id: "CO-027",
    name: "Cascade Roofing Collective",
    email: "admin@cascaderoofing.com",
    seats: 8,
    industry: [],
    partnership: ["NGO Partner"],
    address: "16 Court St, Brooklyn, New York, 11241, United States",
    addressParts: {
      country: "United States",
      line1: "16 Court St",
      city: "Brooklyn",
      pin: "11241",
      state: "New York",
    },
    status: "Free Access",
    freeAccessEndDate: "2026-03-01",
    subscribedBefore: true,
  },
  {
    id: "CO-028",
    name: "Ironclad Fire & Safety",
    email: "training@ironcladfire.com",
    seats: 12,
    industry: ["MultiFamily Maintenance"],
    partnership: ["Preferred Partner"],
    address: "1000 Ponce de Leon Blvd, Coral Gables, Florida, 33134, United States",
    addressParts: {
      country: "United States",
      line1: "1000 Ponce de Leon Blvd",
      city: "Coral Gables",
      pin: "33134",
      state: "Florida",
    },
    status: "Free Access",
    freeAccessEndDate: "2026-05-15",
  },
];

/* ── The live company list ──
 * App owns the companies (seed + everything created this session) and mirrors
 * them here, so pages that aren't handed the list — the Users page's Company
 * filter, a company employee's profile link — still see every company. */
let liveCompanies: Company[] = companies;
const liveListeners = new Set<() => void>();
export function setLiveCompanies(list: Company[]) {
  if (list === liveCompanies) return;
  liveCompanies = list;
  liveListeners.forEach((l) => l());
}
export function getLiveCompanies(): Company[] {
  return liveCompanies;
}
export function subscribeLiveCompanies(l: () => void): () => void {
  liveListeners.add(l);
  return () => {
    liveListeners.delete(l);
  };
}
export function useLiveCompanies(): Company[] {
  return useSyncExternalStore(
    (l) => { liveListeners.add(l); return () => liveListeners.delete(l); },
    getLiveCompanies,
  );
}

/* Filter options for Trade / Partnership come from Product Config's
 * Trade and Partnership lists (productConfig.ts), not from whatever the seed
 * companies happen to carry. "None" leads both — the only way to ask for
 * companies with no value set (the same sentinel as Question Bank's NO_QUIZ). */
export const NO_INDUSTRY = "None";
export const NO_PARTNERSHIP = "None";
export function industryFilterOptions(trades: string[] = DEFAULT_TRADES): string[] {
  return [NO_INDUSTRY, ...trades];
}
export function partnershipFilterOptions(partnerships: string[] = DEFAULT_PARTNERSHIPS): string[] {
  return [NO_PARTNERSHIP, ...partnerships];
}

/** A multi-value filter matches an empty field only via its "None" option. */
export function matchesTags(values: string[], picked: string[], none: string): boolean {
  return values.length ? values.some((v) => picked.includes(v)) : picked.includes(none);
}

/* ───────────────── Pricing (Default Rates, per seat) ─────────────────
 * Section 21.3: set per Tier, per cycle, per currency. A rate is quoted in the
 * unit its own cycle bills in: a Monthly rate is per seat per MONTH, an Annual
 * one per seat per YEAR, priced at ten months' worth (two months free for
 * paying up front). `monthlyRate` puts the two on one scale. Every tier is a
 * paid plan; whether a company is actually billed is a matter of STATUS, not tier
 * (see isBilledStatus) — a trialing company is on a plan it doesn't pay for. */
export const BILLING_CYCLES: BillingCycle[] = ["Monthly", "Annual"];
export const CURRENCIES: Currency[] = ["USD", "CAD"];

export const DEFAULT_RATES: Record<
  Tier,
  Record<BillingCycle, Record<Currency, number>>
> = {
  Essentials: {
    Monthly: { USD: 30, CAD: 40 },
    Annual: { USD: 300, CAD: 400 },
  },
  Growth: {
    Monthly: { USD: 40, CAD: 53 },
    Annual: { USD: 400, CAD: 530 },
  },
  Professional: {
    Monthly: { USD: 50, CAD: 67 },
    Annual: { USD: 500, CAD: 670 },
  },
};

/** A cycle-native per-seat rate expressed per month, so an annual rate can be
 *  compared with a monthly one or summed into a monthly-equivalent total. */
export function monthlyRate(rate: number, cycle: BillingCycle): number {
  return cycle === "Annual" ? rate / 12 : rate;
}

/** The published rate, falling back to USD for a currency the table doesn't
 *  price — those are set by hand on the company, not defaulted. */
export function defaultRate(tier: Tier, cycle: BillingCycle, currency: Currency): number {
  const byCurrency = DEFAULT_RATES[tier][cycle];
  return byCurrency[currency] ?? byCurrency.USD;
}

export const CURRENCY_SYMBOL: Record<Currency, string> = { USD: "$", CAD: "CA$" };

/** The prefix to print an amount with. A currency with no symbol on file shows
 *  its code instead ("JPY 82.00") rather than an empty prefix. The separator is
 *  a NON-BREAKING space: the per-seat field renders the prefix as its own flex
 *  item, where a trailing ordinary space would collapse to "JPY82.00". */
export function currencySymbol(currency: Currency): string {
  return CURRENCY_SYMBOL[currency] ?? `${currency} `;
}

export const REGIONS = ["Headquarters", "North", "South", "East", "West", "Field Crews"];

// Small deterministic hash so derived demo data is stable per company.
function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

export type CompanyBilling = {
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  currency: Currency;
  signUp: SignUpChannel;
  payment: PaymentCollection;
  /** Per seat, in the unit `billingCycle` bills in (see DEFAULT_RATES). */
  ratePerSeat: number;
  seatsUsed: number;
  seatsTotal: number;
  /** Net seat movement across the account's WHOLE history, signed: positive if
   *  it took on seats, negative if it gave them up, 0 if it never moved. The
   *  table's Seat Changes column is date-scoped and sums getSeatEvents inside
   *  the selected range instead of reading this. */
  seatChange: number;
  nextBillingDate: string;
  createdOn: string;
  monthlyTotal: number;
  regions: { name: string; seats: number }[];
  /** Date a free trial ends, e.g. "Oct 27, 2026" (drives the purple
   *  "Free Trial Ends …" pill). */
  trialEndsOn: string;
  /** Effective date of a cancellation, e.g. "Aug 27, 2026". */
  cancelsOn: string;
  /** True while `cancelsOn` is still in the future ("Cancels Aug 27, 2026");
   *  false once that date has passed ("Cancelled"). */
  cancelScheduled: boolean;
  /** Why the subscription was cancelled — shown on the status pill's hover.
   *  "" when no reason was given. */
  cancellationReason: string;
  /** True while a cancellation is scheduled and not yet in effect — even when
   *  an unpaid invoice outranks it and the status reads Past Due / Locked. */
  cancelling: boolean;
  /** How many days the oldest unpaid invoice is past its due date (Past Due
   *  and Locked accounts; 0 otherwise). */
  daysPastDue: number;
  /** "YYYY-MM-DD" due date of that invoice, "" when nothing is overdue. */
  pastDueSince: string;
  /** The day the dashboard locks (Past Due) or locked (Locked), "" otherwise:
   *  the first day more than LOCK_AFTER_DAYS past due. */
  locksOn: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* Every company date the UI prints carries its year — "Aug 27, 2026", not
 * "Aug 27" (Figma 652:925). One formatter/parser pair so the status pills, the
 * Canceled On / Trial End Date columns and the stored `cancelsOn` all agree. */
function fmtDate(d: Date): string {
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}
function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}
/** Reads a "Mon D, YYYY" string back into a Date; null if it isn't one. */
function parseDate(s: string): Date | null {
  const m = /^([A-Za-z]{3})\w* (\d{1,2}), (\d{4})$/.exec(s.trim());
  const mo = m ? MONTHS.indexOf(m[1]) : -1;
  return m && mo >= 0 ? new Date(Number(m[3]), mo, Number(m[2])) : null;
}
/** Reads a local "YYYY-MM-DD" into a Date; null if it isn't one. */
function parseIso(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

/* The next billing boundary. Everyone bills on the 1st (Section 21.5): a
 * monthly plan at the next 1st of a month, an annual plan once a year on the
 * 1st of its renewal month — the month after the company was created, when
 * its first full charge landed. A cycle-end cancellation takes effect here. */
export function nextCycleBoundary(c: Company, cycle: BillingCycle): Date {
  const today = appToday();
  if (cycle === "Monthly") return new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const renewMonth = (companyCreatedDate(c).getMonth() + 1) % 12;
  const thisYear = new Date(today.getFullYear(), renewMonth, 1);
  return thisYear > today ? thisYear : new Date(today.getFullYear() + 1, renewMonth, 1);
}

export function getCompanyBilling(c: Company): CompanyBilling {
  const h = hash(c.id);

  // Tier says which PLAN a company is on, never whether it pays — so a trial or
  // a complimentary grant is a status the record carries explicitly, and seed
  // companies without one fall to the paying spread.
  const declared: SubscriptionStatus =
    c.status ?? (h % 17 === 0 ? "Cancelled" : h % 7 === 0 ? "Past Due" : "Active");

  // A Free Access grant past its end date reads "Free Access Ended" even if the
  // record still says "Free Access" — the date is the source of truth once set.
  const today = appToday();
  const accessEnd = c.freeAccessEndDate ? parseIso(c.freeAccessEndDate) : null;
  const freeAccessEnded = declared === "Free Access" && !!accessEnd && accessEnd < today;

  const billingCycle: BillingCycle = c.billingCycle ?? (h % 3 === 0 ? "Annual" : "Monthly");

  // A cancellation set through the UI carries its own effective date. Seed data
  // alternates between the two cases, and both sit on a cycle boundary: a
  // scheduled one on the company's NEXT boundary, an ended one on a past 1st.
  // Either way the DATE decides which pill shows, so a stored cancelsOn that
  // has since passed reads "Cancelled".
  const hx = hash(c.id + "cancel");
  const cancelsOn =
    c.cancelsOn ??
    // `>>>`, not `>>`: hash is unsigned, and a signed shift past 2^31 would
    // flip the offset's sign.
    fmtDate(
      // A seed that declares "Cancelled" without a date is the scheduled case.
      c.status === "Cancelled" || hx % 2 === 0
        ? nextCycleBoundary(c, billingCycle)
        : new Date(today.getFullYear(), today.getMonth() - (1 + ((hx >>> 3) % 13)), 1),
    );
  const cancelScheduled = (parseDate(cancelsOn)?.getTime() ?? 0) > today.getTime();
  const cancelling = declared === "Cancelled" && cancelScheduled;

  // The oldest unpaid invoice decides the status. Its due date is stored once
  // something has moved the declared status on; seed data derives it from a
  // declared "Past Due" / "Locked": 1-45 days past due, so about a third of
  // them have already locked. A declared "Locked" is always past the lock.
  // Salted — the sequential CO-nnn ids leave `h` too correlated to spread.
  const seedOverdue = isOverdueStatus(declared);
  let seedDays = 1 + (hash(c.id + "overdue") % (LOCK_AFTER_DAYS + 15));
  if (declared === "Locked" && seedDays <= LOCK_AFTER_DAYS) seedDays += LOCK_AFTER_DAYS;
  const dueDate = c.pastDueSince
    ? parseIso(c.pastDueSince)
    : seedOverdue
    ? addDays(today, -seedDays)
    : null;
  const daysPastDue = dueDate ? Math.max(0, Math.round((today.getTime() - dueDate.getTime()) / 86400000)) : 0;
  // Paying returns the company to whatever it was underneath — Active, or a
  // cancellation still counting down. An unpaid invoice only outranks those
  // two; a trial, a grant or an ended cancellation is no longer billing.
  const underlying: SubscriptionStatus = seedOverdue ? "Active" : declared;
  const overdue =
    daysPastDue > 0 && (underlying === "Active" || (underlying === "Cancelled" && cancelScheduled));

  const status: SubscriptionStatus = freeAccessEnded
    ? "Free Access Ended"
    : overdue
    ? daysPastDue > LOCK_AFTER_DAYS
      ? "Locked"
      : "Past Due"
    : underlying;
  const pastDueSince = overdue && dueDate ? isoDate(dueDate) : "";
  // The first day more than LOCK_AFTER_DAYS past due (day 61 of the invoice).
  const locksOn = overdue ? fmtDate(addDays(today, LOCK_AFTER_DAYS + 1 - daysPastDue)) : "";
  const currency: Currency = c.currency ?? (h % 4 === 0 ? "CAD" : "USD");
  // A partner-referred company came in through the sales team; the rest split
  // between signing themselves up and being set up internally. `.length`, not
  // the array itself — an empty array is truthy, which once made every seed
  // company Internal.
  const signUp: SignUpChannel =
    c.signUp ??
    (c.partnership.length > 0 ? "Internal Sign-Up" : h % 2 === 0 ? "Self Sign-Up" : "Internal Sign-Up");
  const payment: PaymentCollection =
    c.payment ?? (signUp === "Internal Sign-Up" && h % 3 === 1 ? "Invoice" : "Automatic");

  // No tier means no plan and so no rate — Price reads "—" for those anyway.
  const ratePerSeat = c.ratePerSeat ?? (c.tier ? defaultRate(c.tier, billingCycle, currency) : 0);
  const seatsTotal = c.seats;
  const seatsUsed = c.seatsUsed ?? Math.max(1, Math.min(seatsTotal, Math.round(seatsTotal * (0.55 + (h % 35) / 100))));
  // Net across the account's whole history. The Seat Changes column shows only
  // what falls inside the page's Date Range and computes its own figure.
  const seatChange = getTotalSeatChange(c);

  // Monthly-equivalent: an annual rate is a yearly figure, so it is divided
  // back down before it joins a "per month" total.
  const monthlyTotal =
    status === "Active" ? monthlyRate(ratePerSeat, billingCycle) * seatsTotal : 0;

  // Everyone bills on the 1st (Section 21.5) — the next cycle boundary, in
  // full ("Nov 1, 2026") so a cancellation can store it as its date.
  const nextBillingDate =
    status === "Free Trial"
      ? "Trial — no invoice"
      : status === "Trial Expired"
      ? "Trial ended — no access"
      : status === "Free Access"
      ? "Free Access — no invoice"
      : status === "Free Access Ended"
      ? "Free Access ended — no access"
      : status === "Cancelled"
      ? "Cancelled"
      : status === "Pending Payment Setup"
      ? "Awaiting payment method"
      : fmtDate(nextCycleBoundary(c, billingCycle));

  // Deterministic creation date, counted back from the REAL current date so the
  // Companies page's Date Range presets (Last 7/30/90 days…) always have
  // companies in range: about half land in the last 30 days, a quarter in the
  // last 90, and the rest reach back ~3 years. Salted — the sequential CO-nnn
  // ids leave `h` itself too correlated to spread these buckets.
  const created = companyCreatedDate(c);
  const createdOn = `${MONTHS[created.getMonth()]} ${created.getDate()}, ${created.getFullYear()}`;

  // Region split — distribute used seats across 1–3 regions deterministically.
  const regionCount = 1 + (h % 3);
  const regions: { name: string; seats: number }[] = [];
  let remaining = seatsTotal;
  for (let i = 0; i < regionCount; i++) {
    const last = i === regionCount - 1;
    const give = last ? remaining : Math.max(1, Math.round(seatsTotal / regionCount));
    const seats = Math.min(remaining, give);
    regions.push({ name: REGIONS[(h + i) % REGIONS.length], seats });
    remaining -= seats;
    if (remaining <= 0) break;
  }

  // Status-pill dates sit on the right side of "today": a trial that is still
  // running ends in the future, and a cancellation is either still scheduled
  // (future) or already in effect (past).
  // Salted: the sequential CO-nnn ids leave `h`'s high bits too correlated, so
  // reusing them here lands every trial on the same day.
  const ht = hash(c.id + "trial");
  // A running trial ends in the future; an expired one ended in the past. Both
  // carry a real date — "Trial Expired" is a trial that HAS an end date, not
  // one without.
  // A trial started in the wizard stores its end date; the preview printed the
  // same one. Seed trials end within a default trial length of today.
  const storedTrialEnd = c.trialEndDate ? parseIso(c.trialEndDate) : null;
  const trialEndsOn = storedTrialEnd
    ? fmtDate(storedTrialEnd)
    : declared === "Trial Expired"
    ? fmtDate(addDays(today, -(1 + (ht % 90))))
    // Within the LIVE B2B trial length (Product Config), so a shorter trial
    // never shows a seed ending further out than a trial can run.
    : fmtDate(addDays(today, 1 + (ht % Math.max(1, getB2BConfig().trialDays))));
  // Why the subscription ended — set by the Cancel Subscription flow, where it
  // is optional. None picked is none: there is no stand-in reason.
  const cancellationReason = c.cancellationReason ?? "";

  return {
    status,
    billingCycle,
    currency,
    signUp,
    payment,
    ratePerSeat,
    seatsUsed,
    seatsTotal,
    seatChange,
    nextBillingDate,
    createdOn,
    monthlyTotal,
    regions,
    trialEndsOn,
    cancelsOn,
    cancelScheduled,
    cancellationReason,
    cancelling,
    daysPastDue,
    pastDueSince,
    locksOn,
  };
}

/* Status pill shown in the Manage Companies table (Figma 109:1237, labels
 * re-synced from 652:925). Maps a subscription status to a colour tone and the
 * label to print. Pills that carry a date print it in full — the year matters
 * when a cancellation or a trial end is months out. Both ENDED states (Trial
 * Ended, Free Access Ended) and both CANCELLED ones (still scheduled, already
 * in effect) share the grey tone: they all mean "no access", so the tone reads
 * as the outcome and the label supplies the detail. */
export type StatusPillTone = "green" | "red" | "yellow" | "grey" | "purple" | "secondary";

export function getStatusPill(billing: CompanyBilling): { tone: StatusPillTone; label: string } {
  switch (billing.status) {
    case "Active":
      return { tone: "green", label: "Active" };
    // Yellow means overdue and nothing else: the company still has everything,
    // and the pill says when that stops.
    case "Past Due":
      return { tone: "yellow", label: `Past Due · Locks ${billing.locksOn}` };
    case "Locked":
      return { tone: "red", label: "Locked" };
    case "Pending Payment Setup":
      return { tone: "red", label: "Pending Payment Setup" };
    // Purple, not yellow — yellow is reserved for Past Due.
    case "Free Trial":
      return { tone: "purple", label: `Free Trial Ends ${billing.trialEndsOn}` };
    case "Trial Expired":
      return { tone: "grey", label: "Trial Ended" };
    case "Free Access":
      return { tone: "secondary", label: "Free Access" };
    case "Free Access Ended":
      return { tone: "grey", label: "Free Access Ended" };
    case "Cancelled":
      return billing.cancelScheduled
        ? { tone: "grey", label: `Cancels ${billing.cancelsOn}` }
        : { tone: "grey", label: "Cancelled" };
    default:
      return { tone: "grey", label: billing.status };
  }
}

/** One seat movement: how many seats the company took on or gave up, and when.
 *  A company only ever moves one way, so every event for a given company shares
 *  a sign — narrowing the Date Range shows fewer movements, never a direction
 *  the account never went. */
export type SeatEvent = { date: string; delta: number };

/* Seat movements over the last two years, so the Companies page's Date Range
 * selector has something real to narrow: the Seat Changes column sums the
 * events inside the selected window, and a window containing none reads "—".
 * Roughly a sixth of accounts never moved at all and have no events.
 *
 * `>>>`, not `>>`: hash is unsigned, and a signed shift past 2^31 goes negative
 * and would flip a growing account into a shrinking one. */
export function getSeatEvents(company: Company): SeatEvent[] {
  /* An account still waiting on its payment method has never billed a seat. It
     holds exactly the seats it was created with, so there is no movement to
     report and every seat-derived figure reads empty.

     This reads the DECLARED status rather than getCompanyBilling's: that
     function calls getTotalSeatChange, so asking it here would recurse. Nothing
     derives "Pending Payment Setup" anyway — it is only ever set explicitly. */
  if (company.status === "Pending Payment Setup") return [];
  const h = hash(company.id + "seatchange");
  const bucket = h % 6;
  if (bucket === 0) return [];
  const direction = bucket === 1 ? -1 : 1;
  const count = 2 + ((h >>> 3) % 5);
  // Counted back from today, the clock the Date Range presets use too.
  const today = appToday();
  return Array.from({ length: count }, (_, i) => {
    const hi = hash(`${company.id}seat${i}`);
    /* The newest movement lands inside the last three weeks so the default
       Last 30 Days window has something to report for most accounts; the rest
       reach back about two years, so widening the range genuinely adds to the
       figure rather than just repeating it. */
    const daysAgo = i === 0 ? (hi >>> 2) % 21 : 21 + ((hi >>> 2) % 700);
    return {
      date: fmtDate(addDays(today, -daysAgo)),
      delta: direction * (1 + ((hi >>> 5) % 8)),
    };
  });
}

/** Net seat movement across a company's whole history — the range-independent
 *  figure. The table's Seat Changes column sums only the events inside the
 *  selected Date Range instead; see seatChangeIn in CompaniesPage. */
export function getTotalSeatChange(company: Company): number {
  return getSeatEvents(company).reduce((n, e) => n + e.delta, 0);
}

/* Detail behind a status pill, shown on hover (the shared `data-tip` tooltip).
 * Only the statuses that carry a "why" or a "what happens next" have one; the
 * rest return null and the pill stays a plain label. */
export function getStatusTip(billing: CompanyBilling): string | null {
  switch (billing.status) {
    case "Past Due":
      return `${billing.daysPastDue} ${billing.daysPastDue === 1 ? "day" : "days"} past due. The dashboard locks on ${billing.locksOn} if the invoice stays unpaid`;
    case "Locked":
      return `${billing.daysPastDue} days past due. The dashboard has been locked since ${billing.locksOn} and unlocks when the invoice is paid`;
    // No reason given, no hover.
    case "Cancelled":
      return billing.cancellationReason ? `Reason: ${billing.cancellationReason}` : null;
    default:
      return null;
  }
}

/* "Cancelled On" column (Manage Companies) — the date a subscription actually
 * ended. Only set once cancellation has taken effect; a subscription that's
 * merely scheduled to cancel ("Cancels …") hasn't ended yet, so it reads
 * "—" here until that date passes. */
export function getCanceledOn(billing: CompanyBilling): string {
  if (billing.status === "Cancelled" && !billing.cancelScheduled) return billing.cancelsOn;
  return "—";
}

/* Effective date of a cancellation taken "at the end of the current billing
 * cycle" — the company's next cycle boundary (nextBillingDate), as a full
 * "Mon D, YYYY" so the stored `cancelsOn` can be compared against today. */
export function getCancelEffectiveDate(billing: CompanyBilling): string {
  if (parseDate(billing.nextBillingDate)) return billing.nextBillingDate;
  const today = appToday();
  return fmtDate(new Date(today.getFullYear(), today.getMonth() + 1, 1));
}

/* "Trial End Date" column (Manage Companies) — only meaningful while a
 * company is actually on a Free Trial; every other status reads "—". */
export function getTrialEndDate(billing: CompanyBilling): string {
  return billing.status === "Free Trial" ? billing.trialEndsOn : "—";
}

/* "Dashboard Last Access" column (Manage Companies) — the last time a Manager
 * or Admin at the company viewed the B2B Dashboard. Deterministic per company;
 * roughly 1 in 6 accounts have never logged into the dashboard (null). */
/* The day a company was created: the wizard's own stamp when it has one, and
 * otherwise a date derived from the id — bucketed so the Companies page's Date
 * Range presets (Last 7/30/90 days…) always have companies in range. About half
 * land in the last 30 days, a quarter in the last 90, the rest reach back about
 * three years. Salted, because the sequential CO-nnn ids leave the plain hash
 * too correlated to spread the buckets. */
export function companyCreatedDate(c: Company): Date {
  if (c.createdAt) {
    const [y, m, d] = c.createdAt.split("-").map(Number);
    if (y && m && d) return new Date(y, m - 1, d);
  }
  const hc = hash(c.id + "age");
  const bucket = hc % 4;
  const daysBack =
    bucket <= 1 ? (hc >>> 3) % 30 : bucket === 2 ? 30 + ((hc >>> 3) % 60) : 90 + ((hc >>> 3) % 1000);
  return addDays(appToday(), -daysBack);
}

export function getDashboardLastAccessDays(company: Company): number | null {
  // An account still waiting on its payment method has never reached the
  // dashboard — there is nothing to sign in to yet — so it has no Last Access.
  if (company.status === "Pending Payment Setup") return null;
  const h = hash(company.id + "dashboard");
  if (h % 6 === 0) return null;
  const days = 1 + (h % 60);
  // Never further back than the company has existed: one created through the
  // wizard (a few days ago, or today) hasn't opened the dashboard since before
  // it was made.
  if (company.createdAt && days > daysSince(companyCreatedDate(company))) return null;
  return days;
}

/** Whole days from a past date to today. */
function daysSince(d: Date): number {
  return Math.round((appToday().getTime() - d.getTime()) / 86400000);
}

/* Whether the company has ever been on a paid Subscription — and so has
 * Stripe invoices to look at (View Invoices), whatever its status now. A
 * running or cancelled subscription says so itself; a Free Access grant, a
 * Pending reactivation or the like carries the stored flag. A trial or grant
 * from the start, or a Pending company that never converted, has none. */
export function hasSubscriptionHistory(company: Company): boolean {
  if (company.subscribedBefore) return true;
  const status = getCompanyBilling(company).status;
  return status === "Active" || isOverdueStatus(status) || status === "Cancelled";
}

/* Delete Company is for a mistake caught before anything happened: a company
 * CREATED as Pending Payment Setup, still pending, with no employees but its
 * (invited) account holder. A trial, grant or cancelled account that moved
 * into Pending has a history, so it never gets Delete. */
export function canDeleteCompany(company: Company): boolean {
  return (
    !!company.createdPending &&
    !hasSubscriptionHistory(company) &&
    getCompanyBilling(company).status === "Pending Payment Setup" &&
    getCompanyUsers(company).every((u) => u.role === "Account Holder")
  );
}

export function getDashboardLastAccess(company: Company): string {
  // Not "Never": the dashboard doesn't exist for it yet, so the cell is empty.
  if (company.status === "Pending Payment Setup") return "—";
  const days = getDashboardLastAccessDays(company);
  if (days === null) return "Never";
  if (days === 0) return "Today";
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

/* "Price" column (Manage Companies) — the per-seat rate a company pays, same
 * value shown on its Manage Subscription page. Only meaningful while the
 * subscription actually bills; a trial or a complimentary grant reads "—". */
export function getCompanyPriceValue(company: Company): number | null {
  const billing = getCompanyBilling(company);
  return isBilledStatus(billing.status) ? billing.ratePerSeat : null;
}

/* Change Account Holder. The picked employee becomes the holder: the company's
 * email, contact name and phone become theirs, and the roster lists them once,
 * as "Account Holder". The old holder either stays on as an Admin ("change")
 * or leaves the company's roster entirely ("replace"). */
export function changeAccountHolder(
  c: Company,
  newHolderId: string,
  mode: "change" | "replace",
): Company {
  const roster = getCompanyUsers(c);
  const next = roster.find((u) => u.id === newHolderId);
  if (!next) return c;
  const phone = companyUserPhone(c, next);
  const updated = roster
    .filter((u) => !(mode === "replace" && u.role === "Account Holder"))
    .map((u): CompanyUser =>
      u.id === next.id
        ? { ...u, role: "Account Holder" }
        : u.role === "Account Holder"
        ? { ...u, role: "Admin" }
        : u,
    );
  // The holder leads the roster, the way a derived one does.
  updated.sort((a, b) => Number(b.role === "Account Holder") - Number(a.role === "Account Holder"));
  return { ...c, email: next.email, contactName: next.name, phone, roster: updated };
}

/* "Assigned CSM" / "Assigned Sales Rep" columns. Both are OPTIONAL: the
 * wizard stores an explicit choice, and an account that has not been handed
 * to anyone yet has none — those cells read "—". Seed companies get a
 * deterministic owner, except for a slice left deliberately unassigned so the
 * blank state is visible in the table (same shape as getCompanyPhone).
 * Both return "" for unassigned; callers render the dash. */
/* ── Company website ──
 * Mandatory on Company Details and unique across every company. Uniqueness
 * compares the bare host + path: protocol, "www.", case and a trailing slash
 * don't make two websites different ("https://www.Acme.com/" = "acme.com"). */
export function normalizeWebsite(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/+$/, "");
}
const WEBSITE_RE = /^(https?:\/\/)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(:\d{1,5})?(\/[^\s]*)?$/i;
/** A message when a non-empty website isn't a valid address, else null. */
export function websiteFormatError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  return WEBSITE_RE.test(v) ? null : "Enter a valid website, like acme.com";
}
/** The website on record, or — for seed companies, which predate the field —
 *  the account email's domain. */
export function getCompanyWebsite(company: Company): string {
  if (company.website) return company.website;
  const domain = company.email.split("@")[1];
  return domain ? `www.${domain}` : "";
}
/** The other company already using this website, if any. */
export function companyWithWebsite(
  raw: string,
  list: Company[],
  exceptId?: string,
): Company | undefined {
  const key = normalizeWebsite(raw);
  if (!key) return undefined;
  return list.find((c) => c.id !== exceptId && normalizeWebsite(getCompanyWebsite(c)) === key);
}

export function getAssignedCsm(company: Company): string {
  if (company.assignedCsm) return company.assignedCsm;
  const h = hash(company.id + "csm");
  return h % 4 === 0 ? "" : CSM_OPTIONS[h % CSM_OPTIONS.length];
}

/* The account holder's phone. The create/edit wizard captures one; seed
 * companies mostly have nothing on file, so about two in three get a
 * deterministic number and the rest stay blank — the user-details hover card
 * drops its Phone row entirely when there is none (Figma 436:572). */
export function getCompanyPhone(company: Company): string {
  if (company.phone) return company.phone;
  const h = hash(company.id + "phone");
  if (h % 3 === 0) return "";
  return `+1 (${212 + (h % 700)}) 555-01${String(h % 100).padStart(2, "0")}`;
}

export function getAssignedSalesRep(company: Company): string {
  if (company.assignedSalesRep) return company.assignedSalesRep;
  const h = hash(company.id + "rep");
  return h % 3 === 0 ? "" : SALES_REP_OPTIONS[h % SALES_REP_OPTIONS.length];
}

export function getCompanyPrice(company: Company): string {
  const rate = getCompanyPriceValue(company);
  if (rate === null) return "—";
  return `${getCompanyBilling(company).currency} ${rate.toFixed(2)}`;
}

/* ── Outstanding balance ──
 * What a company still owes at the moment it cancels. Cancelling ends the
 * SUBSCRIPTION, not the debt: an invoice that already went unpaid stays
 * payable, and seats added during the current cycle are still billed on the
 * final invoice. Both are derived rather than stored — same as every other
 * billing figure in this module.
 *
 * Only a billed account can owe anything. A trial or a Free Access grant was
 * never invoiced, so its balance is zero. */
export type OutstandingBalance = {
  currency: Currency;
  /** An invoice past its due date and still unpaid. Only a Past Due or Locked
   *  account carries one; it is one cycle's recurring charge. */
  overdue: number;
  /** How overdue that invoice is, for the row's subtext. 0 when none. */
  daysPastDue: number;
  /** Seats added this cycle — still billed, prorated, on the final invoice.
   *  Seats REMOVED create no credit here, so this never goes negative. */
  pendingSeats: number;
  pendingSeatCharge: number;
  /** overdue + pendingSeatCharge. Zero means nothing is owed. */
  total: number;
};

/* Seats added inside the CURRENT billing cycle — the ones that land, prorated,
 * on the final invoice. `billing.seatChange` is the account's whole-history net
 * movement, a much larger number and the wrong one to bill against, so this
 * sums the seat EVENTS inside the cycle instead.
 *
 * The window is the cycle's own LENGTH counted back from today: ~30 days for a
 * monthly plan, a year for an annual one.
 *
 * Removals are ignored: giving up seats produces no charge to collect. */
function seatsAddedThisCycle(company: Company, billing: CompanyBilling): number {
  const today = appToday();
  const cycleDays = billing.billingCycle === "Annual" ? 365 : 30;
  const cycleStart = addDays(today, -cycleDays);
  return getSeatEvents(company).reduce((sum, e) => {
    if (e.delta <= 0) return sum;
    const d = new Date(e.date);
    return Number.isNaN(d.getTime()) || d < cycleStart ? sum : sum + e.delta;
  }, 0);
}
export function getOutstandingBalance(company: Company): OutstandingBalance {
  const billing = getCompanyBilling(company);
  const empty = {
    currency: billing.currency,
    overdue: 0,
    daysPastDue: 0,
    pendingSeats: 0,
    pendingSeatCharge: 0,
    total: 0,
  };
  if (!isBilledStatus(billing.status)) return empty;

  // The unpaid invoice is one cycle's recurring total — ratePerSeat is quoted
  // in the cycle's own unit, so rate x seats is that cycle's charge.
  const overdue = isOverdueStatus(billing.status) ? billing.ratePerSeat * company.seats : 0;
  const daysPastDue = isOverdueStatus(billing.status) ? billing.daysPastDue : 0;
  const pendingSeats = seatsAddedThisCycle(company, billing);
  const pendingSeatCharge = pendingSeats * billing.ratePerSeat;

  return {
    currency: billing.currency,
    overdue,
    daysPastDue,
    pendingSeats,
    pendingSeatCharge,
    total: overdue + pendingSeatCharge,
  };
}

// Deterministic fake Stripe customer id, stable per company — stands in for
// the real id Stripe would assign when a subscription is created.
const CUS_ID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export function getStripeCustomerId(company: Company): string {
  let seed = hash(company.id);
  let id = "";
  for (let i = 0; i < 14; i++) {
    id += CUS_ID_CHARS[seed % CUS_ID_CHARS.length];
    seed = (seed * 1664525 + 1013904223) >>> 0;
  }
  return `cus_${id}`;
}

const FIRST =["James", "Maria", "David", "Sarah", "Michael", "Jessica", "Robert", "Linda", "Carlos", "Emily", "Daniel", "Ashley", "Kevin", "Tonya", "Brian", "Nicole"];
const LAST = ["Rodriguez", "Thompson", "Nguyen", "Patel", "Johnson", "Martinez", "Williams", "Brown", "Garcia", "Davis", "Miller", "Wilson", "Anderson", "Lee", "Walker", "Hall"];

/* "U-9" + the company's digits + the roster index — unique across companies
   (index is a single digit; rosters cap at 8) and outside the hand-authored
   users.ts id range, so the two namespaces never collide. */
function companyUserId(c: Company, i: number): string {
  return `U-9${c.id.replace(/\D/g, "").padStart(3, "0")}${i}`;
}

/* Company employees are generated, not part of the Manage Users roster, but
   their profile links must still resolve. This finds the employee behind a
   companyUserId and rebuilds them as a full User record for the standalone
   `?profile=` page (deterministic, like everything else derived here). */
/** A company employee's phone. The account holder's is the one on the
 *  company record when it has one; everyone else's is derived. */
export function companyUserPhone(c: Company, u: CompanyUser): string {
  if (u.email === c.email && c.phone) return c.phone;
  const h = hash(u.id + u.email);
  return `+1 (${212 + (h % 700)}) 555-01${String(h % 100).padStart(2, "0")}`;
}

/** True once a company's cancellation has taken effect (the plain
 *  "Cancelled" pill). A scheduled one ("Cancels <date>") still runs, as do
 *  every other status. Its employees then drop the Company Plan and show their
 *  own B2C status, or "—" (PRD-656). */
export function companyPlanEnded(c: Company): boolean {
  const b = getCompanyBilling(c);
  return b.status === "Cancelled" && !b.cancelScheduled;
}

/** A company employee's own B2C plan, shown once the company's plan has
 *  ended. Most have none (Starter, "—"); a deterministic few pay for a
 *  personal Stripe Subscription, so the cancelled-company example shows both. */
function ownPlanAfterCompany(h: number, today: Date): Partial<User> {
  if (h % 3 !== 0) return { subscriptionStatus: "Starter" };
  return {
    subscriptionStatus: "Subscriber",
    platform: "Stripe",
    cycle: "Monthly",
    renewsOn: isoDate(addDays(today, 1 + (h % 30))),
  };
}

/** A company employee as a Users-roster user. Every B2B user is on their
 *  company's plan until its cancellation takes effect; dates count back from
 *  the real today like the hand-authored roster's. An invite nobody has
 *  accepted has no last access. */
function companyUserAsUser(c: Company, u: CompanyUser): User {
  const h = hash(u.id + u.email);
  const today = appToday();
  const daysAgo = (n: number) => isoDate(addDays(today, -n));
  const plan: Partial<User> = companyPlanEnded(c) ? ownPlanAfterCompany(h, today) : { subscriptionStatus: "Company Plan" };
  const isLead = u.role === "Account Holder" || u.role === "Admin" || u.role === "Manager";
  const seen = /^(\d+)d ago$/.exec(u.lastActive);
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: companyUserPhone(c, u),
    emailVerified: true,
    phoneVerified: h % 3 !== 0,
    userType: "B2B",
    companyName: c.name,
    role: u.role === "Account Holder" ? "Admin" : u.role,
    subscriptionStatus: "Company Plan",
    ...plan,
    joinedOn: daysAgo(120 + (h % 700)),
    lastAccess: seen ? daysAgo(Number(seen[1])) : "",
    ...(isLead && seen ? { dashboardLastAccess: daysAgo((h % 20) + 1) } : {}),
  };
}

/** Every company's employees, as Users-roster users — the live roster
 *  (users.ts) lists them beside the hand-authored learners. */
export function companyEmployeesAsUsers(list: Company[]): User[] {
  return list.flatMap((c) => getCompanyUsers(c).map((u) => companyUserAsUser(c, u)));
}

export function findCompanyUserProfile(id: string): User | null {
  if (!/^U-9\d{4}$/.test(id)) return null;
  for (const c of liveCompanies) {
    const u = getCompanyUsers(c).find((x) => x.id === id);
    if (u) return companyUserAsUser(c, u);
  }
  return null;
}

export function getCompanyUsers(c: Company): CompanyUser[] {
  // A roster someone has edited (Change Account Holder) is stored as edited.
  if (c.roster) return c.roster;
  const billing = getCompanyBilling(c);
  // A company created waiting on its payment method has nobody in it yet but
  // the account holder it was set up for (invited, not yet signed in).
  const brandNew = c.createdPending && billing.status === "Pending Payment Setup";
  const h = hash(c.id);
  const count = brandNew ? 1 : Math.max(1, Math.min(8, billing.seatsUsed));
  const domain = c.email.includes("@") ? c.email.split("@")[1] : "company.com";
  const users: CompanyUser[] = [];
  for (let i = 0; i < count; i++) {
    const fn = FIRST[(h + i * 5) % FIRST.length];
    const ln = LAST[(h + i * 7) % LAST.length];
    const role: CompanyRole =
      i === 0 ? "Account Holder" : i <= 2 && count > 3 ? (i === 1 ? "Admin" : "Manager") : "Employee";
    const status: CompanyUser["status"] = i === 0 ? (brandNew && !c.existingAdminId ? "Invited" : "Active") : (h + i) % 9 === 0 ? "Invited" : (h + i) % 13 === 0 ? "Deactivated" : "Active";
    users.push({
      id: companyUserId(c, i),
      // The holder is the person the record names, when it names one.
      name: i === 0 && c.contactName ? c.contactName : `${fn} ${ln}`,
      email: i === 0 ? c.email : `${fn.toLowerCase()}.${ln.toLowerCase()}@${domain}`,
      role,
      region: billing.regions[(h + i) % billing.regions.length]?.name ?? REGIONS[0],
      seat: "Assigned",
      status,
      // Within the last 45 days — the same spread as the Users roster's own
      // learners, so neither group crowds the top of a Last Access sort.
      lastActive: status === "Invited" ? "—" : `${(h + i * 3) % 45 + 1}d ago`,
    });
  }
  return users;
}
