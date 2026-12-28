import "dotenv/config";
import { ChatCohere, CohereEmbeddings } from "@langchain/cohere";
import { Pinecone } from "@pinecone-database/pinecone";
import { HumanMessage, ToolMessage, AIMessage } from "langchain";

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

const userinput = "how was the arav's first job experience";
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
  topK: 3,
  scoreBy: [
    {
      type: "dense_vector",
      fields: ["embedding"],
      values: vector,
    },
  ],
  includeFields: ["content"],
});

// passing the rag result to the user
const message = [];

message.push(new HumanMessage(userinput));

message.push(
  new ToolMessage({
    content: JSON.stringify(result),
  }),
);

const clanker_response = await model.stream(message);

for await (const chunk of clanker_response) {
  process.stdout.write(chunk.content);
}
