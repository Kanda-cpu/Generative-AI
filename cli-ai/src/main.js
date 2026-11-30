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
    console.error(response.error);
    return;
  }

  const userapikey = response.apikey;

  console.log("Your api key -> ", userapikey);

  rl.close();
}

export default main;
