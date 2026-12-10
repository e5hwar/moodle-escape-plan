import { useDsText } from "../designSystem";
import { Fragment, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { TimeField, TIME_UNIT_BY_LABEL, TIME_UNIT_LABEL, TIME_UNIT_OPTIONS, type TimeUnit } from "./TimeField";
import { CERT_DEEP_LINK_BASE as DEEP_LINK_BASE, certSlug, slugify } from "../data/deepLinks";
import { createPortal } from "react-dom";
import requiresSubscriptionIcon from "../assets/requires-subscription.svg";
import { InfoTipIcon, RowCloseIcon, InfoIcon12, WarnTriangleIcon } from "./icons";
import { NoteCard } from "./NoteCard";
import { ImageUploadField, type PickedImage } from "./ImageUploadField";
import { RichTextField } from "./RichTextField";
import { CharCount, LimitError } from "./CharCount";
import { BANNER_TEXT_MAX, DESCRIPTION_MAX, NAME_MAX, NAME_SUGGESTED, isOver, limitClass, limitLabel } from "../data/fieldLimits";
import { CertSplitTaskWizard } from "./CertSplitTaskWizard";
import { Dropdown } from "./Dropdown";
import { useTipWhileClosed } from "./HoverTooltip";
import { SearchIcon, InfoCircleIcon, AddCircleIcon, ChevronRightIcon, DragHandleIcon, RowKebabIcon, PlusThinIcon, CardMinusIcon, PencilIcon } from "./icons";
import { WizardStepRail, useWizardStepStatuses } from "./WizardStepRail";
import { leave, useMovedPast, useTouchedKeys } from "./fieldFlags";
import { useEdgeLineGate, WizardGateEdges } from "./wizardGate";
import { WizardKeyHint, useWizardEnterShortcut } from "./wizardKeys";
import { SelectField } from "./SelectField";
import { type TaskTypeKey, TASK_TYPE_OPTIONS } from "./Footer";
import { NO_CHANGES_TIP, PrmModal } from "./PrmModal";
import { UnarchiveCertModal } from "./UnarchiveCertModal";
import { CompletionCriteriaGate, sampleCompletionCount } from "./CriteriaLock";
import { SelectRequirementModal, type RequirementPick } from "./SelectRequirementModal";
import { TaskPreviewPanel } from "./TasksPage";
import { MultiSelect } from "./NewCompanyWizard";
import { CertIndustriesModal } from "./CertIndustriesModal";
import { ConfirmCard, type ConfirmField } from "./ConfirmCard";
import { useToast } from "./useToast";
import { draftKey, useLeaveGuard } from "./LeaveGuard";
import {
  type Certification,
  type CareerStage as RecordCareerStage,
  type CertType as RecordCertType,
  CERT_BY_USEDIN,
  formatTimeToComplete,
  getLiveCerts,
  useLiveCerts,
  isSeedCert,
  certNameById,
} from "../data/certifications";
import { MONTHS_3 } from "../formatDate";
import type { CertImportReport, ImportedCertCourse, ImportedCertTask } from "../data/certImport";
import type { Question } from "../data/questionBank";
import { tasks as taskLibrary, formatTaskDuration, getTasks, isIdUpload, taskById, type Task, type TaskType } from "../data/tasks";
import { useB2BConfig } from "../data/productConfig";
import { AUDIENCE_B2B_ONLY, PARTNERSHIP_TAGS, TRADE_TAGS, audienceOf, pickTags } from "../data/filters";
import { PriceIdFields, PRICE_CHANNELS, newPriceIds, samplePriceId, type PriceIds } from "./PriceIdFields";
import { industryTagLabels } from "../data/industries";

type CareerStage = "pre-apprentice" | "apprentice" | "journeyman" | "master";
type CertType = "unit" | "credential" | "program" | "bundle";
type Visibility = "visible" | "hidden";
type AccessType = "open" | "non-consumable" | "consumable";
// Repurchase behaviour — Consumable paywalls only. Determines whether a user's
// progress is wiped or kept when they buy the Certification again.
type ConsumableProgress = "reset" | "preserve";

/* Same design-system single-select as the Task wizard's unit picker
   (Figma 101:281 trigger + 591:1382 menu). */

type TaskKind = "xapi" | "quiz" | "hands-on" | "file";

// Content Tags for Visibility — three tag types. Trade and Partnership draw
// their values from the B2B Management fields under Product Config; User Type is
// either unset (blank) or "B2B Only". Multiple tags of each type are allowed.
type ContentTagType = "trade" | "partnership" | "userType";

type ContentTag = {
  id: string;
  type: ContentTagType;
  value: string;
};

const USER_TYPE_VALUES = ["B2B Only"];

// Access Restriction (spec V1) — a Task can be gated behind other Tasks within
// the same Certification. The user must complete `all` or `any` one of the
// selected prerequisite Tasks; a prerequisite counts once it is Completed —
// except the ID Upload Task, which counts once the ID is In Review OR
// Completed (SEB, 2026-11-18): learners don't wait on the ID review.
type AccessRestriction = {
  enabled: boolean;
  mode: "all" | "any";
  taskIds: string[];
};

type CertTask = {
  id: string;
  name: string;
  kind: TaskKind;
  /** The Task's length as its row shows it ("12 mins"). Absent when the Task
   *  has none, and then the row names only its type. */
  duration?: string;
  restriction?: AccessRestriction;
  /** True when the Task needs a paid subscription — it can't be taken on the
   *  Free Trial. Surfaced as the row's "Requires Subscription" tag. Copied from
   *  the library Task, or answered in the Task wizard for one created here. */
  requiresSubscription?: boolean;
  /** The Certifications the underlying library Task already belongs to. A Task
   *  reused from the library can't be deleted outright (1246:2666) — only
   *  removed from this Course. Absent on a Task created here, which nothing
   *  else owns yet. */
  usedIn?: string[];
  /** A Task made here (the builder's Create New, or a CSV row with no library
   *  match): its Task-library record, filed in the library when the
   *  Certification is created or saved. Never stored on the Certification. */
  record?: Omit<Task, "id">;
};

// Every Task in the Certification, flattened (direct Course tasks + Lesson
// tasks). Used to populate the prerequisite picker — only same-Cert Tasks are
// eligible, which is exactly this list minus the Task being edited.
function flattenTasks(courses: CertCourse[]): CertTask[] {
  const out: CertTask[] = [];
  for (const co of courses) {
    for (const ch of co.children) {
      if (ch.kind === "task") out.push(ch.task);
      else out.push(...ch.lesson.tasks);
    }
  }
  return out;
}

/* ── Proctored Quizzes and the ID Upload Task (SEB, 2026-11-18) ──
   On desktop web a proctored Quiz runs in Safe Exam Browser, which needs the
   learner's ID on file first. So a proctored Quiz in a Certification is always
   gated behind the library's ID Upload Task: each one gets an ID Upload Task
   of its own as the Task right before it (inside the same Lesson, when it
   sits in one) and an Access Restriction naming it — so a Certification with
   several proctored Quizzes holds several ID Upload Tasks. The restriction modal pins that
   Task, and the Task can't be removed from the tree while it gates one. */

/** The library's ID Upload Task, when there is a live one. */
function idUploadLibraryTask(): Task | undefined {
  return getTasks().find((t) => isIdUpload(t) && !t.hidden);
}

/** True for the ID Upload Task in a Certification's tree (matched by name, as
 *  the tree stores library Tasks). */
function isIdUploadCertTask(t: Pick<CertTask, "name">): boolean {
  return t.name === idUploadLibraryTask()?.name;
}

/** A Quiz with Proctoring Required — answered in the Task wizard for one made
 *  here, else read off its library record. */
function isProctoredQuiz(t: CertTask): boolean {
  if (t.kind !== "quiz") return false;
  if (t.record) return !!t.record.proctoring;
  return !!getTasks().find((l) => l.name === t.name)?.proctoring;
}

/** The Tasks in `all` whose Access Restriction names `t`. */
function gatedBy(t: CertTask, all: CertTask[]): CertTask[] {
  return all.filter((q) => !!q.restriction?.enabled && q.restriction.taskIds.includes(t.id));
}

/** Why the ID Upload Task can't leave the tree right now, or `undefined` when
 *  it can: any Access Restriction here that names it holds it in place —
 *  removing it would leave that gate pointing at nothing. */
function idUploadPinReason(t: CertTask, all: CertTask[]): string | undefined {
  if (!isIdUploadCertTask(t)) return undefined;
  const gated = gatedBy(t, all);
  if (gated.length === 0) return undefined;
  return gated.some(isProctoredQuiz)
    ? "A proctored Quiz in this Certification needs it"
    : "Remove it from the Access Restriction first";
}

/** Give every proctored Quiz in the tree its own ID Upload Task, as the Task
 *  right before it — in the same Lesson, or straight in the Course for a
 *  loose Quiz — and gate the Quiz on that one. A Certification can hold
 *  several ID Upload Tasks, one per proctored Quiz. A Quiz already preceded by
 *  an ID Upload Task keeps it; any other is added. The Quiz's restriction
 *  keeps its other Tasks, with its own ID Upload Task leading (in place of any
 *  other ID Upload it named) and Unlocks When on All. Run whenever Tasks join
 *  the tree; a tree with nothing to change comes back as it was. */
function gateProctoredQuizzes(courses: CertCourse[]): CertCourse[] {
  const lib = idUploadLibraryTask();
  const all = flattenTasks(courses);
  if (!lib || !all.some(isProctoredQuiz)) return courses;
  const idUploadIds = new Set(all.filter(isIdUploadCertTask).map((t) => t.id));

  const gateOn = (q: CertTask, idId: string): CertTask => {
    const r = q.restriction?.enabled ? q.restriction : undefined;
    if (r && r.mode === "all" && r.taskIds[0] === idId && !r.taskIds.slice(1).some((id) => idUploadIds.has(id))) {
      return q;
    }
    const others = (r?.taskIds ?? []).filter((id) => id !== idId && !idUploadIds.has(id));
    return { ...q, restriction: { enabled: true, mode: "all", taskIds: [idId, ...others] } };
  };

  /* One sibling list: a Lesson's Tasks, or a Course's children (where a
     Lesson is a neighbour too, so a loose Quiz right after one still gets an
     ID Upload Task of its own). */
  function gateList<T>(items: T[], taskOf: (x: T) => CertTask | undefined, wrap: (t: CertTask) => T): T[] {
    const out: T[] = [];
    for (const item of items) {
      const q = taskOf(item);
      if (!q || !isProctoredQuiz(q)) {
        out.push(item);
        continue;
      }
      const prev = out.length > 0 ? taskOf(out[out.length - 1]) : undefined;
      let idTask = prev && isIdUploadCertTask(prev) ? prev : undefined;
      if (!idTask) {
        idTask = libraryTaskToCertTask(lib!);
        idUploadIds.add(idTask.id);
        out.push(wrap(idTask));
      }
      const gated = gateOn(q, idTask.id);
      out.push(gated === q ? item : wrap(gated));
    }
    return out;
  }

  return courses.map((co) => ({
    ...co,
    children: gateList<CourseChild>(
      co.children.map((ch) =>
        ch.kind === "lesson"
          ? {
              kind: "lesson" as const,
              lesson: {
                ...ch.lesson,
                tasks: gateList<CertTask>(ch.lesson.tasks, (t) => t, (t) => t),
              },
            }
          : ch,
      ),
      (ch) => (ch.kind === "task" ? ch.task : undefined),
      (task) => ({ kind: "task" as const, task }),
    ),
  }));
}

// Reorder a sibling list by moving the item with `fromId` to sit where `toId`
// currently is. `toIdx` is captured from the ORIGINAL list: dragging down lands
// the item just after the target, dragging up lands it just before — and, unlike
// an after-removal index, dropping onto the adjacent row is never a silent no-op.
function reorderList<T>(list: T[], fromId: string, toId: string, idOf: (t: T) => string): T[] {
  if (fromId === toId) return list;
  const fromIdx = list.findIndex((t) => idOf(t) === fromId);
  const toIdx = list.findIndex((t) => idOf(t) === toId);
  if (fromIdx < 0 || toIdx < 0) return list;
  const next = [...list];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

/* A proctored Quiz and the ID Upload Task right before it (the one its
   restriction names) move as one: dragging either carries both, and a drop
   never lands between them. A sibling list is read as units — that pair, or
   any single item — and reordered unit by unit, with reorderList's rule for
   which side of the target it lands on. Returns the units as [first, last]
   index pairs. */
function siblingUnits<T>(list: T[], taskOf: (x: T) => CertTask | undefined): [number, number][] {
  const units: [number, number][] = [];
  for (let i = 0; i < list.length; i++) {
    const a = taskOf(list[i]);
    const b = i + 1 < list.length ? taskOf(list[i + 1]) : undefined;
    const paired =
      !!a && !!b && isIdUploadCertTask(a) && isProctoredQuiz(b) && !!b.restriction?.enabled &&
      b.restriction.taskIds.includes(a.id);
    units.push(paired ? [i, ++i] : [i, i]);
  }
  return units;
}

function reorderUnits<T>(
  list: T[],
  fromId: string,
  toId: string,
  idOf: (t: T) => string,
  taskOf: (t: T) => CertTask | undefined,
): T[] {
  const units = siblingUnits(list, taskOf);
  const unitOf = (id: string) => {
    const at = list.findIndex((t) => idOf(t) === id);
    return units.findIndex(([a, b]) => at >= a && at <= b);
  };
  const from = unitOf(fromId);
  const to = unitOf(toId);
  if (from < 0 || to < 0 || from === to) return list;
  const blocks = units.map(([a, b]) => list.slice(a, b + 1));
  const [moved] = blocks.splice(from, 1);
  blocks.splice(to, 0, moved);
  return blocks.flat();
}

// Stable key for a Course child, whichever kind it is.
const childKey = (ch: CourseChild): string =>
  ch.kind === "task" ? ch.task.id : ch.lesson.id;

// Drag context: which sibling list ("scope") the in-flight item belongs to, its
// id, and where its grip sat when the drag began — a target below that lands
// the item AFTER itself, one above lands it before (see reorderList). Drops are
// only honoured within the same scope.
type DragCtx = { scope: string; id: string; top: number };

// Props for a draggable handle + its droppable row, wired to a shared drag state.
// `handle` goes on the DragDots grip; `target` goes on the row that can receive a
// drop. Only same-scope drags are accepted.
type DndProps = {
  handle: React.HTMLAttributes<HTMLElement> & { draggable: boolean };
  /** `data-drop` marks the block being dragged over — the side the item will
      land on — so CSS can draw the orange drop line there. */
  target: React.HTMLAttributes<HTMLElement> & { "data-drop"?: "before" | "after" };
};

const EyeOffIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a13.2 13.2 0 0 1-2.16 2.92M6.6 6.6A13.3 13.3 0 0 0 2 12s3.5 7 10 7a9.3 9.3 0 0 0 5.4-1.6" />
    <path d="M9.9 9.9a2.6 2.6 0 0 0 3.7 3.7" />
    <path d="M2 2l20 20" />
  </svg>
);

// Pencil (Figma I340:1516;7:3612) — opens a node's inline name/description
// editor. Now shared: see PencilIcon in icons.tsx.
type CertLesson = {
  id: string;
  nameEn: string;
  nameEs: string;
  descEn: string;
  descEs: string;
  hidden: boolean;
  tasks: CertTask[];
};

/** The four bilingual fields the Course/Lesson modal edits — everything else
    about a node (its children, hidden) is set from the tree, not the
    modal. Courses and Lessons carry the same four. */
type NodeDraft = Pick<CertLesson, "nameEn" | "nameEs" | "descEn" | "descEs">;

type CourseChild =
  | { kind: "task"; task: CertTask }
  | { kind: "lesson"; lesson: CertLesson };

type CertCourse = {
  id: string;
  nameEn: string;
  nameEs: string;
  descEn: string;
  descEs: string;
  expanded: boolean;
  hidden: boolean;
  children: CourseChild[];
  // Set when this Course was copied in from an imported Certification (the
  // "Create as Learning Plan" flow). New Course/Lesson entities are created, but
  // the Tasks inside are reused — see buildImportedCourses. By id only: the
  // name is read off the live record (certNameById).
  sourceCertId?: string;
};

/* ── Row-menu glyphs (Figma 1244:1831 / 1246:2642) ──
   Traced from the node's own exports, not swapped for lookalikes from the
   shared icon set: the app's TrashIcon has no ✕, its LockIcon is a stroked
   outline, and its EyeIcon isn't the slashed one the node uses for "Hide".
   Each is 16px with the node's 1.333 stroke; the transforms place the path
   where Figma insets it inside the 16px slot. ── */

// Edit (I1244:1833;7:3617) — pencil over its stroke.
const MenuEditIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.333">
    <g transform="translate(1.333 0.724)">
      <path d="M7.33333 3.60948L0.666667 10.2761V13.2761H3.66667L10.3333 6.60948M7.33333 3.60948L10.3333 6.60948M7.33333 3.60948L10 0.942809L13 3.94281L10.3333 6.60948" />
    </g>
  </svg>
);
// Hide (I1244:1907) — a SLASHED eye. The node draws this one against "Hide";
// the plain eye belongs to "Show".
const MenuHideIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.333" strokeLinecap="square">
    <path d="M8.78994 5.45067C9.20582 5.57903 9.58408 5.807 9.89184 6.11476C10.1996 6.42253 10.4276 6.80078 10.5559 7.21667M14.1959 10.19C14.6833 9.52477 15.0601 8.78527 15.3119 8C14.3246 4.90667 11.4259 2.66667 8.00594 2.66667C7.58549 2.66667 7.17394 2.69956 6.77127 2.76533M14.0059 14L2.00594 2M3.87794 3.872C2.37039 4.83613 1.24647 6.29603 0.699938 8C1.6866 11.0933 4.5846 13.3333 8.00527 13.3333C9.52527 13.3333 10.9413 12.8913 12.1333 12.128L3.87794 3.872ZM5.33927 8C5.33927 7.264 5.63794 6.59733 6.1206 6.11467L9.89127 9.886C9.51829 10.2589 9.04313 10.5128 8.52586 10.6156C8.00859 10.7184 7.47244 10.6655 6.98522 10.4637C6.49799 10.2618 6.08156 9.92 5.78859 9.48147C5.49562 9.04294 5.33925 8.52739 5.33927 8Z" />
  </svg>
);
// Show — the same eye without the slash, for a hidden node.
const MenuShowIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.333" strokeLinecap="square">
    <path d="M0.699938 8C1.6866 4.90667 4.5846 2.66667 8.00527 2.66667C11.4259 2.66667 14.3246 4.90667 15.3119 8C14.3246 11.0933 11.4259 13.3333 8.00527 13.3333C4.5846 13.3333 1.6866 11.0933 0.699938 8Z" />
    <path d="M10.6719 8C10.6719 9.47276 9.47803 10.6667 8.00527 10.6667C6.53251 10.6667 5.33861 9.47276 5.33861 8C5.33861 6.52724 6.53251 5.33333 8.00527 5.33333C9.47803 5.33333 10.6719 6.52724 10.6719 8Z" />
  </svg>
);
// Delete (I1244:1857;7:3404 / I1246:2667;7:3404) — a trash can with an ✕ across
// its body. The shared TrashIcon has no ✕, which is the difference.
const MenuDeleteIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.333" strokeLinecap="square">
    <g transform="translate(1.333 0.667)">
      <path d="M2 2.66667H11.3333M2 2.66667L2.33333 14H11L11.3333 2.66667M2 2.66667H0.666667M11.3333 2.66667H12.6667M8.55267 6.448L6.66667 8.33333M6.66667 8.33333L4.78133 10.2187M6.66667 8.33333L4.78133 6.448M6.66667 8.33333L8.55267 10.2187M4.33333 0.666667H9V2.66667H4.33333V0.666667Z" />
    </g>
  </svg>
);
// Access Restriction (Figma I1246:2660;7:3243) — a FILLED padlock with a slot
// across its body, traced from the node's own export. Not the app's stroked
// outline `LockIcon`, which is a different glyph.
const AccessRestrictionIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
    <path d="M4 6.66667H2.33333V14.6667H13.6667V6.66667H12V4.66667C12 3.6058 11.5786 2.58839 10.8284 1.83824C10.0783 1.08809 9.06087 0.666667 8 0.666667C6.93913 0.666667 5.92172 1.08809 5.17157 1.83824C4.42143 2.58839 4 3.6058 4 4.66667V6.66667ZM5.33333 4.66667C5.33333 3.95942 5.61429 3.28115 6.11438 2.78105C6.61448 2.28095 7.29276 2 8 2C8.70724 2 9.38552 2.28095 9.88562 2.78105C10.3857 3.28115 10.6667 3.95942 10.6667 4.66667V6.66667H5.33333V4.66667ZM6 11.3333V10H10V11.3333H6Z" />
  </svg>
);
// Remove (Figma I1246:2672;7:1804) — an X inside a ring. "Remove Task" takes
// the Task out of this Course; it does not delete the Task itself.
const RemoveCircleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.333" strokeLinecap="square">
    <g transform="translate(0.667 0.667)">
      <path d="M9.454 5.212L7.33333 7.33333M7.33333 7.33333L5.21133 9.45467M7.33333 7.33333L9.454 9.45467M7.33333 7.33333L5.21133 5.212M0.666667 7.33333C0.666667 3.65133 3.65133 0.666667 7.33333 0.666667C11.0153 0.666667 14 3.65133 14 7.33333C14 11.0153 11.0153 14 7.33333 14C3.65133 14 0.666667 11.0153 0.666667 7.33333Z" />
    </g>
  </svg>
);
// Padlock (Figma I356:1945;7:2434) — a filled 7.08×8.75 lock centred in a 10px
// slot. Leads the gate banner on a Task with an Access Restriction applied.
const RestrictionLockIcon = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor">
    <g transform="translate(1.458 0.417)">
      <path d="M1.04167 3.75H0V8.75H7.08333V3.75H6.04167V2.5C6.04167 1.83696 5.77828 1.20107 5.30943 0.732233C4.84059 0.263392 4.20471 0 3.54167 0C2.87863 0 2.24274 0.263392 1.7739 0.732233C1.30506 1.20107 1.04167 1.83696 1.04167 2.5V3.75ZM1.875 2.5C1.875 2.05797 2.05059 1.63405 2.36316 1.32149C2.67572 1.00893 3.09964 0.833333 3.54167 0.833333C3.98369 0.833333 4.40762 1.00893 4.72018 1.32149C5.03274 1.63405 5.20833 2.05797 5.20833 2.5V3.75H1.875V2.5ZM2.29167 6.66667V5.83333H4.79167V6.66667H2.29167Z" />
    </g>
  </svg>
);
// Draggable dot-grid handle (Figma "move" 340:1502 — the shared 2×4 glyph at
// 14px). Grab it to reorder siblings within the same list (Courses among
// Courses, a Course's Tasks/Lessons among themselves, a Lesson's Tasks among
// themselves). Handle props are supplied by the owning list. Course headers
// carry it inline; Lesson and Task rows park it in the card's left gutter,
// where it fades in on hover — the Figma rows have no grip at rest.
function DragDots({
  className = "",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { draggable?: boolean }) {
  return (
    <span className={`cert-grip ${className}`} title="Drag to reorder" {...props}>
      <DragHandleIcon />
    </span>
  );
}

// Tree-node IDs created during a session. The counter guards against collisions
// when several nodes are created within the same millisecond.
let nodeSeq = 0;
const nodeId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${nodeSeq++}`;

function newCourse(): CertCourse {
  return { id: nodeId("co"), nameEn: "", nameEs: "", descEn: "", descEs: "", expanded: true, hidden: false, children: [] };
}

function newConditionSet(): ConditionSet {
  return { id: nodeId("cs"), items: [] };
}

/** A Lesson holds at most this many Tasks (PRD-612; the backend enforces it
 *  too). A full Lesson's Add Tasks row greys out, and the Add Existing picker
 *  stops at the slots left. */
export const MAX_LESSON_TASKS = 10;
const LESSON_FULL_TIP = `This Lesson has ${MAX_LESSON_TASKS} Tasks, the most a Lesson can hold`;

function newLesson(): CertLesson {
  return { id: nodeId("le"), nameEn: "", nameEs: "", descEn: "", descEs: "", hidden: false, tasks: [] };
}

// Convert a Task from the library into the lightweight CertTask the tree stores.
function libraryTaskToCertTask(t: Task): CertTask {
  const kind = TASK_TYPE_TO_KIND[t.type];
  // Only a couple of seeded library Tasks carry a Time to Complete, so the
  // rest fall back to their type's sample length — the same fallback the
  // Certifications drawer (data/certPreview) uses.
  const duration = formatTaskDuration(t.timeToComplete) || DURATION_BY_KIND[kind];
  return { id: nodeId("t"), name: t.name, kind, duration, requiresSubscription: t.requiresSubscription, usedIn: t.usedIn };
}

// Maps a stored Task's display type onto the wizard's TaskKind (used for badges).
const TASK_TYPE_TO_KIND: Record<TaskType, TaskKind> = {
  xAPI: "xapi",
  Quiz: "quiz",
  "Hands-On Task": "hands-on",
  Resource: "file",
  // The ID Upload Task is a learner upload — the nearest badge is Hands-On.
  "ID Upload": "hands-on",
};

const DURATION_BY_KIND: Record<TaskKind, string> = {
  xapi: "10 mins",
  quiz: "15 mins",
  "hands-on": "30 mins",
  file: "5 mins",
};

// The library Tasks a Certification is built from. `usedIn` names a
// Certification by its full name or by a short alias ("NATE RTW"), so match
// through the shared resolver, not on the name alone. One with none falls back
// to the first few library Tasks, so a sample structure is never empty. A final
// exam goes last — after the Lesson, where a learner would meet it — rather
// than wherever the library happens to list it.
function associatedTasks(cert: Certification): Task[] {
  // The ID Upload Task is left out of the list; `gateProctoredQuizzes` adds one
  // right before each proctored Quiz, the only place it belongs.
  const matched = taskLibrary.filter(
    (t) => !isIdUpload(t) && t.usedIn.some((u) => CERT_BY_USEDIN.get(u)?.id === cert.id),
  );
  const list = matched.length > 0 ? matched : taskLibrary.slice(0, 4);
  return [...list.filter((t) => !t.finalExam), ...list.filter((t) => t.finalExam)];
}

// The seed Certifications store no structure, so for them (only) Edit and the
// preview panel populate plausible sample data: Tasks already associated with the Cert (by
// name or alias) become a Course with a Lesson, and the final-exam-like Task
// seeds one Completion Condition Set.
function buildSampleStructure(editing: Certification): {
  courses: CertCourse[];
  conditionSets: ConditionSet[];
} {
  const associated = associatedTasks(editing);

  const certTasks = associated.map(libraryTaskToCertTask);
  const lessonTasks = certTasks.slice(0, Math.min(3, certTasks.length));
  const looseTasks = certTasks.slice(lessonTasks.length);
  // Sample data shows a gated Task too: with two or more in the Lesson, the
  // last one opens only once the first is completed ("Not Available Unless").
  if (lessonTasks.length >= 2) {
    const last = lessonTasks.length - 1;
    lessonTasks[last] = {
      ...lessonTasks[last],
      restriction: { enabled: true, mode: "all", taskIds: [lessonTasks[0].id] },
    };
  }

  const course: CertCourse = {
    id: nodeId("co"),
    nameEn: `${editing.name} Coursework`,
    nameEs: "",
    descEn: `Core lessons and tasks for ${editing.name}.`,
    descEs: "",
    expanded: true,
    hidden: false,
    children: [
      {
        kind: "lesson",
        lesson: {
          id: nodeId("le"),
          nameEn: "Core Concepts",
          nameEs: "",
          descEn: "",
          descEs: "",
          hidden: false,
          tasks: lessonTasks,
        },
      },
      ...looseTasks.map((task) => ({ kind: "task" as const, task })),
    ],
  };

  // Prefer a Task flagged as the final exam, else a Quiz, else the first Task.
  const finalTask =
    associated.find((t) => t.finalExam) ??
    associated.find((t) => t.type === "Quiz") ??
    associated[0];

  const conditionSets: ConditionSet[] = finalTask
    ? [
        {
          id: nodeId("cs"),
          items: [
            { kind: "task", id: nodeId("it"), name: finalTask.name, taskKind: TASK_TYPE_TO_KIND[finalTask.type] },
          ],
        },
      ]
    : [];

  // A seed Certification's proctored final exam sits behind the ID Upload Task.
  return { courses: gateProctoredQuizzes([course]), conditionSets };
}

// Build the Course(s) a single imported Certification contributes to a Learning
// Plan. Source Certs don't persist their real Course breakdown, so we synthesize
// one Course carrying the Cert's name and description (the same sample approach
// buildSampleStructure uses), tagged with its origin. Tasks are pulled from the
// library and REUSED — no new Tasks are created (spec 2.3.2 Reusability).
function buildImportedCourses(cert: Certification): CertCourse[] {
  // A Certification with a stored tree (created or saved this session) hands
  // over its real Courses. Courses and Lessons are new nodes; the Tasks are
  // the same Tasks under fresh tree ids, restrictions remapped to match.
  if (cert.courses?.length) {
    const ids = new Map<string, string>();
    const taskId = (old: string) => {
      if (!ids.has(old)) ids.set(old, nodeId("t"));
      return ids.get(old)!;
    };
    const copyTask = (t: CertTask): CertTask => ({
      ...t,
      id: taskId(t.id),
      restriction: t.restriction && { ...t.restriction, taskIds: t.restriction.taskIds.map(taskId) },
    });
    return cert.courses.map((co) => ({
      ...co,
      id: nodeId("co"),
      sourceCertId: cert.id,
      children: co.children.map((ch): CourseChild =>
        ch.kind === "task"
          ? { kind: "task", task: copyTask(ch.task) }
          : { kind: "lesson", lesson: { ...ch.lesson, id: nodeId("le"), tasks: ch.lesson.tasks.map(copyTask) } },
      ),
    }));
  }
  const associated = associatedTasks(cert);

  const certTasks = associated.map(libraryTaskToCertTask);
  const lessonTasks = certTasks.slice(0, Math.min(3, certTasks.length));
  const looseTasks = certTasks.slice(lessonTasks.length);
  // Sample data shows a gated Task too: with two or more in the Lesson, the
  // last one opens only once the first is completed ("Not Available Unless").
  if (lessonTasks.length >= 2) {
    const last = lessonTasks.length - 1;
    lessonTasks[last] = {
      ...lessonTasks[last],
      restriction: { enabled: true, mode: "all", taskIds: [lessonTasks[0].id] },
    };
  }

  const course: CertCourse = {
    id: nodeId("co"),
    nameEn: cert.name,
    nameEs: "",
    descEn: cert.description ?? "",
    descEs: "",
    expanded: true,
    hidden: false,
    sourceCertId: cert.id,
    children: [
      {
        kind: "lesson",
        lesson: {
          id: nodeId("le"),
          nameEn: "Core Concepts",
          nameEs: "",
          descEn: "",
          descEs: "",
          hidden: false,
          tasks: lessonTasks,
        },
      },
      ...looseTasks.map((task) => ({ kind: "task" as const, task })),
    ],
  };

  return [course];
}

// A checked CSV Upload (data/certImport.ts) as the tree's own nodes. A row whose
// name is already in the Task library reuses that Task, exactly as "Add
// Existing Task" would; any other row is a new Task of its type, as "Create
// New" makes one — no length until one is set, nothing else owns it yet.
function coursesFromImport(imported: ImportedCertCourse[]): CertCourse[] {
  const toTask = (t: ImportedCertTask): CertTask => {
    if (t.libraryTask) return libraryTaskToCertTask(t.libraryTask);
    const kind = TASK_TYPE_TO_KIND[t.type];
    // A new Task, so it is filed in the Task library with the Certification.
    const stamp = todayLabel();
    return {
      id: nodeId("t"),
      name: t.name,
      kind,
      requiresSubscription: true,
      record: {
        name: t.name,
        type: t.type,
        usedIn: [],
        createdBy: "SkillCat",
        requiresSubscription: true,
        hidden: false,
        visibility: "Visible · published",
        dateCreated: stamp,
        dateModified: stamp,
      },
    };
  };
  return imported.map((co) => ({
    ...newCourse(),
    nameEn: co.nameEn,
    nameEs: co.nameEs,
    descEn: co.descEn,
    descEs: co.descEs,
    children: co.children.map((ch): CourseChild =>
      ch.kind === "task"
        ? { kind: "task", task: toTask(ch.task) }
        : {
            kind: "lesson",
            lesson: {
              ...newLesson(),
              nameEn: ch.lesson.nameEn,
              nameEs: ch.lesson.nameEs,
              descEn: ch.lesson.descEn,
              descEs: ch.lesson.descEs,
              tasks: ch.lesson.tasks.map(toTask),
            },
          },
    ),
  }));
}

// Completion model — spec 7.3.7.1. A Certification completes when ANY one
// Condition Set is satisfied in full (Condition Sets are OR'd). Within a
// Condition Set, ALL items must be completed (items are AND'd — there is no
// any/all toggle). A Condition Set can hold any mix of item types.
type CompletionItem =
  | { kind: "task"; id: string; name: string; taskKind: TaskKind }
  | { kind: "quiz-section"; id: string; name: string; quizName: string }
  // A required Certification, by id (`certId`); `id` is the item's node id.
  // Its name is always read off the live record (`itemName`), so a rename
  // shows here too.
  | { kind: "cert"; id: string; certId: string };

/** A requirement's display name — a Certification's comes from the live record. */
function itemName(item: CompletionItem): string {
  return item.kind === "cert" ? certNameById(item.certId) : item.name;
}

type ConditionSet = {
  id: string;
  items: CompletionItem[];
};

type WizardData = {
  nameEn: string;
  nameEs: string;
  descEn: string;
  descEs: string;
  thumbnail: PickedImage | null;
  timeValue: string;
  timeUnit: TimeUnit;
  careerStage: CareerStage | "";
  // Type is optional — "None" is a real value, not a placeholder.
  type: CertType | "";
  ceus: string;
  industries: string[];

  // Additional Info › Announcement (PRD-616): a short banner on the Path and
  // the longer pop-up text in its description modal, both rich text.
  bannerEn: string;
  bannerEs: string;
  popupEn: string;
  popupEs: string;
  keywordsEn: string;
  keywordsEs: string;

  // Deep Link (spec §19). Every Certification has exactly one Deep Link, keyed by
  // a URL slug. `slugCustom` tracks whether the Admin overrode the auto-generated
  // slug; while false the slug follows the Certification name.
  slug: string;
  slugCustom: boolean;

  courses: CertCourse[];

  // Certifications merged into this one via "Create as Learning Plan", in the
  // order learners progress through them. Drives the imported Courses and the
  // single completion Condition Set. Certification ids.
  importedCerts: string[];

  conditionSets: ConditionSet[];

  visibility: Visibility;
  accessType: AccessType;
  consumableProgress: ConsumableProgress;
  priceIds: PriceIds;
  contentTags: ContentTag[];
};

// Everything starts blank when creating a new Certification. Type defaults to
// "unit"; career stage starts unset (a Cert may have no career stage).
/* ─────────────────  Deep Link slugs (spec §19)  ───────────────── */

/** Stable empty set — keeps `missing` referentially stable before any publish. */
const EMPTY_KEYS: ReadonlySet<string> = new Set();

// Reserved paths that can't be used as a Certification slug — App Page Deep Links
// (§19.3.4) plus platform keywords (§19.3.5). Matched case-insensitively.
const RESERVED_SLUGS = new Set(
  [
    "reupload-id",
    "login",
    "home",
    "portfolio",
    "signup",
    "register",
    "settings",
    "admin",
    "dashboard",
    "certifications",
    "certification",
    "path",
    "profile",
    "logout",
  ].map((s) => s.toLowerCase()),
);


// Slugs already taken by the live Certifications (case-insensitive), excluding
// the one being edited so re-saving its own slug isn't flagged as a duplicate.
function takenSlugs(excludeId?: string): Set<string> {
  const taken = new Set<string>();
  for (const c of getLiveCerts()) {
    if (excludeId && c.id === excludeId) continue;
    taken.add(certSlug(c).toLowerCase());
  }
  return taken;
}

// Validate a slug (§19.3.5). Returns an error message, or null when valid.
function validateSlug(slug: string, excludeId?: string): string | null {
  if (!slug.trim()) return "Enter a slug or leave it to auto-generate.";
  if (!/^[A-Za-z0-9_-]+$/.test(slug))
    return "Only letters, numbers, dashes, and underscores are allowed.";
  if (RESERVED_SLUGS.has(slug.toLowerCase()))
    return `"${slug}" is a reserved keyword and can't be used.`;
  if (takenSlugs(excludeId).has(slug.toLowerCase()))
    return "Another Certification already uses this slug.";
  return null;
}

