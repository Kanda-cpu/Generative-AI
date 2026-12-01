import initgraph from "./graph/graph.js";
import { getSettingFile, saveapikey, getapikey } from "./utils/file.utils.js";
import rl from "./utils/readline.js";

async function main() {
  const setting = await getSettingFile();

  if (!setting.apikey) {
    const apikey = await rl.question("Please enter your api key : ");
    await saveapikey(apikey);
  }

  const response = await getapikey();

  if (response.error) {
    console.log("Invalid or Expired api key");

    const apikey = await rl.question("Please enter your api key : ");
    await saveapikey(apikey);
    return main();
  }

  const userapikey = response.apikey;

  console.log("Your api key -> ", userapikey);
  await initgraph();

  rl.close();
}

export default main;
