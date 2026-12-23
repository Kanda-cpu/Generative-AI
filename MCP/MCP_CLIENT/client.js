import "dotenv/config";
import { MCPAdapter } from "@langchain/mcp-adapters";
import { createAgent } from "langchain";
import { ChatGroq } from "@langchain/groq";

const adaptor = new MCPAdapter({
  servers: {
    calander: {
      command: "node",
      args: ["../MCP_SERVER/server.js"],
    },
  },
});

const tool = await adaptor.listTools();

// console.log("Available tools -> ", tool);

const agent = createAgent({
  model: new ChatGroq({
    model: "openai/gpt-oss-120b",
    apiKey: process.env.groq_api,
  }),
  tools: [...tool],
});

console.log("Agent initialized successfully");