/** The slug the wizard will save: the typed one once customised, else the
 *  name's. */
function effectiveSlugOf(d: Pick<WizardData, "slug" | "slugCustom" | "nameEn">): string {
  return d.slugCustom ? d.slug : slugify(d.nameEn);
}

/** `base`, or `base-2`, `base-3`… — the first one no live Certification uses.
 *  A restored backup takes one, since its own slug belongs to the original. */
function uniqueSlug(base: string): string {
  const taken = takenSlugs();
  const root = base || "Certification";
  if (!taken.has(root.toLowerCase())) return root;
  let n = 2;
  while (taken.has(`${root}-${n}`.toLowerCase())) n++;
  return `${root}-${n}`;
}

const BLANK_DATA: WizardData = {
  nameEn: "",
  nameEs: "",
  descEn: "",
  descEs: "",
  thumbnail: null,
  timeValue: "",
  timeUnit: "hours",
  careerStage: "",
  type: "",
  ceus: "",
  industries: [],

  bannerEn: "",
  bannerEs: "",
  popupEn: "",
  popupEs: "",
  keywordsEn: "",
  keywordsEs: "",

  slug: "",
  slugCustom: false,

  courses: [],

  importedCerts: [],

  conditionSets: [],

  visibility: "visible",
  accessType: "open",
  // Preserve is the safe default; Reset is opted into per the OSHA case.
  consumableProgress: "preserve",
  priceIds: newPriceIds(),
  contentTags: [],
};

// The list record doesn't store a paid Certification's store Product IDs
// either, so like its structure they're plausible sample values: bundle-style
// IDs for the two stores, Stripe-shaped ones for the two Stripe prices.
function samplePriceIds(cert: Certification): PriceIds {
  const slug = slugify(cert.name).toLowerCase();
  return {
    appleB2c: `com.skillcat.cert.${slug}`,
    googleB2c: `cert_${slug}`,
    stripeB2c: samplePriceId(`${cert.id}-b2c`),
    stripeB2b: samplePriceId(`${cert.id}-b2b`),
  };
}

// The record's tags as the Audience step's three fields: its "B2B Companies
// Only" tag is the User Type value, and the rest split into Trades and
// Partnerships.
function recordContentTags(tags: string[] | undefined): ContentTag[] {
  const out: ContentTag[] = [];
  if (tags?.includes(AUDIENCE_B2B_ONLY)) {
    out.push({ id: "ct-userType-0", type: "userType", value: USER_TYPE_VALUES[0] });
  }
  pickTags(tags, TRADE_TAGS).forEach((value, i) =>
    out.push({ id: `ct-trade-${i}`, type: "trade", value }),
  );
  pickTags(tags, PARTNERSHIP_TAGS).forEach((value, i) =>
    out.push({ id: `ct-partnership-${i}`, type: "partnership", value }),
  );
  return out;
}

/* The inverse of buildInitialData, for a create: the list record the wizard's
   data describes. The record keeps one Industry path (its `industry` is a
   string); the first tagged one is it. Dates are today in the seed's own
   "Oct 01, 2026" form, so the new row sorts and reads like the rest. */
const STAGE_LABELS: Record<CareerStage, RecordCareerStage> = {
  "pre-apprentice": "Pre-Apprentice",
  apprentice: "Apprentice",
  journeyman: "Journeyman",
  master: "Master",
};
const TYPE_LABELS: Record<CertType, RecordCertType> = {
  unit: "Unit",
  credential: "Credential",
  program: "Program",
  bundle: "Bundle",
};
function todayLabel(): string {
  const d = new Date();
  return `${MONTHS_3[d.getMonth()]} ${String(d.getDate()).padStart(2, "0")}, ${d.getFullYear()}`;
}
/** The Audience step's fields as the record's flat tag list. */
function recordTags(contentTags: ContentTag[]): string[] {
  return contentTags.map((t) => (t.type === "userType" ? AUDIENCE_B2B_ONLY : t.value));
}
function toCertRecord(d: WizardData): Omit<Certification, "id"> {
  const today = todayLabel();
  const tags = recordTags(d.contentTags);
  const splitKeywords = (s: string) =>
    s
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
  const keywords = splitKeywords(d.keywordsEn);
  const keywordsEs = splitKeywords(d.keywordsEs);
  return {
    name: d.nameEn.trim(),
    industries: d.industries,
    ceus: d.ceus.trim(),
    tasks: flattenTasks(d.courses).length,
    createdBy: "SkillCat",
    description: d.descEn || undefined,
    timeToComplete: d.timeValue ? { value: Number(d.timeValue), unit: d.timeUnit } : undefined,
    dateCreated: today,
    dateModified: today,
    visibility: d.visibility === "visible" ? "Visible" : "Hidden",
    careerStage: d.careerStage ? STAGE_LABELS[d.careerStage] : undefined,
    type: d.type ? TYPE_LABELS[d.type] : undefined,
    payment:
      d.accessType === "consumable"
        ? "Consumable"
        : d.accessType === "non-consumable"
          ? "Non-consumable"
          : undefined,
    resetsProgress: d.accessType === "consumable" && d.consumableProgress === "reset",
    keywords: keywords.length ? keywords : undefined,
    tags: tags.length ? tags : undefined,
    /* Every key below is written even when blank, so a save over an existing
       record clears what the form cleared (a removed Thumbnail stays removed)
       instead of the old value surviving the spread. */
    thumbnail: d.thumbnail?.url,
    thumbnailFile: d.thumbnail
      ? { name: d.thumbnail.name, size: d.thumbnail.size, ext: d.thumbnail.ext }
      : undefined,
    nameEs: d.nameEs.trim() || undefined,
    descriptionEs: d.descEs || undefined,
    announcementBanner: d.bannerEn || undefined,
    announcementBannerEs: d.bannerEs || undefined,
    // No banner, no pop-up: the pop-up opens from the banner (PRD-616).
    announcementPopup: (hasBanner(d) && d.popupEn) || undefined,
    announcementPopupEs: (hasBanner(d) && d.popupEs) || undefined,
    keywordsEs: keywordsEs.length ? keywordsEs : undefined,
    slug: effectiveSlugOf(d),
    priceIds: d.accessType === "open" ? undefined : { ...d.priceIds },
    courses: storedCourses(d.courses),
    // An empty Condition Set would be satisfied by nothing at all, so only
    // the ones holding a requirement are kept.
    conditionSets: d.conditionSets.filter((cs) => cs.items.length > 0),
    importedCerts: d.importedCerts.length ? d.importedCerts : undefined,
  };
}

/** The tree as the record keeps it: the same nodes, minus each new Task's
 *  library record (filed in the Task library on save, not kept here). */
function storedCourses(courses: CertCourse[]): CertCourse[] {
  const strip = (t: CertTask): CertTask => {
    if (!t.record) return t;
    const { record: _record, ...rest } = t;
    return rest;
  };
  return courses.map((co) => ({
    ...co,
    children: co.children.map((ch): CourseChild =>
      ch.kind === "task"
        ? { kind: "task", task: strip(ch.task) }
        : { kind: "lesson", lesson: { ...ch.lesson, tasks: ch.lesson.tasks.map(strip) } },
    ),
  }));
}

/** The Tasks made in this wizard that aren't in the Task library yet, as
 *  library records naming the Certification they belong to. */
function newLibraryTasks(d: WizardData): Omit<Task, "id">[] {
  const certName = d.nameEn.trim();
  return flattenTasks(d.courses).flatMap((t) =>
    t.record
      ? [{ ...t.record, name: t.name, usedIn: certName ? [certName] : [], requiresSubscription: t.requiresSubscription ?? t.record.requiresSubscription }]
      : [],
  );
}

// When editing, prefill every field the Certification record carries. The seed
// stores no structure (Courses, completion) or Product IDs, so for those
// Certifications plausible sample data stands in.
/** A saved image URL as the upload field's picked file: the file name off
 *  the URL (a bundled asset carries a hash, dropped here). The seed keeps no
 *  byte size, so that reads 0. */
function savedImage(url: string): PickedImage {
  const file = url.split("/").pop()?.split("?")[0] ?? "thumbnail";
  const ext = file.includes(".") ? file.split(".").pop()!.toLowerCase() : "";
  const name = file.replace(/-[A-Za-z0-9_-]{8}(\.[a-z0-9]+)$/i, "$1");
  return { name, size: 0, ext, url };
}

function buildInitialData(editing?: Certification, restored = false): WizardData {
  // A new Certification opens on zero Courses — the Add Tasks step greets it
  // with "Create your first Course" rather than a pre-made "Untitled Course".
  // The Condition Set is still seeded, empty: the Admin fills it from
  // "+ Add Requirement".
  if (!editing) return { ...BLANK_DATA, conditionSets: [newConditionSet()] };
  const vis = editing.visibility ?? "Visible";
  // The stored tree and criteria when the record has them (created or saved
  // this session, or a backup of one); the seed has neither, so it opens on
  // sample structure.
  const sample = editing.courses ? null : buildSampleStructure(editing);
  const savedSets = editing.conditionSets ?? sample?.conditionSets ?? [];
  return {
    ...BLANK_DATA,
    // A tree saved before the ID Upload rule picks up its ID Upload Tasks too.
    courses: editing.courses ? gateProctoredQuizzes(editing.courses) : sample!.courses,
    // Never zero sets: an empty one is somewhere to add the first requirement.
    conditionSets: savedSets.length ? savedSets : [newConditionSet()],
    importedCerts: editing.importedCerts ?? [],
    nameEn: editing.name,
    nameEs: editing.nameEs ?? "",
    descEn: editing.description ?? "",
    descEs: editing.descriptionEs ?? "",
    bannerEn: editing.announcementBanner ?? "",
    bannerEs: editing.announcementBannerEs ?? "",
    popupEn: editing.announcementPopup ?? "",
    popupEs: editing.announcementPopupEs ?? "",
    keywordsEs: (editing.keywordsEs ?? []).join(", "),
    timeValue: editing.timeToComplete ? String(editing.timeToComplete.value) : "",
    timeUnit: editing.timeToComplete?.unit ?? BLANK_DATA.timeUnit,
    industries: editing.industries,
    ceus: editing.ceus ?? "",
    careerStage: editing.careerStage
      ? (editing.careerStage.toLowerCase() as CareerStage)
      : "",
    type: editing.type ? (editing.type.toLowerCase() as CertType) : "",
    keywordsEn: (editing.keywords ?? []).join(", "),
    // The record's saved Thumbnail, so Edit and the preview panel's Overview
    // both see the picture its head shows.
    thumbnail: editing.thumbnail
      ? { ...savedImage(editing.thumbnail), ...editing.thumbnailFile }
      : null,
    // An existing Certification already has a live, persisted Deep Link slug
    // — its stored one, which a rename doesn't change. A restored backup is a
    // new Certification, and its slug belongs to the original, so it takes the
    // first free variant.
    slug: restored ? uniqueSlug(certSlug(editing)) : certSlug(editing),
    slugCustom: true,
    // Archived is a separate flag, so Visibility is the record's own.
    // Retiring one is its own full-page flow off the row menu
    // (ArchiveCertificationPage), not a step in here.
    visibility: vis === "Visible" ? "visible" : "hidden",
    // The paywall and the audience tags the record carries — without these a
    // paid or B2B-only Certification opened as free and open to everyone.
    accessType:
      editing.payment === "Consumable"
        ? "consumable"
        : editing.payment === "Non-consumable"
          ? "non-consumable"
          : "open",
    consumableProgress: editing.resetsProgress ? "reset" : "preserve",
    priceIds: editing.priceIds
      ? { ...editing.priceIds }
      : editing.payment
        ? samplePriceIds(editing)
        : newPriceIds(),
    contentTags: recordContentTags(editing.tags),
  };
}

