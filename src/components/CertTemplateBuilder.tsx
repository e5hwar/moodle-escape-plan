import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useDsText } from "../designSystem";
import {
  CERT_COLORS,
  CERT_FIELDS,
  CERT_DATE_FORMATS,
  CERT_FONTS,
  CERT_QR_SIZE,
  CERT_SIZES,
  CERT_WEIGHTS,
  certFieldMeta,
  certFieldText,
  defaultCertFields,
  newCertField,
  type AwardDesignTemplate,
  type CertDateFormat,
  type CertField,
  type CertFieldKey,
} from "../data/awards";
import { NAME_MAX, isOver } from "../data/fieldLimits";
import { ImageUploadField, type PickedImage } from "./ImageUploadField";
import { LimitedInput } from "./LimitedInput";
import { LimitError } from "./CharCount";
import { NO_CHANGES_TIP, PrmModal } from "./PrmModal";
import { RowMenu } from "./RowMenu";
import { Dropdown } from "./Dropdown";
import { useLeaveGuard } from "./LeaveGuard";
import { WizardKeyHint, useWizardEnterShortcut } from "./wizardKeys";
import {
  AddIcon,
  ImageIcon,
  ItalicIcon,
  RowKebabIcon,
  RteCaretIcon,
  UnderlineIcon,
} from "./icons";
import "../cert-builder.css";

/* ─── Certificate Template Builder (PRD-597, layout B, 2026-12-07) ───
 * Create opens `UploadBackgroundModal`; Continue lands here. One page: the
 * Certificate fills the well, Add Field in the header places a field at the
 * centre, and the selected field carries a floating toolbar (the rich-text
 * toolbar's groups and buttons) — Font, Bold/Italic/Underline, size, colour
 * and a More menu with Center Horizontally and Remove Field (toolbar option C,
 * 2026-12-07). The colour opens fixed presets plus a hex field — no system
 * picker. Fields move by dragging; arrow keys nudge 1px (Shift 10), which the
 * page subtitle says. Save asks for the Template Name in a modal. */

const DEFAULT_ASPECT = 1.414;
/** Snap to the horizontal centre within this many screen px. */
const SNAP_PX = 6;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const HEX = /^#[0-9a-f]{6}$/i;

const WEIGHT_AXIS = [100, 200, 300, 400, 500, 600, 700];
const FONTS_HREF =
  "https://fonts.googleapis.com/css2?" +
  ["Fira+Sans", "IBM+Plex+Mono"]
    .map((f) => `family=${f}:ital,wght@${[0, 1].flatMap((i) => WEIGHT_AXIS.map((w) => `${i},${w}`)).join(";")}`)
    .join("&") +
  "&display=swap";

/** Every weight and italic of the two certificate fonts, loaded once on
 *  first use (the app itself only loads the weights its UI uses). */
function useCertFonts() {
  useEffect(() => {
    if (document.getElementById("cert-fonts")) return;
    const link = document.createElement("link");
    link.id = "cert-fonts";
    link.rel = "stylesheet";
    link.href = FONTS_HREF;
    document.head.appendChild(link);
  }, []);
}

const fontStack = (font: string | undefined) => {
  const f = font ?? CERT_FONTS[0];
  return `"${f}", ${f === "IBM Plex Mono" ? "monospace" : "sans-serif"}`;
};

function stampDate(d = new Date()) {
  return d.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
}

export type BuilderBackground = { name: string; url?: string };

/* ─── Upload Background (the modal Create opens) ─── */

