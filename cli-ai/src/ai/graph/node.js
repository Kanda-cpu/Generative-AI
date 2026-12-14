import { ChatGroq } from "@langchain/groq";
import { getapikey } from "../../utils/file.utils.js";
import { upsertfiles, readfiles, listallfiles } from "../tools/files.tools.js";
import * as filetools from "../tools/files.tools.js";
const { apikey } = await getapikey();

export async function LLM_Node(state) {
  const model = new ChatGroq({
    model: "openai/gpt-oss-120b",
    apiKey: apikey,
    // apiKey: (await getapikey()).apikey,

    //     1. getapikey() → Calls the function.
    // 2. await → Waits for the Promise to resolve.
    // 3. ( ... ) → Groups the awaited result.
    // 4. .apikey → Accesses the apikey property of the returned object.
  });

  const modelwithtool = model.bindTools([upsertfiles, readfiles, listallfiles]);

  const stream = await modelwithtool.stream(state.messages);

  process.stdout.write("[AI] : ");

  let clanker_response = null;
  for await (const chunk of stream) {
    process.stdout.write(chunk.text);
    if (!clanker_response) clanker_response = chunk;
    else clanker_response = clanker_response.concat(chunk);
  }

  process.stdout.write("\n\n");

  return {
    messages: [...state.messages, clanker_response],
  };
}

// handles the tool calls from ai/LLM
export async function toolnode(state) {
  const messages = state.messages;
  const lastmessages = state.messages[state.messages.length - 1];
  const toolcalls = lastmessages.tool_calls ?? [];

  const toolresult = await Promise.all(
    toolcalls.map(async (toolcall) => {
      return await filetools[toolcall.name].invoke(toolcall);
    }),
  );

  return {
    messages: [...state.messages, ...toolresult],
  };
}
