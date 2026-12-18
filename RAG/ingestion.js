import "dotenv/config";
import { PDFParse } from "pdf-parse";
import fs from "fs/promises";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { CohereEmbeddings } from "@langchain/cohere";
import { Pinecone } from "@pinecone-database/pinecone";

const parser = new PDFParse({
  data: await fs.readFile("./story.pdf"),
});

// Extracting the text data from the PDF file.
// parser.getText() returns a Promise that resolves to an object
// containing properties such as 'pages' and 'text'.
// await resolves the Promise, and .text accesses the
// 'text' property of the returned object.

const text = (await parser.getText({ pageJoiner: "" })).text;

// recursive text splitter
const textsplitter = new RecursiveCharacterTextSplitter({
  chunkSize: 500,
  chunkOverlap: 100,
});

const chunk = await textsplitter.splitText(text);

// Initialize Embedding [embedding model]

const embedding = new CohereEmbeddings({
  model: "embed-v5.0-fast",
  apiKey: process.env.cohere_api,
});

// chunks converted to vectors
//embedDocuments() -> accepts an array of strings (string[])
const vectors = await embedding.embedDocuments(chunk);

// initialize pinecone
const pc = new Pinecone({
  apiKey: process.env.pinecone,
});

const index = pc.Index({
  name: "hitler",
  host: "https://hitler-b7ohmft.svc.aped-4627-b74a.pinecone.io",
});

await index.documents.upsert({
  documents: vectors.map((vector, index) => {
    return {
      _id: `chunk${index}`,
      embedding: vector,
      content: chunk[index],
    };
  }),
});

// console.log("Upsert completed:", index);

// const stats = await index.describeIndexStats();

// console.log("Index statistics:", stats);