const STEPS: { id: string; label: string; sub: string; desc: string; tip?: string }[] = [
  { id: "details", label: "Details", sub: "Name, description, metadata", desc: "Name, describe, and tag this Certification." },
  { id: "additional", label: "Additional Info", sub: "Announcement, CEUs, keywords", desc: "Add an announcement, CEUs awarded on completion, and search keywords." },
  { id: "tasks", label: "Add Tasks", sub: "Courses, lessons, and tasks", desc: "Build this Certification's structure: Courses contain Lessons (optional) and Tasks. Tasks can be pulled from the Task library or created fresh — newly created Tasks are added to the library too." },
  { id: "completion", label: "Completion", sub: "How completion is determined", desc: "Define how this Certification is completed. Add Condition Sets — satisfying any one completes the Cert; every item within a set is required." },
  { id: "paywall", label: "Paywall", sub: "Access type and Product IDs", desc: "Control how this Certification is purchased — the access type, its store Product IDs, and what happens to progress on repurchase." },
  {
    id: "scope",
    label: "Audience",
    sub: "Who can see this Certification",
    desc: "Restricts this Certification to specific B2B companies. Leave this step untouched for public content — anything you set here hides the Certification from B2C users.",
    tip: "Every filter you set narrows the audience. A company must match all the filters you set (Audience, Trade and Partnership). Within a single filter, matching one value is enough — content tagged Residential HVAC and Commercial HVAC is visible to a company in either.",
  },
];

/** Announcement Pop-Up Text is only offered once the Banner Text has its
 *  English half (EN is the required half of a bilingual pair). */
function hasBanner(d: Pick<WizardData, "bannerEn">): boolean {
  return d.bannerEn.trim() !== "";
}

/* What each mandatory field is called in the tooltip on the disabled Create
   Certification button — the gap keys `collectMissing` returns are internal. */
const REQUIRED_FIELD_LABELS: Record<string, string> = {
  name: "Name",
  courses: "Courses",
  completion: "Completion Criteria",
  nameLimit: limitLabel("Name", NAME_MAX),
  descLimit: limitLabel("Description", DESCRIPTION_MAX),
  bannerLimit: limitLabel("Banner Text", BANNER_TEXT_MAX),
  popupLimit: limitLabel("Pop-Up Text", DESCRIPTION_MAX),
  keywordsLimit: limitLabel("Keywords", NAME_MAX),
  slug: "Deep Link",
};

type Props = {
  onClose: () => void;
  /** A finished create: the new record, minus the id the list assigns. Fired
   *  from the Industries modal that ends the flow, so the tagged Industries
   *  ride along — then `onClose` lands on the Certifications table, where the
   *  Setup banner, pill and card take over the rest of the setup. */
  onCreate?: (cert: Omit<Certification, "id">) => void;
  editingCert?: Certification;
  /** Save Changes on an edit: the record with the form applied over it (id,
   *  author and creation date kept). */
  onSave?: (cert: Certification) => void;
  /** A checked CSV Upload — the new Certification opens with its Courses,
   *  Lessons, and Tasks already built. */
  imported?: CertImportReport;
  /** A record read back from a backup file (Upload Backup) — the wizard
   *  opens filled from it, as a new Certification. */
  restored?: Certification;
  /** A question made inside a new Quiz Task's Questions step — filed in the
   *  Question Bank (passed through to the Task wizard). */
  onQuestionCreated?: (q: Question) => void;
  /** Tasks made inside the builder (Create New, or new CSV rows): filed in
   *  the Task library when the Certification is created or saved. */
  onTasksCreated?: (tasks: Omit<Task, "id">[]) => void;
};

/* The wizard's toast, reachable from the builder's nested rows and modals
   (Course, Lesson, Task, Access Restriction) without threading a prop
   through every level. */
const CertToast = createContext<(label: string) => void>(() => {});

export function NewCertificationWizard({ onClose, onCreate, onSave, editingCert, imported, restored, onQuestionCreated, onTasksCreated }: Props) {
  const t = useDsText();
  const isEditing = !!editingCert;
  const steps = STEPS;
  const [step, setStep] = useState(0);
  const [data, setData] = useState<WizardData>(() => {
    const initial = buildInitialData(editingCert ?? restored, !editingCert && !!restored);
    return imported ? { ...initial, courses: gateProctoredQuizzes(coursesFromImport(imported.courses)) } : initial;
  });
  // The CSV Upload's acknowledgment — the Question Bank raises the same toast
  // when its bulk upload lands. Stable `onDone`, so typing into the Details
  // step (a re-render per keystroke) doesn't keep restarting its timer.
  const [toast, toastNode] = useToast(
    imported
      ? `${imported.rows.length} ${imported.rows.length === 1 ? "Task" : "Tasks"} Imported`
      : restored
        ? "Backup Restored"
        : null,
  );
  const [splitTask, setSplitTask] = useState<{ courseId: string; lessonId?: string; taskType: TaskTypeKey } | null>(null);
  // Where the "Add Existing Task" library picker will drop its Tasks, or null
  // while the picker is closed.
  const [existingPicker, setExistingPicker] = useState<{ courseId: string; lessonId?: string } | null>(null);
  // Task slots left in the Lesson the picker adds to; null for a loose Task.
  const lessonSlotsLeft = (() => {
    if (!existingPicker?.lessonId) return null;
    const co = data.courses.find((c) => c.id === existingPicker.courseId);
    const ch = co?.children.find((c) => c.kind === "lesson" && c.lesson.id === existingPicker.lessonId);
    const n = ch?.kind === "lesson" ? ch.lesson.tasks.length : 0;
    return Math.max(0, MAX_LESSON_TASKS - n);
  })();
  const [previewTask, setPreviewTask] = useState<Task | null>(null);
  // Closing the picker drops its preview with it.
  useEffect(() => {
    if (!existingPicker) setPreviewTask(null);
  }, [existingPicker]);
  // Completion criteria start locked when editing an existing Certification —
  // unlocking requires acknowledging that completion data will be reset.
  const [completionUnlocked, setCompletionUnlocked] = useState(false);
  // Set once a publish has been attempted, so the rail and the fields only start
  // flagging gaps after the admin has said they're done.
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  // Fields clicked into and out of, and the furthest step opened — with the
  // attempt flag, what lets a gap show (fieldFlags.tsx).
  const { touched, touch } = useTouchedKeys();
  const movedPast = useMovedPast(step);
  // Open once the Certification exists — Industries are tagged after creation,
  // not as a Details field.
  const [showIndustries, setShowIndustries] = useState(false);
  /* The wizard as it opened. Anything the admin touches makes `dirty` true,
     which is what decides whether leaving stops to ask (the shared
     LeaveGuard): an untouched wizard closes straight away rather than nagging
     about nothing. An imported structure is work already done, so it counts
     against the empty wizard — leaving asks before throwing a CSV's Courses
     away. There is no draft to fall back on. */
  const pristine = useRef(
    imported ? { ...data, courses: [] } : restored ? buildInitialData() : data,
  );
  const dirty = draftKey(data) !== draftKey(pristine.current);
  const guard = useLeaveGuard(dirty, { noun: "Certification", creating: !isEditing });
  const requestClose = () => guard(onClose);

  const update = (patch: Partial<WizardData>) => setData((d) => ({ ...d, ...patch }));

  // Wheel-past-the-edge step navigation, shared with every other wizard.
  const lastStep = steps.length - 1;
  const gate = useEdgeLineGate({ step, setStep, lastStep });
  // The step pane scrolls, so jumping to a flagged field has to take the view
  // back to the top — otherwise a same-step jump looks like nothing happened
  // (gate.goStep no-ops when the step doesn't actually change).
  function goStep(i: number) {
    gate.goStep(i);
    gate.scrollRef.current?.scrollTo({ top: 0 });
  }

  const stepIndex = useCallback(
    (id: string) => Math.max(0, steps.findIndex((s) => s.id === id)),
    [steps],
  );

  /* Every mandatory field in the wizard — the ones drawn with a red asterisk —
     paired with the step that owns it, so a failed publish can jump to the
     first one. */
  const collectMissing = useCallback(
    (d: WizardData) => {
      const gaps: { step: number; key: string; label?: string }[] = [];
      if (!d.nameEn.trim()) gaps.push({ step: stepIndex("details"), key: "name" });
      /* Soft character limits (data/fieldLimits.ts): a field past its limit
         blocks creating like an empty mandatory one, on the step that owns it. */
      if (isOver(NAME_MAX, d.nameEn, d.nameEs)) gaps.push({ step: stepIndex("details"), key: "nameLimit" });
      if (isOver(DESCRIPTION_MAX, d.descEn, d.descEs)) {
        gaps.push({ step: stepIndex("details"), key: "descLimit" });
      }
      if (isOver(BANNER_TEXT_MAX, d.bannerEn, d.bannerEs)) {
        gaps.push({ step: stepIndex("additional"), key: "bannerLimit" });
      }
      if (hasBanner(d) && isOver(DESCRIPTION_MAX, d.popupEn, d.popupEs)) {
        gaps.push({ step: stepIndex("additional"), key: "popupLimit" });
      }
      if (isOver(NAME_MAX, d.keywordsEn, d.keywordsEs)) {
        gaps.push({ step: stepIndex("additional"), key: "keywordsLimit" });
      }
      /* The Deep Link slug (§19.3.5): an invalid, reserved or taken slug
         blocks creating, like the field error says. An auto slug on an empty
         name is the Name gap's to report. */
      const slug = effectiveSlugOf(d);
      if ((slug || d.slugCustom) && validateSlug(slug, editingCert?.id)) {
        gaps.push({ step: stepIndex("additional"), key: "slug" });
      }
      // A Condition Set with no items completes nothing, so an empty-handed
      // Completion step counts as missing either way.
      // The builder tolerates an empty Certification — you can delete your way
      // down to no Courses at all — but creating one needs at least a Course,
      // and nothing blank in it: no empty Course, no empty Lesson.
      if (d.courses.length === 0) gaps.push({ step: stepIndex("tasks"), key: "courses" });
      for (const n of emptyNodes(d.courses)) {
        gaps.push({ step: stepIndex("tasks"), key: n.key, label: n.label });
      }
      // At least one Condition Set with a requirement, and no more than the
      // cap (the Add Condition Set button stops there too).
      if (
        !d.conditionSets.some((cs) => cs.items.length > 0) ||
        d.conditionSets.length > MAX_CONDITION_SETS
      ) {
        gaps.push({ step: stepIndex("completion"), key: "completion" });
      }
      return gaps.sort((a, b) => a.step - b.step);
    },
    [stepIndex, editingCert?.id],
  );

  /* Every mandatory field still empty, right now — the gate on the footer's
     create button. Re-derived each render, so filling the last one enables the
     button on the keystroke rather than on the next attempt. */
  const gaps = useMemo(() => collectMissing(data), [collectMissing, data]);
  const canPublish = gaps.length === 0;
  /* Editing with nothing changed: Save Changes has nothing to save, so it
     stays dimmed until something differs from the opening snapshot. */
  const unchanged = isEditing && !dirty;
  const canSave = canPublish && !unchanged;

  /* The gaps that SHOW (fieldFlags.tsx): clicked into and out of, on a step
     already moved past, or every one after a blocked publish. Live — a field
     stops flagging the moment it's filled. */
  const missing = useMemo(() => {
    const out = new Set<string>();
    for (const g of gaps) {
      if (attemptedSubmit || movedPast(g.step) || touched.has(g.key)) out.add(g.key);
    }
    return out.size === 0 ? EMPTY_KEYS : out;
  }, [gaps, attemptedSubmit, movedPast, touched]);

  /* What the unavailable Create Certification button says on hover: the fields
     holding it back, each with the step that owns it. Without this the button
     is just dim — the admin has no way to tell what is left. */
  const blockedTip = canSave
    ? undefined
    : canPublish
    ? NO_CHANGES_TIP
    : [
        "Fill in every required field to create this Certification:",
        ...gaps.map(
          (g) => `• ${g.label ?? REQUIRED_FIELD_LABELS[g.key] ?? g.key} — ${steps[g.step].label}`,
        ),
      ].join("\n");

  /** Steps that still hold an empty mandatory field. */
  const gapSteps = useMemo(() => new Set(gaps.map((g) => g.step)), [gaps]);

  /* The rail's error state. A step flags "needs input" once you've moved past
     it — or skipped it from the rail — with a mandatory field still empty; a
     publish attempt flags every gap, steps you never opened included. */
  const stepStatuses = useWizardStepStatuses({
    step,
    count: steps.length,
    incomplete: (i) => gapSteps.has(i),
    flagAll: attemptedSubmit,
  });

  /* Publish / Save changes: check every mandatory field on every step first. A
     gap sends you to the step that owns the first one with it flagged. A clean
     create hands off to the Industries modal, which is what actually closes the
     wizard. */
  function handlePublish() {
    if (canPublish && unchanged) return;
    setAttemptedSubmit(true);
    if (!canPublish) {
      goStep(gaps[0].step);
      return;
    }
    if (isEditing) {
      if (editingCert && onSave) {
        const record = toCertRecord(data);
        /* A seed Certification stores no tree, so Edit opened on sample
           structure. Left as it opened, that sample is not saved, and the
           record keeps its own Task count; once the tree or the criteria are
           changed, they're stored and the count is the tree's. */
        const sampleKept =
          !editingCert.courses &&
          draftKey(data.courses) === draftKey(pristine.current.courses) &&
          draftKey(data.conditionSets) === draftKey(pristine.current.conditionSets);
        if (sampleKept) {
          record.courses = undefined;
          record.conditionSets = undefined;
          record.tasks = editingCert.tasks;
        }
        onTasksCreated?.(newLibraryTasks(data));
        onSave({
          ...editingCert,
          ...record,
          id: editingCert.id,
          createdBy: editingCert.createdBy,
          dateCreated: editingCert.dateCreated,
          // Archived is its own flag, untouched by the form's Visibility.
          archived: editingCert.archived,
        });
      }
      onClose();
      return;
    }
    /* A B2B Companies Only Certification skips the Industries modal (it gets
       no Setup status either); it can still be tagged later from the
       Industries page or its Edit. */
    if (audienceOf(recordTags(data.contentTags)) === AUDIENCE_B2B_ONLY) {
      onTasksCreated?.(newLibraryTasks(data));
      onCreate?.(toCertRecord(data));
      onClose();
      return;
    }
    setShowIndustries(true);
  }

  const isLast = step === lastStep;
  const createLabel = t(isEditing ? "Save Changes" : "Create Certification");

  /* The same footer as the Task wizard: ⌘/Ctrl+Enter fires the primary
     (Continue, or Create Certification on the last step); adding Shift fires
     Create Certification from any step. Off while the split Task wizard has
     taken over the screen — that wizard answers the shortcut with its own
     footer instead. */
  useWizardEnterShortcut(
    () => {
      if (!isLast) goStep(step + 1);
      else if (canSave) handlePublish();
    },
    handlePublish,
    !splitTask,
  );

  // Append a built CertTask to a Course (or a Lesson within it). Shared by both
  // the "Create New" split-screen flow and the "Add Existing" picker.
  function appendTask(courseId: string, lessonId: string | undefined, task: CertTask) {
    setData((d) => ({
      ...d,
      // A proctored Quiz brings the ID Upload Task in with it.
      courses: gateProctoredQuizzes(d.courses.map((co) => {
        if (co.id !== courseId) return co;
        if (lessonId) {
          return {
            ...co,
            children: co.children.map((c) =>
              c.kind === "lesson" && c.lesson.id === lessonId
                ? { kind: "lesson" as const, lesson: { ...c.lesson, tasks: [...c.lesson.tasks, task] } }
                : c,
            ),
          };
        }
        return { ...co, children: [...co.children, { kind: "task" as const, task }] };
      })),
    }));
  }

  if (splitTask) {
    return (
      <CertSplitTaskWizard
        taskType={splitTask.taskType}
        onClose={() => setSplitTask(null)}
        onQuestionCreated={onQuestionCreated}
        onAdd={(task) => {
          appendTask(splitTask.courseId, splitTask.lessonId, task);
          setSplitTask(null);
          toast("Task Added");
        }}
      />
    );
  }

  // The step's title + description. Every step but Add Tasks paints it at the
  // top of the pane — that step runs as a third full-height panel beside the
  // nav and opens straight on the selected Course (Figma 886:1148).
  const stepHead = (
    <>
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
    </>
  );

  return (
    <CertToast.Provider value={toast}>
    <div className="wizard">
      <div className="wizard-body">
        <aside className="wizard-nav">
          <div className="wizard-brand">
            <span className="wizard-brand-eyebrow">
              {isEditing ? t("Editing Certification") : t("Creating")}
            </span>
            <span className="wizard-brand-name">
              {editingCert ? editingCert.name : t("New Certification")}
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
          <div className={`wizard-content ${step === 2 ? "wizard-content--flush" : ""}`} ref={gate.scrollRef}>
            <div className="wizard-paneout" ref={gate.paneOutRef}>
              <div className="wizard-pane" key={step}>
              {step !== 2 && stepHead}

              {step === 0 && (
                <DetailsStep data={data} update={update} nameError={missing.has("name")} touch={touch} />
              )}
              {step === 1 && (
                <AdditionalInfoStep
                  data={data}
                  update={update}
                  editingId={editingCert?.id}
                  slugError={missing.has("slug")}
                />
              )}
              {step === 2 && (
                <TasksStep
                  data={data}
                  update={update}
                  flagged={missing}
                  selfId={editingCert?.id}
                  criteriaLocked={isEditing && !completionUnlocked}
                  onCreateTask={(courseId, lessonId, taskType) => setSplitTask({ courseId, lessonId, taskType })}
                  onAddExisting={(courseId, lessonId) => setExistingPicker({ courseId, lessonId })}
                />
              )}
              {step === 3 && (
                <CompletionStep
                  data={data}
                  update={update}
                  selfId={editingCert?.id}
                  criteriaLocked={isEditing && !completionUnlocked}
                  onUnlockCriteria={() => setCompletionUnlocked(true)}
                  // A Certification created this session has no completions yet.
                  completions={editingCert && isSeedCert(editingCert.id) ? sampleCompletionCount(editingCert.id) : 0}
                  missing={missing.has("completion")}
                  touch={touch}
                />
              )}
              {step === 4 && <PaywallStep data={data} update={update} />}
              {step === 5 && <AudienceStep data={data} update={update} />}
              </div>
            </div>
          </div>
          {/* Inside `.wizard-main`, so it lands above the footer, not on the
              Create button. */}
          {toastNode}
        </div>
      </div>

      <footer className="wizard-footer">
        <div className="wizard-footer-left">
          <button className="wizard-cancel" onClick={requestClose}>{t("Cancel")}</button>
        </div>
        <div className="wizard-actions">
          {step > 0 && (
            <button className="btn-save-draft wizard-gate-btn" onClick={() => goStep(step - 1)}>
              <span className="wizard-gate-fill" ref={gate.backFillRef} />
              <span className="wizard-gate-btn-inner">Back</span>
            </button>
          )}
          {/* Creates from any step, and is unavailable until every mandatory
              field on every step is filled. `aria-disabled` rather than
              `disabled`: a disabled button fires no mouse events, so it could
              neither show the tooltip that says what is missing nor answer a
              click by jumping to the first gap. Hidden on the last step, where
              it IS the primary. */}
          {!isLast && (
            <button
              className={`btn-save-draft${canSave ? "" : " is-disabled"}`}
              aria-disabled={!canSave}
              data-tip={blockedTip}
              onClick={handlePublish}
            >
              {createLabel}
              <WizardKeyHint shift />
            </button>
          )}
          {/* Continue, until the last step — where it becomes the create
              action itself, carrying the same gate. */}
          <button
            className={`btn-publish${isLast ? "" : " wizard-gate-btn"}${
              isLast && !canSave ? " is-disabled" : ""
            }`}
            aria-disabled={isLast && !canSave}
            data-tip={isLast ? blockedTip : undefined}
            onClick={isLast ? handlePublish : () => goStep(step + 1)}
          >
            {!isLast && <span className="wizard-gate-fill" ref={gate.nextFillRef} />}
            <span className="wizard-gate-btn-inner">
              {isLast ? createLabel : "Continue"}
              <WizardKeyHint />
            </span>
          </button>
        </div>
      </footer>

      {showIndustries && (
        <CertIndustriesModal
          certName={data.nameEn.trim() || "this Certification"}
          value={data.industries}
          onChange={(v) => update({ industries: v })}
          onDone={() => {
            onTasksCreated?.(newLibraryTasks(data));
            onCreate?.(toCertRecord(data));
            onClose();
          }}
          onCancel={() => {
            // "Skip for now" creates the Certification untagged.
            onTasksCreated?.(newLibraryTasks(data));
            onCreate?.(toCertRecord({ ...data, industries: [] }));
            onClose();
          }}
        />
      )}

      {/* "Add Existing Task" runs on the shared table picker, Tasks only — the
          modal Completion Criteria's Add Requirement and Feedback Forms' Add
          Tasks already use — at full screen, like Import Courses, this step's
          other picker. It lists every library Task, company-created ones
          included (`allCreators`). Tasks already in the Certification open
          ticked and locked: a library Task is reused, never added twice. Portalled like
          the step's other modals. */}
      {existingPicker &&
        createPortal(
          <SelectRequirementModal
            only="task"
            allCreators
            maxPicks={lessonSlotsLeft ?? undefined}
            header={
              lessonSlotsLeft != null ? (
                <NoteCard
                  role="note"
                  singleLine
                  icon={<InfoCircleIcon />}
                  title={`${lessonSlotsLeft} of ${MAX_LESSON_TASKS} Task Slots Left`}
                  body={`A Lesson can hold at most ${MAX_LESSON_TASKS} Tasks, so you can add up to ${lessonSlotsLeft} more here.`}
                />
              ) : undefined
            }
            title={t("Add Existing Tasks")}
            description={`Adding to ${destinationLabel(data.courses, existingPicker)}. Library Tasks are reused, not duplicated.`}
            confirmNoun="Task"
            existingNames={flattenTasks(data.courses).map((t) => t.name)}
            lockedFlag={(name) => {
              const at = taskLocations(data.courses).get(name);
              return at ? `In ${at}` : "Already added";
            }}
            lockedTip={(name) => {
              const at = taskLocations(data.courses).get(name);
              return at
                ? `Already in this Certification, under ${at} — a Task can appear only once.`
                : "Already in this Certification";
            }}
            onPreviewTask={setPreviewTask}
            onCancel={() => setExistingPicker(null)}
            onConfirm={(picks) => {
              const added = picks.filter((p) => p.kind === "task");
              added.forEach((p) => {
                if (p.kind === "task") {
                  appendTask(existingPicker.courseId, existingPicker.lessonId, libraryTaskToCertTask(p.task));
                }
              });
              setExistingPicker(null);
              if (added.length > 0) {
                toast(`${added.length} ${added.length === 1 ? "Task" : "Tasks"} Added`);
              }
            }}
          />,
          document.body,
        )}
      {/* The picker's row-end Preview: the Tasks page's preview panel, over
          the picker and read-only (no ⋮ menu). Esc closes it before the
          picker under it. */}
      {existingPicker &&
        previewTask &&
        createPortal(
          <TaskPreviewPanel key={previewTask.id} task={previewTask} onClose={() => setPreviewTask(null)} />,
          document.body,
        )}
    </div>
    </CertToast.Provider>
  );
}

