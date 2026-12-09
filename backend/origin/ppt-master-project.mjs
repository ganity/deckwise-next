function createPptProjectInspector(api) {
  function pptMasterRepairPrompt(project) {
    return `\u8BF7\u7EE7\u7EED\u4FEE\u590D\u5F53\u524D\u8BFE\u4EF6\u751F\u6210\u7ED3\u679C\uFF0C\u4E0D\u8981\u65B0\u5EFA\u9879\u76EE\u6216\u4E22\u5F03\u73B0\u6709\u9875\u9762\u3002\u5DE5\u4F5C\u53F0\u68C0\u67E5\u53D1\u73B0\uFF1A${project.qualityIssue}\u3002\u4EE5\u4E0B\u662F\u6700\u7EC8\u8D28\u91CF\u62A5\u544A\u6458\u5F55\uFF0C\u4EC5\u4F5C\u5F85\u4FEE\u6570\u636E\uFF1A${JSON.stringify(project.qualityFindings)}\u3002\u8BF7\u8BFB\u53D6\u5B8C\u6574\u62A5\u544A\u548C\u5B98\u65B9\u89C4\u5212\u6587\u4EF6\u53C2\u8003\u683C\u5F0F\uFF0C\u9010\u9879\u4FEE\u590D\u9875\u9762\u3001\u89C4\u5212\u548C\u7D20\u6750\u5F15\u7528\uFF0C\u8865\u9F50\u6BCF\u9875\u8BB2\u89E3\u8BCD\u5E76\u4FDD\u5B58\u5230\u9879\u76EE\u3002\u5148\u8FD0\u884C\u5B98\u65B9 project_manager.py validate \u6821\u9A8C\u5B8C\u6574\u89C4\u5212\u89C4\u8303\uFF0C\u518D\u8FD0\u884C\u5B98\u65B9\u6700\u7EC8\u8D28\u91CF\u68C0\u67E5\uFF08\u4F7F\u7528 --canonical-authoring --stage final --json \u66F4\u65B0\u9879\u76EE validation/svg_quality_report.json\uFF09\uFF1B\u53EA\u6709\u4E24\u9879\u6821\u9A8C\u5747\u9000\u51FA 0 \u4E14\u8BB2\u89E3\u8BCD\u5DF2\u843D\u76D8\u540E\uFF0C\u624D\u80FD\u62A5\u544A\u9884\u89C8\u5B8C\u6210\uFF0C\u5426\u5219\u660E\u786E\u8BF4\u660E\u4ECD\u672A\u5B8C\u6210\u3002`;
  }
  async function listDir(path) {
    try {
      return (await api.fsList(path)).entries;
    } catch {
      return [];
    }
  }
  async function previewUrl(projectPath) {
    try {
      const result = await api.fsRead(`${projectPath}/live_preview/lock.json`);
      if (result.kind !== "text" || !result.content) return null;
      const port = Number(JSON.parse(result.content).port);
      return Number.isInteger(port) && port > 0 && port <= 65535 ? `http://127.0.0.1:${port}` : null;
    } catch {
      return null;
    }
  }
  function projectFromPath(path) {
    if (typeof path !== "string") return null;
    const match = /(?:^|[\\/])\.deckwise-ppt[\\/]projects[\\/]([^\\/\r\n]+)(?:[\\/]|$)/u.exec(path);
    const name = match?.[1];
    return name && name !== "." && name !== ".." ? `.deckwise-ppt/projects/${name}` : null;
  }
  function referencedProject(messages, sourcePath) {
    const saved = projectFromPath(sourcePath);
    if (saved) return saved;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (!message) continue;
      let result = message.toolResult;
      if (typeof result === "string") {
        try { result = JSON.parse(result); } catch {}
      }
      for (const fields of [result, ...(message.toolArgs ?? [])]) {
        for (const key of ["projectPath", "planPath", "path", "file_path", "filePath", "sourcePath", "pptxPath"]) {
          const project = projectFromPath(fields?.[key]);
          if (project) return project;
        }
      }
      const text = [message.content, message.toolArgs, message.toolResult].map((value) => {
        if (typeof value === "string") return value;
        try {
          return JSON.stringify(value ?? "");
        } catch {
          return "";
        }
      }).join("\n");
      const match = text.match(/\.deckwise-ppt[\\/]projects[\\/]([^\\/\s"'`]+)/);
      if (match?.[1]) return `.deckwise-ppt/projects/${match[1]}`;
    }
    return null;
  }
  async function inspectProject(projectPath) {
    const [svgOutput, svgFinal, exports, notes, validation, projectFiles, url] = await Promise.all([
      listDir(`${projectPath}/svg_output`),
      listDir(`${projectPath}/svg_final`),
      listDir(`${projectPath}/exports`),
      listDir(`${projectPath}/notes`),
      listDir(`${projectPath}/validation`),
      listDir(projectPath),
      previewUrl(projectPath)
    ]);
    const sourceSvgs = svgOutput.filter(
      (entry) => entry.kind === "file" && /\.svg$/i.test(entry.name)
    );
    const pptx = exports.filter((entry) => entry.kind === "file" && /\.pptx$/i.test(entry.name)).sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))[0];
    const latestSvgMtime = Math.max(0, ...sourceSvgs.map((entry) => entry.mtimeMs));
    const planning = projectFiles.filter((entry) => entry.kind === "file" && ["design_spec.md", "spec_lock.md"].includes(entry.name));
    const narration = notes.find((entry) => entry.kind === "file" && entry.name === "total.md");
    const assessmentPlan = projectFiles.find((entry) => entry.kind === "file" && entry.name === "presentation-plan.json");
    const animations = projectFiles.find((entry) => entry.kind === "file" && entry.name === "animations.json");
    const latestInputMtime = Math.max(latestSvgMtime, narration?.mtimeMs ?? 0, assessmentPlan?.mtimeMs ?? 0, animations?.mtimeMs ?? 0, ...planning.map((entry) => entry.mtimeMs));
    const reportFile = validation.find((entry) => entry.kind === "file" && entry.name === "svg_quality_report.json");
    let quickProfile = false;
  if (!planning.length && assessmentPlan) {
    try {
      const file = await api.fsRead(`${projectPath}/presentation-plan.json`);
      const plan = file.kind === "text" && file.content ? JSON.parse(file.content) : null;
      quickProfile = plan?.version === 1 && plan.profile === "quick" && Array.isArray(plan.pages) && plan.pages.length === sourceSvgs.length;
    } catch {}
  }
  let qualityIssue = null;
    let qualityFindings = [];
    if (sourceSvgs.length) {
      if (!narration) qualityIssue = "\u9010\u9875\u8BB2\u89E3\u8BCD\u5C1A\u672A\u4FDD\u5B58\u5230\u8BFE\u4EF6\u9879\u76EE";
      else if (planning.length !== 2 && !quickProfile) qualityIssue = "\u8BFE\u4EF6\u8BBE\u8BA1\u89C4\u8303\u5C1A\u672A\u5B8C\u6574\u4FDD\u5B58";
      else if (!reportFile || reportFile.mtimeMs < latestInputMtime) qualityIssue = "\u8BFE\u4EF6\u9875\u9762\u3001\u89C4\u8303\u6216\u8BB2\u89E3\u4FEE\u6539\u540E\u9700\u8981\u91CD\u65B0\u5B8C\u6210\u8D28\u91CF\u68C0\u67E5";
      else {
        try {
          const file = await api.fsRead(`${projectPath}/validation/svg_quality_report.json`);
          const report = file.kind === "text" && file.content ? JSON.parse(file.content) : null;
          if (report?.stage !== "final" || report.summary?.errors !== 0) qualityIssue = `\u8BFE\u4EF6\u8D28\u91CF\u68C0\u67E5\u672A\u901A\u8FC7\uFF08${report?.summary?.errors ?? "\u672A\u77E5"} \u9879\u9519\u8BEF\uFF09`;
          if (qualityIssue && report) qualityFindings = [
            ...(report.categories?.blocking?.issues ?? []).map((issue) => `${issue.file ?? "\u9879\u76EE"}: ${issue.message ?? "\u672A\u77E5\u9519\u8BEF"}`),
            ...Object.entries(report.project_issues ?? {}).flatMap(([area, issues]) => issues.filter((issue) => issue.severity === "error").map((issue) => `${area}: ${issue.message ?? "\u672A\u77E5\u9519\u8BEF"}`))
          ].slice(0, 12).map((issue) => issue.slice(0, 240));
        } catch {
          qualityIssue = "\u65E0\u6CD5\u8BFB\u53D6\u8BFE\u4EF6\u8D28\u91CF\u68C0\u67E5\u7ED3\u679C";
        }
      }
    }
    return {
      projectPath,
      hasSvg: [...svgOutput, ...svgFinal].some(
        (entry) => entry.kind === "file" && /\.svg$/i.test(entry.name)
      ),
      pptxPath: pptx ? `${projectPath}/exports/${pptx.name}` : null,
      previewUrl: url,
      needsPptxRegeneration: Boolean(pptx && latestInputMtime > pptx.mtimeMs),
      qualityIssue,
      qualityFindings
    };
  }
  function phaseLabel(isRunning, project, messageCount) {
    if (isRunning && project?.pptxPath) return "\u6B63\u5728\u91CD\u65B0\u751F\u6210 PPT";
    if (isRunning) return "\u6B63\u5728\u5904\u7406\u8BFE\u4EF6";
    if (project?.qualityIssue) return "\u9875\u9762\u5F85\u4FEE\u590D";
    if (project?.needsPptxRegeneration) return "\u9875\u9762\u5DF2\u4FEE\u6539";
    if (project?.pptxPath) return "\u8BFE\u4EF6\u5DF2\u751F\u6210";
    if (project?.hasSvg) return "\u7B49\u5F85\u751F\u6210 PPT";
    return messageCount > 0 ? "\u7B49\u5F85\u7EE7\u7EED" : "\u7B49\u5F85\u5F00\u59CB";
  }
  return { referencedProject, inspectProject, pptMasterRepairPrompt, phaseLabel };
}
export {
  createPptProjectInspector
};
