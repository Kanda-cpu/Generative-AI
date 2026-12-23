# RAG Implementation --- Documentation

## 1. Project overview

This implementation builds a small **Retrieval-Augmented Generation
(RAG)** pipeline over a PDF document.

It has two separate stages:

1.  **Ingestion** (`ingestion.js`): read a PDF, extract its text, split
    the text into chunks, convert each chunk into an embedding vector,
    and store the vector together with its original text in Pinecone.
2.  **Retrieval and generation** (`retrival.js`): convert a user
    question into an embedding, search Pinecone for the most similar
    stored chunks, pass the retrieved result and the question to a
    Cohere chat model, and stream the generated response to the
    terminal.

The core idea is that the language model is not expected to answer only
from its pretrained knowledge. Your application first retrieves relevant
material from the PDF and supplies that material as context to the
model.

------------------------------------------------------------------------

## 2. High-level architecture

``` text
                         INGESTION
                         ---------

 story.pdf
    |
    v
 fs.readFile()
    |
    v
 PDFParse.getText()
    |
    v
 Extracted document text
    |
    v
 RecursiveCharacterTextSplitter
    |
    v
 Text chunks
    |
    v
 Cohere embedDocuments()
    |
    v
 Embedding vectors
    |
    v
 Pair each vector with its chunk text and ID
    |
    v
 Pinecone documents.upsert()
    |
    v
 Vectors + source text stored in Pinecone


                       RETRIEVAL + GENERATION
                       ----------------------

 User question
    |
    v
 Cohere embedQuery()
    |
    v
 Query embedding
    |
    v
 Pinecone documents.search()
    |
    v
 Top 3 matching records (content included)
    |
    v
 Build LangChain message array
    |
    +---- HumanMessage(question)
    |
    +---- ToolMessage(JSON.stringify(retrieved result))
    |
    v
 ChatCohere.stream()
    |
    v
 Stream chunks to terminal
```

The ingestion and retrieval scripts are separate because document
processing is usually performed when a document is added or updated,
while retrieval runs for each user question.

------------------------------------------------------------------------

# Part A --- Ingestion pipeline (`ingestion.js`)

## 3. What ingestion solves

A PDF is not directly searchable by semantic meaning in a vector
database. The application must first turn the document into smaller text
units and represent those units numerically.

The ingestion process performs four important transformations:

1.  **PDF → text:** extract readable text from the PDF.
2.  **Text → chunks:** divide the extracted text into manageable pieces.
3.  **Chunks → embeddings:** represent each chunk as a numerical vector.
4.  **Embeddings + text → vector database records:** store the vectors
    and their source text so they can be retrieved later.

The ingestion script imports the required packages:

``` js
import "dotenv/config";
import { PDFParse } from "pdf-parse";
import fs from "fs/promises";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { CohereEmbeddings } from "@langchain/cohere";
import { Pinecone } from "@pinecone-database/pinecone";
```

### What each dependency is responsible for

  -----------------------------------------------------------------------
  Dependency                          Responsibility
  ----------------------------------- -----------------------------------
  `dotenv/config`                     Loads environment variables from
                                      the environment / `.env`
                                      configuration.

  `pdf-parse`                         Extracts text from PDF bytes.

  `fs/promises`                       Reads the PDF file asynchronously.

  `@langchain/textsplitters`          Splits long text into smaller
                                      overlapping chunks.

  `@langchain/cohere`                 Calls Cohere's embedding model.

  `@pinecone-database/pinecone`       Connects to Pinecone and writes
                                      records to an index.
  -----------------------------------------------------------------------

## 4. Loading the PDF

``` js
const parser = new PDFParse({
  data: await fs.readFile("./story.pdf"),
});
```

### What happens here?

`fs.readFile("./story.pdf")` reads the PDF file and resolves to a
`Buffer` containing its binary bytes. A PDF is not simply a text file:
it has a structured binary representation, so the parser needs the file
data rather than a normal JavaScript string.

