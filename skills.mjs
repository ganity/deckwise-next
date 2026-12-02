import { readFile } from "node:fs/promises";
import { defineExtension, defineTool, section } from "@earendil-works/pi-durable";

export async function createSkillExtension() {
  const source = new URL("./fixtures/skills/scene-courseware/SKILL.md", import.meta.url);
  const body = await readFile(source, "utf8");
  if (Buffer.byteLength(body) > 64 * 1024) throw new Error("Skill exceeds prototype limit");
  const description = /^description:\s*(.+)$/m.exec(body)?.[1];
  if (!description || !/^name: scene-courseware$/m.test(body)) throw new Error("Invalid copied skill metadata");
  return defineExtension({
    name: "deckwise-skills",
    sections: [section("available-skills", () => `Available skill: scene-courseware — ${description}\nCall Skill with its id to read the instructions when relevant.`)],
    tools: [defineTool({
      name: "Skill", description: "Load a trusted copied DeckWise skill by its catalog ID.",
      parameters: { type: "object", properties: { id: { type: "string", enum: ["scene-courseware"] } }, required: ["id"], additionalProperties: false }, replay: "safe",
      async execute(args) {
        if (!args || typeof args !== "object" || !("id" in args) || args.id !== "scene-courseware" || Object.keys(args).length !== 1) throw new Error("Unknown skill ID");
        return { output: [{ type: "text", text: body }] };
      },
    })],
  });
}