/** Human-readable "Course › Lesson" label for the Task-library picker header. */
/** Task name → where it sits in the tree ("Course › Lesson", or just the
 *  Course for a loose Task) — the Add Existing Tasks picker names it on each
 *  locked row so a ticked-and-locked Task never reads as "preselected". */
function taskLocations(courses: CertCourse[]): Map<string, string> {
  const at = new Map<string, string>();
  courses.forEach((co, i) => {
    const courseName = co.nameEn.trim() || `Course ${i + 1}`;
    for (const ch of co.children) {
      if (ch.kind === "task") at.set(ch.task.name, courseName);
      else {
        const where = `${courseName} › ${ch.lesson.nameEn.trim() || "Untitled Lesson"}`;
        for (const t of ch.lesson.tasks) at.set(t.name, where);
      }
    }
  });
  return at;
}

function destinationLabel(
  courses: CertCourse[],
  target: { courseId: string; lessonId?: string },
): string {
  const idx = courses.findIndex((c) => c.id === target.courseId);
  const course = courses[idx];
  if (!course) return "this Certification";
  const courseName = course.nameEn.trim() || `Course ${idx + 1}`;
  if (!target.lessonId) return courseName;
  const child = course.children.find(
    (c) => c.kind === "lesson" && c.lesson.id === target.lessonId,
  );
  const lesson = child && child.kind === "lesson" ? child.lesson : null;
  if (!lesson) return courseName;
  return `${courseName} › ${lesson.nameEn.trim() || "Untitled Lesson"}`;
}

/* ─────────────────  Step 1: Details  ───────────────── */

/* Career Stage and Type are both optional single-selects that lead with an
   explicit "None" (Figma 359:2373). None takes the neutral active segment; every
   real value takes the accent one (639:895), so an unset field never reads as a
   deliberate choice. */
const CAREER_STAGES: { value: CareerStage | ""; label: string }[] = [
  { value: "", label: "None" },
  { value: "pre-apprentice", label: "Pre-Apprentice" },
  { value: "apprentice", label: "Apprentice" },
  { value: "journeyman", label: "Journeyman" },
  { value: "master", label: "Master" },
];

/* What each Career Stage means — same info-glyph treatment as the Type tip. */
const CAREER_STAGE_TIP =
  "Pre-Apprentice is for people exploring or just entering the trades, " +
  "Apprentice for those learning on the job under supervision, Journeyman " +
  "for licensed technicians working independently, and Master for the most " +
  "experienced technicians who lead, train or run a shop. Leave it as None " +
  "if the Certification suits every stage.";

/* Each Type's meaning is its radio card's description. There is no "None"
   card: an untyped Certification simply has no card selected. */
const CERT_TYPES: { value: CertType; label: string; desc: string }[] = [
  {
    value: "unit",
    label: "Unit",
    desc: "Short and focussed (Intro to HVAC, Using a Multimeter, etc.)",
  },
  {
    value: "credential",
    label: "Credential",
    desc: "Industry-recognised certifications (EPA, NATE, OSHA, etc.)",
  },
  {
    value: "program",
    label: "Program",
    desc: "Structured learning tracks spanning multiple weeks (JobReady, Trade Schools, etc.)",
  },
  {
    value: "bundle",
    label: "Bundle",
    desc: "B2B-specific groupings of training tailored for a company’s workforce",
  },
];

function DetailsStep({
  touch,
  data,
  update,
  nameError,
}: {
  touch: (key: string) => void;
  data: WizardData;
  update: (p: Partial<WizardData>) => void;
  nameError?: boolean;
}) {
  const t = useDsText();
  return (
    <>
      <div className="form-group" onBlur={leave(() => touch("name"))}>
        <label className="form-label">
          Name<span className="req">*</span>
          {nameError && (
            <span className="form-label-error">{t("Enter a name to publish this Certification.")}</span>
          )}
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

      <div className="form-group">
        <label className="form-label">
          {t("Description")}
          <LimitError max={DESCRIPTION_MAX} values={[data.descEn, data.descEs]} />
        </label>
        <RichTextField
          en={data.descEn}
          es={data.descEs}
          onChangeEn={(v) => update({ descEn: v })}
          onChangeEs={(v) => update({ descEs: v })}
          placeholderEn="Description"
          placeholderEs="Descripción"
          maxLength={DESCRIPTION_MAX}
        />
        <p className="form-help">
          {t("Around 200 characters reads best. Longer descriptions are accepted but truncated in compact views.")}
        </p>
      </div>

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

      {/* Same control as the Task wizard's visibility (359:2373 / 639:895):
          Hidden takes the neutral active segment, Visible the accent one.
          Archiving — the permanent retirement — is its own page off the row
          menu, not a visibility state. */}
      <div className="form-group">
        <label className="form-label">{t("Visibility")}</label>
        <div className="seg-control">
          <button
            type="button"
            className={`seg-btn${data.visibility === "hidden" ? " active" : ""}`}
            aria-pressed={data.visibility === "hidden"}
            onClick={() => update({ visibility: "hidden" })}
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
          {t("Hiding a Certification prevents any user from seeing it anywhere in the app (including in their own Path). If the Certification is later made visible again, it reappears in the Path for users")}
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Thumbnail")}</label>
        <ImageUploadField
          value={data.thumbnail}
          onChange={(v) => update({ thumbnail: v })}
        />
        <p className="form-help">{t("Recommended aspect ratio is 4:3 or 1:1")}</p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Career Stage")}</label>
        <div className="seg-control">
          {CAREER_STAGES.map((s) => (
            <button
              key={s.value || "none"}
              type="button"
              className={`seg-btn${
                data.careerStage === s.value ? (s.value ? " active accent" : " active") : ""
              }`}
              aria-pressed={data.careerStage === s.value}
              onClick={() => update({ careerStage: s.value })}
            >
              {t(s.label)}
            </button>
          ))}
        </div>
        <p className="form-help form-help--tip">
          {t("The experience level this Certification is aimed at")}
          <span
            className="form-help-info"
            tabIndex={0}
            role="note"
            aria-label={CAREER_STAGE_TIP}
            data-tip={CAREER_STAGE_TIP}
          >
            <InfoIcon12 />
          </span>
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Type")}</label>
        <div className="radio-card-group">
          {CERT_TYPES.map((t) => (
            <RadioCard
              key={t.value}
              selected={data.type === t.value}
              onSelect={() => update({ type: t.value })}
              title={t.label}
              desc={t.desc}
            />
          ))}
        </div>
        <p className="form-help">{t("Only used for internal reference")}</p>
      </div>
    </>
  );
}

/* ─────────────────  Step 2: Additional Info  ───────────────── */

function AdditionalInfoStep({
  data,
  update,
  editingId,
  slugError,
}: {
  data: WizardData;
  update: (p: Partial<WizardData>) => void;
  /** The Certification being edited — its own slug isn't a duplicate. */
  editingId?: string;
  /** A blocked create flagged the slug (shown even while the slug is empty). */
  slugError?: boolean;
}) {
  const t = useDsText();
  return (
    <>
      <div className="form-group">
        <label className="form-label">
          {t("Announcement Banner Text")}
          {/* Names' two tiers: amber warning past 52, red block past 128. */}
          <LimitError max={BANNER_TEXT_MAX} values={[data.bannerEn, data.bannerEs]} />
        </label>
        <RichTextField
          en={data.bannerEn}
          es={data.bannerEs}
          onChangeEn={(v) => update({ bannerEn: v })}
          onChangeEs={(v) => update({ bannerEs: v })}
          placeholderEn={t("Banner text...")}
          placeholderEs={t("Texto del banner...")}
          maxLength={BANNER_TEXT_MAX}
          suggestedLength={NAME_SUGGESTED}
        />
        <p className="form-help">{t("Shown as a banner on the Path to learners currently going through this Certification.")}</p>
      </div>

      <div className="form-group">
        <label className="form-label">
          {t("Announcement Pop-Up Text")}
          {hasBanner(data) && <LimitError max={DESCRIPTION_MAX} values={[data.popupEn, data.popupEs]} warn={false} />}
        </label>
        {/* Shut until the banner has English text: the pop-up opens from the
            banner, so without one it has nowhere to show. The placeholder says
            why (the shared disabled rich-text look, index.css). */}
        <RichTextField
          en={data.popupEn}
          es={data.popupEs}
          onChangeEn={(v) => update({ popupEn: v })}
          onChangeEs={(v) => update({ popupEs: v })}
          placeholderEn={hasBanner(data) ? t("Pop-up text...") : t("Add Banner Text first")}
          placeholderEs={hasBanner(data) ? t("Texto emergente...") : t("Add Banner Text first")}
          disabled={!hasBanner(data)}
          maxLength={hasBanner(data) ? DESCRIPTION_MAX : undefined}
        />
        <p className="form-help">{t("Shown in the description modal that opens from the banner.")}</p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("CEUs Awarded")}</label>
        <input
          className="form-input no-spinner small"
          type="text"
          inputMode="decimal"
          placeholder={t("0.0")}
          value={data.ceus}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "" || /^\d*\.?\d*$/.test(v)) update({ ceus: v });
          }}
        />
        <p className="form-help">{t("Decimal values supported. Leave blank if no CEUs are issued.")}</p>
      </div>

      <div className="form-group">
        <label className="form-label">
          {t("Keywords")}
          <LimitError max={NAME_MAX} values={[data.keywordsEn, data.keywordsEs]} />
        </label>
        <LangField
          en={data.keywordsEn}
          es={data.keywordsEs}
          onChangeEn={(v) => update({ keywordsEn: v })}
          onChangeEs={(v) => update({ keywordsEs: v })}
          placeholderEn="Keywords"
          placeholderEs="Palabras clave"
          maxLength={NAME_MAX}
        />
        <p className="form-help">
          {t("Improves search and discoverability. Separate keywords with a comma")}
        </p>
      </div>

      <div className="form-group">
        <DeepLinkField data={data} update={update} editingId={editingId} flagged={slugError} />
        <p className="form-help">
          {t("URL-safe characters only (letters, numbers, dashes, underscores). Must be unique across all Certifications.")}
        </p>
      </div>
    </>
  );
}

/* Deep Link editor — Figma 699:1071 "Prefix + Plain Text - DeepLink": one 45px
   bordered shell split by a hairline into a read-only host prefix and the slug
   input, with an underlined orange "Copy" link inside the input cell. The slug
   follows the Certification name until the Admin customises it; validation
   (spec §19) still covers URL-safety, reserved keywords, and global uniqueness,
   and surfaces as the standard field error rather than the old status footer. */
