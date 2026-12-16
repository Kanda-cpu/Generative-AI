import { ChatGroq } from "@langchain/groq";
import { getapikey } from "../../utils/file.utils.js";
import { upsertfiles, readfiles, listallfiles } from "../tools/files.tools.js";
import * as filetools from "../tools/files.tools.js";
import rl from "../../utils/readline.js";
import { ToolMessage } from "langchain";

export async function LLM_Node(state) {
  const { apikey } = await getapikey();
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

  // console.log("1-> clanker response ", clanker_response);

  return {
    messages: [...state.messages, clanker_response],
  };
}

// handles the tool calls from ai/llm
export async function toolnode(state) {
  const lastMessage = state.messages[state.messages.length - 1];

  const toolcalls = lastMessage.tool_calls;

  // const toolresult = await Promise.all(
  //   toolcalls.map(async (toolcall) => {
  //     return await filetools[toolcall.name].invoke(toolcall);
  //   }),
  // );

  const toolresult = [];

  for (const toolcall of toolcalls) {
    switch (toolcall.name) {
      case "upsertfiles": {
        process.stdout.write(`[Tool] : Creating/updating files\n\n`);

        const userinput = await rl.question(
          "Do you want to continue (YES/NO)? ",
        );

        if (userinput.toLowerCase() !== "yes") {
          toolresult.push(
            new ToolMessage({
              content: "User aborted the file action",
              tool_call_id: toolcall.id,
            }),
          );

          break;
        }

        const result = await filetools.upsertfiles.invoke(toolcall.args);

        toolresult.push(
          new ToolMessage({
            content: JSON.stringify(result),
            tool_call_id: toolcall.id,
          }),
        );

        break;
      }

      case "readfiles": {
        process.stdout.write(
          `[TOOL] : Reading Files ${JSON.stringify(toolcall.args.files.map((f) => f.path))} \n\n`,
        );

        const result = await filetools.readfiles.invoke(toolcall.args);

        toolresult.push(
          new ToolMessage({
            content: JSON.stringify(result),
            tool_call_id: toolcall.id,
          }),
        );
        break;
      }

      case "listallfiles": {
        process.stdout.write(
          `[TOOL] : Listing files in ${toolcall.args.folder}\n\n`,
        );

        const result = await filetools.listallfiles.invoke(toolcall.args);

        toolresult.push(
          new ToolMessage({
            content: result, // already a string
            tool_call_id: toolcall.id,
          }),
        );
        break;
      }

      default: {
        toolresult.push(
          new ToolMessage({
            content: `Unknown tool: ${toolcall.name}`,
            tool_call_id: toolcall.id,
          }),
        );
      }
    }
  }

  return {
    messages: [...state.messages, ...toolresult],
  };
}
