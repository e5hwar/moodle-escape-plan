import { useDsText, getDesignSystem } from "../designSystem";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BILLING_CYCLES,
  currencySymbol,
  CURRENCY_SYMBOL,
  DEFAULT_RATES,
  TAX_STATUSES,
  COMPANY_SIZES,
  TIERS,
  CSM_OPTIONS,

  getAssignedCsm,
  getCompanyWebsite,
  companyWithWebsite,
  websiteFormatError,
  useLiveCompanies,

  getAssignedSalesRep,
  SALES_REP_OPTIONS,
  defaultRate,
  getCompanyBilling,
  isOverdueStatus,
  hasSubscriptionHistory,
  monthlyRate,
  newPaymentLink,
  appToday,
  isoDate,
  trialEndFrom,
  todayStamp,
  type BillingCycle,
  type CompanyBilling,
  type CompanySize,
  type Company,
  type Currency,
  type PaymentCollection,
  type TaxStatus,
  type Tier,
} from "../data/companies";
import { COUNTRIES } from "../data/countries";
import { NoteCard } from "./NoteCard";
import { SelectUsersModal } from "./SelectUsersModal";
import { patchUser, useUser } from "../data/users";
import { lookupZip } from "../data/zipcodes";
import { zipFormatError, zipRequired } from "../data/postalCodes";
import { CheckIcon, CopyIcon, DropdownCaretIcon, TreeAddIcon, RemoveRowIcon, RowExternalLinkIcon } from "./icons";
import { ConfirmCard, type ConfirmField } from "./ConfirmCard";
import { MultiSelectTags } from "./MultiSelectTags";
import { DropdownSearch } from "./SearchPanelParts";
import { Stepper } from "./Stepper";
import { LimitError } from "./CharCount";
import { LimitedInput } from "./LimitedInput";
import { NAME_MAX, isOver } from "../data/fieldLimits";
import { Dropdown } from "./Dropdown";
import { SelectField } from "./SelectField";
import { PhoneField } from "./PhoneField";
import { WizardStepRail, useWizardStepStatuses } from "./WizardStepRail";
import { leave, useMovedPast, useTouchedKeys } from "./fieldFlags";
import { useEdgeLineGate, WizardGateEdges } from "./wizardGate";
import { DateField, type DateShortcut } from "./DateField";
import { NO_CHANGES_TIP, PrmModal } from "./PrmModal";
import { draftKey, useLeaveGuard } from "./LeaveGuard";
import { CopiedToast } from "./CopiedToast";
import { useToast } from "./useToast";
import { LockedField } from "./CriteriaLock";
import { WizardKeyHint, useWizardEnterShortcut } from "./wizardKeys";
import { CURRENCY_INFO, currencyOptionFor, codeFromCurrencyOption } from "../data/currencies";
import { useB2BConfig } from "../data/productConfig";
import { writeClipboard } from "./CopyCells";

/* ─────────────── Constants ─────────────── */

// Address dropdown options (Figma 668:943 — searchable Country & State selects).
export const COUNTRY_OPTIONS = COUNTRIES;
export const US_STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado",
  "Connecticut", "Delaware", "Florida", "Georgia", "Hawaii", "Idaho",
  "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine",
  "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi",
  "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey",
  "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio",
  "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island", "South Carolina",
  "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia",
  "Washington", "West Virginia", "Wisconsin", "Wyoming",
];
export const CANADA_PROVINCES = [
  "Alberta", "British Columbia", "Manitoba", "New Brunswick",
  "Newfoundland and Labrador", "Northwest Territories", "Nova Scotia",
  "Nunavut", "Ontario", "Prince Edward Island", "Quebec", "Saskatchewan",
  "Yukon",
];
/* The State / Province picker's options for a country. A country with no list
 * here gets a free-text State field instead of a picker. */
const STATES_BY_COUNTRY: Record<string, string[]> = {
  "United States": US_STATES,
  Canada: CANADA_PROVINCES,
};
export function stateOptionsFor(country: string): string[] | null {
  return STATES_BY_COUNTRY[country] ?? null;
}

export type Plan = "free-trial" | "subscription" | "complimentary";
/** Kept as an alias so the billing-diff types read as "a plan you pay for";
 *  every Tier is one now that Free Trial / Free Access are statuses. */
type PaidTier = Tier;

// Snapshot of a company's existing paid subscription, used to diff against the
// edited values and preview the billing change.
type CurrentSub = {
  tier: PaidTier;
  cycle: BillingCycle;
  rate: number;
  seats: number;
  payment: PaymentCollection;
  currency: Currency;
  nextBillingDate: string;
};

/* Industries and Partnership options are Product Config's Trade and
 * Partnership lists, read live through useB2BConfig — see Step1Details. */

/* The assignable-owner lists moved to ../data/companies so the Companies
 * table's Assigned CSM / Assigned Sales Rep columns can seed from them too;
 * re-exported here because this is where the rest of the app imports them. */
export { CSM_OPTIONS, SALES_REP_OPTIONS };
/** The sales rep filling out the form — used as the default for new companies.
 *  Named rather than indexed, so re-ordering the picker can't move the default. */
export const CURRENT_SALES_REP = "Brendan Arsenault";

// A saved price holds a per-seat rate for one or more currencies, keyed by
// currency code (USD/CAD are always billed; others can be defined for future use).
/* `label` is the price's description on Stripe — not every price carries one,
   and the menu row simply drops its right-hand column when it is missing. */
/** `cycle` is the billing cycle the price bills on. A Stripe price is either
 *  monthly or yearly, so the Plan step's picker only offers prices whose
 *  cycle matches the selected Billing Cycle. */
/** `tier` is the Subscription Tier the price belongs to: each tier is its own
 *  Stripe product, so the picker only offers the selected tier's prices. */
type SavedPrice = {
  id: string;
  label?: string;
  rates: Record<string, number>;
  cycle: BillingCycle;
  tier: PaidTier;
};

function r2(usd: number, cad: number): Record<string, number> {
  return { USD: usd, CAD: cad };
}

function buildDefaultSavedPrices(): SavedPrice[] {
  return [
    { id: "ess-mo",       label: "Essentials — Monthly (default)",          rates: r2(defaultRate("Essentials", "Monthly", "USD"), defaultRate("Essentials", "Monthly", "CAD")), tier: "Essentials", cycle: "Monthly" },
    { id: "ess-an",       label: "Essentials — Annual (default)",            rates: r2(defaultRate("Essentials", "Annual",  "USD"), defaultRate("Essentials", "Annual",  "CAD")), tier: "Essentials", cycle: "Annual" },
    { id: "gro-mo",       label: "Growth — Monthly (default)",               rates: r2(defaultRate("Growth",     "Monthly", "USD"), defaultRate("Growth",     "Monthly", "CAD")), tier: "Growth", cycle: "Monthly" },
    { id: "gro-an",       label: "Growth — Annual (default)",                rates: r2(defaultRate("Growth",     "Annual",  "USD"), defaultRate("Growth",     "Annual",  "CAD")), tier: "Growth", cycle: "Annual" },
    { id: "pro-mo",       label: "Professional — Monthly (default)",                  rates: r2(defaultRate("Professional",        "Monthly", "USD"), defaultRate("Professional",        "Monthly", "CAD")), tier: "Professional", cycle: "Monthly" },
    { id: "pro-an",       label: "Professional — Annual (default)",                   rates: r2(defaultRate("Professional",        "Annual",  "USD"), defaultRate("Professional",        "Annual",  "CAD")), tier: "Professional", cycle: "Annual" },
    // Custom / partner prices. Annual ones are yearly amounts, like the
    // defaults above — a discount off ten months, not off a monthly rate.
    { id: "part-ess-mo",  label: "Essentials — Monthly (Preferred Partner)", rates: r2(27,  36), tier: "Essentials", cycle: "Monthly" },
    { id: "part-ess-an",  label: "Essentials — Annual (Preferred Partner)",  rates: r2(270, 360), tier: "Essentials", cycle: "Annual" },
    { id: "part-gro-mo",  label: "Growth — Monthly (Preferred Partner)",     rates: r2(36,  48), tier: "Growth", cycle: "Monthly" },
    { id: "part-gro-an",  label: "Growth — Annual (Preferred Partner)",      rates: r2(360, 480), tier: "Growth", cycle: "Annual" },
    { id: "ngo-ess-mo",   label: "Essentials — Monthly (NGO Rate)",          rates: r2(22,  29), tier: "Essentials", cycle: "Monthly" },
    { id: "ngo-gro-mo",   label: "Growth — Monthly (NGO Rate)",              rates: r2(30,  40), tier: "Growth", cycle: "Monthly" },
    { id: "elite-pro-mo", label: "Professional — Monthly (Elite Partner)",  rates: r2(45,  60), tier: "Professional", cycle: "Monthly" },
    { id: "elite-pro-an", label: "Professional — Annual (Elite Partner)",   rates: r2(450, 600), tier: "Professional", cycle: "Annual" },
    // A Stripe price carries no nickname unless someone typed one, so a real
    // list has unnamed rows in it. They read as the amount alone.
    { id: "px-1J4nQ2",                                                       rates: r2(34,  45), tier: "Growth", cycle: "Monthly" },
    { id: "px-8KdW7f",                                                       rates: r2(380, 505), tier: "Professional", cycle: "Annual" },
    { id: "px-3RmT9c",                                                       rates: r2(58,  77), tier: "Professional", cycle: "Monthly" },
  ];
}

// Currencies offerable in the Create-price dialog. USD/CAD are the billed
// currencies; the rest can be captured for other markets.

/* ─────────────── Main wizard ─────────────── */

type Props = {
  onClose: () => void;
  onCreate?: (company: Omit<Company, "id">) => void;
  /** Every finish except an auto-pay create (which has a Stripe link to hand
   *  over) ends here: the wizard hands back the toast copy — "Company Added",
   *  "Subscription Updated", "Company Updated" — and the caller returns to the
   *  Companies list to show it. Without it, the wizard just closes. */
  onCreated?: (message: string) => void;
  // When provided, the wizard runs in edit mode: fields are prefilled from the
  // company and saving calls onSave with the same id instead of creating a new one.
  editCompany?: Company;
  onSave?: (company: Company) => void;
  // Renders only the Plan step as a single page (no step rail / Company-details
  // step). Used by the "Manage Subscription" action on the Companies list.
  subscriptionOnly?: boolean;
  // Renders only the Company-details step as a single page (no step rail).
  // Used by the "Edit Company" action on the Companies list: saving patches the
  // identity & segmentation fields only — plan, billing, and the admin account
  // are untouched.
  detailsOnly?: boolean;
  // Navigates to the B2B tab within Product Config, used by the Industry and
  // Partnership subtext links on the Company details step.
  onNavigateToProductConfig?: () => void;
};

/* Which plan step a company opens on. Tier only says WHICH plan it is on, so
 * whether that plan is being trialed, granted or paid for comes from status. */
export function planFor(c: Company): Plan {
  const status = getCompanyBilling(c).status;
  if (status === "Free Trial" || status === "Trial Expired") return "free-trial";
  if (status === "Free Access" || status === "Free Access Ended") return "complimentary";
  return "subscription";
}

/** The wizard's step names, in order — the Create tip's "field — step". */
const STEP_LABELS = ["Company Details", "Admin Account", "Plan"];

