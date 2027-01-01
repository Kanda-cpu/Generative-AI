# Document RAG System --- Complete Implementation Guide

## 1. Project overview

This project implements a document-based Retrieval-Augmented Generation
(RAG) pipeline in Node.js.

It takes text from multiple PDF files, divides that text into smaller
chunks, converts each chunk into an embedding vector, and stores the
chunk text and vector in Pinecone. When a user asks a question, the
application embeds the question, searches Pinecone for the most relevant
chunks, and sends those chunks to a Groq-hosted chat model as context.
The model then streams an answer to the terminal.

The implementation has two major workflows:

1.  **Ingestion / indexing** --- prepare PDF content and store
    searchable representations in Pinecone.
2.  **Retrieval / generation** --- find relevant stored content for a
    question and use it to generate an answer.

The project uses:

-   `pdf-parse` to extract text from PDF files.
-   Node.js `fs/promises` to read PDF files.
-   `@langchain/textsplitters` for recursive text chunking.
-   `@langchain/cohere` for embeddings using `embed-v4.0`.
-   `@pinecone-database/pinecone` as the vector database.
-   `@langchain/groq` for the chat model.
-   `@langchain/core/messages` for structured system and human messages.
-   Node.js `readline/promises` for terminal input.
-   `dotenv/config` to load environment variables.

------------------------------------------------------------------------

## 2. High-level architecture

``` text
                         INGESTION PIPELINE

 PDF files in ./docs
         |
         v
      loader.js
  Read PDF bytes and extract
  text page by page
         |
         v
     splitter.js
  Split each page into chunks
  (500 chunk size, 100 overlap)
         |
         v
     indexer.js
  Extract chunk text
         |
         v
  Cohere embedding model
  embedDocuments(texts)
         |
         v
  Build Pinecone documents
  _id + content + embedding + metadata
         |
         v
      Pinecone
  Store searchable documents


                       QUERY / RAG PIPELINE

 User asks a question in terminal
         |
         v
     retrival.js
         |
         v
  Cohere embedding model
  embedQuery(user question)
         |
         v
      Pinecone
  Run text + dense-vector search
  Fuse ranked results with RRF
  Return top 3 fused matches
         |
         v
  Build messages:
  SystemMessage = retrieved context
  HumanMessage  = user question
         |
         v
      Groq Chat Model
  openai/gpt-oss-120b
         |
         v
    Stream response
         |
         v
  Print chunks in terminal
```

The ingestion pipeline prepares the knowledge base. The retrieval
pipeline uses that knowledge base at question time. They are separate
operations: the PDFs are not re-parsed and re-embedded for every
question.

------------------------------------------------------------------------

## 3. The core concepts

### 3.1 What is RAG?

A language model has general knowledge from its training, but it does
not automatically know the contents of your private PDFs. RAG provides
relevant external information at request time.

A typical RAG request follows this sequence:

1.  Convert the user's question into an embedding.
2.  Search a vector database for content vectors that are semantically
    similar.
3.  Retrieve the matching text.
4.  put that text into the model's prompt as context.
5.  Ask the model to answer the user's question using that context.

RAG does not normally retrain or fine-tune the model. It retrieves
information and supplies it in the current request.

In this implementation, Pinecone is the retrieval store, Cohere creates
vectors, and the Groq chat model generates the final response.

### 3.2 What is an embedding?

An embedding is a numerical representation of text. An embedding model
maps text into a vector containing many numeric dimensions.

The purpose is to represent semantic meaning in a form that can be
compared mathematically. Texts with related meanings can have vectors
that are close under the similarity measure used by the vector search
system, even when they do not share exactly the same words.

This project uses Cohere's `embed-v4.0` model.

There are two embedding operations in the code:

-   `embedDocuments(texts)` creates vectors for the document chunks
    during indexing.
-   `embedQuery(userinput)` creates a vector for the user's question
    during retrieval.

Both sides must use a compatible embedding model and vector
representation. If the model or vector dimensions are incompatible with
the Pinecone index, vector search cannot work correctly.

### 3.3 Why chunk documents?

Embedding an entire long PDF as one vector is usually a poor retrieval
unit. A PDF can discuss many unrelated topics. One vector for the whole
file can blur those topics together, and returning the whole file would
also consume a large amount of prompt context.

Chunking divides extracted text into smaller passages. The retriever can
then return only the passages relevant to a question.

This project uses:

``` js
new RecursiveCharacterTextSplitter({
  chunkSize: 500,
  chunkOverlap: 100,
});
```

`chunkSize` is the target maximum size used by the splitter, measured in
characters by this configuration. `chunkOverlap` preserves some text
from the end of one chunk at the beginning of the next chunk.

Overlap helps preserve context when a useful sentence or idea crosses a
chunk boundary. Without overlap, a boundary could separate a definition
from its explanation.

