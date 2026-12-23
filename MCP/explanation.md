# MCP Client + LangChain Agent --- Implementation Explanation

## 1. Overview

This implementation connects a LangChain agent to an MCP (Model Context
Protocol) server that exposes tools. The client initializes an LLM,
starts/connects to the MCP server, retrieves the server's available
tools, and gives those tools to the agent.

The key architectural idea is:

> **The MCP client owns the agent and its LLM. The MCP server exposes
> capabilities (tools, resources, or prompts) that the client can use.**

The MCP server does not automatically tell the client which LLM to use.
The model is configured by the application that creates the agent.

------------------------------------------------------------------------

## 2. High-level architecture

``` text
                 User request
                      |
                      v
            +--------------------+
            |    MCP Client      |
            |                    |
            |  LangChain Agent   |
            |       |            |
            |       v            |
            |    LLM (Groq)      |
            +---------+----------+
                      |
              Agent selects a tool
                      |
                      v
            MCP protocol request
                      |
                      v
            +--------------------+
            |    MCP Server      |
            |                    |
            |  Calendar tools    |
            |  - get events      |
            |  - create event    |
            |  - delete event    |
            +---------+----------+
                      |
                Tool result
                      |
                      v
            MCP Client -> LLM -> final response
```

There are three important parts:

1.  **LLM:** Understands the user's request, reasons about the available
    tools, and decides whether a tool should be called.
2.  **MCP client/host application:** Connects to MCP servers, obtains
    their capabilities, and makes those capabilities available to the
    agent.
3.  **MCP server:** Implements and exposes tools. It performs the
    operation when a client invokes one of its tools and returns the
    result.

The LLM does not directly connect to the MCP server. The
application/agent orchestrates the interaction.

------------------------------------------------------------------------

## 3. What is MCP?

MCP stands for **Model Context Protocol**. It is an open protocol for
connecting AI applications to external capabilities and context.

Without a common protocol, an application might need custom integration
code for every tool provider. MCP defines a standard way for an MCP
host/client to discover and use capabilities exposed by an MCP server.

An MCP server can expose several kinds of capabilities:

-   **Tools:** Actions the model can ask the application to execute,
    such as creating a calendar event or querying a database.
-   **Resources:** Contextual data that a client can read, such as a
    document or application data.
-   **Prompts:** Reusable prompt templates that a client can discover
    and use.

This implementation specifically retrieves **tools** from the server.

### MCP host, client, and server

These terms are related but not interchangeable:

-   **Host:** The AI application that the user interacts with. It
    manages the overall experience and may contain one or more MCP
    clients.
-   **MCP client:** The protocol component inside the host that
    establishes a connection to an MCP server.
-   **MCP server:** The component that exposes capabilities through MCP.

In this project, `client.js` is the application-side entry point.
`MCPAdapter` handles the MCP connection and exposes server tools in a
form that LangChain can use.

------------------------------------------------------------------------

## 4. Understanding the client implementation

A representative version of the client looks like this:

``` js
import "dotenv/config";

import { MCPAdapter } from "@langchain/mcp-adapters";
import { createAgent } from "langchain";
import { ChatGroq } from "@langchain/groq";

// 1. Initialize the model in the client
const model = new ChatGroq({
  model: "openai/gpt-oss-120b",
  apiKey: process.env.GROQ_API_KEY,
});

// 2. Configure the MCP server connection
const adapter = new MCPAdapter({
  servers: {
    calendar: {
      command: "node",
      args: ["../MCP_SERVER/server.js"],
    },
  },
});

// 3. Retrieve the tools exposed by the server
const tools = await adapter.listTools();

// 4. Create an agent using the model and retrieved tools
const agent = createAgent({
  model,
  tools,
});

console.log("Agent initialized successfully!");
```

The exact model name and package APIs should match the versions
installed in your project. The code above illustrates the architecture
and the flow.

### 4.1 Loading environment variables

``` js
import "dotenv/config";
```

This loads variables from the project's `.env` file into `process.env`.

For example:

``` env
GROQ_API_KEY=your_api_key
```

Then the application can read the key using:

``` js
process.env.GROQ_API_KEY
```

**Why use environment variables?**

API keys are secrets. They should not be hardcoded into source files or
committed to Git. Add `.env` to `.gitignore`, and provide secrets
through environment variables or a secret manager in production.

### 4.2 Importing `MCPAdapter`

``` js
import { MCPAdapter } from "@langchain/mcp-adapters";
```

`MCPAdapter` is the integration layer between MCP servers and LangChain.

Conceptually, it helps with:

1.  Configuring one or more MCP server connections.
2.  Establishing communication with those servers.
3.  Discovering tools exposed by the servers.
4.  Adapting those tools into a format that LangChain agents can invoke.

This adapter is important because MCP tool definitions and LangChain
tool objects are not automatically the same thing. The adapter bridges
the two interfaces.

### 4.3 Initializing the LLM

``` js
import { ChatGroq } from "@langchain/groq";

const model = new ChatGroq({
  model: "openai/gpt-oss-120b",
  apiKey: process.env.GROQ_API_KEY,
});
```

This creates a chat-model client configured to call Groq.

The `model` variable is an instance of a LangChain chat model
integration. It is not the model's weights running inside this Node.js
process. The integration sends requests to the model provider and
receives model responses.

The configuration contains:

-   `model`: The provider's model identifier.
-   `apiKey`: Credentials used to authenticate requests to Groq.

The model is initialized in the **client**, because the client creates
the LangChain agent.

#### Why did `ReferenceError: model is not defined` happen?

The original code used:

``` js
const agent = createAgent({
  model,
  tools: [...tool],
});
```

But there was no earlier declaration of `model`.

In JavaScript, shorthand object-property syntax:

``` js
{ model }
```

means:

``` js
{ model: model }
```

It does not create or discover a variable. A variable named `model` must
already exist in scope. Initializing `ChatGroq` before calling
`createAgent` fixes that particular error.

------------------------------------------------------------------------

## 5. Configuring the MCP server connection

``` js
const adapter = new MCPAdapter({
  servers: {
    calendar: {
      command: "node",
      args: ["../MCP_SERVER/server.js"],
    },
  },
});
```

The `servers` object describes the MCP servers the adapter should
connect to.

### 5.1 The `calendar` key

``` js
calendar: { ... }
```

This is a local identifier for this configured server connection. It is
useful for distinguishing servers when the client connects to multiple
MCP servers.

It does not mean the MCP protocol only supports calendar servers.
Another connection could be named `github`, `database`, or something
else.

### 5.2 The `command` property

``` js
command: "node"
```

This tells the adapter which executable to launch for this server
configuration.

Here, Node.js is used to execute the server program.

### 5.3 The `args` property

``` js
args: ["../MCP_SERVER/server.js"]
```

These are command-line arguments passed to the executable. In this
example, the argument is the path to the MCP server's entry-point file.

Conceptually, the adapter launches a process equivalent to:

``` bash
node ../MCP_SERVER/server.js
```

The relative path is resolved from the process's working directory, so
make sure it is correct when running `client.js`. If the project is
launched from a different directory, the relative path may no longer
point to the intended server file.

### 5.4 What transport is being used?

With a `command` and `args` configuration, this is a local
subprocess-style connection, typically using **stdio transport**.

The client starts the server as a child process. The two processes
exchange protocol messages through standard input and standard output:

-   Client writes requests to the server's stdin.
-   Server writes protocol responses to stdout.
-   The adapter manages the communication.

This is different from an HTTP-based MCP connection. A remote server
generally uses a network transport supported by the MCP implementation
and the adapter's configuration.

**Important:** Do not write ordinary debug logs to stdout in a stdio MCP
server. Stdout is used for protocol messages. Use stderr for diagnostic
logging so logs do not corrupt the protocol stream.

------------------------------------------------------------------------

## 6. Discovering tools from the MCP server

``` js
const tools = await adapter.listTools();
```

This is the discovery step.

The client asks the configured MCP server for the tools it exposes. The
server responds with tool definitions, which include information such as
tool names, descriptions, and input schemas.

For example, a calendar server might expose tools conceptually similar
to:

``` text
get_events
create_event
delete_event
```

A tool definition describes what the tool does and what input it
expects. For example, a `create_event` tool could require a title, start
time, and end time.

The adapter converts the discovered MCP tools into LangChain-compatible
tools.

### Why is `await` necessary?

Tool discovery involves communication with another process. It is
asynchronous, so `listTools()` returns a Promise.

Using:

``` js
const tools = await adapter.listTools();
```

waits for discovery to finish and assigns the resolved tool collection
to `tools`.

Without `await`, the variable would contain a Promise rather than the
resolved tools. Passing that Promise to the agent would not be
equivalent to passing the actual tool definitions.

### Inspecting the tools

During development, inspect the result:

``` js
console.dir(tools, { depth: null });
```

This can help verify that:

-   The server started successfully.
-   The client connected successfully.
-   The expected tools were discovered.
-   Tool names and input schemas look correct.

The exact object structure depends on the adapter and package version.

