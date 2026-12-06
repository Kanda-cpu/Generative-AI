import "dotenv/config";
import { ChatGroq } from "@langchain/groq";

import rl from "readline/promises";

// tool      -> Defines custom tools that the AI can execute.
// createAgent -> Creates an agent that can use an LLM and tools.
// context   -> Imported but currently unused.
import { tool, createAgent, context } from "langchain";
import * as z from "zod";

const readline = rl.createInterface({
  output: process.stdout,
  input: process.stdin,
});

const model = new ChatGroq({
  model: "openai/gpt-oss-120b",
  apiKey: process.env.groq_api_key,
});

// ============================================================
// 4. APPLICATION STATE / MEMORY
// ============================================================

// Stores all events created during this program's execution.
// This is application data, not conversation history.
const events = [];

// Stores the conversation between the user and AI.
//
// Both user messages and assistant responses are stored here.
// This allows us to send previous messages to the model.
const memory = [];

// ============================================================
// 5. CREATING THE CREATE EVENT TOOL
// ============================================================

const CreateEvent = tool(
  // TOOL EXECUTION FUNCTION
  // This function executes when the agent decides to call CreateEvent.
  //
  // The agent provides an object containing:
  // date, title, description.
  async function ({ date, title, description }) {
    // Displays the event information in the terminal.
    console.log("Event Created -> ", {
      date,
      title,
      description,
    });

    // Stores the event inside our application state.
    events.push({
      date,
      title,
      description,
    });

    // Returns control/result to the agent.
    // Currently returns undefined because no value is explicitly returned.
    return;
  },

  // TOOL CONFIGURATION
  {
    name: "CreateEvent",

    // Helps the LLM understand WHEN and WHY it should use this tool.
    description: "Create event with date,title,description",

    // Defines the expected input structure.
    // Zod validates the arguments before tool execution.
    schema: z.object({
      date: z.string(),
      title: z.string(),
      description: z.string(),
    }),
  },
);

// ============================================================
// 6. CREATING THE GET EVENT TOOL
// ============================================================

const getEvent = tool(
  // TOOL EXECUTION FUNCTION
  // Called when the agent decides that it needs to retrieve events.
  async function ({}) {
    // Returns all currently stored events to the agent.
    return events;
  },

  // TOOL CONFIGURATION
  {
    name: "getEvent",

    // Describes the purpose of this tool to the LLM.
    description: "Retrive all the events",

    // Empty object means this tool requires no arguments.
    schema: z.object({}),
  },
);

// ============================================================
// 7. CREATING THE AI AGENT
// ============================================================

const agent = createAgent({
  // The LLM that will power the agent's reasoning and responses.
  model,

  // Tools that the agent is allowed to execute.
  tools: [CreateEvent, getEvent],
});

// ============================================================
// 8. MAIN APPLICATION LOOP
// ============================================================

// An infinite loop keeps the chatbot running until the user types exit.
//
// This allows multiple interactions without restarting Node.js.
while (true) {
  // Asynchronously waits for user input.
  //
  // Execution pauses here until the user presses Enter.
  const userinput = await readline.question("Enter your input : ");

  // Checks whether the user wants to terminate the application.
  if (userinput.trim().toLowerCase() === "exit") {
    break;
  }

  // ==========================================================
  // 9. STORING THE USER MESSAGE
  // ==========================================================

  // Adds the current user message to conversation history.
  //
  // We store messages BEFORE calling the agent so that the
  // current input is included in the conversation context.
  memory.push({
    role: "user",
    content: userinput,
  });

  // ==========================================================
  // 10. INVOKING THE AGENT WITH STREAMING
  // ==========================================================

  const stream = await agent.stream(
    // Passes the entire conversation history to the agent.
    //
    // This includes:
    // - Previous user messages.
    // - Previous assistant responses.
    // - Current user message.
    //
    // This is what provides conversational context.
    {
      messages: memory,
    },

    // streamMode: "messages" means we receive model message
    // chunks as they are generated.
    { streamMode: "messages" },
  );

  // Temporary variable used to accumulate the AI response.
  //
  // Streaming displays chunks immediately, but we also need
  // the complete response to store it in conversation memory.
  let clanker_response = "";

  // ==========================================================
  // 11. READING THE STREAM
  // ==========================================================

  // A stream is an asynchronous iterable.
  //
  // for await...of waits for each chunk as it becomes available.
  //
  // In messages streaming mode, LangChain yields tuples:
  // [messageChunk, metadata]
  //
  // We only need the first element here.
  for await (const [chunk] of stream) {
    // Accumulates the content of each incoming chunk.
    clanker_response += chunk.content;

    // Immediately displays the incoming content in the terminal.
    //
    // This creates the effect of the AI typing its response.
    process.stdout.write(chunk.content);
  }

  // ==========================================================
  // 12. STORING THE AI RESPONSE
  // ==========================================================

  // Once streaming finishes, save the complete assistant response.
  //
  // This is essential because the next agent invocation needs
  // both user and assistant messages to understand the conversation.
  memory.push({
    role: "assistant",
    content: clanker_response,
  });

  // Adds spacing between consecutive conversations.
  process.stdout.write("\n\n");
}

// ============================================================
// 13. CLEANUP
// ============================================================

// Closes the readline interface after the loop terminates.
// This releases the terminal input resources.
readline.close();
