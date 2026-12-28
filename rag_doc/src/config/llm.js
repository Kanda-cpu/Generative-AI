import { ChatGroq } from "@langchain/groq";
import "dotenv/config";

const llmmodel = async () => {
  if (!process.env.groq_api) {
    throw new Error("Invalid or missing groq api key");
  }

  const model = new ChatGroq({
    model: "openai/gpt-oss-120b",
    apiKey: process.env.groq_api,
    temperature: 0,
  });
  return model;
};

export default llmmodel;