function DeepLinkField({
  data,
  update,
  editingId,
  flagged,
}: {
  data: WizardData;
  update: (p: Partial<WizardData>) => void;
  editingId?: string;
  flagged?: boolean;
}) {
  const t = useDsText();
  const effectiveSlug = effectiveSlugOf(data);
  // An emptied custom slug only flags once the field has been moved past or
  // a create was attempted — not the moment the last character goes.
  const error =
    effectiveSlug || flagged ? validateSlug(effectiveSlug, editingId) : null;
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard?.writeText(`${DEEP_LINK_BASE}${effectiveSlug}`).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  };

  return (
    <>
      {/* The label lives here rather than in the caller because the slug
          error it carries in its row (Figma 1369:1479) is this field's own. */}
      <label className="form-label">
        {t("Deep Link")}
        {error && <span className="form-label-error">{error}</span>}
      </label>
      <div className={`deeplink-input ${error ? "invalid" : ""}`}>
        <span className="deeplink-base">{DEEP_LINK_BASE}</span>
        <div className="deeplink-cell">
          <input
            className="deeplink-slug"
            value={effectiveSlug}
            placeholder={t("Enter the DeepLink Slug...")}
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={!!error || undefined}
            onChange={(e) => update({ slug: e.target.value, slugCustom: true })}
          />
          {/* Empty (Figma 1675:1438): nothing to copy, so no link. */}
          {effectiveSlug && (
            <button
              type="button"
              className="deeplink-copy"
              disabled={!!error}
              onClick={copy}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/* ─────────────────  Step 3: Tasks tree  ───────────────── */

// The mono suffix that trails a Task's name on the tree ("·xAPI"), and the
// glyph that leads it. Replaced the old type-coloured gutter column — the row
// names its type twice, once as an icon and once as this label.
const KIND_MONO: Record<TaskKind, string> = {
  xapi: "xAPI",
  quiz: "Quiz",
  "hands-on": "Hands-On Task",
  file: "Resource",
};


// The trailing meta on a Task row (Figma 1244:2356 — "xAPI · 12 mins"): the
// Task's type, then its length. The type used to ride a leading glyph; the
// 1244:1778 component set drops the glyph and names the type here instead.
// The length is only ever a DURATION — a Quiz shows its minutes like any other
// Task, never a question count. A Task with no length reads as its type alone.
function taskMeta(t: CertTask): string {
  const kind = KIND_MONO[t.kind];
  return t.duration ? `${kind} · ${t.duration}` : kind;
}

// Import (Figma Icon Library 7:4992) — a box with an arrow dropping into it.
// Leads the "Import Courses" card that closes the Courses panel.
const ImportCoursesIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.333" strokeLinecap="square">
    <g transform="translate(1.333 1.333)">
      <path d="M4.66667 0.666667H0.666667V12.6667H12.6667V5.33333" />
      <path d="M12.6667 1.33333H10C9.11595 1.33333 8.2681 1.68452 7.64298 2.30964C7.01786 2.93477 6.66667 3.78261 6.66667 4.66667V8M9 6.66667L6.66667 9L4.33333 6.66667" />
    </g>
  </svg>
);

// The Course kebab's items — shared by the Courses panel row and the Course
// pane header, so both open the same Edit / Hide / Delete set.
/* One menu for both a Course and a Lesson — the node draws them identically
 * (Figma 1244:1831): Edit · Hide · Delete, bare verbs, no divider. Delete can
 * be blocked with its reason on a second line (the 1246:2666 pattern); no
 * caller blocks it today — every delete double-confirms instead. */
function NodeMenuItems({
  hidden,
  blockedReason,
  close,
  onEdit,
  onToggleHidden,
  onRemove,
}: {
  hidden: boolean;
  /** Why Delete is unavailable, or undefined when it is. */
  blockedReason?: string;
  close: () => void;
  onEdit: () => void;
  onToggleHidden: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="menu">
      <button className="menu-item" onClick={() => { onEdit(); close(); }}>
        <span className="menu-item-icon"><MenuEditIcon /></span>
        Edit
      </button>
      <button className="menu-item" onClick={() => { onToggleHidden(); close(); }}>
        <span className="menu-item-icon">{hidden ? <MenuShowIcon /> : <MenuHideIcon />}</span>
        {hidden ? "Show" : "Hide"}
      </button>
      {blockedReason ? (
        <button className="menu-item" disabled>
          <span className="menu-item-icon"><MenuDeleteIcon /></span>
          <span className="menu-item-stack">
            Delete
            <span className="menu-item-sub">{blockedReason}</span>
          </span>
        </button>
      ) : (
        <button className="menu-item danger" onClick={() => { onRemove(); close(); }}>
          <span className="menu-item-icon"><MenuDeleteIcon /></span>
          Delete
        </button>
      )}
    </div>
  );
}

function TasksStep({
  data,
  update,
  flagged = EMPTY_KEYS,
  selfId,
  criteriaLocked = false,
  onCreateTask,
  onAddExisting,
}: {
  data: WizardData;
  update: (p: Partial<WizardData>) => void;
  /** The gaps showing right now (the wizard's `missing`): an empty Course or
   *  Lesson in it is flagged red where it sits (`emptyNodes`). */
  flagged?: ReadonlySet<string>;
  /** The Certification being edited — it can't import its own Courses. */
  selfId?: string;
  /** The Completion step's criteria lock (Edit): while it holds, Import
   *  Courses brings Courses in but leaves the Condition Sets alone. */
  criteriaLocked?: boolean;
  onCreateTask: (courseId: string, lessonId: string | undefined, taskType: TaskTypeKey) => void;
  onAddExisting: (courseId: string, lessonId: string | undefined) => void;
}) {
  const t = useDsText();
  const toast = useContext(CertToast);
  const [importing, setImporting] = useState(false);
  // The live list, so Certifications created this session can be imported;
  // never the one being edited.
  const liveCerts = useLiveCerts();
  const importPool = useMemo(
    () => liveCerts.filter((c) => c.id !== selfId),
    [liveCerts, selfId],
  );
  // A Course with Tasks in it, waiting on the delete confirm.
  const [deletingCourse, setDeletingCourse] = useState<CertCourse | null>(null);
  const [deletingLesson, setDeletingLesson] = useState<{ courseId: string; lesson: CertLesson } | null>(null);
  // The open Course modal, or null. `course: null` = adding a new Course; a
  // Course = editing that one. Same model as the Lesson modal below.
  const [courseModal, setCourseModal] = useState<{ course: CertCourse | null } | null>(null);
  // The open Lesson modal, or null. `lesson: null` = adding a new one to that
  // Course; a Lesson = editing that one.
  const [lessonModal, setLessonModal] = useState<{
    courseId: string;
    lesson: CertLesson | null;
  } | null>(null);
  // The Course shown in the right pane. Falls back to the first Course whenever
  // the selection goes stale (deleted, or replaced by an import).
  const [selectedId, setSelectedId] = useState<string | null>(data.courses[0]?.id ?? null);
  const course = data.courses.find((c) => c.id === selectedId) ?? data.courses[0];
  const courseIdx = course ? data.courses.indexOf(course) : -1;
  // The item currently being dragged for reorder, or null. Held in a ref so the
  // drop handler reads the live value regardless of when its closure was created
  // (dragstart's state update wouldn't reach a same-tick drop otherwise).
  const dragRef = useRef<DragCtx | null>(null);
  // The block under an in-flight drag, and which of its edges the item lands on.
  const [dropAt, setDropAt] = useState<{ id: string; pos: "before" | "after" } | null>(null);

  // Move an item within its sibling list. `scope` identifies the list:
  //   "courses"           — the top-level Course order
  //   "course:<courseId>" — that Course's Tasks + Lessons
  //   "lesson:<lessonId>" — that Lesson's Tasks
  function handleReorder(scope: string, fromId: string, toId: string) {
    if (scope === "courses") {
      update({ courses: reorderList(data.courses, fromId, toId, (c) => c.id) });
    } else if (scope.startsWith("course:")) {
      const courseId = scope.slice("course:".length);
      update({
        courses: data.courses.map((co) =>
          co.id === courseId
            ? {
                ...co,
                children: reorderUnits(co.children, fromId, toId, childKey, (ch) =>
                  ch.kind === "task" ? ch.task : undefined,
                ),
              }
            : co,
        ),
      });
    } else if (scope.startsWith("lesson:")) {
      const lessonId = scope.slice("lesson:".length);
      update({
        courses: data.courses.map((co) => ({
          ...co,
          children: co.children.map((ch) =>
            ch.kind === "lesson" && ch.lesson.id === lessonId
              ? {
                  kind: "lesson" as const,
                  lesson: {
                    ...ch.lesson,
                    tasks: reorderUnits(ch.lesson.tasks, fromId, toId, (t) => t.id, (t) => t),
                  },
                }
              : ch,
          ),
        })),
      });
    }
  }

  /* The ids of one sibling list, in order, and the units they form (a
     proctored Quiz with its ID Upload Task counts as one — see reorderUnits). */
  function scopeUnits(scope: string): { ids: string[]; units: [number, number][] } {
    if (scope.startsWith("course:")) {
      const co = data.courses.find((c) => c.id === scope.slice("course:".length));
      const list = co?.children ?? [];
      return { ids: list.map(childKey), units: siblingUnits(list, (ch) => (ch.kind === "task" ? ch.task : undefined)) };
    }
    if (scope.startsWith("lesson:")) {
      const lessonId = scope.slice("lesson:".length);
      const lesson = data.courses
        .flatMap((c) => c.children)
        .find((ch) => ch.kind === "lesson" && ch.lesson.id === lessonId);
      const list = lesson?.kind === "lesson" ? lesson.lesson.tasks : [];
      return { ids: list.map((t) => t.id), units: siblingUnits(list, (t) => t) };
    }
    return { ids: data.courses.map((c) => c.id), units: data.courses.map((_, i): [number, number] => [i, i]) };
  }
  /* Where a drop over `id` lands: null inside the dragged item's own unit,
     else the row whose edge the line belongs on — the unit's first row for
     "before", its last for "after" — so the line never sits inside a pair. */
  function dropEdge(scope: string, fromId: string, id: string, pos: "before" | "after") {
    const { ids, units } = scopeUnits(scope);
    const unitAt = (x: string) => units.find(([a, b]) => ids.indexOf(x) >= a && ids.indexOf(x) <= b);
    const target = unitAt(id);
    if (!target || target === unitAt(fromId)) return null;
    return { id: ids[pos === "before" ? target[0] : target[1]], pos };
  }

  // Build the handle + drop-target prop pairs for one row in a sibling list.
  const dnd = (scope: string, id: string): DndProps => ({
    handle: {
      draggable: true,
      onDragStart: (e) => {
        e.stopPropagation();
        dragRef.current = { scope, id, top: e.currentTarget.getBoundingClientRect().top };
        e.dataTransfer.effectAllowed = "move";
        // Firefox requires data to be set for a drag to begin.
        e.dataTransfer.setData("text/plain", id);
      },
      onDragEnd: () => {
        dragRef.current = null;
        setDropAt(null);
      },
    },
    target: {
      "data-drop": dropAt?.id === id ? dropAt.pos : undefined,
      onDragOver: (e) => {
        const d = dragRef.current;
        if (d && d.scope === scope && d.id !== id) {
          // Claimed here, so an enclosing block of another list (a Lesson
          // around its own Tasks) doesn't also light up.
          e.stopPropagation();
          const pos = e.currentTarget.getBoundingClientRect().top > d.top ? "after" : "before";
          const edge = dropEdge(scope, d.id, id, pos);
          // Over the dragged item's own partner: nowhere to go.
          if (!edge) {
            if (dropAt) setDropAt(null);
            return;
          }
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (dropAt?.id !== edge.id || dropAt.pos !== edge.pos) setDropAt(edge);
        }
      },
      onDragLeave: (e) => {
        if (dropAt?.id === id && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropAt(null);
        }
      },
      onDrop: (e) => {
        const d = dragRef.current;
        if (d && d.scope === scope) {
          e.preventDefault();
          e.stopPropagation();
          handleReorder(scope, d.id, id);
        }
        dragRef.current = null;
        setDropAt(null);
      },
    },
  });

  // Reconcile the Learning Plan with the Certifications chosen in the importer.
  // Imported Courses come first (in the chosen order), then any Courses the admin
  // added by hand. Completion is MERGED, not regenerated: every imported
  // Certification is required, so a newly imported one joins every Condition
  // Set (they're OR'd — it has to be in each to be required), one dropped from
  // the plan leaves them, and hand-made requirements stay where they are
  // (spec 7.3.7.1). While Edit's criteria lock holds, the criteria aren't
  // touched at all.
  function applyImport(ids: string[]) {
    setImporting(false);
    // Certifications already in the plan keep their slot; newly ticked ones
    // land after them, in the order the picker handed them back.
    const inPlan = plan.filter((id) => ids.includes(id));
    const ordered = [...inPlan, ...ids.filter((id) => !inPlan.includes(id))];
    const selected = ordered
      .filter((id) => id !== selfId)
      .map((id) => liveCerts.find((c) => c.id === id))
      .filter((c): c is Certification => !!c);
    const manual = data.courses.filter((c) => !c.sourceCertId);

    // Certifications already in the plan keep the Courses they brought (and
    // any edits made to them); only newly added ones are copied in.
    const importedCourses = selected.flatMap((c) => {
      const kept = data.courses.filter((co) => co.sourceCertId === c.id);
      return kept.length > 0 ? kept : buildImportedCourses(c);
    });

    // Matched by Certification id, never name, so a rename can't orphan one.
    const prevIds = new Set(plan);
    const nextIds = new Set(selected.map((c) => c.id));
    const dropped = [...prevIds].filter((id) => !nextIds.has(id));
    const added = [...nextIds].filter((id) => !prevIds.has(id));
    const certItem = (certId: string): CompletionItem => ({ kind: "cert", id: nodeId("it"), certId });
    let conditionSets = data.conditionSets;
    if (!criteriaLocked) {
      // Dropped plan Certifications leave every set; a set that held only
      // those goes with them, the same as removing its last requirement.
      conditionSets = conditionSets.flatMap((cs) => {
        const items = cs.items.filter((i) => !(i.kind === "cert" && dropped.includes(i.certId)));
        return items.length === 0 && cs.items.length > 0 ? [] : [{ ...cs, items }];
      });
      if (added.length > 0) {
        if (conditionSets.length === 0) conditionSets = [newConditionSet()];
        conditionSets = conditionSets.map((cs) => {
          const have = new Set(cs.items.flatMap((i) => (i.kind === "cert" ? [i.certId] : [])));
          return { ...cs, items: [...cs.items, ...added.filter((id) => !have.has(id)).map(certItem)] };
        });
      }
    }

    update({
      // Hand-added Courses stay, after the imported ones. An imported
      // proctored Quiz brings the ID Upload Task in with it.
      courses: gateProctoredQuizzes([...importedCourses, ...manual]),
      importedCerts: selected.map((c) => c.id),
      conditionSets,
    });
    setSelectedId(importedCourses[0]?.id ?? manual[0]?.id ?? null);
    if (selected.length === 0 && plan.length === 0) return;
    toast(plan.length === 0 ? "Courses Imported" : "Learning Plan Updated");
  }

  function updateCourse(id: string, patch: Partial<CertCourse>) {
    update({
      courses: data.courses.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  }

  /* Delete from the Course menu always confirms twice, like every delete in
     the builder. The last Course can go too: the step falls back to its
     empty state, and the missing Course blocks publishing (`collectMissing`). */
  function requestRemoveCourse(c: CertCourse) {
    setDeletingCourse(c);
  }

  function removeCourse(id: string) {
    const idx = data.courses.findIndex((c) => c.id === id);
    const rest = data.courses.filter((c) => c.id !== id);
    update({ courses: rest });
    // Land on the neighbour that took the deleted Course's slot — or on nothing,
    // once the last Course is gone.
    if (id === course?.id) {
      setSelectedId(rest.length > 0 ? rest[Math.min(idx, rest.length - 1)].id : null);
    }
    toast("Course Deleted");
  }

  // Apply a transform to one Lesson nested inside a Course.
  function mapLesson(courseId: string, lessonId: string, fn: (l: CertLesson) => CertLesson) {
    update({
      courses: data.courses.map((c) =>
        c.id === courseId
          ? {
              ...c,
              children: c.children.map((ch) =>
                ch.kind === "lesson" && ch.lesson.id === lessonId
                  ? { kind: "lesson" as const, lesson: fn(ch.lesson) }
                  : ch,
              ),
            }
          : c,
      ),
    });
  }

  function updateLesson(courseId: string, lessonId: string, patch: Partial<CertLesson>) {
    mapLesson(courseId, lessonId, (l) => ({ ...l, ...patch }));
  }


  function removeLesson(courseId: string, lessonId: string) {
    update({
      courses: data.courses.map((c) =>
        c.id === courseId
          ? {
              ...c,
              children: c.children.filter(
                (ch) => !(ch.kind === "lesson" && ch.lesson.id === lessonId),
              ),
            }
          : c,
      ),
    });
    toast("Lesson Deleted");
  }

  // Save from the Lesson modal — appends a new Lesson when it was opened from
  // "Add Lesson", otherwise patches the one being edited. Nothing reaches the
  // tree until Save, so a cancelled add leaves no half-made card behind (the
  // reason the inline editor needed a cancel-cleanup pass).
  function saveLesson(vals: NodeDraft) {
    if (!lessonModal) return;
    const { courseId, lesson } = lessonModal;
    if (lesson) {
      updateLesson(courseId, lesson.id, vals);
    } else {
      update({
        courses: data.courses.map((c) =>
          c.id === courseId
            ? {
                ...c,
                children: [
                  ...c.children,
                  { kind: "lesson" as const, lesson: { ...newLesson(), ...vals } },
                ],
              }
            : c,
        ),
      });
    }
    setLessonModal(null);
    toast(lesson ? "Lesson Updated" : "Lesson Added");
  }

  // Save from the Course modal — like `saveLesson`, a new Course only reaches
  // the tree on Save (and becomes the selected one); otherwise the Course being
  // edited is patched.
  function saveCourse(vals: NodeDraft) {
    if (!courseModal) return;
    const { course: editing } = courseModal;
    if (editing) {
      updateCourse(editing.id, vals);
    } else {
      const c = { ...newCourse(), ...vals };
      update({ courses: [...data.courses, c] });
      setSelectedId(c.id);
    }
    setCourseModal(null);
    toast(editing ? "Course Updated" : "Course Added");
  }

  const addCourse = () => setCourseModal({ course: null });

  // Remove a Task wherever it lives — directly under a Course or inside a Lesson.
  function removeTaskById(taskId: string) {
    /* A removed Task leaves every Access Restriction that named it; one left
       naming nothing is dropped, so no Task keeps a gate with nothing in it. */
    const unlink = (t: CertTask): CertTask => {
      const r = t.restriction;
      if (!r?.taskIds.includes(taskId)) return t;
      const taskIds = r.taskIds.filter((id) => id !== taskId);
      return { ...t, restriction: taskIds.length > 0 ? { ...r, taskIds } : undefined };
    };
    update({
      courses: data.courses.map((co) => ({
        ...co,
        children: co.children
          .filter((ch) => !(ch.kind === "task" && ch.task.id === taskId))
          .map((ch) =>
            ch.kind === "lesson"
              ? {
                  kind: "lesson" as const,
                  lesson: { ...ch.lesson, tasks: ch.lesson.tasks.filter((t) => t.id !== taskId).map(unlink) },
                }
              : { kind: "task" as const, task: unlink(ch.task) },
          ),
      })),
    });
  }

  // Patch a single Task wherever it lives in the tree (directly under a Course
  // or inside a Lesson). Used to edit a Task's Access Restriction.
  function updateTaskById(taskId: string, patch: Partial<CertTask>) {
    update({
      courses: data.courses.map((co) => ({
        ...co,
        children: co.children.map((ch) => {
          if (ch.kind === "task") {
            return ch.task.id === taskId
              ? { kind: "task" as const, task: { ...ch.task, ...patch } }
              : ch;
          }
          return {
            kind: "lesson" as const,
            lesson: {
              ...ch.lesson,
              tasks: ch.lesson.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)),
            },
          };
        }),
      })),
    });
  }

  const allTasks = flattenTasks(data.courses);
  const plan = data.importedCerts;

  return (
    <>
      {/* Zero Courses — where every new Certification starts. The two panels
          merge into one centred pane with the two ways in: make a Course, or
          copy Courses over from another Certification. The cards are Figma
          1508:1378 — the Review Runs card (`.rr-card`) stretched to split the
          row, wrapping text and a bare 32px glyph; the primary carries the
          accent wash. Copy is the node's, verbatim. */}
      {data.courses.length === 0 ? (
        <div className="ctb ctb--empty">
          <div className="ctb-start">
            <span className="wizard-brand-eyebrow">{t("Add Tasks")}</span>
            <h1 className="tasks-title">{t("Build the Certification")}</h1>
            <p className="tasks-subtitle wizard-desc">
              {t("A Certification is made of Courses. Each Course holds Lessons and Tasks. Start with one Course, or bring Courses over from a Certification you have already built.")}
            </p>
            <div className="ctb-start-cards">
              <button
                type="button"
                className="rr-card ctb-start-card ctb-start-card--accent"
                onClick={addCourse}
              >
                <span className="ctb-start-icon"><PlusThinIcon /></span>
                <span className="rr-text">
                  <span className="rr-title">{t("Add New Courses")}</span>
                  <span className="rr-sub">
                    {t("Create new Courses & Lessons. Tasks can be created or existing ones can be added.")}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="rr-card ctb-start-card"
                onClick={() => setImporting(true)}
              >
                <span className="ctb-start-icon"><ImportCoursesIcon /></span>
                <span className="rr-text">
                  <span className="rr-title">{t("Import Courses")}</span>
                  <span className="rr-sub">
                    {t("Import Courses from other Certifications. Tasks are reused, not duplicated")}
                  </span>
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : (
      <div className="ctb">
        {/* ── Courses panel (Figma 886:999) ── */}
        <aside className="ctb-side">
          {/* 1245:2588 — the title alone over a hairline. Adding a Course is
              the footer's job, so the header's "+" is gone. */}
          <div className="ctb-side-head">
            <span className="ctb-side-title">Courses · {data.courses.length}</span>
          </div>

          {/* A list of one has nothing to reorder, so its grips never paint. */}
          <ul className={`ctb-list${data.courses.length === 1 ? " is-single" : ""}`}>
            {data.courses.map((c) => {
              const d = dnd("courses", c.id);
              // Flagged when it, or a Lesson in it, is empty (publish gap).
              const empty = flagged.has(`emptyCourse:${c.id}`);
              const emptyLessons = c.children.filter(
                (ch) => ch.kind === "lesson" && flagged.has(`emptyLesson:${ch.lesson.id}`),
              ).length;
              const error = empty
                ? "No Lessons or Tasks"
                : emptyLessons > 0
                  ? `${emptyLessons} empty ${emptyLessons === 1 ? "Lesson" : "Lessons"}`
                  : null;
              return (
                <li
                  key={c.id}
                  className={`ctb-item ${c.id === course?.id ? "selected" : ""} ${c.hidden ? "hidden" : ""}${error ? " has-error" : ""}`}
                  onClick={() => setSelectedId(c.id)}
                  {...d.target}
                >
                  <DragDots className="ctb-item-grip" {...d.handle} />
                  <span className="ctb-item-text">
                    <span className="ctb-item-name">{c.nameEn || "Untitled Course"}</span>
                    {error && <span className="ctb-item-error">{error}</span>}
                  </span>
                  {c.hidden && (
                    <span className="ctb-item-flag" title="Hidden from learners"><EyeOffIcon /></span>
                  )}
                </li>
              );
            })}
          </ul>

          {/* The panel's adds (Figma 1258:1251 "Add Actions"): a new Course is
              the primary, and the Learning Plan import — which copies Courses
              out of other Certifications — is the quiet link under it. The
              picker itself reports what's already imported, so the link reads
              the same whether or not a plan exists. */}
          <div className="ctb-side-foot">
            <button className="ctb-add-primary" onClick={addCourse}>
              <PlusThinIcon />
              {t("Add Course")}
            </button>
            <button className="ctb-add-sub" onClick={() => setImporting(true)}>
              <ImportCoursesIcon />
              {t("Import from Other Certifications")}
            </button>
          </div>
        </aside>

        {/* ── Selected Course ── */}
        <section className="ctb-main">
          {course && (
            <CoursePane
              key={course.id}
              course={course}
              index={courseIdx + 1}
              flagged={flagged}
              allTasks={allTasks}
              dnd={dnd}
              onUpdateTask={updateTaskById}
              onRemoveTask={removeTaskById}
              onToggleHidden={() => {
                updateCourse(course.id, { hidden: !course.hidden });
                toast(course.hidden ? "Course Visible" : "Course Hidden");
              }}
              onOpenEditor={() => setCourseModal({ course })}
              onRemove={() => requestRemoveCourse(course)}
              onCreateTask={(taskType) => onCreateTask(course.id, undefined, taskType)}
              onAddExistingTask={() => onAddExisting(course.id, undefined)}
              onAddLesson={() => setLessonModal({ courseId: course.id, lesson: null })}
              onCreateTaskInLesson={(lessonId, taskType) => onCreateTask(course.id, lessonId, taskType)}
              onAddExistingTaskInLesson={(lessonId) => onAddExisting(course.id, lessonId)}
              onToggleLessonHidden={(lessonId) => {
                const was = course.children.some(
                  (ch) => ch.kind === "lesson" && ch.lesson.id === lessonId && ch.lesson.hidden,
                );
                mapLesson(course.id, lessonId, (l) => ({ ...l, hidden: !l.hidden }));
                toast(was ? "Lesson Visible" : "Lesson Hidden");
              }}
              onOpenLessonEditor={(lesson) => setLessonModal({ courseId: course.id, lesson })}
              onRemoveLesson={(lessonId) => {
                const ch = course.children.find(
                  (x) => x.kind === "lesson" && x.lesson.id === lessonId,
                );
                if (ch?.kind === "lesson") setDeletingLesson({ courseId: course.id, lesson: ch.lesson });
              }}
            />
          )}
        </section>
      </div>
      )}

      {/* Portalled to <body>, like the Completion step's picker: `.wizard-pane`
          carries a transform, which would otherwise turn these overlays'
          position:fixed into a local box — they'd scrim only the right panel
          instead of the page, and a full-height card would overflow it. */}
      {importing &&
        createPortal(
        <SelectRequirementModal
          only="cert"
          title={t("Import Courses")}
          description={
            criteriaLocked
              ? "Pick the Certifications to merge in. Their Courses, Lessons, and Tasks are copied in (Tasks are reused, not duplicated). Completion Criteria are locked, so they stay as they are."
              : "Pick the Certifications to merge in. Their Courses, Lessons, and Tasks are copied in (Tasks are reused, not duplicated), and completion will require every one you add."
          }
          certPool={importPool}
          confirmLabel={plan.length > 0 ? "Update Learning Plan" : "Import Courses"}
          /* Nothing is ever un-pickable here — every Certification can join
             the plan, and the ones already in it arrive ticked (but still
             clickable), so reopening doubles as "manage the plan". */
          existingNames={[]}
          preselectedCertIds={plan}
          allowEmpty
          onCancel={() => setImporting(false)}
          onConfirm={(picks) => applyImport(picks.flatMap((p) => (p.kind === "cert" ? [p.cert.id] : [])))}
        />,
        document.body,
      )}

      {courseModal &&
        createPortal(
        <NodeModal
          kind="Course"
          node={courseModal.course}
          // The first Course usually shares the Certification's name, so it's
          // offered as the placeholder and Tab takes it.
          suggestion={
            !courseModal.course && data.courses.length === 0 && data.nameEn.trim()
              ? { en: data.nameEn, es: data.nameEs }
              : undefined
          }
          onCancel={() => setCourseModal(null)}
          onSave={saveCourse}
        />,
        document.body,
      )}

      {lessonModal &&
        createPortal(
        <NodeModal
          kind="Lesson"
          node={lessonModal.lesson}
          onCancel={() => setLessonModal(null)}
          onSave={saveLesson}
        />,
        document.body,
      )}

      {deletingCourse &&
        createPortal(
          <PrmModal
            title={t("Delete Course?")}
            confirmLabel={t("Delete Course")}
            danger
            doubleConfirm={
              <>
                <strong>{deletingCourse.nameEn || "This Course"}</strong> and everything in it will be
                removed from this Certification.
              </>
            }
            onCancel={() => setDeletingCourse(null)}
            onConfirm={() => {
              const id = deletingCourse.id;
              setDeletingCourse(null);
              removeCourse(id);
            }}
          >
            <p className="prm-content">
              {courseTaskCount(deletingCourse) > 0 ? (
                <>
                  "{deletingCourse.nameEn || "Untitled Course"}" holds{" "}
                  {courseTaskCount(deletingCourse)}{" "}
                  {courseTaskCount(deletingCourse) === 1 ? "Task" : "Tasks"}. Deleting it removes its
                  Lessons and Tasks from this Certification. Tasks already in the Task library stay
                  there.
                </>
              ) : (
                <>
                  Deleting "{deletingCourse.nameEn || "Untitled Course"}" removes it and its Lessons
                  from this Certification.
                </>
              )}
              {data.courses.length === 1 &&
                " It's the only Course, so the Certification can't be published until a Course is added again."}
            </p>
          </PrmModal>,
          document.body,
        )}

      {deletingLesson &&
        createPortal(
          <PrmModal
            title={t("Delete Lesson?")}
            confirmLabel={t("Delete Lesson")}
            danger
            doubleConfirm={
              <>
                <strong>{deletingLesson.lesson.nameEn || "This Lesson"}</strong> and everything in it
                will be removed from this Certification.
              </>
            }
            onCancel={() => setDeletingLesson(null)}
            onConfirm={() => {
              const { courseId, lesson } = deletingLesson;
              setDeletingLesson(null);
              removeLesson(courseId, lesson.id);
            }}
          >
            <p className="prm-content">
              {deletingLesson.lesson.tasks.length > 0 ? (
                <>
                  "{deletingLesson.lesson.nameEn || "Untitled Lesson"}" holds{" "}
                  {deletingLesson.lesson.tasks.length}{" "}
                  {deletingLesson.lesson.tasks.length === 1 ? "Task" : "Tasks"}. Deleting it removes
                  them from this Certification. Tasks already in the Task library stay there.
                </>
              ) : (
                <>Deleting "{deletingLesson.lesson.nameEn || "Untitled Lesson"}" removes it from this Course.</>
              )}
            </p>
          </PrmModal>,
          document.body,
        )}
    </>
  );
}

/** Every Task in one Course, its Lessons' included. */
function courseTaskCount(c: CertCourse): number {
  return flattenTasks([c]).length;
}

/* Course or Lesson name + description — one standard modal on the shared
   `PrmModal` shell (Figma 483:588). A Course opens it from "Create Course" /
   "Add Course" in the Courses panel and "Edit" in its More menu; a Lesson from
   "Add Lesson" in the Course footer and "Edit" in its kebab.

   Both fields are the app's bilingual controls — the `LangField` EN/ES pair for
   the name, the shared `RichTextField` for the description, which is rich text.

   The draft lives here and only reaches the tree on Save, so cancelling an add
   leaves nothing behind. The English name is required: it's what the Courses
   panel and the Lesson row print. */
const NODE_MODAL_COPY = {
  Course: "Courses are the sections of a Certification. Each holds Lessons and Tasks.",
  Lesson: "Lessons group the Tasks that follow them inside a Course.",
} as const;

function NodeModal({
  kind,
  node,
  suggestion,
  onCancel,
  onSave,
}: {
  kind: "Course" | "Lesson";
  /** The Course/Lesson being edited, or null when adding one. */
  node: NodeDraft | null;
  /** A name to offer in the Name field (see `LangField`'s `suggestion`). */
  suggestion?: { en: string; es: string };
  onCancel: () => void;
  onSave: (vals: NodeDraft) => void;
}) {
  const t = useDsText();
  const [draft, setDraft] = useState<NodeDraft>({
    nameEn: node?.nameEn ?? "",
    nameEs: node?.nameEs ?? "",
    descEn: node?.descEn ?? "",
    descEs: node?.descEs ?? "",
  });
  const patch = (p: Partial<NodeDraft>) => setDraft((d) => ({ ...d, ...p }));
  // Over a soft character limit blocks the save like an empty name does.
  const overLimit =
    isOver(NAME_MAX, draft.nameEn, draft.nameEs) ||
    isOver(DESCRIPTION_MAX, draft.descEn, draft.descEs);
  // Editing with nothing changed has nothing to save (the Save Changes gate).
  const unchanged =
    !!node &&
    draft.nameEn.trim() === node.nameEn.trim() &&
    draft.nameEs.trim() === (node.nameEs ?? "").trim() &&
    draft.descEn === (node.descEn ?? "") &&
    draft.descEs === (node.descEs ?? "");
  const fieldsValid = draft.nameEn.trim().length > 0 && !overLimit;
  const canSave = fieldsValid && !unchanged;

  function submit() {
    if (!canSave) return;
    onSave({
      ...draft,
      nameEn: draft.nameEn.trim(),
      nameEs: draft.nameEs.trim(),
    });
  }

  // PrmModal closes on the overlay and the close glyph only — Esc is the
  // modal's own, as on the Question Bank's category modals.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <PrmModal
      drawer
      title={node ? `Edit ${kind}` : `New ${kind}`}
      description={NODE_MODAL_COPY[kind]}
      confirmLabel={node ? `Save ${kind}` : `Add ${kind}`}
      confirmDisabled={!canSave}
      confirmTip={fieldsValid && unchanged ? NO_CHANGES_TIP : undefined}
      onCancel={onCancel}
      onConfirm={submit}
    >
      <div className="prm-stack">
        <div className="prm-field">
          <span className="prm-label">
            Name<span className="prm-req">*</span>
            <LimitError max={NAME_MAX} values={[draft.nameEn, draft.nameEs]} />
          </span>
          <LangField
            autoFocus
            maxLength={NAME_MAX}
            en={draft.nameEn}
            es={draft.nameEs}
            onChangeEn={(v) => patch({ nameEn: v })}
            onChangeEs={(v) => patch({ nameEs: v })}
            placeholderEn={`${kind} name`}
            placeholderEs="Nombre"
            suggestion={suggestion}
            onEnter={submit}
          />
        </div>

        <div className="prm-field">
          <span className="prm-label">
            {t("Description")}
            <LimitError max={DESCRIPTION_MAX} values={[draft.descEn, draft.descEs]} />
          </span>
          <RichTextField
            en={draft.descEn}
            es={draft.descEs}
            onChangeEn={(v) => patch({ descEn: v })}
            onChangeEs={(v) => patch({ descEs: v })}
            placeholderEn="Description"
            placeholderEs="Descripción"
            minRows={2}
            maxLength={DESCRIPTION_MAX}
          />
        </div>
      </div>
    </PrmModal>
  );
}

// A Course's children in render order, one block each: a Lesson (numbered
// among the Lessons), or a loose Task — one pinned straight to the Course
// rather than to a Lesson — which is a block of its own (Figma 1259:1622).
// Consecutive loose Tasks never share one.
type CourseGroup =
  | { kind: "task"; key: string; task: CertTask }
  | { kind: "lesson"; key: string; lesson: CertLesson; num: number };

function groupChildren(children: CourseChild[]): CourseGroup[] {
  let lessonNum = 0;
  return children.map((ch): CourseGroup =>
    ch.kind === "task"
      ? { kind: "task", key: ch.task.id, task: ch.task }
      : { kind: "lesson", key: ch.lesson.id, lesson: ch.lesson, num: ++lessonNum },
  );
}

/* Publishing leaves nothing blank (spec review 2026-10-09): every Course
   holds at least one Lesson or Task, and every Lesson at least one Task — so
   the Certification has a Task somewhere. Each empty node is one gap, named
   the way the builder labels it, so the blocked Create tooltip says which. */
type EmptyNode = { key: string; label: string };
function emptyNodes(courses: CertCourse[]): EmptyNode[] {
  return courses.flatMap((co, i) => {
    const course = `Course ${i + 1} “${co.nameEn || "Untitled Course"}”`;
    if (co.children.length === 0) {
      return [{ key: `emptyCourse:${co.id}`, label: `${course} has no Lessons or Tasks` }];
    }
    return groupChildren(co.children).flatMap((g) =>
      g.kind === "lesson" && g.lesson.tasks.length === 0
        ? [
            {
              key: `emptyLesson:${g.lesson.id}`,
              label: `Lesson ${g.num} “${g.lesson.nameEn || "Untitled Lesson"}” in ${course} has no Tasks`,
            },
          ]
        : [],
    );
  });
}

// The right pane: the selected Course's header (eyebrow · name · description ·
// kebab), then one block per child — a Lesson with its Tasks, closed by an
// "Add Tasks" row, or a loose Task as a block of its own — and the Add Lesson /
// Add Task footer.
function CoursePane({
  course,
  index,
  flagged,
  allTasks,
  dnd,
  onUpdateTask,
  onRemoveTask,
  onToggleHidden,
  onOpenEditor,
  onRemove,
  onCreateTask,
  onAddExistingTask,
  onAddLesson,
  onCreateTaskInLesson,
  onAddExistingTaskInLesson,
  onToggleLessonHidden,
  onOpenLessonEditor,
  onRemoveLesson,
}: {
  course: CertCourse;
  index: number;
  /** Publish gaps showing now — see TasksStep `flagged`. */
  flagged: ReadonlySet<string>;
  allTasks: CertTask[];
  dnd: (scope: string, id: string) => DndProps;
  onUpdateTask: (taskId: string, patch: Partial<CertTask>) => void;
  onRemoveTask: (taskId: string) => void;
  onToggleHidden: () => void;
  /** Opens the Course modal on this Course ("Edit" in its More menu). */
  onOpenEditor: () => void;
  onRemove: () => void;
  onCreateTask: (taskType: TaskTypeKey) => void;
  onAddExistingTask: () => void;
  onAddLesson: () => void;
  onCreateTaskInLesson: (lessonId: string, taskType: TaskTypeKey) => void;
  onAddExistingTaskInLesson: (lessonId: string) => void;
  onToggleLessonHidden: (lessonId: string) => void;
  /** Opens the Lesson modal on that Lesson (the pencil in its kebab). */
  onOpenLessonEditor: (lesson: CertLesson) => void;
  onRemoveLesson: (lessonId: string) => void;
}) {
  const t = useDsText();
  const childScope = `course:${course.id}`;
  const groups = groupChildren(course.children);
  return (
    <div className={`ctb-course ${course.hidden ? "hidden" : ""}`}>
      {/* Header (Figma 890:3176): COURSE n · name · description, with the
          32px "More" button at the far right. */}
      <div className="ctb-course-head">
        <div className="ctb-course-titles">
          <div className="ctb-eyebrow">Course {index}</div>
          <div className="ctb-course-name-row">
            <h2 className="ctb-course-name">{course.nameEn || "Untitled Course"}</h2>
            {course.hidden && <span className="co-status-pill co-status-pill--accent cert-hidden-pill">Hidden</span>}
          </div>
          {course.descEn && <p className="ctb-course-desc">{course.descEn}</p>}
        </div>
        <Dropdown
          width="auto"
          align="right"
          panelClass="ctb-menu"
          trigger={({ open, toggle }) => (
            <CourseMoreButton open={open} toggle={toggle} />
          )}
        >
          {({ close }) => (
            <NodeMenuItems
              hidden={!!course.hidden}
              close={close}
              onEdit={onOpenEditor}
              onToggleHidden={onToggleHidden}
              onRemove={onRemove}
            />
          )}
        </Dropdown>
      </div>

      {/* `is-single`: one child means nothing to drag against — see .ctb-list. */}
      <div className={`ctb-groups${course.children.length === 1 ? " is-single" : ""}`}>
        {course.children.length === 0 && (
          <div className={`ctb-empty${flagged.has(`emptyCourse:${course.id}`) ? " has-error" : ""}`}>
            {flagged.has(`emptyCourse:${course.id}`)
              ? "This Course is empty. Add a Lesson or a Task before publishing."
              : "No Tasks yet — add a Task or a Lesson to get started."}
          </div>
        )}

        {groups.map((g) =>
          g.kind === "task" ? (
            // A loose Task is a block of its own (Figma 1259:1622). More are
            // added from the footer's "Add Task Directly to Lesson".
            <TaskRow
              key={g.key}
              inCourse
              task={g.task}
              allTasks={allTasks}
              dndRow={dnd(childScope, g.task.id)}
              onUpdate={(patch) => onUpdateTask(g.task.id, patch)}
              onRemove={() => onRemoveTask(g.task.id)}
            />
          ) : (
            <LessonCard
              key={g.key}
              lesson={g.lesson}
              num={g.num}
              empty={flagged.has(`emptyLesson:${g.lesson.id}`)}
              allTasks={allTasks}
              dnd={dnd}
              dndRow={dnd(childScope, g.lesson.id)}
              onUpdateTask={onUpdateTask}
              onRemoveTask={onRemoveTask}
              onToggleHidden={() => onToggleLessonHidden(g.lesson.id)}
              onOpenEditor={() => onOpenLessonEditor(g.lesson)}
              onRemove={() => onRemoveLesson(g.lesson.id)}
              onCreateTask={(taskType) => onCreateTaskInLesson(g.lesson.id, taskType)}
              onAddExistingTask={() => onAddExistingTaskInLesson(g.lesson.id)}
            />
          ),
        )}
      </div>

      {/* Course-level adds (Figma 1256:1250 "Add Actions"): Add Lesson is the
          primary — a full-width dashed card — and adding a loose Task is the
          quiet link under it, since a Task normally belongs to a Lesson. */}
      <div className="ctb-foot">
        <button className="ctb-add-primary" onClick={onAddLesson}>
          <PlusThinIcon />
          {t("Add Lesson")}
        </button>
        <AddTaskMenu
          label={t("Add Task Directly to Lesson")}
          onCreateNew={onCreateTask}
          onAddExisting={onAddExistingTask}
        />
      </div>
    </div>
  );
}

// A Lesson block (Figma 1244:2344 "Lesson - Default"): a tinted 12px-radius
// block holding a header row — grip · LESSON n eyebrow, name, description ·
// kebab — above an inset card of its Task rows, closed by an "Add Tasks" row
// that adds into this Lesson. A Lesson is always expanded — it doesn't fold.
function LessonCard({
  lesson,
  num,
  empty = false,
  allTasks,
  dnd,
  dndRow,
  onUpdateTask,
  onRemoveTask,
  onToggleHidden,
  onOpenEditor,
  onRemove,
  onCreateTask,
  onAddExistingTask,
}: {
  lesson: CertLesson;
  num: number;
  /** Flagged publish gap: the Lesson holds no Task. */
  empty?: boolean;
  allTasks: CertTask[];
  dnd: (scope: string, id: string) => DndProps;
  dndRow: DndProps;
  onUpdateTask: (taskId: string, patch: Partial<CertTask>) => void;
  onRemoveTask: (taskId: string) => void;
  onToggleHidden: () => void;
  onOpenEditor: () => void;
  onRemove: () => void;
  onCreateTask: (taskType: TaskTypeKey) => void;
  onAddExistingTask: () => void;
}) {
  const t = useDsText();
  const taskScope = `lesson:${lesson.id}`;
  return (
    // The whole block takes a drop (not just its header), so a Lesson with a
    // long Task list is an easy target for a sibling being dragged.
    <div
      className={`ctb-lesson${lesson.hidden ? " hidden" : ""}${empty ? " has-error" : ""}`}
      {...dndRow.target}
    >
      <div className="ctb-lesson-head">
        <DragDots className="ctb-grip" {...dndRow.handle} />
        <div className="ctb-lesson-titles">
          <div className="ctb-lesson-eyebrow">
            Lesson {num}
            {empty && <span className="form-label-error">{t("Add at least one Task")}</span>}
          </div>
          <div className="ctb-lesson-name-row">
            <span className="ctb-lesson-name">{lesson.nameEn || "Untitled Lesson"}</span>
            {lesson.hidden && <span className="co-status-pill co-status-pill--accent cert-hidden-pill">Hidden</span>}
          </div>
          {lesson.descEn && <div className="ctb-lesson-desc">{lesson.descEn}</div>}
        </div>
        {/* 1244:1779 — on hover the lone kebab becomes a two-tile pill:
            Edit, then the kebab. */}
        <span className="ctb-lesson-acts">
          <button
            className="ctb-lesson-edit"
            aria-label={t("Edit Lesson")}
            title={t("Edit Lesson")}
            onClick={onOpenEditor}
          >
            <PencilIcon />
          </button>
          <RowMenu label="Lesson actions">
            {({ close }) => (
              <NodeMenuItems
                hidden={!!lesson.hidden}
                close={close}
                onEdit={onOpenEditor}
                onToggleHidden={onToggleHidden}
                onRemove={onRemove}
              />
            )}
          </RowMenu>
        </span>
      </div>

      {/* 1245:2473 — the Tasks sit in their OWN card, inset 24px inside the
          Lesson block rather than sharing its frame. */}
      <div className="ctb-lesson-body">
        <div className={`ctb-tasktable${lesson.tasks.length === 1 ? " is-single" : ""}`}>
          {lesson.tasks.map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              allTasks={allTasks}
              dndRow={dnd(taskScope, t.id)}
              onUpdate={(patch) => onUpdateTask(t.id, patch)}
              onRemove={() => onRemoveTask(t.id)}
            />
          ))}
          <AddTaskRow
            full={lesson.tasks.length >= MAX_LESSON_TASKS}
            onCreateNew={onCreateTask}
            onAddExisting={onAddExistingTask}
          />
        </div>
      </div>
    </div>
  );
}