The trade-off is that overlap creates repeated text across chunks. More
overlap can improve continuity, but it also increases the number of
chunks, embedding work, and stored data.

The recursive splitter attempts to split at sensible separators before
falling back to smaller boundaries. It is not the same as splitting
blindly every 500 characters.

### 3.4 What is a vector database?

A vector database stores vectors and provides similarity-oriented search
over them. This project uses Pinecone.

For each chunk, the indexer stores:

-   `_id`: the document identifier supplied to Pinecone.
-   `content`: the actual chunk text.
-   `embedding`: the vector generated by Cohere.
-   `source`: the PDF path from which the chunk came.
-   `pageNumber`: the original PDF page number.
-   `chunkIndex`: the chunk's position within that page.

The vector is used for semantic search. The text and metadata are
returned so the application can use the retrieved passage as model
context and identify where it originated.

### 3.5 Dense-vector retrieval

Dense retrieval searches by semantic similarity. The query text is first
converted into a dense embedding vector, and Pinecone compares it with the
vectors stored in each chunk's `embedding` field.

In this project, the query vector is generated with:

```js
const vector = await embedding_model.embedQuery(userinput);
```

The vector is then used in one of the two search strategies in the hybrid
request:

```js
{
  type: "dense_vector",
  fields: ["embedding"],
  values: vector,
}
```

Dense retrieval can find conceptually related passages even when they do
not repeat the exact words in the question. For example, a question about
"staff time off" may retrieve a passage that uses the phrase "employee
leave policy" if the meanings are close in the embedding space.

### 3.6 Text / keyword retrieval

The other retrieval strategy in the current code is text search:

```js
{
  type: "text",
  fields: ["content"],
  query: userinput,
}
```

This sends the original, unembedded user question to Pinecone and asks it
to search the `content` field. It provides a lexical/text-matching signal:
terms and phrases in the query can help find passages that contain
matching wording.

Text retrieval is useful for exact names, identifiers, technical terms,
product codes, or phrases where the actual wording matters. It can be less
helpful when the question and document use very different vocabulary.

This code does not configure a separate keyword engine in the application
or show a custom BM25 implementation. It delegates the `type: "text"`
search behavior to Pinecone's document-search API.

### 3.7 What is hybrid search?

Hybrid search combines multiple retrieval signals instead of relying on
only one. This implementation combines:

1. **Text search** over `content`, using the original `userinput`.
2. **Dense-vector search** over `embedding`, using the Cohere query vector.

The two searches look at the same stored chunk documents, but they rank
those documents using different evidence.

```text
                    USER QUESTION
                          |
             +------------+------------+
             |                         |
             v                         v
      Original question          Cohere embedQuery()
             |                         |
             v                         v
       TEXT SEARCH              DENSE-VECTOR SEARCH
       field: content            field: embedding
             |                         |
             v                         v
       Text ranking              Semantic ranking
             |                         |
             +------------+------------+
                          |
                          v
                 RECIPROCAL RANK FUSION
                          |
                          v
                Combined ranked results
                          |
                          v
                    Top 3 matches
```

This is useful because lexical and semantic retrieval have complementary
strengths:

- Text search can surface an exact term or phrase that semantic retrieval
  might rank lower.
- Dense retrieval can surface a semantically relevant passage even when
  it uses different wording from the question.
- Combining the two rankings can improve recall and make retrieval less
dependent on one matching strategy.

Hybrid search does not mean that the two query strings are concatenated,
nor that the model runs twice. Pinecone receives both scoring
instructions in the same `documents.search()` request.

### 3.8 Reciprocal Rank Fusion (RRF)

The code combines the two ranked result lists with:

```js
fusion: {
  type: "rrf",
  includeScores: true,
},
```

RRF stands for **Reciprocal Rank Fusion**. Instead of directly adding raw
scores from different retrieval systems—which may use different score
scales—RRF combines results using their positions (ranks) in each list.

The general idea is:

\[
RRF(d) = \sum_{r \in R} \frac{1}{k + rank_r(d)}
\]

Where:

- `d` is a candidate document/chunk.
- `R` is the set of ranked result lists (text and dense-vector here).
- `rank_r(d)` is the position of that chunk in a particular result list.
- `k` is a smoothing constant used by the RRF method. The supplied code
does not set it explicitly, so the API's configured/default behavior
applies.

A chunk appearing near the top of both lists receives contributions from
both rankings and is likely to receive a stronger fused rank. A chunk
appearing in only one list can still be included, but it receives a
contribution from only that list. RRF therefore rewards agreement without
requiring the two search methods to produce directly comparable raw
scores.

`includeScores: true` asks Pinecone to include score information in the
fused search response. It does not mean the application is manually
calculating or thresholding those scores.

### 3.9 The final retrieval limit

