import { useDsText } from "../designSystem";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DropdownCaretIcon,
  } from "./icons";
import { TemplatePickerModal } from "./TemplatePickerModal";
import { RadioCard } from "./NewCompanyWizard";
import { ConfirmModal } from "./AwardTableParts";
import { WizardKeyHint, useWizardEnterShortcut } from "./wizardKeys";
import { draftKey, useLeaveGuard } from "./LeaveGuard";
import { type Certification } from "../data/certifications";
import { appToday } from "../data/companies";
import {
  MERIT_TIERS,
  CARD_LABEL,
  type CardKind,
  MERIT_INTENT,
  fmtHolders,
  issueAwardId,
  completedUsersCount,
  type Award,
  type AwardDesignTemplate,
  type AwardStatus,
  type MeritTier,
} from "../data/awards";
import { NO_CHANGES_TIP } from "./PrmModal";

type Props = {
  /** The Certification this Award belongs to. An Award has no life of its own:
   *  it is reached from its Certification's row menu and can never be moved to
   *  another one, so the Certification is context here, not a field. */
  certification: Certification;
  /** That Certification's existing Award, when it already has one. */
  editingAward?: Award;
  allAwards: Award[];
  templates: AwardDesignTemplate[];
  onClose: () => void;
  onSave: (award: Award) => void;
  /** Removes the Award from its Certification. Absent while adding one. */
  onDelete?: () => void;
};

type Data = {
  certificationId: string;
  meritTier: MeritTier;
  card: CardKind;
  certificateTemplateId?: string;
  status: AwardStatus;
};

function initialData(p: Props): Data {
  if (p.editingAward) {
    const a = p.editingAward;
    return {
      certificationId: p.certification.id,
      meritTier: a.meritTier,
      card: a.card,
      certificateTemplateId: a.certificateTemplateId,
      status: a.status,
    };
  }
  return { certificationId: p.certification.id, meritTier: "Bronze", card: "None", status: "Active" };
}

/**
 * Add / Manage Award — ONE page, belonging to one Certification.
 *
 * An Award carries four decisions and no authored content, which never needed a
 * two-step wizard: the step rail, the edge-line gate and the Next button are
 * gone, and the fields are a flat stack in the order the two steps used to run
 * ([[wizard-flat-layout]]). The shell is the Skill wizard's: breadcrumb head,
 * one primary footer button that names what it is waiting for.
 *
 * There is no Linked Certification field. Awards lost their own page, and the
 * only way in is a Certification's row menu, so the Certification is the page's
 * context — in the breadcrumb and the subtitle — rather than something to pick.
 * The rest are shared design-system components: the Single-Select menu
 * (591:1382 / 668:943), the segmented Single-Select (359:2373 / 639:895) and
 * the note card (1121:1671).
 */