Because `fs.readFile()` is asynchronous, `await` pauses this module's
top-level execution until the file has been read. The resulting buffer
is passed to `PDFParse`.

The parser instance is now configured with the PDF data. It has not yet
produced the extracted text; that happens in the next step.

### Extracting the text

``` js
const text = (await parser.getText({ pageJoiner: "" })).text;
```

Break this expression down:

1.  `parser.getText(...)` starts text extraction and returns a Promise.
2.  `await` waits for that Promise to resolve.
3.  The resolved value is an object containing extracted PDF
    information, including a `text` property.
4.  `.text` selects the extracted text string.

The `pageJoiner` option controls what is inserted between page text when
the pages are joined. Here it is an empty string (`""`).

**A practical consideration:** joining pages with no separator can cause
the final word of one page to run directly into the first word of the
next page. A newline or another deliberate separator is often safer,
depending on the PDF's layout.

PDF text extraction is not the same as understanding a document.
Multi-column layouts, tables, scanned pages, headers, footers, and
unusual reading order can produce imperfect text. A scanned PDF may
require OCR; ordinary text extraction alone cannot recover text that
exists only as pixels.

## 5. Why chunking is necessary

``` js
const textsplitter = new RecursiveCharacterTextSplitter({
  chunkSize: 500,
  chunkOverlap: 100,
});

const chunk = await textsplitter.splitText(text);
```

A whole document can be too large or too unfocused to use as one
retrieval unit. Chunking divides it into smaller pieces that can be
embedded and retrieved independently.

### `chunkSize: 500`

This sets the target chunk size to approximately 500 characters for this
splitter. It is a character-based setting, not a guarantee of 500
tokens.

Why use chunks?

-   A query can retrieve only the relevant portions instead of the
    entire PDF.
-   Smaller pieces can be more topically focused.
-   The model receives a more targeted context.
-   Each piece can be indexed and searched independently.

### `chunkOverlap: 100`

Adjacent chunks share approximately 100 characters of content.

For example, conceptually:

``` text
Chunk 1: [------------------------------------]
Chunk 2:                            [------------------------------------]
                                  <--- overlap --->
```

Overlap helps preserve context when a useful sentence or idea crosses a
chunk boundary. Without overlap, a paragraph may be split so that its
first half is in one chunk and its explanation is in another.

Overlap has a cost: it creates repeated content in the index and can
cause similar chunks to be retrieved together. The right values depend
on document structure, retrieval quality, embedding limits, and the
model's context budget.

### Why the splitter is recursive

`RecursiveCharacterTextSplitter` tries a hierarchy of separators,
commonly paragraph breaks, line breaks, spaces, and finally smaller
character boundaries. It attempts to preserve natural text boundaries
before making a hard split.

This is generally more useful than slicing the text every 500 characters
regardless of words or paragraphs.

### Important distinction: characters versus tokens

A character is not a token. Tokenization depends on the model's
tokenizer and the text itself. Therefore, a 500-character chunk does not
necessarily contain 500 tokens.

Chunk size should ultimately be selected by evaluating retrieval quality
and the limits of the embedding model and generation model---not by
assuming characters and tokens are interchangeable.

## 6. Creating embeddings for document chunks

``` js
const embedding = new CohereEmbeddings({
  model: "embed-v5.0-fast",
  apiKey: process.env.cohere_api,
});

const vectors = await embedding.embedDocuments(chunk);
```

### What is an embedding?

An embedding is a numerical representation of text. An embedding model
maps text into a vector in a high-dimensional space.

A simplified illustration:

``` text
"JavaScript is a programming language"
                |
                v
          Embedding model
                |
                v
       [0.12, -0.08, 0.44, ...]
```

The actual vector contains many dimensions. The numbers are not a
human-readable summary. They encode patterns learned by the embedding
model so that semantically related text can be close in vector space.

For example, a question such as:

> "How did Arav feel about his first job?"

may be semantically related to a chunk saying:

> "Arav found his first workplace challenging but learned a lot from the
> experience."

