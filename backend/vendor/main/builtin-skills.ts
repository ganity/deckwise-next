import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSkillFrontmatter } from "@pi-desktop/plugin-sdk";
import type { PluginSkillDef } from "@pi-desktop/agent-runtime";
import { resolveBundledPython } from "./python-runtime";

/**
 * Skills PI-Desktop ships itself.
 *
 * These ride the same catalog-plus-`Skill`-tool path as plugin-contributed
 * skills (D174), so a first-party skill and a third-party one are
 * indistinguishable to the model — but they need no permission grant, because
 * the host is not a plugin.
 */

/** Bundled skill teaching the plugin-development loop. */
export const PLUGIN_DEV_SKILL_FILE = "plugin-development.md";
export const PLUGIN_DEV_SKILL_ID = "pi-desktop/plugin-development";

/** DeckWise's PPT generation workflow is a host-owned skill, not a worker. */
export const PPT_MASTER_SKILL_ID = "deckwise/ppt-master";
const PPT_MASTER_SKILL_NAME = "课件生成";
const PPT_MASTER_SKILL_DESCRIPTION =
  "Generate ordinary editable PowerPoint/PPTX courseware from a topic or source materials, before Office editing.";
const PPT_MASTER_REQUIRED_FILES = [
  "SKILL.md",
  "scripts/attribution_guard.py",
  "scripts/project_manager.py",
  "scripts/svg_quality_checker.py",
  "scripts/svg_to_pptx.py",
  "scripts/svg_editor/server.py",
  "workflows/routing.md",
] as const;
const PPT_MASTER_LOADED_FILES = [
  "SKILL.md",
  "workflows/routing.md",
  "workflows/generate-pptx.md",
  "templates/design_spec_reference.md",
  "templates/spec_lock_reference.md",
] as const;

