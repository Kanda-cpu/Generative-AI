import "dotenv/config";
import { ChatGroq } from "@langchain/groq";
import rl from "readline/promises";
import * as z from "zod";
import { StateGraph, START, END } from "@langchain/langgraph";
import { tool, createAgent } from "langchain";

const readline = rl.createInterface({
  input: process.stdin,
  output: process.stdout,
});


const model = new ChatGroq({
  model: "openai/gpt-oss-120b",
  apiKey: process.env.groq_api_key,
});

// ─────────────────────────────────────────────────────────────
// NODE
// ─────────────────────────────────────────────────────────────

// WHAT IS A NODE? 
//
// A node is just a normal JavaScript function. Nothing magical.
// Think of the graph as a small factory line, and each node as ONE worker:
//
//   1. The worker is handed a NOTEBOOK        -> this is `state`
//   2. The worker does ONE job                -> here: write a reply
//   3. The worker hands back what they wrote  -> the `return` value
//
// The "notebook" (state) is the only thing workers share. Worker A never
// talks to worker B directly; A writes in the notebook, and the notebook
// is passed on to B.
//
// Note: you only return what CHANGED, not the whole notebook. LangGraph
// takes your returned object and merges it into the notebook for you.
//
// START and END are not workers, just the "door in" and "door out" of the
// factory. LangGraph creates them for us, so we write no function for them.
async function LLMNode(state) {
  // Print the state this node receives, to watch data flow through the graph.
  console.log("LLM Node -> ", state);

  // The `messages` key has no reducer, so the returned value REPLACES the
  // old one. That is why we copy the old messages with `...state.messages`
  // and then add the new assistant message at the end.
  // (Currently a hard-coded reply; later this will be `await model.invoke(...)`.)
  return {
    messages: [
      ...state.messages,
      {
        role: "assistant",
        content: "hey this is ur assistant",
      },
    ],
  };
}

// ─────────────────────────────────────────────────────────────
// GRAPH DEFINITION
// ─────────────────────────────────────────────────────────────

// StateGraph is the BUILDER for the workflow. It takes a schema that
// declares what the shared state looks like. Here the state is an object
// with one property, `messages`, which is an array of the conversation's
// messages (user + assistant).
//
// Why an array? A conversation is an ordered sequence, and order matters.
//
// Each key of the schema (here just `messages`) becomes a "channel": a
// slot in the state that nodes can read and update.
const graph = new StateGraph(
  z.object({
    // Strict alternative: every message must be { role, content } strings.
    // It breaks once LangChain message classes (AIMessage, etc.) are used.
    // messages: z.array(
    //   z.object({
    //     role: z.string(),
    //     content: z.string(),
    //   }),
    // ),

    // Loose version: an array of anything. Flexible, but no validation.
    messages: z.array(z.any()),
  }),
)

  // .addNode(name, function) registers a node in the graph.
  // The name is a unique string label. The SAME string must be used
  // when connecting the node with edges ("LLMNODE" below).
  .addNode("LLMNODE", LLMNode)

  // .addEdge(from, to) draws a fixed, one-way arrow: "when `from`
  // finishes, run `to`". The ORDER of the two arguments decides the
  // direction of the flow.
  //
  // Our flow is:  START -> LLMNODE -> END
  .addEdge(START, "LLMNODE")
  .addEdge("LLMNODE", END)

  // .compile() validates the blueprint (names match, entry point exists,
  // no dangling nodes) and returns a RUNNABLE graph. Until compiled, the
  // StateGraph can't be executed.
  //
  // Every method above returns the builder, which is why they can be
  // chained into one expression.
  .compile();

// ─────────────────────────────────────────────────────────────
// RUNNING THE GRAPH
// ─────────────────────────────────────────────────────────────

// .invoke(initialState) runs the graph once:
//   1. starts with the given state,
//   2. follows the edges from START, running each node in turn,
//   3. stops at END and returns the FINAL state.
// It is async, so we `await` it (top-level await requires ES modules,
// i.e. "type": "module" in package.json).
const graphresult = await graph.invoke({
  messages: [
    {
      role: "user",
      content: "Hey , whats up",
    },
  ],
});

// The final state: the user message followed by the assistant message.
console.log("Graph result ", graphresult);
