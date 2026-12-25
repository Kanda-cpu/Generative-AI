import "dotenv/config";
import { CohereEmbeddings } from "@langchain/cohere";

if (!process.env.cohere_api) {
  throw new Error("Invalid or missing Cohere api");
}

const embedding = new CohereEmbeddings({
  model: "embed-v4.0",
  apiKey: process.env.cohere_api,
});

export default embedding;