The request sets `topK: 3`, so the application asks Pinecone for up to
three results after applying the configured search/fusion behavior. It is
a retrieval limit, not a guarantee that three useful passages will
always exist. The current code does not apply an additional relevance
threshold after Pinecone returns the results.

------------------------------------------------------------------------

## 4. File-by-file explanation

## 4.1 `loader.js` --- PDF loading and text extraction

### Responsibility

`loader.js` reads each configured PDF from disk, extracts its text, and
returns a consistent JavaScript data structure containing the source
path, total page count, and page-level text.

### Imports

``` js
import { PDFParse } from "pdf-parse";
import fs from "fs/promises";
```

-   `fs/promises` provides promise-based filesystem operations, so
    `await fs.readFile(...)` can be used.
-   `PDFParse` is the PDF parser used to extract text from the PDF
    bytes.

### Configured PDF inputs

The `files` array contains three paths:

``` js
const files = [
  "./docs/Northstar_Company_Policies.pdf",
  "./docs/The_Last_Train_to_Somewhere.pdf",
  "./docs/V8_Engine_Explained.pdf",
];
```

The function loops through this list. This is why the current loader can
process multiple configured PDFs rather than only one PDF.

### Reading and parsing

``` js
const files_txt_data = await fs.readFile(file);
const parser_op = new PDFParse({ data: files_txt_data });
const result = await parser_op.getText();
```

The flow is:

1.  `fs.readFile(file)` reads the PDF file as binary data and returns a
    Buffer.
2.  `new PDFParse({ data: files_txt_data })` initializes the parser with
    that data.
3.  `getText()` extracts the readable text and page information.

### Output structure

For each PDF, the loader pushes an object into `docs`:

``` js
{
  source: file,
  totalPages: result.total,
  pages: result.pages.map((page) => ({
    pageNumber: page.num,
    text: page.text,
  })),
}
```

Conceptually, the returned data looks like:

``` js
[
  {
    source: "./docs/Northstar_Company_Policies.pdf",
    totalPages: 12,
    pages: [
      { pageNumber: 1, text: "Text extracted from page 1..." },
      { pageNumber: 2, text: "Text extracted from page 2..." }
    ]
  },
  {
    source: "./docs/The_Last_Train_to_Somewhere.pdf",
    totalPages: 8,
    pages: [
      { pageNumber: 1, text: "Text extracted from page 1..." }
    ]
  }
]
```

The page counts and text above are illustrative, not the actual PDF
contents.

### Why preserve page boundaries?

The loader does not immediately concatenate all PDF text into one large
string. It preserves each page as a separate object. That gives the
splitter access to the original page number, which is later stored as
metadata with every chunk.

This is useful for traceability: a retrieved chunk can be associated
with its source PDF and page.

### Return value

`loadpdf()` returns the `docs` array. The next stage, `splitter.js`,
consumes it.

------------------------------------------------------------------------

## 4.2 `splitter.js` --- splitting page text into chunks

### Responsibility

`splitter.js` takes the page-level documents returned by `loadpdf()` and
splits each page's text into smaller chunks.

### Imports and configuration

``` js
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { loadpdf } from "./loader.js";
```

The splitter first calls `loadpdf()`:

``` js
const all_docs = await loadpdf();
```

It then creates the text splitter:

``` js
const text_splitter = new RecursiveCharacterTextSplitter({
  chunkSize: 500,
  chunkOverlap: 100,
});
```

### Nested iteration

There are two loops:

``` js
for (const doc of all_docs) {
  for (const page of doc.pages) {
    const chunk = await text_splitter.splitText(page.text);
    // store chunks
  }
}
```

The outer loop processes one PDF at a time. The inner loop processes
each page in that PDF. `splitText(page.text)` splits only the current
page.

That means the current implementation does not intentionally create a
chunk that spans two different PDF pages. Each page is split
independently.

### Chunk data and metadata

For every generated chunk, the code stores:

``` js
splitted_txt.push({
  splitted_txt_data: chunk,
  metadata: {
    source: doc.source,
    pageNumber: page.pageNumber,
    chunkIndex: index,
  },
});
```

The result is a flat array. Each element contains one chunk's text and
the information needed to trace it back to its source.

Example shape:

``` js
[
  {
    splitted_txt_data: "First passage from the PDF...",
    metadata: {
      source: "./docs/Northstar_Company_Policies.pdf",
      pageNumber: 1,
      chunkIndex: 0
    }
  },
  {
    splitted_txt_data: "Next passage from the same page...",
    metadata: {
      source: "./docs/Northstar_Company_Policies.pdf",
      pageNumber: 1,
      chunkIndex: 1
    }
  }
]
```

`chunkIndex` starts at zero for each page because the `forEach` index is
created separately for each page's `chunk` array. It is therefore a
page-local chunk index, not a globally unique chunk number.

