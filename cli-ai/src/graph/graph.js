import { StateGraph, START, END } from "@langchain/langgraph";
import * as z from "zod";
import { LLM_Node } from "./node.js";
import rl from "../utils/readline.js";
import { HumanMessage } from "langchain";

const stateformat = z.object({
  messahes: z.array(z.any()),
});

const graph = new StateGraph(stateformat)
  .addNode("LLM_Node", LLM_Node)
  .addEdge(START, "LLM_Node")
  .addEdge("LLM_Node", END)
  .compile();

export default async function initgraph() {
  while (true) {
    const userinput = await rl.question("[user] : ");

    const response = await graph.invoke({
      messages: [new HumanMessage(userinput)],
    });
  }

  console.log("[AI] : ", response);
}
