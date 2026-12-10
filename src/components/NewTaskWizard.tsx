import { useDsText } from "../designSystem";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { TimeField, TIME_UNIT_BY_LABEL, TIME_UNIT_LABEL, TIME_UNIT_OPTIONS, type TimeUnit } from "./TimeField";
import { createPortal } from "react-dom";
import type { TaskTypeKey } from "./Footer";
import { HANDS_ON_MAX_SCORE, handsOnGrading, inPaidCertification, quizGradingOf, taskCertifications, useLiveTasks, type HandsOnSetup, type Task, type TaskType } from "../data/tasks";
import { useB2BConfig } from "../data/productConfig";
import { PriceIdFields, PriceIdMatrix, PRICE_CHANNELS, newPriceIds, samplePriceId, type PriceIds } from "./PriceIdFields";
import { AUDIENCE_B2B_ONLY, PARTNERSHIP_TAGS, TRADE_TAGS, audienceOf, pickTags } from "../data/filters";
import { ConfirmCard, type ConfirmField } from "./ConfirmCard";
import { UploadTrayIcon, DocumentIcon, SmallXIcon, MoveIcon, InfoTipIcon, InfoIcon14, PlusThinIcon, TreeAddIcon, RowCloseIcon } from "./icons";
import { FileNameLink } from "./FileNameLink";
import { WizardKeyHint, useWizardEnterShortcut } from "./wizardKeys";
import { modalOpen, useCreateShortcut } from "../hooks/useCreateShortcut";
import { RichTextField } from "./RichTextField";
import { CharCount, LimitError } from "./CharCount";
import { Stepper } from "./Stepper";
import { useRowDrag } from "../hooks/useRowDrag";
import { DESCRIPTION_MAX, NAME_MAX, isOver, limitClass, limitLabel } from "../data/fieldLimits";
import { WizardStepRail, useWizardStepStatuses } from "./WizardStepRail";
import { leave, useMovedPast, useTouchedKeys } from "./fieldFlags";
import { useEdgeLineGate, WizardGateEdges } from "./wizardGate";
import { SelectField } from "./SelectField";
import { MultiSelect } from "./NewCompanyWizard";
import { questions as QUESTION_BANK, supportsGrading, type Question } from "../data/questionBank";
import { SelectQuestionsModal } from "./SelectQuestionsModal";
import { NewQuestionWizard, type Crumb } from "./NewQuestionWizard";
import { NO_CHANGES_TIP, PrmModal } from "./PrmModal";
import { draftKey, useLeaveGuard } from "./LeaveGuard";
import { CheckRow } from "./Filters";
import { CompletionCriteriaGate, LockedField, sampleCompletionCount } from "./CriteriaLock";
import { skills as seedSkills, type Skill } from "../data/skills";

const TYPE_LABEL: Record<TaskTypeKey, string> = {
  xapi: "xAPI",
  quiz: "Quiz",
  "hands-on": "Hands-On Task",
  file: "Resource",
};

/* Rail header when creating — the title names the Task type. */
const NEW_TITLE: Record<TaskTypeKey, string> = {
  xapi: "New xAPI Task",
  quiz: "New Quiz Task",
  "hands-on": "New Hands-On Task",
  file: "New Resource Task",
};

/** Map a stored Task's display type to the wizard's TaskTypeKey. */
export function taskTypeKey(type: TaskType): TaskTypeKey {
  switch (type) {
    case "xAPI": return "xapi";
    case "Quiz": return "quiz";
    case "Hands-On Task": return "hands-on";
    case "Resource": return "file";
    // Never opened in the wizard (ID Upload Tasks aren't editable); the row
    // panel reads it as the upload it is.
    case "ID Upload": return "hands-on";
  }
}

/* ─────────────────────  Types  ───────────────────── */

type CompletionMode = "none" | "on-view" | "manual" | "xapi";
type Visibility = "visible" | "hidden";
type ContentTagType = "trade" | "partnership" | "userType";
type ContentTag = { id: string; type: ContentTagType; value: string };

/* The unit picker is the design system's single-select (Figma 101:281 trigger +
   591:1382 menu) rather than a native <select>, so it reads and behaves like
   every other dropdown on the form. The stored value stays the lowercase key. */
type OpenIn = "external" | "in-app";
type FileOpenIn = "in-app-viewer" | "external-app";
type ResourceType = "file" | "link";
type HoCompletion = "reviewer_grade" | "submission_made";
type MediaTypes = { images: boolean; videos: boolean; audio: boolean };
type Orientation = "portrait" | "landscape";
type ScoreCaptureMode = "highest" | "recent";
type QuizStructure = "single_block" | "sectioned";
type GradingModel = "quiz_level" | "section_level";
type QuestionOrder = "fixed" | "shuffled";
type ShuffleScope = "within_section" | "all";
type CompletionCriterion = "none" | "passing_grade";
type MaxAttemptsMode = "limited" | "unlimited";
type CooldownMode = "none" | "uniform" | "variable";

type UploadedFile = {
  id: string;
  name: string;
  size: number;
  ext: string;
  /** Blob URL of the picked file, so its row can download it. */
  url?: string;
};

type StaticQuestion = {
  id: string;
  text: string;
  type: string;
  weight: string;
  /** Position in the unified Questions list (statics and pools interleave). */
  seq?: number;
};

type RandomPool = {
  id: string;
  name: string;
  questionIds: string[];
  draw: string;
  /** Per-question weightage, shared by every question in the pool. */
  weight: string;
  /** Position in the unified Questions list (statics and pools interleave). */
  seq?: number;
};

/** The one "graded" rule, the Question Bank's own (SelectQuestionsModal's
 *  `isGraded`): grading switched on AND a type that can be graded. */
function isGradedQuestion(q: Question): boolean {
  return q.gradingEnabled && supportsGrading(q.type);
}

// Only Active, graded Bank questions are eligible for Quizzes — both as
// hand-picked statics and as random-pool members.
const GRADED_BANK = QUESTION_BANK.filter((q) => q.status === "Active" && isGradedQuestion(q));

type QuizSection = {
  id: string;
  name: string;
  nameEs: string;
  // Per-Section grading attributes live in the Structure step's Sections table
  // (the grading model that switches them on is on Grading & Completion) —
  // modeled on the Section object per the spec.
  passingPct: string;
  requiredToPass: boolean;
  // Questions are configured in Step 3 (Questions), per Section.
  staticQuestions: StaticQuestion[];
  randomPools: RandomPool[];
};

type VariableCooldown = {
  id: string;
  fromAttempt: number;
  minutes: string;
};

type TriggerTask = { id: string; name: string };

type PaywallMode = "common" | "per_attempt";

type AttemptPrice = {
  id: string;
  attempt: string; // "1", "2", … — specific numbered attempts only
  priceIds: PriceIds;
};

// An in-quiz resource is either a file the admin uploads here, or an existing
// Resource picked from the app's catalog (PT charts).
type QuizResource = {
  id: string;
  kind: "upload" | "existing";
  name: string;
  /** Upload-only display metadata. */
  size?: number;
  ext?: string;
  /** Blob URL of the picked file, so its row can download it. */
  url?: string;
};

type ReviewOptions = {
  attempt: boolean;
  quizResult: boolean;
  quizScore: boolean;
  whetherCorrect: boolean;
  perQuestionFeedback: boolean;
  perSectionResults: boolean;
};

type WizardData = {
  // Common
  nameEn: string;
  nameEs: string;
  descEn: string;
  descEs: string;
  timeValue: string;
  timeUnit: TimeUnit;
  visibility: Visibility | null;
  /** Paywall flag — the Task needs a paid subscription, i.e. it is NOT part of
   * the Free Trial. Distinct from the Task's `finalExam` flag. `null` until the
   * admin answers — a mandatory field with no default. */
  requiresSubscription: boolean | null;

  // xAPI
  packageEn: UploadedFile[];
  packageEs: UploadedFile[];
  completion: CompletionMode | null;
  scoreCapture: boolean;
  scoreCaptureMode: ScoreCaptureMode;
  scoreDisplayMode: ScoreCaptureMode;

  // Resource — Link
  url: string;
  urlEs: string;
  openIn: OpenIn;
  allowRotation: boolean;
  lockedOrientation: Orientation;

  // Resource — File
  fileEn: UploadedFile[];
  fileEs: UploadedFile[];
  fileOpenIn: FileOpenIn;

  // Resource — which form of content this Resource is
  resourceType: ResourceType;

  // Hands-On
  hoFilesEn: UploadedFile[];
  hoFilesEs: UploadedFile[];
  hoInstrEn: string;
  hoInstrEs: string;
  hoToolsEn: string;
  hoToolsEs: string;
  hoReviewerChecklistEn: string;
  hoReviewerChecklistEs: string;
  hoProjectDescLimit: string;
  hoMediaMax: string;
  hoMediaTypes: MediaTypes;
  hoCompletion: HoCompletion;
  hoPassingGrade: string;
  discoverable: boolean;
  contentTags: ContentTag[];

  // Quiz – Structure (Step 2)
  structure: QuizStructure;
  sections: QuizSection[];

  // Quiz – Questions (Step 3, single-block path; sectioned lives on sections)
  blockStatic: StaticQuestion[];
  blockPools: RandomPool[];
  questionOrder: QuestionOrder;
  shuffleScope: ShuffleScope;

  // Quiz – grading model, pass mark and completion (Step 4, Grading & Completion)
  gradingModel: GradingModel;
  quizPassingPct: string;
  quizCompletion: CompletionCriterion;

  // Quiz – Attempts & Timing (Step 5)
  maxAttemptsMode: MaxAttemptsMode;
  maxAttempts: string;
  cooldownMode: CooldownMode;
  cooldownMinutes: string;
  variableCooldowns: VariableCooldown[];
  autoAttempts: boolean;
  autoAttemptsCount: string;
  autoAttemptTriggers: TriggerTask[];
  timeLimitOn: boolean;
  timeLimitMinutes: string;

  // Quiz – Integrity & Resources (Step 6)
  proctoring: boolean;
  inQuizResources: QuizResource[];

  // Quiz – Post-Submission Review (Step 7)
  review: ReviewOptions;

  // Quiz – Payments & Integrations (Step 8)
  paywallOn: boolean;
  paywallMode: PaywallMode;
  commonPriceIds: PriceIds;
  attemptPrices: AttemptPrice[];
  subsequentPriceIds: PriceIds;
  nateExam: boolean;
  nateIdEn: string;
  nateIdEs: string;
};

/* ─────────────────  Constants & defaults  ───────────────── */

const DEFAULT_COMPLETION: CompletionMode = "xapi";
const DEFAULT_VISIBILITY: Visibility = "visible";

const DEFAULT_OPEN_IN: OpenIn = "external";

const DEFAULT_FILE_OPEN_IN: FileOpenIn = "in-app-viewer";

// Audience tags — Trade and Partnership draw their values from the B2B
// Management fields under Product Config; the audience switch is either unset
// (All Users) or this one "B2B Only" tag. Identical to the Cert wizard.
const USER_TYPE_VALUES = ["B2B Only"];

// Per-attempt pricing starts with just the first attempt; "all subsequent
// attempts" is tracked separately (subsequentPrice) and always sits at the
// bottom. Admins may add Attempt 2 in between — capped at 2 numbered attempts
// (PRD-599: NATE needs Attempt 1, Attempt 2, then one price for the rest).
const MAX_NUMBERED_ATTEMPT_PRICES = 2;
const DEFAULT_ATTEMPT_PRICES: AttemptPrice[] = [
  { id: "ap1", attempt: "1", priceIds: newPriceIds() },
];

const INITIAL_DATA: WizardData = {
  nameEn: "",
  nameEs: "",
  descEn: "",
  descEs: "",
  timeValue: "",
  timeUnit: "minutes",
  visibility: DEFAULT_VISIBILITY,
  /* No default for any Task type: a mandatory answer, so free-trial access is
     always a decision rather than whatever the control happened to start on. */
  requiresSubscription: null,

  packageEn: [],
  packageEs: [],
  completion: DEFAULT_COMPLETION,
  scoreCapture: false,
  scoreCaptureMode: "highest",
  scoreDisplayMode: "highest",

  url: "",
  urlEs: "",
  openIn: DEFAULT_OPEN_IN,
  allowRotation: true,
  lockedOrientation: "portrait",

  fileEn: [],
  fileEs: [],
  fileOpenIn: DEFAULT_FILE_OPEN_IN,

  resourceType: "file",

  hoFilesEn: [],
  hoFilesEs: [],
  hoInstrEn: "",
  hoInstrEs: "",
  hoToolsEn: "",
  hoToolsEs: "",
  hoReviewerChecklistEn: "",
  hoReviewerChecklistEs: "",
  hoProjectDescLimit: "1000",
  hoMediaMax: "3",
  hoMediaTypes: { images: true, videos: true, audio: true },
  hoCompletion: "reviewer_grade",
  hoPassingGrade: "5",
  /* Discoverable is a Hands-On setting; every other type is never
     discoverable, and a Hands-On Task starts as not discoverable too. */
  discoverable: false,
  contentTags: [],

  // A new Quiz starts empty — no prefilled Sections, questions, or pools;
  // everything is authored by the admin.
  structure: "single_block",
  sections: [],
  blockStatic: [],
  blockPools: [],
  questionOrder: "fixed",
  shuffleScope: "within_section",

  gradingModel: "quiz_level",
  quizPassingPct: "70",
  quizCompletion: "passing_grade",

  maxAttemptsMode: "limited",
  maxAttempts: "3",
  cooldownMode: "none",
  cooldownMinutes: "",
  variableCooldowns: [],
  autoAttempts: false,
  autoAttemptsCount: "4",
  autoAttemptTriggers: [],
  timeLimitOn: false,
  timeLimitMinutes: "60",

  proctoring: false,
  inQuizResources: [],

  review: {
    attempt: true,
    quizResult: true,
    quizScore: true,
    whetherCorrect: false,
    perQuestionFeedback: false,
    perSectionResults: false,
  },

  paywallOn: false,
  paywallMode: "common",
  commonPriceIds: newPriceIds(),
  attemptPrices: DEFAULT_ATTEMPT_PRICES,
  subsequentPriceIds: newPriceIds(),
  nateExam: false,
  nateIdEn: "",
  nateIdEs: "",
};

/** `tip` hangs a tooltip glyph off the page subtext, as the Certification
 *  wizard does — page-level framing, not a per-field note. */
type StepDef = { id: string; label: string; sub: string; desc: string; tip?: string };

/* How the three audience filters combine. Declared here, not beside the
   Audience field, because the step table below reads it. Kept identical to the
   Certification wizard's step-6 tip. */
const AUDIENCE_TIP =
  "Every filter you set narrows the audience. A company must match all the filters you set (Audience, Trade and Partnership). Within a single filter, matching one value is enough — content tagged Residential HVAC and Commercial HVAC is visible to a company in either.";

/* Figma 742:1061 — the Structure step's subtext glyph. Carries the detail that
   used to sit in the radio-card copy and the field subtext: which structure to
   pick, and what Sections change about grading. */
const STRUCTURE_TIP =
  "Most Quizzes use a single block: one flat question list with one overall score \u2014 best for mid-course assessments and simple final exams.\n\nSections split the Quiz into named groups, each with its own questions and its own grading rules. Used for EPA/NATE-style exams; the grading model and pass marks are set on the Grading & Completion step.";

const XAPI_STEPS: StepDef[] = [
  { id: "details", label: "Task Details", sub: "Name, file, time, visibility", desc: "Name and describe the Task, upload the xAPI package per language, estimate the duration, and set its visibility." },
  { id: "launch", label: "Launch Behaviour", sub: "Orientation", desc: "How the package handles screen rotation when a learner opens it on a mobile phone." },
  { id: "completion", label: "Completion & Scoring", sub: "Completion and score capture", desc: "Decide what marks this Task complete, and whether to capture a score reported by the package." },
];

const QUIZ_STEPS: StepDef[] = [
  { id: "basics", label: "Task Details", sub: "Name, visibility, time", desc: "Name the Quiz, set its visibility, and add an optional description and duration." },
  { id: "structure", label: "Structure", sub: "Single block or Sections", desc: "Choose whether this Quiz is one block of questions or split into independently graded Quiz Sections", tip: STRUCTURE_TIP },
  { id: "questions", label: "Questions", sub: "Static, pools, order", desc: "Pick questions from the Question Bank — hand-picked statics and/or random pools — set per-Quiz weightage, and choose the order learners see them in." },
  { id: "completion", label: "Grading & Completion", sub: "Completion, grading model, pass mark", desc: "Decide what marks this Quiz Task complete for a learner, how it is graded, and what it takes to pass." },
  { id: "attempts", label: "Attempt Limits", sub: "Maximum attempts, cooldown, auto-unlock", desc: "How many times a learner can attempt the Quiz, the gap they wait between attempts, and the extra attempts they can earn by completing other Tasks." },
  { id: "integrity", label: "Integrity & Resources", sub: "Time limit, proctoring, resources", desc: "The clock on a single attempt, whether attempts are proctored, and the resources learners can open during one (PT charts, PDFs, etc.)." },
  { id: "review", label: "Post-Submission Review", sub: "What learners see after", desc: "Select what a learner sees after submitting an attempt." },
  { id: "payments", label: "Payments & Integrations", sub: "Paywall and NATE", desc: "Per-attempt pricing and NATE exam integration." },
];

const RESOURCE_STEPS: StepDef[] = [
  { id: "basics", label: "Task Details", sub: "Type, content, time, visibility", desc: "Name the Task, choose whether it points at a file or a link, add the content, estimate how long it takes to complete, and set its visibility." },
  { id: "launch", label: "Launch Behaviour", sub: "How it opens", desc: "Choose how the Task opens for the learner" },
  { id: "completion", label: "Completion", sub: "Completion criteria", desc: "Decide what marks this Task as complete for a learner." },
];

const HANDSON_STEPS: StepDef[] = [
  { id: "basics", label: "Task Details", sub: "Name, description, time, visibility", desc: "Name the Task, describe it, estimate how long it takes to complete, and set its visibility." },
  { id: "reference", label: "Reference Files", sub: "Materials, instructions, files, checklist", desc: "Give learners the materials, instructions, and files they need, and write the checklist reviewers grade against." },
  { id: "submission", label: "Submission Fields", sub: "Text and media limits", desc: "Define what a learner submits — the supporting text limit and how many media files of which types they can attach." },
  { id: "completion", label: "Completion", sub: "Attempts and passing rule", desc: "How many times a learner can submit, and what marks the Task complete." },
  { id: "discovery", label: "Discovery & Audience", sub: "Discovery, audience", desc: "Whether learners can find this Task on its own, and which companies can see it. Leave the Audience, Trade, and Partnership fields alone for public content.", tip: AUDIENCE_TIP },
];

function stepsForType(type: TaskTypeKey): StepDef[] {
  if (type === "quiz") return QUIZ_STEPS;
  if (type === "file") return RESOURCE_STEPS;
  if (type === "hands-on") return HANDSON_STEPS;
  return XAPI_STEPS;
}

/* ─────────────────────  Wizard shell  ───────────────────── */

/* The Task being edited (null while creating), for the fields whose rules
   depend on the record rather than the form: Visibility (a Task in an Access
   Restriction chain can't be hidden), Discoverable (never inside a paid
   Certification) and the auto-unlock trigger picker (not the Quiz itself). */
const EditingTaskContext = createContext<Task | null>(null);

/* The Skills that link the edited Task (empty while creating). The Skills
   picker only offers All-User Tasks, so while any Skill links a Hands-On Task
   its Audience, Trade and Partnership are locked — it can't turn B2B-only
   under a Skill. */
const LinkedSkillsContext = createContext<Skill[]>([]);

type Props = {
  taskType: TaskTypeKey;
  onClose: () => void;
  /** When set, the wizard opens in editing mode with this Task's details
   * prefilled instead of starting blank. */
  editingTask?: Task;
  /** Every Skill on record — the live list from App; the standalone editor tab
   *  falls back to the seed. Only read to find the Skills linking `editingTask`. */
  skills?: Skill[];
  /** Embedding hooks — used when the Task creation UI is shown inside the
   * Certification split-screen editor. When `onPrimary` is provided, the footer's
   * create action calls it (with the Task's current name, its Requires
   * Subscription answer — the Certification tree marks the row with it — and
   * its Time to Complete, "~45 minutes" or undefined when blank) instead of
   * `onClose`, and shows `primaryLabel`. */
  primaryLabel?: string;
  onPrimary?: (
    taskName: string,
    requiresSubscription: boolean,
    timeToComplete: string | undefined,
    /** The finished Task record, as `onCreate` would get it — the builder
     *  files it in the Task library with the Certification. */
    task: Omit<Task, "id">,
  ) => void;
  /** Publishing hook for a brand-new Task. Called with the finished Task (the
   * caller assigns the id, the way `addCompany` does) once every mandatory
   * field on every step is filled. Without it, publishing just closes — the
   * embedded and edit flows keep their own behaviour. */
  onCreate?: (task: Omit<Task, "id">) => void;
  /** Save Changes on an edited Task: the Task with the wizard's fields applied
   * over the original (its id, usage and creation stamp kept). */
  onSave?: (task: Task) => void;
  /** A question made with the Questions step's Create New Question — the
   *  caller files it in the Question Bank. */
  onQuestionCreated?: (q: Question) => void;
};

/* What the Questions step's Create New Question needs from the wizard around
   it: the editor's breadcrumb trail (every ancestor, then this wizard) and
   where the new question gets filed. */
type QuestionHost = {
  wizardLabel: string;
  /** Ancestors above this wizard — empty when embedded in a Certification. */
  outerCrumbs: Crumb[];
  onQuestionCreated?: (q: Question) => void;
};

/** Pull the leading number out of a "~45 minutes" / "2 hours" style string. */
function parseTimeToComplete(value: string | undefined): { timeValue: string; timeUnit: TimeUnit } | null {
  if (!value) return null;
  const m = value.match(/(\d+)\s*(minute|hour|day|week|month)/i);
  if (!m) return null;
  const unit = (m[2].toLowerCase() + "s") as TimeUnit;
  return { timeValue: m[1], timeUnit: unit };
}

/** Bundle-style store IDs and Stripe-shaped prices, stable per Task. */
function samplePriceIds(task: Task): PriceIds {
  const slug = task.name.split(/[^A-Za-z0-9]+/).filter(Boolean).join("").toLowerCase();
  return {
    appleB2c: `com.skillcat.quiz.${slug}`,
    googleB2c: `quiz_${slug}`,
    stripeB2c: samplePriceId(`${task.id}-b2c`),
    stripeB2b: samplePriceId(`${task.id}-b2b`),
  };
}

/** Every tag the Audience fields own — the rest of a record's tags pass
 *  through. Read at call time: the Trade / Partnership lists follow Product
 *  Config's saved values. */
const audienceValues = () => new Set([AUDIENCE_B2B_ONLY, ...TRADE_TAGS, ...PARTNERSHIP_TAGS]);

/** The record's tags as the Audience fields: "B2B Companies Only" is the User
 *  Type value, and the rest split into Trades and Partnerships. */
function recordContentTags(tags: string[] | undefined): ContentTag[] {
  return [
    ...(tags?.includes(AUDIENCE_B2B_ONLY)
      ? [{ id: "ct-userType-0", type: "userType" as const, value: USER_TYPE_VALUES[0] }]
      : []),
    ...pickTags(tags, TRADE_TAGS).map((value, i) => ({ id: `ct-trade-${i}`, type: "trade" as const, value })),
    ...pickTags(tags, PARTNERSHIP_TAGS).map((value, i) => ({
      id: `ct-partnership-${i}`,
      type: "partnership" as const,
      value,
    })),
  ];
}

/** The Audience fields back as record tags — the inverse of
 *  {@link recordContentTags}. `other` is the record's non-audience tags
 *  ("Field", "Brazing"), which the wizard doesn't edit and keeps as they are. */
function contentTagsToTags(contentTags: ContentTag[], other: string[] = []): string[] {
  const of = (type: ContentTagType) => contentTags.filter((t) => t.type === type).map((t) => t.value);
  const owned = audienceValues();
  return [
    ...(of("userType").length ? [AUDIENCE_B2B_ONLY] : []),
    ...of("trade"),
    ...of("partnership"),
    ...other.filter((t) => !owned.has(t)),
  ];
}

/** A Hands-On Task's saved setup and scoring as wizard fields. Seed Tasks have
 *  no setup and keep the defaults; their scoring is always on the record. */