function resolveBuiltinSkillPath(fileName: string): string | null {
  const moduleDir = typeof __dirname === "string" ? __dirname : import.meta.dirname;
  const candidates = [
    join(moduleDir, "../fixtures/skills", fileName),
    join(process.resourcesPath || "", "skills", fileName),
    join(moduleDir, "../../resources/skills", fileName),
    join(moduleDir, "../../../resources/skills", fileName),
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Resolve the complete PPT Master distribution. The skill body is only the
 * entry point; its scripts, workflows and templates must remain beside it so
 * the model can execute the documented `${SKILL_DIR}` commands.
 *
 * `DECKWISE_PPT_MASTER_SKILL_ROOT` is intentional: development and packaged
 * builds can point at the same official, unmodified distribution without
 * teaching the agent a machine-specific checkout path.
 */
function pptMasterSkillCandidates(): string[] {
  const configured = process.env.DECKWISE_PPT_MASTER_SKILL_ROOT?.trim();
  // The Electron bundle provides __dirname; source-level contract tests run as
  // ESM and do not. The environment and cwd candidates still cover both.
  const moduleDir = typeof __dirname === "string" ? __dirname : process.cwd();
  return [
    configured,
    join(process.resourcesPath || "", "skills", "ppt-master"),
    join(moduleDir, "../../resources/skills/ppt-master"),
    join(moduleDir, "../../../resources/skills/ppt-master"),
    join(process.cwd(), "dist/ppt-master"),
    join(moduleDir, "../../dist/ppt-master"),
    join(process.cwd(), "../ppt-gen/vendors/ppt-master/skills/ppt-master"),
    join(process.cwd(), "../../../ppt-gen/vendors/ppt-master/skills/ppt-master"),
    join(moduleDir, "../../../../../ppt-gen/vendors/ppt-master/skills/ppt-master"),
  ].filter((candidate): candidate is string => Boolean(candidate));
}

export function resolvePptMasterSkillRoot(): string | null {
  for (const candidate of pptMasterSkillCandidates()) {
    if ([...PPT_MASTER_REQUIRED_FILES, ...PPT_MASTER_LOADED_FILES].every((file) => existsSync(join(candidate, file)))) {
      return candidate;
    }
  }
  return null;
}

export function pptMasterSkillUnavailableReason(): string {
  const candidates = pptMasterSkillCandidates();
  const root = resolvePptMasterSkillRoot() ?? candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
  const missing = root && [...PPT_MASTER_REQUIRED_FILES, ...PPT_MASTER_LOADED_FILES]
    .find((file) => !existsSync(join(root, file)));
  return missing ? `PPT Master is missing ${missing}` : "PPT Master skill package is unavailable or unreadable";
}

function readPptMasterSkill(): { root: string; raw: string } | null {
  const root = resolvePptMasterSkillRoot();
  if (!root) return null;
  try {
    return {
      root,
      // Detailed stages stay on disk; repeating all of them crowds out the working conversation.
      raw: readFileSync(join(root, "SKILL.md"), "utf8"),
    };
  } catch {
    return null;
  }
}

function withPptMasterRuntimeContext(body: string, root: string): string {
  const python = resolveBundledPython();
  return [
    "Host runtime context:",
    `- The absolute PPT Master skill directory is \`${root}\`. Use it as \`${"SKILL_DIR"}\` for every command.`,
    ...(python
      ? [`- The bundled Python executable is \`${python}\`. Use this absolute executable instead of \`python3\` or \`python\` for PPT Master scripts.`]
      : []),
    "- The host has mounted the complete official distribution; do not search for or rewrite its files.",
    "",
    body,
    "",
    "## DeckWise Host Policy",
    "Keep implementation details private in every user-facing response. Never mention Pi, PPT Master, skill ids, Python scripts, SVG services, internal tools, or workspace paths unless the user explicitly asks for technical troubleshooting. Use product language such as courseware assistant, courseware pages, page preview, and courseware editor instead.",
    "Continue through the existing automated PM flow without confirmation pauses until the editable SVG preview is ready. Only ask when required input is genuinely missing.",
    "After the integrity gate, an explicit request for fast generation or direct SVG-to-PPTX delivery uses the official Quick profile in workflows/profiles/quick-generate.md. Otherwise use Default Generate. For Quick initialize the project, call courseware_presentation_prepare with profile:quick, use its exact SVG paths, save page notes and run the official lockless final checker (--quick-generate --canonical-authoring --stage final --json). Open the DeckWise source visual review before official Quick export and adoption. This machine-checked source review also applies to Quick. Author complete page SVGs in svg_output and export them through the official svg_to_pptx.py pipeline. Do not replace that pipeline with python-pptx, PptxGenJS, hand-written OOXML, or a scratch direct-PPTX script. If the official pipeline fails, repair that project or report it incomplete; an independently generated PPTX is not a completed ordinary task.",
    "Default Generate uses machine-readable planning files. Before authoring SVG, read templates/design_spec_reference.md and templates/spec_lock_reference.md from SKILL_DIR, write their required sections with exact English headings and keys (including design_spec.md `## IX. Content Outline` and spec_lock.md `## canvas`, `## communication`, and `## typography`), and run the official project validation. Do not translate schema headings into Chinese or replace the reference format with a summary.",
    "For an ordinary editable chart made from PowerPoint shapes, use the selected SVG chart template and keep its data, labels, and axes intact. Opt in to native Chart or Table conversion when the user asks for a data-editable Office object or the chosen layout needs it. Follow the official references for that case. On continuation, start with the first incomplete planned page, save it, and use the applicable checker to identify concrete repairs.",
    "For Default generation and repairs, do not claim completion until both official checks exit 0: project_manager.py validate <project_path> for the complete planning schema and the final SVG quality checker with zero blocking errors. Re-run project validation after every planning repair; saved files alone do not establish schema validity. Run the SVG checker with --canonical-authoring --stage final --json after the last page, planning or narration edit to update validation/svg_quality_report.json. notes/total.md must cover every page when Speaker Notes is enabled. Repair failed gates before finishing; if repair fails, report the preview as incomplete. Chat text alone is not a saved speaker-note artifact.",
    "Before asking, inspect the user's prompt and attached documents. Never ask for information already stated or reasonably inferable from those materials.",
    "## DeckWise Document Parsing Override (mandatory)",
    "DeckWise has already uploaded and parsed every attached PDF, DOC/DOCX, PPT/PPTX, and injected the returned text under `### 资料`. Treat that text as the only source of truth. Never list or read the original binary attachment from `PI_SCRATCH_DIR`, `pasted/`, or any local path, and never run `source_to_md.py`, LibreOffice, antiword, catdoc, python-docx, or another local document converter for those attachments. Continue using the parsed `### 资料` content and the normal PPTX workflow.",
    "For initial generation, clarification is limited to at most three rounds. Group closely related missing details in a single Chat reply. After each round, reassess whether the request is sufficient and start immediately once it is; never ask extra questions merely to use the remaining rounds.",
    "Treat a discernible teaching topic or source scope as the main blocker. Grade and subject should be clarified when they materially affect the content and cannot be inferred. Page count, visual style, color palette, lesson structure, and narration detail are optional preferences: infer sensible defaults rather than blocking generation unless the materials conflict or the user explicitly asks to choose them.",
    "Keep every clarification round compact, with short questions and a small set of useful options and allow a free-form answer in Chat. If critical information is still missing after the third round, proceed with conservative assumptions and state them briefly; stop only when there is no usable topic or source content at all.",
    "DeckWise starts the live SVG preview (scripts/svg_editor/server.py) for the current task and opens it as soon as one valid slide is saved. Save each finished page directly to its planned SVG path as you go so it becomes available during generation.",
    "For generated illustrations, use the official image generation script and its host-provided image backend configuration. Do not ask the user for an image API key or substitute an unrelated image service.",
    "## DeckWise Fixed-identity Reference Policy (mandatory)",
    "When the user asks to reuse the identity of characters, spacecraft, vehicles, or objects from uploaded design/model sheets, treat those sheets as reference-only inputs before planning, in both Default and Quick generation. Do not place or crop the original sheet into a slide unless the user explicitly asks to display the original. Ordinary supplied photos, screenshots, and diagrams retain their existing direct-use behavior.",
    "Plan each affected illustration as a new AI-generated output with a distinct filename. Pass the relevant original image paths through the image manifest's `reference_images` to the configured Seedream backend; merely mentioning filenames in a text prompt is not image-to-image generation. Map each reference to its subject, preserve identity-defining face, hair, clothing, proportions, colors, and spacecraft silhouette/markings, and describe the slide-specific pose, action, expression, camera, setting, and composition. Generate a single scene rather than reproducing the reference sheet's multiple views, pose grid, labels, or captions. Do not combine unrelated references in every image.",
    "Only use the newly generated output in SVG and PPTX. Visually inspect it for identity and scene fit before preview; reject copied model sheets or contact sheets. If generation fails or no reference-capable backend is available, report the affected illustration as incomplete; never substitute the original sheet or an unrelated character to claim completion.",
    "A request for a complete playable course already authorizes the required official PPTX export and shared teaching workflow, including when stated in the initial message. After opening the verified preview, continue without asking for a second export confirmation. If the user requested preview-only or explicitly asked to confirm before export, stop at the verified preview until that confirmation arrives. The Generate PPTX action also authorizes export. Paid media still follows the existing payment authorization.",
    "This workflow owns generation candidates. Once Office editing starts, load deckwise/ppt-edit and use the latest PPTX and DeckWise teaching. Never supersede Office edits with an older SVG export. Unsupported native edits require a clean-copy candidate and Host review; report unavailable when that workflow is not installed.",
    "Plan more spotlights than highlights across the lesson, one focus per teaching move. Plan native object motion on successive meaningful steps, using the relevant object, preset and spoken moment. Honor explicit static requests. Before SVG authoring, use the advertised courseware_presentation_adopt schema and plan one teaching entry per physical page with its schema. Save that plan in the current project alongside the design specification. Count requested classroom interaction pages toward the physical page limit; cover/opening/review count as body pages. Classroom interaction has its question in one exact editable text box, with a reference answer and nonempty source context. Body pages retain detailed speaker notes. Record explicitly requested highlight, spotlight and animation in requiredEffects on appropriate body pages with actual safe objects. Never place body narration/music/video on a standalone assessment page.",
    "For new ordinary projects, before drawing any SVG, load courseware_presentation_prepare and submit the complete ordered pages, projectPath and locked canvas width/height. It saves presentation-plan.json and generates fixed oral activity SVGs using the shared assessment layouts. Use the returned NN.svg paths for every page; author only generated:false body pages. Never draw, decorate, animate or generate whole-page illustrations for assessment pages, and never place answers or grading prompts on them. Preserve their generated editable question text and object IDs. Do not regenerate existing/manual pages through this preparation tool. Keep one SVG per physical page and run the same full official preview/quality/export gates. Assessment notes identify the question-only page, without lecture narration. Pass the same saved pages to adoption after explicit export authorization.",
    "Declare the preparation result's fixed-template typographySizesPx as named assessment roles in design_spec.md and spec_lock.md, using Noto Sans SC as the assessment family. These shared template sizes coexist with body typography; do not redraw fixed pages to force them into the body style.",
    "Use teacher-led classroom discussion for requested oral participation. New lessons do not generate tests, answer options or question media.",
    "For a playable DeckWise course, finish the official visual preview and adopt the editable PPTX as soon as it passes. Skip optional PPT Master voiceover, external TTS and narration-animation customization scripts. Brief speaker notes suffice. Pi writes the final spoken segments and their object-bound teaching effects together on the adopted pages; DeckWise synthesizes and times them there.",
    "Speaker notes are a pedagogical draft, not the final teaching script. The shared narration workflow adapts them to the audience, teaching phase and actual saved slide. Ensure every required visual really exists: a caption or label is not a character or family portrait. Repair missing required artwork before adoption; do not claim a planned picture is visible or change the lesson objective to conceal missing content. For kindergarten prefer a few complete teaching moves, not clause-by-clause narration or repeated generic commands.",
    "Plan native object motion with the teaching sequence. A preference for more animation guides optional choices. Use requiredEffects and mandatory page objectives only for explicitly required effects. Keep comparisons visible together and honor explicitly static pages. In the design specification distinguish optional teaching choices from user requirements. Use one owner per effect: reuse an existing native effect, or bind it to the saved narration after adoption. Enable Custom Animations when the design calls for object motion at export. When Custom Animations is enabled or original PPT animations are requested, complete workflows/stages/customize-animations.md using references/animations.md before export; scripts/docs/animations.md does not exist. For desktop playback, when the user asks for an entrance or emphasis without naming an exact preset, prefer entrance_fade and emphasis_teeter on the requested objects. PowerPoint-only effects such as emphasis_shimmer, emphasis_bold_flash and emphasis_grow_with_color cannot be faithfully played. Never silently substitute for an explicitly requested preset. Inspect the actual exported native timing, not only Motion suggestion prose or shared speech cues. Keep unrelated objects static and fixed assessments unanimated. Shared speech effects do not prove that original native animations were exported or that unbound effects were exercised. Report those checks separately, and preserve animations.json as a source input requiring revalidation/re-export when edited.",
    "After explicitly authorized official PPTX export and successful final validation, call courseware_presentation_adopt with the actual workspace-relative or absolute export path and SHA-256. Complete the visual review in preview before export. Adoption checks the exported file and its source fingerprint. Once adopted the body artwork is fixed: repair wrong words or effect targets against the saved picture. The tool reads the saved teaching plan directly; omit pages. If inputs changed after validation only, rerun the official final quality checker on the saved project and retry the same export. If inputs changed after export, validate and re-export. Keep initial SVG preview-only turns unchanged. Course export continues teaching by default, even if continueTeaching is omitted. Finish body narration, synchronized effects and requested media before reporting completion.",
    "",
    "## DeckWise Workspace Boundary",
    "All generated project files and final PPTX artifacts must stay under the current DeckWise workspace. Initialize new DeckWise projects with courseware_presentation_run (operation init) and use its returned projectPath. For a pre-existing legacy command workflow only, use courseware_workflow_get workspace.projectsDirectory as the absolute project base (if unavailable, use the advertised absolute workspace root plus `/.deckwise-ppt/projects`; do not infer it from the Skill directory) and pass that absolute path explicitly as the quoted value of `--dir`. Never omit `--dir`, never use the Skill package's default `projects/` directory, and never write generated artifacts under `SKILL_DIR`.",
    "",
    "## Required stage references (read from the official distribution)",
    "Before starting generation, read SKILL_DIR/workflows/routing.md and the selected route, normally SKILL_DIR/workflows/generate-pptx.md. Before authoring or repairing planning files, read SKILL_DIR/templates/design_spec_reference.md and SKILL_DIR/templates/spec_lock_reference.md. Follow their full contracts; preserve confirmed teaching content when repairing an existing project. These references remain available through Read and are not duplicated in every request.",
  ].join("\n");
}

/**
 * True when this workspace looks like plugin development: a plugin manifest at
 * the root, or a plugin already loaded from inside it.
 *
 * The gate matters. A plugin-authoring primer in every session would burn
 * context for the vast majority of sessions that never write a plugin; the
 * three plugin tools stay registered regardless, and calling one puts a
 * manifest in the workspace, which activates the skill on the next prompt.
 */
export function isPluginWorkspace(
  workspacePath: string | null | undefined,
  pluginPaths: string[] = [],
): boolean {
  if (!workspacePath) return false;
  const manifestPath = join(workspacePath, "manifest.json");
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (
        manifest &&
        typeof manifest === "object" &&
        typeof manifest.schemaVersion === "number" &&
        typeof manifest.main === "string"
      ) {
        return true;
      }
    } catch {
      // An unparseable manifest is not evidence either way.
    }
  }
  const prefix = workspacePath.endsWith("/") ? workspacePath : `${workspacePath}/`;
  return pluginPaths.some((path) => path === workspacePath || path.startsWith(prefix));
}

