import "dotenv/config";
import embedding from "../config/embedding.js";
import { Pinecone } from "@pinecone-database/pinecone";
import { splittxt } from "./splitter.js";

export async function upsertChunksToPinecone() {
  const pc = new Pinecone({
    apiKey: process.env.pinecone,
  });

  const index = pc.Index({
    name: "test",
    host: "https://test-b7ohmft.svc.aped-4627-b74a.pinecone.io",
  });

  const embedding_model = await embedding();
  const chunk_data = await splittxt();

  const texts = chunk_data.map((chunk) => chunk.splitted_txt_data);

  const metadata = chunk_data.map((metadata) => metadata.metadata);

  const embeddings = await embedding_model.embedDocuments(texts);

  const vectors = chunk_data.map((chunk, index) => ({
    _id: `chunk${index}`,
    content: chunk.splitted_txt_data, // changed
    embedding: embeddings[index], // changed
    source: chunk.metadata.source, // changed: no metadata wrapper
    pageNumber: chunk.metadata.pageNumber,
    chunkIndex: chunk.metadata.chunkIndex,
  }));

  await index.namespace("__default__").documents.upsert({ documents: vectors }); // changed
}
upsertChunksToPinecone();
// the o/p of the loop of splitter.js
//   [
//   // PDF 1
//   { text: "Chunk 1", metadata: { source: "Northstar.pdf" } },
//   { text: "Chunk 2", metadata: { source: "Northstar.pdf" } },
//   { text: "Chunk 3", metadata: { source: "Northstar.pdf" } },

//   // PDF 2
//   { text: "Chunk 1", metadata: { source: "Last_Train.pdf" } },
//   { text: "Chunk 2", metadata: { source: "Last_Train.pdf" } },

//   // PDF 3
//   { text: "Chunk 1", metadata: { source: "V8_Engine.pdf" } }

// ];