The words are not identical, but an embedding model may place their
vectors relatively close together.

### Why `embedDocuments()`?

`embedDocuments()` accepts an array of text strings. In this script,
`chunk` is an array of strings, so the method produces one embedding
vector for each chunk.

The intended relationship is:

``` text
chunk[0]  -> vectors[0]
chunk[1]  -> vectors[1]
chunk[2]  -> vectors[2]
...
```

The code later relies on the same array index to pair a chunk with its
vector.

### Embedding-model consistency

The ingestion and retrieval scripts both use Cohere's `embed-v5.0-fast`
model. This is important.

Document chunks and user queries must be embedded in a compatible vector
space. If the ingestion script uses one embedding model and retrieval
uses an incompatible model, the query vector may not be meaningfully
comparable with the stored vectors.

Keep the model, relevant input settings, and vector dimensions
consistent across both sides.

## 7. Connecting to Pinecone

``` js
const pc = new Pinecone({
  apiKey: process.env.pinecone,
});

const index = pc.Index({
  name: "hitler",
  host: "https://hitler-b7ohmft.svc.aped-4627-b74a.pinecone.io",
});
```

Pinecone is the vector database used in this implementation.

A normal database lookup often relies on exact values, filters, or text
matching. A vector database supports similarity search over numerical
embeddings.

### What the connection code does

-   `new Pinecone(...)` creates a Pinecone client using the API key from
    the environment.
-   `pc.Index(...)` creates a handle to the existing index identified by
    its name and host.
-   The `index` object is then used to write and search records.

The index must be configured to accept vectors with the dimensionality
produced by the chosen embedding model. The index configuration and
embedding model must agree.

The index name and host are hardcoded in the supplied scripts. This
works for a fixed local project, but configuration is usually moved into
environment variables for deployment and easier environment switching.

## 8. Storing vectors and their source text

``` js
await index.documents.upsert({
  documents: vectors.map((vector, index) => {
    return {
      _id: `chunk${index}`,
      embedding: vector,
      content: chunk[index],
    };
  }),
});
```

This is the final ingestion step.

### What does `upsert` mean?

An upsert is an operation that inserts a record if it does not exist, or
updates the existing record when its identifier already exists.

### Understanding the mapping

`vectors.map(...)` creates a new array. For every vector, the callback
constructs a record:

-   `_id`: the record identifier, such as `chunk0`, `chunk1`, and so on.
-   `embedding`: the numerical vector for that chunk.
-   `content`: the original text chunk associated with that vector.

The `index` parameter in the `map` callback is the array position. It is
used to access the corresponding source text in `chunk[index]`.

Conceptually, the stored records look like:

``` js
[
  {
    _id: "chunk0",
    embedding: [/* numerical values */],
    content: "The first piece of extracted PDF text..."
  },
  {
    _id: "chunk1",
    embedding: [/* numerical values */],
    content: "The next piece of extracted PDF text..."
  }
]
```

The vectors support semantic similarity search. The `content` field lets
the application recover the actual text after a match is found.

### Why store the text as well as the vector?

A vector is useful for finding similar content, but the language model
needs readable context. Storing the original chunk means the retrieval
step can ask Pinecone to return the matching `content` fields.

### A data-integrity issue to understand

The current IDs are based only on the chunk's array position (`chunk0`,
`chunk1`, ...). If a different PDF is ingested into the same index using
the same IDs, it can overwrite records from the previous PDF. If the new
document has fewer chunks, old higher-numbered chunks may also remain in
the index.

For a multi-document system, IDs should include a stable document
identifier, and the ingestion process should manage updates and
deletions for that document. Metadata such as `documentId`, page number,
and chunk number is also useful for filtering and citations.

------------------------------------------------------------------------

# Part B --- Retrieval and generation (`retrival.js`)

## 9. What retrieval solves

Once the PDF's chunks are stored, the application needs to find the
chunks most relevant to a user's question.

The retrieval script:

1.  Creates the Cohere chat model.
2.  Creates the same Cohere embedding model used during ingestion.
3.  Embeds the user's question.
4.  Searches Pinecone using that query vector.
5.  Builds messages containing the question and retrieved result.
6.  Sends those messages to the chat model and streams the response.

## 10. Initializing the chat model

``` js
const model = new ChatCohere({
  model: "command-a-03-2025",
  apiKey: process.env.cohere_api,
});
```

`ChatCohere` is a LangChain chat-model integration for Cohere.

This is distinct from `CohereEmbeddings`:

  Component            Job
  -------------------- ------------------------------------------------------
  `CohereEmbeddings`   Converts text into vectors for semantic search.
  `ChatCohere`         Generates a natural-language response from messages.

The embedding model answers the question: **Which stored text is
semantically related to this input?**

The chat model answers the question: **Given the conversation and
supplied context, what response should I generate?**

The model name selects the chat model used by this script. The API key
is read from the environment rather than being written directly into
source code.

## 11. Embedding the user query

``` js
const userinput = "how was the arav's first job experience";

const vector = await emdedding.embedQuery(userinput);
```

The question is converted into a vector using the Cohere embedding
model.

### Why not search Pinecone using the raw question?

The stored records are indexed with embeddings, so retrieval needs a
query vector in the same compatible vector space.

This is the query-side counterpart of ingestion:

``` text
Ingestion:
chunk text -> embedDocuments() -> stored vectors

Retrieval:
user question -> embedQuery() -> query vector
```

### `embedQuery()` versus `embedDocuments()`

-   `embedDocuments()` is used for a collection of document texts.
-   `embedQuery()` is used for a query that will search against those
    document vectors.

Both produce embeddings, but their intended roles differ. Use the
methods as intended by the embedding integration and keep the model
configuration compatible.

## 12. Searching Pinecone

``` js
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
```

This is the retrieval operation.

### `topK: 3`

The search requests the three best matching records.

This is a retrieval-count choice, not a guarantee that all three results
are relevant. A larger `topK` can improve coverage but also increases
the amount of context passed downstream. A smaller value can reduce
noise but may miss useful evidence.

### `scoreBy`

The `scoreBy` configuration tells Pinecone how to score candidates.

-   `type: "dense_vector"` indicates dense-vector similarity search.
-   `fields: ["embedding"]` identifies the stored vector field to
    compare.
-   `values: vector` supplies the embedding of the user's question.

Pinecone compares the query vector with the vectors stored in the
`embedding` field and ranks matching records according to the index's
configured similarity behavior.

### `includeFields: ["content"]`

The search requests the `content` field in the returned records.

This matters because the embedding itself is not useful as readable
evidence for the chat model. The application needs the original text
chunks.

The returned `result` therefore contains the search response and the
requested content for the matches, according to the Pinecone API
response shape.

### What this retrieval is---and is not

This code performs **dense semantic retrieval**. It does not currently
show:

-   keyword / sparse retrieval,
-   metadata filtering,
-   reranking,
-   a relevance-score threshold,
-   deduplication of overlapping chunks,
-   source-page citations,
-   or a second retrieval pass.

Those are possible extensions, not steps that are already present in the
supplied implementation.

## 13. Building the messages for the chat model

``` js
const message = [];

message.push(new HumanMessage(userinput));

message.push(
  new ToolMessage({
    content: JSON.stringify(result),
  }),
);
```

The script creates an array of LangChain message objects.

### `HumanMessage`

`HumanMessage` represents the user's input. It carries the original
question into the chat-model request.

### `ToolMessage`

`ToolMessage` is a message type intended to represent the result
returned by a tool call. Here, the code puts the serialized Pinecone
search result into its `content`.

`JSON.stringify(result)` converts the JavaScript result object into a
JSON string so it can be placed in message content.

**Important LangChain detail:** a `ToolMessage` normally belongs to a
tool-call cycle and is associated with a tool call ID. The supplied code
does not provide a `tool_call_id` and does not show a preceding
assistant tool-call message. Depending on the installed LangChain and
provider versions, this may be rejected or may not represent the
conversation structure you intend.