### Why flatten the chunks?

The indexer needs a simple list of chunk records so it can:

1.  extract all chunk texts,
2.  embed those texts in a batch,
3.  map each returned vector back to the corresponding chunk.

The splitter logs the total number of chunks and the first chunk, then
returns the complete array.

------------------------------------------------------------------------

## 4.3 `embedding.js` --- Cohere embedding configuration

### Responsibility

This file centralizes the embedding model configuration.

``` js
import "dotenv/config";
import { CohereEmbeddings } from "@langchain/cohere";
```

The `embedding()` function first checks that `process.env.cohere_api`
exists. If the key is missing, it throws an error instead of creating a
model with invalid credentials.

It then returns:

``` js
new CohereEmbeddings({
  model: "embed-v4.0",
  apiKey: process.env.cohere_api,
});
```

### Why use a separate configuration module?

Both indexing and retrieval need the same embedding model:

-   indexing embeds document chunks,
-   retrieval embeds user questions.

Centralizing the configuration reduces the chance of accidentally using
different model names or API keys in the two workflows.

The function is asynchronous in this implementation and is called with
`await` by the indexer and retriever.

------------------------------------------------------------------------

## 4.4 `indexer.js` --- creating vectors and storing them in Pinecone

### Responsibility

The indexer connects the previous stages. It obtains chunks, embeds
their text, builds Pinecone document objects, and upserts those
documents.

### Pinecone client and index

``` js
const pc = new Pinecone({
  apiKey: process.env.pinecone,
});

const Index = pc.Index({
  name: "test",
  host: "https://test-b7ohmft.svc.aped-4627-b74a.pinecone.io",
});
```

The Pinecone client is initialized using the API key from the
environment. The code then selects the index named `test` and supplies
its host.

### Obtain chunks

``` js
const embedding_model = await embedding();
const chunk_data = await splittxt();
```

`splitTxt()` runs the loader and splitter pipeline and returns the
flattened chunk array.

### Extract text for batch embedding

``` js
const texts = chunk_data.map((chunk) => chunk.splitted_txt_data);
const embeddings = await embedding_model.embedDocuments(texts);
```

The first line creates an array containing only the text of each chunk.
The second line sends that array to Cohere.

The important relationship is positional:

-   `texts[0]` corresponds to `embeddings[0]`,
-   `texts[1]` corresponds to `embeddings[1]`,
-   and so on.

The indexer relies on that ordering when it builds the Pinecone records.

### Build Pinecone documents

``` js
const vectors = chunk_data.map((chunk, index) => ({
  _id: `chunk${index}`,
  content: chunk.splitted_txt_data,
  embedding: embeddings[index],
  source: chunk.metadata.source,
  pageNumber: chunk.metadata.pageNumber,
  chunkIndex: chunk.metadata.chunkIndex,
}));
```

For each chunk, this maps the text, corresponding embedding, and
metadata into one record.

The `_id` is generated using the position in the current complete
`chunk_data` array. It is globally sequential within that one indexing
run, but it is not a stable content-based identifier.

### Upsert

``` js
await Index.documents.upsert({ documents: vectors });
```

An upsert writes the supplied documents to Pinecone. If a record with
the same ID already exists, an upsert updates/replaces that record
rather than creating a second record with the same ID.

------------------------------------------------------------------------

## 4.5 `llm.js` --- chat model configuration

### Responsibility

This file creates and returns the chat model used to generate answers.

``` js
import { ChatGroq } from "@langchain/groq";
import "dotenv/config";
```

The `llmmodel()` function checks for `process.env.groq_api`. If the key
is absent, it throws an error.

It configures:

``` js
const model = new ChatGroq({
  model: "openai/gpt-oss-120b",
  apiKey: process.env.groq_api,
  temperature: 0,
});
```

-   `model` selects the model identifier used through the Groq
    integration.
-   `apiKey` authenticates the request.
-   `temperature: 0` requests more deterministic, less varied
    generation.

The function returns the configured model. The retriever calls it once
before entering the interactive question loop.

------------------------------------------------------------------------

## 4.6 `inputs.js` --- terminal input

### Responsibility

This module creates a reusable terminal input interface.

``` js
import rl from "readline/promises";

const inputs = async () => {
  const readline = rl.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return readline;
};
```

`readline/promises` provides a promise-based `question()` method. This
allows the retrieval loop to write:

``` js
const userinput = await inputmethod.question("Ask your question (or type exit): ");
```

The function returns the readline interface. The retriever later calls
`inputmethod.close()` when the user exits the loop.

------------------------------------------------------------------------

## 4.7 `retrival.js` --- retrieval and answer generation

### Responsibility

This file implements the interactive query workflow. It accepts terminal
questions, retrieves relevant chunks from Pinecone, sends those chunks
to the chat model, and streams the generated answer.

