import "dotenv/config";
import { ChatCohere, CohereEmbeddings } from "@langchain/cohere";
import { Pinecone } from "@pinecone-database/pinecone";

// initialize chat model
const model = new ChatCohere({
  model: "command-a-03-2025",
  apiKey: process.env.cohere_api,
});

// initialize coher embedding model
const emdedding = new CohereEmbeddings({
  apiKey: process.env.cohere_api,
  model: "embed-v5.0-fast",
});

const userinput = "how was arav's first job";
// converts questuion into vector
const vector = await emdedding.embedQuery(userinput);

// initialize pinecone
const pc = new Pinecone({
  apiKey: process.env.pinecone,
});

const index = pc.Index({
  name: "hitler",
  host: "https://hitler-b7ohmft.svc.aped-4627-b74a.pinecone.io",
});

// search documents
const result = await index.documents.search({
  topK: 5,
  scoreBy: [
    {
      type: "dense_vector",
      fields: ["embedding"],
      values: vector,
    },
  ],
  includeFields: ["content"],
});

console.log(result);
