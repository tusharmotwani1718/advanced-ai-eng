import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const execFileAsync = promisify(execFile);

type InstructionFileOutput = {
  path: string;
  content: string;
};

// this function loads all the files with the given fileName in the startDir and its subdirectories in the location order: root directory, subdirectories.
// used to load instructions in the system prompt context as procedural memory
export async function loadInstructionFiles(
  fileName: string,
  startDir = "/home/tushar/data/Coding/advanced-ai-eng/02_agent_memory/instructions/api",
): Promise<InstructionFileOutput[]> {
  const filePaths: string[] = [];
  let currentDir = path.resolve(startDir);

  console.log("current dir...", currentDir);
  console.log("start dir...", startDir);

  while (true) {
    const filePath = path.join(currentDir, fileName);

    try {
      const stat = await fs.stat(filePath);

      if (stat.isFile()) {
        filePaths.push(filePath);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    const parentDir = path.dirname(currentDir);

    console.log("parent dir...", parentDir);

    if (parentDir == currentDir) {
      break;
    }

    currentDir = parentDir;
  }

  console.log("filePaths...");
  console.log(filePaths);

  return Promise.all(
    filePaths.reverse().map(async (filePath) => {
      return {
        path: filePath,
        content: await fs.readFile(filePath, "utf-8"),
      };
    }),
  );
}




interface GrepToolInput {
  pattern: string;
  path?: string;          // file or directory, default "."
  glob?: string;          // e.g. "*.md", "src/**/*.ts"
  ignoreCase?: boolean;
  fixedStrings?: boolean; // treat pattern as literal text, not regex
  context?: number;       // lines before/after each match (0-5)
  maxResults?: number;    // cap on output lines (default 50)
}

async function resolveInsideFileTool(p: string, roots: string[]): Promise<string> {
  const full = await fs.realpath(path.resolve(p)); // resolves symlinks too
  const ok = roots.some((r) => full === r || full.startsWith(r + path.sep));
  if (!ok) throw new Error(`path is outside the allowed directories: ${p}`);
  return full;
}

export const grepTool = {
  name: "grep",
  readOnly: true,
  description:
    "Search file contents with a regex (ripgrep). Returns file:line:text matches. " +
    "Use it to locate things before reading files. Narrow with `path` or `glob` if results are truncated. " +
    "Set fixedStrings=true to search for literal text.",
  input_schema: {
    type: "object",
    properties: {
      pattern: { type: "string" },
      path: { type: "string" },
      glob: { type: "string" },
      ignoreCase: { type: "boolean" },
      fixedStrings: { type: "boolean" },
      context: { type: "integer", minimum: 0, maximum: 5 },
      maxResults: { type: "integer", minimum: 1, maximum: 200 },
    },
    required: ["pattern"],
  },

  async run(input: GrepToolInput, allowedRoots: string[]): Promise<string> {
    const target = await resolveInsideFileTool(input.path ?? ".", allowedRoots);
    const maxResults = input.maxResults ?? 50;

    const args = [
      "--line-number",
      "--with-filename",
      "--no-heading",
      "--color=never",
      "--max-columns=300",        // don't dump giant minified lines
      "--max-columns-preview",
      "--max-count=20",           // per-file cap, so one file can't dominate
    ];
    if (input.ignoreCase) args.push("-i");
    if (input.fixedStrings) args.push("-F");
    if (input.context) args.push("-C", String(Math.min(input.context, 5)));
    if (input.glob) args.push("--glob", input.glob);
    args.push("--", input.pattern, target);

    try {
      const { stdout } = await execFileAsync("rg", args, {
        timeout: 10_000,
        maxBuffer: 5 * 1024 * 1024,
      });
      const lines = stdout.split("\n").filter(Boolean);
      if (lines.length <= maxResults) return lines.join("\n");
      return (
        lines.slice(0, maxResults).join("\n") +
        `\n[truncated: showing ${maxResults} of ${lines.length} lines. ` +
        `Narrow with path, glob, or a more specific pattern.]`
      );
    } catch (e: any) {
      if (e.code === 1) return "No matches found.";            // rg: no matches
      if (e.code === "ENOENT") return "Error: ripgrep (rg) is not installed.";
      if (e.code === 2) return `Error: ${String(e.stderr).trim() || "invalid pattern"}`; // bad regex etc.
      throw e;
    }
  },
};