export function UploadBackgroundModal({
  onCancel,
  onContinue,
}: {
  onCancel: () => void;
  onContinue: (image: PickedImage) => void;
}) {
  const t = useDsText();
  const [image, setImage] = useState<PickedImage | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <PrmModal
      drawer
      title={t("Create Design Template")}
      description={t("Start with the Certificate’s background. You’ll place the fields on it next.")}
      confirmLabel={t("Continue")}
      confirmDisabled={!image}
      onCancel={onCancel}
      onConfirm={() => image && onContinue(image)}
    >
      <div className="prm-stack">
        <div className="prm-field">
          <span className="prm-label">
            {t("Background Image")}
            <span className="prm-req">*</span>
          </span>
          <ImageUploadField value={image} onChange={setImage} accept="image/jpeg,image/png" types="JPEG, PNG" />
          <p className="form-help">
            {t("Leave room on the image for the User’s Name, Certification Name, Date of Completion, Award Number and QR Code.")}
          </p>
        </div>
      </div>
    </PrmModal>
  );
}

/* ─── The builder page ─── */

export function CertTemplateBuilder({
  template,
  background: initialBackground,
  allTemplates,
  onCancel,
  onSave,
}: {
  /** Editing this template; omit to create. */
  template?: AwardDesignTemplate;
  /** The image picked in the upload modal (create). */
  background?: BuilderBackground;
  allTemplates: AwardDesignTemplate[];
  onCancel: () => void;
  onSave: (template: AwardDesignTemplate) => void;
}) {
  const t = useDsText();
  const editing = !!template;

  const startBg: BuilderBackground =
    initialBackground ?? { name: template?.background ?? "", url: template?.backgroundUrl };
  const startFields = useMemo(
    () => template?.fields ?? (template ? defaultCertFields() : []),
    [template],
  );

  const [bg, setBg] = useState<BuilderBackground>(startBg);
  const [aspect, setAspect] = useState(DEFAULT_ASPECT);
  const [fields, setFields] = useState<CertField[]>(startFields);
  const [selected, setSelected] = useState<CertFieldKey | null>(null);
  const [dragging, setDragging] = useState(false);
  const [guide, setGuide] = useState(false);
  const [addMenu, setAddMenu] = useState<DOMRect | null>(null);
  const [moreMenu, setMoreMenu] = useState<DOMRect | null>(null);
  const [colorPop, setColorPop] = useState<DOMRect | null>(null);
  useCertFonts();
  // A popover belongs to the field it opened on.
  useEffect(() => {
    setColorPop(null);
    setMoreMenu(null);
  }, [selected]);
  const [saving, setSaving] = useState(false);

  const canvasDirty =
    bg.url !== startBg.url || bg.name !== startBg.name || JSON.stringify(fields) !== JSON.stringify(startFields);
  // A new template is work from the moment its image is picked.
  const guard = useLeaveGuard(!editing || canvasDirty);

  /* ── Fit the Certificate inside the well at the image's own aspect ── */
  const wellRef = useRef<HTMLDivElement>(null);
  const [well, setWell] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = wellRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) =>
      setWell({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = Math.max(0, Math.min(well.w, well.h * aspect));
  const H = W / aspect;
  const scale = W / 1000;
  const sizeRef = useRef({ W, H });
  sizeRef.current = { W, H };

  const sel = fields.find((f) => f.key === selected) ?? null;
  const update = (key: CertFieldKey, patch: Partial<CertField>) =>
    setFields((prev) => prev.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  const remove = (key: CertFieldKey) => {
    setFields((prev) => prev.filter((f) => f.key !== key));
    setSelected(null);
  };
  const add = (key: CertFieldKey) => {
    setFields((prev) => [...prev, newCertField(key)]);
    setSelected(key);
    requestAnimationFrame(() => fieldEls.current[key]?.focus());
  };

  /* ── Drag: the field itself or the toolbar's grip ── */
  const fieldEls = useRef<Partial<Record<CertFieldKey, HTMLDivElement | null>>>({});
  function startDrag(e: ReactPointerEvent, key: CertFieldKey) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const f = fields.find((x) => x.key === key);
    if (!f) return;
    setSelected(key);
    setMoreMenu(null);
    fieldEls.current[key]?.focus({ preventScroll: true });
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const { W, H } = sizeRef.current;
      if (!W) return;
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) {
        moved = true;
        setDragging(true);
      }
      let x = clamp(f.x + dx / W, 0, 1);
      const y = clamp(f.y + dy / H, 0, 1);
      const snap = Math.abs(x * W - W / 2) <= SNAP_PX;
      if (snap) x = 0.5;
      setGuide(snap);
      update(key, { x, y });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragging(false);
      setGuide(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  /* ── Resize: the QR Code's corner handles. The opposite corner stays put. ── */
  function startResize(e: ReactPointerEvent, key: CertFieldKey, dirX: 1 | -1, dirY: 1 | -1) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = fieldEls.current[key];
    const canvas = el?.parentElement;
    if (!el || !canvas) return;
    const r = el.getBoundingClientRect();
    const c = canvas.getBoundingClientRect();
    const pad = r.width - (fields.find((x) => x.key === key)?.size ?? 0) * scale;
    const ox = r.left + r.width / 2 - (dirX * r.width) / 2;
    const oy = r.top + r.height / 2 - (dirY * r.height) / 2;
    setDragging(true);
    const move = (ev: PointerEvent) => {
      const { W } = sizeRef.current;
      if (!W) return;
      const s = W / 1000;
      const side = Math.max(dirX * (ev.clientX - ox), dirY * (ev.clientY - oy)) - pad;
      const size = Math.round(clamp(side / s, CERT_QR_SIZE.min, CERT_QR_SIZE.max));
      const half = (size * s + pad) / 2;
      update(key, {
        size,
        x: clamp((ox + dirX * half - c.left) / c.width, 0, 1),
        y: clamp((oy + dirY * half - c.top) / c.height, 0, 1),
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragging(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function onFieldKey(e: React.KeyboardEvent, f: CertField) {
    const step = e.shiftKey ? 10 : 1;
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (d[e.key] && W) {
      e.preventDefault();
      const [dx, dy] = d[e.key];
      update(f.key, { x: clamp(f.x + dx / W, 0, 1), y: clamp(f.y + dy / H, 0, 1) });
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setSelected(null);
      (e.currentTarget as HTMLElement).blur();
    }
  }

  /* ── Toolbar position: above the selected field, below it near the top ── */
  const stageRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [barPos, setBarPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = selected ? fieldEls.current[selected] : null;
    const stage = stageRef.current;
    const bar = barRef.current;
    if (!el || !stage || !bar) {
      setBarPos(null);
      return;
    }
    const s = stage.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    let top = r.top - s.top - bh - 10;
    if (top < -s.top + 8) top = r.bottom - s.top + 10;
    const left = clamp(r.left - s.left + r.width / 2 - bw / 2, -s.left + 8, window.innerWidth - s.left - bw - 8);
    setBarPos({ left, top });
  }, [selected, fields, W, H, dragging]);

  /* ── Replace Image ── */
  const fileRef = useRef<HTMLInputElement>(null);
  function replace(list: FileList | null) {
    const f = list?.[0];
    if (!f) return;
    setBg({ name: f.name, url: URL.createObjectURL(f) });
  }

  /* ── Save ── */
  const blockedTip = fields.length === 0 ? t("Add at least one field to save") : undefined;
  const openSave = () => {
    if (blockedTip) return;
    setSelected(null);
    setSaving(true);
  };
  useWizardEnterShortcut(openSave, undefined, !saving);

  function commit(name: string) {
    const today = stampDate();
    onSave({
      id: template?.id ?? `DT-${Date.now()}`,
      name,
      background: bg.name,
      backgroundUrl: bg.url,
      swatch: template?.swatch ?? "linear-gradient(135deg, #2a2a2f 0%, #131315 100%)",
      createdBy: template?.createdBy ?? "You",
      dateCreated: template?.dateCreated ?? today,
      dateModified: today,
      fields,
    });
  }

  return (
    <div className="cb-page">
      <div className="tasks cb-main">
        <nav className="rvc-crumbs" aria-label="Breadcrumb">
          <button className="rvc-crumb" onClick={() => guard(onCancel)} title={t("Back to Product Config")}>
            {t("Product Config")}
          </button>
        </nav>
        <header className="tasks-header">
          <div className="rvc-pagehead">
            <h1 className="tasks-title">{t(editing ? "Edit Design Template" : "Create Design Template")}</h1>
            <div className="tasks-subtitle">{t("Drag a field to move it, or use the arrow keys.")}</div>
          </div>
          <div className="tasks-header-actions">
            <button className="cta-quiet" onClick={() => fileRef.current?.click()}>
              <ImageIcon />
              {t("Replace Image")}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png"
              hidden
              onChange={(e) => {
                replace(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              className="cta-quiet"
              aria-haspopup="menu"
              aria-expanded={!!addMenu}
              onClick={(e) => setAddMenu(addMenu ? null : e.currentTarget.getBoundingClientRect())}
            >
              <AddIcon />
              {t("Add Field")}
            </button>
          </div>
        </header>

        <div className="cb-well" ref={wellRef} onPointerDown={() => setSelected(null)}>
          <div className="cb-stage" ref={stageRef} style={{ width: W, height: H }}>
            <div
              className="cb-canvas"
              style={bg.url ? undefined : { background: template?.swatch ?? "#1a1a1a" }}
            >
              {bg.url && (
                <img
                  className="cb-bg"
                  src={bg.url}
                  alt=""
                  draggable={false}
                  onLoad={(e) => {
                    const i = e.currentTarget;
                    if (i.naturalWidth && i.naturalHeight) setAspect(i.naturalWidth / i.naturalHeight);
                  }}
                />
              )}
              {guide && <span className="cb-guide" aria-hidden />}
              {fields.map((f) => {
                const meta = certFieldMeta(f.key);
                const isSel = f.key === selected;
                return (
                  <div
                    key={f.key}
                    ref={(el) => {
                      fieldEls.current[f.key] = el;
                    }}
                    role="button"
                    tabIndex={0}
                    aria-label={`${meta.label} — drag or use the arrow keys to move`}
                    aria-pressed={isSel}
                    className={`cb-field${isSel ? " is-selected" : ""}${f.key === "qrCode" ? " cb-field--qr" : ""}`}
                    style={{
                      left: f.x * W,
                      top: f.y * H,
                      color: f.color,
                      fontFamily: fontStack(f.font),
                      fontSize: f.size * scale,
                      fontWeight: f.weight,
                      fontStyle: f.italic ? "italic" : "normal",
                      textDecoration: f.underline ? "underline" : "none",
                    }}
                    onPointerDown={(e) => startDrag(e, f.key)}
                    onFocus={() => setSelected(f.key)}
                    onKeyDown={(e) => onFieldKey(e, f)}
                  >
                    {f.key === "qrCode" ? <QrGlyph size={f.size * scale} color={f.color} /> : certFieldText(f)}
                    {f.key === "qrCode" &&
                      isSel &&
                      (
                        [
                          [-1, -1, "nw"],
                          [1, -1, "ne"],
                          [-1, 1, "sw"],
                          [1, 1, "se"],
                        ] as const
                      ).map(([dx, dy, corner]) => (
                        <span
                          key={corner}
                          className={`cb-handle cb-handle--${corner}`}
                          aria-hidden
                          onPointerDown={(e) => startResize(e, f.key, dx, dy)}
                        />
                      ))}
                  </div>
                );
              })}
            </div>

            {fields.length === 0 && W > 0 && (
              <div className="cb-empty">
                <span className="cb-empty-pill">{t("Use Add Field to place the User’s Name, Certification Name and more on the Certificate.")}</span>
              </div>
            )}

            {sel && !dragging && (
              <div
                key={sel.key}
                ref={barRef}
                className="rte-toolbar cb-toolbar"
                role="toolbar"
                aria-label={`${certFieldMeta(sel.key).label} style`}
                style={barPos ?? { visibility: "hidden", left: 0, top: 0 }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {sel.key !== "qrCode" && (
                  <div className="rte-group">
                    <PickDropdown
                      label="Font"
                      value={sel.font ?? CERT_FONTS[0]}
                      options={CERT_FONTS.map((f) => ({ value: f, label: f }))}
                      onPick={(font) => update(sel.key, { font })}
                    />
                    <PickDropdown
                      label="Weight"
                      value={String(sel.weight)}
                      options={CERT_WEIGHTS.map((w) => ({ value: String(w.value), label: w.label }))}
                      onPick={(v) => update(sel.key, { weight: Number(v) as CertField["weight"] })}
                    />
                    <PickDropdown
                      label="Size"
                      value={String(sel.size)}
                      options={CERT_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
                      onPick={(v) => update(sel.key, { size: Number(v) })}
                    />
                    {sel.key === "earnedDate" && (
                      <PickDropdown
                        label="Date Format"
                        value={sel.dateFormat ?? "long"}
                        options={CERT_DATE_FORMATS.map((d) => ({ value: d.value, label: d.label }))}
                        onPick={(v) => update(sel.key, { dateFormat: v as CertDateFormat })}
                      />
                    )}
                  </div>
                )}
                {sel.key !== "qrCode" && (
                  <div className="rte-group">
                    {(
                      [
                        ["italic", "Italic", <ItalicIcon key="i" />],
                        ["underline", "Underline", <UnderlineIcon key="u" />],
                      ] as const
                    ).map(([k, label, icon]) => (
                      <button
                        key={k}
                        type="button"
                        className={`rte-btn${sel[k] ? " is-active" : ""}`}
                        aria-label={label}
                        aria-pressed={sel[k]}
                        title={label}
                        onClick={() => update(sel.key, { [k]: !sel[k] })}
                      >
                        {icon}
                      </button>
                    ))}
                  </div>
                )}
                <div className="rte-group">
                  <button
                    type="button"
                    className={`cb-color-btn${colorPop ? " is-open" : ""}`}
                    aria-label={`Colour ${sel.color}`}
                    aria-haspopup="dialog"
                    aria-expanded={!!colorPop}
                    onClick={(e) => setColorPop(colorPop ? null : e.currentTarget.getBoundingClientRect())}
                  >
                    <span className="cb-dot" style={{ background: sel.color }} />
                    <RteCaretIcon />
                  </button>
                </div>
                <div className="rte-group">
                  <button
                    type="button"
                    className={`rte-btn${moreMenu ? " is-active" : ""}`}
                    aria-label="More"
                    aria-haspopup="menu"
                    onClick={(e) => setMoreMenu(moreMenu ? null : e.currentTarget.getBoundingClientRect())}
                  >
                    <RowKebabIcon />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <footer className="wizard-footer">
        <div className="wizard-footer-left">
          <button className="wizard-cancel" onClick={() => guard(onCancel)}>
            {t("Cancel")}
          </button>
        </div>
        <div className="wizard-actions">
          <button
            className={`btn-publish${blockedTip ? " is-disabled" : ""}`}
            aria-disabled={!!blockedTip}
            data-tip={blockedTip}
            onClick={openSave}
          >
            {t(editing ? "Save Changes" : "Save Template")}
            <WizardKeyHint />
          </button>
        </div>
      </footer>

      {addMenu && (
        <RowMenu
          rect={addMenu}
          onClose={() => setAddMenu(null)}
          items={CERT_FIELDS.map((f) => {
            const placed = fields.some((x) => x.key === f.key);
            return {
              label: f.label,
              disabled: placed,
              sub: placed ? "Already on the Certificate" : undefined,
              onPick: () => add(f.key),
            };
          })}
        />
      )}

      {moreMenu && sel && (
        <RowMenu
          rect={moreMenu}
          onClose={() => setMoreMenu(null)}
          items={[
            {
              label: "Center Horizontally",
              disabled: sel.x === 0.5,
              sub: sel.x === 0.5 ? "Already centred" : undefined,
              onPick: () => update(sel.key, { x: 0.5 }),
            },
            { label: "Remove Field", danger: true, onPick: () => remove(sel.key) },
          ]}
        />
      )}

      {colorPop && sel && (
        <ColorPopover
          rect={colorPop}
          value={sel.color}
          onChange={(color) => update(sel.key, { color })}
          onClose={() => setColorPop(null)}
        />
      )}

      {saving && (
        <SaveTemplateModal
          defaultName={template?.name ?? ""}
          canvasDirty={canvasDirty}
          editing={editing}
          others={allTemplates.filter((x) => x.id !== template?.id).map((x) => x.name)}
          onCancel={() => setSaving(false)}
          onSave={commit}
        />
      )}
    </div>
  );
}

/* ─── Toolbar popovers: the .u-menu shell, left-aligned under their button,
   closed by an outside click, Escape or a scroll like every row menu ─── */

function usePopover(rect: DOMRect, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let top = rect.bottom + 8;
    if (top + h > window.innerHeight - 8) top = Math.max(8, rect.top - h - 8);
    const left = clamp(rect.left - 8, 8, window.innerWidth - w - 8);
    setPos({ top, left });
  }, [rect]);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    const onScroll = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [onClose]);
  const style = pos
    ? { top: pos.top, left: pos.left }
    : { top: rect.bottom + 8, left: rect.left, visibility: "hidden" as const };
  return { ref, style };
}

/* Font, Weight and Size: the rich-text toolbar's block-format picker as it is
   (RteToolbar) — the `.rte-heading` trigger opening the reduced-size dropdown
   menu (Figma 640:1005, `.rte-para-menu`): plain rows, the current one
   SemiBold, no check (user, 2026-12-07: keep the DS). */
function PickDropdown({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onPick: (value: string) => void;
}) {
  const shown = options.find((o) => o.value === value)?.label ?? value;
  return (
    <Dropdown
      overlay
      width="auto"
      offsetX={-13}
      panelClass="rte-para-menu"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          className="rte-heading cb-font"
          aria-label={`${label}: ${shown}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={toggle}
        >
          <span className="rte-heading-label">{shown}</span>
          <RteCaretIcon />
        </button>
      )}
    >
      {({ close }) => (
        <div className="dropdown-list" role="listbox" aria-label={label}>
          {options.map((o) => (
            <button
              type="button"
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              className={`dropdown-item${o.value === value ? " is-current" : ""}`}
              onClick={() => {
                onPick(o.value);
                close();
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </Dropdown>
  );
}

/* Colour: the SkillCat colours (hover shows each hex) plus a hex field — no system picker (user,
   2026-12-07: it isn't dark, and the full drag-to-pick palette isn't needed). */
function ColorPopover({
  rect,
  value,
  onChange,
  onClose,
}: {
  rect: DOMRect;
  value: string;
  onChange: (hex: string) => void;
  onClose: () => void;
}) {
  const { ref, style } = usePopover(rect, onClose);
  const [text, setText] = useState(value.replace("#", "").toUpperCase());
  useEffect(() => setText(value.replace("#", "").toUpperCase()), [value]);
  const commit = () => {
    const hex = `#${text}`;
    if (HEX.test(hex)) onChange(hex.toUpperCase());
    else setText(value.replace("#", "").toUpperCase());
  };
  return (
    <div ref={ref} className="u-menu cb-color-pop" role="dialog" aria-label="Colour" style={style}>
      <div className="cb-swatches">
        {CERT_COLORS.map((c) => {
          const on = c.toUpperCase() === value.toUpperCase();
          return (
            <button
              key={c}
              type="button"
              className={`cb-preset${on ? " is-current" : ""}`}
              style={{ background: c }}
              aria-label={c}
              data-tip={c}
              data-tip-place="above"
              aria-pressed={on}
              onClick={() => onChange(c)}
            />
          );
        })}
      </div>
      <div className="cb-hex-row">
        <span className="cb-dot cb-dot--lg" style={{ background: value }} />
        <label className="cb-hex-field">
          <span className="cb-hash">#</span>
          <input
            className="cb-hex"
            aria-label="Hex colour"
            maxLength={6}
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^0-9a-f]/gi, "").toUpperCase())}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
            }}
          />
        </label>
      </div>
    </div>
  );
}

/* ─── Save: the Template Name ─── */

function SaveTemplateModal({
  defaultName,
  canvasDirty,
  editing,
  others,
  onCancel,
  onSave,
}: {
  defaultName: string;
  canvasDirty: boolean;
  editing: boolean;
  others: string[];
  onCancel: () => void;
  onSave: (name: string) => void;
}) {
  const t = useDsText();
  const [value, setValue] = useState(defaultName);
  const trimmed = value.trim();
  const isDuplicate = !!trimmed && others.some((o) => o.toLowerCase() === trimmed.toLowerCase());
  const unchanged = editing && !canvasDirty && trimmed === defaultName;
  const isValid = !!trimmed && !isDuplicate && !isOver(NAME_MAX, value) && !unchanged;
  const submit = () => isValid && onSave(trimmed);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <PrmModal
      drawer
      title={t("Save Design Template")}
      description={t("Name it so admins can find it when they pick a Certificate Design.")}
      confirmLabel={t(editing ? "Save Changes" : "Save Template")}
      confirmDisabled={!isValid}
      confirmTip={unchanged ? NO_CHANGES_TIP : undefined}
      onCancel={onCancel}
      onConfirm={submit}
    >
      <div className="prm-stack">
        <div className="prm-field">
          <span className="prm-label">
            {t("Template Name")}
            <span className="prm-req">*</span>
            {isDuplicate && <span className="form-label-error">{t("A template already has this name.")}</span>}
            <LimitError max={NAME_MAX} values={[value]} />
          </span>
          <LimitedInput
            max={NAME_MAX}
            warn={false}
            autoFocus
            className={`form-input${isDuplicate ? " has-error" : ""}`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder={`${t("Template Name")}...`}
          />
        </div>
      </div>
    </PrmModal>
  );
}

/* ─── A stand-in QR Code: finder squares + a fixed pseudo-random fill ─── */

const QR_N = 21;
const QR_BITS = (() => {
  const bits: boolean[] = [];
  let seed = 7;
  for (let i = 0; i < QR_N * QR_N; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    bits.push(seed % 3 === 0);
  }
  return bits;
})();

function QrGlyph({ size, color }: { size: number; color: string }) {
  const inFinder = (r: number, c: number) =>
    (r < 8 && c < 8) || (r < 8 && c >= QR_N - 8) || (r >= QR_N - 8 && c < 8);
  const cells: JSX.Element[] = [];
  for (let r = 0; r < QR_N; r++)
    for (let c = 0; c < QR_N; c++)
      if (!inFinder(r, c) && QR_BITS[r * QR_N + c]) cells.push(<rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} />);
  const finder = (x: number, y: number) => (
    <g key={`${x}-${y}`}>
      <rect x={x + 0.5} y={y + 0.5} width={6} height={6} fill="none" stroke={color} strokeWidth={1} />
      <rect x={x + 2} y={y + 2} width={3} height={3} />
    </g>
  );
  return (
    <svg width={size} height={size} viewBox={`0 0 ${QR_N} ${QR_N}`} fill={color} shapeRendering="crispEdges" aria-hidden>
      {cells}
      {finder(0, 0)}
      {finder(QR_N - 7, 0)}
      {finder(0, QR_N - 7)}
    </svg>
  );
}
