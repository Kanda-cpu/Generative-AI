import fs from "fs/promises";
import { HOME_DIR, CONFIG_DIR } from "./constant.js";
import path from "path";
import axios from "axios";
import { error } from "console";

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

    return JSON.parse(content);
  } catch (error) {
    await fs.writeFile(settingFilePath, JSON.stringify({}));
    return {};
  }
}

// save api key to settings file
export async function saveapikey(apikey) {
  const settingFilesPath = path.join(CONFIG_DIR, "settings.json");

  const settingContent = await getSettingFile();

  await fs.writeFile(
    settingFilesPath,
    JSON.stringify({
      ...settingContent,
      apikey,
    }),
  );
}

// get api key
export async function getapikey() {
  const settings = await getSettingFile();
  const apikey = settings.apikey || null;

  if (!apikey) {
    return {
      error: "API key not found in setting file ",
    };
  }

  try {
    const response = await axios.get("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${apikey}` },
    });

    return {
      apikey,
    };
  } catch (error) {
    return {
      error: "Invalid api key",
    };
  }
}