### Initialize dependencies

At the beginning of `retrival()`:

``` js
const model = await llmmodel();
const embedding_model = await embedding();
```

The chat model and embedding model are initialized once before the loop.
The Pinecone client and index are also initialized once. This avoids
reconstructing those clients for every user question.

The function then creates the terminal input interface:

``` js
const inputmethod = await inputs();
```

### Interactive loop

``` js
while (true) {
  const userinput = (
    await inputmethod.question("\nAsk your question (or type exit): ")
  ).trim();

  if (userinput.toLowerCase() === "exit") break;
  if (!userinput) continue;
  // retrieval and generation
}
```

The loop keeps accepting questions until the user types `exit`.

-   `.trim()` removes leading and trailing whitespace.
-   The exit check is case-insensitive.
-   Empty input is ignored.

Each non-empty question is processed inside a `try/catch`, so an error
for one request is logged without necessarily terminating the whole
interactive loop.

### Step 1: Embed the question

``` js
const vector = await embedding_model.embedQuery(userinput);
```

The question is converted into a vector using the same Cohere embedding
model used during indexing.

This is essential. Pinecone compares the query vector against the stored
chunk vectors. Using a compatible embedding model and vector
configuration keeps the two representations in the same semantic space.

### Step 2: Search Pinecone

```js
const result = await index.documents.search({
  topK: 3,
  scoreBy: [
    {
      type: "text",
      fields: ["content"],
      query: userinput,
    },
    {
      type: "dense_vector",
      fields: ["embedding"],
      values: vector,
    },
  ],
  fusion: {
    type: "rrf",
    includeScores: true,
  },
  includeFields: ["content", "source", "pageNumber", "chunkIndex"],
});
```

This is the hybrid-search request. Both retrieval strategies are
specified in the `scoreBy` array:

- `type: "text"` searches the `content` field using the original
  question string in `query: userinput`.
- `type: "dense_vector"` searches the `embedding` field using the query
  embedding in `values: vector`.
- `fusion.type: "rrf"` asks Pinecone to combine the ranked results with
  Reciprocal Rank Fusion.
- `fusion.includeScores: true` asks the response to include score
  information.
- `topK: 3` asks for up to three final results.
- `includeFields` asks Pinecone to return the chunk text and its source,
  page number, and chunk index.

The returned `result` is then serialized into the system message and
supplied to the language model. The source/page metadata is now requested
by the retriever, unlike the earlier dense-only version of this file.

### Step 3: Build model messages

``` js
const message = [
  new SystemMessage(
    `Answer the question using this context:\n${JSON.stringify(result)}`
  ),
  new HumanMessage(userinput),
];
```

The code constructs two messages:

1.  `SystemMessage` contains an instruction and the serialized Pinecone
    search result.
2.  `HumanMessage` contains the user's original question.

This is the RAG handoff: retrieved content is inserted into the prompt
so the model can use it while answering.

The retrieved result is serialized using `JSON.stringify`. This is a
straightforward way to include the result object, although a production
implementation would usually extract the actual text from each match and
format a compact, clearly delimited context block.

The system message is created for each question, and the retrieved
context is specific to that question. It is not a persistent
system-message history in this code.

### Step 4: Stream the answer

``` js
const clanker_response = await model.stream(message);

for await (const chunk of clanker_response) {
  process.stdout.write(chunk.content);
}
console.log();
```

`model.stream(message)` returns a stream of model output chunks.

The `for await...of` loop consumes those chunks as they arrive.
`process.stdout.write()` writes each chunk immediately, so the user sees
the response progressively rather than waiting for one complete response
string.

The final `console.log()` moves the terminal cursor to a new line after
streaming finishes.

### Step 5: Error handling and cleanup

The retrieval and generation work is inside a `try/catch`. If a request
fails, the code prints:

``` js
console.error("Error:", error.message);
```

When the user types `exit`, the loop ends and `inputmethod.close()`
closes the readline interface.

------------------------------------------------------------------------

## 5. Complete data flow, step by step

This section follows one chunk from the PDF to the final answer.

### Phase A --- PDF to page text

1.  `indexer.js` calls `splittxt()`.
2.  `splitter.js` calls `loadpdf()`.
3.  `loader.js` loops over the three configured PDF paths.
4.  Each PDF is read into a Buffer.
5.  `PDFParse` extracts the PDF text.
6.  The loader maps the parser's page results into
    `{ pageNumber, text }` objects.
7.  The loader returns an array of PDF objects, each containing
    `source`, `totalPages`, and `pages`.

### Phase B --- page text to chunks

8.  The splitter loops over every PDF.
9.  For each PDF, it loops over every page.
10. It calls `splitText(page.text)`.
11. Each resulting chunk is added to a flat array.
12. Every chunk retains its PDF source, page number, and page-local
    chunk index.