For a straightforward RAG prompt, retrieved passages are usually
supplied as explicit context in a `SystemMessage` or in a structured
`HumanMessage` prompt. If you deliberately want to model retrieval as a
tool, use the complete tool-call flow and correlate each tool result
with its call ID.

### Another important issue: context instructions

The current code passes the user question and a JSON string of the
retrieval result. It does not explicitly tell the model:

-   which part of the message is retrieved document context,
-   to ground its answer in that context,
-   what to do if the context does not contain the answer,
-   or how to distinguish retrieved evidence from the user's question.

A production RAG prompt should make those rules explicit. Without them,
the model may answer from its pretrained knowledge or make unsupported
assumptions instead of restricting itself to the retrieved PDF content.

## 14. Generating a streamed answer

``` js
const clanker_response = await model.stream(message);

for await (const chunk of clanker_response) {
  process.stdout.write(chunk.content);
}
```

### What is streaming?

A normal non-streaming invocation generally waits for the complete model
response before returning it.

Streaming exposes the response incrementally as the model generates it.
This allows the application to display output earlier rather than
waiting for the entire answer.

### `model.stream(message)`

The call starts a streaming model request and returns an async iterable
of response chunks.

The `await` here resolves the stream setup/result according to the
LangChain API. It does not mean the complete answer has already been
generated.

### `for await...of`

The loop consumes the async iterable one chunk at a time:

1.  Wait for the next generated chunk.
2.  Read `chunk.content`.
3.  Write that content to standard output.
4.  Continue until the stream ends.

`process.stdout.write()` writes without automatically adding a newline,
which is useful when assembling a response from multiple chunks.

### Streaming does not automatically create memory

This script streams a response to the terminal. It does not save the
assistant response, maintain a conversation history, or persist chat
memory. If follow-up questions need conversational context, the
application must manage and pass that history explicitly or use an
appropriate memory/state architecture.

------------------------------------------------------------------------

# Part C --- The RAG concepts behind the implementation

## 15. What RAG actually means

RAG stands for **Retrieval-Augmented Generation**.

It combines two capabilities:

-   **Retrieval:** find relevant information from an external knowledge
    source.
-   **Generation:** use a language model to produce an answer using the
    retrieved information.

A language model has pretrained knowledge, but that knowledge may be
incomplete, outdated, or unrelated to a private document. RAG gives the
application a way to supply relevant external context at question time.

The model is not being retrained when a PDF is ingested. The document is
converted into searchable representations and stored outside the model.

## 16. The two embedding paths

The most important mental model is that ingestion and retrieval are two
sides of the same semantic-search operation.

### Document path

``` text
PDF text
  -> chunks
  -> embedding model
  -> document vectors
  -> vector database
```

### Query path

``` text
User question
  -> same compatible embedding model
  -> query vector
  -> vector similarity search
  -> matching document chunks
```

The database is not comparing the question with the original PDF
directly. It is comparing the query embedding with the stored chunk
embeddings.

## 17. Similarity search intuition

Imagine each embedding as a point in a high-dimensional space.

Text with related meaning may be represented by points that are close
together. Pinecone uses the index's configured similarity metric to rank
stored vectors against the query vector.

A simplified two-dimensional picture:

``` text
             related chunk A  *
                                \
                                 * query
                                /
             related chunk B  *

     unrelated chunk C                         *
```

Real embeddings have many dimensions, so this drawing is only an
intuition. The actual geometry is not visible as a simple
two-dimensional map.

A high similarity score is not proof that a chunk answers the question.
It only indicates similarity under the configured vector-search method.
The application still needs to judge whether the retrieved content is
sufficient evidence.

## 18. Why retrieval quality matters

A generation model cannot reliably use evidence that retrieval failed to
find.

RAG quality depends on multiple stages:

-   **Extraction quality:** did the PDF parser recover the correct text?
-   **Chunking quality:** are the chunks coherent and appropriately
    sized?
