import { ChatGroq } from "@langchain/groq";
import { getapikey } from "../../utils/file.utils.js";
import { AIMessage } from "langchain";
import { upserttool } from "../tools/files.tools.js";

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

  const modelwithtool = model.bindTools([upserttool]);

  const stream = await modelwithtool.stream(state.messages);

  process.stdout.write("[AI] : ");

  let clanker_response = "";
  for await (const chunk of stream) {
    process.stdout.write(chunk.text);
    console.log("This is the chunk response-> ", chunk);

    clanker_response += chunk.text;
  }

  process.stdout.write("\n\n");

  return {
    messages: [...state.messages, new AIMessage(clanker_response)],
  };
}