------------------------------------------------------------------------

## 7. Creating the LangChain agent

``` js
const agent = createAgent({
  model,
  tools,
});
```

This combines the LLM and the available tools into an agent.

The two main inputs are:

-   `model`: The chat model that interprets the user's request and
    decides what to do.
-   `tools`: The functions the agent is allowed to call.

An agent is more than a model with a list of functions. It implements an
orchestration loop: the model can request a tool call, the application
executes the tool, and the result is returned to the model so it can
continue reasoning and produce a response.

### Why does the model belong here?

The agent needs a model to decide which tool, if any, is appropriate for
the user's request.

For example, if the user says:

> Create a meeting called Project Review tomorrow at 10 AM.

The model can interpret the request and determine that the calendar's
event-creation tool is relevant. The agent then orchestrates the tool
call.

The MCP server does not choose the agent's LLM. The client supplies the
model when constructing the agent.

------------------------------------------------------------------------

## 8. Complete tool-calling lifecycle

Consider a user asking the agent to create a calendar event.

``` text
1. User sends a request
          |
          v
2. LangChain agent sends context and tool
   descriptions to the LLM
          |
          v
3. LLM decides that create_event is needed
          |
          v
4. Agent requests execution of create_event
          |
          v
5. LangChain MCP adapter forwards the call
   through the MCP connection
          |
          v
6. MCP server validates input and runs
   its calendar business logic
          |
          v
7. MCP server returns a tool result
          |
          v
8. Adapter returns the result to the agent
          |
          v
9. Agent gives the tool result to the LLM
          |
          v
10. LLM generates the final response
```

A few important details:

-   The LLM chooses whether to request a tool call. It does not execute
    the server's JavaScript function itself.
-   The agent/runtime executes the tool call through the adapter.
-   The MCP server performs the actual operation.
-   The tool result is returned to the model, which can use it to
    formulate the final response.
-   A tool call is not guaranteed to happen. The model may answer
    directly if no tool is needed.

The server should still validate inputs and enforce authorization. Never
treat an LLM-generated tool argument as trusted input.

------------------------------------------------------------------------

## 9. Does the MCP server tell the client which model to use?

No---not automatically.

MCP is a protocol for exposing and consuming capabilities. It does not
require an MCP server to provide the host's LLM configuration.

For example, suppose the server contains its own model initialization:

``` js
const model = new ChatGroq({
  model: "some-model",
});
```

That `model` variable exists in the server's JavaScript process. The
client cannot access it just because it connected to the server.

The server and client are separate processes. They have separate memory
and variable scopes.

### Recommended separation

**Client responsibilities:**

-   Initialize and configure the LLM.
-   Manage the agent.
-   Manage conversation state and application-level orchestration.
-   Connect to MCP servers.
-   Decide which discovered tools are available to the agent.

**Server responsibilities:**

-   Implement tools and their input schemas.
-   Validate tool inputs.
-   Execute business logic.
-   Integrate with databases and external APIs.
-   Return structured tool results.
-   Enforce server-side permissions and security.

### What if the server needs its own LLM?

That is also valid. The server can implement an AI-powered capability
internally and expose it as an MCP tool.

For example:

``` text
Client agent
    |
    | calls summarize_document
    v
MCP server
    |
    | invokes its internal LLM
    v
Summary result
    |
    v
Client agent
```

In this design, the client does not need to know which internal model
the server uses. It only needs to understand the tool's contract and
result.

------------------------------------------------------------------------

## 10. Can one client connect to multiple MCP servers?

Yes. A client can connect to multiple servers and combine their tools
into one agent.

For example:

``` js
const adapter = new MCPAdapter({
  servers: {
    calendar: {
      command: "node",
      args: ["../MCP_CALENDAR/server.js"],
    },
    github: {
      command: "node",
      args: ["../MCP_GITHUB/server.js"],
    },
  },
});

const tools = await adapter.listTools();

const agent = createAgent({
  model,
  tools,
});
```

Conceptually, the agent can now use tools from both servers.

``` text
                 MCP Client
                     |
              LangChain Agent
                     |
                  Groq LLM
                     |
          +----------+----------+
          |                     |
          v                     v
    Calendar MCP           GitHub MCP
       Server                 Server
          |                     |
     Calendar API          GitHub API
```

The model provider can be changed without changing the MCP servers,
provided the replacement model supports the required tool-calling
behavior and is compatible with the agent integration.

This is one of the main benefits of separating model orchestration from
tool implementation.

------------------------------------------------------------------------

## 11. Common mistakes and debugging

