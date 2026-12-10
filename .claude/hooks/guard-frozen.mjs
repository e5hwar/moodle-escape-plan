// PreToolUse guard: frozen/ holds the frozen Play Area / Lab / Light snapshot
// (see frozen/README.md). Refuse any Edit/Write/NotebookEdit inside it.
let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  let p = "";
  try {
    const i = JSON.parse(raw).tool_input ?? {};
    p = i.file_path ?? i.notebook_path ?? "";
  } catch {}
  if (/[\\/]Moodle-Escape[\\/]frozen[\\/]/.test(p) || /^frozen[\\/]/.test(p)) {
    process.stderr.write(
      "Blocked: frozen/ is the frozen snapshot of Eshwar's Play Area, Lab and Play Area Light. The user froze it on 2026-12-10; do not edit it. Make SkillCat changes in src/ instead.\n",
    );
    process.exit(2);
  }
  process.exit(0);
});