-   **Embedding quality:** does the embedding model represent the
    content and query well?
-   **Search quality:** did Pinecone return the relevant chunks?
-   **Context construction:** did the prompt make the retrieved text
    clear to the model?
-   **Generation quality:** did the model answer faithfully using the
    evidence?

This is why debugging RAG should not start and end with changing the
chat model. Inspect each stage independently.

------------------------------------------------------------------------

# Part D --- Data flow and debugging

## 19. Trace one question through the application

Suppose the user asks:

> "How was Arav's first job experience?"

### Step 1 --- Query embedding

`embedQuery(userinput)` converts the question into a vector.

At this point, inspect: - whether the call succeeds, - whether the
returned value is an array, - its vector length, - and whether it uses
the same embedding model as ingestion.

### Step 2 --- Pinecone retrieval

The query vector is compared with stored vectors in the `embedding`
field.

At this point, inspect: - how many matches were returned, - the returned
IDs, - the content of each match, - and the relevance scores if the API
response exposes them.

### Step 3 --- Context construction

The code serializes the complete search result with
`JSON.stringify(result)` and places it in a `ToolMessage`.

At this point, inspect: - whether the result contains the expected
`content`, - whether the serialized object is excessively large, - and
whether the message type and structure are valid for the model
integration.

### Step 4 --- Model generation

The messages are sent to `ChatCohere` using `model.stream(message)`.

At this point, inspect: - whether the model accepts the message
structure, - whether it understands that the search output is context, -
and whether the answer is supported by the retrieved text.

### Step 5 --- Terminal output

Each generated chunk is written to standard output. If the answer is
incomplete, inspect stream errors and whether all chunks are consumed.

## 20. Common failure categories

  -----------------------------------------------------------------------
  Symptom                             Likely area to inspect
  ----------------------------------- -----------------------------------
  PDF text is empty or malformed      PDF extraction, scanned pages,
                                      layout, parser options

  Chunks are empty or badly split     Extracted text and splitter
                                      configuration

  Embedding request fails             API key, model name, request
                                      limits, network

  Pinecone rejects upsert             Index configuration, vector
                                      dimensions, record schema

  Search returns no useful content    Wrong index, model mismatch, poor
                                      extraction/chunking, query quality

  Search returns content but answer   Message structure, prompt
  ignores it                          instructions, context formatting

  Chat request rejects messages       Message roles, tool-call structure,
                                      provider integration

  Old document content appears        Reused IDs, stale records, missing
                                      deletion/update strategy
  -----------------------------------------------------------------------

------------------------------------------------------------------------

# Part E --- Engineering review and recommended improvements

## 21. What the current implementation gets right

-   It separates ingestion from retrieval.
-   It uses the same Cohere embedding model in both stages.
-   It stores source text alongside embeddings.
-   It uses overlapping chunks to reduce boundary-context loss.
-   It requests only the content field needed for generation.
-   It streams the generated response rather than waiting for one
    complete response.

These are good foundations for a learning RAG implementation.

## 22. Improvements to make before treating it as production-ready

### 22.1 Use stable, document-scoped IDs

Current IDs such as `chunk0` are not unique across documents. Use a
stable document ID plus chunk number, for example:

``` text
document-123:chunk-0
document-123:chunk-1
document-456:chunk-0
```

Also define what happens when a document is re-ingested: remove or
replace the old chunks so stale records do not remain.

### 22.2 Store useful metadata

Along with `content` and `embedding`, consider metadata such as:

``` js
{
  documentId: "document-123",
  fileName: "story.pdf",
  pageNumber: 4,
  chunkNumber: 12
}
```

The exact fields depend on the Pinecone API schema being used. Metadata
can support document filtering, source attribution, and citations. The
current implementation does not track page numbers in its stored
records.

### 22.3 Preserve page boundaries when extracting text

The current `pageJoiner: ""` can join page endings and beginnings
without a separator. Consider retaining page-level extraction data or
joining pages with a newline. If page citations matter, preserve page
numbers through chunk creation instead of flattening the entire PDF into
one string.

