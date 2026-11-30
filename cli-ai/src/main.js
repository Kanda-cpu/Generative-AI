import { getSettingFiles } from "./utils/file.utils.js";
import rl from "./utils/readline.js";

async function main() {
  const setting = await getSettingFiles();

  if (!setting.apikey) {
    const apikey = rl.question("Please enter your api key");
  }
}

export default main;