function handsOnFields(task: Task): Partial<WizardData> {
  const g = handsOnGrading(task);
  const h = task.handsOnSetup;
  return {
    ...(g?.graded
      ? { hoCompletion: "reviewer_grade" as const, hoPassingGrade: String(g.passScore) }
      : g
        ? { hoCompletion: "submission_made" as const }
        : {}),
    ...(h
      ? {
          hoToolsEn: h.toolsEn,
          hoToolsEs: h.toolsEs,
          hoInstrEn: h.instructionsEn,
          hoInstrEs: h.instructionsEs,
          hoReviewerChecklistEn: h.checklistEn,
          hoReviewerChecklistEs: h.checklistEs,
          hoFilesEn: h.filesEn,
          hoFilesEs: h.filesEs,
          hoProjectDescLimit: String(h.supportingTextLimit),
          hoMediaMax: String(h.mediaMax),
          hoMediaTypes: { ...h.mediaTypes },
          ...(h.maxAttempts === null
            ? { maxAttemptsMode: "unlimited" as const }
            : { maxAttemptsMode: "limited" as const, maxAttempts: String(h.maxAttempts) }),
        }
      : {}),
  };
}

/** Build the wizard's starting state, prefilling from an existing Task in edit mode. */
function buildInitialData(taskType: TaskTypeKey, editingTask?: Task): WizardData {
  let base: WizardData;
  // Resource Tasks default to completing on view — the common case for a file
  // or link, and the only mode the app can observe once the content opens in an
  // external browser or app.
  if (taskType === "file")
    base = { ...INITIAL_DATA, completion: "on-view" };
  // xAPI Tasks default to rotation off, locked to landscape.
  else if (taskType === "xapi")
    base = { ...INITIAL_DATA, allowRotation: false, lockedOrientation: "landscape" };
  // Quizzes default to unlimited attempts.
  else if (taskType === "quiz")
    base = { ...INITIAL_DATA, maxAttemptsMode: "unlimited" };
  // Hands-On Tasks default to unlimited attempts.
  else if (taskType === "hands-on")
    base = { ...INITIAL_DATA, maxAttemptsMode: "unlimited" };
  else base = INITIAL_DATA;

  if (!editingTask) return base;

  const time = parseTimeToComplete(editingTask.timeToComplete);
  return {
    ...base,
    // Seed Tasks carry only the typed record; a Task this wizard saved also
    // carries everything it authored, which wins.
    ...(taskType === "quiz" ? seedQuizFields(editingTask) : {}),
    ...(taskType === "xapi" && editingTask.scoreCapture !== undefined
      ? { scoreCapture: editingTask.scoreCapture }
      : {}),
    ...(editingTask.wizardConfig as Partial<WizardData> | undefined),
    nameEn: editingTask.name,
    nameEs: editingTask.nameEs ?? base.nameEs,
    descEn: editingTask.description ?? base.descEn,
    descEs: editingTask.descriptionEs ?? base.descEs,
    visibility: editingTask.hidden ? "hidden" : "visible",
    requiresSubscription: editingTask.requiresSubscription ?? null,
    discoverable: taskType === "hands-on" && !!editingTask.discoverable,
    contentTags: taskType === "hands-on" ? recordContentTags(editingTask.tags) : [],
    ...(time ? { timeValue: time.timeValue, timeUnit: time.timeUnit } : {}),
    ...(taskType === "hands-on" ? handsOnFields(editingTask) : {}),
  };
}

/** A seed Quiz's record as wizard fields: its Sections (each drawing from its
 *  own slice of the Bank, so no question repeats across Sections), grading
 *  model and pass mark, attempt limit, and paywall shape. The record keeps no
 *  store IDs, so a paid Quiz opens on plausible sample ones — per attempt
 *  when that is how it is priced. */
function seedQuizFields(t: Task): Partial<WizardData> {
  const grading = quizGradingOf(t);
  const SLICE = 40;
  const ids = samplePriceIds(t);
  const numbered = Math.min(t.paywallAttempts ?? 1, MAX_NUMBERED_ATTEMPT_PRICES);
  return {
    gradingModel: t.quizSections?.length ? grading.model : "quiz_level",
    quizPassingPct: String(grading.passPct),
    proctoring: !!t.proctoring,
    ...(t.maxAttempts !== undefined
      ? t.maxAttempts === null
        ? { maxAttemptsMode: "unlimited" as const }
        : { maxAttemptsMode: "limited" as const, maxAttempts: String(t.maxAttempts) }
      : {}),
    ...(t.paywall
      ? t.paywallMode === "per_attempt"
        ? {
            paywallOn: true,
            paywallMode: "per_attempt" as const,
            attemptPrices: Array.from({ length: numbered }, (_, i) => ({
              id: `ap${i + 1}`,
              attempt: String(i + 1),
              priceIds: withSuffix(ids, `a${i + 1}`),
            })),
            subsequentPriceIds: withSuffix(ids, "next"),
          }
        : { paywallOn: true, commonPriceIds: ids }
      : {}),
    ...(t.quizSections?.length
      ? {
          structure: "sectioned" as const,
          quizCompletion: "passing_grade" as const,
          sections: t.quizSections.map((s, i) => {
            const slice = GRADED_BANK.slice(i * SLICE, (i + 1) * SLICE).map((q) => q.id);
            return {
              id: `sec${i + 1}`,
              name: s.name,
              nameEs: s.nameEs,
              passingPct: String(s.passingPct),
              requiredToPass: s.requiredToPass,
              staticQuestions: [],
              randomPools: [
                {
                  id: `pool${i + 1}`,
                  name: `${s.name} question bank`,
                  questionIds: slice,
                  draw: String(Math.min(s.questionCount, slice.length)),
                  weight: "1",
                },
              ],
            };
          }),
        }
      : {}),
  };
}

/** One store-ID set per price column, told apart by a suffix. */
function withSuffix(ids: PriceIds, suffix: string): PriceIds {
  return {
    appleB2c: `${ids.appleB2c}.${suffix}`,
    googleB2c: `${ids.googleB2c}_${suffix}`,
    stripeB2c: `${ids.stripeB2c}_${suffix}`,
    stripeB2b: `${ids.stripeB2b}_${suffix}`,
  };
}

/* The wizard fields every Task type shares — saved on the record's own
   fields. Everything else a type authors is saved whole in `wizardConfig`. */
const COMMON_KEYS = new Set<keyof WizardData>([
  "nameEn",
  "nameEs",
  "descEn",
  "descEs",
  "timeValue",
  "timeUnit",
  "visibility",
  "requiresSubscription",
  "discoverable",
  "contentTags",
]);

/* Which wizard fields belong to which type — what `wizardConfig` keeps. */
const TYPE_KEY_PREFIX: Record<TaskTypeKey, (k: string) => boolean> = {
  xapi: (k) =>
    ["packageEn", "packageEs", "completion", "scoreCapture", "scoreCaptureMode", "scoreDisplayMode", "allowRotation", "lockedOrientation"].includes(k),
  file: (k) =>
    ["url", "urlEs", "openIn", "allowRotation", "lockedOrientation", "fileEn", "fileEs", "fileOpenIn", "resourceType", "completion"].includes(k),
  "hands-on": (k) => k.startsWith("ho") || k === "maxAttemptsMode" || k === "maxAttempts",
  quiz: (k) =>
    !k.startsWith("ho") &&
    ![
      "packageEn", "packageEs", "completion", "scoreCapture", "scoreCaptureMode", "scoreDisplayMode",
      "url", "urlEs", "openIn", "allowRotation", "lockedOrientation", "fileEn", "fileEs", "fileOpenIn", "resourceType",
    ].includes(k),
};

function typeConfig(d: WizardData, taskType: TaskTypeKey): Record<string, unknown> {
  const keep = TYPE_KEY_PREFIX[taskType];
  return Object.fromEntries(
    Object.entries(d).filter(([k]) => !COMMON_KEYS.has(k as keyof WizardData) && keep(k)),
  );
}

/** Questions one attempt draws: every static plus each pool's draw. */
function questionCountOf(statics: StaticQuestion[], pools: RandomPool[]): number {
  return statics.length + pools.reduce((n, p) => n + (parseInt(p.draw, 10) || 0), 0);
}

/** The first thing wrong with a question list, if anything: a static
 *  question worth no points, or a random pool drawing more than it holds,
 *  drawing nothing, or worth no points. */
function poolProblem(pools: RandomPool[], statics: StaticQuestion[] = []): string | null {
  if (statics.some((q) => !(parseFloat(q.weight) > 0))) return "Each question must be worth more than 0 points.";
  for (const p of pools) {
    const draw = parseInt(p.draw, 10) || 0;
    if (draw > p.questionIds.length) return `Draw can't exceed the pool size (${p.questionIds.length}).`;
    if (draw < 1) return "Each random pool must draw at least 1 question.";
    if (!(parseFloat(p.weight) > 0)) return "Each random pool must be worth more than 0 points.";
  }
  return null;
}