### Phase C --- chunks to vectors and storage

13. The indexer maps the chunk array to an array of text strings.
14. `embedDocuments(texts)` generates one embedding per text.
15. The indexer maps each embedding back to its corresponding chunk by
    array index.
16. It creates Pinecone documents containing ID, content, embedding, and
    metadata.
17. `documents.upsert()` sends those records to Pinecone.

At this point, the knowledge base has been indexed and is ready for
retrieval.

### Phase D --- user question to retrieved context

18. `retrival.js` initializes the Groq chat model, Cohere embedding
    model, Pinecone client/index, and terminal input.
19. The user enters a question.
20. `embedQuery(userinput)` converts the question into a dense vector.
21. The retriever sends Pinecone the original question for text search
    over `content` and the query vector for dense search over `embedding`.
22. Pinecone produces text and semantic rankings and combines them with
    Reciprocal Rank Fusion (RRF).
23. Pinecone returns up to three fused matches and the requested fields:
    `content`, `source`, `pageNumber`, and `chunkIndex`.
24. The retriever creates a system message containing the search result
    and a human message containing the question.

### Phase E --- context to generated answer

25. The messages are passed to `model.stream(message)`.
26. The model generates a response using the supplied context and
    question.
27. The application consumes the response stream.
28. Each output chunk is printed to the terminal.
29. The program waits for the next question and repeats the retrieval
    process.

------------------------------------------------------------------------

## 6. Why the project has two embedding methods

A common point of confusion is why the indexer uses `embedDocuments()`
while retrieval uses `embedQuery()`.

They serve different roles:

  --------------------------------------------------------------------------
  Method               Used in           Input             Purpose
  -------------------- ----------------- ----------------- -----------------
  `embedDocuments()`   Indexing          Array of document Create vectors
                                         chunk strings     for stored
                                                           knowledge

  `embedQuery()`       Retrieval         One user question Create the vector
                                         string            used to search
                                                           stored knowledge
  --------------------------------------------------------------------------

Conceptually, indexing prepares the searchable data, while retrieval
prepares a search query. Both use the same configured Cohere model in
this project.

------------------------------------------------------------------------

## 7. What this implementation currently does --- and does not do

### Implemented in the supplied code

-   Loads multiple configured PDF files.
-   Extracts text page by page.
-   Splits each page into chunks with overlap.
-   Preserves source, page number, and chunk index in the chunk records.
-   Embeds chunk text with Cohere `embed-v4.0`.
-   Upserts chunk content, embeddings, and metadata to Pinecone.
-   Accepts repeated questions in a terminal loop.
-   Embeds each question for dense-vector retrieval.
-   Performs text search over the chunk `content` field using the raw
    question.
-   Combines text and dense-vector rankings using Reciprocal Rank Fusion
    (RRF).
-   Retrieves up to three fused matches, including content and source/page
    metadata.
-   Sends retrieved results and the user's question to a Groq chat
    model.
-   Streams the model output to the terminal.
-   Uses environment variables for API keys.

### Not implemented in the supplied code

-   Conversation memory or chat history.
-   Follow-up question rewriting using earlier turns.
-   Source citations in the generated answer.
-   Explicit source/page metadata formatting in the prompt (the metadata
    is retrieved, but the current code serializes the full result object
    rather than formatting source labels as a dedicated citation layout).
-   Reranking of retrieved chunks.
-   A relevance-score threshold or a no-results policy.
-   PDF upload through an API or user interface.
-   Automatic discovery of every PDF in the `docs` directory.
-   Incremental indexing or document change detection.
-   Deletion of old chunks when a PDF is removed or updated.
-   Stable document-based chunk IDs.
-   Authentication or per-user document access controls.
-   A web frontend or HTTP API.

These are not necessarily defects for a learning project. They are
boundaries of the current implementation and useful areas to consider as
the system grows.

------------------------------------------------------------------------

## Hybrid-search implementation note

The previous retrieval implementation used only the dense-vector signal.
The updated `retrieval(3).js` now supplies two signals to Pinecone in one
search request:

| Signal | Pinecone search type | Query input | Stored field |
|---|---|---|---|
| Lexical/text | `text` | Original `userinput` | `content` |
| Semantic | `dense_vector` | Cohere `embedQuery()` vector | `embedding` |

Pinecone combines the ranked lists with RRF. The application does not
manually merge arrays or add the two raw scores. It also requests
`content`, `source`, `pageNumber`, and `chunkIndex` in the result.

The ingestion pipeline did not need to be changed for this retrieval
update: the indexer already stores both the text field (`content`) and
the dense vector field (`embedding`). The hybrid query can therefore use
the two representations already present in the indexed documents.

One important distinction: the current implementation performs hybrid
retrieval, but it does not yet rerank the fused results with a separate
cross-encoder, filter them with a custom score threshold, or turn the
metadata into formal source citations.