### 11.1 `ReferenceError: model is not defined`

**Cause:** The agent configuration references a variable that was never
declared or imported.

**Fix:** Initialize the model before calling `createAgent()`.

### 11.2 Incorrect server path

**Cause:** The relative path in `args` is resolved from the current
working directory, which may differ from the directory you expect.

**Fix:** Check the working directory and server path. For a more robust
implementation, construct an absolute path using Node.js path utilities.

### 11.3 Tools array is empty

**Possible causes:**

-   The server did not start.
-   The server did not register any tools.
-   The server and client are using incompatible configurations or
    protocol versions.
-   The client is connecting to a different server file than expected.

**Debugging:** Inspect the server startup and tool registration, then
print the result of `listTools()`.

### 11.4 Missing API key

**Cause:** The model provider cannot authenticate the request.

**Fix:** Confirm that the environment variable is loaded and that the
key is available to the client process. Do not print the key in logs.

### 11.5 Server logs break stdio communication

**Cause:** Debug output is written to stdout, where the protocol expects
MCP messages.

**Fix:** Write diagnostic logs to stderr.

### 11.6 Forgetting to manage the server lifecycle

The MCP server is a child process in a local stdio setup. The
application should close the adapter/client connection when it is
finished, using the cleanup method supported by the installed adapter
version.

For a long-running application, handle shutdown signals and ensure child
processes are not left running unnecessarily. Check the adapter's
installed-version documentation for its exact cleanup API instead of
guessing a method name.

------------------------------------------------------------------------

## 12. Production engineering considerations

A working local demo is not automatically production-ready. Consider
these areas before deploying:

### Security

-   Keep API keys and credentials outside source control.
-   Validate every tool input on the server.
-   Apply authentication and authorization to sensitive operations.
-   Restrict tools to the minimum permissions required.
-   Treat model-generated arguments and external tool results as
    untrusted data.
-   Add confirmation or approval steps for destructive or high-impact
    actions.

### Reliability

-   Handle server startup failures and connection errors.
-   Add timeouts where supported.
-   Handle tool execution errors without crashing the entire client.
-   Make operations idempotent where practical, especially when retries
    could create duplicate records.
-   Log tool name, execution status, and safe diagnostic context. Avoid
    logging secrets or sensitive user data.

### Maintainability

-   Keep the client focused on orchestration.
-   Keep business logic inside the server or the service layer it calls.
-   Give tools clear names and descriptions.
-   Use precise input schemas with required fields and validation.
-   Avoid exposing a huge number of unrelated tools to one agent when a
    smaller, scoped tool set would work.

### Model compatibility

Not every model integration supports tool calling in the same way. When
switching providers, verify that the selected model and LangChain
integration support the tool-calling features required by your agent.

------------------------------------------------------------------------

## 13. Important mental models

Keep these distinctions clear:

  -----------------------------------------------------------------------
  Concept                             What it means
  ----------------------------------- -----------------------------------
  LLM                                 The model used to interpret
                                      requests and generate responses

  Agent                               The orchestration logic combining a
                                      model and tools

  MCP                                 The protocol for communicating with
                                      external capabilities

  MCP client                          The protocol component connecting
                                      the host to an MCP server

  MCP server                          A process/service exposing tools,
                                      resources, or prompts

  Tool                                A callable capability exposed by a
                                      server

  Adapter                             The integration layer translating
                                      MCP tools into LangChain-compatible
                                      tools

  Transport                           The communication mechanism between
                                      client and server

  Tool discovery                      The process of retrieving available
                                      tool definitions from a server
  -----------------------------------------------------------------------

The most important distinction:

**MCP does not replace LangChain, and LangChain does not replace MCP.**

-   LangChain handles model/agent orchestration in this implementation.
-   MCP standardizes how the application connects to external
    capabilities.
-   The adapter connects those two worlds.

------------------------------------------------------------------------

## 14. Final summary

The complete implementation follows this sequence:

1.  Load the client's environment variables.
2.  Initialize the LLM in the client.
3.  Configure the MCP server process and transport.
4.  Connect to the server through the adapter.
5.  Discover the tools exposed by the server.
6.  Convert those tools into LangChain-compatible tools.
7.  Create an agent using the LLM and tools.
8.  Send user requests to the agent.
9.  Let the agent decide whether a tool call is needed.
10. Execute requested tools through the MCP connection.
11. Return tool results to the model.
12. Return the model's final response to the user.

The architecture gives you flexibility: you can change the LLM provider
or connect additional MCP servers without tightly coupling the server's
business logic to one model provider.

------------------------------------------------------------------------