// The 16px horizontal kebab on Lesson and Task rows (Figma "Kebab Menu -
// Horizontal"), wrapping the shared Dropdown.
function RowMenu({
  label,
  tile,
  children,
}: {
  label: string;
  /** Trigger on the 32px "More Button" tile (the Course header's) instead of
   *  the bare 16px kebab — a Task directly in a Course (1259:1629). */
  tile?: boolean;
  children: (args: { close: () => void }) => React.ReactNode;
}) {
  return (
    <Dropdown
      // 1244:1831 hugs its widest item (108px for the Lesson menu, 224 for the
      // Task one) rather than sitting at a fixed width.
      width="auto"
      align="right"
      panelClass="ctb-menu"
      trigger={({ open, toggle }) =>
        tile ? (
          <CourseMoreButton label={label} open={open} toggle={toggle} />
        ) : (
          <RowKebab label={label} open={open} toggle={toggle} />
        )
      }
    >
      {children}
    </Dropdown>
  );
}

/* The Course header's 32px "More" tile and the Courses-panel row kebab. Like
   RowKebab below, each is a component so `useTipWhileClosed` can run. */
function CourseMoreButton({
  label = "Course actions",
  open,
  toggle,
}: {
  label?: string;
  open: boolean;
  toggle: () => void;
}) {
  const hint = useTipWhileClosed(label, open);
  return (
    <button
      className="cta-quiet cta-quiet--icon"
      aria-label={label}
      data-tip={hint}
      onClick={(e) => { e.stopPropagation(); toggle(); }}
    >
      <RowKebabIcon />
    </button>
  );
}

/* Its own component so the tip hook can run: the trigger above is a render
   prop, and the label must not hang over the panel while the menu is open. */
function RowKebab({
  label,
  open,
  toggle,
}: {
  label: string;
  open: boolean;
  toggle: () => void;
}) {
  const hint = useTipWhileClosed(label, open);
  return (
    <button
      className={`ctb-row-kebab${open ? " is-open" : ""}`}
      aria-label={label}
      data-tip={hint}
      onClick={(e) => { e.stopPropagation(); toggle(); }}
    >
      <RowKebabIcon />
    </button>
  );
}

// The "Add Tasks" row that closes a Lesson's Task card (Figma 894:3500). Opens
// the shared picker: pull from the library, or create a new Task of a chosen
// type.
function AddTaskRow({
  full = false,
  onCreateNew,
  onAddExisting,
}: {
  /** The Lesson already holds MAX_LESSON_TASKS: the row greys out and opens
   *  nothing. `aria-disabled` so it can still show its tip on hover. */
  full?: boolean;
  onCreateNew: (t: TaskTypeKey) => void;
  onAddExisting: () => void;
}) {
  if (full) {
    return (
      <button className="ctb-add-row is-disabled" aria-disabled data-tip={LESSON_FULL_TIP}>
        <PlusThinIcon />
        Add Tasks
      </button>
    );
  }
  return (
    <Dropdown
      width="auto"
      panelClass="ctb-menu"
      trigger={({ toggle }) => (
        <button className="ctb-add-row" onClick={toggle}>
          <PlusThinIcon />
          Add Tasks
        </button>
      )}
    >
      {({ close }) => (
        <AddTaskMenuContent
          onCreateNew={(t) => { onCreateNew(t); close(); }}
          onAddExisting={() => { onAddExisting(); close(); }}
        />
      )}
    </Dropdown>
  );
}

// The prerequisites a Task's Access Restriction names, resolved to live Task
// names — a prerequisite that was since deleted simply drops out.
function gatePrereqs(task: CertTask, allTasks: CertTask[]): string[] {
  if (!task.restriction?.enabled) return [];
  // A prerequisite outside the tree is a library Task — the ID Upload Task.
  return task.restriction.taskIds
    .map((id) => allTasks.find((t) => t.id === id)?.name ?? taskById(id)?.name)
    .filter((n): n is string => !!n);
}

// The restriction banner under a gated Task (Figma 1246:2615), naming its
// prerequisites. Nothing at all while there are none to name. The ID Upload
// Task leads with its own clause — it opens the gate at In Review OR
// Completed — and the rest share "is/are completed":
//   ID Upload is In Review or Completed, and A, B are completed
//   ID Upload is In Review or Completed, or A or B is completed
function TaskGate({ names, mode }: { names: string[]; mode: AccessRestriction["mode"] }) {
  const t = useDsText();
  if (names.length === 0) return null;
  const idName = names.find((name) => isIdUploadCertTask({ name }));
  const rest = names.filter((name) => name !== idName);
  const joiner = mode === "all" ? ", " : " or ";
  // "A and B are completed" vs. the single-prerequisite / any-of "is completed".
  const verb = mode === "all" && rest.length > 1 ? "are completed" : "is completed";
  // The line is one ellipsized row; when it's cut off, hovering shows it whole.
  const idClause = idName ? `${idName} is In Review or Completed` : "";
  const restClause = rest.length > 0 ? `${rest.join(joiner)} ${verb}` : "";
  const sentence = `${t("Not Available Unless:")} ${[idClause, restClause]
    .filter(Boolean)
    .join(mode === "all" ? ", and " : ", or ")}`;
  return (
    <div className="ctb-task-gate">
      <span className="ctb-task-gate-icon"><RestrictionLockIcon /></span>
      <p className="ctb-task-gate-text" data-tip={sentence} data-tip-overflow>
        {t("Not Available Unless:")}{" "}
        {idName && (
          <>
            <strong>{idName}</strong> is In Review or Completed
            {rest.length > 0 && (mode === "all" ? ", and " : ", or ")}
          </>
        )}
        {rest.map((name, i) => (
          <Fragment key={i}>
            {i > 0 && joiner}
            <strong>{name}</strong>
          </Fragment>
        ))}
        {rest.length > 0 && ` ${verb}`}
      </p>
    </div>
  );
}

/* Figma 1334:2145 / 1334:2157 — a Task that needs a paid subscription carries
   this mark right after its name: the node's amber wallet glyph (12px, exported
   verbatim to src/assets) on an 18px amber-wash disc. It replaced the
   "Requires Subscription" text pill. Hover or focus explains it through the
   shared tooltip. */
const SUBSCRIPTION_TIP = "Requires a Subscription — not available on the Free Trial";

export function SubscriptionMark() {
  return (
    <span
      className="cert-sub-mark"
      role="img"
      tabIndex={0}
      aria-label={SUBSCRIPTION_TIP}
      data-tip={SUBSCRIPTION_TIP}
    >
      <span className="cert-sub-mark-glyph">
        <img src={requiresSubscriptionIcon} alt="" />
      </span>
    </span>
  );
}

// A Task row (Figma 1244:2354): grip · name · state pills · meta · kebab. The
// type is named by the meta, not by a leading glyph. The Access Restriction
// editor lives in the kebab. A Task whose restriction is configured carries the
// gate pill under the row (Figma 894:3496 "Secondary Button"), naming its
// prerequisites.
function TaskRow({
  task,
  inCourse,
  allTasks,
  dndRow,
  onUpdate,
  onRemove,
}: {
  task: CertTask;
  /** Pinned straight to the Course, not to a Lesson (Figma 1259:1622 "Task in
   *  Course"): the row is a tinted block of its own, drawn like a Lesson header
   *  — a TASK eyebrow over the name, and the 32px More tile. */
  inCourse?: boolean;
  allTasks: CertTask[];
  dndRow: DndProps;
  onUpdate: (patch: Partial<CertTask>) => void;
  onRemove: () => void;
}) {
  const t = useDsText();
  const toast = useContext(CertToast);
  // The Access Restriction modal.
  const [restricting, setRestricting] = useState(false);
  // The "Edit" placeholder and the Delete confirm.
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // A restriction counts only while it still names a live Task — one whose
  // prerequisites have all left the tree is no gate at all.
  const restricted = gatePrereqs(task, allTasks).length > 0;
  // A Task pulled from the library is owned by the Certifications it already
  // belongs to (this one is still unsaved, so it never appears in the list).
  const sharedWith = task.usedIn ?? [];
  const prereqs = gatePrereqs(task, allTasks);
  // The ID Upload Task stays while any Access Restriction here names it.
  const pinReason = idUploadPinReason(task, allTasks);
  const pinned = !!pinReason;
  const pills = (
    <>
      {task.requiresSubscription && <SubscriptionMark />}
    </>
  );

  return (
    <div
      className={`ctb-task-wrap${prereqs.length > 0 ? " has-gate" : ""}${
        inCourse ? " ctb-course-task" : ""
      }`}
      {...dndRow.target}
    >
      <div className="ctb-task">
        <DragDots className="ctb-grip" {...dndRow.handle} />
        {inCourse ? (
          <div className="ctb-task-titles">
            <div className="ctb-lesson-eyebrow">Task</div>
            <div className="ctb-task-name-row">
              <span className="ctb-task-name">{task.name}</span>
              {pills}
            </div>
          </div>
        ) : (
          <div className="ctb-task-name-row">
            <span className="ctb-task-name">{task.name}</span>
            {pills}
          </div>
        )}
        <span className="ctb-row-meta">{taskMeta(task)}</span>
        <span className="ctb-row-acts">
          <RowMenu label="Task actions" tile={inCourse}>
            {({ close }) => (
              // 1246:2642 — Edit · Add Access Restriction · Remove Task ·
              // Delete Task. Delete is disabled, with its reason on a second
              // line, whenever the Task is reused from the library.
              <div className="menu">
                <button className="menu-item" onClick={() => { setEditing(true); close(); }}>
                  <span className="menu-item-icon"><MenuEditIcon /></span>
                  Edit
                </button>
                <button className="menu-item" onClick={() => { setRestricting(true); close(); }}>
                  <span className={`menu-item-icon ${restricted ? "is-on" : ""}`}><AccessRestrictionIcon /></span>
                  {restricted ? "Edit Access Restriction" : "Add Access Restriction"}
                </button>
                {pinned ? (
                  <button className="menu-item" disabled>
                    <span className="menu-item-icon"><RemoveCircleIcon /></span>
                    <span className="menu-item-stack">
                      Remove Task
                      <span className="menu-item-sub">{pinReason}</span>
                    </span>
                  </button>
                ) : (
                  <button className="menu-item" onClick={() => { onRemove(); close(); toast("Task Removed"); }}>
                    <span className="menu-item-icon"><RemoveCircleIcon /></span>
                    Remove Task
                  </button>
                )}
                {pinned ? (
                  <button className="menu-item" disabled>
                    <span className="menu-item-icon"><MenuDeleteIcon /></span>
                    <span className="menu-item-stack">
                      Delete Task
                      <span className="menu-item-sub">{pinReason}</span>
                    </span>
                  </button>
                ) : sharedWith.length > 0 ? (
                  <button className="menu-item" disabled>
                    <span className="menu-item-icon"><MenuDeleteIcon /></span>
                    <span className="menu-item-stack">
                      Delete Task
                      <span className="menu-item-sub">This Task is a part of other Certifications</span>
                    </span>
                  </button>
                ) : (
                  <button className="menu-item danger" onClick={() => { setDeleting(true); close(); }}>
                    <span className="menu-item-icon"><MenuDeleteIcon /></span>
                    Delete Task
                  </button>
                )}
              </div>
            )}
          </RowMenu>
        </span>
      </div>
      <TaskGate names={prereqs} mode={task.restriction?.mode ?? "all"} />
      {restricting &&
        createPortal(
          <AccessRestrictionModal
            task={task}
            allTasks={allTasks}
            onCancel={() => setRestricting(false)}
            onSave={(restriction) => {
              const had = !!task.restriction?.enabled;
              onUpdate({ restriction });
              setRestricting(false);
              toast(
                !restriction
                  ? "Access Restriction Removed"
                  : had
                    ? "Access Restriction Updated"
                    : "Access Restriction Added",
              );
            }}
          />,
          document.body,
        )}

      {/* Placeholder — the Task editor itself is a separate flow, and this
          wizard only knows how to CREATE Tasks (CertSplitTaskWizard). */}
      {editing &&
        createPortal(
        <PrmModal
          title={t("Edit Task")}
          confirmLabel="Got it"
          hideCancel
          onCancel={() => setEditing(false)}
          onConfirm={() => setEditing(false)}
        >
          <p className="prm-content">
            Editing "{task.name}" opens the Task editor, which isn't wired up from the
            Certification builder yet.
          </p>
        </PrmModal>,
        document.body,
      )}

      {deleting &&
        createPortal(
        <PrmModal
          title={t("Delete Task?")}
          confirmLabel={t("Delete Task")}
          danger
          doubleConfirm={
            <>
              <strong>{task.name}</strong> will be permanently deleted. This can't be undone.
            </>
          }
          onCancel={() => setDeleting(false)}
          onConfirm={() => { setDeleting(false); onRemove(); toast("Task Deleted"); }}
        >
          <p className="prm-content">
            "{task.name}" will be deleted, not just removed from this Course. This can't be undone.
          </p>
        </PrmModal>,
        document.body,
      )}
    </div>
  );
}

/* Add / Edit Access Restriction — a modal off the Task's 3-dot menu. Two
   fields: the prerequisite Tasks (a searchable multi-select of every OTHER Task
   in the Certification, in tree order across all Courses, open as the modal
   opens), then whether ALL of them or ANY ONE must be completed. Saving with a
   restriction in place offers "Remove Restriction" beside the CTA. */