export function NewCompanyWizard({ onClose, onCreate, onCreated, editCompany, onSave, subscriptionOnly = false, detailsOnly = false, onNavigateToProductConfig }: Props) {
  const t = useDsText();
  const isEdit = !!editCompany;
  // Billing defaults are derived for seed companies that have no explicit values,
  // so the edit form starts populated either way.
  const editBilling = editCompany ? getCompanyBilling(editCompany) : null;
  // Product Config's saved B2B settings, live: the Trade (Industries) and
  // Partnership options, and the Free Trial length.
  const b2b = useB2BConfig();
  const trialDays = b2b.trialDays;

  // A company whose free trial has expired cannot be put back onto a trial — it
  // can only convert to a paid Subscription or be granted Free Access.
  const trialExpired = isEdit && editBilling?.status === "Trial Expired";
  // Neither can one that is already on a Subscription or Complimentary Free Access:
  // the trial is a pre-sale state, and nothing here walks an account back into
  // it. (Creation is unaffected — there is no company to be on a plan yet.)
  const trialLocked = isEdit && !!editCompany && planFor(editCompany) !== "free-trial";
  // Free Access can't be granted over a subscription that is still running —
  // it has to be cancelled first. A cancellation scheduled for cycle end still
  // counts as running; one that has taken effect does not.
  // A company that invoices manually moves itself onto automatic collection —
  // it has to enter a payment method, which happens in its own dashboard, not
  // here. Admins can still push the other way.
  /* A cancellation that has already taken effect: saving the plan here
     reactivates the company — a fresh subscription, so it may pick either
     payment method and set its seats, and the old cancellation is cleared. */
  const reactivating =
    isEdit && editBilling?.status === "Cancelled" && !editBilling.cancelScheduled;
  const automaticLocked =
    isEdit && !!editCompany && !!editBilling && !reactivating &&
    planFor(editCompany) === "subscription" &&
    editBilling.payment === "Invoice";
  const complimentaryLocked =
    isEdit && !!editBilling &&
    (editBilling.status === "Active" ||
      isOverdueStatus(editBilling.status) ||
      // Unreachable from the list (a scheduled cancellation drops Manage
      // Subscription from the row menu), kept so the rule stands on its own.
      (editBilling.status === "Cancelled" && editBilling.cancelScheduled));

  // When editing a company that already has a running paid subscription, the
  // billing-impact rail becomes a change preview (diff + proration) instead of
  // the new-company "what happens on save" summary.
  const currentSub: CurrentSub | null =
    isEdit && editCompany && editBilling &&
    (editBilling.status === "Active" || isOverdueStatus(editBilling.status)) &&
    !!editCompany.tier && TIERS.includes(editCompany.tier)
      ? {
          tier: editCompany.tier as PaidTier,
          cycle: editBilling.billingCycle,
          rate: editBilling.ratePerSeat,
          seats: editCompany.seats,
          payment: editBilling.payment,
          currency: editBilling.currency,
          nextBillingDate: editBilling.nextBillingDate,
        }
      : null;

  // Company details
  const [name, setName] = useState(editCompany?.name ?? "");
  const [taxStatus, setTaxStatus] = useState<TaxStatus>(editCompany?.taxStatus ?? "Taxable");
  const [companySize, setCompanySize] = useState<CompanySize | undefined>(editCompany?.companySize);
  // Mandatory and unique across companies (B2B sign-up parity). Editing opens
  // on the website the table shows — a seed's is derived from its email domain.
  const [website, setWebsite] = useState(editCompany ? getCompanyWebsite(editCompany) : "");
  const liveCompanies = useLiveCompanies();
  /* Editing shows the owners the Companies table shows, which for a record
     created before these fields existed is the derived one — reading the
     record raw made the form say "Unassigned" for an account the table
     credited to someone, and saving would then have silently cleared it.
     Both stay genuinely optional: the helpers return "" for an unassigned
     account, and the pickers open on their Unassigned option. */
  const [assignedCsm, setAssignedCsm] = useState(
    editCompany ? getAssignedCsm(editCompany) : "",
  );
  const [assignedSalesRep, setAssignedSalesRep] = useState(
    editCompany ? getAssignedSalesRep(editCompany) : CURRENT_SALES_REP,
  );
  // Structured address (Figma 101:337). Composed into a flat string on save.
  const [country, setCountry] = useState(editCompany?.addressParts?.country ?? "United States");
  const [addrLine1, setAddrLine1] = useState(editCompany?.addressParts?.line1 ?? "");
  const [addrLine2, setAddrLine2] = useState(editCompany?.addressParts?.line2 ?? "");
  const [addrCity, setAddrCity] = useState(editCompany?.addressParts?.city ?? "");
  const [addrPin, setAddrPin] = useState(editCompany?.addressParts?.pin ?? "");
  const [addrState, setAddrState] = useState(editCompany?.addressParts?.state ?? "");
  const [contactName, setContactName] = useState(editCompany?.contactName ?? "");
  const [email, setEmail] = useState(editCompany?.email ?? "");
  const [phone, setPhone] = useState(editCompany?.phone ?? "");
  /* Admin Account can name an existing SkillCat user (a self-learner) instead
     of inviting a new one (Claude Design "Admin Selection UI Options" 1d).
     Their name and email are copied in and locked while picked. */
  const [adminUserId, setAdminUserId] = useState<string | null>(null);
  const adminUser = useUser(adminUserId);
  const [showAdminPicker, setShowAdminPicker] = useState(false);
  function pickAdmin(ids: string[]) {
    setShowAdminPicker(false);
    const id = ids[0];
    if (!id) return;
    setAdminUserId(id);
  }
  function clearAdmin() {
    setAdminUserId(null);
    setContactName("");
    setEmail("");
  }
  // The picked user's profile is the source: name and email follow it.
  useEffect(() => {
    if (!adminUser) return;
    setContactName(adminUser.name);
    setEmail(adminUser.email);
  }, [adminUser]);
  // Both fields are multi-select in the form AND multi-value on the record, so
  // they round-trip as lists — no comma-joining on the way in or out.
  const [industries, setIndustries] = useState<string[]>(editCompany?.industry ?? []);
  const [partnerships, setPartnerships] = useState<string[]>(editCompany?.partnership ?? []);

  // Step 2
  const [plan, setPlan] = useState<Plan>(
    editCompany ? planFor(editCompany) : "subscription",
  );
  const [tier, setTier] = useState<PaidTier>(
    editCompany && planFor(editCompany) === "subscription" ? (editCompany.tier as PaidTier) : "Growth",
  );
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(editBilling?.billingCycle ?? "Monthly");
  const [currency, setCurrency] = useState<Currency>(editBilling?.currency ?? "USD");
  const [priceStr, setPriceStr] = useState(
    editCompany && planFor(editCompany) === "subscription" && editBilling ? String(editBilling.ratePerSeat) : "",
  );
  const [seats, setSeats] = useState(editCompany ? String(editCompany.seats) : "1");
  const [payment, setPayment] = useState<PaymentCollection>(editBilling?.payment ?? "Automatic");
  const [freeAccessEndDate, setFreeAccessEndDate] = useState(editCompany?.freeAccessEndDate ?? "");
  const [savedPrices, setSavedPrices] = useState<SavedPrice[]>(buildDefaultSavedPrices);
  const [showNewPriceModal, setShowNewPriceModal] = useState(false);
  // "Price Created" — drawn inside `.wizard-main` so it sits above the footer.
  const [toast, toastNode] = useToast();
  const [showSaveConfirm, setShowSaveConfirm] = useState(false);

  // Three-step split-view wizard (matches the Tasks wizard shell): 0 = Company
  // details, 1 = Admin account, 2 = Plan. The billing-impact rail and the save
  // action live on the Plan step; the footer drives navigation. In
  // subscription-only mode the wizard is locked to the Plan step and the step
  // rail is hidden.
  const [step, setStep] = useState(subscriptionOnly ? 2 : 0);
  // Fields clicked into and out of, and the furthest step opened — what lets
  // a mandatory field say "cannot be left empty" (fieldFlags.tsx).
  const { touched, touch } = useTouchedKeys();
  const movedPast = useMovedPast(step);
  // Set by a blocked Create: every gap shows, on steps never opened too.
  const [attemptedCreate, setAttemptedCreate] = useState(false);

  // Success / confirmation
  const [createdCompany, setCreatedCompany] = useState<Omit<Company, "id"> | null>(null);
  // Built but not yet created — shown on the confirmation screen so a brand-new
  // company (not an edit) can be reviewed before it's actually saved.
  const [pendingCompany, setPendingCompany] = useState<Omit<Company, "id"> | null>(null);

  const isSubscription = plan === "subscription";
  const sym = currencySymbol(currency);
  // Only USD and CAD have published rates. In any other currency there is no
  // default to fall back on — the price has to come from a saved price, so the
  // field starts empty rather than being seeded with the USD number.
  const isPricedCurrency = currency in DEFAULT_RATES.Growth.Monthly;
  const baseRate = isSubscription && isPricedCurrency ? defaultRate(tier, billingCycle, currency) : 0;
  // The subtext always quotes a published default. For a currency with none,
  // that is the USD one — `defaultRate` already falls back to it — so the note
  // carries the USD symbol rather than the selected currency's.
  const noteRate = isSubscription ? defaultRate(tier, billingCycle, currency) : 0;
  const noteSym = isPricedCurrency ? sym : currencySymbol("USD");
  const seatCount = parseInt(seats, 10) || 0;
  const effectiveRate = parseFloat(priceStr) || baseRate;
  // In the unit the cycle bills in: a yearly rate x seats is a yearly total.
  const planTotal = isSubscription ? effectiveRate * seatCount : 0;

  // Every plan-relevant value in one comparable key. The first render's copy is
  // kept for the life of the wizard, so "dirty" means "differs from what was
  // loaded" — putting a field back to its original value un-dirties the form.
  // Only the fields the CHOSEN plan actually uses. A tier or rate the form is
  // still holding from a subscription the admin looked at and moved away from
  // is not a change to a Free Access grant, and counting it would leave the
  // form dirty after the admin had put everything back.
  const planStateKey = draftKey(
    plan === "subscription"
      ? { plan, tier, billingCycle, currency, rate: effectiveRate, seats: seatCount, payment }
      : plan === "complimentary"
      ? { plan, freeAccessEndDate: freeAccessEndDate.trim() }
      : { plan },
  );
  /* The Company-details equivalent of planStateKey — every field
     handleSaveDetails writes, so putting a value back un-dirties the form. */
  const detailsStateKey = draftKey({
    name: name.trim(),
    companySize,
    website: website.trim(),
    taxStatus,
    assignedCsm,
    assignedSalesRep,
    industries,
    partnerships,
    country: country.trim(),
    line1: addrLine1.trim(),
    line2: addrLine2.trim(),
    city: addrCity.trim(),
    pin: addrPin.trim(),
    state: addrState.trim(),
  });
  const initialDetailsRef = useRef<string | null>(null);
  if (initialDetailsRef.current === null) initialDetailsRef.current = detailsStateKey;
  const detailsDirty = detailsStateKey !== initialDetailsRef.current;

  const initialPlanStateRef = useRef<string | null>(null);
  if (initialPlanStateRef.current === null) initialPlanStateRef.current = planStateKey;
  const planDirty = planStateKey !== initialPlanStateRef.current;

  /* A create also writes the Admin Account step, which neither key covers. */
  const adminStateKey = draftKey({
    contactName: contactName.trim(),
    email: email.trim(),
    phone: phone.trim(),
    adminUserId,
  });
  const initialAdminRef = useRef<string | null>(null);
  if (initialAdminRef.current === null) initialAdminRef.current = adminStateKey;
  const adminDirty = adminStateKey !== initialAdminRef.current;

  /* What leaving would throw away (the shared LeaveGuard) — only what THIS
     mode saves: Edit Company saves details, Manage Subscription the plan, a
     create all three steps. An untouched form closes straight away, and once
     the save has gone through (success screen) there is nothing left to lose. */
  const leaveDirty =
    !createdCompany &&
    (detailsOnly
      ? detailsDirty
      : subscriptionOnly
      ? planDirty
      : detailsDirty || adminDirty || planDirty);
  const guard = useLeaveGuard(
    leaveDirty,
    subscriptionOnly ? { noun: "Subscription" } : { noun: "Company", creating: !isEdit },
  );
  const requestClose = () => guard(onClose);
  // Product Config leaves the page too.
  const goToProductConfig =
    onNavigateToProductConfig && (() => guard(onNavigateToProductConfig));

  const currentPlan = editCompany && editBilling ? currentPlanRows(editCompany, editBilling) : null;
  // Seats are fixed for an account that is already on a paid subscription —
  // they move through the seat-management flow, not this form. An account
  // arriving on Free Access or an expired trial has no billed seat count yet,
  // so converting it to a Subscription has to set one here.
  const seatsLocked = isEdit && !!editCompany && !reactivating && planFor(editCompany) === "subscription";
  /* Stripe fixes a customer's currency at its first subscription, so a company
     that has had one keeps it — reactivating a Cancelled company included
     (PRD-718). Only a company that has never been billed (Free Trial, Free
     Access) picks a currency when it converts. */
  const currencyLocked =
    isEdit && !!editBilling &&
    (editBilling.status === "Active" || editBilling.status === "Pending Payment Setup" ||
      isOverdueStatus(editBilling.status) || editBilling.status === "Cancelled");
  const currentPlanKind: Plan | null = editCompany ? planFor(editCompany) : null;
  const currentAccessEnd =
    currentPlanKind === "complimentary" && editCompany ? editCompany.freeAccessEndDate ?? "" : null;

  // Auto-fill price when tier / cycle / currency changes. Skip the first run in
  // edit mode so a prefilled custom rate isn't clobbered by the default.
  // useLayoutEffect so the new rate is flushed before paint — no stale-rate frame
  // in the billing-impact rail after a tier switch.
  const priceInitRef = useRef(false);
  // Set when a newly saved price switches the cycle, so it survives the reset.
  const pendingPriceRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!priceInitRef.current) {
      priceInitRef.current = true;
      if (isEdit) return;
    }
    if (pendingPriceRef.current !== null) {
      setPriceStr(pendingPriceRef.current);
      pendingPriceRef.current = null;
      return;
    }
    // An unpriced currency clears the field instead: seeding it with a rate the
    // catalogue can't match would flag the field red the moment the currency
    // changed, for a number the user never typed.
    if (isSubscription) setPriceStr(isPricedCurrency ? String(baseRate) : "");
  }, [tier, billingCycle, currency, plan]);

  // Per-step validation gates the full wizard; in subscription-only mode these
  // fields aren't shown, so identity is taken as already-valid. Each list is
  // ordered top-to-bottom to match the form layout, so the CTA tooltip always
  // surfaces the first thing the admin needs to fix as they scan down the page.
  /* `field` names the gap in the Create button's missing-fields tip
     ("field — step"), the Tasks / Certifications wizards' list. */
  type StepCheck = { valid: boolean; message: string; field?: string };
  // The company (other than the one being edited) already on this website.
  const websiteTakenBy = companyWithWebsite(website, liveCompanies, editCompany?.id);
  const step0Checks: StepCheck[] = subscriptionOnly ? [] : [
    { valid: name.trim().length > 0, message: "Add a company name to continue.", field: "Company Name" },
    // Soft limit: typing past it is allowed, saving isn't.
    { valid: !isOver(NAME_MAX, name), message: `Shorten the company name to ${NAME_MAX} characters to continue.`, field: `Company Name (over ${NAME_MAX} characters)` },
    { valid: website.trim().length > 0, message: "Add the company's website to continue.", field: "Website" },
    { valid: !websiteFormatError(website), message: "Enter a valid website to continue.", field: "Website (format)" },
    { valid: !websiteTakenBy, message: "Use a website no other company has to continue.", field: "Website (already used)" },
    { valid: !zipRequired(country) || addrPin.trim().length > 0, message: "Add a Zipcode to continue.", field: "Zipcode" },
    { valid: !zipFormatError(addrPin, country), message: `${zipFormatError(addrPin, country)} to continue.`, field: "Zipcode (format)" },
    // Only when this step IS the save — in the full wizard it is a way-point,
    // and an untouched details step is a perfectly good one to walk past.
    ...(detailsOnly && isEdit
      ? [{ valid: detailsDirty, message: "Change something to save." }]
      : []),
  ];
  const step1Checks: StepCheck[] = subscriptionOnly ? [] : [
    { valid: contactName.trim().length > 0, message: "Add an account holder name to continue.", field: "Account Holder Name" },
    { valid: !isOver(NAME_MAX, contactName), message: `Shorten the account holder name to ${NAME_MAX} characters to continue.`, field: `Account Holder Name (over ${NAME_MAX} characters)` },
    { valid: email.trim().length > 0, message: "Add an account email to continue.", field: "Account Email" },
  ];
  // A per-seat rate that isn't a saved Stripe price can't be used to create a
  // subscription — the admin must save it as a new price first.
  const priceValid = !isSubscription || savedPrices.some(
    (p) => p.tier === tier && p.cycle === billingCycle && (p.rates[currency] ?? 0) === effectiveRate,
  );
  // A subscription must have at least one paid seat before it can be saved.
  const seatsValid = !isSubscription || seatCount > 0;
  const seatsMissing = !seatsValid && (touched.has("seats") || attemptedCreate);
  // Free Access is open-ended unless an end date is set, so one is required.
  const freeAccessValid = plan !== "complimentary" || freeAccessEndDate.trim().length > 0;
  // The Plan step is the last one, so its fields flag on touch alone (Figma
  // 1376:1675 Price, 1390:1710 Seats, 1387:1311 End Date).
  const priceMissing =
    isSubscription && !(parseFloat(priceStr) > 0) && (touched.has("price") || attemptedCreate);
  const endDateMissing = !freeAccessValid && (touched.has("endDate") || attemptedCreate);
  const step2Checks: StepCheck[] = [
    // Editing saves a CHANGE. With the form still exactly as it was loaded
    // there is nothing to write, so the CTA stays disabled and says why.
    // Reactivating is itself the change, so an untouched form can save it.
    ...(isEdit && !reactivating ? [{ valid: planDirty, message: NO_CHANGES_TIP }] : []),
    ...(isSubscription
      ? [
          { valid: priceValid, message: "Save the custom price before creating the subscription.", field: "Price per Seat (save the custom price)" },
          { valid: seatsValid, message: "Enter at least one seat for a subscription.", field: "Seats" },
        ]
      : []),
    ...(plan === "complimentary"
      ? [{ valid: freeAccessValid, message: "Set an end date for Free Access.", field: "End Date" }]
      : []),
  ];

  /** Mandatory fields still empty on each step — feeds the rail's error glyph. */
  const stepChecks = [step0Checks, step1Checks, step2Checks];
  const companyValid = step0Checks.every((c) => c.valid);
  const adminValid = step1Checks.every((c) => c.valid);
  const detailsValid = companyValid && adminValid;
  const canSave = detailsValid && step2Checks.every((c) => c.valid);

  /* Creating a company is gated like the Tasks / Certifications wizards
     (spec review 2026-10-09): the last step's CTA is dimmed but clickable
     while anything blocks it. Hover lists every gap as "field — step";
     a click flags every gap (fields and rail) and jumps to the first. */
  const createGaps = isEdit
    ? []
    : stepChecks.flatMap((checks, i) =>
        checks.filter((c) => !c.valid && c.field).map((c) => ({ step: i, field: c.field! })),
      );
  const createTip =
    createGaps.length > 0
      ? [
          "Fill in every required field to create this company:",
          ...createGaps.map((g) => `• ${g.field} — ${STEP_LABELS[g.step]}`),
        ].join("\n")
      : undefined;

  // First unmet requirement on the step currently in view, shown as a tooltip
  // on the disabled CTA (hover, not static text).
  /* Edit Company (details only) saves a CHANGE too: untouched, its Save
     Changes stays off the same way Manage Subscription's does. */
  const detailsUnchanged = detailsOnly && !detailsDirty;
  const ctaTooltip = step === 0
    ? step0Checks.find((c) => !c.valid)?.message ?? (detailsUnchanged ? NO_CHANGES_TIP : "")
    : step === 1
    ? step1Checks.find((c) => !c.valid)?.message ?? ""
    : step2Checks.find((c) => !c.valid)?.message ?? "";

  // Editing a running paid subscription → the rail shows a change preview (diff +
  // proration); switching plan type away from subscription → a scheduled change.
  // Both also drive the footer's primary-action label.
  const change =
    currentSub && plan === "subscription"
      ? computeChange(currentSub, {
          tier, cycle: billingCycle, rate: effectiveRate, seats: seatCount, payment, currency,
        })
      : null;
  const planTypeChange =
    currentSub && plan !== "subscription"
      ? {
          target: plan === "free-trial" ? "Free Trial" : "Free Access",
          renew: currentSub.nextBillingDate,
        }
      : null;
  // Editing always saves changes, whatever the change turns out to be — the
  // preview states what will happen, so the button doesn't have to.
  // Creating doesn't save from here — it hands off to the confirmation screen,
  // where "Create company" is the button that actually commits.
  const saveCta = t(isEdit ? "Save Changes" : "Review Details");
  const builtPreview = buildPreviewModel({
    change, planTypeChange, currentSub,
    plan, tier, billingCycle, payment, effectiveRate, seatCount, planTotal, sym,
    // Reactivating previews the new plan from the start, untouched or not.
    freeAccessEndDate, isEdit, planDirty: planDirty || reactivating, currentPlan, currentAccessEnd, currentPlanKind, trialDays,
  });
  // …and leads with what it is coming back from.
  const previewModel: PreviewModel = reactivating && !builtPreview.empty
    ? {
        ...builtPreview,
        rows: [
          { label: "Plan", oldStr: "Cancelled", newStr: planLabel(plan) },
          ...builtPreview.rows.filter((r) => r.label !== "Plan"),
        ],
      }
    : builtPreview;
  /* Converting a trial or a Free Access grant (running or ended) into a
     Subscription. On automatic payment it is the same hand-off as a new
     company: the account waits in Pending Payment Setup for the payment method,
     and the admin gets the Stripe link to send. On invoice it is live at once. */
  /* Reactivating an ended cancellation runs the same way: Automatic waits in
     Pending Payment Setup with a fresh link, Invoice is Active at once. */
  const converting =
    isEdit && plan === "subscription" &&
    ((currentPlanKind !== null && currentPlanKind !== "subscription") || reactivating);
  const convertingToAuto = converting && payment === "Automatic";

  /* What saving costs today, in one line under the confirm's table: the
     prorated charge when there is one, otherwise a plain "nothing charged". */
  const chargedNow = (amount: string, daysLeft: number, cycleDays: number) =>
    `Company will be charged ${amount} immediately. This is prorated for the ${daysLeft} of ${cycleDays} days left in this cycle.`;
  const saveEffect = (() => {
    if (change?.anyChange) {
      if (change.collectionOnly) return "Nothing is charged today. Only how invoices are collected changes.";
      if (!change.immediate) return `Nothing is charged today. The change is scheduled for the end of this cycle, on ${change.renewStr}.`;
      return change.chargeNow > 0.005
        ? chargedNow(change.chargeStr, change.daysLeft, change.cycleDays)
        : "Nothing is charged today. The change applies now, with nothing to prorate.";
    }
    if (planTypeChange) return "Nothing is charged today. The change is scheduled for the end of this cycle.";
    // Converting into a Subscription. Automatic waits on the payment method;
    // Invoice is live today and prorates the rest of this month (createToModel).
    if (converting && plan === "subscription") {
      if (payment === "Automatic") {
        return "Nothing is charged today. The company is charged once it sets up its payment method through the payment link.";
      }
      const { daysLeft, cycleDays, frac } = daysLeftInCycle("", "Monthly");
      const amount = monthlyRate(planTotal, billingCycle) * frac;
      return amount > 0.005
        ? chargedNow(money(amount, sym), daysLeft, cycleDays)
        : "Nothing is charged today.";
    }
    return "Nothing is charged.";
  })();

  const STEPS: { id: string; label: string; sub: string; desc: string }[] = [
    {
      id: "details",
      label: STEP_LABELS[0],
      sub: "Identity & segmentation",
      desc: "Identify the company. Trade and partnership are used for segmentation and reporting.",
    },
    {
      id: "admin",
      label: STEP_LABELS[1],
      sub: "Primary contact",
      desc: "The primary contact and first Admin account for the company.",
    },
    {
      id: "plan",
      label: STEP_LABELS[2],
      sub: "Access & billing",
      desc: "Choose the access plan. Subscription plans require billing configuration.",
    },
  ];
  // Wheel-past-the-edge step navigation, shared with every other wizard.
  const lastStep = STEPS.length - 1;
  const gate = useEdgeLineGate({
    step,
    setStep,
    lastStep,
    // detailsOnly / subscriptionOnly lock the wizard to a single step.
    enabled: !detailsOnly && !subscriptionOnly,
    // No canGoNext guard. The wheel walks the steps freely, the way it does in
    // every other wizard — refusing to scroll off an incomplete step read as
    // the gesture being broken here. A step left with a mandatory field still
    // empty is reported by the rail instead (stepStatuses below).
  });

  // Rail glyphs: a step passed (or skipped from the rail) with a mandatory
  // field still empty shows the red alert circle instead of a check.
  const stepStatuses = useWizardStepStatuses({
    step,
    count: STEPS.length,
    incomplete: (i) => (stepChecks[i] ?? []).some((c) => !c.valid),
    flagAll: attemptedCreate,
  });

  // Company Details and Admin Account fields: clicked into and out of, or the
  // step was moved past (Address per Figma 1389:1624 — its Zipcode is the one
  // mandatory part).
  const nameMissing = !name.trim() && (movedPast(0) || touched.has("name") || attemptedCreate);
  const websiteFlagged = movedPast(0) || touched.has("website") || attemptedCreate;
  const websiteMissing = !website.trim() && websiteFlagged;
  // Format, then uniqueness — shown once the field was left, then live.
  const websiteError = !websiteFlagged
    ? null
    : websiteFormatError(website) ??
      (websiteTakenBy ? `Already used by ${websiteTakenBy.name}` : null);
  const zipMissing =
    zipRequired(country) && !addrPin.trim() && (movedPast(0) || touched.has("zip") || attemptedCreate);
  // A Zipcode that doesn't fit the selected Country's format — shown once the
  // address was left (or the step passed), like the empty check, then live.
  const zipInvalid =
    movedPast(0) || touched.has("zip") || attemptedCreate ? zipFormatError(addrPin, country) : null;
  const holderMissing = !contactName.trim() && (movedPast(1) || touched.has("holder") || attemptedCreate);
  const emailMissing = !email.trim() && (movedPast(1) || touched.has("email") || attemptedCreate);

  // Details-only edit: patch the identity & segmentation fields onto the
  // existing company, leaving plan, billing, status, and the admin account
  // untouched — those live under Manage Subscription / Account Holder.
  function handleSaveDetails() {
    if (!editCompany) return;
    onSave?.({
      ...editCompany,
      name: name.trim(),
      companySize,
      website: website.trim(),
      taxStatus,
      assignedCsm: assignedCsm || undefined,
      assignedSalesRep: assignedSalesRep || undefined,
      industry: industries,
      partnership: partnerships,
      address: [addrLine1, addrLine2, addrCity, addrState, addrPin, country]
        .map((s) => s.trim()).filter(Boolean).join(", ") || undefined,
      addressParts: [country, addrLine1, addrLine2, addrCity, addrPin, addrState].some((s) => s.trim())
        ? {
            country: country.trim() || undefined,
            line1: addrLine1.trim() || undefined,
            line2: addrLine2.trim() || undefined,
            city: addrCity.trim() || undefined,
            pin: addrPin.trim() || undefined,
            state: addrState.trim() || undefined,
          }
        : undefined,
    });
    finish("Company Updated");
  }

  // Back to the list with a success toast, or just close for a caller that
  // doesn't raise one.
  function finish(message: string) {
    if (onCreated) onCreated(message);
    else onClose();
  }

  /* Manage Subscription writes the PLAN fields only — onto the company as it
     stands, so sign-up method, seats used, created date, a cancellation and
     its reason, the payment link and everything else on the record survive. */
  function handleSaveSubscription() {
    if (!editCompany || !editBilling) return;
    const planPatch: Partial<Company> =
      plan === "subscription"
        ? {
            tier,
            seats: seatCount,
            billingCycle,
            currency,
            payment,
            ratePerSeat: effectiveRate,
            // Converting: a trial or grant's own dates no longer apply.
            ...(converting ? { freeAccessEndDate: undefined, trialEndDate: undefined } : {}),
            // Moved into Pending from an existing account — never deletable.
            ...(convertingToAuto ? { createdPending: undefined } : {}),
            status: convertingToAuto
              ? "Pending Payment Setup"
              : converting
              ? "Active"
              // A plan change doesn't settle an overdue invoice or stand in for
              // the missing payment method.
              : isOverdueStatus(editBilling.status) || editBilling.status === "Pending Payment Setup"
              ? editBilling.status
              : "Active",
            ...(convertingToAuto ? newPaymentLink() : {}),
          }
        : plan === "complimentary"
        ? { tier: undefined, status: "Free Access", freeAccessEndDate: freeAccessEndDate.trim() || undefined }
        : { tier: undefined, status: editBilling.status === "Trial Expired" ? "Trial Expired" : "Free Trial" };
    const next: Company = {
      ...editCompany,
      ...planPatch,
      // Out of an ended cancellation (to a Subscription or Free Access): the
      // cancellation is over, so its date and reason go with it.
      ...(reactivating ? { cancelsOn: undefined, cancellationReason: undefined } : {}),
      // Its invoices outlive the plan: a paid account moved onto Free Access
      // or reactivated into Pending keeps View Invoices.
      ...(hasSubscriptionHistory(editCompany) ? { subscribedBefore: true } : {}),
    };
    onSave?.(next);
    if (convertingToAuto) {
      // Copied inside the confirm's click, while the gesture still allows it.
      setLinkAutoCopied(false);
      void writeClipboard(next.paymentLink!).then((ok) => setLinkAutoCopied(ok));
      setCreatedCompany(next);
    } else {
      finish("Subscription Updated");
    }
  }

  function handleCreate() {
    if (isEdit) {
      handleSaveSubscription();
      return;
    }
    const company: Omit<Company, "id"> = {
      name: name.trim(),
      email: email.trim(),
      // Only a paying subscription is on a plan; a trial or a complimentary
      // grant carries no tier at all, and says so through `status` below.
      tier: plan === "subscription" ? tier : undefined,
      seats: seatCount,
      industry: industries,
      partnership: partnerships,
      companySize,
      website: website.trim(),
      taxStatus,
      assignedCsm: assignedCsm || undefined,
      assignedSalesRep: assignedSalesRep || undefined,
      address: [addrLine1, addrLine2, addrCity, addrState, addrPin, country]
        .map((s) => s.trim()).filter(Boolean).join(", ") || undefined,
      addressParts: [country, addrLine1, addrLine2, addrCity, addrPin, addrState].some((s) => s.trim())
        ? {
            country: country.trim() || undefined,
            line1: addrLine1.trim() || undefined,
            line2: addrLine2.trim() || undefined,
            city: addrCity.trim() || undefined,
            pin: addrPin.trim() || undefined,
            state: addrState.trim() || undefined,
          }
        : undefined,
      contactName: contactName.trim() || undefined,
      phone: phone.trim() || undefined,
      existingAdminId: adminUser?.id,
      status: plan === "free-trial"
        ? "Free Trial"
        : plan === "complimentary"
        ? "Free Access"
        : isSubscription && payment === "Automatic"
        ? "Pending Payment Setup"
        : "Active",
      // Stamp the real creation date on a new company so its Created On
      // column reports the day it was made rather than a date derived from
      // its id.
      createdAt: todayStamp(),
      // The trial's end, stored — the same date the preview printed.
      ...(plan === "free-trial" ? { trialEndDate: isoDate(trialEndFrom(appToday(), trialDays)) } : {}),
      ...(isSubscription
        ? {
            billingCycle,
            currency,
            payment,
            ratePerSeat: effectiveRate,
          }
        : {}),
      ...(plan === "complimentary"
        ? { freeAccessEndDate: freeAccessEndDate.trim() || undefined }
        : {}),
    };
    // New companies go through a confirmation screen before they're actually
    // created — nothing is saved yet.
    setPendingCompany(company);
  }

  // Whether the Stripe link was put on the clipboard automatically when the
  // company was created — the payment-link screen then opens with the Copy
  // button already reading "Copied".
  const [linkAutoCopied, setLinkAutoCopied] = useState(false);

  function handleConfirmCreate() {
    if (!pendingCompany) return;
    const autoPay = isSubscription && pendingCompany.payment === "Automatic";
    // An automatically-billed subscription hands the admin a Stripe payment
    // link, generated now and stored on the company (see newPaymentLink). It
    // is copied right here, inside the click handler: browsers only honour
    // clipboard writes while a user gesture is still active.
    const company = autoPay ? { ...pendingCompany, ...newPaymentLink(), createdPending: true } : pendingCompany;
    if (autoPay) {
      setLinkAutoCopied(false);
      // Blocked → no toast; the Copy button still works by hand.
      void writeClipboard(company.paymentLink!).then((ok) => setLinkAutoCopied(ok));
    }
    onCreate?.(company);
    // A picked self-learner joins the new company as its Admin.
    if (company.existingAdminId) {
      patchUser(company.existingAdminId, {
        userType: "B2B",
        companyName: company.name,
        role: "Admin",
        subscriptionStatus: "Company Plan",
      });
    }
    // Only an auto-pay subscription has something left to hand over (its Stripe
    // link). Invoicing, trials and free access go straight back to the list.
    if (autoPay) {
      setCreatedCompany(company);
      setPendingCompany(null);
    } else {
      finish("Company Added");
    }
  }

  /* The full Create Company wizard's footer follows the Tasks /
     Certifications pattern (wizardGate.tsx, `canPublish`): Back · Review
     Details (⌘⇧↵, creates from any step) · Continue (⌘↵, always moves on).
     A step left with a mandatory field still empty is reported by the rail,
     never by a Continue that refuses. Edit Company and Manage Subscription
     are single-step and keep their own Save Changes button. */
  const fullWizard = !detailsOnly && !subscriptionOnly;
  const isLastStep = step === lastStep;

  /* The create action, from either footer button or its shortcut: dimmed but
     clickable while anything blocks it — a click flags every gap (fields and
     rail) and jumps to the first. */
  function createOrFlag() {
    if (!canSave) {
      if (!isEdit && createGaps.length > 0) {
        setAttemptedCreate(true);
        gate.goStep(createGaps[0].step);
      }
      return;
    }
    if (isEdit) setShowSaveConfirm(true);
    else handleCreate();
  }

  /* ⌘/Ctrl+Enter runs the footer's primary button — Continue, then Review
     Details / Save Changes; ⌘/Ctrl+Shift+Enter the create button beside it.
     The review and done screens register their own, so this one stands down
     while either has the screen. */
  useWizardEnterShortcut(
    () => {
      if (fullWizard) {
        if (!isLastStep) gate.goStep(step + 1);
        else createOrFlag();
      } else if (detailsOnly) {
        if (companyValid && !detailsUnchanged) handleSaveDetails();
      } else if (canSave) {
        createOrFlag();
      }
    },
    fullWizard ? createOrFlag : undefined,
    !createdCompany && !pendingCompany,
  );

  // Only an auto-pay subscription gets here — a new one (handleConfirmCreate)
  // or a trial / grant converted to one (handleSaveSubscription): its Stripe
  // payment link to send to the account holder. Every other finish returns to
  // the Companies list with a toast.
  if (createdCompany) {
    // Done hands back to Companies with the toast the flow's other endings
    // raise; a caller with no toast just closes.
    return (
      <PaymentLinkScreen
        company={createdCompany}
        autoCopied={linkAutoCopied}
        title={isEdit ? "Subscription Created" : "Company Created"}
        onClose={() => finish(isEdit ? "Subscription Updated" : "Company Added")}
      />
    );
  }

  if (pendingCompany) {
    return (
      <ConfirmCompanyScreen
        company={pendingCompany}
        plan={plan}
        tier={isSubscription ? tier : undefined}
        onBack={() => setPendingCompany(null)}
        onConfirm={handleConfirmCreate}
        onEditStep={(s) => { setPendingCompany(null); gate.goStep(s); }}
      />
    );
  }

  return (
    <div className={`wizard company-wizard${subscriptionOnly ? " company-wizard--sub" : ""}`}>
      <div className="wizard-body">
        {!subscriptionOnly && !detailsOnly && (
        <aside className="wizard-nav">
          <div className="wizard-brand">
            <span className="wizard-brand-eyebrow">
              {isEdit ? t("Editing Company") : t("Creating")}
            </span>
            <span className="wizard-brand-name">
              {editCompany ? editCompany.name : t("New Company")}
            </span>
          </div>

          <ol className="wizard-steps">
            {STEPS.map((s, i) => {
              const status = stepStatuses[i];
              return (
                <li
                  key={s.id}
                  className={`wizard-step ${status}`}
                  onClick={() => gate.goStep(i)}
                >
                  <WizardStepRail status={status} num={i + 1} />
                  <div className="wizard-step-text">
                    <div className="wizard-step-title">{t(s.label)}</div>
                  </div>
                </li>
              );
            })}
          </ol>

        </aside>
        )}

        <div className="wizard-main">
          {toastNode}
          <WizardGateEdges
            gate={gate}
            step={step}
            lastStep={lastStep}
            labels={STEPS.map((s) => s.label)}
          />
          <div className="wizard-content" ref={gate.scrollRef}>
            <div className="wizard-paneout" ref={gate.paneOutRef}>
              <div className="wizard-pane" key={step}>
              {step === 0 ? (
                <Step1Details
                  name={name} setName={setName}
                  companySize={companySize} setCompanySize={setCompanySize}
                  website={website} setWebsite={setWebsite}
                  phone={phone} setPhone={setPhone}
                  websiteMissing={websiteMissing} websiteError={websiteError}
                  taxStatus={taxStatus} setTaxStatus={setTaxStatus}
                  assignedCsm={assignedCsm} setAssignedCsm={setAssignedCsm}
                  assignedSalesRep={assignedSalesRep} setAssignedSalesRep={setAssignedSalesRep}
                  country={country} setCountry={setCountry}
                  addrLine1={addrLine1} setAddrLine1={setAddrLine1}
                  addrLine2={addrLine2} setAddrLine2={setAddrLine2}
                  addrCity={addrCity} setAddrCity={setAddrCity}
                  addrPin={addrPin} setAddrPin={setAddrPin}
                  nameMissing={nameMissing} zipMissing={zipMissing} zipInvalid={zipInvalid} touch={touch}
                  addrState={addrState} setAddrState={setAddrState}
                  industries={industries} setIndustries={setIndustries}
                  partnerships={partnerships} setPartnerships={setPartnerships}
                  tradeOptions={b2b.trades} partnershipOptions={b2b.partnerships}
                  onNavigateToProductConfig={goToProductConfig}
                />
              ) : step === 1 ? (
                <StepAdminAccount
                  contactName={contactName} setContactName={setContactName}
                  email={email} setEmail={setEmail}
                  adminUser={adminUser}
                  onSelectUser={() => setShowAdminPicker(true)}
                  onClearUser={clearAdmin}
                  holderMissing={holderMissing} emailMissing={emailMissing} touch={touch}
                />
              ) : (
                <Step2Plan
                  plan={plan} setPlan={setPlan}
                  tier={tier} setTier={setTier}
                  billingCycle={billingCycle} setBillingCycle={setBillingCycle}
                  currency={currency} setCurrency={setCurrency}
                  priceStr={priceStr} setPriceStr={setPriceStr}
                  seats={seats} setSeats={setSeats}
                  seatsMissing={seatsMissing} priceMissing={priceMissing} endDateMissing={endDateMissing} touch={touch}
                  payment={payment} setPayment={setPayment}
                  noteRate={noteRate} noteSym={noteSym} effectiveRate={effectiveRate}
                  planTotal={planTotal} seatCount={seatCount} sym={sym}
                  savedPrices={savedPrices}
                  onCreatePrice={() => setShowNewPriceModal(true)}
                  trialExpired={trialExpired}
                  trialLocked={trialLocked}
                  complimentaryLocked={complimentaryLocked}
                  automaticLocked={automaticLocked}
                  freeAccessEndDate={freeAccessEndDate} setFreeAccessEndDate={setFreeAccessEndDate}
                  seatsLocked={seatsLocked}
                  currencyLocked={currencyLocked}
                  manageMode={subscriptionOnly}
                  trialDays={trialDays}
                  hideSummary
                />
              )}
              </div>
            </div>
          </div>
        </div>

        {step === 2 && <BillingImpactRail model={previewModel} />}
      </div>

      <footer className="wizard-footer">
        <div className="wizard-footer-left">
          <button className="wizard-cancel" onClick={requestClose}>{t("Cancel")}</button>
        </div>
        <div className="wizard-actions">
          {step > 0 && !subscriptionOnly && (
            <button className="btn-save-draft wizard-gate-btn" onClick={() => gate.goStep(step - 1)}>
              <span className="wizard-gate-fill" ref={gate.backFillRef} />
              <span className="wizard-gate-btn-inner">Back</span>
            </button>
          )}
          {fullWizard ? (
            <>
              {/* Creates from any step (it opens Review Details, where Create
                  Company commits). `aria-disabled`, not `disabled`: a disabled
                  button fires no mouse events, so it could neither show the tip
                  that lists what's missing nor answer a click by jumping to the
                  first gap. Hidden on the last step, where it IS the primary. */}
              {!isLastStep && (
                <button
                  className={`btn-save-draft${canSave ? "" : " is-disabled"}`}
                  aria-disabled={!canSave}
                  data-tip={createTip}
                  onClick={createOrFlag}
                >
                  {saveCta}
                  <WizardKeyHint shift />
                </button>
              )}
              {/* Continue, until the last step — where it becomes the create
                  action itself, carrying the same gate. */}
              <button
                className={`btn-publish${isLastStep ? "" : " wizard-gate-btn"}${
                  isLastStep && !canSave ? " is-disabled" : ""
                }`}
                aria-disabled={isLastStep && !canSave}
                data-tip={isLastStep ? createTip : undefined}
                onClick={isLastStep ? createOrFlag : () => gate.goStep(step + 1)}
              >
                {!isLastStep && <span className="wizard-gate-fill" ref={gate.nextFillRef} />}
                <span className="wizard-gate-btn-inner">
                  {isLastStep ? saveCta : "Continue"}
                  <WizardKeyHint />
                </span>
              </button>
            </>
          ) : detailsOnly ? (
            /* Edit Company: one step, saved straight from here. Dimmed until
               something changed or while a field blocks it (the tip says
               which); the click guards itself. */
            <button
              className={`btn-publish${!companyValid || detailsUnchanged ? " is-disabled" : ""}`}
              aria-disabled={!companyValid || detailsUnchanged}
              data-tip={ctaTooltip || undefined}
              onClick={() => {
                if (!companyValid || detailsUnchanged) return;
                handleSaveDetails();
              }}
            >
              {t("Save Changes")}
              <WizardKeyHint />
            </button>
          ) : (
            /* Manage Subscription: one step, Save Changes opens the confirm. */
            <button
              className={`btn-publish${canSave ? "" : " is-disabled"}`}
              aria-disabled={!canSave}
              data-tip={ctaTooltip || undefined}
              onClick={createOrFlag}
            >
              {saveCta}
              <WizardKeyHint />
            </button>
          )}
        </div>
      </footer>

      {showSaveConfirm && (
        <SaveChangesModal
          model={previewModel}
          effect={saveEffect}
          onCancel={() => setShowSaveConfirm(false)}
          onConfirm={() => {
            setShowSaveConfirm(false);
            handleCreate();
          }}
        />
      )}

      {showAdminPicker && (
        <SelectUsersModal
          value={adminUserId ? [adminUserId] : []}
          max={1}
          title="Select User"
          description="The selected user becomes the company's first Admin. Users who are already in a company can't be selected."
          ineligible={(u) =>
            u.company ? `Already in ${u.company}` : !u.email ? "No email on file for Stripe billing" : undefined
          }
          onCancel={() => setShowAdminPicker(false)}
          onConfirm={pickAdmin}
        />
      )}

      {showNewPriceModal && (
        <CreatePriceModal
          initialTier={tier}
          initialCycle={billingCycle}
          selectedCurrency={currency}
          onClose={() => setShowNewPriceModal(false)}
          onCreate={(p) => {
            setSavedPrices((prev) => [...prev, p]);
            const nextPrice = p.rates[currency] ? String(p.rates[currency]) : "";
            // A price saved on another tier or cycle moves the field to that
            // tier and cycle, since the picker only offers prices on the
            // selected ones. The switch would otherwise reset the field to the
            // tier default.
            if (p.tier !== tier || p.cycle !== billingCycle) {
              pendingPriceRef.current = nextPrice;
              setTier(p.tier);
              setBillingCycle(p.cycle);
            }
            setPriceStr(nextPrice);
            setShowNewPriceModal(false);
            toast("Price Created");
          }}
        />
      )}
    </div>
  );
}

