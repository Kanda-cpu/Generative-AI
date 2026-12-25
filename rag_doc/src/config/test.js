import embedding from "./embedding.js";
import model from "./llm.js";

const response = await model.invoke("What is up fam");

console.log("----------llm response----------");
console.log(response.content);

// Cohere Test
const vector = await embedding.embedQuery("What is RAG");

console.log("vector response");
console.log("Vector type:", Array.isArray(vector));
console.log("Vector dimensions:", vector.length);
console.log("First 5 values:", vector);