function AccessRestrictionModal({
  task,
  allTasks,
  onCancel,
  onSave,
}: {
  task: CertTask;
  allTasks: CertTask[];
  onCancel: () => void;
  /** `undefined` removes the restriction. */
  onSave: (restriction: AccessRestriction | undefined) => void;
}) {
  const t = useDsText();
  // A restriction whose Tasks have all left the tree opens as a new one.
  const existing =
    task.restriction?.enabled && task.restriction.taskIds.some((id) => allTasks.some((t) => t.id === id))
      ? task.restriction
      : undefined;
  /* The Certification's own Tasks. The library's ID Upload Task is one of
     them only once it has been added to this Certification's tree; until then
     it is listed greyed out with a pill saying so, and can't be picked. */
  /* A Certification can hold several ID Upload Tasks (one before each
     proctored Quiz), all named alike, so the list offers ONE: the one this
     restriction already names, else the nearest one above this Task in tree
     order, else the first. */
  const idUploads = allTasks.filter(isIdUploadCertTask);
  const selfAt = allTasks.findIndex((t) => t.id === task.id);
  const idPick =
    idUploads.find((t) => task.restriction?.taskIds.includes(t.id)) ??
    [...idUploads].reverse().find((t) => allTasks.indexOf(t) < selfAt) ??
    idUploads[0];
  const options: { id: string; name: string }[] = allTasks.filter(
    (t) => t.id !== task.id && (!isIdUploadCertTask(t) || t.id === idPick?.id),
  );
  const idUpload = getTasks().find((t) => isIdUpload(t) && !t.hidden);
  const idUploadMissing = !!idUpload && !allTasks.some((t) => t.name === idUpload.name);
  const [ids, setIds] = useState<string[]>(
    (existing?.taskIds ?? []).filter((id) => options.some((o) => o.id === id)),
  );
  /* A proctored Quiz is always gated behind the ID Upload Task in its tree:
     that pick is pinned (no ×, can't be unticked), the restriction itself
     can't be removed, and Unlocks When stays on All — with Any One, finishing
     another Task would skip the ID. */
  const pinnedId = isProctoredQuiz(task) && idPick?.id !== task.id ? idPick : undefined;
  const [mode, setMode] = useState<AccessRestriction["mode"]>(pinnedId ? "all" : existing?.mode ?? "all");

  // PrmModal has no key handling of its own, so the owner closes on Escape.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  // The shared MultiSelect speaks labels, so Tasks travel by name and are
  // mapped back to ids (the first Task of that name, in tree order).
  // The ID Upload Task always leads the list — picked or locked.
  const otherNames = options.map((o) => o.name).filter((n) => n !== idUpload?.name);
  const names = idUpload && (idUploadMissing || options.some((o) => o.name === idUpload.name))
    ? [idUpload.name, ...otherNames]
    : otherNames;
  const picked = ids.map((id) => options.find((o) => o.id === id)?.name).filter((n): n is string => !!n);
  // One Task (or none yet) leaves nothing for Unlocks When to decide, and a
  // proctored Quiz is held on All.
  const single = ids.length <= 1;
  const modeLocked = single || !!pinnedId;
  // Editing with nothing changed has nothing to save (the Save Changes gate).
  const initialIds = (existing?.taskIds ?? []).filter((id) => options.some((o) => o.id === id));
  const unchanged =
    !!existing &&
    mode === existing.mode &&
    ids.length === initialIds.length &&
    ids.every((id) => initialIds.includes(id));
  const setPicked = (next: string[]) =>
    setIds(
      next
        .map((name) => options.find((o) => o.name === name)?.id)
        .filter((id): id is string => !!id),
    );

  return (
    <PrmModal
      drawer
      title={existing ? "Edit Access Restriction" : "Add Access Restriction"}
      description={`Learners can't start "${task.name}" until the Tasks below are completed.`}
      confirmLabel={existing ? "Save Restriction" : "Add Restriction"}
      confirmDisabled={ids.length === 0 || unchanged}
      confirmTip={ids.length > 0 && unchanged ? NO_CHANGES_TIP : undefined}
      footerExtra={
        existing && !pinnedId ? (
          <button className="prm-quiet" onClick={() => onSave(undefined)}>
            Remove Restriction
          </button>
        ) : undefined
      }
      onCancel={onCancel}
      onConfirm={() => onSave({ enabled: true, mode, taskIds: ids })}
    >
      <div className="prm-stack">
        <div className="prm-field">
          <label className="prm-label">{t("Tasks")}</label>
          <MultiSelect
            options={names}
            value={picked}
            onChange={setPicked}
            locked={
              idUploadMissing
                ? {
                    [idUpload!.name]: {
                      detail: "Add to this Certification first",
                      tip: "Add the ID Upload Task to this Certification's Courses first, then it can gate other Tasks.",
                    },
                  }
                : undefined
            }
            fixed={
              pinnedId
                ? { [pinnedId.name]: "Required: this Quiz is proctored, so learners upload their ID first." }
                : undefined
            }
            placeholder={t("Select Tasks")}
            searchPlaceholder={t("Search Tasks...")}
            popupMenu
            defaultOpen
          />
          {/* Whenever the ID Upload Task is picked, say when it counts: the
              learner moves on once the ID is In Review — no wait for approval. */}
          {pinnedId ? (
            <p className="form-help">
              {t(`This Quiz is proctored, so learners must upload their ID before starting it. ${pinnedId.name} is required and can't be removed. It counts once the ID is In Review or Completed.`)}
            </p>
          ) : (
            idUpload &&
            picked.includes(idUpload.name) && (
              <p className="form-help">
                {t(`${idUpload.name} counts once the learner's ID is In Review or Completed.`)}
              </p>
            )
          )}
        </div>
        {/* Both answers are real choices, so the chosen one takes the
            Single-Select's accent state (639:895) — the neutral fill is the
            modal card's own 20% wash and would vanish into it. */}
        <div className="prm-field">
          <label className="prm-label">{t("Unlocks When")}</label>
          {/* With one Task, All and Any One mean the same thing — the
              choice only opens up from the second Task. */}
          <div className={`seg-control${modeLocked ? " is-disabled" : ""}`} aria-disabled={modeLocked || undefined}>
            <button
              type="button"
              className={`seg-btn${mode === "all" ? " active accent" : ""}`}
              aria-pressed={mode === "all"}
              disabled={modeLocked}
              onClick={() => setMode("all")}
            >
              {t("All Tasks are Completed")}
            </button>
            <button
              type="button"
              className={`seg-btn${mode === "any" ? " active accent" : ""}`}
              aria-pressed={mode === "any"}
              disabled={modeLocked}
              onClick={() => setMode("any")}
            >
              {t("Any One Task is Completed")}
            </button>
          </div>
          {pinnedId ? (
            <p className="form-help">{t("A proctored Quiz needs every Task above, so ID Upload can't be skipped.")}</p>
          ) : (
            single && <p className="form-help">{t("Add a second Task to choose between All and Any One.")}</p>
          )}
        </div>
      </div>
    </PrmModal>
  );
}

// "+ Add Task" entry point. Opens a menu with two paths: add existing Tasks from
// the library (opens the full-table picker — search, filters, preview, multi-
// select), or create a new Task (pick a type → opens the split-screen Task
// creation UI).
function AddTaskMenu({
  label,
  onCreateNew,
  onAddExisting,
}: {
  label: string;
  onCreateNew: (t: TaskTypeKey) => void;
  onAddExisting: () => void;
}) {
  return (
    <Dropdown
      width="auto"
      panelClass="ctb-menu"
      direction="up"
      trigger={({ toggle }) => (
        <button className="ctb-add-sub" onClick={toggle}>
          <PlusThinIcon />
          {label}
        </button>
      )}
    >
      {({ close }) => (
        <AddTaskMenuContent
          onCreateNew={(t) => { onCreateNew(t); close(); }}
          onAddExisting={() => { onAddExisting(); close(); }}
        />
      )}
    </Dropdown>
  );
}

/* The Add Task menu (Figma 1259:1673 "3-Dot Menu - Add Task to Certification"):
   Create New Task first — with the circle-plus, not a bare one — then the
   singular Add Existing Task. It cascades the way More Filters does: hovering
   (or clicking) Create New Task opens the Task types in a second panel BESIDE
   this one, level with the row, instead of swapping this list out for a
   "Choose a Task type" view. The panel opens to the right, or to the left when
   the right side would run off the window. */