---

## 8. Engineering review: important limitations and improvements

The following points are based on the behavior of the supplied code.
They are recommendations, not features already implemented.

### 8.1 Make chunk IDs stable and collision-resistant

Current behavior:

``` js
_id: `chunk${index}`
```

The ID depends on the chunk's position in the current full array.
Re-running ingestion can cause a different chunk to reuse an existing
ID. Indexing a second dataset into the same index can also collide with
IDs from the first dataset.

A stronger design derives IDs from stable document identity and chunk
location, for example:

``` text
document-id:page-number:chunk-index
```

For production, consider a hash of normalized source identity and chunk
content or a deterministic document ID combined with page/chunk
coordinates. Also implement cleanup for old chunks when a document is
re-indexed.

### 8.2 Include metadata in retrieval when it is needed

The indexer stores `source`, `pageNumber`, and `chunkIndex`, and the
updated retrieval request now includes all three fields in
`includeFields`, along with `content`.

That means the metadata is available in the returned search result and
is included in the serialized context sent to the model. However, the
application does not yet format these fields into explicit, human-readable
citations such as "Northstar Company Policies, page 4." Retrieving
metadata and generating reliable citations are separate steps.

### 8.3 Format retrieved context instead of serializing the whole result

Current behavior:

``` js
JSON.stringify(result)
```

This passes the result object's JSON representation to the model. It is
simple, but it can include structural fields that are not useful as
reading context.

A cleaner approach is to extract the returned match contents and
construct a prompt section such as:

``` text
[Passage 1]
...

[Passage 2]
...
```

If metadata is included, attach source and page labels to each passage.
This makes the context easier for the model to interpret and easier to
inspect while debugging.

### 8.4 Add an explicit no-relevant-context behavior

The current code asks the model to answer using the returned context,
but it does not check whether Pinecone returned any matches or whether
the matches are relevant enough.

A robust RAG system should define what happens when retrieval returns no
results or only weak matches. Depending on the application, it may tell
the model to say that the documents do not contain enough information
rather than inventing an answer.

A score threshold can help, but it must be selected and evaluated
against real queries; do not choose an arbitrary threshold and assume it
is reliable.

### 8.5 Do not assume retrieval automatically guarantees grounded answers

Putting retrieved text into a system message is useful, but it does not
mathematically guarantee that every model claim is supported by the
documents.

The prompt should clearly instruct the model to use only the supplied
passages for document-specific claims, acknowledge missing information,
and distinguish uncertainty. For higher reliability, evaluate answers
against a set of representative questions and expected source passages.

### 8.6 Add conversation history only if multi-turn behavior is required

The current code constructs a fresh two-message array for every
question:

-   one system message containing that request's retrieved context,
-   one human message containing that request's question.

No previous assistant response or earlier user question is appended.
Therefore, the current implementation is stateless between turns.

That is not automatically a problem. For independent document questions,
stateless requests are simpler and cheaper. If follow-up questions such
as "What about the second policy?" must refer to an earlier turn,
conversation state and a strategy for resolving follow-up questions will
be needed. Avoid retaining an unlimited transcript without a token and
relevance strategy.

### 8.7 Handle ingestion failures and parser resources

The current loader processes files sequentially and does not include
per-file recovery or explicit parser cleanup. A missing or malformed PDF
can reject the loader call and prevent the rest of the pipeline from
completing.

For a more robust ingestion service, consider per-file error reporting,
validation of extracted text, and the cleanup mechanism recommended by
the installed `pdf-parse` version. Also record which files were
successfully indexed.

### 8.8 Validate empty or unusable pages

Some PDF pages may contain no extractable text, especially when a PDF
consists of scanned images. The current code passes each page's `text`
to the splitter without checking whether it is empty or meaningful.

If scanned PDFs are in scope, OCR is a separate capability that is not
present in this implementation. For text-based PDFs, skip empty pages
and log them so ingestion quality is visible.

### 8.9 Be deliberate about chunk sizing

The current 500/100 configuration is a starting point, not a universal
optimum. Chunk size affects retrieval precision, context continuity,
number of vectors, and prompt size.

Evaluate chunking with actual questions: - Are returned passages
complete enough to answer? - Are they too broad and full of unrelated
information? - Are important definitions split across boundaries? - Does
overlap create too much duplication?

The right values depend on document structure and the
embedding/retrieval behavior.

### 8.10 Keep secrets outside source control

The code reads API keys from environment variables:

-   `pinecone`
-   `cohere_api`
-   `groq_api`

Keep real values in a local `.env` file or deployment secret manager,
and ensure `.env` is excluded from Git. A committed example file should
contain placeholders only.

------------------------------------------------------------------------

## 9. Suggested mental model

Think of the system as two independent paths that meet at the vector
database.

**Indexing is preparation:**