export function NewAwardWizard(props: Props) {
  const t = useDsText();
  const { onClose, certification: cert } = props;
  const isEditing = !!props.editingAward;
  const [data, setData] = useState<Data>(() => initialData(props));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const update = (patch: Partial<Data>) => setData((d) => ({ ...d, ...patch }));

  /* The page as it opened — an existing Award prefills it, so an untouched
     Manage Award is clean too. Anything changed makes leaving stop to ask (the
     shared LeaveGuard); Save and Delete commit, so they leave directly. */
  const pristine = useRef(data);
  const dirty = draftKey(data) !== draftKey(pristine.current);
  const guard = useLeaveGuard(dirty, { noun: "Award", creating: !isEditing });
  const requestClose = () => guard(onClose);

  /* An Award is what it shows: a Card, and optionally a Certificate. A
     Certificate needs a Card (PRD-637), so with No Card there is nothing to
     save. The field turns red after a blocked save. */
  const hasCard = data.card !== "None";
  const [attempted, setAttempted] = useState(false);
  const cardMissing = !hasCard && attempted;
  // Editing with nothing changed: nothing to save, so Save Changes stays dimmed.
  const unchanged = isEditing && !dirty;
  const canSave = hasCard && !unchanged;

  /* ⌘/Ctrl+Enter is the footer's only button, and waits on the same field. */
  useWizardEnterShortcut(() => {
    if (canSave && !confirmDelete) handleSave();
    else if (!confirmDelete && !hasCard) setAttempted(true);
  });

  function handleSave() {
    // The app's one clock, in the Awards' "Mon DD, YYYY" stamp.
    const now = appToday().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    const base = props.editingAward;
    /* Active issues retroactively to everyone who already completed the
       Certification (the Status help text's promise), so the holder count is
       at least that; Archived issues to no one new. */
    const holders =
      data.status === "Active"
        ? Math.max(base?.holders ?? 0, completedUsersCount(data.certificationId))
        : base?.holders ?? 0;
    props.onSave({
      id: base?.id ?? issueAwardId(props.allAwards),
      certificationId: data.certificationId,
      meritTier: data.meritTier,
      card: data.card,
      certificateTemplateId: data.card === "None" ? undefined : data.certificateTemplateId,
      status: data.status,
      createdBy: base?.createdBy ?? "SkillCat",
      holders,
      dateCreated: base?.dateCreated ?? now,
      dateModified: now,
    });
    onClose();
  }

  /* The row menu's own two labels (Figma 1226:1425), so the page the entry
     opens is headed by the words that opened it. */
  const title = isEditing ? "Manage Award" : "Add Award";

  /* What the dimmed button is waiting for. The step rail used to report this,
     and a one-page form has no rail — so the button says it on hover. */
  const blockedTip = canSave
    ? undefined
    : !hasCard
    ? "An Award needs a Card to save: choose Standard or EPA."
    : NO_CHANGES_TIP;

  return (
    <div className="wizard">
      <div className="wizard-body">
        <div className="wizard-main">
          <div className="wizard-content">
            <div className="wizard-paneout">
              <div className="wizard-pane">
                {/* Shared breadcrumb strip (.rvc-crumbs, Figma 1417:1395). Certifications is the way
                    back out; there is no page for one Certification, so it gets
                    no crumb — every crumb is clickable. */}
                <nav className="rvc-crumbs" aria-label="Breadcrumb">
                  <button className="rvc-crumb" onClick={requestClose} title={t("Back to Certifications")}>
                    Certifications
                  </button>
                </nav>
                <div className="rvc-pagehead">
                  <h1 className="tasks-title">{t(title)}</h1>
                </div>
                <p className="tasks-subtitle wizard-desc">
                  {t("Completing")} {cert.name}{" "}
                  {t("issues this Award. Set its Merit Tier and choose how it appears in the user’s Portfolio.")}
                </p>

                <MeritTierField data={data} update={update} />
                {/* Status only exists once the Award does. A brand-new Award is
                    Active by definition — you are creating it in order to issue
                    it — so offering "Archived" here would only be a way to make
                    an Award that does nothing. Archiving is a later decision,
                    taken on Manage Award. */}
                {isEditing && <StatusField data={data} update={update} />}

                {/* No Card clears the Certificate: a Certificate needs a Card. */}
                <CardField
                  card={data.card}
                  error={cardMissing}
                  onChange={(card) =>
                    update(card === "None" ? { card, certificateTemplateId: undefined } : { card })
                  }
                />
                {/* Disabled, not hidden, without a Card (PRD-637), so the
                    reason it can't be picked stays on the page. */}
                <TemplateField
                  label={t("Certificate Design")}
                  disabled={data.card === "None"}
                  disabledHelp={t("A Certificate needs a Card. Choose Standard or EPA to add one.")}
                  templates={props.templates}
                  selectedId={data.certificateTemplateId}
                  onSelect={(id) => update({ certificateTemplateId: id })}
                  emptyLabel={t("No Certificate")}
                  pickerTitle={t("Select Certificate Design")}
                  pickerDescription={t("Pick the Design Template for this Award’s Certificate.")}
                  awards={props.allAwards}
                  help={t("Detailed document for printing, PDF export, and formal verification \u2014 Trade School diplomas, for example.")}
                />

              </div>
            </div>
          </div>
        </div>

        <AwardPreview
          card={data.card}
          certificate={props.templates.find((t) => t.id === data.certificateTemplateId)}
        />
      </div>

      <footer className="wizard-footer">
        <div className="wizard-footer-left">
          <button className="wizard-cancel" onClick={requestClose}>{t("Cancel")}</button>
          {/* Deleting the Award is the only way to give the Certification its
              "Add Award" entry back, and the Awards table that used to carry
              the action is gone — so it sits here, on the footer's left, far
              from Save: the destructive CTA (Figma 495:2247), double-confirmed. */}
          {isEditing && props.onDelete && (
            <button
              className="btn-publish btn-publish--danger"
              onClick={() => setConfirmDelete(true)}
            >
              {t("Delete Award")}
            </button>
          )}
        </div>
        <div className="wizard-actions">
          {/* `aria-disabled` rather than `disabled`, the same way the Skill and
              Task wizards gate saving: a disabled button fires no mouse events,
              so it could neither show the tooltip naming what is missing nor
              answer a click by pointing at it. */}
          <button
            className={`btn-publish${canSave ? "" : " is-disabled"}`}
            aria-disabled={!canSave}
            data-tip={blockedTip}
            onClick={() => { if (canSave) handleSave(); else if (!hasCard) setAttempted(true); }}
          >
            {isEditing ? t("Save Changes") : t("Create Award")}
            <WizardKeyHint />
          </button>
        </div>
      </footer>

      {confirmDelete && props.editingAward && (
        <ConfirmModal
          title={t("Delete this Award?")}
          confirmLabel={t("Delete Award")}
          danger
          doubleConfirm={
            <>
              The Award for <strong>{cert.name}</strong> will be permanently deleted, and{" "}
              {fmtHolders(props.editingAward.holders)} user
              {props.editingAward.holders === 1 ? "’s" : "s’"} Cards and Certificates will stop
              being valid. This can’t be undone.
            </>
          }
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            props.onDelete?.();
          }}
        >
          <p>
            Delete the Award for <strong>{cert.name}</strong> ({props.editingAward.id})? This
            permanently removes it from the{" "}
            <strong>{fmtHolders(props.editingAward.holders)}</strong> user
            {props.editingAward.holders === 1 ? "" : "s"} who earned it — their Card and
            Certificate, and the public verification page, will no longer be valid. This can’t be
            undone.
          </p>
        </ConfirmModal>
      )}
    </div>
  );
}

