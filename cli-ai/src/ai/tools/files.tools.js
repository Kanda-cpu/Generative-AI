import { tool } from "langchain";
import * as z from "zod";
import fs from "fs/promises";

// creates and updates multiple files and create if not exist
export const upsertfiles = tool(
  async function ({ files }) {
    await Promise.all(
      files.map(async (file) => {
        return await fs.writeFile(file.path, file.content);
      }),
    );
    return "File create successfully";
  },
  {
    name: "upsertfiles",
    description:
      "create/update multiple files at once (create if file dosent exist) ",
    schema: z.object({
      files: z.array(
        z.object({
          path: z
            .string()
            .describe("absolute path of the file to be created/updated"),
          content: z
            .string()
            .describe("absolute path of the file to be created/updated"),
        }),
      ),
    }),
  },
);

// read the files content
export const readfiles = tool(
  async function ({ files }) {
    const result = await Promise.all(
      files.map(async (file) => {
        const filecontent = await fs.readFile(file.path, "utf-8");
        return {
          path: file.path,
          content: filecontent,
        };
      }),
    );

    return JSON.stringify(result);
  },
  {
    name: "readfiles",
    description: "Read the content of multiple files at once",
    schema: z.object({
      files: z.array(
        z.object({
          path: z.string().describe("absolute path of the file to be read"),
        }),
      ),
    }),
  },
);

// list all the file and the folder in the current folder recursively (ignores the node_modules )

export const listallfiles = tool(
  async function ({ folder }) {
    const result = [];

    async function traverse(currentfolder) {
      const entries = await fs.readdir(currentfolder, { withFileTypes: true });

      for (const entry of entries) {
        const fullpath = `${currentfolder}/${entry.name}`;

        if (entry.isDirectory()) {
          if (entry.name === "node_modules") {
            continue;
          }

          // Recursively traverse subdirectories
          await traverse(fullpath);
        } else {
          result.push(fullpath);
        }
      }
    }

    await traverse(folder);

    return JSON.stringify(result);
  },
  {
    name: "listallfiles",
    description:
      "List all folders and files recursively, ignoring node_modules.",

    schema: z.object({
      folder: z.string().describe("Absolute path of the folder to list"),
    }),
  },
);