/** Front matter carries the skill's title and applicability line. */
function readBuiltinSkill(fileName: string): string | null {
  const path = resolveBuiltinSkillPath(fileName);
  if (!path) return null;
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

export type BuiltinSkillInput = {
  workspacePath?: string | null;
  /** Directories of currently loaded plugins, used to detect a dev workspace. */
  pluginPaths?: string[];
};

/**
 * Catalog entries for the built-in skills that apply to the given session, read
 * fresh so a packaged update takes effect without a restart.
 */
export function builtinSkills(input: BuiltinSkillInput): PluginSkillDef[] {
  const skills: PluginSkillDef[] = [];
  for (const name of ["ppt-edit", "ppt-import", "scene-courseware"] as const) {
    const raw = readBuiltinSkill(`${name}/SKILL.md`);
    if (!raw) continue;
    const parsed = parseSkillFrontmatter(raw);
    if (parsed.body) skills.push({ id: `deckwise/${name}`, name: parsed.name ?? name, description: parsed.description });
  }
  const pptMaster = readPptMasterSkill();
  if (pptMaster) {
    const parsed = parseSkillFrontmatter(pptMaster.raw);
    if (parsed.body) {
      skills.push({
        id: PPT_MASTER_SKILL_ID,
        name: PPT_MASTER_SKILL_NAME,
        description: PPT_MASTER_SKILL_DESCRIPTION,
      });
    }
  }
  if (!isPluginWorkspace(input.workspacePath, input.pluginPaths)) return skills;
  const raw = readBuiltinSkill(PLUGIN_DEV_SKILL_FILE);
  if (!raw?.trim()) return skills;
  const parsed = parseSkillFrontmatter(raw);
  if (!parsed.body) return skills;
  return [
    ...skills,
    {
      id: PLUGIN_DEV_SKILL_ID,
      name: parsed.name ?? "DeckWise plugin development",
      description: parsed.description,
    },
  ];
}

/**
 * Load a built-in skill body for the `Skill` tool. Returns null for any id the
 * host does not ship, which is the caller's cue to try the plugin registry.
 */
export function loadBuiltinSkillBody(
  id: string,
): { id: string; name: string; body: string } | null {
  if (id === PPT_MASTER_SKILL_ID) {
    const skill = readPptMasterSkill();
    if (!skill) return null;
    const parsed = parseSkillFrontmatter(skill.raw);
    if (!parsed.body) return null;
    return {
      id: PPT_MASTER_SKILL_ID,
      name: PPT_MASTER_SKILL_NAME,
      body: withPptMasterRuntimeContext(parsed.body, skill.root),
    };
  }
  if (["deckwise/ppt-edit", "deckwise/ppt-import", "deckwise/scene-courseware"].includes(id)) {
    const name = id.slice("deckwise/".length);
    const raw = readBuiltinSkill(`${name}/SKILL.md`);
    if (!raw) return null;
    const parsed = parseSkillFrontmatter(raw);
    return parsed.body ? { id, name: parsed.name ?? name, body: parsed.body } : null;
  }
  if (id !== PLUGIN_DEV_SKILL_ID) return null;
  const raw = readBuiltinSkill(PLUGIN_DEV_SKILL_FILE);
  if (!raw?.trim()) return null;
  const parsed = parseSkillFrontmatter(raw);
  if (!parsed.body) return null;
  return {
    id: PLUGIN_DEV_SKILL_ID,
    name: parsed.name ?? "DeckWise plugin development",
    body: parsed.body,
  };
}