/* ─────────────── Merit Tier ─────────────── */

/* Radio cards, one per tier — what each tier is FOR is the card's own
   description, so the set reads at a glance with no tooltip to hover. The
   cards stay plain: the tier colours belong to the Portfolio and the table
   pill. */
function MeritTierField({
  data,
  update,
}: {
  data: Data;
  update: (p: Partial<Data>) => void;
}) {
  const t = useDsText();
  return (
    <div className="form-group">
      <label className="form-label">
        {t("Merit Tier")}<span className="req">*</span>
      </label>
      <div className="radio-card-group">
        {MERIT_TIERS.map((tier) => (
          <RadioCard
            key={tier}
            selected={data.meritTier === tier}
            onSelect={() => update({ meritTier: tier })}
            title={tier}
            desc={MERIT_INTENT[tier]}
          />
        ))}
      </div>
      <p className="form-help">
        {t("Tiers are fixed and control where the Award sits in the user\u2019s Portfolio \u2014 Platinum at the top, Bronze at the bottom.")}
      </p>
    </div>
  );
}

/* ─────────────── Status ─────────────── */

function StatusField({
  data,
  update,
}: {
  data: Data;
  update: (p: Partial<Data>) => void;
}) {
  const t = useDsText();
  return (
    <div className="form-group">
      <label className="form-label">{t("Status")}</label>
      <div className="seg-control">
        <button
          type="button"
          className={`seg-btn accent ${data.status === "Active" ? "active" : ""}`}
          onClick={() => update({ status: "Active" })}
        >
          Active
        </button>
        <button
          type="button"
          className={`seg-btn accent ${data.status === "Archived" ? "active" : ""}`}
          onClick={() => update({ status: "Archived" })}
        >
          Archived
        </button>
      </div>
      {/* The two statuses do genuinely different things, so the subtext reports
          the chosen one rather than describing both at once. */}
      <p className="form-help">
        {data.status === "Active"
          ? "Issued to anyone who completes the Certification. Users who already completed it receive it retroactively when you save."
          : "Stops being issued to new users. Existing holders keep it."}
      </p>
    </div>
  );
}

/* ─────────────── Card ─────────────── */

/* The Card is one fixed SkillCat design (2026-12-03): the app animates it in
   Rive, which fills in text but can't swap layouts, so there is no template to
   pick. PRD-637 makes it a three-way choice. EPA fills in the award number, the
   EPA registration date and the EPA footer; Standard leaves all three empty, and
   the animation hides an empty value's label. "No Card" is a new Award's
   default. */
const CARD_KINDS: CardKind[] = ["None", "Standard", "EPA"];

const CARD_HELP: Record<CardKind, string> = {
  None: "An Award needs a Card to save. Without one there is no Certificate either.",
  Standard: "Compact visual shown on the user\u2019s Portfolio.",
  EPA: "Compact visual shown on the user\u2019s Portfolio, with the award number, the EPA registration date and the EPA footer.",
};

function CardField({
  card,
  error,
  onChange,
}: {
  card: CardKind;
  /** No Card after a blocked save: the label row's error (1369:1669). */
  error: boolean;
  onChange: (card: CardKind) => void;
}) {
  const t = useDsText();
  return (
    <div className="form-group">
      <label className="form-label">
        {t("Card")}<span className="req">*</span>
        {error && <span className="form-label-error">{t("Choose a Standard or EPA Card")}</span>}
      </label>
      <div className="seg-control">
        {CARD_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className={`seg-btn accent ${card === k ? "active" : ""}`}
            onClick={() => onChange(k)}
          >
            {t(CARD_LABEL[k])}
          </button>
        ))}
      </div>
      {/* Reports the chosen option, like Status. */}
      <p className="form-help">{t(CARD_HELP[card])}</p>
    </div>
  );
}

