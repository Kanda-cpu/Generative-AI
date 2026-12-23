import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

// MCP Server creation
const server = new McpServer({
  name: "calander-server",
  version: "1.0.0",
});

const EVENTS = [];

server.registerTool(
  "createevent",
  {
    description: "Create an event",
    inputSchema: z.object({
      title: z.string().describe("Title of event"),
      start: z.string().describe("start time of event"),
      end: z.string().describe("End time of event"),
    }),
  },

  async ({ title, start, end }) => {
    const event = { title, start, end };
    EVENTS.push(event);

    return {
      content: [
        {
          type: "text",
          text: `Event created ${title} from ${start} to ${end}`,
        },
      ],
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
