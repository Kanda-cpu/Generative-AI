import "dotenv/config";
import { Pinecone } from "@pinecone-database/pinecone";
import llmmodel from "../config/llm.js";
import embedding from "../config/embedding.js";
import inputs from "../config/inputs.js";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";

const retrival = async () => {
  // chat model
  const model = await llmmodel();
  //   embedding model
  const embedding_model = await embedding();

  //   pinecone
  const pc = new Pinecone({
    apiKey: process.env.pinecone,
  });

  const index = pc.index({
    name: "test",
    host: "https://test-b7ohmft.svc.aped-4627-b74a.pinecone.io",
  });
  const inputmethod = await inputs();

  while (true) {
    const userinput = (
      await inputmethod.question("\nAsk your question (or type exit): ")
    ).trim();

    if (userinput.toLowerCase() === "exit") break;
    if (!userinput) continue;

    try {
      const vector = await embedding_model.embedQuery(userinput);

      const result = await index.documents.search({
        topK: 3,
        scoreBy: [
          // 1. Keyword-based retrieval
          {
            type: "text",
            fields: ["content"],
            query: userinput,
          },
          // semantic retrival (dense)
          {
            type: "dense_vector",
            fields: ["embedding"],
            values: vector,
          },
        ],
        // combine both
        fusion: {
          type: "rrf",
          includeScores: true,
        },
        includeFields: ["content", "source", "pageNumber", "chunkIndex"],
      });

      const message = [
        new SystemMessage(
          `Answer the question using this context:\n${JSON.stringify(result)}`,
        ),
        new HumanMessage(userinput),
      ];

      const clanker_response = await model.stream(message);

      for await (const chunk of clanker_response) {
        process.stdout.write(chunk.content);
      }
      console.log();
    } catch (error) {
      console.error("Error:", error.message);
    }
  }

  inputmethod.close();
};
retrival();
