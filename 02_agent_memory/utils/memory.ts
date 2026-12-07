import fs from "node:fs/promises";
import path from "node:path";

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