export function NewTaskWizard({ taskType, onClose, editingTask, skills = seedSkills, primaryLabel, onPrimary, onCreate, onSave, onQuestionCreated }: Props) {
  const t = useDsText();
  const isEditing = !!editingTask;
  const linkedSkills = useMemo(
    () => (editingTask ? skills.filter((s) => s.taskIds.includes(editingTask.id)) : []),
    [skills, editingTask],
  );
  const [step, setStep] = useState(0);
  const [data, setData] = useState<WizardData>(() => buildInitialData(taskType, editingTask));
  // Completion criteria (passing grades, completion criterion) start locked when
  // editing — unlocking requires acknowledging that existing completions will be
  // deleted and recomputed. Persisted at the wizard level so it survives step nav.
  const [criteriaUnlocked, setCriteriaUnlocked] = useState(false);

  const update = (patch: Partial<WizardData>) =>
    setData((d) => ({ ...d, ...patch }));

  /* The wizard as it opened — blank, or the edited Task's prefill. Leaving
     asks (the shared LeaveGuard) only once the data differs from that, so an
     untouched wizard closes straight away. Embedded in the Certification
     builder (`onPrimary`) it stacks over the Certification's own guard, so its
     Cancel asks about this Task alone. Create / Save leave directly: nothing
     is being thrown away. */
  const pristine = useRef(data);
  const dirty = draftKey(data) !== draftKey(pristine.current);
  const guard = useLeaveGuard(
    dirty,
    onPrimary
      ? {
          title: "Discard this Task?",
          body: "This Task hasn't been added to the Certification yet — everything you've filled in will be lost.",
        }
      : { noun: "Task", creating: !isEditing },
  );
  const requestClose = () => guard(onClose);

  const isXapi = taskType === "xapi";
  const isQuiz = taskType === "quiz";
  const isFile = taskType === "file";
  const isHandsOn = taskType === "hands-on";
  const steps = stepsForType(taskType);
  const lastStep = steps.length - 1;

  /* ── Edge Line Gate wiring (shared hook) ── */
  const gate = useEdgeLineGate({ step, setStep, lastStep });
  const { goStep } = gate;

  // Name is required to publish. Step 01 is the "basics"
  // step that holds the name for every Task type. Quiet-rail behaviour: step 01
  // flags "needs input" once you've moved past it with an empty name, or after a
  // publish attempt — never while you're still filling it in for the first time.
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  // Which fields have been clicked into and out of, and the furthest step
  // opened so far — with `attemptedSubmit`, the three things that let a gap
  // show (fieldFlags.tsx).
  const { touched, touch } = useTouchedKeys();
  const movedPast = useMovedPast(step);

  const stepIndex = useCallback(
    (id: string) => Math.max(0, steps.findIndex((s) => s.id === id)),
    [steps],
  );

  /* Every mandatory field in the wizard — the ones drawn with a red asterisk —
     paired with the step that owns it, so a failed publish can jump to the
     first one. Publishing is available from step 01, so this has to look at
     steps the admin may never have opened. */
  const collectMissing = useCallback((d: WizardData) => {
    const gaps: { step: number; key: string }[] = [];
    const K = REQUIRED_FIELD_KEYS;
    const basics = 0;
    if (!d.nameEn.trim()) gaps.push({ step: basics, key: K.name });
    /* Soft character limits (data/fieldLimits.ts): a field past its limit
       blocks publishing like an empty mandatory one, on the step that owns it. */
    if (isOver(NAME_MAX, d.nameEn, d.nameEs)) gaps.push({ step: basics, key: K.nameLimit });
    if (isOver(DESCRIPTION_MAX, d.descEn, d.descEs)) gaps.push({ step: basics, key: K.descLimit });
    if (d.requiresSubscription === null) gaps.push({ step: basics, key: K.subscription });
    if (isXapi) {
      // The Spanish package is optional — Spanish learners fall back to English.
      if (d.packageEn.length === 0) gaps.push({ step: basics, key: K.package });
      if (!d.completion) gaps.push({ step: stepIndex("completion"), key: K.completion });
    }
    if (isFile) {
      if (d.resourceType === "file") {
        if (d.fileEn.length === 0) gaps.push({ step: basics, key: K.file });
      } else if (!d.url.trim()) {
        gaps.push({ step: basics, key: K.link });
      }
      if (!d.completion) gaps.push({ step: stepIndex("completion"), key: K.completion });
    }
    if (isHandsOn) {
      const ref = stepIndex("reference");
      if (isOver(DESCRIPTION_MAX, d.hoToolsEn, d.hoToolsEs)) gaps.push({ step: ref, key: K.hoToolsLimit });
      if (isOver(DESCRIPTION_MAX, d.hoInstrEn, d.hoInstrEs)) gaps.push({ step: ref, key: K.hoInstrLimit });
      if (isOver(DESCRIPTION_MAX, d.hoReviewerChecklistEn, d.hoReviewerChecklistEs)) {
        gaps.push({ step: ref, key: K.hoChecklistLimit });
      }
      /* Media allowed but no type to send it in — the inline note on the
         Submission Fields step says the same. At 0 the types are moot. */
      const t = d.hoMediaTypes;
      if (d.hoMediaMax !== "0" && !t.images && !t.videos && !t.audio) {
        gaps.push({ step: stepIndex("submission"), key: K.mediaTypes });
      }
    }
    if (isQuiz && d.nateExam && (!d.nateIdEn.trim() || !d.nateIdEs.trim())) {
      gaps.push({ step: stepIndex("payments"), key: K.nateId });
    }
    /* Splitting a Quiz into ONE Section isn't a split. The table won't let the
       last two rows be removed, so this only ever fires on a Quiz that arrived
       with fewer — an existing Task opened for editing. */
    if (isQuiz && d.structure === "sectioned") {
      if (d.sections.length < MIN_SECTIONS) {
        gaps.push({ step: stepIndex("structure"), key: K.sections });
      }
      /* English only, the way every other dual-language required field works —
         a Section with no Spanish name falls back to its English one. */
      if (d.sections.some((sec) => !sec.name.trim())) {
        gaps.push({ step: stepIndex("structure"), key: K.sectionName });
      }
      if (d.sections.some((sec) => isOver(NAME_MAX, sec.name, sec.nameEs))) {
        gaps.push({ step: stepIndex("structure"), key: K.sectionNameLimit });
      }
    }
    /* One pass mark under quiz-level grading, one per Section under
       section-level — both live on Grading & Completion, and whichever table is
       drawn has to be filled. */
    if (isQuiz) {
      const blank =
        d.gradingModel === "quiz_level"
          ? !d.quizPassingPct.trim()
          : d.sections.some((sec) => !sec.passingPct.trim());
      if (blank) gaps.push({ step: stepIndex("completion"), key: K.passingPct });
    }
    /* Each of these is required only while its field is actually DRAWN. A
       cooldown value is asked for under the uniform mode only (the variable
       editor has its own per-attempt boxes), and the unlock count only when
       auto-unlock is both on and available — it goes inert under Unlimited
       attempts, and gating a field nobody can see is a trap. */
    if (isQuiz && d.cooldownMode === "uniform" && !d.cooldownMinutes.trim()) {
      gaps.push({ step: stepIndex("attempts"), key: K.cooldown });
    }
    if (
      isQuiz &&
      d.autoAttempts &&
      d.maxAttemptsMode !== "unlimited" &&
      !d.autoAttemptsCount.trim()
    ) {
      gaps.push({ step: stepIndex("attempts"), key: K.autoAttempts });
    }
    /* A timed Quiz with no number isn't timed — the field only exists once
       "Yes: Timed Attempts" is picked, and then it has to say how long. */
    if (isQuiz && d.timeLimitOn && !d.timeLimitMinutes.trim()) {
      gaps.push({ step: stepIndex("integrity"), key: K.timeLimit });
    }
    /* Questions worth no points, and random pools that can't be drawn: more
       than they hold, nothing at all, or worth no points. */
    if (isQuiz) {
      const groups =
        d.structure === "sectioned"
          ? d.sections.map((sec) => [sec.randomPools, sec.staticQuestions] as const)
          : [[d.blockPools, d.blockStatic] as const];
      if (groups.some(([po, st]) => poolProblem(po, st))) gaps.push({ step: stepIndex("questions"), key: K.pools });
    }
    /* Variable cooldowns: the uniform value is the fallback for every pair
       left unset, so it is asked for too; each pair needs its minutes, and no
       pair can sit past the last attempt. */
    if (isQuiz && d.cooldownMode === "variable") {
      const max = d.maxAttemptsMode === "limited" ? parseInt(d.maxAttempts, 10) || 0 : Infinity;
      if (!d.cooldownMinutes.trim()) gaps.push({ step: stepIndex("attempts"), key: K.cooldown });
      if (d.variableCooldowns.some((c) => !c.minutes.trim() || c.fromAttempt + 1 > max)) {
        gaps.push({ step: stepIndex("attempts"), key: K.cooldownPairs });
      }
    }
    /* Auto-unlock needs something to unlock on, and at least one attempt to
       hand out. */
    if (isQuiz && d.autoAttempts && d.maxAttemptsMode !== "unlimited") {
      if (d.autoAttemptTriggers.length === 0) gaps.push({ step: stepIndex("attempts"), key: K.autoTriggers });
      if (d.autoAttemptsCount.trim() && (parseInt(d.autoAttemptsCount, 10) || 0) < 1) {
        gaps.push({ step: stepIndex("attempts"), key: K.autoAttempts });
      }
    }
    /* A Quiz with nothing to answer isn't a Quiz. Sectioned Quizzes need every
       Section filled — each one is independently graded, so an empty one has no
       score to give — and a Quiz with no Sections at all has no questions by
       definition (the fix for that one is on the Structure step). */
    if (isQuiz) {
      const bare = (st: StaticQuestion[], po: RandomPool[]) =>
        st.length === 0 && po.length === 0;
      const empty =
        d.structure === "sectioned"
          ? d.sections.length === 0 ||
            d.sections.some((sec) => bare(sec.staticQuestions, sec.randomPools))
          : bare(d.blockStatic, d.blockPools);
      if (empty) gaps.push({ step: stepIndex("questions"), key: K.questions });
    }
    /* A paid Quiz can't be sold on a store it has no product for, so every
       channel of every priced entry is required once the paywall is on. Which
       entries those are follows the structure: one set for a single price, one
       per attempt column (plus "all subsequent") for per-attempt pricing. */
    if (isQuiz && d.paywallOn) {
      const entries =
        d.paywallMode === "per_attempt"
          ? [...d.attemptPrices.map((r) => r.priceIds), d.subsequentPriceIds]
          : [d.commonPriceIds];
      if (entries.some((e) => Object.values(e).some((v) => !v.trim()))) {
        gaps.push({ step: stepIndex("payments"), key: K.priceIds });
      }
    }
    return gaps.sort((a, b) => a.step - b.step);
  }, [isXapi, isFile, isQuiz, isHandsOn, stepIndex]);

  /* Every mandatory field still empty, right now — the gate on publishing.
     Re-derived each render, so filling the last one enables the button on the
     keystroke rather than on the next attempt. */
  const gaps = useMemo(() => collectMissing(data), [collectMissing, data]);
  const canPublish = gaps.length === 0;
  /* Editing with nothing changed: Save Changes has nothing to save, so it
     stays dimmed until a field differs from the opening snapshot. (Not when
     embedded under a host's own primary label — that one is an add.) */
  const unchanged = isEditing && !onPrimary && !dirty;
  const canSave = canPublish && !unchanged;

  /* The gaps that SHOW (fieldFlags.tsx): clicked into and out of, on a step
     already moved past, or every one of them after a blocked publish. Live —
     filling a field clears it on the keystroke. */
  const missing = useMemo(() => {
    const out = new Set<string>();
    for (const g of gaps) {
      if (attemptedSubmit || movedPast(g.step) || touched.has(g.key)) out.add(g.key);
    }
    return out.size === 0 ? EMPTY_KEYS : out;
  }, [gaps, attemptedSubmit, movedPast, touched]);
  const showNameError = missing.has(REQUIRED_FIELD_KEYS.name);

  /** Steps that still hold an empty mandatory field, whatever owns it. */
  const gapSteps = useMemo(() => new Set(gaps.map((g) => g.step)), [gaps]);

  /* What the disabled Create Task button says on hover: the fields that are
     holding it back, each with the step that owns it. Without this the button
     is just dim — the admin has no way to tell what is left. */
  const blockedTip = canSave
    ? undefined
    : canPublish
    ? NO_CHANGES_TIP
    : [
        "Fill in every required field to publish:",
        ...gaps.map(
          (g) => `• ${REQUIRED_FIELD_LABELS[g.key] ?? g.key} — ${steps[g.step].label}`,
        ),
      ].join("\n");

  /* The quiet rail. A step flags "needs input" once you've moved past it — or
     skipped it from the rail — with a mandatory field still empty, never while
     you're filling it in for the first time. A publish attempt flags every gap,
     including ones on steps you never opened. */
  const stepStatuses = useWizardStepStatuses({
    step,
    count: steps.length,
    incomplete: (i) => gapSteps.has(i),
    flagAll: attemptedSubmit,
  });

  /* Create Task — the footer's secondary on every step but the last, where it
     is the primary: create the Task with whatever visibility the Task Details
     step's control is set to. It is unavailable until every mandatory field on
     every step is filled (`canPublish`), so this only ever runs on a complete
     Task — the gap branch below is what a click on the *unavailable* button
     does instead: flag every missing field and jump to the step that owns the
     first one. */
  /* A new Task named like a Final Exam but open on the Free Trial is almost
     always a mistake — it would let trial learners finish a Certification
     without subscribing — so creating one asks first. Editing doesn't: the
     rule is about what a Task starts out as. */
  const [trialConfirm, setTrialConfirm] = useState(false);
  const looksLikeFinalExam = /final exam/i.test(data.nameEn);

  /* Saving an edit to a Task that sits in Certifications changes it in every
     one of them, so it asks first and names them — the same list the row
     panel's Certifications card shows. A Task in none saves straight away. */
  const [saveConfirm, setSaveConfirm] = useState(false);
  const usedInCerts = useMemo(
    () => (editingTask ? taskCertifications(editingTask) : []),
    [editingTask],
  );

  function handlePublish(trialConfirmed = false, saveConfirmed = false) {
    if (canPublish && unchanged) return;
    setAttemptedSubmit(true);
    if (!canPublish) {
      goStep(gaps[0].step);
      return;
    }
    if (!isEditing && !trialConfirmed && looksLikeFinalExam && data.requiresSubscription === false) {
      setTrialConfirm(true);
      return;
    }
    setTrialConfirm(false);
    if (onPrimary) {
      onPrimary(
        data.nameEn,
        data.requiresSubscription === true,
        data.timeValue.trim() ? `~${data.timeValue} ${data.timeUnit}` : undefined,
        buildTask(data, taskType),
      );
      return;
    }
    if (onCreate && !isEditing) {
      onCreate(buildTask(data, taskType));
      return;
    }
    if (onSave && editingTask) {
      if (!saveConfirmed && usedInCerts.length > 0) {
        setSaveConfirm(true);
        return;
      }
      setSaveConfirm(false);
      const built = buildTask(data, taskType, editingTask.tags);
      onSave({
        ...editingTask,
        ...built,
        discoverable: built.discoverable && !inPaidCertification(editingTask),
        id: editingTask.id,
        usedIn: editingTask.usedIn,
        createdBy: editingTask.createdBy,
        dateCreated: editingTask.dateCreated,
        // Cleared on the form → cleared on the Task, not left at the old value.
        description: built.description,
        timeToComplete: built.timeToComplete,
        paywall: built.paywall,
      });
      return;
    }
    onClose();
  }

  const isLast = step === lastStep;
  /* One label for one action. The footer's create button is the secondary on
     every step but the last, where it IS the primary — so both spellings read
     the same. `primaryLabel` is the host's override (the Certification
     split-screen editor calls it "Add to Certification"). */
  const createLabel = t(primaryLabel ?? (isEditing ? "Save Changes" : "Create Task"));

  /* ⌘/Ctrl+Enter fires the primary button (Continue, or Create Task on the
     last step); adding Shift fires Create Task from any step. The two footer
     badges spell both out — on the last step only ⌘+Enter is drawn, since the
     two buttons have merged into one. */
  useWizardEnterShortcut(
    () => {
      if (trialConfirm || saveConfirm) return;
      if (!isLast) goStep(step + 1);
      else if (canSave) handlePublish();
    },
    () => {
      if (!trialConfirm && !saveConfirm) handlePublish();
    },
  );

  const questionHost: QuestionHost = {
    wizardLabel: editingTask ? editingTask.name : NEW_TITLE[taskType],
    outerCrumbs: onPrimary ? [] : [{ label: "Tasks", onClick: requestClose }],
    onQuestionCreated,
  };

  return (
    <EditingTaskContext.Provider value={editingTask ?? null}>
    <LinkedSkillsContext.Provider value={linkedSkills}>
    <div className="wizard">
      <div className="wizard-body">
        <aside className="wizard-nav">
          <div className="wizard-brand">
            <span className="wizard-brand-eyebrow">
              {isEditing ? `Editing ${NEW_TITLE[taskType].replace(/^New /, "")}` : "Creating"}
            </span>
            <span className="wizard-brand-name">
              {editingTask ? editingTask.name : t(NEW_TITLE[taskType])}
            </span>
          </div>

          <ol className="wizard-steps">
            {steps.map((s, i) => {
              const status = stepStatuses[i];
              return (
                <li
                  key={s.id}
                  className={`wizard-step ${status}`}
                  onClick={() => goStep(i)}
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

        <div className="wizard-main">
          <WizardGateEdges
            gate={gate}
            step={step}
            lastStep={lastStep}
            labels={steps.map((s) => s.label)}
          />
          <div className="wizard-content" ref={gate.scrollRef}>
            <div className="wizard-paneout" ref={gate.paneOutRef}>
              <div className="wizard-pane" key={step}>
          <h1 className="tasks-title">{t(steps[step].label)}</h1>
          <p className="tasks-subtitle wizard-desc">
            {t(steps[step].desc)}
            {steps[step].tip && (
              <span
                className="form-help-info wizard-desc-info"
                tabIndex={0}
                role="note"
                aria-label={steps[step].tip}
                data-tip={steps[step].tip}
              >
                <InfoTipIcon />
              </span>
            )}
          </p>

          {(() => {
            const criteriaLocked = isEditing && !criteriaUnlocked;
            const onUnlockCriteria = () => setCriteriaUnlocked(true);
            const gateProps = {
              criteriaLocked,
              onUnlockCriteria,
              completions: editingTask ? sampleCompletionCount(editingTask.id) : 0,
            };
            return (
          isXapi ? (
            step === 0 ? <XapiDetailsStep data={data} update={update} nameError={showNameError} missing={missing} touch={touch} /> :
            step === 1 ? <XapiLaunchStep data={data} update={update} /> :
            <XapiCompletionStep data={data} update={update} missing={missing} touch={touch} {...gateProps} />
          ) : isQuiz ? (
            step === 0 ? <QuizBasicsStep data={data} update={update} nameError={showNameError} missing={missing} touch={touch} /> :
            step === 1 ? <QuizStructureStep data={data} update={update} locked={isEditing} missing={missing} touch={touch} /> :
            step === 2 ? <QuizQuestionsStep data={data} update={update} host={questionHost} missing={missing} /> :
            step === 3 ? <QuizCompletionStep data={data} update={update} locked={isEditing} missing={missing} touch={touch} {...gateProps} /> :
            step === 4 ? <QuizAttemptsStep data={data} update={update} missing={missing} touch={touch} /> :
            step === 5 ? <QuizIntegrityStep data={data} update={update} missing={missing} touch={touch} /> :
            step === 6 ? <QuizReviewStep data={data} update={update} /> :
            <QuizPaymentsStep data={data} update={update} missing={missing} touch={touch} />
          ) : isFile ? (
            step === 0 ? <ResourceBasicInfoStep data={data} update={update} nameError={showNameError} missing={missing} touch={touch} /> :
            step === 1 ? <ResourceLaunchStep data={data} update={update} /> :
            <UrlCompletionStep data={data} update={update} missing={missing} touch={touch} {...gateProps} />
          ) : isHandsOn ? (
            step === 0 ? <HandsOnBasicStep data={data} update={update} nameError={showNameError} missing={missing} touch={touch} /> :
            step === 1 ? <HandsOnReferenceStep data={data} update={update} /> :
            step === 2 ? <HandsOnSubmissionStep data={data} update={update} /> :
            step === 3 ? <HandsOnCompletionStep data={data} update={update} {...gateProps} /> :
            <HandsOnDiscoveryStep data={data} update={update} />
          ) : (
            <PlaceholderStep type={TYPE_LABEL[taskType]} />
          ));
          })()}
              </div>
            </div>
          </div>
        </div>
      </div>

      <footer className="wizard-footer">
        <div className="wizard-footer-left">
          <button className="wizard-cancel" onClick={requestClose}>
            Cancel
          </button>
        </div>
        <div className="wizard-actions">
          {step > 0 && (
            <button className="btn-save-draft wizard-gate-btn" onClick={() => goStep(step - 1)}>
              <span className="wizard-gate-fill" ref={gate.backFillRef} />
              <span className="wizard-gate-btn-inner">Back</span>
            </button>
          )}
          {/* Creates from any step, rather than stashing a draft, and is
              unavailable until every mandatory field on every step is filled.
              `aria-disabled` rather than `disabled`: a disabled button fires no
              mouse events, so it could neither show the tooltip that says what
              is missing nor answer a click by pointing at it.
              `.btn-save-draft` is just the footer's neutral button — the same
              class Back uses. Labelled "Create Task" (Figma 1113:1109) — it is
              the create action, not a draft save; editing keeps "Save
              Changes", since there is nothing to create.

              Hidden on the last step: there it IS the primary, so the footer
              ends on one button rather than two that do the same thing. */}
          {!isLast && (
            <button
              className={`btn-save-draft${canSave ? "" : " is-disabled"}`}
              aria-disabled={!canSave}
              data-tip={blockedTip}
              onClick={() => handlePublish()}
            >
              {createLabel}
              <WizardKeyHint shift />
            </button>
          )}
          {/* Continue, until the last step — where it becomes the create
              action itself, carrying the same gate the secondary had. There is
              no separate Publish: creating the Task IS publishing it. */}
          <button
            className={`btn-publish${isLast ? "" : " wizard-gate-btn"}${
              isLast && !canSave ? " is-disabled" : ""
            }`}
            aria-disabled={isLast && !canSave}
            data-tip={isLast ? blockedTip : undefined}
            onClick={isLast ? () => handlePublish() : () => goStep(step + 1)}
          >
            {!isLast && <span className="wizard-gate-fill" ref={gate.nextFillRef} />}
            <span className="wizard-gate-btn-inner">
              {isLast ? createLabel : "Continue"}
              <WizardKeyHint />
            </span>
          </button>
        </div>
      </footer>

      {/* Portalled to <body>, like the wizard's other modals, so the overlay
          covers the whole screen rather than one pane. */}
      {trialConfirm &&
        createPortal(
          <PrmModal
            title={t("Allow access on the Free Trial?")}
            confirmLabel={`Yes, ${createLabel}`}
            cancelLabel={t("Go Back")}
            onCancel={() => setTrialConfirm(false)}
            onCancelButton={() => {
              setTrialConfirm(false);
              goStep(0);
            }}
            onConfirm={() => handlePublish(true)}
          >
            <p className="prm-content">
              “{data.nameEn.trim()}” looks like a Final Exam, but it's set so learners can
              access it during the Free Trial.
            </p>
            <p className="prm-content">
              {t("Are you sure this Task should be accessible during the trial? A Final Exam that doesn't require a subscription lets learners complete a Certification without subscribing. If you're unsure, check with the Product Team before creating it.")}
            </p>
          </PrmModal>,
          document.body,
        )}

      {saveConfirm &&
        editingTask &&
        createPortal(
          <PrmModal
            title={`Save changes to “${editingTask.name}”?`}
            confirmLabel={t("Save Changes")}
            cancelLabel={t("Go Back")}
            onCancel={() => setSaveConfirm(false)}
            onConfirm={() => handlePublish(false, true)}
          >
            <div className="prm-content">
              <p>
                Your changes apply everywhere this Task is used. It's currently in the
                following Certification{usedInCerts.length === 1 ? "" : "s"}:
              </p>
              <ul>
                {usedInCerts.map((c) => (
                  <li key={c.name}>{c.name}</li>
                ))}
              </ul>
            </div>
          </PrmModal>,
          document.body,
        )}
    </div>
    </LinkedSkillsContext.Provider>
    </EditingTaskContext.Provider>
  );
}

/* ─────────────────  xAPI step components  ───────────────── */

function PlaceholderStep({ type }: { type: string }) {
  return (
    <p className="tasks-subtitle wizard-desc">
      The {type} wizard isn't built out yet. The xAPI and Quiz wizards are
      the references — the same shell will host the {type} steps next.
    </p>
  );
}

type StepProps = {
  data: WizardData;
  update: (p: Partial<WizardData>) => void;
  /** When editing an existing Quiz, the structure is frozen — see
   * {@link QuizStructureStep}. Structural changes (adding/removing Sections,
   * single-block↔sectioned, or which Sections are Required-to-Pass) can't be
   * re-evaluated against past attempts, so they're disallowed in place. */
  locked?: boolean;
  /** When editing, completion criteria (passing grades, completion criterion)
   * start locked behind a warning. True while still locked. */
  criteriaLocked?: boolean;
  /** Acknowledge the warning and unlock completion criteria for editing. */
  onUnlockCriteria?: () => void;
  /** Learners who have completed the Task being edited — the lock banner's count. */
  completions?: number;
  /** True after a publish attempt with an empty required Name — surfaces the
   * missing-field state on the name input. */
  nameError?: boolean;
  /** Keys of the mandatory fields a publish attempt found empty — see
   * {@link REQUIRED_FIELD_KEYS}. Steps read it to flag their own fields. */
  missing?: ReadonlySet<string>;
  /** Marks a mandatory field as clicked-into-and-out-of (see fieldFlags.tsx);
   * each field group's `onBlur` calls it with its own key. */
  touch?: (key: string) => void;
};

/** Mandatory-field keys, shared by the collector and the steps that flag them. */
/** The completion-criteria gate's props, from a step's own. */
function gateOf({ criteriaLocked, onUnlockCriteria, completions }: StepProps) {
  return {
    locked: !!criteriaLocked,
    onUnlock: () => onUnlockCriteria?.(),
    subject: "Task" as const,
    completions: completions ?? 0,
  };
}

const REQUIRED_FIELD_KEYS = {
  name: "name",
  package: "package",
  file: "file",
  link: "link",
  completion: "completion",
  nateId: "nateId",
  priceIds: "priceIds",
  questions: "questions",
  sections: "sections",
  sectionName: "sectionName",
  passingPct: "passingPct",
  timeLimit: "timeLimit",
  cooldown: "cooldown",
  autoAttempts: "autoAttempts",
  subscription: "subscription",
  nameLimit: "nameLimit",
  descLimit: "descLimit",
  sectionNameLimit: "sectionNameLimit",
  hoToolsLimit: "hoToolsLimit",
  hoInstrLimit: "hoInstrLimit",
  hoChecklistLimit: "hoChecklistLimit",
  mediaTypes: "mediaTypes",
  pools: "pools",
  cooldownPairs: "cooldownPairs",
  autoTriggers: "autoTriggers",
} as const;

/** Reader-facing name of each mandatory field, for the tooltip that says why
 *  Create Task is unavailable. Keep in step with REQUIRED_FIELD_KEYS. */
const REQUIRED_FIELD_LABELS: Record<string, string> = {
  name: "Name",
  package: "xAPI Package",
  priceIds: "Product/Price IDs",
  questions: "Questions",
  sections: "Sections",
  sectionName: "Section Names",
  passingPct: "Passing Percentage",
  timeLimit: "Time Limit",
  cooldown: "Cooldown",
  autoAttempts: "Attempts to Unlock",
  file: "File",
  link: "Link",
  completion: "Completion Criteria",
  nateId: "NATE External IDs",
  subscription: "Requires a Subscription",
  nameLimit: limitLabel("Name", NAME_MAX),
  descLimit: limitLabel("Description", DESCRIPTION_MAX),
  sectionNameLimit: limitLabel("Section Names", NAME_MAX),
  hoToolsLimit: limitLabel("Tools/Materials Required", DESCRIPTION_MAX),
  hoInstrLimit: limitLabel("Instructions", DESCRIPTION_MAX),
  hoChecklistLimit: limitLabel("Reviewer's Checklist", DESCRIPTION_MAX),
  mediaTypes: "Media File Types Allowed",
  pools: "Question Points & Random Pools",
  cooldownPairs: "Cooldown Before Specific Attempts",
  autoTriggers: "Unlock After Completing All Of",
};

/** Stable empty set, so the "nothing missing" memo doesn't churn its consumers. */
const EMPTY_KEYS: ReadonlySet<string> = new Set<string>();

const TASK_TYPE_OF: Record<TaskTypeKey, TaskType> = {
  xapi: "xAPI",
  quiz: "Quiz",
  "hands-on": "Hands-On Task",
  file: "Resource",
};

const today = () =>
  new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Turn the finished wizard state into a Task row. The caller assigns the id.
 *  `otherTags` are the edited record's non-audience tags, kept as they were. */
function buildTask(d: WizardData, taskType: TaskTypeKey, otherTags: string[] = []): Omit<Task, "id"> {
  const hidden = d.visibility === "hidden";
  const stamp = today();
  const handsOn = taskType === "hands-on";
  return {
    name: d.nameEn.trim(),
    nameEs: d.nameEs.trim() || undefined,
    type: TASK_TYPE_OF[taskType],
    usedIn: [],
    createdBy: "SkillCat",
    // Audience, Trade and Partnership exist on Hands-On Tasks only.
    tags: handsOn ? contentTagsToTags(d.contentTags, otherTags) : [],
    noCompletionTracking:
      taskType === "quiz"
        ? d.quizCompletion === "none"
        : taskType === "xapi" || taskType === "file"
          ? d.completion === "none"
          : undefined,
    dateCreated: stamp,
    dateModified: stamp,
    // The Task goes live with whatever the Visibility step was left on.
    hidden,
    visibility: hidden ? "Hidden" : "Visible · published",
    // Hands-On only, and never inside a paid Certification (the record's own
    // `usedIn` is checked where it is known — on save).
    discoverable: handsOn && d.discoverable,
    requiresSubscription: d.requiresSubscription === true,
    ...(d.descEn.trim() ? { description: d.descEn.trim() } : {}),
    descriptionEs: d.descEs.trim() || undefined,
    ...(d.timeValue.trim() ? { timeToComplete: `~${d.timeValue} ${d.timeUnit}` } : {}),
    ...(taskType === "quiz" ? quizRecord(d) : {}),
    ...(taskType === "xapi" ? { scoreCapture: d.scoreCapture } : {}),
    wizardConfig: typeConfig(d, taskType),
    ...(handsOn
      ? {
          handsOn:
            d.hoCompletion === "reviewer_grade"
              ? { graded: true, maxScore: HANDS_ON_MAX_SCORE, passScore: Number(d.hoPassingGrade) || 1 }
              : { graded: false },
          handsOnSetup: buildHandsOnSetup(d),
        }
      : {}),
  };
}

/** The typed parts of a Quiz the rest of the app reads: Sections, grading,
 *  attempt limit and paywall shape. Fields that don't apply are written as
 *  undefined so a save clears what the edited record had. */
function quizRecord(d: WizardData): Partial<Task> {
  const sectioned = d.structure === "sectioned";
  return {
    // Exam Reviews reads it: a proctored Quiz's attempts are reviewed there.
    proctoring: d.proctoring || undefined,
    paywall: d.paywallOn || undefined,
    paywallMode: d.paywallOn ? d.paywallMode : undefined,
    paywallAttempts: d.paywallOn && d.paywallMode === "per_attempt" ? d.attemptPrices.length : undefined,
    maxAttempts: d.maxAttemptsMode === "unlimited" ? null : parseInt(d.maxAttempts, 10) || 1,
    quizGrading: {
      model: sectioned ? d.gradingModel : "quiz_level",
      passPct: parseInt(d.quizPassingPct, 10) || 0,
    },
    quizSections: sectioned
      ? d.sections.map((sec) => ({
          name: sec.name.trim(),
          nameEs: sec.nameEs.trim(),
          questionCount: questionCountOf(sec.staticQuestions, sec.randomPools),
          passingPct: parseInt(sec.passingPct, 10) || 0,
          requiredToPass: sec.requiredToPass,
        }))
      : undefined,
  };
}

function buildHandsOnSetup(d: WizardData): HandsOnSetup {
  return {
    toolsEn: d.hoToolsEn,
    toolsEs: d.hoToolsEs,
    instructionsEn: d.hoInstrEn,
    instructionsEs: d.hoInstrEs,
    checklistEn: d.hoReviewerChecklistEn,
    checklistEs: d.hoReviewerChecklistEs,
    filesEn: d.hoFilesEn,
    filesEs: d.hoFilesEs,
    supportingTextLimit: Number(d.hoProjectDescLimit) || 0,
    mediaMax: Number(d.hoMediaMax) || 0,
    mediaTypes: { ...d.hoMediaTypes },
    maxAttempts: d.maxAttemptsMode === "unlimited" ? null : Number(d.maxAttempts) || 1,
  };
}

/* Figma 366:6266 — the assembled first step: one evenly spaced stack of fields,
   no section dividers. Name is dual-language like everything else on the form
   (Figma 49:348 "Plain Text Input - Dual Language", EN Name / ES Nombre) — it
   was the last single-language name left in the wizard. */
function XapiDetailsStep({ touch, data, update, nameError, missing }: StepProps) {
  const t = useDsText();
  return (
    <>
      <div className="wizard-fields">
        <NameField data={data} update={update} nameError={nameError} touch={touch} />

        <div className="form-group">
          <label className="form-label">
            Description
            <LimitError max={DESCRIPTION_MAX} values={[data.descEn, data.descEs]} />
          </label>
          <RichTextField
            en={data.descEn}
            es={data.descEs}
            onChangeEn={(v) => update({ descEn: v })}
            onChangeEs={(v) => update({ descEs: v })}
            placeholderEn="Description"
            placeholderEs="Descripción"
            minRows={2}
            maxLength={DESCRIPTION_MAX}
          />
        </div>

        <TimeToCompleteField data={data} update={update} />

        <VisibilityField data={data} update={update} />

        <div className="form-group" onBlur={leave(() => touch?.("package"))}>
          <label className="form-label">
            {t("xAPI Package")}<span className="req">*</span>
            {missing?.has("package") && (
              <span className="form-label-error">{t("Upload the English xAPI package to publish.")}</span>
            )}
          </label>
          <PackageField
            enFiles={data.packageEn}
            esFiles={data.packageEs}
            setEnFiles={(files) => update({ packageEn: files })}
            setEsFiles={(files) => update({ packageEs: files })}
            error={missing?.has("package")}
            single
          />
          <p className="form-help">
            If the Spanish file is left empty, Spanish learners will also see the
            English version
          </p>
        </div>

        <SubscriptionAccessField data={data} update={update} missing={missing} touch={touch} />
      </div>
    </>
  );
}

/* Flat field stack like the Task Details step — no Section heading; the page
   header + description above carry the only framing. */
function XapiLaunchStep({ data, update }: StepProps) {
  return (
    <div className="wizard-fields">
      <OrientationField data={data} update={update} />
    </div>
  );
}

function XapiCompletionStep(props: StepProps) {
  const t = useDsText();
  const { touch, data, update, missing } = props;
  const options: { key: CompletionMode; title: string; desc: string }[] = [
    { key: "none", title: "No Completion Tracking", desc: "Task is reference content only — never marked complete." },
    { key: "on-view", title: "Completes Upon Viewing", desc: "Marks complete as soon as the learner opens the package." },
    { key: "manual", title: "User Manually Marks Completion", desc: "Learner clicks \"Mark complete\" after finishing the content." },
    { key: "xapi", title: "xAPI Completion Statement", desc: "The package fires a completion statement to the LRS. Recommended for xAPI content." },
  ];

  return (
    <>
      <div className="form-group" onBlur={leave(() => touch?.("completion"))}>
        <label className="form-label">
          {t("Completion Criteria")}<span className="req">*</span>
          {missing?.has("completion") && (
            <span className="form-label-error">{t("Choose how this Task is completed to publish.")}</span>
          )}
        </label>
        <CompletionCriteriaGate {...gateOf(props)}>
          <div className="radio-card-group">
            {options.map((o) => (
              <RadioCard
                key={o.key}
                selected={data.completion === o.key}
                onSelect={() => update({ completion: o.key })}
                title={o.title}
                desc={o.desc}
              />
            ))}
          </div>
        </CompletionCriteriaGate>
      </div>

      <ScoreCaptureField data={data} update={update} />
    </>
  );
}

/* Score Capture as two seg-controls, the Time Limit shape: a yes/no flag, and
   its one dependant — which score the learner sees — appears under it only
   when capture is on. Writes the same two data fields; a switched-off capture
   keeps its `scoreDisplayMode`, so turning it back on restores the choice. */
function ScoreCaptureField({ data, update }: StepProps) {
  const t = useDsText();
  const on = data.scoreCapture;
  const recent = data.scoreDisplayMode === "recent";
  return (
    <>
      <div className="form-group">
        <label className="form-label">{t("Score Capture")}</label>
        <div className="seg-control">
          <button
            type="button"
            className={`seg-btn${!on ? " active" : ""}`}
            aria-pressed={!on}
            onClick={() => update({ scoreCapture: false })}
          >
            {t("No: Completion Only")}
          </button>
          <button
            type="button"
            className={`seg-btn${on ? " active accent" : ""}`}
            aria-pressed={on}
            onClick={() => update({ scoreCapture: true })}
          >
            {t("Yes: Capture Score")}
          </button>
        </div>
        <p className="form-help">
          {t("Completion only records whether the Task was finished. Capturing also stores the score the xAPI/SCORM package sends.")}
        </p>
      </div>

      {on && (
        <div className="form-group">
          <label className="form-label">{t("Score Shown to Learner")}</label>
          <div className="seg-control">
            <button
              type="button"
              className={`seg-btn${!recent ? " active accent" : ""}`}
              aria-pressed={!recent}
              onClick={() => update({ scoreDisplayMode: "highest" })}
            >
              {t("Highest Score")}
            </button>
            <button
              type="button"
              className={`seg-btn${recent ? " active accent" : ""}`}
              aria-pressed={recent}
              onClick={() => update({ scoreDisplayMode: "recent" })}
            >
              {t("Most Recent Score")}
            </button>
          </div>
          <p className="form-help">
            {t("Highest shows their best score across all attempts; Most Recent shows the score from their latest attempt.")}
          </p>
        </div>
      )}
    </>
  );
}

/* One tri-state Orientation field — replaces the old Allow Rotation toggle +
   Locked Orientation card pair. Still writes the same two data fields:
   "Allow Rotation" is allowRotation=true, the two locks clear it and pick the
   orientation. */
function OrientationField({
  data,
  update,
  sub = "On iPad and tablets, orientation is never locked, and on Web the layout adapts to the window — these settings have no effect there.",
}: StepProps & { sub?: string }) {
  const t = useDsText();
  const value = data.allowRotation ? "rotate" : data.lockedOrientation;
  return (
    <div className="form-group">
      <label className="form-label">{t("Orientation")}</label>
      <div className="radio-card-group">
        <RadioCard
          selected={value === "rotate"}
          onSelect={() => update({ allowRotation: true })}
          title={t("Allow Rotation")}
          desc="Learner can switch between portrait and landscape"
        />
        <RadioCard
          selected={value === "portrait"}
          onSelect={() => update({ allowRotation: false, lockedOrientation: "portrait" })}
          title={t("Lock to Portrait")}
          desc="Content stays locked to portrait"
        />
        <RadioCard
          selected={value === "landscape"}
          onSelect={() => update({ allowRotation: false, lockedOrientation: "landscape" })}
          title={t("Locked to Landscape")}
          desc="Content stays locked to landscape"
        />
      </div>
      <p className="form-help">{t(sub)}</p>
    </div>
  );
}

function UrlCompletionStep(props: StepProps) {
  const t = useDsText();
  const { touch, data, update, missing } = props;
  const options: { key: CompletionMode; title: string; desc: string }[] = [
    { key: "none", title: "No Completion Tracking", desc: "Reference content only — the Task is never marked complete." },
    { key: "on-view", title: "Completes Upon Viewing", desc: "Marks complete as soon as the learner opens the Resource. When it opens outside the app (External Browser or External Application) the Task completes on launch, since the app can't observe it once it opens elsewhere." },
    { key: "manual", title: "User Manually Marks Completion", desc: "The learner taps \"Mark complete\" from the UI after they finish." },
  ];

  return (
    <div className="form-group" onBlur={leave(() => touch?.("completion"))}>
      <label className="form-label">
        {t("Completion Criteria")}<span className="req">*</span>
        {missing?.has("completion") && (
          <span className="form-label-error">{t("Choose how this Task is completed to publish.")}</span>
        )}
      </label>
      <CompletionCriteriaGate {...gateOf(props)}>
        <div className="radio-card-group">
          {options.map((o) => (
            <RadioCard
              key={o.key}
              selected={data.completion === o.key}
              onSelect={() => update({ completion: o.key })}
              title={o.title}
              desc={o.desc}
            />
          ))}
        </div>
      </CompletionCriteriaGate>
    </div>
  );
}

/* ─────────────────  Resource step components  ───────────────── */

/* Flat field stack, same assembly as {@link XapiDetailsStep} — Resource type is
   a mandatory field like Name/Description (label + subtext + control), not a
   titled Section. */
function ResourceBasicInfoStep({ touch, data, update, nameError, missing }: StepProps) {
  const t = useDsText();
  const isFileType = data.resourceType === "file";
  return (
    <div className="wizard-fields">
      <NameAndDescription data={data} update={update} nameError={nameError} touch={touch} />

      <TimeToCompleteField data={data} update={update} />

      <VisibilityField data={data} update={update} />

      <div className="form-group">
        <label className="form-label">
          {t("Resource Type")}<span className="req">*</span>
        </label>
        <div className="radio-card-group">
          <RadioCard
            selected={isFileType}
            onSelect={() => update({ resourceType: "file" })}
            title="File"
            desc="Upload a file (PDF, DOCX, PPTX, images, etc.). SkillCat hosts it and serves it to learners."
          />
          <RadioCard
            selected={!isFileType}
            onSelect={() => update({ resourceType: "link" })}
            title="Link"
            desc={t("Point at an external URL, or a SkillCat Deep Link to a page within the app.")}
          />
        </div>
        <p className="form-help">
          {t("Choose whether this Resource is a file learners open, or a link to an external site or somewhere within the app.")}
        </p>
      </div>

      {isFileType ? (
        <div className="form-group" onBlur={leave(() => touch?.("file"))}>
          <label className="form-label">
            {t("File")}<span className="req">*</span>
            {missing?.has("file") && (
              <span className="form-label-error">{t("Upload the English file to publish.")}</span>
            )}
          </label>
          <PackageField
            enFiles={data.fileEn}
            esFiles={data.fileEs}
            setEnFiles={(files) => update({ fileEn: files })}
            setEsFiles={(files) => update({ fileEs: files })}
            accept="PDF, DOCX, PPTX, images"
            error={missing?.has("file")}
            single
          />
        </div>
      ) : (
        <div className="form-group" onBlur={leave(() => touch?.("link"))}>
          <label className="form-label">
            {t("Link")}<span className="req">*</span>
            {missing?.has("link") && (
              <span className="form-label-error">{t("Enter a link to publish.")}</span>
            )}
          </label>
          <LangField
            en={data.url}
            es={data.urlEs}
            onChangeEn={(v) => update({ url: v })}
            onChangeEs={(v) => update({ urlEs: v })}
            placeholderEn="https://example.com/resource or skillcat://course/123"
            placeholderEs="https://ejemplo.com/recurso o skillcat://course/123"
            type="url"
            inputMode="url"
            error={missing?.has("link")}
          />
          <p className="form-help">
            {t("An external web address (including https://) or a SkillCat Deep Link to a Certification, Task, or app page. If no Spanish link is added, Spanish learners open the English link.")}
          </p>
        </div>
      )}

      <SubscriptionAccessField data={data} update={update} missing={missing} touch={touch} />
    </div>
  );
}

/* Flat field stack like {@link ResourceBasicInfoStep} — "Open In" and the
   rotation fields are peers, with no section headings or divider between them.
   The step heading carries the only description. */
function ResourceLaunchStep({ data, update }: StepProps) {
  const t = useDsText();
  if (data.resourceType === "file") {
    return (
      <div className="wizard-fields">
        <div className="form-group">
          <label className="form-label">{t("Open In")}</label>
          <div className="radio-card-group">
            <RadioCard
              selected={data.fileOpenIn === "in-app-viewer"}
              onSelect={() => update({ fileOpenIn: "in-app-viewer" })}
              title={t("In-App Viewer")}
              desc="Opens in the SkillCat app's built-in file viewer. Keeps learners in the app."
            />
            <RadioCard
              selected={data.fileOpenIn === "external-app"}
              onSelect={() => update({ fileOpenIn: "external-app" })}
              title={t("External Application")}
              desc="Hands the file to the device's default app for that file type (e.g. a PDF reader)."
            />
          </div>
          <p className="form-help">
            {t("Where the file opens when a learner starts the Task. In-App Viewer is the default. If a file type only supports one of these, only that option is shown.")}
          </p>
        </div>
      </div>
    );
  }

  const inApp = data.openIn === "in-app";
  return (
    <div className="wizard-fields">
      <div className="form-group">
        <label className="form-label">{t("Open In")}</label>
        <div className="radio-card-group">
          <RadioCard
            selected={data.openIn === "external"}
            onSelect={() => update({ openIn: "external" })}
            title={t("External Browser")}
            desc={t("Opens in the device's default browser, or a new tab on Web.")}
          />
          <RadioCard
            selected={inApp}
            onSelect={() => update({ openIn: "in-app" })}
            title={t("In-App Browser")}
            desc="Opens in a webview inside the SkillCat app. Keeps learners in the app and unlocks the orientation control below."
          />
        </div>
        <p className="form-help">
          {t("Where the link opens when a learner starts the Task. External Browser is the default. A SkillCat Deep Link always opens the respective page within the app.")}
        </p>
      </div>

      {inApp && (
        <OrientationField
          data={data}
          update={update}
          sub={t("Rotation settings only applicable for the In-App Browser. On iPad and tablets, orientation is never locked, and on Web the layout adapts to the window \u2014 these settings have no effect there.")}
        />
      )}
    </div>
  );
}


/* ─────────────────  Hands-On step components  ───────────────── */

function HandsOnBasicStep({ touch, data, update, nameError, missing }: StepProps) {
  return (
    <>
      <NameAndDescription data={data} update={update} nameError={nameError} touch={touch} />
      <TimeToCompleteField data={data} update={update} />
      <VisibilityField data={data} update={update} />
      <SubscriptionAccessField data={data} update={update} missing={missing} touch={touch} />
    </>
  );
}

function HandsOnReferenceStep({ data, update }: StepProps) {
  const t = useDsText();
  return (
    <>
      <div className="form-group">
        <label className="form-label">
          {t("Tools/Materials Required")}
          <LimitError max={DESCRIPTION_MAX} values={[data.hoToolsEn, data.hoToolsEs]} />
        </label>
        <RichTextField
          en={data.hoToolsEn}
          es={data.hoToolsEs}
          maxLength={DESCRIPTION_MAX}
          onChangeEn={(v) => update({ hoToolsEn: v })}
          onChangeEs={(v) => update({ hoToolsEs: v })}
          placeholderEn="List of tools or materials to use or involved in performing this activity"
          minRows={4}
        />
      </div>

      <div className="form-group">
        <label className="form-label">
          Instructions
          <LimitError max={DESCRIPTION_MAX} values={[data.hoInstrEn, data.hoInstrEs]} />
        </label>
        <RichTextField
          en={data.hoInstrEn}
          es={data.hoInstrEs}
          maxLength={DESCRIPTION_MAX}
          onChangeEn={(v) => update({ hoInstrEn: v })}
          onChangeEs={(v) => update({ hoInstrEs: v })}
          placeholderEn="Step by step instructions on how to perform the task"
          minRows={4}
        />
      </div>

      <div className="form-group">
        <label className="form-label">{t("Reference Files")}</label>
        <PackageField
          enFiles={data.hoFilesEn}
          esFiles={data.hoFilesEs}
          setEnFiles={(files) => update({ hoFilesEn: files })}
          setEsFiles={(files) => update({ hoFilesEs: files })}
          accept="PDF, images, video"
        />
        <p className="form-help">
          Files learners download before they start — separate uploads per
          language, multiple files allowed. If no Spanish file is added, Spanish
          learners get the English files.
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">
          {t("Reviewer's Checklist")}
          <LimitError max={DESCRIPTION_MAX} values={[data.hoReviewerChecklistEn, data.hoReviewerChecklistEs]} />
        </label>
        <RichTextField
          en={data.hoReviewerChecklistEn}
          es={data.hoReviewerChecklistEs}
          maxLength={DESCRIPTION_MAX}
          onChangeEn={(v) => update({ hoReviewerChecklistEn: v })}
          onChangeEs={(v) => update({ hoReviewerChecklistEs: v })}
          placeholderEn={t("A list of Criteria to be used to review this activity")}
          minRows={4}
        />
        <p className="form-help">
          Only the reviewer sees this while grading a submission — learners
          never see it.
        </p>
      </div>
    </>
  );
}

function HandsOnSubmissionStep({ data, update }: StepProps) {
  const t = useDsText();
  const types = data.hoMediaTypes;
  const setType = (k: keyof MediaTypes, v: boolean) =>
    update({ hoMediaTypes: { ...types, [k]: v } });
  /* No media allowed → the types are moot: the table greys out the way a
     Review Options row does when its dependency isn't met (switches read off,
     notes say why), and the at-least-one rule stops applying. The stored
     types are kept, so raising the count again restores them. */
  const noMedia = data.hoMediaMax === "0";
  const noneSelected = !noMedia && !types.images && !types.videos && !types.audio;

  /* The Quiz Review Options table (`.qsec--rev`, Figma 1213:1255): a header,
     then a row per media type with its name over a note and the switch right. */
  const mediaRows: { key: keyof MediaTypes; label: string; sub: string }[] = [
    { key: "images", label: "Images", sub: "Photos of the learner's work." },
    { key: "videos", label: "Videos", sub: "Video recordings of the learner's work." },
    { key: "audio", label: "Audio", sub: "Audio recordings, such as a spoken walkthrough." },
  ];

  return (
    <>
      <div className="form-group">
        <label className="form-label">{t("Character Limit for Supporting Text")}</label>
        <Stepper
          value={data.hoProjectDescLimit}
          min={0}
          ariaLabel="Character Limit for Supporting Text"
          onChange={(v) => {
            if (v === "" || /^\d+$/.test(v)) update({ hoProjectDescLimit: v });
          }}
        />
        <p className="form-help">
          {t("Set to 0 if the user should not be allowed to enter any text")}
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Media Files")}</label>
        <Stepper
          value={data.hoMediaMax}
          min={0}
          max={10}
          ariaLabel="Media Files"
          onChange={(v) => {
            if (v === "" || (/^\d+$/.test(v) && +v >= 0 && +v <= 10))
              update({ hoMediaMax: v });
          }}
        />
        <p className="form-help">
          Maximum 10. Set to 0 if the user should not be allowed to add any media
          files
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">
          {t("Media File Types Allowed")}
          {noneSelected && (
            <span className="form-label-error">{t("Select at least one media type.")}</span>
          )}
        </label>
        <div className={`qsec qsec--rev qsec--media${noneSelected ? " has-error" : ""}`}>
          <div className="qsec-hd">
            <span className="qsec-revtext">MEDIA TYPE</span>
            <span className="qsec-shown">ALLOWED?</span>
          </div>
          {mediaRows.map((row) => {
            const on = !noMedia && types[row.key];
            return (
              <div key={row.key} className={`qsec-row${noMedia ? " is-disabled" : ""}`}>
                <span className="qsec-revtext">
                  <span className="qsec-revname">{t(row.label)}</span>
                  <span className="qsec-revsub">
                    {noMedia ? "Requires at least 1 media file." : row.sub}
                  </span>
                </span>
                <span className="qsec-shown">
                  <button
                    type="button"
                    className={`toggle ${on ? "on" : ""}`}
                    aria-label={`Allow ${row.label}`}
                    aria-pressed={on}
                    disabled={noMedia}
                    onClick={() => !noMedia && setType(row.key, !types[row.key])}
                  >
                    <span className="toggle-knob" />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
        <p className="form-help">
          {noMedia
            ? t("Only for Tasks that allow media files \u2014 set Media Files above 0 to use this.")
            : t("Pick one or more. At least one type must be allowed.")}
        </p>
      </div>
    </>
  );
}

function HandsOnCompletionStep(props: StepProps) {
  const t = useDsText();
  const { touch, data, update } = props;
  const reviewerGrade = data.hoCompletion === "reviewer_grade";

  /* Maximum Attempts sits outside the lock: it doesn't decide what completes
     the Task, and a Quiz's own Maximum Attempts was never gated either. */
  return (
    <>
      <MaxAttemptsField
        data={data}
        update={update}
        help={t("How many times a learner can submit this Task. Admins can grant more later.")}
      />

      {/* Named and marked the same way the xAPI and Resource steps name theirs —
          one Completion Criteria field per Task type. No subtext: the two cards
          already say what each one means. */}
      <div className="form-group" onBlur={leave(() => touch?.("completion"))}>
        <label className="form-label">
          {t("Completion Criteria")}<span className="req">*</span>
        </label>
        <CompletionCriteriaGate {...gateOf(props)}>
          <div className="radio-card-group">
            <RadioCard
              selected={reviewerGrade}
              onSelect={() => update({ hoCompletion: "reviewer_grade" })}
              title={t("Passing Grade from Reviewer")}
              desc="Completes when the learner receives a score equal to or greater than the passing grade from the reviewer."
            />
            <RadioCard
              selected={!reviewerGrade}
              onSelect={() => update({ hoCompletion: "submission_made" })}
              title={t("Submission Made")}
              desc={t("The Task is completed as soon as the learner makes a submission. No review or scoring is required.")}
            />
          </div>
        </CompletionCriteriaGate>
      </div>

      {reviewerGrade && (
        <CompletionCriteriaGate {...gateOf(props)} banner={false}>
          <div className="form-group">
            <label className="form-label">{t("Passing Grade")}</label>
            <Stepper
              value={data.hoPassingGrade}
              min={1}
              max={HANDS_ON_MAX_SCORE}
              ariaLabel="Passing Grade"
              onChange={(v) => {
                if (v === "" || (/^\d+$/.test(v) && +v >= 1 && +v <= HANDS_ON_MAX_SCORE))
                  update({ hoPassingGrade: v });
              }}
            />
            <p className="form-help">{t("Maximum Grade:")} {HANDS_ON_MAX_SCORE}</p>
          </div>
        </CompletionCriteriaGate>
      )}
    </>
  );
}

/* Visible/Hidden itself moved to Task Details; this step keeps what's left of the
   old Visibility page — search/browse discoverability and Content Tags. */
function HandsOnDiscoveryStep({ data, update }: StepProps) {
  const t = useDsText();
  // A Task inside a paid Certification is never discoverable.
  const editing = useContext(EditingTaskContext);
  const paidCert = !!editing && inPaidCertification(editing);
  return (
    <>
      <div className="form-group">
        <label className="form-label">{t("Discoverable")}</label>
        <div className="radio-card-group">
          <RadioCard
            selected={data.discoverable && !paidCert}
            onSelect={() => !paidCert && update({ discoverable: true })}
            title="Yes"
            desc={t("Companies can add it to their own Certifications. Only for Tasks meant for B2B companies to assign.")}
            disabled={paidCert}
          />
          <RadioCard
            selected={!data.discoverable || paidCert}
            onSelect={() => update({ discoverable: false })}
            title="No"
            desc={t("Only reachable by opening a Certification that contains it.")}
          />
        </div>
        <p className="form-help">
          {paidCert
            ? t("This Task is in a paid Certification, so it can't be discoverable.")
            : t("Set this to Yes only for Hands-On Tasks we want B2B Companies to be able to assign to their employees.")}
        </p>
      </div>

      <ContentTagsSection data={data} update={update} />
    </>
  );
}

/* ─── Audience (identical to the Certification wizard's step 6) ───
 * Edits `contentTags` through three flat wizard fields. Audience is the
 * All / B2B-only switch, which is one `userType` tag or none; Trade and
 * Partnership take any number of values. */
const AUDIENCE_ALL = "All Users";
const AUDIENCE_B2B = "B2B Companies Only";
const AUDIENCE_OPTIONS = [AUDIENCE_ALL, AUDIENCE_B2B] as const;

/** "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function ContentTagsSection({ data, update }: StepProps) {
  const t = useDsText();
  // Product Config's saved B2B Management lists, live.
  const { trades, partnerships } = useB2BConfig();
  const linkedSkills = useContext(LinkedSkillsContext);
  const skillLocked = linkedSkills.length > 0;
  const valuesOf = (type: ContentTagType) =>
    data.contentTags.filter((t) => t.type === type).map((t) => t.value);

  /** Replace every tag of one type, keeping the ids of the values that stay. */
  function setValues(type: ContentTagType, values: string[]) {
    const kept = new Map(
      data.contentTags.filter((t) => t.type === type).map((t) => [t.value, t.id]),
    );
    update({
      contentTags: [
        ...data.contentTags.filter((t) => t.type !== type),
        ...values.map((value, i) => ({
          id: kept.get(value) ?? `ct-${type}-${Date.now()}-${i}`,
          type,
          value,
        })),
      ],
    });
  }

  /* The field shows the DERIVED audience (`audienceOf`, as the Tasks table
     reads it): any Trade or Partnership makes the Task B2B Companies Only, so
     while one is set the field reads B2B and is locked — clearing them frees
     it again. The stored tag value stays "B2B Only"; the label is the display
     name. */
  const lockedB2B = valuesOf("trade").length > 0 || valuesOf("partnership").length > 0;
  const audience = audienceOf(contentTagsToTags(data.contentTags)) as (typeof AUDIENCE_OPTIONS)[number];

  /* Linked to a Skill: all three fields sit under the shared Locked Field
     (1360:1883) — the Quiz Structure lock's format, no unlock action; the way
     out is removing the Task from the Skills. Archived Skills count: they
     still link the Task and can be unarchived. */
  const one = linkedSkills.length === 1;
  return (
    <div className="ct-skill-lock">
    <LockedField
      locked={skillLocked}
      sub={
        `This Task is linked to the ${one ? "Skill" : "Skills"} ${listNames(linkedSkills.map((s) => s.name))}. ` +
        "Skills can only link Tasks for All Users, so Audience, Trade and Partnership can't be changed. " +
        `To change them, remove this Task from ${one ? "that Skill" : "those Skills"} first.`
      }
    >
      <div className="form-group">
        <label className="form-label">{t("Audience")}</label>
        <SelectField
          className="select-field--full"
          value={audience}
          disabled={lockedB2B}
          options={AUDIENCE_OPTIONS}
          dsCase
          onChange={(v) =>
            setValues("userType", v === AUDIENCE_B2B ? [USER_TYPE_VALUES[0]] : [])
          }
        />
        <p className="form-help">
          {t("Choose \"B2B Companies Only\" to hide this Task from B2C users. \"All Users\" means no audience restriction. B2C is still excluded if you set a Trade or Partnership below.")}
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Trade")}</label>
        <MultiSelect
          options={trades}
          value={valuesOf("trade")}
          onChange={(v) => setValues("trade", v)}
          disabled={skillLocked}
          placeholder={t("Select Trades")}
          searchPlaceholder={t("Search Trades...")}
        />
        <p className="form-help">
          {t("Only companies tagged with a Trade you pick will see this Task. Picking more than one Trade widens the audience \u2014 a company needs to match just one. Leave blank so every company can see it.")}
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Partnership")}</label>
        <MultiSelect
          options={partnerships}
          value={valuesOf("partnership")}
          onChange={(v) => setValues("partnership", v)}
          disabled={skillLocked}
          placeholder={t("Select Partnerships")}
          searchPlaceholder={t("Search Partnerships...")}
        />
        <p className="form-help">
          {t("Only companies in a Partnership you pick will see this Task. Picking more than one widens the audience \u2014 a company needs to match just one. Leave blank so every company can see it, partnered or not.")}
        </p>
      </div>
    </LockedField>
    </div>
  );
}

/* ─────────────────  Quiz step components  ───────────────── */

function QuizBasicsStep({ touch, data, update, nameError, missing }: StepProps) {
  return (
    <>
      <NameField data={data} update={update} nameError={nameError} touch={touch} />

      <div className="form-group">
        <label className="form-label">
          Description
          <LimitError max={DESCRIPTION_MAX} values={[data.descEn, data.descEs]} />
        </label>
        <RichTextField
          en={data.descEn}
          es={data.descEs}
          onChangeEn={(v) => update({ descEn: v })}
          onChangeEs={(v) => update({ descEs: v })}
          placeholderEn="Description"
          placeholderEs="Descripción"
          minRows={2}
          maxLength={DESCRIPTION_MAX}
        />
      </div>

      <TimeToCompleteField data={data} update={update} />
      <VisibilityField data={data} update={update} />
      <SubscriptionAccessField data={data} update={update} missing={missing} touch={touch} />
    </>
  );
}

/* Section ids only have to be unique within one Quiz; the counter keeps two
   Sections seeded in the same tick from colliding on `Date.now()`. */
let sectionSeq = 0;
const blankSection = (): QuizSection => ({
  id: `sec${Date.now().toString(36)}${(sectionSeq++).toString(36)}`,
  name: "",
  nameEs: "",
  passingPct: "70",
  requiredToPass: false,
  staticQuestions: [],
  randomPools: [],
});

/** Sections only mean something in twos — one Section is just the Quiz. The
 *  table seeds this many and refuses to go below it. */
const MIN_SECTIONS = 2;

function QuizStructureStep({
  touch,
  data,
  update,
  locked,
  missing,
}: StepProps) {
  const t = useDsText();
  const sectioned = data.structure === "sectioned";

  const updateSection = (id: string, patch: Partial<QuizSection>) =>
    update({
      sections: data.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    });

  const addSection = () => update({ sections: [...data.sections, blankSection()] });

  /* Two is the floor. Removing still works below it (Figma list item 36,
     1570:3366): the card goes red and the label row says why, at once. */
  const belowFloor = data.sections.length < MIN_SECTIONS;
  // Re-ordering stays open on an existing Quiz (spec review 2026-10-09):
  // order doesn't re-score past attempts, so only add/remove go inert.
  const drag = useRowDrag(data.sections, (sections) => update({ sections }), ".qsec-row");

  const removeSection = (id: string) => {
    if (locked) return;
    update({ sections: data.sections.filter((s) => s.id !== id) });
  };

  return (
    <>
      {/* The structure itself is frozen once the Quiz exists: the shared Locked
          Field (1360:1883) under the label, with no Edit action — there is
          nothing to unlock. The Sections table below sits OUTSIDE the lock —
          names can still change — with its own structural controls disabled
          individually. The grading model and the Quiz pass mark moved to the
          Grading & Completion step. */}
      <div className="form-group">
        <label className="form-label">{t("Structure")}</label>
        <LockedField
          locked={!!locked}
          sub={t(
            "Adding or removing Sections, or switching between a single block and Sections, " +
            "can't be re-evaluated against past attempts, so the structure is fixed once a Quiz " +
            "is created. " +
            (sectioned ? "You can still rename and re-order Sections below. " : "") +
            "To change it, create a new Quiz Task instead."
          )}
        >
          <div className="radio-card-group">
            <RadioCard
              selected={!sectioned}
              onSelect={() => update({ structure: "single_block", gradingModel: "quiz_level" })}
              title={t("Single Block of Questions")}
              desc="One question list, one overall score. The default — best for mid-course assessments and simple final exams."
              disabled={locked}
            />
            <RadioCard
              selected={sectioned}
              onSelect={() =>
                update({
                  structure: "sectioned",
                  /* The table opens at the floor — one Section is not a
                     split, so an empty list would just be a chore. Sections
                     the admin already has are left alone. */
                  ...(data.sections.length === 0
                    ? { sections: Array.from({ length: MIN_SECTIONS }, blankSection) }
                    : {}),
                })
              }
              title={t("Two or More Sections")}
              desc={t("Each Section has its own questions and can be graded independently.")}
              disabled={locked}
            />
          </div>
        </LockedField>
      </div>

      {/* No completion gate here: pass marks live on Grading & Completion, so
          this table is names and order only. Its structural controls (add /
          remove) stay disabled on an existing Quiz via `locked`; the grips
          and names stay live. */}
        {sectioned && (
          <div className="form-group" onBlur={leave(() => { touch?.("sections"); touch?.("sectionName"); })}>
            <label className="form-label">
              {t("Sections")}<span className="req">*</span>
              {belowFloor ? (
                <span className="form-label-error">
                  {t("A sectioned Quiz needs at least")} {MIN_SECTIONS} Sections
                </span>
              ) : missing?.has(REQUIRED_FIELD_KEYS.sectionName) &&
              data.sections.some((sec) => !sec.name.trim()) ? (
                <span className="form-label-error">{t("Section Names cannot be left empty")}</span>
              ) : (
                <LimitError
                  max={NAME_MAX}
                  values={data.sections.flatMap((sec) => [sec.name, sec.nameEs])}
                />
              )}
            </label>
            {/* Figma 1097:1205 "Quiz Sections" — one boxed table: an
                ORDER / SECTION NAME (/ % TO PASS / MUST PASS) header, a row per
                Section, and an Add Section row closing the card. The two
                grading columns only exist under section-level grading; under
                quiz-level the Sections are display-only groupings. */}
            <div
              className={`qsec${
                belowFloor ||
                (missing?.has(REQUIRED_FIELD_KEYS.sectionName) && data.sections.some((sec) => !sec.name.trim()))
                  ? " has-error"
                  : ""
              }`}
            >
              <div className="qsec-hd">
                <span className="qsec-ord">
                  {/* The grip column keeps its 16px in the header, but with no
                      glyph — there is nothing to drag on a header row. */}
                  <span className="qsec-grip" aria-hidden />
                  <span className="qsec-num">ORDER</span>
                </span>
                <span className="qsec-name">SECTION NAME</span>
                <span className="qsec-x" aria-hidden />
              </div>

              {data.sections.map((sec, i) => {
                const { className: dragClass, ...rowDrag } = drag.rowProps(sec.id);
                return (
                <div className={`qsec-row${dragClass}`} key={sec.id} {...rowDrag}>
                  <span className="qsec-ord">
                    <span className="qsec-grip" {...drag.gripProps(sec.id)}>
                      <MoveIcon />
                    </span>
                    <span className="qsec-num">{i + 1}</span>
                  </span>
                  <div className="qsec-name">
                    <LangField
                      en={sec.name}
                      es={sec.nameEs}
                      onChangeEn={(v) => updateSection(sec.id, { name: v })}
                      onChangeEs={(v) => updateSection(sec.id, { nameEs: v })}
                      placeholderEn={t("Section Name\u2026")}
                      placeholderEs="Nombre de la Sección"
                      error={!!missing?.has(REQUIRED_FIELD_KEYS.sectionName) && !sec.name.trim()}
                      maxLength={NAME_MAX}
                    />
                  </div>
                  {/* Unavailable only on an existing Quiz (`locked` — the
                      step's lock card explains it). Below the two-Section
                      floor it still removes; the label row flags it. */}
                  <button
                    className="qsec-x"
                    aria-label={t("Remove Section")}
                    disabled={locked}
                    onClick={() => removeSection(sec.id)}
                  >
                    <RowCloseIcon />
                  </button>
                </div>
                );
              })}

              <div className="qsec-foot">
                <button className="qsec-add" onClick={addSection} disabled={locked}>
                  <PlusThinIcon />
                  {t("Add Section")}
                </button>
              </div>
            </div>
            <p className="form-help">
              {t("Drag to reorder. Each Section holds its own questions; what it takes to pass one is set on Grading & Completion.")}
            </p>
          </div>
        )}
    </>
  );
}

function QuizQuestionsStep({ data, update, host, missing }: StepProps & { host: QuestionHost }) {
  const t = useDsText();
  const sectioned = data.structure === "sectioned";
  /* Card-table error (Figma 1570:3366): a blocked publish with no questions,
     or a random set drawing more than its pool, flags the label row and
     outlines the card — never a field inside it. */
  const flagEmpty = !!missing?.has(REQUIRED_FIELD_KEYS.questions);
  const bare = (st: StaticQuestion[], po: RandomPool[]) => st.length === 0 && po.length === 0;
  const overDrawn = (pools: RandomPool[], statics: StaticQuestion[]) => poolProblem(pools, statics) !== null;

  /* A question appears once per Quiz: each editor's pickers leave out what
     the Quiz's OTHER question lists (other Sections) already use. */
  const groups = sectioned
    ? data.sections.map((sec) => ({ key: sec.id, st: sec.staticQuestions, po: sec.randomPools }))
    : [{ key: "block", st: data.blockStatic, po: data.blockPools }];
  const usedOutside = (key: string) =>
    groups
      .filter((g) => g.key !== key)
      .flatMap((g) => [...g.st.map((q) => q.id), ...g.po.flatMap((p) => p.questionIds)]);
  const emptyError = <span className="form-label-error">{t("Questions cannot be left empty")}</span>;

  const updateSection = (
    id: string,
    patch: { staticQuestions?: StaticQuestion[]; randomPools?: RandomPool[] },
  ) =>
    update({
      sections: data.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    });

  return (
    <>
      {sectioned ? (
        data.sections.length === 0 ? (
          <p className="form-help">
            {t("Add at least one Section in the Structure step to configure questions.")}
          </p>
        ) : (
          data.sections.map((s, i) => (
            <div key={s.id} className="form-group">
              <label className="form-label">
                {`Section ${i + 1}: ${s.name || "Untitled"}`}
                <span className="req">*</span>
                {flagEmpty && bare(s.staticQuestions, s.randomPools) ? (
                  emptyError
                ) : (
                  <OverDrawError pools={s.randomPools} statics={s.staticQuestions} />
                )}
              </label>
              <QuestionGroupEditor
                host={host}
                usedElsewhere={usedOutside(s.id)}
                flagged={
                  (flagEmpty && bare(s.staticQuestions, s.randomPools)) || overDrawn(s.randomPools, s.staticQuestions)
                }
                staticQuestions={s.staticQuestions}
                pools={s.randomPools}
                onChange={(patch) => updateSection(s.id, patch)}
              />
            </div>
          ))
        )
      ) : (
        <div className="form-group">
          <label className="form-label">
            {t("Questions")}<span className="req">*</span>
            {flagEmpty && bare(data.blockStatic, data.blockPools) ? (
              emptyError
            ) : (
              <OverDrawError pools={data.blockPools} statics={data.blockStatic} />
            )}
          </label>
          <QuestionGroupEditor
            host={host}
            usedElsewhere={usedOutside("block")}
            flagged={(flagEmpty && bare(data.blockStatic, data.blockPools)) || overDrawn(data.blockPools, data.blockStatic)}
            staticQuestions={data.blockStatic}
            pools={data.blockPools}
            shortcut
            onChange={(patch) =>
              update({
                ...(patch.staticQuestions ? { blockStatic: patch.staticQuestions } : {}),
                ...(patch.randomPools ? { blockPools: patch.randomPools } : {}),
              })
            }
          />
          <p className="form-help">
            The full list every learner draws from. Static questions appear for
            everyone; random pools draw a fresh set each attempt.
          </p>
        </div>
      )}

      {/* One field, not two: a sectioned Quiz has THREE mutually exclusive
          orders, so the old "Shuffled → now pick a scope" pair collapses into a
          single choice. A single-block Quiz has no Sections to shuffle within,
          so it keeps the plain two. `shuffleScope` only means anything while
          `questionOrder` is "shuffled"; picking a shuffle option here sets both
          at once. */}
      <div className="form-group">
        <label className="form-label">{t("Question Order")}</label>
        <div className="radio-card-group">
          <RadioCard
            selected={data.questionOrder === "fixed"}
            onSelect={() => update({ questionOrder: "fixed" })}
            title={t("Fixed Order")}
            desc="Questions appear in the order they were set in."
          />
          {sectioned ? (
            <>
              <RadioCard
                selected={data.questionOrder === "shuffled" && data.shuffleScope === "within_section"}
                onSelect={() =>
                  update({ questionOrder: "shuffled", shuffleScope: "within_section" })
                }
                title={t("Shuffle within Section")}
                desc={t("Questions within each Section are shuffled, but the Sections themselves appear in the configured order.")}
              />
              <RadioCard
                selected={data.questionOrder === "shuffled" && data.shuffleScope === "all"}
                onSelect={() => update({ questionOrder: "shuffled", shuffleScope: "all" })}
                title={t("Shuffle All")}
                desc={t("All questions across all Sections are shuffled together. Sections lose their visual grouping for the learner.")}
              />
            </>
          ) : (
            <RadioCard
              selected={data.questionOrder === "shuffled"}
              onSelect={() => update({ questionOrder: "shuffled" })}
              title="Shuffled"
              desc="Questions appear in a randomised order on each attempt. The same learner sees a different order on different attempts."
            />
          )}
        </div>
        <p className="form-help">
          {t("Random pool questions are already in an unpredictable order by nature \u2014 the system draws them afresh on each attempt, so learners see them differently even under Fixed Order. This setting mainly affects Static questions, and where Static and random pool questions sit relative to each other in the final list.")}
        </p>
      </div>
    </>
  );
}

/** One unified, ordered Questions table (Figma 750:1672): statics and random
 * pools interleave in a single list, each row carrying its ORDER slot(s) and a
 * per-question points value. New rows come from the Add Question menu
 * (752:2708): create a brand-new question, pick statics from the Bank, or
 * build a random set. */
/* A random set drawing more questions than its pool holds. The message sits in
   the field's label row (Figma 1369:1669), naming the first such pool; the
   card is outlined (1570:3366) and the offending Pick box goes red too. */
function OverDrawError({ pools, statics }: { pools: RandomPool[]; statics: StaticQuestion[] }) {
  const problem = poolProblem(pools, statics);
  return problem ? <span className="form-label-error">{problem}</span> : null;
}

function QuestionGroupEditor({
  host,
  usedElsewhere = [],
  staticQuestions,
  pools,
  onChange,
  shortcut = false,
  flagged = false,
}: {
  host: QuestionHost;
  /** Questions the Quiz's other lists already use — the pickers leave them out. */
  usedElsewhere?: string[];
  /** Draw the card-table error outline (1570:3366). */
  flagged?: boolean;
  staticQuestions: StaticQuestion[];
  pools: RandomPool[];
  onChange: (patch: {
    staticQuestions?: StaticQuestion[];
    randomPools?: RandomPool[];
  }) => void;
  /** Wire the global "Q" key to the Add Question menu — only one editor per
   * page may claim it, so sectioned quizzes leave it off. */
  shortcut?: boolean;
}) {
  const t = useDsText();
  // Which picker is open: adding statics, building a new random set, or
  // growing an existing pool via its ADD link.
  const [picker, setPicker] = useState<
    null | { mode: "static" } | { mode: "pool"; poolId?: string }
  >(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Create New Question's full-screen editor is open over the wizard.
  const [creating, setCreating] = useState(false);
  const addWrapRef = useRef<HTMLDivElement>(null);

  // Statics and pools live in separate arrays but render as one ordered list;
  // `seq` interleaves them. Items predating the field slot in array order.
  const items = [
    ...staticQuestions.map((q, i) => ({ kind: "q" as const, q, seq: q.seq ?? i })),
    ...pools.map((p, i) => ({
      kind: "pool" as const,
      p,
      seq: p.seq ?? staticQuestions.length + i,
    })),
  ].sort((a, b) => a.seq - b.seq);
  const nextSeq = items.reduce((m, it) => Math.max(m, it.seq + 1), 0);

  // Selected Bank questions arrive in selection order and are appended to the
  // Quiz in that order.
  const addStaticFromBank = (ids: string[]) =>
    onChange({
      staticQuestions: [
        ...staticQuestions,
        ...ids
          .map((id) => GRADED_BANK.find((q) => q.id === id))
          .filter((q): q is Question => !!q)
          .map((q, i) => ({
            id: q.id,
            text: q.text,
            type: q.type,
            weight: "1",
            seq: nextSeq + i,
          })),
      ],
    });
  /* A created question is filed in the Bank either way; it joins this Quiz as
     a static row only if it can — Quizzes take Active, graded questions alone
     (the pickers' own rule), and the editor writes Active. */
  const addCreatedQuestion = (q: Question) => {
    host.onQuestionCreated?.(q);
    if (q.status !== "Active" || !isGradedQuestion(q)) return;
    onChange({
      staticQuestions: [
        ...staticQuestions,
        { id: q.id, text: q.text, type: q.type, weight: "1", seq: nextSeq },
      ],
    });
  };
  const setWeight = (id: string, weight: string) =>
    onChange({
      staticQuestions: staticQuestions.map((q) => (q.id === id ? { ...q, weight } : q)),
    });
  const removeStatic = (id: string) =>
    onChange({ staticQuestions: staticQuestions.filter((q) => q.id !== id) });

  const savePool = (ids: string[], poolId?: string) => {
    if (poolId) {
      onChange({
        randomPools: pools.map((p) => (p.id === poolId ? { ...p, questionIds: ids } : p)),
      });
    } else {
      onChange({
        randomPools: [
          ...pools,
          {
            id: `p${Date.now()}`,
            name: `Random pool ${pools.length + 1}`,
            questionIds: ids,
            draw: String(Math.min(5, ids.length)),
            weight: "1",
            seq: nextSeq,
          },
        ],
      });
    }
  };
  const setDraw = (id: string, draw: string) =>
    onChange({ randomPools: pools.map((p) => (p.id === id ? { ...p, draw } : p)) });
  const setPoolWeight = (id: string, weight: string) =>
    onChange({ randomPools: pools.map((p) => (p.id === id ? { ...p, weight } : p)) });
  const removePool = (id: string) =>
    onChange({ randomPools: pools.filter((p) => p.id !== id) });
  const removePoolQuestion = (poolId: string, qid: string) =>
    onChange({
      randomPools: pools.map((p) =>
        p.id === poolId
          ? { ...p, questionIds: p.questionIds.filter((id) => id !== qid) }
          : p,
      ),
    });

  // Drag-to-reorder, pointer-based (HTML5 DnD is unreliable across
  // browsers/automation): pressing a handle starts a window-level pointer
  // drag; the row under the pointer is the drop slot, and releasing moves
  // the dragged item there, rewriting every item's seq to its list index.
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const keyOf = (it: (typeof items)[number]) =>
    it.kind === "q" ? `q:${it.q.id}` : `p:${it.p.id}`;
  const rowUnder = (y: number) => {
    let target: string | null = null;
    rowRefs.current.forEach((el, k) => {
      const r = el.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) target = k;
    });
    return target;
  };
  const reorder = (fromKey: string, toKey: string) => {
    if (fromKey === toKey) return;
    const next = [...items];
    const from = next.findIndex((it) => keyOf(it) === fromKey);
    const to = next.findIndex((it) => keyOf(it) === toKey);
    if (from < 0 || to < 0) return;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const seqOf = new Map(next.map((it, i) => [keyOf(it), i]));
    onChange({
      staticQuestions: staticQuestions.map((q) => ({ ...q, seq: seqOf.get(`q:${q.id}`) })),
      randomPools: pools.map((p) => ({ ...p, seq: seqOf.get(`p:${p.id}`) })),
    });
  };
  const startDrag = (key: string) => (e: React.PointerEvent) => {
    e.preventDefault();
    setDrag(key);
    setOver(key);
    const onMove = (ev: PointerEvent) => setOver(rowUnder(ev.clientY));
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const target = rowUnder(ev.clientY);
      if (target) reorder(key, target);
      setDrag(null);
      setOver(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const rowRef = (key: string) => (el: HTMLDivElement | null) => {
    if (el) rowRefs.current.set(key, el);
    else rowRefs.current.delete(key);
  };
  const rowDragClass = (key: string) =>
    `${drag === key ? " dragging" : ""}${drag && over === key && drag !== key ? " drag-over" : ""}`;

  const openCreate = () => {
    setMenuOpen(false);
    setCreating(true);
  };
  const openBank = () => {
    setMenuOpen(false);
    setPicker({ mode: "static" });
  };
  const openRandomSet = () => {
    setMenuOpen(false);
    setPicker({ mode: "pool" });
  };

  useCreateShortcut(
    () => setMenuOpen(true),
    shortcut && !menuOpen && !picker && !creating,
    "q",
  );

  // While the menu is open: C / Q / R fire its rows, Escape and outside clicks
  // dismiss. Escape is captured so it can't also cancel the wizard.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // A leave guard or the Free Trial confirm over the wizard owns the keys.
      if (modalOpen()) return;
      const k = e.key.toLowerCase();
      if (k === "escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
      } else if (k === "c") {
        e.preventDefault();
        openCreate();
      } else if (k === "q") {
        e.preventDefault();
        openBank();
      } else if (k === "r") {
        e.preventDefault();
        openRandomSet();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (addWrapRef.current && !addWrapRef.current.contains(e.target as Node))
        setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", onDown);
    };
  }, [menuOpen]);

  // ORDER slots: a static takes one, a pool takes `draw` (its questions land
  // in those positions each attempt) — so a pool drawing 2 at position 3
  // reads "3-4" and the next row picks up at 5.
  let slot = 1;

  return (
    <div className={`qz${drag ? " qz-dragging" : ""}${flagged ? " has-error" : ""}`}>
      <div className="qz-hd">
        <span className="qz-ord-col">
          <span className="qz-drag qz-drag--ghost" aria-hidden="true">
            <MoveIcon />
          </span>
          <span className="qz-ord">ORDER</span>
        </span>
        <span className="qz-hd-q">QUESTION</span>
        <span className="qz-hd-points">
          POINTS
          <span
            className="form-help-info qz-points-info"
            tabIndex={0}
            role="note"
            aria-label="Each question is worth the points shown; every question a pool draws is worth the pool's points."
            data-tip="Each question is worth the points shown; every question a pool draws is worth the pool's points."
          >
            <InfoTipIcon />
          </span>
        </span>
      </div>

      {items.length === 0 && (
        <div className="qz-empty">
          {t("No Questions Added Yet")}
        </div>
      )}

      {items.map((item) => {
        if (item.kind === "q") {
          const q = item.q;
          const key = `q:${q.id}`;
          const label = String(slot);
          slot += 1;
          return (
            <div key={q.id} ref={rowRef(key)} className={`qz-row${rowDragClass(key)}`}>
              <span className="qz-ord-col">
                <button
                  className="qz-drag"
                  aria-label="Drag to reorder"
                  onPointerDown={startDrag(key)}
                >
                  <MoveIcon />
                </button>
                <span className="qz-ord">{t(label)}</span>
              </span>
              <div className="qz-q">
                <div className="qz-q-title">{q.text}</div>
                <div className="qz-q-type">{q.type}</div>
              </div>
              <span className="qz-pt">
                <input
                  className={`qz-pt-input${parseFloat(q.weight) > 0 ? "" : " has-error"}`}
                  value={q.weight}
                  aria-label="Points"
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) setWeight(q.id, v);
                  }}
                />
                <span className="qz-pt-suffix">PT</span>
              </span>
              <button
                className="qz-x"
                aria-label="Remove question"
                onClick={() => removeStatic(q.id)}
              >
                <RowCloseIcon />
              </button>
            </div>
          );
        }

        const p = item.p;
        const key = `p:${p.id}`;
        const drawNum = parseInt(p.draw, 10) || 0;
        const size = p.questionIds.length;
        const span = Math.max(1, drawNum);
        const label = span === 1 ? String(slot) : `${slot}-${slot + span - 1}`;
        slot += span;
        const members = p.questionIds
          .map((id) => GRADED_BANK.find((q) => q.id === id))
          .filter((q): q is Question => !!q);
        return (
          <div
            key={p.id}
            ref={rowRef(key)}
            className={`qz-row qz-row--pool${rowDragClass(key)}`}
          >
            <div className="qz-pool-main">
              <span className="qz-ord-col">
                <button
                  className="qz-drag"
                  aria-label="Drag to reorder"
                  onPointerDown={startDrag(key)}
                >
                  <MoveIcon />
                </button>
                <span className="qz-ord">{t(label)}</span>
              </span>
              <div className="qz-pool-line">
                <span>Pick</span>
                <input
                  className={`qz-pt-input${drawNum > size || drawNum < 1 ? " has-error" : ""}`}
                  value={p.draw}
                  aria-label="Questions drawn per attempt"
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "" || /^\d+$/.test(v)) setDraw(p.id, v);
                  }}
                />
                <span>{t("Questions Randomly from")} {size}</span>
                <button
                  className="qz-pool-add"
                  onClick={() => setPicker({ mode: "pool", poolId: p.id })}
                >
                  Add/Remove
                </button>
              </div>
              <span className="qz-pt">
                <input
                  className={`qz-pt-input${parseFloat(p.weight) > 0 ? "" : " has-error"}`}
                  value={p.weight}
                  aria-label="Points per drawn question"
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) setPoolWeight(p.id, v);
                  }}
                />
                <span className="qz-pt-suffix">PT</span>
              </span>
              <button
                className="qz-x"
                aria-label="Remove random set"
                onClick={() => removePool(p.id)}
              >
                <RowCloseIcon />
              </button>
            </div>
            {members.length > 0 && (
              <div className="qz-pool-list">
                {members.map((q) => (
                  <div key={q.id} className="qz-pool-q">
                    <div className="qz-q">
                      <div className="qz-q-title">{q.text}</div>
                      <div className="qz-q-type">{q.type}</div>
                    </div>
                    <button
                      className="qz-x"
                      aria-label="Remove question from the random set"
                      onClick={() => removePoolQuestion(p.id, q.id)}
                    >
                      <RowCloseIcon />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {/* Figma 1206:1134 — the add affordance is the table's LAST ROW now, a
          plus + orange label on the rows' own gutter, not a filled CTA below
          the card. The node draws no keycap on it; the "Q" shortcut still
          opens the menu, and the menu's own rows keep their C/Q/R caps. */}
      <div className="qz-addrow" ref={addWrapRef}>
        <button
          className="qz-addrow-btn"
          onClick={() => setMenuOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
        >
          <TreeAddIcon />
          {t("Add Questions")}
        </button>
        {menuOpen && (
          <div className="u-menu qz-menu" role="menu">
            <button className="u-menu-item qz-menu-item" role="menuitem" onClick={openCreate}>
              <span className="qz-menu-label">{t("Create New Question")}</span>
              <span className="cta-kbd">C</span>
            </button>
            <button className="u-menu-item qz-menu-item" role="menuitem" onClick={openBank}>
              <span className="qz-menu-label">{t("Add from Question Bank")}</span>
              <span className="cta-kbd">Q</span>
            </button>
            <button className="u-menu-item qz-menu-item" role="menuitem" onClick={openRandomSet}>
              <span className="qz-menu-label">{t("Add Random Set")}</span>
              <span className="cta-kbd">R</span>
            </button>
          </div>
        )}
      </div>

      {/* Portalled to <body>: the wizard's step container is transformed, which
          would otherwise turn the overlay's position:fixed into a local box. */}
      {picker && createPortal(
        <SelectQuestionsModal
          mode={picker.mode}
          editingPool={picker.mode === "pool" && !!picker.poolId}
          lockedFlag="Added to Quiz"
          excludeIds={[
            ...usedElsewhere,
            ...staticQuestions.map((q) => q.id),
            // Every other pool's members — and, adding statics or a new pool,
            // this list's pools too.
            ...pools
              .filter((p) => !(picker.mode === "pool" && p.id === picker.poolId))
              .flatMap((p) => p.questionIds),
          ]}
          value={
            picker.mode === "pool" && picker.poolId
              ? pools.find((p) => p.id === picker.poolId)?.questionIds ?? []
              : []
          }
          onConfirm={(ids) => {
            if (picker.mode === "static") addStaticFromBank(ids);
            else savePool(ids, picker.poolId);
            setPicker(null);
          }}
          onCancel={() => setPicker(null)}
        />,
        document.body,
      )}

      {/* Create New Question (Figma 752:2708): the full Question editor,
          portalled over the Task wizard (`.qz-qwiz`) so the wizard — and
          everything filled in so far — stays mounted underneath. Its crumbs
          are the trail to here; the outer ones close it first, then leave
          the Task wizard through its own guard. */}
      {creating && createPortal(
        <div className="qz-qwiz">
          <NewQuestionWizard
            onCreate={addCreatedQuestion}
            onClose={() => setCreating(false)}
            crumbs={[
              ...host.outerCrumbs.map((c) => ({
                label: c.label,
                onClick: () => {
                  setCreating(false);
                  c.onClick();
                },
              })),
              { label: host.wizardLabel, onClick: () => setCreating(false) },
            ]}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}

function QuizCompletionStep(props: StepProps) {
  const t = useDsText();
  const { touch, data, update, locked, missing } = props;
  const sectioned = data.structure === "sectioned";
  const sectionLevel = data.gradingModel === "section_level";

  const setPct = (v: string, apply: (pct: string) => void) => {
    if (v === "" || (/^\d{0,3}$/.test(v) && +v <= 100)) apply(v);
  };

  /* The lock banner sits under Completion Criteria; the pass marks below take
     the same lock without a banner of their own. Grading Model stays outside
     it — it has its own, permanent lock while editing. */
  return (
    <>
      {/* Named and marked like every other Task type's completion field. No
          subtext: the cards already say what each one means, and the pass mark
          they refer to is now the field two below. */}
      <div className="form-group" onBlur={leave(() => touch?.("completion"))}>
        <label className="form-label">
          {t("Completion Criteria")}<span className="req">*</span>
        </label>
        <CompletionCriteriaGate {...gateOf(props)}>
          {/* No Completion Tracking leads, the way it does on every other Task
              type's Completion Criteria (and the way spec 4.3.4.3 tables it) —
              the Quiz was the only one starting with its graded option. */}
          <div className="radio-card-group">
            <RadioCard
              selected={data.quizCompletion === "none"}
              onSelect={() => update({ quizCompletion: "none" })}
              title={t("No Completion Tracking")}
              desc={t("The Quiz is never marked complete \u2014 useful for practice or ungraded checks.")}
            />
            <RadioCard
              selected={data.quizCompletion === "passing_grade"}
              onSelect={() => update({ quizCompletion: "passing_grade" })}
              title={t("Passing Grade")}
              desc={
                sectionLevel
                  ? "Completes when the learner has Section completion for every Section in the Quiz."
                  : "Completes when the learner reaches the Quiz passing grade in a single attempt."
              }
            />
          </div>
        </CompletionCriteriaGate>
      </div>

      {/* Moved here from the Structure step 2026-09-17. It stays frozen while
          editing — switching quiz-level ↔ section-level re-scores every past
          attempt — but it is one field among three here, so it takes the
          ordinary disabled treatment with a line saying why, rather than the
          full-step lock card the Structure step draws. */}
      <div className="form-group">
        <label className="form-label">
          {t("Grading Model")}<span className="req">*</span>
        </label>
        <div className="radio-card-group">
          <RadioCard
            selected={!sectionLevel}
            onSelect={() => update({ gradingModel: "quiz_level" })}
            title="Quiz-level"
            desc={t("One overall passing threshold for the whole Quiz.")}
            disabled={locked}
          />
          <RadioCard
            selected={sectionLevel}
            onSelect={() => update({ gradingModel: "section_level" })}
            disabled={locked || !sectioned}
            title="Section-level"
            desc={
              sectioned
                ? "Each Section has its own passing grade and is completed independently."
                : "Split the Quiz into Sections on the Structure step to enable section-level grading."
            }
          />
        </div>
        {locked && (
          <p className="form-help">
            {t("The grading model can't be changed after a Quiz is created \u2014 past attempts can't be re-scored under a different model.")}
          </p>
        )}
      </div>

      {/* Figma 1211:1139 — the Sections' own pass marks, split out of the
          Structure step's table (1097:1205, now names and order only) so that
          everything about grading sits on this one step. Same `.qsec` card;
          the node widens the column gap to 40px and the name is read-only text
          rather than the editable LangField. Both pass-mark fields take the
          criteria lock, with the banner already up under Completion Criteria. */}
      <CompletionCriteriaGate {...gateOf(props)} banner={false}>
      {sectionLevel && (
        <div className="form-group" onBlur={leave(() => touch?.("passingPct"))}>
          <label className="form-label">
            {t("Section Pass Marks")}<span className="req">*</span>
            {missing?.has(REQUIRED_FIELD_KEYS.passingPct) &&
              data.sections.some((sec) => !sec.passingPct.trim()) && (
                <span className="form-label-error">{t("Section Pass Marks cannot be left empty")}</span>
              )}
          </label>
          <div
            className={`qsec qsec--pass${
              missing?.has(REQUIRED_FIELD_KEYS.passingPct) &&
              data.sections.some((sec) => !sec.passingPct.trim())
                ? " has-error"
                : ""
            }`}
          >
            <div className="qsec-hd">
              <span className="qsec-name">SECTION</span>
              <span className="qsec-pct">% TO PASS</span>
              <span className="qsec-must">
                MUST PASS
                <span
                  className="qed-tbl-info"
                  /* Spec 4.3.2.1 — the rule is about the whole ATTEMPT, not
                     just this Section: failing a Must Pass Section nullifies
                     every other Section pass in that attempt. The old copy
                     ("has to pass this Section to complete the Quiz") described
                     a different, weaker rule. */
                  title={t("If the learner fails a Section marked Must Pass, no Section completion is recorded from that attempt — not even for the Sections they passed.")}
                >
                  <InfoIcon14 />
                </span>
              </span>
            </div>

            {data.sections.map((sec, i) => {
              const name = sec.name.trim() || `Section ${i + 1}`;
              return (
                <div className="qsec-row" key={sec.id}>
                  <span className="qsec-secname">{name}</span>
                  <span className="qsec-pct">
                    <input
                      className={`qsec-pct-input no-spinner${
                        missing?.has(REQUIRED_FIELD_KEYS.passingPct) && !sec.passingPct.trim()
                          ? " has-error"
                          : ""
                      }`}
                      inputMode="numeric"
                      aria-label={`${name} passing percentage`}
                      value={sec.passingPct}
                      onChange={(e) =>
                        setPct(e.target.value, (pct) =>
                          update({
                            sections: data.sections.map((x) =>
                              x.id === sec.id ? { ...x, passingPct: pct } : x,
                            ),
                          }),
                        )
                      }
                    />
                    <span className="qsec-pct-sign">%</span>
                  </span>
                  <span className="qsec-must">
                    {/* Which Sections are required-to-pass is structural — past
                        attempts can't be re-evaluated against a new rule — so it
                        keeps the same lock the Structure step's controls take. */}
                    <button
                      type="button"
                      className={`toggle ${sec.requiredToPass ? "on" : ""}`}
                      aria-label={`${name} must be passed`}
                      aria-pressed={sec.requiredToPass}
                      disabled={locked}
                      onClick={() =>
                        !locked &&
                        update({
                          sections: data.sections.map((x) =>
                            x.id === sec.id ? { ...x, requiredToPass: !x.requiredToPass } : x,
                          ),
                        })
                      }
                    >
                      <span className="toggle-knob" />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
          <p className="form-help">
            {t("Sections are named and ordered on the Structure step. Enter a percentage from 0-100.")}
          </p>
        </div>
      )}

      {!sectionLevel && (
        <div className="form-group" onBlur={leave(() => touch?.("passingPct"))}>
          <label className="form-label">
            {t("Quiz Passing Percentage")}<span className="req">*</span>
            {missing?.has(REQUIRED_FIELD_KEYS.passingPct) && (
              <span className="form-label-error">{t("Quiz Passing Percentage cannot be left empty")}</span>
            )}
          </label>
          {/* No "% to pass" beside the box — the label names the unit and the
              subtext gives the range. */}
          <input
            className={`form-input no-spinner small${
              missing?.has(REQUIRED_FIELD_KEYS.passingPct) ? " has-error" : ""
            }`}
            inputMode="numeric"
            value={data.quizPassingPct}
            onChange={(e) => setPct(e.target.value, (pct) => update({ quizPassingPct: pct }))}
          />
          <p className="form-help">{t("Enter a percentage from 0-100.")}</p>
        </div>
      )}
      </CompletionCriteriaGate>
    </>
  );
}

function QuizAttemptsStep({ touch, data, update, missing }: StepProps) {
  const t = useDsText();
  return (
    <>
      {/* How many attempts a learner gets and the gap between them. The clock
          on a SINGLE attempt is a different question, and lives on Integrity &
          Resources with the other rules about how an attempt is taken. */}
      <MaxAttemptsField
        data={data}
        update={update}
        help={t("How many times a learner can attempt this Quiz. Quiz-level. Admins can grant more later.")}
      />

      <div className="form-group">
        <label className="form-label">{t("Cooldown Between Attempts")}</label>
        <div className="radio-card-group">
          <RadioCard
            selected={data.cooldownMode === "none"}
            onSelect={() => update({ cooldownMode: "none" })}
            title="No cooldown"
            desc="Learners can start the next attempt immediately."
          />
          <RadioCard
            selected={data.cooldownMode === "uniform"}
            onSelect={() => update({ cooldownMode: "uniform" })}
            title="Same cooldown between all attempts"
          />
          <RadioCard
            selected={data.cooldownMode === "variable"}
            onSelect={() => update({ cooldownMode: "variable" })}
            title="Different cooldown between specific attempts"
            desc="Set a custom gap before specific attempts; unset pairs fall back to the uniform cooldown."
          />
        </div>

        <p className="form-help">
          Optional wait before a learner can start the next attempt. Begins when
          an attempt is submitted, or when the timer runs out — whichever is
          first.
        </p>
      </div>

      {/* Whichever cooldown was chosen is CONFIGURED in its own labelled field,
          the same way Time Limit and its minutes are two fields — the value
          used to hang off the radio group as an unlabelled input. */}
      {/* The uniform value is also Variable mode's fallback: every pair left
          unset waits this long. */}
      {data.cooldownMode !== "none" && (
        <div className="form-group" onBlur={leave(() => touch?.("cooldown"))}>
          <label className="form-label">
            {t("Set Cooldown in Minutes")}<span className="req">*</span>
            {missing?.has(REQUIRED_FIELD_KEYS.cooldown) && (
              <span className="form-label-error">{t("Cooldown in Minutes cannot be left empty")}</span>
            )}
          </label>
          <Stepper
            value={data.cooldownMinutes}
            min={0}
            ariaLabel="Set Cooldown in Minutes"
            hasError={missing?.has(REQUIRED_FIELD_KEYS.cooldown)}
            onChange={(v) => {
              if (v === "" || /^\d+$/.test(v)) update({ cooldownMinutes: v });
            }}
          />
          <p className="form-help">
            {data.cooldownMode === "variable"
              ? "How long a learner waits between any two attempts without their own pair below."
              : "How long a learner waits before every next attempt."}
          </p>
        </div>
      )}

      {data.cooldownMode === "variable" && (
        <div className="form-group" onBlur={leave(() => touch?.("cooldownPairs"))}>
          <label className="form-label">
            {t("Cooldown Before Specific Attempts")}
            {missing?.has(REQUIRED_FIELD_KEYS.cooldownPairs) && (
              <span className="form-label-error">
                {data.variableCooldowns.some((c) => !c.minutes.trim())
                  ? t("Every cooldown pair needs its minutes")
                  : t("Cooldown pairs can't go past Maximum Attempts")}
              </span>
            )}
          </label>
          <VariableCooldownEditor data={data} update={update} missing={missing} />
          <p className="form-help">
            Set a gap before the attempts that need one; any attempt you leave
            unset falls back to the uniform cooldown.
          </p>
        </div>
      )}


      <AutoUnlockField data={data} update={update} missing={missing} touch={touch} />
    </>
  );
}

function VariableCooldownEditor({ data, update, missing }: StepProps) {
  const t = useDsText();
  // Read in attempt order, whatever order the pairs were added in.
  const rows = [...data.variableCooldowns].sort((a, b) => a.fromAttempt - b.fromAttempt);
  /* The pairs there are to set: "1 and 2" up to the last two attempts, or —
     with no limit — as far as a few past the highest pair already set. */
  const max =
    data.maxAttemptsMode === "limited" ? parseInt(data.maxAttempts, 10) || 0 : Infinity;
  const ceiling = Number.isFinite(max) ? max - 1 : Math.max(9, ...rows.map((r) => r.fromAttempt + 1));
  const allFrom = Array.from({ length: Math.max(0, ceiling) }, (_, i) => i + 1);
  const pairLabel = (from: number) => `${from} and ${from + 1}`;
  const freeFor = (id: string | null) =>
    allFrom.filter((n) => !rows.some((r) => r.id !== id && r.fromAttempt === n));
  const flagged = !!missing?.has(REQUIRED_FIELD_KEYS.cooldownPairs);

  // Add takes the first pair nobody has set — any gap, not just the end.
  const add = () => {
    const next = freeFor(null)[0];
    if (next === undefined) return;
    update({
      variableCooldowns: [...rows, { id: `vc${Date.now()}`, fromAttempt: next, minutes: "" }],
    });
  };
  const set = (id: string, minutes: string) =>
    update({ variableCooldowns: rows.map((r) => (r.id === id ? { ...r, minutes } : r)) });
  const setFrom = (id: string, fromAttempt: number) =>
    update({ variableCooldowns: rows.map((r) => (r.id === id ? { ...r, fromAttempt } : r)) });
  const remove = (id: string) =>
    update({ variableCooldowns: rows.filter((r) => r.id !== id) });

  /* The Section Pass Marks table's component (Figma 1211:1139) again: the same
     `.qsec` card, header, hairlines and Add row — one pair per row, the gap it
     applies to on the left and the value on the right. Replaces a `.price-rows`
     list that was borrowed from the paywall and looked nothing like the other
     tables on this wizard. */
  return (
    <div className={`qsec qsec--cool${flagged ? " has-error" : ""}`}>
      <div className="qsec-hd">
        <span className="qsec-secname">BETWEEN ATTEMPTS</span>
        <span className="qsec-mins">COOLDOWN</span>
        <span className="qsec-x" aria-hidden />
      </div>

      {rows.length === 0 && (
        <div className="qsec-row">
          <span className="qsec-empty">
            {t("No Cooldown Pairs Added Yet")}
          </span>
        </div>
      )}

      {rows.map((r) => (
        <div className="qsec-row" key={r.id}>
          <span className="qsec-secname">
            {/* Any pair not already set — so a gap left earlier can be filled. */}
            <SelectField
              value={pairLabel(r.fromAttempt)}
              options={[...new Set([r.fromAttempt, ...freeFor(r.id)])].sort((a, b) => a - b).map(pairLabel)}
              onChange={(v) => setFrom(r.id, parseInt(v, 10))}
            />
          </span>
          <span className="qsec-mins">
            <input
              className={`qsec-pct-input no-spinner${
                flagged && (!r.minutes.trim() || r.fromAttempt + 1 > max) ? " has-error" : ""
              }`}
              inputMode="numeric"
              aria-label={`Cooldown between attempts ${r.fromAttempt} and ${r.fromAttempt + 1}`}
              value={r.minutes}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "" || /^\d+$/.test(v)) set(r.id, v);
              }}
            />
            <span className="qsec-pct-sign">min</span>
          </span>
          <button
            className="qsec-x"
            aria-label={`Remove the cooldown between attempts ${r.fromAttempt} and ${r.fromAttempt + 1}`}
            onClick={() => remove(r.id)}
          >
            <RowCloseIcon />
          </button>
        </div>
      ))}

      <div className="qsec-foot">
        <button className="qsec-add" onClick={add} disabled={freeFor(null).length === 0}>
          <PlusThinIcon />
          {t("Add Cooldown Pair")}
        </button>
      </div>
    </div>
  );
}

/* Auto-Unlock lives on Integrity & Resources, under Maximum Attempts: both
   fields answer "how many attempts does a learner get", one as a floor and one
   as something earned. The flag is a seg-control, and its two dependants are
   sibling fields rather than a nested sub-group — the same shape the paywall
   uses. Trigger Tasks are picked with the shared MultiSelect, exactly as a
   Mastery Skill picks its linked Skills: a Task name is the whole decision
   here, so a table picker was more chrome than the choice needs. */
function AutoUnlockField({ touch, data, update, missing }: StepProps) {
  const t = useDsText();
  /* Nothing to unlock when a learner already has every attempt they want, so
     the whole field goes inert under Unlimited. The stored `autoAttempts` is
     left alone rather than forced off — switching back to a limit restores
     whatever the admin had configured. */
  const noLimit = data.maxAttemptsMode === "unlimited";
  const on = data.autoAttempts && !noLimit;

  /* What can trigger an unlock: the live library (Tasks created this session
     included), less this Quiz itself, hidden Tasks, and other tenants' Tasks —
     a SkillCat Quiz unlocks on SkillCat Tasks. */
  const self = useContext(EditingTaskContext);
  const owner = self?.createdBy ?? "SkillCat";
  const library = useLiveTasks();
  const eligible = useMemo(
    () =>
      library.filter(
        (t) => t.id !== self?.id && !t.hidden && t.createdBy === owner && !t.noCompletionTracking,
      ),
    [library, self, owner],
  );
  // MultiSelect speaks names; the trigger list stores {id, name} pairs. Task
  // names are unique in the catalogue, so the round-trip is lossless.
  const byName = useMemo(() => new Map(eligible.map((t) => [t.name, t.id])), [eligible]);

  return (
    <>
      <div className="form-group">
        <label className="form-label">{t("Auto-Unlock Additional Attempts")}</label>
        <div className={`seg-control${noLimit ? " is-disabled" : ""}`}>
          <button
            type="button"
            className={`seg-btn${!on ? " active" : ""}`}
            aria-pressed={!on}
            disabled={noLimit}
            onClick={() => update({ autoAttempts: false })}
          >
            {t("No: Don't Unlock Extra Attempts")}
          </button>
          <button
            type="button"
            className={`seg-btn${on ? " active accent" : ""}`}
            aria-pressed={on}
            disabled={noLimit}
            onClick={() => update({ autoAttempts: true })}
          >
            {t("Yes: Unlock on Task Completion")}
          </button>
        </div>
        <p className="form-help">
          {noLimit
            ? t("Only for Quizzes with a limited number of attempts \u2014 set Maximum Attempts to a number to use this.")
            : t("Automatically grant extra attempts once the learner completes specific Tasks. All trigger Tasks must complete to unlock; the extras stack with remaining and manually granted attempts.")}
        </p>
      </div>

      {on && (
        <div className="form-group" onBlur={leave(() => touch?.("autoAttempts"))}>
          <label className="form-label">
            {t("Attempts to Unlock")}<span className="req">*</span>
            {missing?.has(REQUIRED_FIELD_KEYS.autoAttempts) && (
              <span className="form-label-error">
                {data.autoAttemptsCount.trim() ? t("Unlock at least 1 attempt") : t("Attempts to Unlock cannot be left empty")}
              </span>
            )}
          </label>
          <Stepper
            value={data.autoAttemptsCount}
            min={1}
            ariaLabel="Attempts to Unlock"
            hasError={missing?.has(REQUIRED_FIELD_KEYS.autoAttempts)}
            onChange={(v) => {
              if (v === "" || /^\d+$/.test(v)) update({ autoAttemptsCount: v });
            }}
          />
          <p className="form-help">{t("How many extra attempts the trigger Tasks grant.")}</p>
        </div>
      )}

      {on && (
        <div className="form-group" onBlur={leave(() => touch?.("autoTriggers"))}>
          <label className="form-label">
            {t("Unlock After Completing All Of")}<span className="req">*</span>
            {missing?.has(REQUIRED_FIELD_KEYS.autoTriggers) && (
              <span className="form-label-error">{t("Pick at least one Task to unlock on")}</span>
            )}
          </label>
          <MultiSelect
            options={eligible.map((t) => t.name)}
            value={data.autoAttemptTriggers.map((t) => t.name)}
            onChange={(names) =>
              update({
                autoAttemptTriggers: names
                  .map((n) => ({ id: byName.get(n) ?? "", name: n }))
                  .filter((t) => t.id),
              })
            }
            placeholder={t("Select Tasks")}
            searchPlaceholder={t("Search Tasks...")}
          />
          <p className="form-help">
            {t("The learner must complete every selected Task before the extra attempts are granted. Only Tasks with completion tracking appear here \u2014 Tasks set to No Completion Tracking are never completed.")}
          </p>
        </div>
      )}
    </>
  );
}

function QuizIntegrityStep({ touch, data, update, missing }: StepProps) {
  const t = useDsText();
  return (
    <>
      {/* A seg-control rather than a toggle (standalone yes/no fields moved onto
          seg-controls), and the minutes get their own labelled field instead of
          a suffixed input tucked under the switch. */}
      <div className="form-group">
        <label className="form-label">{t("Time Limit")}</label>
        <div className="seg-control">
          <button
            type="button"
            className={`seg-btn${!data.timeLimitOn ? " active" : ""}`}
            aria-pressed={!data.timeLimitOn}
            onClick={() => update({ timeLimitOn: false })}
          >
            {t("No: Untimed")}
          </button>
          <button
            type="button"
            className={`seg-btn${data.timeLimitOn ? " active accent" : ""}`}
            aria-pressed={data.timeLimitOn}
            onClick={() => update({ timeLimitOn: true })}
          >
            {t("Yes: Timed Attempts")}
          </button>
        </div>
        <p className="form-help">
          Optional. The timer starts when questions first appear and can't be
          paused — the attempt auto-submits at zero.
        </p>
      </div>

      {data.timeLimitOn && (
        <div className="form-group" onBlur={leave(() => touch?.("timeLimit"))}>
          <label className="form-label">
            {t("Set Time in Minutes")}<span className="req">*</span>
            {missing?.has(REQUIRED_FIELD_KEYS.timeLimit) && (
              <span className="form-label-error">{t("Time in Minutes cannot be left empty")}</span>
            )}
          </label>
          <Stepper
            value={data.timeLimitMinutes}
            min={0}
            ariaLabel="Set Time in Minutes"
            hasError={missing?.has(REQUIRED_FIELD_KEYS.timeLimit)}
            onChange={(v) => {
              if (v === "" || /^\d+$/.test(v)) update({ timeLimitMinutes: v });
            }}
          />
          <p className="form-help">{t("How long a learner has to finish one attempt.")}</p>
        </div>
      )}

      <div className="form-group">
        <label className="form-label">{t("Proctoring")}</label>
        <div className="seg-control">
          <button
            type="button"
            className={`seg-btn${!data.proctoring ? " active" : ""}`}
            aria-pressed={!data.proctoring}
            onClick={() => update({ proctoring: false })}
          >
            {t("No: Proctoring Not Required")}
          </button>
          <button
            type="button"
            className={`seg-btn${data.proctoring ? " active accent" : ""}`}
            aria-pressed={data.proctoring}
            onClick={() => update({ proctoring: true })}
          >
            {t("Yes: Proctoring Required")}
          </button>
        </div>
        <p className="form-help">
          {t("Quiz-level \u2014 capture frequency is a system-level setting and isn't configured here. Passing attempts enter In-Review until the Proctoring Team approves the footage; completion isn't recorded until then.")}
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("In-Quiz Resources")}</label>
        <ResourceEditor data={data} update={update} />
        <p className="form-help">
          Materials a learner can open throughout the attempt — e.g. EPA PT
          charts. Multiple allowed.
        </p>
      </div>
    </>
  );
}

/* Resources already in the library, offered by "Select from Existing
   Resources". They carry an ext and a size because a picked one lands in the
   SAME `.file-row` as an upload, and that row draws a "TYPE · SIZE" sub-line. */
const EXISTING_QUIZ_RESOURCES: { name: string; ext: string; size: number }[] = [
  { name: "PT Chart (Old).pdf", ext: "PDF", size: 1_140_000 },
  { name: "PT Chart (New).pdf", ext: "PDF", size: 1_320_000 },
];

/* In-Quiz Resources (Figma 1218:1414). One LIST of resource rows and one
   orange "Add Resource" CTA. The shape it replaces made the admin pick a
   MECHANISM first — an "Upload files" stack over a permanently-drawn
   "Existing Resources" checkbox list — so an empty field showed two headings
   and two controls for a field most Quizzes leave empty. Now the field starts
   empty, and the CTA opens the same kind of menu the Questions step's
   `+ Add Questions` row does. Either route lands a row in the same list.

   Both panels hang off one `position: relative` wrapper rather than being
   portalled: the Questions step anchors `.qz-menu` the same way, and nothing
   on this step clips them. */
function ResourceEditor({ data, update }: StepProps) {
  const t = useDsText();
  const rows = data.inQuizResources;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  /** `null` = closed, `menu` = the two-item chooser, `existing` = the 774:1298
   *  checklist that replaces it. The upload modal is separate — it is a modal,
   *  so it survives the wrapper closing. */
  const [panel, setPanel] = useState<null | "menu" | "existing">(null);
  const [uploadOpen, setUploadOpen] = useState(false);

  // Both panels dismiss on an outside click, like every other menu here.
  useEffect(() => {
    if (!panel) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setPanel(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [panel]);

  const addUploads = (files: UploadedFile[]) =>
    update({
      inQuizResources: [
        ...rows,
        ...files.map((f) => ({
          id: `r-${f.id}`,
          kind: "upload" as const,
          name: f.name,
          size: f.size,
          ext: f.ext,
          url: f.url,
        })),
      ],
    });

  const remove = (id: string) =>
    update({ inQuizResources: rows.filter((r) => r.id !== id) });

  const addExisting = (names: string[]) =>
    update({
      inQuizResources: [
        ...rows,
        ...EXISTING_QUIZ_RESOURCES.filter((r) => names.includes(r.name)).map((r) => ({
          id: `r-${r.name}`,
          kind: "existing" as const,
          name: r.name,
          ext: r.ext,
          size: r.size,
        })),
      ],
    });

  return (
    <div className="resource-edit-list">
      {rows.length > 0 && (
        <div className="file-list">
          {rows.map((r) => (
            <div key={r.id} className="file-row">
              <span className="file-icon">
                <DocumentIcon />
              </span>
              <div className="file-meta">
                {/* An upload has a blob URL to download; a library Resource is
                    a reference, so its name is plain text. */}
                {r.url ? (
                  <FileNameLink name={r.name} url={r.url} />
                ) : (
                  <span className="file-name">{r.name}</span>
                )}
                {r.size != null && (
                  <div className="file-sub">
                    {r.ext} · {formatSize(r.size)}
                  </div>
                )}
              </div>
              <button
                className="file-remove"
                aria-label={`Remove ${r.name}`}
                onClick={() => remove(r.id)}
              >
                <SmallXIcon />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="res-add-wrap" ref={wrapRef}>
        <button
          type="button"
          className="res-add"
          aria-haspopup="menu"
          aria-expanded={panel !== null}
          onClick={() => setPanel((p) => (p ? null : "menu"))}
        >
          <TreeAddIcon />
          {t("Add Resource")}
        </button>

        {panel === "menu" && (
          <div className="u-menu res-menu" role="menu">
            <button
              className="u-menu-item res-menu-item"
              role="menuitem"
              onClick={() => {
                setPanel(null);
                setUploadOpen(true);
              }}
            >
              {t("Upload New File")}
            </button>
            <button
              className="u-menu-item res-menu-item"
              role="menuitem"
              onClick={() => setPanel("existing")}
            >
              {t("Select from Existing Resources")}
            </button>
          </div>
        )}

        {panel === "existing" && (
          <ExistingResourcePicker
            chosen={rows.map((r) => r.name)}
            onAdd={(names) => {
              addExisting(names);
              setPanel(null);
            }}
          />
        )}
      </div>

      {uploadOpen && createPortal(
        <ResourceUploadModal
          onClose={() => setUploadOpen(false)}
          onAdd={(files) => {
            addUploads(files);
            setUploadOpen(false);
          }}
        />,
        document.body,
      )}
    </div>
  );
}

/* Figma 774:1298 "Filters Dropdown - Simple" — the flat checklist panel with an
   Apply footer, reused verbatim off the shared `.dropdown` shell and `CheckRow`.
   Only the CTA's label differs: "Add Resource", because this one appends rather
   than narrowing a list. Resources already on the Quiz are drawn ticked and
   disabled, so the panel can't add a duplicate. */
function ExistingResourcePicker({
  chosen,
  onAdd,
}: {
  chosen: string[];
  onAdd: (names: string[]) => void;
}) {
  const t = useDsText();
  const [sel, setSel] = useState<string[]>([]);
  const toggle = (name: string) =>
    setSel((s) => (s.includes(name) ? s.filter((n) => n !== name) : [...s, name]));

  return (
    <div className="dropdown res-picker">
      <div className="dropdown-list">
        {EXISTING_QUIZ_RESOURCES.map((r) => {
          const already = chosen.includes(r.name);
          return (
            <CheckRow
              key={r.name}
              label={r.name}
              hint={already ? "already added" : undefined}
              checked={already || sel.includes(r.name)}
              onChange={() => !already && toggle(r.name)}
            />
          );
        })}
      </div>
      <div className="dropdown-footer">
        <button
          className="btn-apply"
          disabled={sel.length === 0}
          onClick={() => onAdd(sel)}
        >
          {t("Add Resource")}
        </button>
      </div>
    </div>
  );
}

/* "Upload New File" — the Question Bank's bulk-upload picker (Figma 1116:1321)
   at this field's scale: the same `PrmModal` + `.drop-big--xl` drop zone, minus
   the CSV template (any file type is a valid resource) and minus the parse
   screens (there is nothing to validate — the file IS the resource). Files are
   staged in the modal so the admin can see what they picked before committing. */
function ResourceUploadModal({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (files: UploadedFile[]) => void;
}) {
  const t = useDsText();
  const [staged, setStaged] = useState<UploadedFile[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const take = (list: FileList | null | undefined) => {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    setStaged((s) => [
      ...s,
      ...files.map((f) => ({
        id: `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 8)}`,
        name: f.name,
        size: f.size,
        ext: f.name.split(".").pop()?.toUpperCase() ?? "FILE",
        url: URL.createObjectURL(f),
      })),
    ]);
  };

  return (
    <PrmModal
      drawer
      className="qbu qbu--pick"
      title={t("Upload New File")}
      description="Add a file learners can open throughout the attempt"
      confirmLabel={
        staged.length === 0
          ? "Add Resource"
          : `Add ${staged.length === 1 ? "Resource" : `${staged.length} Resources`}`
      }
      confirmDisabled={staged.length === 0}
      onConfirm={() => onAdd(staged)}
      onCancel={onClose}
    >
      <div
        className={`drop-big drop-big--xl ${dragging ? "is-active" : ""}`}
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          take(e.dataTransfer.files);
        }}
      >
        <span className="drop-big-icon"><UploadTrayIcon /></span>
        <div className="drop-big-title">Drag and drop, or click to upload</div>
        <div className="drop-big-hint">
          {t("PDFs, charts, spreadsheets and images \u00b7 Learners can open these at any point during an attempt")}
        </div>
      </div>

      {staged.length > 0 && (
        <div className="file-list res-staged">
          {staged.map((f) => (
            <div key={f.id} className="file-row">
              <span className="file-icon">
                <DocumentIcon />
              </span>
              <div className="file-meta">
                <FileNameLink name={f.name} url={f.url} />
                <div className="file-sub">
                  {f.ext} · {formatSize(f.size)}
                </div>
              </div>
              <button
                className="file-remove"
                aria-label={`Remove ${f.name}`}
                onClick={() => setStaged((s) => s.filter((x) => x.id !== f.id))}
              >
                <SmallXIcon />
              </button>
            </div>
          ))}
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
    </PrmModal>
  );
}

function QuizReviewStep({ data, update }: StepProps) {
  const t = useDsText();
  const sectioned = data.structure === "sectioned";
  const quizLevel = data.gradingModel === "quiz_level";
  const r = data.review;
  const setR = (patch: Partial<ReviewOptions>) => update({ review: { ...r, ...patch } });

  /* Figma 1213:1255 — one boxed table on the `.qsec` shell: a
     REVIEW SETTING / SHOWN? header, then a row per setting with its name over a
     note on the left and the switch on the right. Row ORDER and two names are
     the node's (Quiz Result → Result, Quiz Score → Score).

     `sub` is the node's copy while the row is available; when a dependency
     isn't met it says why instead, which the node doesn't cover — every row it
     draws is switched on. */
  const rows: {
    key: string;
    label: string;
    sub: string;
    on: boolean;
    disabled: boolean;
    toggle: (v: boolean) => void;
  }[] = [
    {
      key: "attempt",
      label: "Attempt",
      sub: "Questions in the attempt and the learner's selected answers.",
      on: r.attempt,
      disabled: false,
      toggle: (v) => setR({ attempt: v }),
    },
    /* Result, Per-Section Results and Score stand on their own — each is a
       summary the learner can see without the attempt itself. Only the two
       per-question rows need the attempt (and Feedback the verdict) to hang on. */
    {
      key: "result",
      label: "Result",
      sub: quizLevel
        ? "Whether the user passed or failed the Quiz overall"
        : "Only available under Quiz-level grading — Section-level Quizzes show pass/fail per Section instead.",
      on: quizLevel && r.quizResult,
      disabled: !quizLevel,
      toggle: (v) => setR({ quizResult: v }),
    },
    {
      key: "perSection",
      label: "Per-Section Results",
      sub: sectioned
        ? "Each Section's score (and pass/fail under Section-level grading), plus the cumulative Section completion record."
        : "Only available for Quizzes with Sections", // 1213:1343
      on: sectioned && r.perSectionResults,
      disabled: !sectioned,
      toggle: (v) => setR({ perSectionResults: v }),
    },
    {
      key: "score",
      label: "Score",
      sub: "The overall score achieved for the Quiz Attempt",
      on: r.quizScore,
      disabled: false,
      toggle: (v) => setR({ quizScore: v }),
    },
    {
      key: "correct",
      label: "Whether Correct",
      sub: !r.attempt
        ? "Requires Attempt review."
        : "Per question: correct, incorrect, or partially correct.",
      on: r.attempt && r.whetherCorrect,
      disabled: !r.attempt,
      toggle: (v) => setR({ whetherCorrect: v }),
    },
    {
      key: "feedback",
      label: "Per-Question Feedback",
      sub: !r.attempt
        ? "Requires Attempt review."
        : !r.whetherCorrect
          ? "Only available when Whether Correct is on — feedback is shown against each judged question."
          : "The feedback authored on each question.",
      on: r.attempt && r.whetherCorrect && r.perQuestionFeedback,
      disabled: !r.attempt || !r.whetherCorrect,
      toggle: (v) => setR({ perQuestionFeedback: v }),
    },
  ];

  return (
    <div className="qsec qsec--rev">
      <div className="qsec-hd">
        <span className="qsec-revtext">REVIEW SETTING</span>
        <span className="qsec-shown">SHOWN?</span>
      </div>

      {rows.map((row) => (
        <div
          key={row.key}
          className={`qsec-row${row.disabled ? " is-disabled" : ""}`}
        >
          <span className="qsec-revtext">
            <span className="qsec-revname">{t(row.label)}</span>
            <span className="qsec-revsub">{t(row.sub)}</span>
          </span>
          <span className="qsec-shown">
            <button
              type="button"
              className={`toggle ${row.on ? "on" : ""}`}
              aria-label={`Show ${row.label} after submitting`}
              aria-pressed={row.on}
              disabled={row.disabled}
              onClick={() => !row.disabled && row.toggle(!row.on)}
            >
              <span className="toggle-knob" />
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}

function QuizPaymentsStep({ touch, data, update, missing }: StepProps) {
  const t = useDsText();
  return (
    <>
      {/* Three sibling fields rather than one Toggle with everything nested
          under it: whether attempts are charged, how the pricing is shaped, and
          the store IDs themselves are three separate decisions. The last two
          only exist once the paywall is on. */}
      <div className="form-group">
        <label className="form-label">{t("Quiz Attempts Paywall")}</label>
        <div className="seg-control">
          <button
            type="button"
            className={`seg-btn${!data.paywallOn ? " active" : ""}`}
            aria-pressed={!data.paywallOn}
            onClick={() => update({ paywallOn: false })}
          >
            {t("No: Attempts Are Free")}
          </button>
          <button
            type="button"
            className={`seg-btn${data.paywallOn ? " active accent" : ""}`}
            aria-pressed={data.paywallOn}
            onClick={() => update({ paywallOn: true })}
          >
            {t("Yes: Attempts Are Charged")}
          </button>
        </div>
        <p className="form-help">{t("Whether learners are charged to attempt this Quiz.")}</p>
      </div>

      {data.paywallOn && <PaywallStructureField data={data} update={update} />}
      {data.paywallOn && (
        <PaywallPriceIdsField data={data} update={update} missing={missing} touch={touch} />
      )}

      <div className="form-group">
        <label className="form-label">{t("Requires NATE Integration")}</label>
        <div className="seg-control">
          <button
            type="button"
            className={`seg-btn${!data.nateExam ? " active" : ""}`}
            aria-pressed={!data.nateExam}
            onClick={() => update({ nateExam: false })}
          >
            {t("No: Not a NATE Exam")}
          </button>
          <button
            type="button"
            className={`seg-btn${data.nateExam ? " active accent" : ""}`}
            aria-pressed={data.nateExam}
            onClick={() => update({ nateExam: true })}
          >
            {t("Yes: This is a NATE Exam")}
          </button>
        </div>
        <p className="form-help">
          {t("Flag this Quiz as a NATE exam to trigger NATE-specific behaviour. The External IDs are sent when communicating with NATE's API.")}
        </p>
      </div>

      {/* The pair sits side by side at equal width (`.form-row-2`) — they are one
          decision in two languages, not two fields to read in sequence. No
          subtext: the label + asterisk say it, and the blocked-create message
          lands under whichever one is actually empty. */}
      {data.nateExam && (
        <div className="form-row-2">
          <div className="form-group" onBlur={leave(() => touch?.("nateId"))}>
            <label className="form-label">
              {t("External ID (English)")}<span className="req">*</span>
              {missing?.has("nateId") && !data.nateIdEn.trim() && (
                <span className="form-label-error">{t("Required when NATE Exam is enabled.")}</span>
              )}
            </label>
            <input
              className={`form-input${missing?.has("nateId") && !data.nateIdEn.trim() ? " has-error" : ""}`}
              value={data.nateIdEn}
              placeholder={t("NATE-assigned exam ID (EN)")}
              onChange={(e) => update({ nateIdEn: e.target.value })}
            />
          </div>
          <div className="form-group" onBlur={leave(() => touch?.("nateId"))}>
            <label className="form-label">
              {t("External ID (Spanish)")}<span className="req">*</span>
              {missing?.has("nateId") && !data.nateIdEs.trim() && (
                <span className="form-label-error">{t("Required when NATE Exam is enabled.")}</span>
              )}
            </label>
            <input
              className={`form-input${missing?.has("nateId") && !data.nateIdEs.trim() ? " has-error" : ""}`}
              value={data.nateIdEs}
              placeholder={t("NATE-assigned exam ID (ES)")}
              onChange={(e) => update({ nateIdEs: e.target.value })}
            />
          </div>
        </div>
      )}
    </>
  );
}

function PaywallStructureField({ data, update }: StepProps) {
  const t = useDsText();
  const perAttempt = data.paywallMode === "per_attempt";

  return (
    <div className="form-group">
      <label className="form-label">{t("Paywall Structure")}</label>
      <div className="radio-card-group">
        <RadioCard
          selected={!perAttempt}
          onSelect={() => update({ paywallMode: "common" })}
          title="Same price for all attempts"
          desc="One price is charged for every attempt."
        />
        <RadioCard
          selected={perAttempt}
          onSelect={() => update({ paywallMode: "per_attempt" })}
          title="Different price per attempt"
          desc="Set the first attempt and all subsequent attempts, and optionally the second attempt."
        />
      </div>
    </div>
  );
}

/* The store IDs themselves. Which shape they take follows Paywall Structure:
   one column for a single price, the attempt matrix for per-attempt pricing. */
function PaywallPriceIdsField({ touch, data, update, missing }: StepProps) {
  const t = useDsText();
  const flagEmpty = !!missing?.has(REQUIRED_FIELD_KEYS.priceIds);
  /* Figma 1506:1342: the label row names the FIRST empty ID ("Apple Price ID
     cannot be empty") and every empty input reddens. The matrix adds which
     attempt column it sits in. */
  const columns: { title?: string; ids: PriceIds }[] =
    data.paywallMode === "per_attempt"
      ? [
          ...data.attemptPrices.map((r) => ({ title: `Attempt ${r.attempt}`, ids: r.priceIds })),
          { title: "All Subsequent Attempts", ids: data.subsequentPriceIds },
        ]
      : [{ ids: data.commonPriceIds }];
  let firstEmpty: string | null = null;
  for (const col of columns) {
    const ch = PRICE_CHANNELS.find((c) => !col.ids[c.key].trim());
    if (ch) {
      firstEmpty = `${ch.label.join(" ")} Price ID${col.title ? ` for ${col.title}` : ""}`;
      break;
    }
  }
  return (
    <div className="form-group" onBlur={leave(() => touch?.("priceIds"))}>
      <label className="form-label">
        {t("Product/Price IDs")}<span className="req">*</span>
        {flagEmpty && firstEmpty && (
          <span className="form-label-error">{firstEmpty} cannot be empty</span>
        )}
      </label>
      {data.paywallMode === "per_attempt" ? (
        <PerAttemptPrices data={data} update={update} flagEmpty={flagEmpty} />
      ) : (
        <PriceIdFields
          value={data.commonPriceIds}
          onChange={(ids) => update({ commonPriceIds: ids })}
          flagEmpty={flagEmpty}
        />
      )}
      <p className="form-help">{t("Enter the Product IDs from the respective stores.")}</p>
    </div>
  );
}

function PerAttemptPrices({ data, update, flagEmpty }: StepProps & { flagEmpty?: boolean }) {
  const rows = data.attemptPrices;
  const nextNum = rows.length + 1;

  const setRow = (id: string, priceIds: PriceIds) =>
    update({ attemptPrices: rows.map((r) => (r.id === id ? { ...r, priceIds } : r)) });
  const addNext = () =>
    update({
      attemptPrices: [
        ...rows,
        { id: `ap${Date.now()}`, attempt: String(nextNum), priceIds: newPriceIds() },
      ],
    });
  // Removing the last numbered attempt keeps the list contiguous (1, 2, 3 …).
  const removeLast = () => update({ attemptPrices: rows.slice(0, -1) });

  // No wrapper margin — it is the Product/Price IDs field's own control now,
  // sitting directly under that label like any other input.
  return (
    <PriceIdMatrix
      columns={[
        ...rows.map((row, i) => ({
          key: row.id,
          title: `Attempt ${row.attempt}`,
          value: row.priceIds,
          onChange: (ids: PriceIds) => setRow(row.id, ids),
          onRemove: i === rows.length - 1 && rows.length > 1 ? removeLast : undefined,
        })),
        // All subsequent attempts — always present, always the last column.
        {
          key: "subsequent",
          title: "All Subsequent Attempts",
          value: data.subsequentPriceIds,
          onChange: (ids: PriceIds) => update({ subsequentPriceIds: ids }),
        },
      ]}
      // The Add tile goes once Attempt 2 exists; removing it brings the tile back.
      onAdd={rows.length < MAX_NUMBERED_ATTEMPT_PRICES ? addNext : undefined}
      flagEmpty={flagEmpty}
    />
  );
}

/* ─────────────────  Shared sub-blocks  ───────────────── */

/* The one Name field every Task wizard uses (Quiz included — it used to carry
   its own "Quiz name" label/placeholders). Dual-language, EN Name / ES Nombre. */
function NameField({ touch, data, update, nameError }: StepProps) {
  const t = useDsText();
  return (
    <div className="form-group" onBlur={leave(() => touch?.("name"))}>
      <label className="form-label">
        {t("Name")}<span className="req">*</span>
        {nameError && <span className="form-label-error">{t("Enter a name to publish.")}</span>}
        <LimitError max={NAME_MAX} values={[data.nameEn, data.nameEs]} />
      </label>
      <LangField
        en={data.nameEn}
        es={data.nameEs}
        onChangeEn={(v) => update({ nameEn: v })}
        onChangeEs={(v) => update({ nameEs: v })}
        placeholderEn="Name"
        placeholderEs="Nombre"
        error={nameError}
        maxLength={NAME_MAX}
      />
    </div>
  );
}

function NameAndDescription({ touch, data, update, nameError }: StepProps) {
  return (
    <>
      <NameField data={data} update={update} nameError={nameError} touch={touch} />

      <div className="form-group">
        <label className="form-label">
          Description
          <LimitError max={DESCRIPTION_MAX} values={[data.descEn, data.descEs]} />
        </label>
        <RichTextField
          en={data.descEn}
          es={data.descEs}
          onChangeEn={(v) => update({ descEn: v })}
          onChangeEs={(v) => update({ descEs: v })}
          placeholderEn="Description"
          placeholderEs="Descripción"
          minRows={2}
          maxLength={DESCRIPTION_MAX}
        />
      </div>
    </>
  );
}

function TimeToCompleteField({ data, update }: StepProps) {
  const t = useDsText();
  return (
    <div className="form-group">
      <label className="form-label">{t("Time to Complete")}</label>
      <TimeField
        value={data.timeValue}
        unit={TIME_UNIT_LABEL[data.timeUnit]}
        units={TIME_UNIT_OPTIONS}
        onValueChange={(v) => update({ timeValue: v })}
        onUnitChange={(v) => update({ timeUnit: TIME_UNIT_BY_LABEL[v] })}
      />
      <p className="form-help">
        {t("Estimated time required for the user to complete the Task")}
      </p>
    </div>
  );
}

/* Maximum Attempts — one shared dropdown for every Task type (Hands-On
   Completion and Quiz Attempts both render this).
   It was a two-card radio group with a number box inside the first card; a
   single-select is the plainer control for eleven mutually exclusive values,
   and it drops the "type a number into a radio" interaction entirely.
   The stored model is unchanged (`maxAttemptsMode` + `maxAttempts`) — the
   dropdown is only a view over it, with "Unlimited" as the first option. */
const MAX_ATTEMPTS_UNLIMITED = "Unlimited";
const MAX_ATTEMPTS_OPTIONS = [
  MAX_ATTEMPTS_UNLIMITED,
  ...Array.from({ length: 10 }, (_, i) => String(i + 1)),
];

function MaxAttemptsField({
  data,
  update,
  help,
}: Pick<StepProps, "data" | "update"> & { help: string }) {
  const t = useDsText();
  const value =
    data.maxAttemptsMode === "unlimited" ? MAX_ATTEMPTS_UNLIMITED : data.maxAttempts;

  return (
    <div className="form-group">
      <label className="form-label">{t("Maximum Attempts")}</label>
      <SelectField
        className="select-field--full"
        value={value}
        options={MAX_ATTEMPTS_OPTIONS}
        onChange={(v) =>
          update(
            v === MAX_ATTEMPTS_UNLIMITED
              ? { maxAttemptsMode: "unlimited" }
              : { maxAttemptsMode: "limited", maxAttempts: v },
          )
        }
      />
      <p className="form-help">{t(help)}</p>
    </div>
  );
}

/* Paywall flag (Figma 367:6411). Note this is NOT `finalExam` — the field used
   to write to the Certification's Final Exam flag, which drives the Tasks-list
   filter. It has its own field now, and it is what the Certification tree's
   "Requires Subscription" tag reads. A two-card radio field; neither card is
   selected until the admin picks one. */
function SubscriptionAccessField({ touch, data, update, missing }: StepProps) {
  const t = useDsText();
  // No default — the field stays unanswered until the admin picks one.
  const requires = data.requiresSubscription;
  const flagged = !!missing?.has(REQUIRED_FIELD_KEYS.subscription);
  return (
    <div className="form-group" onBlur={leave(() => touch?.("subscription"))}>
      <label className="form-label">
        {t("Requires a Subscription to Access this Task?")}<span className="req">*</span>
        {flagged && (
          <span className="form-label-error">{t("Choose whether this Task requires a subscription to publish.")}</span>
        )}
      </label>
      <div className="radio-card-group">
        <RadioCard
          selected={requires === false}
          onSelect={() => update({ requiresSubscription: false })}
          title={t("No: Can Access on Free Trial")}
          desc={t("Free Trial users can open and complete this Task without subscribing.")}
        />
        <RadioCard
          selected={requires === true}
          onSelect={() => update({ requiresSubscription: true })}
          title={t("Yes: Requires Subscription")}
          desc={t("Only subscribers can open this Task. Free Trial users are prompted to subscribe.")}
        />
      </div>
      <p className="form-help">
        {t("Tasks that complete a Certification should have this setting enabled. This is to prevent users from completing Certifications without subscribing.")}
      </p>
    </div>
  );
}

/* Visibility lives on every type's first step, under Time to Complete — a
   single-select rather than its own wizard page. Hidden takes the neutral
   active pill (Figma 359:2373); Visible takes the accent one (639:895). */
function VisibilityField({ data, update }: StepProps) {
  const t = useDsText();
  /* A Task in an Access Restriction chain can't be hidden — the same rule the
     Tasks list's Hide applies. */
  const restricted = !!useContext(EditingTaskContext)?.accessRestricted;
  return (
    <div className="form-group">
      <label className="form-label">{t("Visibility")}</label>
      <div className="seg-control">
        <button
          type="button"
          className={`seg-btn${data.visibility === "hidden" ? " active" : ""}`}
          aria-pressed={data.visibility === "hidden"}
          disabled={restricted && data.visibility !== "hidden"}
          onClick={() => !restricted && update({ visibility: "hidden" })}
        >
          Hidden
        </button>
        <button
          type="button"
          className={`seg-btn${data.visibility === "visible" ? " active accent" : ""}`}
          aria-pressed={data.visibility === "visible"}
          onClick={() => update({ visibility: "visible" })}
        >
          Visible
        </button>
      </div>
      <p className="form-help">
        {restricted
          ? t("This Task is part of an Access Restriction chain, so it can't be hidden. Remove it from the chain first.")
          : t("Hiding a Task temporarily removes it from Certifications")}
      </p>
    </div>
  );
}

function RadioCard({
  selected,
  onSelect,
  title,
  desc,
  disabled,
}: {
  selected: boolean;
  onSelect: () => void;
  title: React.ReactNode;
  desc?: string;
  disabled?: boolean;
}) {
  const t = useDsText();
  return (
    <button
      type="button"
      className={`radio-card ${selected ? "selected" : ""}`}
      onClick={onSelect}
      disabled={disabled}
    >
      <span className="radio-dot" />
      <div className="radio-card-text">
        <div className="radio-card-title">{typeof title === "string" ? t(title) : title}</div>
        {desc && <div className="radio-card-desc">{t(desc)}</div>}
      </div>
    </button>
  );
}

/* ─────────────────  Field components  ───────────────── */

/* Dual-language upload — Figma 365:2608 "File Upload - 2 Languages": one
   bordered shell holding two equal columns, each a language tag over its own
   drop zone. A column that already has files swaps the zone for the file list
   plus a slim "add more" strip (a state the Figma component doesn't cover). */
function PackageField({
  enFiles,
  esFiles,
  setEnFiles,
  setEsFiles,
  accept = "ZIP",
  maxSize = "250 MB",
  error = false,
  single = false,
}: {
  enFiles: UploadedFile[];
  esFiles: UploadedFile[];
  setEnFiles: (f: UploadedFile[]) => void;
  setEsFiles: (f: UploadedFile[]) => void;
  accept?: string;
  maxSize?: string;
  /** Publish attempt found the (mandatory) English side empty. */
  error?: boolean;
  /** One file per language (xAPI): the picked file fills the column as a card
      and there is no add-more row — Figma 1100:1351. */
  single?: boolean;
}) {
  return (
    <div className={`upload-2lang${error ? " has-error" : ""}`}>
      <UploadLangColumn
        tag="English"
        files={enFiles}
        setFiles={setEnFiles}
        accept={accept}
        maxSize={maxSize}
        single={single}
      />
      <UploadLangColumn
        tag="Español"
        files={esFiles}
        setFiles={setEsFiles}
        accept={accept}
        maxSize={maxSize}
        single={single}
      />
    </div>
  );
}

function UploadLangColumn({
  tag,
  files,
  setFiles,
  accept,
  maxSize,
  single = false,
}: {
  tag: string;
  files: UploadedFile[];
  setFiles: (f: UploadedFile[]) => void;
  accept: string;
  maxSize: string;
  single?: boolean;
}) {
  return (
    <div className="upload-lang-col">
      <span className="upload-lang-tag">{tag}</span>
      {files.length === 0 ? (
        <BigDropZone
          onAdd={(picked) => setFiles(single ? picked.slice(0, 1) : picked)}
          accept={accept}
          maxSize={maxSize}
          multiple={!single}
        />
      ) : single ? (
        <SingleFileCard file={files[0]} onRemove={() => setFiles([])} />
      ) : (
        /* Upload / File · Panel with files (17596:4686): in the SkillCat DS one
           dashed panel holds the file rows and the add area; the Play Area
           lays the two out as before (`display: contents`). */
        <div className="upload-files">
          <FileList
            files={files}
            onRemove={(idx) => setFiles(files.filter((_, i) => i !== idx))}
          />
          <SlimDrop onAdd={(picked) => setFiles([...files, ...picked])} />
        </div>
      )}
    </div>
  );
}

/* The picked file when a column takes only one (Figma 1100:1351): it replaces
   the drop zone entirely — same grey wash as a .file-row, filling the column,
   glyph over a centred name/size block, with the ✕ alone in the top-right. */
function SingleFileCard({
  file,
  onRemove,
}: {
  file: UploadedFile;
  onRemove: () => void;
}) {
  return (
    <div className="file-card">
      <button
        className="file-card-remove"
        onClick={onRemove}
        type="button"
        aria-label="Remove file"
      >
        <SmallXIcon />
      </button>
      <div className="file-card-body">
        <span className="file-icon">
          <DocumentIcon />
        </span>
        <div className="file-card-meta">
          <FileNameLink name={file.name} url={file.url} />
          <div className="file-sub">
            {file.ext} · {formatSize(file.size)}
          </div>
        </div>
      </div>
    </div>
  );
}

function FileList({
  files,
  onRemove,
}: {
  files: UploadedFile[];
  onRemove: (idx: number) => void;
}) {
  return (
    <div className="file-list">
      {files.map((f, i) => (
        <div key={f.id} className="file-row">
          <span className="file-icon">
            <DocumentIcon />
          </span>
          <div className="file-meta">
            <FileNameLink name={f.name} url={f.url} />
            <div className="file-sub">
              {f.ext} · {formatSize(f.size)}
            </div>
          </div>
          <button
            className="file-remove"
            onClick={() => onRemove(i)}
            aria-label="Remove file"
          >
            <SmallXIcon />
          </button>
        </div>
      ))}
    </div>
  );
}

function BigDropZone({
  onAdd,
  accept = "ZIP",
  maxSize = "250 MB",
  multiple = true,
}: {
  onAdd: (files: UploadedFile[]) => void;
  accept?: string;
  maxSize?: string;
  multiple?: boolean;
}) {
  const t = useDsText();
  return (
    <FilePicker onPick={onAdd} multiple={multiple}>
      {(open) => (
        <button className="drop-big" onClick={open} type="button">
          <span className="drop-big-icon">
            <UploadTrayIcon />
          </span>
          <div className="drop-big-title">Drag and drop, or click to upload</div>
          <div className="drop-big-hint">
            <div>{t("Accepted File Types:")} {accept}</div>
            <div>{t("Maximum File Size:")} {maxSize}</div>
          </div>
        </button>
      )}
    </FilePicker>
  );
}

function SlimDrop({ onAdd }: { onAdd: (files: UploadedFile[]) => void }) {
  return (
    <FilePicker onPick={onAdd}>
      {(open) => (
        <button className="drop-slim" onClick={open} type="button">
          <UploadTrayIcon />
          Drag and drop, or click to upload
        </button>
      )}
    </FilePicker>
  );
}

function FilePicker({
  onPick,
  children,
  multiple = true,
}: {
  onPick: (files: UploadedFile[]) => void;
  children: (open: () => void) => JSX.Element;
  multiple?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        multiple={multiple}
        style={{ display: "none" }}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const list = Array.from(e.target.files ?? []);
          if (list.length === 0) return;
          onPick(
            list.map((f) => ({
              id: `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 8)}`,
              name: f.name,
              size: f.size,
              ext: f.name.split(".").pop()?.toUpperCase() ?? "FILE",
              url: URL.createObjectURL(f),
            })),
          );
          e.target.value = "";
        }}
      />
      {children(() => ref.current?.click())}
    </>
  );
}

function LangField({
  en,
  es,
  onChangeEn,
  onChangeEs,
  placeholderEn,
  placeholderEs,
  error = false,
  type,
  inputMode,
  maxLength,
}: {
  en: string;
  es: string;
  onChangeEn: (v: string) => void;
  onChangeEs: (v: string) => void;
  placeholderEn?: string;
  placeholderEs?: string;
  /** Mandatory and still empty after a publish attempt — reddens the shell.
   *  The message belongs in the caller's label row (`.form-label-error`). */
  error?: boolean;
  type?: React.ComponentProps<"input">["type"];
  inputMode?: React.ComponentProps<"input">["inputMode"];
  /** A SOFT limit per language: each row shows the characters left and the
   *  shell flags amber past the suggested length, red past the limit — the
   *  caller's label row names the tier (`LimitError`) and the publish gate
   *  blocks on the red one. */
  maxLength?: number;
}) {
  const flag = error ? "has-error" : maxLength !== undefined ? limitClass(maxLength, en, es) : "";
  const over = flag === "has-error";
  return (
    <>
    <div className={`lang-field ${flag}`}>
      <div className="lang-field-row">
        <span className="lang-tag">EN</span>
        <input
          className="lang-field-input"
          type={type}
          inputMode={inputMode}
          value={en}
          onChange={(e) => onChangeEn(e.target.value)}
          placeholder={placeholderEn}
          aria-invalid={error || over || undefined}
        />
        {maxLength !== undefined && <CharCount value={en} max={maxLength} />}
      </div>
      <div className="lang-field-divider" />
      <div className="lang-field-row">
        <span className="lang-tag">ES</span>
        <input
          className="lang-field-input"
          type={type}
          inputMode={inputMode}
          value={es}
          onChange={(e) => onChangeEs(e.target.value)}
          placeholder={placeholderEs}
        />
        {maxLength !== undefined && <CharCount value={es} max={maxLength} />}
      </div>
    </div>
    </>
  );
}


/* ─────────────────  Read-only summary (Tasks drawer)  ───────────────── */

/* Every field this wizard edits for the Task's type, read back as review cards
   in the Tasks row drawer: one card per step, in step order, the way the
   Certifications drawer reads back its wizard. It renders from
   `buildInitialData` — the data the edit wizard opens this Task with — so the
   drawer and the editor can't disagree. Name and Description are the drawer's
   own head, so the first card ("Overview") carries the rest of Task Details.
   Bilingual fields show their English half only. Choices read back as the
   option's own title, exactly as the wizard words it. */

const COMPLETION_TITLE: Record<CompletionMode, string> = {
  none: "No Completion Tracking",
  "on-view": "Completes Upon Viewing",
  manual: "User Manually Marks Completion",
  xapi: "xAPI Completion Statement",
};

const COOLDOWN_TITLE: Record<CooldownMode, string> = {
  none: "No cooldown",
  uniform: "Same cooldown between all attempts",
  variable: "Different cooldown between specific attempts",
};

/** A value that always applies — "—" when the form left it blank. */
const orDash = (v: string | undefined | null) => (v && v.trim() ? v : "—");

/** Multi-line text keeps its line breaks. */
const multiline = (v: string) => (v.trim() ? <span className="tdr-pre">{v}</span> : "—");

const fileNames = (files: UploadedFile[]) => orDash(files.map((f) => f.name).join(", "));

function orientationTitle(d: WizardData): string {
  if (d.allowRotation) return "Allow Rotation";
  return d.lockedOrientation === "portrait" ? "Lock to Portrait" : "Locked to Landscape";
}

function questionOrderTitle(d: WizardData): string {
  if (d.questionOrder === "fixed") return "Fixed Order";
  if (d.structure !== "sectioned") return "Shuffled";
  return d.shuffleScope === "all" ? "Shuffle All" : "Shuffle within Section";
}

/** One question list as a line: its statics, then each random set's draw. */
function questionGroupLine(statics: StaticQuestion[], pools: RandomPool[]): string {
  const parts = [
    ...(statics.length
      ? [`${statics.length} static question${statics.length === 1 ? "" : "s"}`]
      : []),
    ...pools.map(
      (p) => `${p.draw || 0} drawn from a random set of ${p.questionIds.length.toLocaleString()}`,
    ),
  ];
  return parts.length ? parts.join(" · ") : "No questions yet";
}

/** Four store IDs stacked, one per line, each named. */
function priceIdLines(ids: PriceIds) {
  return (
    <span className="tdr-pre">
      {PRICE_CHANNELS.map((ch) => `${ch.name}: ${ids[ch.key] || "—"}`).join("\n")}
    </span>
  );
}

export function TaskSummary({ task }: { task: Task }) {
  const type = taskTypeKey(task.type);
  const data = useMemo(() => buildInitialData(type, task), [type, task]);
  const steps = stepsForType(type);
  const title = (id: string) => steps.find((s) => s.id === id)?.label ?? id;
  const tagsOf = (t: ContentTagType) =>
    data.contentTags
      .filter((c) => c.type === t)
      .map((c) => c.value)
      .join(", ");

  const overview: ConfirmField[] = [
    ["Type", TYPE_LABEL[type]],
    [
      "Time to Complete",
      data.timeValue
        ? `${data.timeValue} ${
            // "1 Minute", not "1 Minutes": the unit labels are plural.
            Number(data.timeValue) === 1
              ? TIME_UNIT_LABEL[data.timeUnit].slice(0, -1)
              : TIME_UNIT_LABEL[data.timeUnit]
          }`
        : "—",
    ],
    // The record's own state, as the table shows it.
    ["Visibility", task.hidden ? "Hidden" : "Visible"],
    [
      "Requires a Subscription",
      data.requiresSubscription === null
        ? "—"
        : data.requiresSubscription
          ? "Yes: Requires Subscription"
          : "No: Can Access on Free Trial",
    ],
  ];

  /* The ID Upload Task has no wizard fields — its panel is the overview. */
  if (task.type === "ID Upload") {
    return (
      <div className="confirm-cards">
        <ConfirmCard
          title="Overview"
          rows={[["Type", "ID Upload"], ...overview.filter(([label]) => label !== "Type" && label !== "Time to Complete")]}
        />
      </div>
    );
  }

  return (
    <div className="confirm-cards">
      {type === "xapi" && (
        <>
          <ConfirmCard
            title="Overview"
            rows={[...overview, ["xAPI Package", fileNames(data.packageEn), true]]}
          />
          <ConfirmCard title={title("launch")} rows={[["Orientation", orientationTitle(data)]]} />
          <ConfirmCard
            title={title("completion")}
            rows={[
              ["Completion Criteria", data.completion ? COMPLETION_TITLE[data.completion] : "—"],
              [
                "Score Capture",
                !data.scoreCapture
                  ? "No Score Capture"
                  : data.scoreDisplayMode === "recent"
                    ? "Capture Most Recent Score"
                    : "Capture Highest Score",
              ],
            ]}
          />
        </>
      )}

      {type === "file" && (
        <>
          <ConfirmCard
            title="Overview"
            rows={[
              ...overview,
              ["Resource Type", data.resourceType === "file" ? "File" : "Link"],
              data.resourceType === "file"
                ? ["File", fileNames(data.fileEn), true]
                : ["Link", orDash(data.url), true],
            ]}
          />
          <ConfirmCard
            title={title("launch")}
            rows={
              data.resourceType === "file"
                ? [["Open In", data.fileOpenIn === "in-app-viewer" ? "In-App Viewer" : "External Application"]]
                : [
                    ["Open In", data.openIn === "in-app" ? "In-App Browser" : "External Browser"],
                    // Orientation only exists for the in-app browser.
                    ["Orientation", data.openIn === "in-app" ? orientationTitle(data) : undefined],
                  ]
            }
          />
          <ConfirmCard
            title={title("completion")}
            rows={[
              ["Completion Criteria", data.completion ? COMPLETION_TITLE[data.completion] : "—"],
            ]}
          />
        </>
      )}

      {type === "hands-on" && (
        <>
          <ConfirmCard title="Overview" rows={overview} />
          <ConfirmCard
            title={title("reference")}
            rows={[
              ["Tools/Materials Required", multiline(data.hoToolsEn), true],
              ["Instructions", multiline(data.hoInstrEn), true],
              ["Reference Files", fileNames(data.hoFilesEn), true],
              ["Reviewer's Checklist", multiline(data.hoReviewerChecklistEn), true],
            ]}
          />
          <ConfirmCard
            title={title("submission")}
            rows={[
              ["Character Limit for Supporting Text", orDash(data.hoProjectDescLimit)],
              ["Media Files", `${orDash(data.hoMediaMax)} files maximum`],
              [
                "Media File Types Allowed",
                orDash(
                  data.hoMediaMax === "0"
                    ? ""
                    : (["images", "videos", "audio"] as const)
                        .filter((k) => data.hoMediaTypes[k])
                        .map((k) => k[0].toUpperCase() + k.slice(1))
                        .join(", "),
                ),
                true,
              ],
            ]}
          />
          <ConfirmCard
            title={title("completion")}
            rows={[
              [
                "Maximum Attempts",
                data.maxAttemptsMode === "unlimited" ? MAX_ATTEMPTS_UNLIMITED : data.maxAttempts,
              ],
              [
                "Completion Criteria",
                data.hoCompletion === "reviewer_grade" ? "Passing Grade from Reviewer" : "Submission Made",
              ],
              [
                "Passing Grade",
                data.hoCompletion === "reviewer_grade" ? `${orDash(data.hoPassingGrade)} / ${HANDS_ON_MAX_SCORE}` : undefined,
              ],
            ]}
          />
          <ConfirmCard
            title={title("discovery")}
            rows={[
              ["Discoverable", data.discoverable ? "Yes" : "No"],
              // Derived, as the Tasks table reads it: a Trade or Partnership is B2B too.
              ["Audience", audienceOf(contentTagsToTags(data.contentTags))],
              ["Trade", orDash(tagsOf("trade")), true],
              ["Partnership", orDash(tagsOf("partnership")), true],
            ]}
          />
        </>
      )}

      {type === "quiz" && <QuizSummaryCards data={data} overview={overview} title={title} />}
    </div>
  );
}

function QuizSummaryCards({
  data,
  overview,
  title,
}: {
  data: WizardData;
  overview: ConfirmField[];
  title: (stepId: string) => string;
}) {
  const sectioned = data.structure === "sectioned";
  const sectionLevel = data.gradingModel === "section_level";
  const sectionName = (s: QuizSection, i: number) => s.name.trim() || `Section ${i + 1}`;
  const limited = data.maxAttemptsMode === "limited";
  const autoOn = data.autoAttempts && limited;
  const r = data.review;
  const shown = (on: boolean) => (on ? "Shown" : "Not shown");

  return (
    <>
      <ConfirmCard title="Overview" rows={overview} />

      <ConfirmCard
        title={title("structure")}
        rows={[
          ["Structure", sectioned ? "Two or More Sections" : "Single Block of Questions", true],
          [
            "Sections",
            sectioned ? (
              <span className="tdr-pre">
                {data.sections.map((s, i) => `${i + 1}. ${sectionName(s, i)}`).join("\n")}
              </span>
            ) : undefined,
            true,
          ],
        ]}
      />

      <ConfirmCard
        title={title("questions")}
        rows={[
          ...(sectioned
            ? data.sections.map(
                (s, i): ConfirmField => [
                  `Section ${i + 1}: ${sectionName(s, i)}`,
                  questionGroupLine(s.staticQuestions, s.randomPools),
                  true,
                ],
              )
            : [["Questions", questionGroupLine(data.blockStatic, data.blockPools), true] as ConfirmField]),
          ["Question Order", questionOrderTitle(data), true],
        ]}
      />

      <ConfirmCard
        title={title("completion")}
        rows={[
          [
            "Completion Criteria",
            data.quizCompletion === "none" ? "No Completion Tracking" : "Passing Grade",
          ],
          ["Grading Model", sectionLevel ? "Section-level" : "Quiz-level"],
          ["Quiz Passing Percentage", sectionLevel ? undefined : `${orDash(data.quizPassingPct)}%`],
          ...(sectionLevel
            ? data.sections.map(
                (s, i): ConfirmField => [
                  sectionName(s, i),
                  `${orDash(s.passingPct)}% to pass${s.requiredToPass ? " · Must Pass" : ""}`,
                ],
              )
            : []),
        ]}
      />

      <ConfirmCard
        title={title("attempts")}
        rows={[
          ["Maximum Attempts", limited ? data.maxAttempts : MAX_ATTEMPTS_UNLIMITED],
          ["Cooldown Between Attempts", COOLDOWN_TITLE[data.cooldownMode], true],
          [
            "Cooldown in Minutes",
            data.cooldownMode === "uniform" ? orDash(data.cooldownMinutes) : undefined,
          ],
          [
            "Cooldown Before Specific Attempts",
            data.cooldownMode === "variable" ? (
              data.variableCooldowns.length ? (
                <span className="tdr-pre">
                  {[...data.variableCooldowns]
                    .sort((a, b) => a.fromAttempt - b.fromAttempt)
                    .map((c) => `Between ${c.fromAttempt} and ${c.fromAttempt + 1}: ${orDash(c.minutes)} min`)
                    .join("\n")}
                </span>
              ) : (
                "—"
              )
            ) : undefined,
            true,
          ],
          [
            "Auto-Unlock Additional Attempts",
            autoOn ? "Yes: Unlock on Task Completion" : "No: Don't Unlock Extra Attempts",
            true,
          ],
          ["Attempts to Unlock", autoOn ? orDash(data.autoAttemptsCount) : undefined],
          [
            "Unlock After Completing All Of",
            autoOn ? orDash(data.autoAttemptTriggers.map((t) => t.name).join(", ")) : undefined,
            true,
          ],
        ]}
      />

      <ConfirmCard
        title={title("integrity")}
        rows={[
          ["Time Limit", data.timeLimitOn ? "Yes: Timed Attempts" : "No: Untimed"],
          ["Time in Minutes", data.timeLimitOn ? orDash(data.timeLimitMinutes) : undefined],
          ["Proctoring", data.proctoring ? "Yes: Proctoring Required" : "No: Proctoring Not Required"],
          ["In-Quiz Resources", orDash(data.inQuizResources.map((x) => x.name).join(", ")), true],
        ]}
      />

      {/* The step's dependency rules apply: a row whose prerequisite is off
          reads "Not shown", as its switch does. */}
      <ConfirmCard
        title={title("review")}
        rows={[
          ["Attempt", shown(r.attempt)],
          ["Result", shown(!sectionLevel && r.quizResult)],
          ["Per-Section Results", shown(sectioned && r.perSectionResults)],
          ["Score", shown(r.quizScore)],
          ["Whether Correct", shown(r.attempt && r.whetherCorrect)],
          ["Per-Question Feedback", shown(r.attempt && r.whetherCorrect && r.perQuestionFeedback)],
        ]}
      />

      <ConfirmCard
        title={title("payments")}
        rows={[
          ["Quiz Attempts Paywall", data.paywallOn ? "Yes: Attempts Are Charged" : "No: Attempts Are Free", true],
          [
            "Paywall Structure",
            data.paywallOn
              ? data.paywallMode === "per_attempt"
                ? "Different price per attempt"
                : "Same price for all attempts"
              : undefined,
            true,
          ],
          ...(!data.paywallOn
            ? []
            : data.paywallMode === "common"
              ? PRICE_CHANNELS.map(
                  (ch): ConfirmField => [ch.name, data.commonPriceIds[ch.key] || "—", true],
                )
              : [
                  ...data.attemptPrices.map(
                    (a): ConfirmField => [`Attempt ${a.attempt}`, priceIdLines(a.priceIds), true],
                  ),
                  ["All Subsequent Attempts", priceIdLines(data.subsequentPriceIds), true] as ConfirmField,
                ]),
          ["Requires NATE Integration", data.nateExam ? "Yes: This is a NATE Exam" : "No: Not a NATE Exam", true],
          ["External ID (English)", data.nateExam ? orDash(data.nateIdEn) : undefined],
          ["External ID (Spanish)", data.nateExam ? orDash(data.nateIdEs) : undefined],
        ]}
      />
    </>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