``` text
PDF -> extracted page text -> chunks -> embeddings -> Pinecone
```

**Retrieval is question answering:**

``` text
Question -> query embedding -> Pinecone search -> retrieved text + question -> LLM -> answer
```

The vector database is the bridge between the two paths. The indexer
stores vectors created from document chunks. The retriever creates a
vector from the question and searches for nearby stored vectors.

The LLM does not search the PDF files directly in this implementation.
It receives the retrieved result that the application places in its
messages.

------------------------------------------------------------------------

## 10. Environment and execution checklist

The supplied source expects these environment variables:

``` env
cohere_api=YOUR_COHERE_API_KEY
groq_api=YOUR_GROQ_API_KEY
pinecone=YOUR_PINECONE_API_KEY
```

The loader also expects these files to exist at the configured relative
paths:

``` text
docs/
  Northstar_Company_Policies.pdf
  The_Last_Train_to_Somewhere.pdf
  V8_Engine_Explained.pdf
```

The Pinecone index configured in both indexer and retriever must exist
and have a vector configuration compatible with the Cohere `embed-v4.0`
output and the document schema being used.

A practical execution order is:

1.  Configure environment variables.
2.  Put the PDFs at the paths expected by `loader.js`.
3.  Run `indexer.js` to parse, split, embed, and upsert the chunks.
4.  Confirm that the expected records are present in the configured
    Pinecone index.
5.  Run `retrival.js`.
6.  Ask questions that can be answered from the indexed PDFs.
7.  Inspect retrieved passages when an answer is incorrect or empty.

The indexer and retriever both target the Pinecone index named `test`
and use the same configured host in the supplied files.

------------------------------------------------------------------------

## 11. Debugging guide

When the answer is empty, incorrect, or unrelated, debug the pipeline in
order instead of immediately changing the LLM prompt.

### Check 1 --- Did PDF extraction work?

Inspect the loader output: - Are the expected PDF objects present? -
Does `totalPages` look plausible? - Do the page text strings contain
readable text?

If page text is empty, investigate the PDF or extraction stage before
touching embeddings.

### Check 2 --- Did chunking work?

Inspect: - total chunk count, - the first few chunk texts, - each
chunk's source and page metadata.

If the chunk count is zero, check the loader output and the page text
passed to `splitText()`.

### Check 3 --- Did embedding work?

Verify: - `texts.length` equals `embeddings.length`, - each embedding is
a numeric vector, - the vector dimension is compatible with the Pinecone
index.

Do not guess the vector dimension from memory. Check the actual model
output and the index configuration.

### Check 4 --- Did upsert target the expected index?

Confirm: - the Pinecone API key is correct, - the index name and host
match the intended index, - the upsert completed without an error, - the
records were written to the expected index/project.

### Check 5 --- Is the query embedding compatible?

The retrieval query must use the same compatible embedding
model/configuration as the stored vectors. This project centralizes that
choice in `embedding.js`.

### Check 6 --- Did Pinecone return useful matches?

Temporarily inspect the complete search result: - Did it return
matches? - Are the content fields populated? - Are the passages relevant
to the question? - Are the returned scores available and sensible?

If the returned passages are wrong, the problem is upstream of answer
generation: consider extraction, chunking, embedding configuration,
index contents, and retrieval settings.

### Check 7 --- Did the model receive the expected context?

Inspect the final `message` array before calling `model.stream()`.
Confirm that the retrieved text is present and that the human question
is correct.

If the context is good but the answer is poor, then investigate prompt
clarity, context formatting, model behavior, and whether the question
requires information absent from the retrieved passages.

------------------------------------------------------------------------

## 12. Final summary

This project is a multi-PDF, page-aware document RAG implementation with
a terminal-based question-answering interface.

Its ingestion path reads configured PDFs, extracts page text, splits
each page into overlapping chunks, embeds the chunks with Cohere, and
upserts the chunk text, vectors, and metadata into Pinecone.

Its retrieval path accepts a user question, embeds it with the same
Cohere model, and sends Pinecone both a text-search request over `content`
and a dense-vector request over `embedding`. Pinecone fuses the two
ranked result lists using Reciprocal Rank Fusion (RRF) and returns up to
three matches with content and source/page metadata. The retriever places
the returned result and question into LangChain messages, then streams
the Groq chat model's response to the terminal.

The key architectural separation is:

-   **Loader:** PDF bytes to page text.
-   **Splitter:** page text to traceable chunks.
-   **Embedding configuration:** text to vectors.
-   **Indexer:** chunks and vectors to Pinecone.
-   **Retriever:** original question + query vector to text and semantic
    search, then RRF-fused passages.
-   **LLM configuration:** creates the chat model.
-   **Inputs:** handles terminal questions.
-   **Generation:** combines retrieved context with the question and
    streams the answer.

