import { tool } from "langchain";
import * as z from "zod";
import fs from "fs/promises";

// creates and updates multiple files and create if not exist
export const upserttool = tool(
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