function AddTaskMenuContent({
  onCreateNew,
  onAddExisting,
}: {
  onCreateNew: (t: TaskTypeKey) => void;
  onAddExisting: () => void;
}) {
  // Offset of the Create New Task row inside the panel, while the types are open.
  const [typesTop, setTypesTop] = useState<number | null>(null);
  const [flip, setFlip] = useState(false);
  const subRef = useRef<HTMLDivElement | null>(null);

  function openTypes(e: React.SyntheticEvent<HTMLButtonElement>) {
    // The row's offsetParent is the dropdown panel itself (it is positioned),
    // which is also what the types panel is placed against.
    setTypesTop(e.currentTarget.offsetTop);
  }

  // Measured before paint, so the types never flash on the wrong side.
  useLayoutEffect(() => {
    const sub = subRef.current;
    const panel = sub?.parentElement?.closest(".dropdown");
    if (!sub || !panel) return;
    const { left, right } = panel.getBoundingClientRect();
    const needed = sub.offsetWidth + 6 + 8;
    setFlip(right + needed > window.innerWidth && left - needed >= 0);
  }, [typesTop]);

  return (
    <>
      <div className="menu">
        <button
          className={`menu-item${typesTop !== null ? " is-open" : ""}`}
          aria-haspopup="menu"
          aria-expanded={typesTop !== null}
          onMouseEnter={openTypes}
          onFocus={openTypes}
          onClick={openTypes}
        >
          <span className="menu-item-icon"><AddCircleIcon /></span>
          Create New Task
          <span className="ctb-menu-chevron"><ChevronRightIcon /></span>
        </button>
        <button
          className="menu-item"
          onMouseEnter={() => setTypesTop(null)}
          onFocus={() => setTypesTop(null)}
          onClick={onAddExisting}
        >
          <span className="menu-item-icon"><SearchIcon /></span>
          Add Existing Task
        </button>
      </div>

      {typesTop !== null && (
        <div
          ref={subRef}
          className={`cascading-sub cascading-sub--menu${flip ? " is-left" : ""}`}
          role="menu"
          /* −8.5: the panel's own 8px padding + its 0.5px hairline, so the
             first type sits level with the row that opened it. */
          style={{ top: typesTop - 8.5 }}
        >
          <div className="menu">
            {TASK_TYPE_OPTIONS.map(({ key, label: optLabel, icon: Icon }) => (
              <button key={key} className="menu-item" role="menuitem" onClick={() => onCreateNew(key)}>
                <span className="menu-item-icon"><Icon /></span>
                {optLabel}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

// "Import Other Certifications" — the Learning Plan picker. Left column searches
// the Certification library; the right column holds the chosen Certifications in
// the order learners progress through them, with reorder + remove controls. On
// confirm, the parent copies each one's structure in and builds the completion set.
/* ─────────────────  Step 4: Completion  ───────────────── */

// Temporary GUI cap (spec 7.3.7.1) — V1 needs at most 2 Condition Sets; more
// can be enabled later. Raised to 4 with the 2026-09-17 re-sync: 853:1553 now
// draws a fourth set (856:1824), so three is no longer the ceiling.
const MAX_CONDITION_SETS = 4;

function CompletionStep({
  touch,
  data,
  update,
  selfId,
  criteriaLocked = false,
  onUnlockCriteria,
  completions = 0,
  missing = false,
}: {
  touch: (key: string) => void;
  data: WizardData;
  update: (p: Partial<WizardData>) => void;
  /** The Certification being edited — it can't require itself. */
  selfId?: string;
  criteriaLocked?: boolean;
  onUnlockCriteria?: () => void;
  /** Learners who have completed the Certification — the lock banner's count. */
  completions?: number;
  /** Flagged by a publish attempt with no completable Condition Set. */
  missing?: boolean;
}) {
  const t = useDsText();
  const sets = data.conditionSets;
  const atCap = sets.length >= MAX_CONDITION_SETS;

  function addConditionSet() {
    if (atCap) return;
    update({ conditionSets: [...sets, newConditionSet()] });
  }

  // Added as a batch: the picker is a modal that can return several
  // requirements at once, and one update has to carry all of them.
  function addItems(setId: string, items: CompletionItem[]) {
    if (items.length === 0) return;
    update({
      conditionSets: sets.map((s) =>
        s.id === setId ? { ...s, items: [...s.items, ...items] } : s,
      ),
    });
  }

  function removeConditionSet(id: string) {
    update({ conditionSets: sets.filter((s) => s.id !== id) });
  }

  // Clearing out a Condition Set's last requirement drops the set too, the same
  // as its header minus. A set added but never filled in stays put, so there is
  // somewhere to add the first requirement.
  function removeItem(setId: string, itemId: string) {
    update({
      conditionSets: sets.flatMap((s) => {
        if (s.id !== setId) return [s];
        const items = s.items.filter((i) => i.id !== itemId);
        return items.length > 0 ? [{ ...s, items }] : [];
      }),
    });
  }

  return (
    <>
      <div className="form-group" onBlur={leave(() => touch("completion"))}>
        <label className="form-label cc-label">
          {t("Completion Criteria")}<span className="req">*</span>
          {missing && (
            <span className="form-label-error">
              {t("Add at least one Condition Set with a requirement to publish.")}
            </span>
          )}
        </label>
        <CompletionCriteriaGate
          locked={criteriaLocked}
          onUnlock={() => onUnlockCriteria?.()}
          subject="Certification"
          completions={completions}
        >
          <div className="cc-stack">
            {sets.length > 0 && (
              <div className="cc-sets">
                {sets.map((set, idx) => (
                  <Fragment key={set.id}>
                    {idx > 0 && (
                      <div className="cc-or">
                        <div className="cc-or-lead">
                          <span>OR</span>
                        </div>
                      </div>
                    )}
                    {/* Locked (Figma 1378:1946) reads the sets back like
                        the drawer does: no minus, no ✕, no Add Requirement —
                        Edit Criteria on the banner is the only way in. */}
                    <ConditionSetCard
                      set={set}
                      index={idx + 1}
                      selfId={selfId}
                      flagged={missing && set.items.length === 0}
                      onRemove={criteriaLocked ? undefined : () => removeConditionSet(set.id)}
                      onAddItems={criteriaLocked ? undefined : (items) => addItems(set.id, items)}
                      onRemoveItem={
                        criteriaLocked ? undefined : (itemId) => removeItem(set.id, itemId)
                      }
                    />
                  </Fragment>
                ))}
              </div>
            )}

            {!criteriaLocked && (
              <button
                type="button"
                className="cc-add-set"
                onClick={addConditionSet}
                disabled={atCap}
              >
                <span className="cc-add-icon">
                  <PlusThinIcon />
                </span>
                {t("Add Condition Set")}
              </button>
            )}
          </div>
        </CompletionCriteriaGate>

        <p className="form-help">
          {t("Learner must satisfy any one Condition Set in full. Within the Condition Set, all items must be completed.")}
        </p>
      </div>
    </>
  );
}

// The muted suffix that trails a requirement's name on its row ("· Quiz Task"),
// per Figma 853:1553. Every requirement names its own type, so the old coloured
// letter badge is gone.
const ITEM_TASK_META: Record<TaskKind, string> = {
  xapi: "xAPI Task",
  quiz: "Quiz Task",
  "hands-on": "Hands-On Task",
  file: "Resource Task",
};

function itemMeta(item: CompletionItem): string {
  if (item.kind === "task") return ITEM_TASK_META[item.taskKind];
  if (item.kind === "quiz-section") return "Quiz Section";
  return "Certification";
}

// One Condition Set = one panel. The header names the set (and, once it holds
// more than one requirement, spells out that ALL of them are required), the
// body lists the requirements, and the last row is the "+ Add Requirement"
// action — every one of them a row of the same clipped surface. The header's
// 12px minus drops the whole set; the 16px ✕ on a row drops that requirement.
// Each control appears only when its handler is passed, so the Certifications
// drawer reads a set back through this same card with none of them.
function ConditionSetCard({
  set,
  index,
  selfId,
  flagged = false,
  onRemove,
  onAddItems,
  onRemoveItem,
}: {
  set: ConditionSet;
  index: number;
  /** The Certification being edited — left out of the picker. */
  selfId?: string;
  /** An empty set after a blocked publish: the card-table error outline
   *  (1570:3366); the message is in the field's label row. */
  flagged?: boolean;
  onRemove?: () => void;
  onAddItems?: (items: CompletionItem[]) => void;
  onRemoveItem?: (itemId: string) => void;
}) {
  const t = useDsText();
  // "+ Add Requirement" opens the shared table picker (Select Tasks / Select
  // Questions chrome) rather than the 340px dropdown it used to open.
  const [picking, setPicking] = useState(false);
  // Subscribed so a required Certification's renamed name shows at once.
  useLiveCerts();

  return (
    <>
    <div className={`cc-panel${flagged ? " has-error" : ""}`}>
      <div className="cc-row cc-row-head">
        <div className="cc-head-text">
          <span>CONDITION SET {index}</span>
          {set.items.length > 1 && (
            <span>
              · COMPLETE ALL OF THESE:
            </span>
          )}
        </div>
        {onRemove && (
          <button
            className="cc-head-x"
            onClick={onRemove}
            title={t("Remove Condition Set")}
            aria-label={`Remove Condition Set ${index}`}
          >
            <CardMinusIcon />
          </button>
        )}
      </div>

      {set.items.map((item) => (
        <div key={item.id} className="cc-row">
          <div className="cc-row-main">
            <span className="cc-row-name">{itemName(item)}</span>
            <span className="cc-row-meta">· {itemMeta(item)}</span>
          </div>
          {onRemoveItem && (
            <button
              className="cc-row-x"
              onClick={() => onRemoveItem(item.id)}
              aria-label={`Remove ${itemName(item)}`}
            >
              <RowCloseIcon />
            </button>
          )}
        </div>
      ))}

      {onAddItems && (
        <div className="cc-row cc-row-foot">
          <button className="cc-add-req" onClick={() => setPicking(true)}>
            <span className="cc-add-icon">
              <PlusThinIcon />
            </span>
            Add Requirement
          </button>
        </div>
      )}
    </div>

    {/* Portalled to <body>: the panel clips to its 12px radius, and the
        wizard's step container is transformed, which would otherwise turn the
        overlay's position:fixed into a local box (the same gotcha the Task
        wizard's Select Questions hits). */}
    {picking && onAddItems &&
      createPortal(
        <SelectRequirementModal
          existingNames={set.items.flatMap((i) => (i.kind === "cert" ? [] : [i.name]))}
          existingCertIds={set.items.flatMap((i) => (i.kind === "cert" ? [i.certId] : []))}
          excludeCertIds={selfId ? [selfId] : undefined}
          lockedFlag={() => "In this Condition Set"}
          lockedTip={t("Already in this Condition Set — each requirement can be added once.")}
          onCancel={() => setPicking(false)}
          onConfirm={(picks) => {
            onAddItems(picks.map(pickToItem));
            setPicking(false);
          }}
        />,
        document.body,
      )}
    </>
  );
}

/** The picker hands back source rows; the Condition Set stores its own items. */
function pickToItem(pick: RequirementPick): CompletionItem {
  return pick.kind === "task"
    ? {
        kind: "task",
        id: nodeId("it"),
        name: pick.task.name,
        taskKind: TASK_TYPE_TO_KIND[pick.task.type],
      }
    : { kind: "cert", id: nodeId("it"), certId: pick.cert.id };
}

/* ─────────────────  Step 5: Paywall  ───────────────── */

// The step's radio titles, also what the Certifications drawer prints.
const ACCESS_TYPE_LABEL: Record<AccessType, string> = {
  open: "Open-To-All (free)",
  "non-consumable": "Non-Consumable",
  consumable: "Consumable",
};
const PROGRESS_LABEL: Record<ConsumableProgress, string> = {
  reset: "Reset Progress",
  preserve: "Preserve Progress",
};

function PaywallStep({
  data,
  update,
}: {
  data: WizardData;
  update: (p: Partial<WizardData>) => void;
}) {
  const t = useDsText();
  return (
    <>
      <div className="form-group">
        <label className="form-label">{t("Access Type")}</label>
        <div className="radio-card-group">
          <RadioCard
            selected={data.accessType === "open"}
            onSelect={() => update({ accessType: "open" })}
            title={ACCESS_TYPE_LABEL.open}
            desc={t("Free for any user who can see the Certification. Access depends on B2C tier.")}
          />
          <RadioCard
            selected={data.accessType === "non-consumable"}
            onSelect={() => update({ accessType: "non-consumable" })}
            title={ACCESS_TYPE_LABEL["non-consumable"]}
            desc="One-time purchase. Access is permanent once purchased."
          />
          <RadioCard
            selected={data.accessType === "consumable"}
            onSelect={() => update({ accessType: "consumable" })}
            title={ACCESS_TYPE_LABEL.consumable}
            desc={t("Access lasts until an admin revokes it from Who Paid. The user can then buy it again.")}
          />
        </div>
      </div>

      {data.accessType !== "open" && (
        <div className="form-group">
          <label className="form-label">{t("Product IDs")}</label>
          <PriceIdFields
            value={data.priceIds}
            onChange={(ids) => update({ priceIds: ids })}
          />
          <p className="form-help">{t("Enter the Product IDs from the respective stores.")}</p>
        </div>
      )}

      {/* Repurchase behaviour applies only to Consumable paywalls. */}
      {data.accessType === "consumable" && (
        <div className="form-group">
          <label className="form-label">{t("Progress on Repurchase")}</label>
          <div className="radio-card-group">
            <RadioCard
              selected={data.consumableProgress === "reset"}
              onSelect={() => update({ consumableProgress: "reset" })}
              title={PROGRESS_LABEL.reset}
              desc={t("All Task completions, Quiz attempts, and Quiz-Section completions for Tasks within the Certification are cleared for that user. On repurchase, the user starts fresh.")}
            />
            <RadioCard
              selected={data.consumableProgress === "preserve"}
              onSelect={() => update({ consumableProgress: "preserve" })}
              title={PROGRESS_LABEL.preserve}
              desc="Completions and attempts are preserved. On repurchase, the user picks up where they left off."
            />
          </div>
          <p className="form-help">
            {t("Only applies to Consumable Certifications. Reset will be required if and when we are allowed to offer OSHA ourselves.")}
          </p>
        </div>
      )}
    </>
  );
}

/* ─────────────────  Step 6: Audience  ───────────────── */

/* The step edits `contentTags` through three flat wizard fields. Audience is the
   All / B2B-only switch, which is one `userType` tag or none; Trade and
   Partnership take any number of values (MultiSelect). */
const AUDIENCE_ALL = "All Users";
const AUDIENCE_B2B = "B2B Companies Only";
const AUDIENCE_OPTIONS = [AUDIENCE_ALL, AUDIENCE_B2B] as const;

function AudienceStep({
  data,
  update,
}: {
  data: WizardData;
  update: (p: Partial<WizardData>) => void;
}) {
  const t = useDsText();
  // Product Config's saved B2B Management lists, live.
  const { trades, partnerships } = useB2BConfig();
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

  /* The field shows the DERIVED audience (`audienceOf`, as the Certifications
     table and the Feedback trigger picker read it): any Trade or Partnership
     makes the Certification B2B Companies Only, so while one is set the field
     reads B2B and is locked — clearing them frees it again. The stored tag
     value stays "B2B Only"; the label is the display name. */
  const lockedB2B = valuesOf("trade").length > 0 || valuesOf("partnership").length > 0;
  const audience = audienceOf(recordTags(data.contentTags)) as (typeof AUDIENCE_OPTIONS)[number];

  return (
    <>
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
          {t("Choose \"B2B Companies Only\" to hide this Certification from B2C users. \"All Users\" means no audience restriction. B2C is still excluded if you set a Trade or Partnership below.")}
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Trade")}</label>
        <MultiSelect
          options={trades}
          value={valuesOf("trade")}
          onChange={(v) => setValues("trade", v)}
          placeholder={t("Select Trades")}
          searchPlaceholder={t("Search Trades...")}
        />
        <p className="form-help">
          {t("Only companies tagged with a Trade you pick will see this Certification. Picking more than one Trade widens the audience \u2014 a company needs to match just one. Leave blank so every company can see it.")}
        </p>
      </div>

      <div className="form-group">
        <label className="form-label">{t("Partnership")}</label>
        <MultiSelect
          options={partnerships}
          value={valuesOf("partnership")}
          onChange={(v) => setValues("partnership", v)}
          placeholder={t("Select Partnerships")}
          searchPlaceholder={t("Search Partnerships...")}
        />
        <p className="form-help">
          {t("Only companies in a Partnership you pick will see this Certification. Picking more than one widens the audience \u2014 a company needs to match just one. Leave blank so every company can see it, partnered or not.")}
        </p>
      </div>
    </>
  );
}

/* ─────────────────  Read-only summary (Certifications drawer)  ───────────────── */

/* Every field this wizard edits, read back as review cards (Figma 1046:1147) in
   the Certifications row drawer (1316:1846): one card per step, in step order.
   It reads `buildInitialData` — the same data the wizard opens this
   Certification with — so the drawer and the editor can't disagree. The first
   card keeps the drawer node's "Overview" title; the rest take their step's
   name. The bilingual fields show their English half only. */
export function CertificationSummary({
  cert,
  contentLinks,
}: {
  cert: Certification;
  /** The record's Content Links (the preview panel's, Figma 1586:1696) —
   *  left out on the wizard's Review step, which has no such step. */
  contentLinks?: { prereqs: string[]; recommended: string[]; related: string[] };
}) {
  const t = useDsText();
  const lines = (names: string[]) =>
    names.length > 0 && names.map((n) => <div key={n}>{n}</div>);
  // Once per Certification: the sample structure mints fresh node ids.
  const data = useMemo(() => buildInitialData(cert), [cert]);
  // Subscribed so a required Certification's renamed name shows at once.
  useLiveCerts();
  const allTasks = flattenTasks(data.courses);
  const slug = data.slugCustom ? data.slug : slugify(data.nameEn);
  const deepLink = slug ? `${DEEP_LINK_BASE}${slug}` : "";
  const tagsOf = (type: ContentTagType) =>
    data.contentTags
      .filter((t) => t.type === type)
      .map((t) => t.value)
      .join(", ");
  const paid = data.accessType !== "open";
  const criteriaSets = data.conditionSets.filter((set) => set.items.length > 0);
  const singleRequirement = criteriaSets.length === 1 && criteriaSets[0].items.length === 1;
  const tasksCard = (
    <ConfirmCard title={t("Courses, Lessons & Tasks")}>
      <CourseTreeSummary courses={data.courses} allTasks={allTasks} />
    </ConfirmCard>
  );

  return (
    <div className="confirm-cards">
      <ConfirmCard
        title="Overview"
        fillBlanks
        rows={[
          [
            "Time to Complete",
            data.timeValue &&
              formatTimeToComplete({ value: Number(data.timeValue), unit: data.timeUnit }),
          ],
          // The record's own state; Archived shows beside it when set.
          ["Visibility", `${cert.visibility ?? "Visible"}${cert.archived ? " · Archived" : ""}`],
          // One Industry per line (Figma 1517:3805).
          ["Industries", data.industries.length > 0 && industryTagLabels(data.industries).map((i) => <div key={i}>{i}</div>)],
          ["Career Stage", CAREER_STAGES.find((s) => s.value === data.careerStage)?.label],
          ["Type", CERT_TYPES.find((t) => t.value === data.type)?.label],
          ["Thumbnail", data.thumbnail?.name],
        ]}
      />

      <ConfirmCard
        title={t("Additional Info")}
        fillBlanks
        rows={[
          ["Banner Text", data.bannerEn, true],
          ["Pop-Up Text", hasBanner(data) ? data.popupEn : "", true],
          ["CEUs Awarded", data.ceus],
          ["Keywords", data.keywordsEn, true],
          [
            "Deep Link",
            deepLink && (
              <a
                className="rvc-headlink"
                href={deepLink}
                target="_blank"
                rel="noreferrer"
              >
                {deepLink}
              </a>
            ),
            true,
          ],
        ]}
      />

      {tasksCard}


      {/* Figma 1582:1452 (1586:1700) — read back as label/value lines, not
          the builder's tables: one line per Condition Set, its requirements one
          per line with their kind in grey. A lone requirement is labelled
          "Required", and the any-one / all note only shows once there is more
          than one requirement to combine (user, 2026-10-07). */}
      <ConfirmCard
        title={t("Completion Criteria")}
        fillBlanks
        rows={
          criteriaSets.length === 0
            ? [["Required", false]]
            : criteriaSets.map((set, i): ConfirmField => [
                singleRequirement ? "Required" : `Condition Set ${i + 1}`,
                set.items.map((item) => (
                  <div key={item.id}>
                    {itemName(item)} <span className="cc-sum-meta">· {itemMeta(item)}</span>
                  </div>
                )),
              ])
        }
      >
        {criteriaSets.length > 0 && !singleRequirement && (
          <p className="cc-sum-note">
            The Certification is complete when the user meets the criteria of{" "}
            <strong>any one</strong> Condition Set. Within a Condition Set, they must
            meet <strong className="cc-sum-all">all</strong> criteria.
          </p>
        )}
      </ConfirmCard>

      {contentLinks && (
        <ConfirmCard
          title={t("Content Links")}
          fillBlanks
          rows={[
            ["Pre-Requisites", lines(contentLinks.prereqs)],
            ["Recommended Next", lines(contentLinks.recommended)],
            ["Related", lines(contentLinks.related)],
          ]}
        />
      )}

      {/* Product IDs and repurchase behaviour only exist for the paywalls
          they apply to, as on the step, so no blanks are filled here. */}
      <ConfirmCard
        title="Paywall"
        rows={[
          ["Access Type", ACCESS_TYPE_LABEL[data.accessType]],
          [
            "Progress on Repurchase",
            data.accessType === "consumable" ? PROGRESS_LABEL[data.consumableProgress] : undefined,
          ],
          ...PRICE_CHANNELS.map(
            (ch): ConfirmField => [ch.name, paid ? data.priceIds[ch.key] || "—" : undefined, true],
          ),
        ]}
      />

      <ConfirmCard
        title="Audience"
        fillBlanks
        rows={[
          // Derived, as the table reads it: a Trade or Partnership is B2B too.
          ["Audience", audienceOf(recordTags(data.contentTags))],
          ["Trade", tagsOf("trade"), true],
          ["Partnership", tagsOf("partnership"), true],
        ]}
      />
    </div>
  );
}

/** How many Tasks a Certification's tree holds — what its row preview panel
 *  reads to tell a live Cert from an empty one — from `buildInitialData(cert)`,
 *  the data the edit wizard opens with, so the panel and the editor agree. */
export function useCertPreview(cert: Certification) {
  const data = useMemo(() => buildInitialData(cert), [cert]);
  return useMemo(
    () => ({
      taskCount: flattenTasks(data.courses).length,
      /** A seed Certification has (sample) enrolment history; one created
       *  this session has none yet, so its figures are zero. */
      hasHistory: isSeedCert(cert.id),
    }),
    [data, cert.id],
  );
}

/* The Add Tasks tree, read back without its controls (Figma 1600:3476
   "Courses, Lessons & Tasks"): one 10% grey card per Course — its name and
   description over a rule — then each Lesson's orange eyebrow, name and
   description over a darker inset list of its Tasks, and loose Tasks with a
   TASK eyebrow, in tree order. A Task line is name (+ marks) and its meta;
   a gated Task carries the builder's "Not Available Unless" banner. */
function CourseTreeSummary({
  courses,
  allTasks,
}: {
  courses: CertCourse[];
  allTasks: CertTask[];
}) {
  const hiddenPill = <span className="co-status-pill co-status-pill--accent cert-hidden-pill">Hidden</span>;
  return (
    <div className="rot">
      {courses.map((course) => (
        <section key={course.id} className="rot-course">
          <div className="rot-course-head">
            <div className="rot-name-row">
              <span className="rot-course-name">{course.nameEn || "Untitled Course"}</span>
              {course.hidden && hiddenPill}
            </div>
            {course.descEn && <p className="rot-desc">{course.descEn}</p>}
          </div>

          {groupChildren(course.children).map((g) =>
            g.kind === "task" ? (
              <TaskSummaryRow key={g.key} task={g.task} allTasks={allTasks} inCourse />
            ) : (
              <Fragment key={g.key}>
                <div className="rot-lesson-head">
                  <span className="rot-eyebrow">Lesson {g.num}</span>
                  <div className="rot-name-row">
                    <span className="rot-lesson-name">{g.lesson.nameEn || "Untitled Lesson"}</span>
                    {g.lesson.hidden && hiddenPill}
                  </div>
                  {g.lesson.descEn && <p className="rot-desc">{g.lesson.descEn}</p>}
                </div>
                {g.lesson.tasks.length > 0 && (
                  <div className="rot-list-wrap">
                    <div className="rot-list">
                      {g.lesson.tasks.map((t) => (
                        <TaskSummaryRow key={t.id} task={t} allTasks={allTasks} />
                      ))}
                    </div>
                  </div>
                )}
              </Fragment>
            ),
          )}
        </section>
      ))}
    </div>
  );
}

/* One Task in the read-only tree: name and its marks, the builder's meta
   ("Quiz · 15 mins") on the right, and the restriction banner under them.
   A Task directly in a Course (`inCourse`) sits on the card itself under a
   TASK eyebrow; one in a Lesson is a row of the Lesson's inset list. */
function TaskSummaryRow({
  task,
  allTasks,
  inCourse,
}: {
  task: CertTask;
  allTasks: CertTask[];
  inCourse?: boolean;
}) {
  const prereqs = gatePrereqs(task, allTasks);
  const name = (
    <div className="rot-name-row">
      <span className="rot-task-name">{task.name}</span>
      {task.requiresSubscription && <SubscriptionMark />}
    </div>
  );
  return (
    <div className={inCourse ? "rot-loose" : "rot-task"}>
      <div className="rot-task-row">
        {inCourse ? (
          <div className="rot-loose-main">
            <span className="rot-eyebrow">Task</span>
            {name}
          </div>
        ) : (
          name
        )}
        <span className="rot-meta">{taskMeta(task)}</span>
      </div>
      <TaskGate names={prereqs} mode={task.restriction?.mode ?? "all"} />
    </div>
  );
}

/* ─────────────────  Archive & Replace (full page)  ───────────────── */

/* The Archive & Replace page's long explanation — the ⓘ on its description. */
const ARCHIVE_CERT_TIP =
  "Archiving removes this Certification from the catalog, so no one new can enroll in it. You can unarchive it later from this page (its row menu's Manage Archive & Replace Settings). Archiving doesn't change whether it is Visible or Hidden.\n\n" +
  "Learners already enrolled keep their completion record. The Replacement Certifications you pick appear in their Path, and the Replacement Alert tells them why.";

/* Archiving used to be the Cert wizard's 7th step, shown only while editing.
   It's now reached from the Certifications row menu's "Archive & Replace"
   (Figma 735:1454) and renders as its own full-page view: the shared wizard
   shell minus the step rail, so there are no two panels — just the form and
   the footer. */
export function ArchiveCertificationPage({
  cert,
  onClose,
  onArchive,
  onUnarchive,
}: {
  cert: Certification;
  onClose: () => void;
  /** Archived mode's footer Unarchive, once its explanation and confirm are
   *  through: the caller clears the archived flag (visibility untouched) and
   *  the replacement settings, and returns to the list. */
  onUnarchive: () => void;
  /** Commits the archive with what was picked — the caller sets the Cert's
   *  archived flag (its visibility is left alone) and stores the replacements (ids) and the alert on the record. On an
   *  already-archived Cert it just saves the edited replacements / alert. */
  onArchive: (result: {
    replacementIds: string[];
    replacementAlert?: { en: string; es: string };
  }) => void;
}) {
  const t = useDsText();
  const alreadyArchived = !!cert.archived;
  // Replacements are a plain multi-select — the field is the shared
  // MultiSelect (Figma 591:1322), so the chosen Certs live as its pills. The
  // options are the LIVE list (Certifications created this session too),
  // minus this one; archived, hidden and company-created ones stay listed.
  // The component speaks labels, so a name shared by two Certifications is
  // told apart by its id; the record stores ids.
  const liveCerts = useLiveCerts();
  const { labelById, idByLabel, replacementOptions } = useMemo(() => {
    const others = liveCerts.filter((c) => c.id !== cert.id);
    const nameCount = new Map<string, number>();
    for (const c of others) nameCount.set(c.name, (nameCount.get(c.name) ?? 0) + 1);
    const labelById = new Map<string, string>();
    const idByLabel = new Map<string, string>();
    for (const c of others) {
      const label = (nameCount.get(c.name) ?? 0) > 1 ? `${c.name} (${c.id})` : c.name;
      labelById.set(c.id, label);
      idByLabel.set(label, c.id);
    }
    return { labelById, idByLabel, replacementOptions: [...labelById.values()] };
  }, [liveCerts, cert.id]);
  // Reopening an archived Cert shows what was saved (replacements that no
  // longer exist drop out).
  const initialIds = useMemo(
    () =>
      (cert.replacementIds ?? []).filter(
        (id) => id !== cert.id && liveCerts.some((c) => c.id === id),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [replacementIds, setReplacementIds] = useState<string[]>(initialIds);
  const replacementCerts = replacementIds
    .map((id) => labelById.get(id))
    .filter((l): l is string => !!l);
  const setReplacementCerts = (labels: string[]) =>
    setReplacementIds(
      labels.map((l) => idByLabel.get(l)).filter((id): id is string => !!id),
    );
  const initialEn = cert.replacementAlert?.en ?? "";
  const initialEs = cert.replacementAlert?.es ?? "";
  const [alertEn, setAlertEn] = useState(initialEn);
  const [alertEs, setAlertEs] = useState(initialEs);
  // Landing here already means "archive this Cert", so the CTA is live from the
  // start; it is acknowledged in a confirm modal instead of an on-page
  // "Archive this Certification" toggle (removed 2026-09-24).
  const [confirming, setConfirming] = useState(false);
  // Archived mode's Unarchive: the shared explanation modal, then its confirm.
  const [unarchiving, setUnarchiving] = useState(false);
  // The Replacement Alert only reaches learners when this Cert is replaced
  // (archiving alone notifies no one), so it stays shut until a replacement
  // is picked (PRD-641). Text typed before the picks were cleared is kept in
  // state, so re-picking brings it back, but it isn't saved or limit-checked
  // while the field is shut.
  const alertActive = replacementIds.length > 0;
  // …except while the Replacement Alert runs past its soft character limit,
  // which holds the CTA back (with a tooltip saying why) until it's trimmed.
  const alertOver = alertActive && isOver(DESCRIPTION_MAX, alertEn, alertEs);
  const hasText = (html: string) => html.replace(/<[^>]*>/g, "").trim() !== "";
  // Changed from what the page opened with (the saved values on an archived
  // Cert, nothing on a fresh one). Cancel asks before throwing it away, and an
  // archived Cert's Save Changes waits for it.
  const dirty =
    replacementIds.length !== initialIds.length ||
    replacementIds.some((id, i) => id !== initialIds[i]) ||
    (hasText(alertEn) || hasText(initialEn) ? alertEn !== initialEn : false) ||
    (hasText(alertEs) || hasText(initialEs) ? alertEs !== initialEs : false);
  const guard = useLeaveGuard(dirty);
  const ctaBlocked = alertOver || (alreadyArchived && !dirty);
  const commit = () =>
    onArchive({
      replacementIds,
      replacementAlert:
        alertActive && (hasText(alertEn) || hasText(alertEs))
          ? { en: alertEn, es: alertEs }
          : undefined,
    });
  const replacementLine =
    replacementCerts.length === 0
      ? "No replacement is selected, so enrolled learners won't be pointed to another Certification."
      : replacementCerts.length === 1
        ? `Enrolled learners will be pointed to “${replacementCerts[0]}”.`
        : `Enrolled learners will be pointed to the ${replacementCerts.length} replacement Certifications you picked.`;

  return (
    <div className="wizard">
      <div className="wizard-body">
        <div className="wizard-main">
          <div className="wizard-content">
            <div className="wizard-pane">
              <h1 className="tasks-title">{t("Archive & Replace")}</h1>
              <p className="tasks-subtitle wizard-desc">
                {alreadyArchived ? (
                  <>
                    “{cert.name}” ({cert.id}) is archived. Edit the replacement enrolled
                    learners are pointed to.
                  </>
                ) : (
                  <>
                    Retire “{cert.name}” ({cert.id}) and point enrolled learners to a
                    replacement.
                  </>
                )}
                <span
                  className="form-help-info wizard-desc-info"
                  tabIndex={0}
                  role="note"
                  aria-label={ARCHIVE_CERT_TIP}
                  data-tip={ARCHIVE_CERT_TIP}
                >
                  <InfoTipIcon />
                </span>
              </p>

              <div className="form-group">
                <NoteCard
                  tone="danger"
                  icon={<WarnTriangleIcon />}
                  title={alreadyArchived ? "This Certification is archived." : "Archiving retires this Certification."}
                  body={
                    alreadyArchived
                      ? "It is out of the catalog, so no one new can enroll. Enrolled learners keep their completion record and are pointed to the replacement Certification(s) below. Unarchive clears only the archive; its Visible / Hidden setting stays as it is."
                      : "It leaves the catalog, so no one new can enroll. Enrolled learners keep their completion record and are pointed to the replacement Certification(s) below. You can unarchive it later from this page. Its Visible / Hidden setting is left as it is."
                  }
                />
              </div>

              <div className="form-group">
                <label className="form-label">{t("Replacement Certifications")}</label>
                <MultiSelect
                  options={replacementOptions}
                  value={replacementCerts}
                  onChange={setReplacementCerts}
                  placeholder={t("Select Certifications")}
                  searchPlaceholder={t("Search Certifications...")}
                />
                <p className="form-help">{t("When this Cert is archived, learners are pointed to the replacement(s) in their Path.")}</p>
              </div>

              <div className="form-group">
                <label className="form-label">
                  {t("Replacement Alert")}
                  {alertActive && <LimitError max={DESCRIPTION_MAX} values={[alertEn, alertEs]} />}
                </label>
                <RichTextField
                  en={alertEn}
                  es={alertEs}
                  onChangeEn={setAlertEn}
                  onChangeEs={setAlertEs}
                  disabled={!alertActive}
                  placeholderEn={alertActive ? undefined : t("Select a Replacement Certification first")}
                  placeholderEs={alertActive ? undefined : t("Select a Replacement Certification first")}
                  maxLength={alertActive ? DESCRIPTION_MAX : undefined}
                />
                <p className="form-help">
                  {t("Shown to enrolled learners when this Certification is replaced, not when it's only archived: archiving alone notifies no one. Left blank, they see: “This course has new lessons. Updating may reset some of your progress, since lessons can be added or removed.” Different from the general Announcement.")}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <footer className="wizard-footer">
        <div className="wizard-footer-left">
          <button className="wizard-cancel" onClick={() => guard(onClose)}>{t("Cancel")}</button>
        </div>
        <div className="wizard-actions">
          {/* Archived mode only: the way back out of Archived, left of the
              primary — explained, then confirmed, before it runs. */}
          {alreadyArchived && (
            <button className="cta-quiet" onClick={() => setUnarchiving(true)}>
{t("Unarchive")}
</button>
          )}
          <button
            className={`btn-publish${ctaBlocked ? " is-disabled" : ""}`}
            aria-disabled={ctaBlocked}
            data-tip={
              alertOver
                ? `Shorten this field to ${alreadyArchived ? "save" : "archive"}:\n• ${limitLabel("Replacement Alert", DESCRIPTION_MAX)}`
                : ctaBlocked
                  ? NO_CHANGES_TIP
                  : undefined
            }
            onClick={() => {
              if (ctaBlocked) return;
              // An archived Cert's edit is a plain save; a first archive confirms.
              if (alreadyArchived) commit();
              else setConfirming(true);
            }}
          >
            {alreadyArchived ? "Save Changes" : "Archive Certification"}
          </button>
        </div>
      </footer>

      {confirming &&
        createPortal(
          <PrmModal
            title={t("Archive this Certification?")}
            confirmLabel={t("Archive Certification")}
            danger
            doubleConfirm={
              <>
                <strong>{cert.name}</strong> will be archived and leave the catalog. You can
                unarchive it later from its Archive &amp; Replace page.
              </>
            }
            onCancel={() => setConfirming(false)}
            onConfirm={() => { setConfirming(false); commit(); }}
          >
            <p className="prm-content">
              Archive <strong>{cert.name}</strong> ({cert.id})? It leaves the catalog until it
              is unarchived. {replacementLine}
            </p>
          </PrmModal>,
          document.body,
        )}

      {unarchiving &&
        createPortal(
          <UnarchiveCertModal
            cert={cert}
            onCancel={() => setUnarchiving(false)}
            onConfirm={() => { setUnarchiving(false); onUnarchive(); }}
          />,
          document.body,
        )}
    </div>
  );
}

/* ─────────────────  Shared field components  ───────────────── */

function RadioCard({
  selected,
  onSelect,
  title,
  desc,
}: {
  selected: boolean;
  onSelect: () => void;
  title: React.ReactNode;
  desc?: string;
}) {
  const t = useDsText();
  return (
    <button
      type="button"
      className={`radio-card ${selected ? "selected" : ""}`}
      onClick={onSelect}
    >
      <span className="radio-dot" />
      <div className="radio-card-text">
        <div className="radio-card-title">{typeof title === "string" ? t(title) : title}</div>
        {desc && <div className="radio-card-desc">{t(desc)}</div>}
      </div>
    </button>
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
  autoFocus,
  onEnter,
  suggestion,
  maxLength,
}: {
  en: string;
  es: string;
  onChangeEn: (v: string) => void;
  onChangeEs: (v: string) => void;
  placeholderEn?: string;
  placeholderEs?: string;
  /** Flags the field as a missing mandatory value (red shell; the message
   *  belongs in the caller's label row, `.form-label-error`). */
  error?: boolean;
  /** Takes the caret on mount — the first field of a modal form. */
  autoFocus?: boolean;
  /** Enter from either language row submits (modal forms only; on a wizard
   *  step Enter belongs to the footer's own shortcut). */
  onEnter?: () => void;
  /** A value worth offering (the first Course takes the Certification's
   *  name): it replaces the placeholders, and Tab or → in an empty row fills
   *  every empty row with it — the Spanish row with `es`, falling back to
   *  `en`. No keycap names the key (user, 2026-10-06): the grey suggestion is
   *  the only UI. */
  suggestion?: { en: string; es: string };
  /** A SOFT limit per language: each row shows the characters left and the
   *  shell flags amber past the suggested length, red past the limit — the
   *  caller's label row names the tier (`LimitError`) and the save gate
   *  blocks on the red one. */
  maxLength?: number;
}) {
  // Focus AND select, so the field is ready to type into — an edit replaces
  // the current name rather than appending to it. Mount only.
  const enRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    enRef.current?.focus();
    enRef.current?.select();
  }, [autoFocus]);

  const suggestEn = suggestion?.en.trim() ?? "";
  const suggestEs = suggestion?.es.trim() || suggestEn;
  const keyDown = (rowValue: string) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && onEnter) {
      e.preventDefault();
      onEnter();
    } else if (
      (e.key === "Tab" || e.key === "ArrowRight") &&
      suggestEn &&
      !rowValue &&
      !(e.shiftKey || e.metaKey || e.ctrlKey || e.altKey)
    ) {
      // Accept the suggestion; the caret stays put, so a second Tab moves on
      // and → goes back to moving the caret once the row has text.
      e.preventDefault();
      if (!en) onChangeEn(suggestEn);
      if (!es) onChangeEs(suggestEs);
    }
  };
  const flag = error ? "has-error" : maxLength !== undefined ? limitClass(maxLength, en, es) : "";
  const over = flag === "has-error";
  return (
    <>
      <div className={`lang-field ${flag}`}>
        <div className="lang-field-row">
          <span className="lang-tag">EN</span>
          <input
            ref={enRef}
            className="lang-field-input"
            value={en}
            placeholder={suggestEn || placeholderEn}
            aria-invalid={error || over || undefined}
            onChange={(e) => onChangeEn(e.target.value)}
            onKeyDown={keyDown(en)}
          />
          {maxLength !== undefined && <CharCount value={en} max={maxLength} />}
        </div>
        <div className="lang-field-divider" />
        <div className="lang-field-row">
          <span className="lang-tag">ES</span>
          <input
            className="lang-field-input"
            value={es}
            placeholder={suggestion ? suggestEs : placeholderEs}
            onChange={(e) => onChangeEs(e.target.value)}
            onKeyDown={keyDown(es)}
          />
          {maxLength !== undefined && <CharCount value={es} max={maxLength} />}
        </div>
      </div>
    </>
  );
}

export type { WizardData as CertWizardData, CertCourse, CertTask, TaskKind };