/* ─────────────── Billing impact rail ─────────────── */

const TIER_ORDER: Record<PaidTier, number> = { Essentials: 0, Growth: 1, Professional: 2 };
const MONTH_IDX: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};
/* Complimentary Free Access › Access End Date shortcuts (user, 2026-10-06) —
   the Scholarship set, counted from today (the app's one clock, appToday). */
function isoAfter(days: number, months = 0): string {
  const t = appToday();
  return isoDate(new Date(t.getFullYear(), t.getMonth() + months, t.getDate() + days));
}
function freeAccessEndShortcuts(): DateShortcut[] {
  return [
    { label: "1 week", value: isoAfter(7) },
    { label: "1 month", value: isoAfter(0, 1) },
    { label: "3 months", value: isoAfter(0, 3) },
    { label: "6 months", value: isoAfter(0, 6) },
    { label: "1 year", value: isoAfter(0, 12) },
  ];
}

function money(n: number, sym: string): string {
  return `${sym}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function shortCycle(c: BillingCycle): string { return c === "Annual" ? "yr" : "mo"; }
function cycleWord(c: BillingCycle): string { return c === "Annual" ? "Annual" : "Monthly"; }
function payLabel(p: PaymentCollection): string { return p === "Automatic" ? "Automatic" : "Invoice"; }
// Per-cycle invoiced total. Rates are cycle-native (a yearly rate is already a
// year's price, see DEFAULT_RATES), so `total` is what the cycle invoices.
function totalDisplay(total: number, cycle: BillingCycle, sym: string): string {
  return `${money(total, sym)}/${shortCycle(cycle)}`;
}
// Per-seat price in the unit its own cycle bills in — Figma 616:1156 reads
// "$40.00/mo → $400.00/yr", so each side of a cycle switch carries its own unit
// rather than both being quoted monthly.
function perSeatDisplay(rate: number, cycle: BillingCycle, sym: string): string {
  return `${money(rate, sym)}/${shortCycle(cycle)}`;
}

// Full month names for the billing-impact timeline date labels (Figma 107:1236
// shows e.g. "JULY 1, 2026"). nextBillingDate is stored as "<Mon> 1" with no
// year, so years are derived relative to today.
const FULL_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
function parseAccessEnd(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
/** "Aug 15, 2026" — the short form the date field and the tables print. */
function fmtAccessDate(iso: string): string {
  const d = parseAccessEnd(iso);
  return d ? `${FULL_MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}, ${d.getFullYear()}` : "—";
}
function fmtFullDate(d: Date): string {
  return `${FULL_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}
/** "Jun 24, 2026" — the timeline's date labels, in title case (Figma 616:1052:
 *  "Today · Jun 10, 2026", "Jul 1, 2026 Onwards"). Prose keeps the full month. */
function fmtTimelineDate(d: Date): string {
  return `${FULL_MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}, ${d.getFullYear()}`;
}
// The first occurrence of the 1st of `monthIdx` strictly after today.
function nextFirstOfMonth(monthIdx: number): Date {
  const today = appToday();
  const y = today.getFullYear();
  const d = new Date(y, monthIdx, 1);
  return d.getTime() > today.getTime() ? d : new Date(y + 1, monthIdx, 1);
}

// Days remaining in the current billing period, relative to today. Everyone
// bills on the 1st: a monthly cycle's days-left is the distance to the next 1st;
// an annual cycle's is the distance to the renewal month's 1st.
function daysLeftInCycle(nextBillingDate: string, cycle: BillingCycle): { daysLeft: number; cycleDays: number; frac: number } {
  const today = appToday();
  if (cycle === "Annual") {
    const cycleDays = 365;
    const mo = MONTH_IDX[nextBillingDate.slice(0, 3)];
    let daysLeft = Math.round(cycleDays * 0.6);
    if (mo !== undefined) {
      const d = nextFirstOfMonth(mo);
      const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
      daysLeft = Math.max(1, Math.min(cycleDays, diff));
    }
    return { daysLeft, cycleDays, frac: daysLeft / cycleDays };
  }
  // Monthly: days until the next 1st of the month.
  const cycleDays = 30;
  const next = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const diff = Math.round((next.getTime() - today.getTime()) / 86400000);
  const daysLeft = Math.max(1, Math.min(cycleDays, diff));
  return { daysLeft, cycleDays, frac: daysLeft / cycleDays };
}

// Conversion to a common currency (USD) so cross-currency totals can be compared
// and prorated without treating, say, CA$105 as larger than $79. Derived from the
// default-rate table (CAD ≈ 1.33 × USD).
const USD_VALUE: Record<Currency, number> = { USD: 1, CAD: 0.75 };
// A currency with no published conversion is compared at par with USD — the
// rate was entered by hand, so there is nothing better to convert it by.
function usdValue(c: Currency): number { return USD_VALUE[c] ?? 1; }
function toUSD(amount: number, c: Currency): number { return amount * usdValue(c); }

type Target = {
  tier: PaidTier;
  cycle: BillingCycle;
  rate: number;
  seats: number;
  payment: PaymentCollection;
  currency: Currency;
};

/** `oldStr` is absent on a row that states a value rather than a change (Seats,
 *  which is locked while editing). */
type ChangeRow = { label: string; oldStr?: string; newStr: string };
// One dot on the billing-impact timeline (Figma 107:1236 "Billing Impact").
type TimelineEntry = { date: string; amount?: string; desc: string; now?: boolean; muted?: boolean };
type ChangePreview = {
  anyChange: boolean;
  label: string;
  channel: "Self-serve" | "CS";
  immediate: boolean;
  prorationParam: string;
  rows: ChangeRow[];
  chargeNow: number;
  chargeStr: string;
  chargeReason: string;
  /** Only the collection method moves — nothing is billed differently. */
  collectionOnly: boolean;
  /** Days left in the current cycle, and its length — the proration basis. */
  daysLeft: number;
  cycleDays: number;
  /** The cycle boundary a scheduled change lands on ("Nov 1, 2026"). */
  renewStr: string;
  applyLabel: string;
  // Subscription-preview redesign (Figma 107:1236): an "Effective Today"-style
  // pill on the What's-Changing header, and the Billing Impact timeline.
  pill: { text: string; muted: boolean } | null;
  timeline: TimelineEntry[];
};

function computeChange(cur: CurrentSub, tgt: Target): ChangePreview {
  const oldSym = currencySymbol(cur.currency);
  const newSym = currencySymbol(tgt.currency);
  const oldTotal = cur.rate * cur.seats;
  const newTotal = tgt.rate * tgt.seats;
  // Cycle-native totals can't be compared across a cycle switch ($400/yr is not
  // ten times "bigger" than $40/mo), so every economic test below — direction,
  // proration, the recurring delta — runs on the monthly equivalent.
  const oldMonthly = monthlyRate(cur.rate, cur.cycle) * cur.seats;
  const newMonthly = monthlyRate(tgt.rate, tgt.cycle) * tgt.seats;
  const dir = TIER_ORDER[tgt.tier] - TIER_ORDER[cur.tier];
  const cycleChanged = cur.cycle !== tgt.cycle;
  const toAnnual = tgt.cycle === "Annual";
  const rateChanged = cur.rate !== tgt.rate;
  const currencyChanged = cur.currency !== tgt.currency;
  const seatsChanged = cur.seats !== tgt.seats;
  const paymentChanged = cur.payment !== tgt.payment;
  const billingChanged = dir !== 0 || cycleChanged || rateChanged || seatsChanged || currencyChanged;
  const anyChange = billingChanged || paymentChanged;

  const { daysLeft, cycleDays, frac } = daysLeftInCycle(cur.nextBillingDate, cur.cycle);
  const renew = cur.nextBillingDate;

  // Normalise to USD so cross-currency edits compare and prorate sensibly
  // (a CA$105 plan must not read as "larger" than a $79 one).
  const oldTotalUSD = toUSD(oldMonthly, cur.currency);
  const newTotalUSD = toUSD(newMonthly, tgt.currency);
  const totalEps = Math.max(1, oldTotalUSD * 0.01);
  const econDown = oldTotalUSD - newTotalUSD > totalEps;
  // Old recurring total expressed in the target currency, for the proration delta.
  const oldTotalInTgt = oldMonthly * (usdValue(cur.currency) / usdValue(tgt.currency));
  // Per-seat economic comparison (drives the price-increase / decrease label).
  const oldRateUSD = toUSD(monthlyRate(cur.rate, cur.cycle), cur.currency);
  const newRateUSD = toUSD(monthlyRate(tgt.rate, tgt.cycle), tgt.currency);
  const rateEconChanged = Math.abs(newRateUSD - oldRateUSD) > Math.max(0.5, oldRateUSD * 0.01);

  // ── Label ──
  const parts: string[] = [];
  if (cycleChanged) parts.push(toAnnual ? "Monthly → Annual" : "Annual → Monthly");
  if (dir > 0) parts.push("Tier upgrade");
  else if (dir < 0) parts.push("Tier downgrade");
  if (currencyChanged) parts.push(`Currency ${cur.currency} → ${tgt.currency}`);
  if (rateEconChanged && dir === 0 && !cycleChanged) parts.push(newRateUSD > oldRateUSD ? "Price increase" : "Price decrease");
  else if (rateEconChanged) parts.push("custom rate");
  if (seatsChanged) parts.push(tgt.seats > cur.seats ? "Seats added" : "Seats removed");
  if (parts.length === 0 && paymentChanged) parts.push("Payment method update");
  const label = parts.join(" + ") || "Plan update";

  // ── Immediate vs scheduled ──
  let immediate: boolean;
  if (!billingChanged && paymentChanged) immediate = true; // collection-only change
  else if (cycleChanged) immediate = toAnnual ? dir >= 0 : dir > 0;
  else immediate = !econDown; // an increase or a flat redenomination applies now

  const channel: "Self-serve" | "CS" = immediate ? "Self-serve" : "CS";
  const prorationParam = !billingChanged && paymentChanged
    ? "collection_method update · no proration"
    : immediate
    ? "proration_behavior = always_invoice"
    : "subscription schedule · proration_behavior = none";

  // ── Charge + reason ──
  let chargeNow = 0;
  let chargeReason = "";

  if (!billingChanged && paymentChanged) {
    chargeReason = "Only how invoices are collected changes. Nothing is prorated or charged now.";
  } else if (immediate) {
    // The increase is prorated in the CURRENT cycle's units: `frac` is the share
    // of that cycle left, so on an annual plan it applies to a year's worth of
    // the increase, not a month's (PRD-729 — was charging 1/12 of the amount).
    const cycleMonths = cur.cycle === "Annual" ? 12 : 1;
    const increasePerCycle = Math.max(0, newMonthly - oldTotalInTgt) * cycleMonths;
    chargeNow = increasePerCycle * frac;
    if (chargeNow > 0.005) {
      chargeReason = `+${money(increasePerCycle, newSym)} / ${cycleMonths === 12 ? "yr" : "mo"} · prorated for the ${daysLeft} of ${cycleDays} days left in this cycle.`;
    } else {
      // Applies now but there is nothing to prorate: equal total, currency
      // redenomination, or a cycle switch that does not raise the recurring total.
      chargeReason = currencyChanged
        ? `Billing currency changes to ${tgt.currency}. Amounts are redenominated, not increased — no proration is charged now.`
        : "No increase to the recurring total — no proration is charged now.";
    }
  } else {
    // Scheduled for cycle end — no proration or refund now.
    chargeReason = "No prorations or refunds. The company stays on the current plan until the cycle ends, then moves to the new plan.";
  }

  // The card carries the SAME fields as the untouched summary, in the order the
  // form on the left puts them: a row the edit did not touch states its value,
  // and only the ones that moved read old -> new. Dropping untouched rows made
  // the card change shape with every edit and took away the context the changed
  // numbers are read against.
  const diff = (label: string, changed: boolean, oldStr: string, newStr: string): ChangeRow =>
    changed ? { label, oldStr, newStr } : { label, newStr };
  const rows: ChangeRow[] = [
    { label: "Plan", newStr: "Subscription" },
    diff("Tier", dir !== 0, cur.tier, tgt.tier),
    diff("Cycle", cycleChanged, cycleWord(cur.cycle), cycleWord(tgt.cycle)),
    // A cycle switch re-denominates the per-seat price even when the rate
    // itself holds, so that counts as a change to this row too.
    diff(
      "Per Seat",
      rateChanged || currencyChanged || cycleChanged,
      perSeatDisplay(cur.rate, cur.cycle, oldSym),
      perSeatDisplay(tgt.rate, tgt.cycle, newSym),
    ),
    diff("Seats", seatsChanged, `${cur.seats}`, `${tgt.seats}`),
    diff("Payment", paymentChanged, payLabel(cur.payment), payLabel(tgt.payment)),
  ];
  // What the company is invoiced each cycle. It closes the card whether or not
  // the edit moved it, so the reader can always see what the plan costs.
  const oldTotalStr = totalDisplay(oldTotal, cur.cycle, oldSym);
  const newTotalStr = totalDisplay(newTotal, tgt.cycle, newSym);
  rows.push(diff("Recurring", oldTotalStr !== newTotalStr, oldTotalStr, newTotalStr));

  const applyLabel = !anyChange
    ? "Save Changes"
    : !immediate
    ? "Schedule change"
    : chargeNow > 0
    ? `Apply · charge ${money(chargeNow, newSym)}`
    : "Apply change";

  // ── What's-Changing pill + Billing Impact timeline (Figma 107:1236) ──
  const pill: ChangePreview["pill"] = !anyChange
    ? null
    : immediate
    ? { text: "Effective Today", muted: false }
    : { text: "At Cycle End", muted: true };

  // The next billing boundary (cycle end) for the CURRENT sub: monthly subs
  // renew on the next 1st of the month; annual subs on the 1st of their renewal
  // month. The new plan's first full charge lands there; "onward" is one
  // new-cycle later. Amounts are the new recurring total in the target currency.
  const renewDate = cur.cycle === "Annual"
    ? nextFirstOfMonth(MONTH_IDX[renew.slice(0, 3)] ?? appToday().getMonth())
    : new Date(appToday().getFullYear(), appToday().getMonth() + 1, 1);
  const newCycleTotalStr = money(newTotal, newSym);
  const cycleAdj = tgt.cycle === "Annual" ? "annual" : "monthly";
  const remainderWord = cur.cycle === "Annual" ? "year" : "month";
  // Collection-method-only edits (no tier/cycle/rate/seat change) must not be
  // framed as a new tier charge in the timeline.
  const collectionOnly = !billingChanged && paymentChanged;
  const payMethodWord = tgt.payment === "Automatic" ? "automatic card / ACH charge" : "manual invoice";

  let todayAmount: string;
  let todayDesc: string;
  if (!immediate) {
    todayAmount = money(0, newSym);
    todayDesc = `No charge today — the change is scheduled for cycle end on ${fmtFullDate(renewDate)}.`;
  } else if (collectionOnly) {
    todayAmount = money(0, newSym);
    todayDesc = "Collection method updated — nothing prorated or charged today.";
  } else if (chargeNow > 0.005) {
    todayAmount = money(chargeNow, newSym);
    // A mid-cycle upgrade that also switches to annual only prorates the current
    // (monthly) cycle today; the full annual term begins at renewal.
    todayDesc = `Prorated charge for remainder of the ${remainderWord}`;
  } else {
    todayAmount = money(0, newSym);
    todayDesc = currencyChanged
      ? "Redenominated to the new currency — no charge today."
      : "Applies now — no proration is charged today.";
  }

  const timeline: TimelineEntry[] = anyChange
    ? [
        {
          date: `Today · ${fmtTimelineDate(appToday())}`,
          amount: todayAmount,
          desc: todayDesc,
          now: true,
        },
        {
          // "<date> Onwards" folds the old "first full charge" and "recurring"
          // dots into the one entry the node shows (616:1060).
          date: `${fmtTimelineDate(renewDate)} Onwards`,
          amount: newCycleTotalStr,
          desc: collectionOnly
            ? `Recurring ${cycleAdj} charge collected via ${payMethodWord}`
            : immediate
            ? `First full ${cycleAdj} charge for the ${tgt.tier} Tier`
            : `New plan starts — first full ${cycleAdj} charge for the ${tgt.tier} Tier`,
        },
      ]
    : [];

  return {
    anyChange, label, channel, immediate, prorationParam, rows,
    chargeNow, chargeStr: money(chargeNow, newSym), chargeReason,
    collectionOnly, daysLeft, cycleDays, renewStr: fmtFullDate(renewDate),
    applyLabel, pill, timeline,
  };
}

// The four wizard cases normalise into one PreviewModel, so the rail and the
// save-confirmation modal render from a single shape.
function buildPreviewModel({
  change, planTypeChange, currentSub,
  plan, tier, billingCycle, payment, effectiveRate, seatCount, planTotal, sym,
  freeAccessEndDate, isEdit, planDirty, currentPlan, currentAccessEnd, currentPlanKind, trialDays,
}: {
  trialDays: number;
  change: ChangePreview | null;
  planTypeChange: { target: string; renew: string } | null;
  currentSub: CurrentSub | null;
  plan: Plan;
  tier: PaidTier;
  billingCycle: BillingCycle;
  payment: PaymentCollection;
  effectiveRate: number;
  seatCount: number;
  planTotal: number;
  sym: string;
  /** "YYYY-MM-DD" from the Access End Date field, "" until one is picked. */
  freeAccessEndDate: string;
  isEdit: boolean;
  /** Whether any plan field differs from the values the wizard loaded. */
  planDirty: boolean;
  /** The company's plan as it stands today — the untouched-edit summary. */
  currentPlan: PreviewRow[] | null;
  /** The Free Access end date the company arrived with ("" if it had none),
   *  or null when it isn't on Free Access at all. */
  currentAccessEnd: string | null;
  /** The plan the company arrived on; null when creating one. */
  currentPlanKind: Plan | null;
}): PreviewModel {
  const model: PreviewModel =
    // Editing, nothing touched yet: there is no change to preview, so the card
    // states the plan as it stands instead. This runs ahead of computeChange,
    // which would otherwise answer the same case with its empty card.
    isEdit && !planDirty
      ? currentPlan
        ? { rows: currentPlan, timeline: [] }
        : { empty: plan === "complimentary" ? NO_ACCESS_CHANGES : NO_BILLING_CHANGES, rows: [], timeline: [] }
      // Already on Free Access and staying there: the end date is the change.
      : currentAccessEnd !== null && plan === "complimentary"
      ? accessChangeToModel(currentAccessEnd, freeAccessEndDate)
      : change
      ? changeToModel(change)
      : planTypeChange && currentSub
      ? planTypeChangeToModel(planTypeChange, currentSub, freeAccessEndDate)
      : createToModel({ plan, tier, billingCycle, payment, effectiveRate, seatCount, planTotal, sym, freeAccessEndDate, trialDays });

  // Converting a trial or a Free Access grant into a Subscription (or between
  // those two) runs through the create model, which describes the NEW plan and
  // nothing else. The plan itself is the headline change, so it leads the card
  // as an old → new row — the way a tier or rate change does.
  const planChanged = isEdit && currentPlanKind !== null && currentPlanKind !== plan;
  const showPlanRow = planChanged && !model.empty && !change && !planTypeChange;
  return showPlanRow
    ? {
        ...model,
        rows: [
          { label: "Plan", oldStr: planLabel(currentPlanKind), newStr: planLabel(plan) },
          ...model.rows.filter((r) => r.label !== "Plan"),
        ],
      }
    : model;
}

/* Confirmation step for a Manage Subscription save (General Modal, Figma
   667:884). It lists ONLY what changes, old → new — unlike the preview rail,
   which keeps every field for context — then says what saving charges today,
   as pop-up content. A change of plan (a conversion, a reactivation, a move
   onto Free Access) makes every field of the new plan a change, so those rows
   come along with "—" as their old value. */
function SaveChangesModal({
  model, effect, onCancel, onConfirm,
}: {
  model: PreviewModel;
  effect: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useDsText();
  const planChanged = model.rows.some((r) => r.label === "Plan" && r.oldStr != null);
  const rows = planChanged
    ? model.rows.map((r) => (r.oldStr != null ? r : { ...r, oldStr: "—" }))
    : model.rows.filter((r) => r.oldStr != null);
  return (
    <PrmModal
      title={t("Save Changes")}
      description="Review the change before it is applied."
      confirmLabel={t("Save Changes")}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <div className="prm-stack">
        {rows.length > 0 && (
          <div className="sub-summary">
            {rows.map((r) => (
              <div className="sub-summary-row" key={r.label}>
                <span className="sub-summary-label">{t(r.label)}</span>
                <span className="sub-summary-val">
                  {r.oldStr != null && (
                    <>
                      <span className="sub-summary-old">{r.oldStr}</span>
                      <span className="sub-summary-arrow">→</span>
                    </>
                  )}
                  <span className="sub-summary-new">{r.newStr}</span>
                </span>
              </div>
            ))}
          </div>
        )}
        <p className="prm-content">{effect}</p>
      </div>
    </PrmModal>
  );
}

// Presentational billing-impact rail shown on the Plan step.
function BillingImpactRail({ model }: { model: PreviewModel }) {
  return (
    <aside className="cw-impact">
      <h2 className="cw-impact-title">Preview</h2>
      <SubPreview model={model} />
    </aside>
  );
}

// Normalised model for the subscription preview. `rows` are either diffs
// (old → new, when there is a prior subscription) or plain summary values
// (new only, when creating). `empty` is the no-change-yet edit state.
type PreviewRow = { label: string; oldStr?: string; newStr: string };
type PreviewModel = {
  empty?: { title: string; sub: string };
  rows: PreviewRow[];
  timeline: TimelineEntry[];
};

/* The untouched Manage Subscription state: rather than an empty card, the rail
   states the plan as it stands today — every field the form below can change,
   plus the totals and dates those fields drive. Values only, no old → new.
   Status is deliberately absent: it is not a field this form changes, and the
   Companies table's status pill already says it. */
function planLabel(kind: Plan): string {
  return kind === "subscription" ? "Subscription" : kind === "free-trial" ? "Free Trial" : "Free Access";
}

function currentPlanRows(company: Company, billing: CompanyBilling): PreviewRow[] {
  const sym = currencySymbol(billing.currency);
  const kind = planFor(company);
  const row = (label: string, newStr: string) => ({ label, newStr });

  if (kind === "complimentary") {
    return [
      row("Plan", "Free Access"),
      // Past tense once the grant has lapsed, the way the trial row reads — the
      // card is the only place the state is stated, so "Ends" on a date that
      // has been and gone would read as though access were still running.
      row(
        billing.status === "Free Access Ended" ? "Access Ended" : "Access Ends",
        fmtAccessDate(company.freeAccessEndDate ?? ""),
      ),
    ];
  }
  if (kind === "free-trial") {
    return [
      row("Plan", "Free Trial"),
      row(billing.status === "Free Trial" ? "Trial Ends" : "Trial Ended", billing.trialEndsOn),
    ];
  }

  const cycle = billing.billingCycle;
  // The currency reads off the Per Seat amount's own prefix, and the total and
  // the next invoice date are consequences rather than fields of this form.
  return [
    row("Plan", "Subscription"),
    ...(company.tier ? [row("Tier", company.tier)] : []),
    row("Cycle", cycleWord(cycle)),
    row("Per Seat", perSeatDisplay(billing.ratePerSeat, cycle, sym)),
    row("Seats", company.seats.toLocaleString()),
    row("Payment", payLabel(billing.payment)),
    row("Recurring", totalDisplay(billing.ratePerSeat * company.seats, cycle, sym)),
  ];
}

/* The no-change-yet edit state. A paid subscription lists the levers it has;
   a company on Free Access has only the plan itself and its end date. */
const NO_BILLING_CHANGES = {
  title: "No billing changes",
  sub: "Change the tier, cycle, rate, seats, or payment method to preview the impact.",
};
const NO_ACCESS_CHANGES = {
  title: "No changes",
  sub: "Change the plan or the access end date to preview the impact.",
};

// Editing a running paid subscription (plan stays "subscription").
function changeToModel(change: ChangePreview): PreviewModel {
  if (!change.anyChange) {
    return { empty: NO_BILLING_CHANGES, rows: [], timeline: [] };
  }
  return {
    rows: change.rows.map((r) => ({ label: r.label, oldStr: r.oldStr, newStr: r.newStr })),
    timeline: change.timeline,
  };
}

/* Editing a company that is already on Free Access. The only thing there is to
   change is when the access ends, so the card diffs that one field the way the
   subscription card diffs a rate. */
function accessChangeToModel(prevIso: string, nextIso: string): PreviewModel {
  const next = parseAccessEnd(nextIso);
  const prev = parseAccessEnd(prevIso);
  // Pulling the end date in is the same edit run the other way, so it says so
  // rather than calling a cut short an extension.
  const shortened = !!prev && !!next && next.getTime() < prev.getTime();
  return {
    rows: [
      { label: "Plan", newStr: "Free Access" },
      { label: "Access Ends", oldStr: fmtAccessDate(prevIso), newStr: fmtAccessDate(nextIso) },
    ],
    timeline: [
      {
        date: `Today · ${fmtTimelineDate(appToday())}`,
        desc: shortened
          ? "Complimentary free access shortened. No charge or payment method required"
          : "Complimentary free access extended. No charge or payment method required",
        now: true,
      },
      ...(next
        ? [{
            date: `Free Access Ends · ${fmtTimelineDate(next)}`,
            desc: "Complimentary Free Access can be reinstated",
          }]
        : []),
    ],
  };
}

// Editing a running paid subscription, switching plan type away from
// subscription (→ Free Trial / Free Access). Scheduled for cycle end; no charge.
function planTypeChangeToModel(
  ptc: { target: string; renew: string },
  cur: CurrentSub,
  freeAccessEndDate: string,
): PreviewModel {
  const curSym = currencySymbol(cur.currency);
  const curTotal = cur.rate * cur.seats;
  const isTrial = ptc.target === "Free Trial";
  // The true cycle boundary, computed the same way as computeChange(): monthly
  // subs end at the next 1st of the month; annual subs at their renewal month's
  // 1st. (The stored nextBillingDate month is only meaningful for annual subs.)
  const renewDate = cur.cycle === "Annual"
    ? nextFirstOfMonth(MONTH_IDX[ptc.renew.slice(0, 3)] ?? appToday().getMonth())
    : new Date(appToday().getFullYear(), appToday().getMonth() + 1, 1);
  const renewStr = fmtFullDate(renewDate);
  return {
    rows: [
      { label: "Plan", oldStr: `${cur.tier} Subscription`, newStr: ptc.target },
      // A grant has an end date; a trial's length is set in Product Config.
      ...(isTrial ? [] : [{ label: "Access Ends", newStr: fmtAccessDate(freeAccessEndDate) }]),
      { label: "Recurring", oldStr: totalDisplay(curTotal, cur.cycle, curSym), newStr: money(0, curSym) },
    ],
    timeline: [
      {
        date: `Today · ${fmtTimelineDate(appToday())}`,
        amount: money(0, curSym),
        desc: `No charge today — the change is scheduled for cycle end on ${renewStr}.`,
        now: true,
      },
      {
        date: `${fmtTimelineDate(renewDate)} Onwards`,
        amount: money(0, curSym),
        desc: isTrial
          ? "Subscription ends and the free trial begins — converts to a paid subscription when the trial ends"
          : "Subscription ends and free access begins — continues until it is manually revoked",
      },
    ],
  };
}

// Creating a new company, or editing one without a running paid subscription.
// No prior state to diff against, so the timeline is built from the form alone.
function createToModel({
  plan, tier, billingCycle, payment, effectiveRate, seatCount, planTotal, sym, freeAccessEndDate, trialDays,
}: {
  /** Product Config's B2B Free Trial length. */
  trialDays: number;
  plan: Plan;
  tier: PaidTier;
  billingCycle: BillingCycle;
  payment: PaymentCollection;
  effectiveRate: number;
  seatCount: number;
  planTotal: number;
  sym: string;
  freeAccessEndDate: string;
}): PreviewModel {
  const today = appToday();
  const y = today.getFullYear();
  const m = today.getMonth();
  const todayLabel = `Today · ${fmtTimelineDate(today)}`;

  if (plan === "free-trial") {
    // The same date handleCreate stores on the company (trialEndDate).
    const trialEnd = trialEndFrom(today, trialDays);
    return {
      rows: [{ label: "Plan", newStr: "Free Trial" }],
      timeline: [
        {
          date: todayLabel,
          amount: money(0, sym),
          desc: "Free Trial begins. No charge or payment required",
          now: true,
        },
        {
          date: `Trial Ends · ${fmtTimelineDate(trialEnd)}`,
          desc: `Trial length is set in Product Config (${trialDays} days)`,
        },
      ],
    };
  }

  if (plan === "complimentary") {
    // The end date is required to save, but the preview renders while the field
    // is still empty. A dot that can't name its date says nothing, so it is left
    // out entirely until one is picked — and with no second dot the timeline
    // draws no connector below the first, which is what makes the half-line
    // hanging off the bottom impossible.
    const accessEnd = parseAccessEnd(freeAccessEndDate);
    return {
      rows: [
        { label: "Plan", newStr: "Free Access" },
        { label: "Access Ends", newStr: fmtAccessDate(freeAccessEndDate) },
      ],
      timeline: [
        {
          date: todayLabel,
          desc: "Free Access granted. No charge or payment method required",
          now: true,
        },
        // Mirrors the trial's second dot: the end date, then what happens after
        // it — no amount, since nothing is charged either way.
        ...(accessEnd
          ? [{
              date: `Free Access Ends · ${fmtTimelineDate(accessEnd)}`,
              desc: "Complimentary Free Access can be reinstated",
            }]
          : []),
      ],
    };
  }

  // New subscription — effective today. Everyone bills on the 1st, so both
  // cycles are prorated for the remainder of THIS month today and then charged
  // in full on the 1st: a month's worth on Monthly, the year's on Annual.
  // No rate chosen yet — a currency the catalogue does not price, and no saved
  // price picked. The rows still describe the plan, but Per Seat has nothing to
  // state and there is no amount to build a timeline of charges from.
  const hasRate = effectiveRate > 0;
  // Same order as the form on the left: Tier · Cycle · Per Seat · Seats.
  const rows: PreviewRow[] = [
    { label: "Tier", newStr: tier },
    { label: "Cycle", newStr: cycleWord(billingCycle) },
    { label: "Per Seat", newStr: hasRate ? perSeatDisplay(effectiveRate, billingCycle, sym) : "—" },
    { label: "Seats", newStr: seatCount.toLocaleString() },
    { label: "Payment", newStr: payLabel(payment) },
  ];
  if (!hasRate) return { rows, timeline: [] };

  const { frac } = daysLeftInCycle("", "Monthly");
  const firstFullDate = new Date(y, m + 1, 1);
  // Today's proration covers the rest of this month either way, so an annual
  // plan prorates its MONTHLY equivalent — the year itself starts on the 1st.
  const proratedNow = money(monthlyRate(planTotal, billingCycle) * frac, sym);
  const timeline: TimelineEntry[] = [
    {
      date: todayLabel,
      amount: proratedNow,
      desc: "Prorated charge for remainder of the month",
      now: true,
    },
    {
      date: `${fmtTimelineDate(firstFullDate)} Onwards`,
      amount: money(planTotal, sym),
      desc: billingCycle === "Annual"
        ? `Recurring annual charge for the ${tier} Tier`
        : `First full monthly charge for the ${tier} Tier`,
    },
  ];

  return { rows, timeline };
}

// Subscription preview (Figma 616:969): a headerless summary card — old → new
// where there is a prior value — over the billing timeline. Both sit directly in
// the rail; there are no section headers between them.
function SubPreview({ model }: { model: PreviewModel }) {
  const t = useDsText();
  if (model.empty) {
    return (
      <div className="sub-preview-empty">
        <div className="sub-preview-empty-title">{model.empty.title}</div>
        <div className="sub-preview-empty-sub">{model.empty.sub}</div>
      </div>
    );
  }
  return (
    <>
      {model.rows.length > 0 && (
        <div className="sub-summary">
          {model.rows.map((r) => (
            <div className="sub-summary-row" key={r.label}>
              <span className="sub-summary-label">{t(r.label)}</span>
              <span className="sub-summary-val">
                {r.oldStr != null && (
                  <>
                    <span className="sub-summary-old">{r.oldStr}</span>
                    <span className="sub-summary-arrow">→</span>
                  </>
                )}
                <span className="sub-summary-new">{r.newStr}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {/* An empty timeline renders nothing at all, rather than an empty rail —
          there is no price yet, so there are no charges to lay out. */}
      {model.timeline.length > 0 && (
      <div className="sub-timeline">
        {model.timeline.map((tl, i) => (
          <div className="sub-timeline-item" key={i}>
            <div className="sub-timeline-rail">
              <span className={`sub-timeline-dot ${tl.now ? "is-now" : ""}`} />
              {i < model.timeline.length - 1 && <span className="sub-timeline-divider" />}
            </div>
            <div className="sub-timeline-body">
              <p className="sub-timeline-date">{t(tl.date)}</p>
              {tl.amount != null && (
                <p className={`sub-timeline-amount ${tl.muted ? "is-muted" : ""}`}>{tl.amount}</p>
              )}
              <p className="sub-timeline-desc">{t(tl.desc)}</p>
            </div>
          </div>
        ))}
      </div>
      )}
    </>
  );
}

/* ─────────────── Step 1 — Company Details ─────────────── */

function Step1Details({
  nameMissing = false,
  touch,
  name, setName,
  companySize, setCompanySize,
  website, setWebsite,
  phone, setPhone,
  websiteMissing = false,
  websiteError = null,
  taxStatus, setTaxStatus,
  assignedCsm, setAssignedCsm,
  assignedSalesRep, setAssignedSalesRep,
  country, setCountry,
  addrLine1, setAddrLine1,
  addrLine2, setAddrLine2,
  addrCity, setAddrCity,
  addrPin, setAddrPin,
  zipMissing = false,
  zipInvalid = null,
  addrState, setAddrState,
  industries, setIndustries,
  partnerships, setPartnerships,
  tradeOptions, partnershipOptions,
  onNavigateToProductConfig,
}: {
  /** The company's own number — not the Admin's (PRD-717). */
  phone: string; setPhone: (v: string) => void;
  /** Product Config's Trade and Partnership lists (live). */
  tradeOptions: string[];
  partnershipOptions: string[];
  nameMissing?: boolean;
  touch: (key: string) => void;
  name: string; setName: (v: string) => void;
  companySize: CompanySize | undefined; setCompanySize: (v: CompanySize | undefined) => void;
  website: string; setWebsite: (v: string) => void;
  /** Details was left with the Website empty. */
  websiteMissing?: boolean;
  /** Not a valid address, or another company already uses it. */
  websiteError?: string | null;
  taxStatus: TaxStatus; setTaxStatus: (v: TaxStatus) => void;
  assignedCsm: string; setAssignedCsm: (v: string) => void;
  assignedSalesRep: string; setAssignedSalesRep: (v: string) => void;
  country: string; setCountry: (v: string) => void;
  addrLine1: string; setAddrLine1: (v: string) => void;
  addrLine2: string; setAddrLine2: (v: string) => void;
  addrCity: string; setAddrCity: (v: string) => void;
  addrPin: string; setAddrPin: (v: string) => void;
  /** Details was left with the Zipcode empty — reddens the Address shell and
   *  says so in its label row. */
  zipMissing?: boolean;
  /** The Zipcode doesn't fit the Country's format — the label-row message. */
  zipInvalid?: string | null;
  addrState: string; setAddrState: (v: string) => void;
  industries: string[]; setIndustries: (v: string[]) => void;
  partnerships: string[]; setPartnerships: (v: string[]) => void;
  onNavigateToProductConfig?: () => void;
}) {
  const t = useDsText();
  // Either address menu open whitens the whole shell (1550:2709) — the menus
  // are portaled and take focus, so :focus-within alone would drop the edge.
  const [countryOpen, setCountryOpen] = useState(false);
  const [stateOpen, setStateOpen] = useState(false);
  // The country's states / provinces, or null for a free-text State.
  const stateOptions = stateOptionsFor(country);
  /* A value the company already carries stays pickable (and removable) even
     if Product Config has since dropped it from the list. */
  const withCurrent = (opts: string[], current: string[]) => [
    ...opts,
    ...current.filter((v) => !opts.includes(v)),
  ];
  return (
    <>
      <h1 className="tasks-title">{t("Company Details")}</h1>
      <p className="tasks-subtitle wizard-desc">
        {t("Identify the company. Trade and partnership are used for segmentation and reporting.")}
      </p>

      <div className="form-group" onBlur={leave(() => touch("name"))}>
        <label className="form-label">
          {t("Company Name")}<span className="req">*</span>
          {nameMissing && <span className="form-label-error">{t("Company Name cannot be left empty")}</span>}
          {/* Admin- and receipt-facing, never truncated in the app: the hard
              128 limit only, no amber warning. */}
          <LimitError max={NAME_MAX} values={[name]} warn={false} />
        </label>
        <LimitedInput
          max={NAME_MAX}
          warn={false}
          autoFocus
          className={`form-input${nameMissing ? " has-error" : ""}`}
          aria-invalid={nameMissing || undefined}
          placeholder={t("Company Name")}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <p className="form-help">{t("This will be the name shown on Stripe's receipts")}</p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Company Size")}</label>
        {/* Optional, so "None" leads and takes the neutral active — an unset
            size never reads as a deliberate choice. */}
        <div className="seg-control">
          <button
            type="button"
            className={`seg-btn ${companySize === undefined ? "active" : ""}`}
            onClick={() => setCompanySize(undefined)}
          >
            {t("None")}
          </button>
          {COMPANY_SIZES.map((s) => (
            <button
              key={s}
              type="button"
              className={`seg-btn ${companySize === s ? "active accent" : ""}`}
              onClick={() => setCompanySize(s)}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="form-group" onBlur={leave(() => touch("website"))}>
        <label className="form-label">
          {t("Website")}<span className="req">*</span>
          {websiteMissing && <span className="form-label-error">{t("Website cannot be left empty")}</span>}
          {!websiteMissing && websiteError && <span className="form-label-error">{t(websiteError)}</span>}
        </label>
        <input
          type="url"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          className={`form-input${websiteMissing || websiteError ? " has-error" : ""}`}
          aria-invalid={websiteMissing || !!websiteError || undefined}
          placeholder={t("www.company.com")}
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      <div className="form-group">
        <label className="form-label">{t("Phone Number")}</label>
        <PhoneField phone={phone} setPhone={setPhone} />
      </div>

      <div className="form-group" onBlur={leave(() => touch("zip"))}>
        <label className="form-label">
          Address<span className="req">*</span>
          {zipMissing && <span className="form-label-error">{t("Zip Code cannot be left empty")}</span>}
          {zipInvalid && <span className="form-label-error">{zipInvalid}</span>}
        </label>
        <div
          className={`address-field${countryOpen || stateOpen ? " is-open" : ""}${
            zipMissing || zipInvalid ? " has-error" : ""
          }`}
        >
          <SelectField
            value={country}
            options={COUNTRY_OPTIONS}
            onChange={(next) => {
              // A state from the old country means nothing in the new one.
              if (next !== country && !stateOptionsFor(next)?.includes(addrState)) setAddrState("");
              setCountry(next);
            }}
            onOpenChange={setCountryOpen}
            searchPlaceholder={t("Search Countries...")}
            maxVisibleOptions={5}
            renderTrigger={({ toggle, label }) => (
              <button type="button" className="address-row address-row-btn" onClick={toggle}>
                <span className="address-select">{label}</span>
                <span className="address-chevron"><DropdownCaretIcon /></span>
              </button>
            )}
          />
          <input
            className="address-input"
            placeholder={t("Address Line 1 (Optional)")}
            value={addrLine1}
            onChange={(e) => setAddrLine1(e.target.value)}
          />
          <input
            className="address-input"
            placeholder={t("Address Line 2 (Optional)")}
            value={addrLine2}
            onChange={(e) => setAddrLine2(e.target.value)}
          />
          <div className="address-split">
            <input
              className="address-input address-cell"
              placeholder={t("City (Optional)")}
              value={addrCity}
              onChange={(e) => setAddrCity(e.target.value)}
            />
            <input
              className="address-input address-cell"
              placeholder={zipRequired(country) ? "Zipcode*" : "Zipcode"}
              value={addrPin}
              aria-invalid={zipMissing || !!zipInvalid || undefined}
              onChange={(e) => {
                const zip = e.target.value;
                setAddrPin(zip);
                // The zipcode pins down the rest of the address, so a complete
                // one fills the fields it determines. They stay editable —
                // this only runs again if the zipcode itself changes.
                const match = lookupZip(zip);
                if (match) {
                  setCountry(match.country);
                  setAddrState(match.state);
                  if (match.city) setAddrCity(match.city);
                }
              }}
            />
          </div>
          {stateOptions ? (
            <SelectField
              value={addrState}
              options={stateOptions}
              onChange={setAddrState}
              onOpenChange={setStateOpen}
              placeholder={country === "Canada" ? "Province" : "State"}
              searchPlaceholder={country === "Canada" ? "Search Provinces..." : "Search States..."}
              maxVisibleOptions={5}
              renderTrigger={({ toggle, label, isPlaceholder }) => (
                <button type="button" className="address-row address-row-btn" onClick={toggle}>
                  <span className={`address-select ${isPlaceholder ? "is-placeholder" : ""}`}>{label}</span>
                  <span className="address-chevron"><DropdownCaretIcon /></span>
                </button>
              )}
            />
          ) : (
            <input
              className="address-input"
              placeholder={t("State (Optional)")}
              value={addrState}
              onChange={(e) => setAddrState(e.target.value)}
            />
          )}
        </div>
        <p className="form-help">
          {zipRequired(country)
            ? t("Country and Zipcode are mandatory")
            : `${t("Country is mandatory.")} ${country} ${t("doesn't use postal codes, so Zipcode is optional")}`}
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Tax Status")}<span className="req">*</span></label>
        <SelectField value={taxStatus} options={TAX_STATUSES} onChange={setTaxStatus} dsCase />
        <p className="form-help">
          Refer to{" "}
          <a
            href="https://docs.stripe.com/tax/zero-tax"
            target="_blank"
            rel="noopener noreferrer"
            className="text-link"
          >
            {t("Stripe's Documentation")}
          </a>{" "}
          for more details
        </p>
      </div>

      <div className="form-row-2">
        <div className="form-group">
          <label className="form-label">{t("Trade")}</label>
          <MultiSelect
            options={withCurrent(tradeOptions, industries)}
            value={industries}
            onChange={setIndustries}
            placeholder={t("Select Trade")}
            searchPlaceholder={t("Search Trade...")}
          />
          <p className="form-help co-w-manage-link">
            {t("Manage Trade on")}{" "}
            <a
              href="#"
              className="text-link"
              onClick={(e) => {
                e.preventDefault();
                onNavigateToProductConfig?.();
              }}
            >
              {t("Product Config")}
            </a>
          </p>
        </div>
        <div className="form-group">
          <label className="form-label">{t("Partnership")}</label>
          <MultiSelect
            options={withCurrent(partnershipOptions, partnerships)}
            value={partnerships}
            onChange={setPartnerships}
            placeholder={t("Select Partnerships")}
            searchPlaceholder={t("Search Partnerships...")}
          />
          <p className="form-help co-w-manage-link">
            {t("Manage Partnerships on")}{" "}
            <a
              href="#"
              className="text-link"
              onClick={(e) => {
                e.preventDefault();
                onNavigateToProductConfig?.();
              }}
            >
              {t("Product Config")}
            </a>
          </p>
        </div>
      </div>

      <div className="form-row-2">
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label className="form-label">{t("Assigned CSM")}</label>
          <SelectField
            value={assignedCsm}
            options={CSM_OPTIONS}
            onChange={setAssignedCsm}
            placeholder={t("Unassigned")}
          />
        </div>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label className="form-label">{t("Assigned Sales Rep")}</label>
          <SelectField
            value={assignedSalesRep}
            options={SALES_REP_OPTIONS}
            onChange={setAssignedSalesRep}
            placeholder={t("Unassigned")}
          />
        </div>
      </div>
    </>
  );
}

/* ─────────────── Step 2 — Admin Account ─────────────── */


function StepAdminAccount({
  holderMissing = false,
  emailMissing = false,
  touch,
  contactName, setContactName,
  email, setEmail,
  adminUser,
  onSelectUser,
  onClearUser,
}: {
  holderMissing?: boolean;
  emailMissing?: boolean;
  touch: (key: string) => void;
  contactName: string; setContactName: (v: string) => void;
  email: string; setEmail: (v: string) => void;
  /** The existing user picked as Admin, if any — locks the fields below. */
  adminUser?: { id: string; name: string };
  onSelectUser: () => void;
  onClearUser: () => void;
}) {
  const t = useDsText();
  const openProfile = (id: string) =>
    window.open(
      `${window.location.origin}${window.location.pathname}?profile=${encodeURIComponent(id)}`,
      "_blank",
      "noopener",
    );
  return (
    <>
      <h1 className="tasks-title">{t("Admin Account")}</h1>
      <p className="tasks-subtitle wizard-desc">
        {t("The primary contact and first Admin account for the company.")}
      </p>

      {/* No banner icon (Eshwar → Priyansh, 2026-11-28). */}
      {!adminUser && (
        <NoteCard
          className="admin-existing-note"
          title="Already a SkillCat User?"
          body={t("Select an existing user as the Admin instead of creating a new account.")}
          action={
            <button type="button" className="cta-quiet" onClick={onSelectUser}>
              {t("Select User")}
            </button>
          }
        />
      )}

      <div className={adminUser ? "admin-lock" : undefined}>
      <LockedField
        locked={!!adminUser}
        title="Existing User Selected"
        sub={adminUser ? `Name and Email come from ${adminUser.name}'s profile and can't be edited here.` : ""}
        action={adminUser && (
          <span className="admin-existing-actions">
            <button
              type="button"
              className="note-card-icon-btn"
              data-tip="Open full profile in a new tab"
              aria-label="Open full profile in a new tab"
              onClick={() => openProfile(adminUser.id)}
            >
              <RowExternalLinkIcon />
            </button>
            <button type="button" className="cta-quiet" onClick={onSelectUser}>{t("Change User")}</button>
            <button type="button" className="cta-quiet" onClick={onClearUser}>{t("Remove")}</button>
          </span>
        )}
      >

      <div className="form-group" onBlur={leave(() => touch("holder"))}>
        <label className="form-label">
          {t("Account Holder")}<span className="req">*</span>
          {holderMissing && <span className="form-label-error">{t("Account Holder cannot be left empty")}</span>}
          {/* Admin-facing, never truncated: the hard 128 limit only. */}
          <LimitError max={NAME_MAX} values={[contactName]} warn={false} />
        </label>
        <LimitedInput
          max={NAME_MAX}
          warn={false}
          autoFocus
          className={`form-input${holderMissing ? " has-error" : ""}`}
          aria-invalid={holderMissing || undefined}
          placeholder={t("Name...")}
          value={contactName}
          onChange={(e) => setContactName(e.target.value)}
        />
      </div>

      <div className="form-group" style={{ marginBottom: 0 }} onBlur={leave(() => touch("email"))}>
        <label className="form-label">
          Email<span className="req">*</span>
          {emailMissing && <span className="form-label-error">{t("Email cannot be left empty")}</span>}
        </label>
        <input
          className={`form-input${emailMissing ? " has-error" : ""}`}
          aria-invalid={emailMissing || undefined}
          type="email"
          placeholder={t("Email...")}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <p className="form-help">
          {t("Becomes the Stripe billing email and the company's first Admin account.")}
        </p>
      </div>
      </LockedField>
      </div>
    </>
  );
}

/* ─────────────── Step 3 — Plan selection ─────────────── */

function Step2Plan({
  seatsMissing = false,
  priceMissing = false,
  endDateMissing = false,
  touch,
  plan, setPlan,
  tier, setTier,
  billingCycle, setBillingCycle,
  currency, setCurrency,
  priceStr, setPriceStr,
  seats, setSeats,
  payment, setPayment,
  noteRate, noteSym, effectiveRate, planTotal, seatCount, sym,
  savedPrices,
  onCreatePrice,
  trialExpired = false,
  trialLocked = false,
  complimentaryLocked = false,
  automaticLocked = false,
  freeAccessEndDate, setFreeAccessEndDate,
  seatsLocked = false,
  currencyLocked = false,
  hideSummary = false,
  manageMode = false,
  trialDays,
}: {
  /** Product Config's B2B Free Trial length, in days. */
  trialDays: number;
  seatsMissing?: boolean;
  priceMissing?: boolean;
  endDateMissing?: boolean;
  touch: (key: string) => void;
  plan: Plan; setPlan: (v: Plan) => void;
  tier: PaidTier; setTier: (v: PaidTier) => void;
  billingCycle: BillingCycle; setBillingCycle: (v: BillingCycle) => void;
  currency: Currency; setCurrency: (v: Currency) => void;
  priceStr: string; setPriceStr: (v: string) => void;
  seats: string; setSeats: (v: string) => void;
  payment: PaymentCollection; setPayment: (v: PaymentCollection) => void;
  noteRate: number; noteSym: string; effectiveRate: number; planTotal: number; seatCount: number; sym: string;
  savedPrices: SavedPrice[];
  onCreatePrice: () => void;
  trialExpired?: boolean;
  trialLocked?: boolean;
  complimentaryLocked?: boolean;
  automaticLocked?: boolean;
  freeAccessEndDate: string; setFreeAccessEndDate: (v: string) => void;
  seatsLocked?: boolean;
  currencyLocked?: boolean;
  hideSummary?: boolean;
  /** Manage Subscription: this step IS the page, so it heads itself. */
  manageMode?: boolean;
}) {
  const t = useDsText();
  const isSubscription = plan === "subscription";

  // Why an option of the Plan field can't be picked — the lock card's copy.
  // The options themselves keep their normal subtext (the Quiz Structure lock's
  // format). A trial that has expired leaves Free Access open; a paid plan that
  // is still running closes both.
  const trialUnavailable = trialExpired || trialLocked;
  const planLock: { title: string; sub: string } | null = trialExpired
    ? {
        title: "Free Trial Unavailable",
        sub: "This company's trial has already expired. Convert to a Subscription or grant Complimentary Free Access.",
      }
    : trialLocked && complimentaryLocked
    ? {
        title: "Free Trial and Free Access Unavailable",
        sub: "This company is already on a paid plan, so a trial can't be started from here, and its subscription must be cancelled before it can be given Free Access.",
      }
    : trialLocked
    ? {
        title: "Free Trial Unavailable",
        sub: "This company is already on a paid or complimentary plan, so a trial can't be started from here.",
      }
    : complimentaryLocked
    ? {
        title: "Free Access Unavailable",
        sub: "This company's subscription must be cancelled before it can be given Free Access.",
      }
    : null;

  return (
    <>
      <h1 className="tasks-title">{manageMode ? t("Manage Subscription") : t("Plan Selection")}</h1>
      <p className="tasks-subtitle wizard-desc">
        {manageMode ? "Update the company's plan" : "Set up the company's plan"}
      </p>

      <div className="form-group">
        <label className="form-label">{t("Plan")}<span className="req">*</span></label>
        {/* The Quiz Structure lock's format: why an option is unavailable goes
            in the lock card above; every option keeps its own subtext, and only
            the unavailable ones are disabled. */}
        <LockedField
          locked={!!planLock}
          lockChildren={false}
          title={planLock?.title}
          sub={planLock && t(planLock.sub)}
        >
          <div className="radio-card-group">
            <RadioCard
              selected={plan === "subscription"}
              onSelect={() => setPlan("subscription")}
              title="Subscription"
              desc={t("Paid plan. You can set the Tier, Price-Per Seat, and Payment Method")}
            />
            <RadioCard
              selected={plan === "free-trial"}
              onSelect={() => setPlan("free-trial")}
              disabled={trialUnavailable}
              title={t("Free Trial")}
              desc={`${trialDays}-day free trial. No payment method required to start the trial.`}
            />
            <RadioCard
              selected={plan === "complimentary"}
              onSelect={() => setPlan("complimentary")}
              disabled={complimentaryLocked}
              title={t("Complimentary Free Access")}
              desc={t("Free access, with all the same features as that of the Professional Tier.")}
            />
          </div>
        </LockedField>
      </div>

      {isSubscription && (
        <>
          <div className="form-group">
            <label className="form-label">{t("Subscription Tier")}<span className="req">*</span></label>
            <div className="seg-control">
              {(TIERS as PaidTier[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`seg-btn ${tier === t ? "active accent" : ""}`}
                  onClick={() => setTier(t)}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">{t("Billing Cycle")}<span className="req">*</span></label>
            <div className="seg-control">
              {BILLING_CYCLES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`seg-btn ${billingCycle === c ? "active accent" : ""}`}
                  onClick={() => setBillingCycle(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="form-group" onBlur={leave(() => touch("price"))}>
            <label className="form-label">
              {t("Per-Seat Price")}<span className="req">*</span>
              {priceMissing && <span className="form-label-error">{t("Per-Seat Price cannot be left empty")}</span>}
            </label>
            <PerSeatPriceField
              missing={priceMissing}
              currency={currency}
              setCurrency={setCurrency}
              currencyLocked={currencyLocked}
              priceStr={priceStr}
              setPriceStr={setPriceStr}
              savedPrices={savedPrices}
              onCreatePrice={onCreatePrice}
              sym={sym}
              tier={tier}
              billingCycle={billingCycle}
              noteRate={noteRate}
              noteSym={noteSym}
            />
          </div>

          <div className="form-group" onBlur={leave(() => touch("seats"))}>
            <label className="form-label">
              Seats<span className="req">*</span>
              {seatsMissing && <span className="form-label-error">{t("Seats cannot be left empty")}</span>}
            </label>
            <Stepper
              value={seats}
              onChange={setSeats}
              min={1}
              disabled={seatsLocked}
              hasError={seatsMissing}
            />
            <p className="form-help">
              {seatsLocked
                ? t("Seats are added and removed from the Company's Dashboard")
                : t("Minimum 1. Number of seats to be billed for the company's first invoice.")}
            </p>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">{t("Payment Method")}<span className="req">*</span></label>
            <LockedField
              locked={automaticLocked}
              lockChildren={false}
              title={t("Automatic Payment Unavailable")}
              sub={t("Companies can switch to automatic payment via the Billing Tab of their Dashboard.")}
            >
              <div className="radio-card-group">
                <RadioCard
                  selected={payment === "Automatic"}
                  onSelect={() => setPayment("Automatic")}
                  disabled={automaticLocked}
                  title="Automatically charge a payment method"
                  desc="Generates a unique payment link that must be shared with the company"
                />
                <RadioCard
                  selected={payment === "Invoice"}
                  onSelect={() => setPayment("Invoice")}
                  title="Email invoice to pay manually"
                  desc="Payment due 30 days after the invoice is sent"
                />
              </div>
            </LockedField>
          </div>

          {!hideSummary && (
            <div className="co-cost-summary">
              <div className="co-cost-row">
                <span>
                  {sym}{effectiveRate} × {seatCount || 0} seats
                </span>
                <span className="co-cost-total">
                  {sym}{planTotal.toLocaleString()} / {billingCycle === "Annual" ? "year" : "month"}
                </span>
              </div>
              {billingCycle === "Annual" && (
                <div className="co-cost-sub">
                  Billed once a year — {sym}{(planTotal / 12).toLocaleString("en-US", { maximumFractionDigits: 2 })} / month equivalent
                </div>
              )}
            </div>
          )}
        </>
      )}

      {plan === "complimentary" && (
        <div className="form-group" onBlur={leave(() => touch("endDate"))} style={{ marginBottom: 0 }}>
          <label className="form-label">
            {t("Access End Date")}<span className="req">*</span>
            {endDateMissing && <span className="form-label-error">{t("Access End Date cannot be left empty")}</span>}
          </label>
          <DateField
            value={freeAccessEndDate}
            onChange={setFreeAccessEndDate}
            placeholder={t("Select Date...")}
            hasError={endDateMissing}
            shortcuts={freeAccessEndShortcuts()}
          />
        </div>
      )}
    </>
  );
}

/* ─────────────── Per-seat price — combined currency + price dropdown ─────────────── */

function PerSeatPriceField({
  missing = false,
  currency, setCurrency,
  currencyLocked = false,
  priceStr, setPriceStr,
  savedPrices, onCreatePrice,
  sym, tier, billingCycle, noteRate, noteSym,
}: {
  /** The company has had a subscription, so Stripe keeps its currency. */
  currencyLocked?: boolean;
  /** Empty after a touch — the shell's red edge without the not-saved rule. */
  missing?: boolean;
  currency: Currency;
  setCurrency: (v: Currency) => void;
  priceStr: string;
  setPriceStr: (v: string) => void;
  savedPrices: SavedPrice[];
  onCreatePrice: () => void;
  sym: string;
  tier: PaidTier;
  billingCycle: BillingCycle;
  noteRate: number;
  noteSym: string;
}) {
  const t = useDsText();
  // Both halves are SelectFields; these only light the shared shell's open edge.
  const [priceOpen, setPriceOpen] = useState(false);
  const [currencyOpen, setCurrencyOpen] = useState(false);

  const rateOf = (p: SavedPrice) => p.rates[currency] ?? 0;
  const entered = parseFloat(priceStr);
  const hasEntered = !isNaN(entered) && entered > 0;

  /* Saved prices on the selected Subscription Tier and Billing Cycle, and
     available in the chosen currency — a Growth subscription never offers an
     Essentials price, and a Monthly one never offers an Annual price. The menu's search matches the row's text: the amount and the
     price's name, since the row shows both. */
  const cyclePrices = useMemo(
    () => savedPrices.filter((p) => p.tier === tier && p.cycle === billingCycle),
    [savedPrices, tier, billingCycle],
  );
  /* One option string per row — the rate, plus the price's name when it has
     one. Picking a price only sets its rate, so two saved prices that read the
     same are the same pick and collapse into one row. */
  const priceOptionOf = (p: SavedPrice) =>
    `${sym}${rateOf(p)} ${currency}${p.label ? ` · ${p.label}` : ""}`;
  const priceByOption = useMemo(() => {
    const m = new Map<string, SavedPrice>();
    for (const p of cyclePrices) {
      if (rateOf(p) <= 0) continue;
      const o = priceOptionOf(p);
      if (!m.has(o)) m.set(o, p);
    }
    return m;
  }, [cyclePrices, currency, sym]);

  const exact = cyclePrices.find((p) => rateOf(p) === entered) ?? null;
  const unitWordLong = billingCycle === "Annual" ? "year" : "month";

  return (
    <div className="cw-price">
      <div className={`cw-price-field${priceOpen || currencyOpen ? " is-open" : ""}${missing || (hasEntered && !exact) ? " has-error" : ""}`}>
        {/* Each half of the shell is its own positioning context, so a menu sizes
            to the cell that opens it — the currency list to the currency cell,
            the prices list to the amount cell — instead of spanning the whole
            field. */}
        {/* Currency selector segment — the same picker the Create New Price
            modal uses (Figma 941:1115): "USD - United States Dollar" rows on
            the design-system menu, in a menu the width of its own cell. */}
        <SelectField
          value={currencyOptionFor(currency)}
          options={CURRENCY_INFO.map((c) => currencyOptionFor(c.code))}
          searchPlaceholder={t("Search...")}
          onChange={(next) => setCurrency(codeFromCurrencyOption(next) as Currency)}
          maxVisibleOptions={5}
          panelClass="ss-menu--currency"
          onOpenChange={setCurrencyOpen}
          renderTrigger={({ open, toggle }) => (
            <button
              type="button"
              className="cw-price-cur"
              aria-haspopup="listbox"
              aria-expanded={open}
              disabled={currencyLocked}
              onClick={toggle}
            >
              <span className="cw-price-cur-code">{currency}</span>
              <span className="cw-price-caret"><DropdownCaretIcon /></span>
            </button>
          )}
        />

        <div className="cw-price-seg cw-price-seg--grow">
          {/* One cell: the value, the unit, and the menu caret — the node draws no
              divider between them, only between currency and price. The price is
              picked from the menu, never typed, so the trigger is a button; the
              menu's own "Search Prices..." box is the only place anything is
              typed. The menu is the shared Single-Select (Figma 619:1332
              "Dropdown Menu - Stripe Prices" = 668:943 With Search): rate on the
              left, the price's Stripe name as the row's muted detail, the current
              price SemiBold, and the "Add New Price" band (620:1446) as its
              footer. */}
          <SelectField
            value={exact ? priceOptionOf(exact) : ""}
            options={[...priceByOption.keys()]}
            onChange={(o) => {
              const p = priceByOption.get(o);
              if (p) setPriceStr(String(rateOf(p)));
            }}
            searchPlaceholder={t("Search Prices...")}
            optionPrimary={(o) => {
              const p = priceByOption.get(o);
              return p ? `${sym}${rateOf(p)} ${currency}` : o;
            }}
            optionDetail={(o) => priceByOption.get(o)?.label ?? null}
            maxVisibleOptions={4}
            panelClass="ss-menu--prices"
            emptyText={`No saved ${tier} ${billingCycle === "Annual" ? "annual" : "monthly"} prices in this currency.`}
            onOpenChange={setPriceOpen}
            footer={(close) => (
              <button
                type="button"
                className="ss-menu-foot"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { close(); onCreatePrice(); }}
              >
                {/* Figma 620:1453 is the Icon Library plus — the same glyph
                    TreeAddIcon already carries (16px, 1.333 stroke, square
                    caps), not a typed "+". */}
                <span className="ss-menu-foot-icon"><TreeAddIcon /></span>
                Add New Price
              </button>
            )}
            renderTrigger={({ open, toggle }) => (
              <button
                type="button"
                className="cw-price-cell"
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={toggle}
              >
                {/* The prefix belongs to an amount. With the field empty it would
                    sit in front of the placeholder ("AED Select a Price..."), so it
                    only appears once there is a number to prefix. */}
                {priceStr !== "" && <span className="cw-price-sym">{sym}</span>}
                <span className={`cw-price-value${priceStr === "" ? " is-placeholder" : ""}`}>
                  {priceStr === "" ? "Select a Price..." : priceStr}
                </span>
                {/* Empty, the field is just its placeholder and caret (620:1418). */}
                {priceStr !== "" && <span className="cw-price-unit">/seat/{unitWordLong}</span>}
                <span className="cw-price-caret"><DropdownCaretIcon /></span>
              </button>
            )}
          />
        </div>
      </div>

      {/* The field's only subtext. The "Saved price:" / "Custom price" notes
          that used to sit here are not a component in the design; the unsaved
          case still shows through the field's own error border, and the Create
          button stays disabled via `priceValid`. */}
      <p className="form-help">
        Default for {tier} {cycleWord(billingCycle)} is {noteSym}{noteRate} / seat / {unitWordLong}.
        {currencyLocked && " Currency can't be changed once a company has had a subscription."}
      </p>
    </div>
  );
}

/* ─────────────── Payment link screen ─────────────── */

function StripeLinkBox({ stripeLink, onCopy }: {
  stripeLink: string;
  /** Fired on every copy, so the parent's toast rises alongside it. */
  onCopy?: () => void;
}) {
  function copy() {
    // "Copied" only when the write went through. A refused one (an insecure
    // origin, a denied permission) raises nothing — the link is on screen and
    // selectable either way.
    void writeClipboard(stripeLink).then((ok) => {
      if (ok) onCopy?.();
    });
  }

  return (
    <div className="stripe-link-box">
      {/* Figma 1046:1250 — the shared NoteCard: the link as its title, the
          copy glyph as its trailing icon button. The glyph never swaps to a
          check: the toast is the whole acknowledgement, so the button reads
          the same before and after. */}
      <NoteCard
        className="stripe-link-card"
        title={stripeLink}
        action={
          <button
            type="button"
            className="note-card-icon-btn"
            data-tip="Copy link"
            aria-label="Copy payment link"
            onClick={copy}
          >
            <CopyIcon />
          </button>
        }
      />
      <p className="stripe-link-note">
        Share this link with the company to collect their payment method. The Stripe
        subscription and Dashboard activate once payment method is added. The link remains
        active for 24 hours.
      </p>
    </div>
  );
}

/* The Review step's three cards (Confirm Details 6B) — one per wizard step,
 * stacked. The two detail cards list every field, blanks included, so a
 * missing one is visible as "—"; the Subscription card drops fields that don't
 * apply to the plan. */
function CompanyReviewCards({
  company, plan, tier, onEditStep,
}: {
  company: Omit<Company, "id">; plan: Plan; tier?: PaidTier;
  /** Jumps back to the wizard step a card came from. Without it the cards
   *  carry no pencil. */
  onEditStep?: (step: number) => void;
}) {
  const t = useDsText();
  const isSubscription = plan === "subscription";
  const currency = company.currency ?? "USD";
  // The node reads "USD $79.00" — code, then symbol, then amount. A currency
  // with no symbol on file would repeat its code, so it prints the code alone.
  const rate = company.ratePerSeat ?? 0;
  const perSeat = `${currency} ${CURRENCY_SYMBOL[currency] ?? ""}${rate.toFixed(2)}`;

  const planLabel =
    plan === "free-trial" ? "Free Trial" : plan === "complimentary" ? "Free Access" : "Subscription";
  const edit = (step: number) => (onEditStep ? () => onEditStep(step) : undefined);

  const details: ConfirmField[] = [
    ["Company Name", company.name],
    ["Company Size", company.companySize],
    ["Website", company.website],
    ["Phone Number", company.phone],
    ["Address", company.address, true],
    ["Tax Behaviour", company.taxStatus],
    ["Trade", company.industry.join(", ")],
    ["Partnership", company.partnership.join(", ")],
    ["Assigned CSM", company.assignedCsm],
    ["Assigned Sales Rep", company.assignedSalesRep],
  ];

  // The Review step locks every card to the node's four columns (1046:1147),
  // spread across the card.
  const columns = 4;

  return (
    <>
      <ConfirmCard title={t("Company Details")} fillBlanks onEdit={edit(0)} columns={columns} rows={details} />

      <ConfirmCard title={t("Account Holder")} fillBlanks onEdit={edit(1)} columns={columns} rows={[
        ["Company Admin", company.contactName],
        ["Email", company.email],
      ]} />

      <ConfirmCard title="Subscription" onEdit={edit(2)} columns={columns} rows={[
        ["Plan", planLabel],
        ["Free Access Ends", plan === "complimentary" && company.freeAccessEndDate
          ? fmtAccessDate(company.freeAccessEndDate)
          : undefined],
        ["Subscription Tier", isSubscription ? tier : undefined],
        ["Billing Cycle", isSubscription ? (company.billingCycle === "Annual" ? "Annual" : "Monthly") : undefined],
        ["Price Per-Seat", isSubscription ? perSeat : undefined],
        ["No. of Seats", isSubscription ? String(company.seats) : undefined],
        ["Payment Method", isSubscription
          ? (company.payment === "Automatic" ? "Automatic Payment" : "Manual Invoice")
          : undefined],
      ]} />
    </>
  );
}

/* Reviewed-but-not-yet-created — shown for brand-new companies (not edits)
 * after the wizard's final step, before anything is actually saved. No
 * payment link here; that only appears once the company is confirmed. */
function ConfirmCompanyScreen({
  company, plan, tier, onBack, onConfirm, onEditStep,
}: {
  company: Omit<Company, "id">; plan: Plan; tier?: PaidTier;
  onBack: () => void; onConfirm: () => void;
  /** Jumps back to the wizard step a card came from. */
  onEditStep: (step: number) => void;
}) {
  const t = useDsText();
  useWizardEnterShortcut(onConfirm);
  return (
    <div className="wizard">
      {/* The plain wizard body, not the centred success one — this is a page
          with a header and content, the same shape as the steps before it. */}
      <div className="wizard-body">
        <div className="wizard-content">
          <h1 className="tasks-title">{t("Review Details")}</h1>
          <p className="tasks-subtitle wizard-desc">
            {t("Review all the details. Once done, the company's account will be created.")}
          </p>

          {/* Each card's pencil returns to the step it came from. */}
          <div className="confirm-cards">
            <CompanyReviewCards company={company} plan={plan} tier={tier} onEditStep={onEditStep} />
          </div>
        </div>
      </div>

      <footer className="wizard-footer">
        <div className="wizard-footer-left">
          <button className="wizard-cancel" onClick={onBack}>{t("Back")}</button>
        </div>
        <div className="wizard-actions">
          <button className="btn-publish" onClick={onConfirm}>
{t("Create Company")}
<WizardKeyHint />
          </button>
        </div>
      </footer>
    </div>
  );
}

/* Shown right after a brand-new automatically-billed subscription is created —
 * just the company name and the Stripe link to send the account holder. The
 * full detail summary was already reviewed on the confirmation screen. */
function PaymentLinkScreen({
  company, autoCopied = false, title = "Company Created", onClose,
}: {
  company: Omit<Company, "id">; autoCopied?: boolean;
  /** "Subscription Created" when an existing trial / grant converted. */
  title?: string;
  onClose: () => void;
}) {
  const t = useDsText();
  useWizardEnterShortcut(onClose);
  // The link generated and stored when the subscription was created.
  const stripeLink = company.paymentLink ?? "";
  // The toast (Figma 1046:1141) fires alongside the button's own "Copied"
  // flash — the auto-copy included — and re-fires on every manual click
  // rather than staying up for the one continuous auto-copied stretch.
  // `autoCopied` lands as a prop update after this screen has already
  // mounted (the clipboard write is still pending when the screen first
  // renders), so it's watched with an effect rather than a useState
  // initializer, which would only see the value at mount.
  const [showToast, setShowToast] = useState(false);
  useEffect(() => {
    if (autoCopied) setShowToast(true);
  }, [autoCopied]);
  return (
    <div className="wizard">
      <div className="wizard-body wizard-body--success pl-body">
        <div className="wizard-content wizard-success-content wizard-success-content--center">
          {/* Figma 1046:1111 "Icon Filled" — the brand-orange badge, not the
              green one the other success screens use. Its check is the icon
              library's own `tdesign:check`, which `CheckIcon` already draws. */}
          <div className="wizard-success-icon wizard-success-icon--brand">
            <CheckIcon />
          </div>
          <h1 className="tasks-title">{t(title)}</h1>
          <p className="tasks-subtitle wizard-desc">
            {t("Almost done! Just the Payment Method needs to be added.")}
          </p>

          <StripeLinkBox stripeLink={stripeLink} onCopy={() => setShowToast(true)} />
        </div>

        {/* Inside the body, not the page, so the 40px offset is measured from
            where the footer begins rather than from the window's bottom. With
            no footer the body runs to the bottom and the 40px falls there. */}
        {showToast && <CopiedToast onDone={() => setShowToast(false)} />}
      </div>

      <footer className="wizard-footer">
        <div className="wizard-footer-left" />
        <div className="wizard-actions">
          <button className="btn-publish" onClick={onClose}>
{t("Done")}
<WizardKeyHint />
          </button>
        </div>
      </footer>
    </div>
  );
}

/* ─────────────── Create Price modal ─────────────── */

function CreatePriceModal({
  initialTier,
  initialCycle,
  selectedCurrency,
  onClose,
  onCreate,
}: {
  initialTier: PaidTier;
  initialCycle: BillingCycle;
  /** The currency the Plan step has selected for the company. */
  selectedCurrency: Currency;
  onClose: () => void;
  onCreate: (p: SavedPrice) => void;
}) {
  const t = useDsText();
  const [label, setLabel] = useState("");
  const [tier, setTier] = useState<PaidTier>(initialTier);
  const [cycle, setCycle] = useState<BillingCycle>(initialCycle);
  /* The currencies a price can be set in: USD, CAD and — when the company's
     selected currency is anything else — that one too (the list comes from
     Stripe). All start as empty rows; the form's RATE is deliberately not
     carried in, since this creates a catalogue price, not this company's.
     Rates are stored as typed, never converted between currencies. */
  const offered = CURRENCY_INFO.filter(
    (c) => c.code === "USD" || c.code === "CAD" || c.code === selectedCurrency,
  );
  const [rows, setRows] = useState<{ code: string; amount: string }[]>(() =>
    offered.map((c) => ({ code: c.code, amount: "" })),
  );
  const usedCodes = rows.map((r) => r.code);
  const available = offered.filter((c) => !usedCodes.includes(c.code));
  // Every row's currency is now editable and every row is removable, so the
  // price is valid once ANY row carries a rate — not just the first. A price
  // that omits the wizard's own currency simply leaves its price field empty,
  // which the wizard already handles.
  const valid = rows.some((r) => parseFloat(r.amount) > 0) && !isOver(NAME_MAX, label);

  function setAmount(i: number, v: string) {
    if (v !== "" && !/^\d*\.?\d{0,2}$/.test(v)) return;
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, amount: v } : r)));
  }
  function setCode(i: number, code: string) {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, code } : r)));
  }
  function addCurrency(code: string) {
    setRows((prev) => [...prev, { code, amount: "" }]);
  }
  function removeRow(i: number) {
    setRows((prev) => prev.filter((_, idx) => idx !== i));
  }

  function submit() {
    if (!valid) return;
    const rates: Record<string, number> = {};
    rows.forEach((r) => {
      const n = parseFloat(r.amount);
      if (n > 0) rates[r.code] = n;
    });
    onCreate({ id: `custom-${Date.now()}`, label: label.trim(), rates, cycle, tier });
  }

  // The shared modal shell (Figma 483:588 / 667:884) owns the card, the title +
  // close glyph and the Cancel / CTA footer, so this only supplies the form.
  // `.prm-body` already sets the 24px gutter and the gap between groups, which
  // is why the groups carry no bottom margin of their own.
  return (
    <PrmModal
      drawer
      title={t("Create New Price")}
      description="Set the per-seat rate per currency. This price becomes available to select for any future company."
      confirmLabel={t("Create Price")}
      confirmDisabled={!valid}
      onCancel={onClose}
      onConfirm={submit}
    >
      <div className="form-group" style={{ marginBottom: 0 }}>
        <label className="form-label">
          {t("Name")}
          <LimitError max={NAME_MAX} values={[label]} />
        </label>
        <LimitedInput
          max={NAME_MAX}
          autoFocus
          className="form-input"
          placeholder={t("Name...")}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <p className="form-help">
          {t("Optional - Internal-facing label for the saved-price list. Never shown to the customer.")}
        </p>
      </div>

      {/* The same segmented controls the Plan step uses for Tier and Cycle. */}
      <div className="form-group" style={{ marginBottom: 0 }}>
        <label className="form-label">{t("Subscription Tier")}</label>
        <div className="seg-control">
          {(TIERS as PaidTier[]).map((x) => (
            <button
              key={x}
              type="button"
              className={`seg-btn ${tier === x ? "active accent" : ""}`}
              onClick={() => setTier(x)}
            >
              {x}
            </button>
          ))}
        </div>
      </div>

      <div className="form-group" style={{ marginBottom: 0 }}>
        <label className="form-label">{t("Billing Cycle")}</label>
        <div className="seg-control">
          {BILLING_CYCLES.map((c) => (
            <button
              key={c}
              type="button"
              className={`seg-btn ${cycle === c ? "active accent" : ""}`}
              onClick={() => setCycle(c)}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div className="form-group" style={{ marginBottom: 0 }}>
        <label className="form-label">{t("Price Per-Seat")}<span className="req">*</span></label>
        {/* Figma 940:1013 "Paywall - Single Price": a tinted card of rows, each
            a split currency+amount control with a remove glyph beside it, over
            an "Add Currency" action. */}
        <div className="cp-rate-rows">
          {rows.map((row, i) => (
            <div className="cp-rate-row" key={row.code}>
              <div className="cp-rate-control">
                {/* Only the codes not already spoken for, plus this row's own. */}
                {/* Figma 941:1115: the menu lists "USD - United States Dollar"
                    as one string, while the 146px cell has room for the code
                    alone — hence the custom trigger and the wider menu. */}
                <SelectField
                  value={currencyOptionFor(row.code)}
                  options={offered.filter(
                    (c) => c.code === row.code || !usedCodes.includes(c.code),
                  ).map((c) => currencyOptionFor(c.code))}
                  onChange={(next) => setCode(i, codeFromCurrencyOption(next))}
                  searchPlaceholder={t("Search...")}
                  maxVisibleOptions={5}
                  panelClass="ss-menu--currency"
                  popupMenu
                  renderTrigger={({ open, toggle }) => (
                    <button
                      type="button"
                      className={`cp-rate-cur${open ? " is-open" : ""}`}
                      aria-haspopup="listbox"
                      aria-expanded={open}
                      onClick={toggle}
                    >
                      <span>{row.code}</span>
                      <span className="field-chevron"><DropdownCaretIcon /></span>
                    </button>
                  )}
                />
                <div className="cp-rate-amount-cell">
                  <input
                    className="cp-rate-amount"
                    type="text"
                    inputMode="decimal"
                    value={row.amount}
                    placeholder={t("0.00")}
                    onChange={(e) => setAmount(i, e.target.value)}
                  />
                  {/* 941:1206 — the unit follows the cycle chosen above, so a
                      Annual price never reads "/seat/month". */}
                  <span className="cp-rate-unit">
                    /seat/{cycle === "Annual" ? "year" : "month"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="cp-rate-remove"
                aria-label={`Remove ${row.code}`}
                disabled={rows.length === 1}
                onClick={() => removeRow(i)}
              >
                <RemoveRowIcon />
              </button>
            </div>
          ))}

          <button
            type="button"
            className="cp-add-btn"
            disabled={available.length === 0}
            onClick={() => addCurrency(available[0].code)}
          >
            <TreeAddIcon />
            {t("Add Currency")}
          </button>
        </div>
        <p className="form-help">
          Currencies come from Stripe. Leave a currency blank if the price doesn’t
          apply to it. Rates are saved as typed and never converted, even if
          exchange rates change.
        </p>
      </div>
    </PrmModal>
  );
}

/* ─────────────── Multi-select ─────────────── */

/* Figma 147:1147 keeps the field one row tall: two pills, then a "+N" counter
   for the rest. */

export function MultiSelect({
  options, value, onChange, placeholder, searchPlaceholder, popupMenu = false, defaultOpen = false,
  hasError = false,
  onLeave,
  locked,
  fixed,
  disabled = false,
}: {
  /** Options that are always picked and can't be taken out, keyed by label →
   *  the reason (the row's tooltip). Their chip has no ×, and their menu row
   *  stays ticked and ignores clicks — the Access Restriction's ID Upload Task
   *  on a proctored Quiz. */
  fixed?: Record<string, string>;
  /** Inside a Locked Field: the trigger is a div, so the fieldset's `disabled`
   *  can't reach it — the menu stays shut and the field stays drawn as it is.
   *  (The chips' × are buttons; the fieldset already disables those.) */
  disabled?: boolean;
  /** Options listed but not pickable, keyed by label → the reason, set as
   *  the row's right-aligned muted detail (the 668:943 option row). No
   *  checkbox; the name is solid grey and the row ignores clicks. */
  locked?: Record<string, { detail: string; tip?: string }>;
  /** Flagged after a blocked save: the dropdown's red edge (Figma 1376:1618). */
  hasError?: boolean;
  /** The menu was opened and closed (fieldFlags.tsx) — the trigger is a div,
   *  so this stands in for a blur. */
  onLeave?: () => void;
  options: string[]; value: string[]; onChange: (v: string[]) => void;
  placeholder: string;
  /** Search box label, e.g. "Search Industries…" (Figma 591:1322). OMIT it to
   *  drop the search header entirely — the same switch SelectField uses. A
   *  short, fixed list (cancellation reasons) reads faster without one. */
  searchPlaceholder?: string;
  /** Set when the field sits on a modal/popup — the panel takes the
   *  popup-context surface (Figma 668:972), same as SelectField's. */
  popupMenu?: boolean;
  /** Opens the menu as the field mounts — a modal whose first job is this pick
   *  (Access Restriction's Tasks). */
  defaultOpen?: boolean;
}) {
  const fieldRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(defaultOpen);
  // The panel is portalled, so it can't inherit the field's width — it is
  // measured and passed through instead.
  const [fieldWidth, setFieldWidth] = useState(0);

  useLayoutEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    const measure = () => setFieldWidth(el.offsetWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.toLowerCase().includes(q)) : options;
  }, [options, query]);

  function toggle(opt: string) {
    if (fixed?.[opt]) return;
    onChange(value.includes(opt) ? value.filter((v) => v !== opt) : [...value, opt]);
  }

  return (
    <div className="multiselect">
      <Dropdown
        overlay
        constrainHeight
        width={fieldWidth || 300}
        panelClass={`ms-menu${popupMenu ? " ms-menu--popup" : ""}`}
        open={open}
        onOpenChange={(o) => { setOpen(o); if (!o) { setQuery(""); onLeave?.(); } }}
        trigger={({ open, toggle: toggleOpen }) => (
          <div
            ref={fieldRef}
            className={`multiselect-field${open ? " is-open" : ""}${hasError ? " has-error" : ""}${disabled ? " is-disabled" : ""}`}
            aria-disabled={disabled || undefined}
            onClick={disabled ? undefined : toggleOpen}
          >
            {value.length === 0 ? (
              <span className="multiselect-placeholder">{placeholder}</span>
            ) : (
              <MultiSelectTags
                tags={value.map((v) => ({
                  key: v,
                  label: v,
                  onRemove: fixed?.[v] ? undefined : () => onChange(value.filter((x) => x !== v)),
                }))}
              />
            )}
            <span className="field-chevron"><DropdownCaretIcon /></span>
          </div>
        )}
      >
        {() => (
          <MultiSelectMenu
            options={filtered}
            value={value}
            locked={locked}
            fixed={fixed}
            toggle={toggle}
            searchPlaceholder={searchPlaceholder}
            query={query}
            setQuery={setQuery}
          />
        )}
      </Dropdown>
    </div>
  );
}

/* The panel body. It focuses its own search box rather than relying on
   `autoFocus`: the overlay Dropdown's first paint is the hidden one it measures,
   and focusing a hidden element does nothing. */
function MultiSelectMenu({
  options, value, locked, fixed, toggle, searchPlaceholder, query, setQuery,
}: {
  options: string[]; value: string[]; toggle: (opt: string) => void;
  locked?: Record<string, { detail: string; tip?: string }>;
  fixed?: Record<string, string>;
  searchPlaceholder?: string; query: string; setQuery: (v: string) => void;
}) {
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!searchPlaceholder) return;
    const id = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [searchPlaceholder]);

  return (
    <>
      {searchPlaceholder && (
        <DropdownSearch
          inputRef={searchRef}
          placeholder={searchPlaceholder}
          value={query}
          onChange={setQuery}
        />
      )}
      {/* Five rows, then scroll. Same arithmetic SelectField uses: a row is
          35px (8 + a 19px line + 8) and `.ms-menu .dropdown-list` pads 8px top
          and bottom, so five land exactly on the fifth row's edge and the
          clipped sixth reads as "there is more below". Shorter lists still
          collapse to their own height; the search header above stays put
          either way. SkillCat DS rows are 36. */}
      <div className="dropdown-list" style={{ maxHeight: 5 * (getDesignSystem() === "skillcat" ? 36 : 35) + 16 }}>
        {options.map((opt) => {
          const lock = locked?.[opt];
          if (lock) {
            return (
              <div key={opt} className="dropdown-item ms-menu-item--locked" data-tip={lock.tip}>
                <span className="ms-menu-check-slot" />
                <span className="dropdown-item-name">{opt}</span>
                <span className="dropdown-item-detail">{lock.detail}</span>
              </div>
            );
          }
          const pin = fixed?.[opt];
          if (pin) {
            // Always ticked, never untickable — the row reads as picked.
            return (
              <div key={opt} className="dropdown-item is-current ms-menu-item--fixed" data-tip={pin}>
                <span className="checkbox checked"><CheckIcon /></span>
                <span className="ms-menu-label">{opt}</span>
              </div>
            );
          }
          const selected = value.includes(opt);
          return (
            <button
              key={opt}
              // `is-current` sets the SemiBold selected row (Figma 591:1322),
              // the same class the single-select menu marks its value with.
              className={`dropdown-item${selected ? " is-current" : ""}`}
              // Ticking an option must not pull focus out of the search — it
              // stays live so the user can keep typing and filtering.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                toggle(opt);
                searchRef.current?.focus();
              }}
            >
              <span className={`checkbox ${selected ? "checked" : ""}`}>
                {selected && <CheckIcon />}
              </span>
              <span className="ms-menu-label">{opt}</span>
            </button>
          );
        })}
        {options.length === 0 && (
          <div className="ms-menu-empty">
            <span className="ms-menu-empty-title">{query.trim() ? `No matches for “${query.trim()}”` : "No matches"}</span>
            {/* Menu · Show empty (17779:4049) hint — SkillCat DS only (hidden in index.css). */}
            {query.trim() && <span className="ms-menu-empty-hint">Try a different search.</span>}
          </div>
        )}
      </div>
    </>
  );
}

/* ─────────────── Shared sub-components ─────────────── */

export function RadioCard({
  selected, onSelect, title, desc, disabled = false,
}: {
  selected: boolean; onSelect: () => void; title: React.ReactNode; desc?: string; disabled?: boolean;
}) {
  const t = useDsText();
  return (
    <button
      type="button"
      className={`radio-card ${selected ? "selected" : ""}${disabled ? " is-disabled" : ""}`}
      onClick={disabled ? undefined : onSelect}
      disabled={disabled}
      aria-disabled={disabled}
    >
      <span className="radio-dot" />
      <div className="radio-card-text">
        <div className="radio-card-title">{(typeof title === "string" ? t(title) : title)}</div>
        {desc && <div className="radio-card-desc">{t(desc)}</div>}
      </div>
    </button>
  );
}