/* ─────────────── Certificate appearance ─────────────── */

/* An appearance is a Design Template, picked in the template picker (Figma
   682:2321, run single-pick like Find a Deep Link). The field is a plain
   Single-Select shell — name and caret, no artwork; the picker's rows and the
   preview rail show the picture. "No Certificate" is a row in the
   picker rather than a clear button, because no Certificate is a real answer. */
function TemplateField({
  label,
  help,
  required = false,
  disabled = false,
  disabledHelp,
  emptyLabel,
  pickerTitle,
  pickerDescription,
  templates,
  awards,
  selectedId,
  onSelect,
  error = false,
  onLeave,
}: {
  label: string;
  help: string;
  required?: boolean;
  /** Greyed out and unopenable; `disabledHelp` replaces the subtext. */
  disabled?: boolean;
  disabledHelp?: string;
  /** No appearance chosen yet, and this picker has been opened and closed
   *  (or a save was blocked): the field's red edge (Figma 1376:1618). */
  error?: boolean;
  /** The picker was opened and closed (fieldFlags.tsx). */
  onLeave?: () => void;
  /** The "no template" row's label, e.g. "No Certificate". */
  emptyLabel: string;
  pickerTitle: string;
  pickerDescription: string;
  templates: AwardDesignTemplate[];
  awards: Award[];
  selectedId?: string;
  onSelect: (id: string | undefined) => void;
}) {
  const t = useDsText();
  const [open, setOpen] = useState(false);
  const selected = selectedId ? templates.find((t) => t.id === selectedId) : undefined;
  const value = selected?.name ?? emptyLabel;

  const close = () => {
    setOpen(false);
    onLeave?.();
  };

  return (
    <div className="form-group">
      <label className="form-label">
        {label}{required && <span className="req">*</span>}
        {error && (
          <span className="form-label-error">{t("Choose a Card or a Certificate design")}</span>
        )}
      </label>
      <button
        type="button"
        className={`select-field select-field--full${open ? " is-open" : ""}${error ? " has-error" : ""}`}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <span className="select-field-value">{value}</span>
        <span className="field-chevron"><DropdownCaretIcon /></span>
      </button>
      {/* Templates themselves are managed on Product Config › Award Templates —
          this field only picks one. */}
      <p className="form-help">{disabled && disabledHelp ? disabledHelp : t(help)}</p>
      {/* Portalled: `.wizard-pane` carries a transform, which would turn the
          overlay's `position: fixed` into a box inside the pane. */}
      {open && createPortal(
        <TemplatePickerModal
          title={pickerTitle}
          description={pickerDescription}
          emptyLabel={emptyLabel}
          templates={templates}
          awards={awards}
          selectedId={selectedId}
          onCancel={close}
          onPick={(id) => {
            onSelect(id);
            close();
          }}
        />,
        document.body,
      )}
    </div>
  );
}

/* ─────────────── Preview rail ─────────────── */

/* What the Award will look like, in the same right-hand rail the company
   wizard puts its billing preview in (`.cw-impact`), at Manage Subscription's
   480px. The artwork itself is a placeholder (user, 2026-10-07): a plain
   black box at the Card's 8:5 / the Certificate's landscape shape, whatever
   template is picked — the real render needs the template's positioned
   dynamic fields, which aren't built. */
function AwardPreview({
  card,
  certificate,
}: {
  card: CardKind;
  certificate?: AwardDesignTemplate;
}) {
  const t = useDsText();
  return (
    <aside className="aw-preview">
      <h2 className="aw-preview-title">Preview</h2>

      {card === "None" ? (
        <div className="aw-preview-empty">
          {t("Choose a Card and it appears here.")}
        </div>
      ) : (
        <>
          {(
            /* Laid out like a form field (user, 2026-10-07 — Figma list
               item 75): label, the artwork where the control would be, and
               the picked template's name as the subtext. */
            <div className="form-group aw-preview-slot">
              <div className="form-label">{t("Card")}</div>
              <div className="art-ph aw-art aw-art--card">
                {t("The Card must show here with the Viewer's data used for the dynamic fields")}
              </div>
              <p className="form-help">
                {card === "EPA" ? t("EPA Card") : t("Standard Card")}
              </p>
            </div>
          )}

          {certificate && (
            <div className="form-group aw-preview-slot">
              <div className="form-label">{t("Certificate")}</div>
              <div className="art-ph aw-art aw-art--cert">
                {t("The Certificate must show here with the Viewer's data used for the dynamic fields")}
              </div>
              <p className="form-help">{certificate.name}</p>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