### 22.4 Construct an explicit RAG prompt

Instead of treating the retrieved result as an unexplained tool message,
format the retrieved passages as context and give the model clear
instructions. For example:

``` text
You are answering a question using the supplied document context.

Rules:
- Use the context as the source of truth.
- Do not invent facts that are not supported by the context.
- If the context does not contain the answer, say that you cannot find
  the answer in the supplied document.
- Keep the answer focused on the user's question.

Document context:
[retrieved passages]

Question:
[user question]
```

This is an illustration of prompt structure, not code already present in
the supplied files.

### 22.5 Do not pass the entire raw search object unnecessarily

The current code serializes the complete Pinecone response. A cleaner
context-building stage can select only the relevant text and any
metadata needed for attribution. This reduces noise and makes the prompt
easier for the model to interpret.

### 22.6 Add relevance handling

`topK: 3` always requests up to three matches, but it does not establish
that those matches are good enough to answer the question.

Inspect returned scores and consider a threshold or reranking strategy.
Do not blindly pass weak matches to the model as if they were reliable
evidence.

### 22.7 Make configuration environment-specific

Move the Pinecone index name and host into environment variables, just
like the API keys. Keep `.env` out of version control and provide a
`.env.example` containing variable names but no secrets.

### 22.8 Add validation and error handling

Validate: - that the PDF exists and has extractable text, - that
chunking produces at least one chunk, - that embedding count matches
chunk count, - that vectors have the expected dimensions, - and that
Pinecone and model requests succeed.

Use `try/catch` around external operations and log useful diagnostic
information without exposing secrets.

### 22.9 Consider resource cleanup

Check the installed `pdf-parse` version's lifecycle API and release
parser resources when required by that version. Do not assume every
parser version has identical cleanup behavior.

### 22.10 Add observability

For each ingestion run, log document ID, page count, extracted character
count, chunk count, embedding count, and upsert outcome. For each query,
log retrieval latency, returned IDs, scores, and generation latency.
Avoid logging sensitive document contents by default.

------------------------------------------------------------------------

## 23. Important terminology

  -----------------------------------------------------------------------
  Term                                Meaning in this implementation
  ----------------------------------- -----------------------------------
  RAG                                 Retrieval-Augmented Generation:
                                      retrieve external context and use
                                      it during generation.

  Ingestion                           Preparing source documents and
                                      storing their searchable
                                      representations.

  PDF parsing                         Extracting text from PDF bytes.

  Chunk                               A smaller text segment created from
                                      the extracted document.

  Chunk overlap                       Shared text between adjacent chunks
                                      to preserve boundary context.

  Embedding                           Numerical vector representation of
                                      text.

  Embedding model                     Model that converts text into
                                      vectors.

  Vector database                     Database designed to store and
                                      search vector representations.

  Dense vector search                 Similarity retrieval using dense
                                      numerical embeddings.

  `topK`                              Number of top matching records
                                      requested.

  Upsert                              Insert a record or update it when
                                      its ID already exists.

  Context                             Retrieved source text supplied to
                                      the generation model.

  Chat model                          Model that generates a
                                      natural-language response.

  Streaming                           Receiving model output
                                      incrementally as it is generated.

  Metadata                            Structured information about a
                                      chunk, such as document ID or page
                                      number.

  Reranking                           A second-stage process that
                                      reorders retrieved candidates for
                                      relevance.
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 24. Final mental model

Do not think of RAG as "upload a PDF and ask an LLM." Think of it as two
connected systems:

**Offline / ingestion system**

The application transforms a document into a set of searchable records.
Each record contains a vector and the original text that vector
represents.

**Online / question-answering system**

The application transforms a question into a vector, retrieves the
nearest records, and gives their text to a language model as context.

The vector database does not generate the answer. The embedding model
does not generate the answer. The chat model generates the answer, while
retrieval supplies potentially relevant evidence.

That separation is the foundation of understanding, debugging, and
scaling a RAG application.
