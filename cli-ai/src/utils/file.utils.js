import fs from "fs/promises";
import { HOME_DIR, CONFIG_DIR } from "./constant.js";
import path from "path";
import { json } from "zod";

// this will return the content of the settings files  (if it dosent exist then creates one )
export async function getSettingFile() {
  try {
    await fs.access(CONFIG_DIR);
  } catch (error) {
    await fs.mkdir(CONFIG_DIR, { recursive: true });
  }

  const settingFilePath = path.join(CONFIG_DIR, "settings.json");

  try {

    await fs.access(settingFilePath);
    const content = await fs.readFile(settingFilePath, "utf-8");
    return json.parse(content);

  } catch (error) {

    await fs.writeFile(settingFilePath, JSON.stringify({}));
    return {};
    
  }
}

// save api key to settings file

export async function saveapikey(apikey) {
  const settingFilesPath = path.join(CONFIG_DIR, "settings.json");

  const settingContent = getSettingFile();

  await fs.writeFile(
    settingFilesPath,
    JSON.stringify({
      ...settingContent,
      apikey,
    }),
  );
}
