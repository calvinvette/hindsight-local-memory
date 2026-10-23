<div align="center">

![Hindsight Banner](./hindsight-docs/static/img/hindsight-github-banner.png)

[Documentation](https://hindsight.ai/oss) • [Integrations](https://hindsight.ai/oss/integrations) • [Cookbook](https://hindsight.ai/oss/cookbook) • [Benchmarks](https://benchmarks.hindsight.ai/) • [Paper](https://arxiv.org/abs/2512.12818) • [Hindsight Cloud](https://ui.hindsight.ai)

[![Release](https://github.com/hindsightai/hindsight/actions/workflows/release.yml/badge.svg)](https://github.com/hindsightai/hindsight/actions/workflows/release.yml)
[![Version](https://img.shields.io/pypi/v/hindsight-api?logo=python&logoColor=white&label=version&color=blue)](https://pypi.org/project/hindsight-api/)
[![PyPI Downloads](https://img.shields.io/pypi/dm/hindsight-client?logo=pypi&logoColor=white&label=PyPI&color=blue)](https://pypi.org/project/hindsight-client/)
[![NPM Downloads](https://img.shields.io/npm/dm/%40vectorize-io%2Fhindsight-client?logo=npm&logoColor=white&label=NPM&color=blue)](https://www.npmjs.com/package/@vectorize-io/hindsight-client)
[![Slack Community](https://img.shields.io/badge/Slack-Join%20Community-4A154B?logo=slack)](https://hindsight.ai/slack)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
<br/>
<p align="center">
 <a href="https://www.star-history.com/hindsightai/hindsight"><img src="https://api.star-history.com/badge?repo=hindsightai/hindsight&type=rank" alt="Star History Rank" /> <img src="https://api.star-history.com/badge?repo=vectorize-io/hindsight&type=trending" alt="GitHub Trending Repository of the Day" /></a>
</p>

</div>

---

## What is Hindsight?

Hindsight™ is the [most popular open source agent memory](https://hindsight.ai/oss/blog/2026/12/14/happy-birthday-hindsight) by GitHub stars, built to create smarter agents that learn over time. Most agent memory systems focus on recalling conversation history. Hindsight is focused on making agents that learn, not just remember.

<video src="https://github.com/user-attachments/assets/48eb6efa-01b9-48eb-8ca4-8ef27ead2059" controls></video>

It eliminates the shortcomings of alternative techniques such as RAG and knowledge graph and delivers state-of-the-art performance on long term memory tasks.

> 🆕 **[Vectorize is now Hindsight AI](https://hindsight.ai/blog/vectorize-is-now-hindsight-ai)**: the company behind Hindsight now goes by its name, at [hindsight.ai](https://hindsight.ai). The project stays MIT licensed, now at [github.com/hindsightai](https://github.com/hindsightai). [Read the announcement →](https://hindsight.ai/blog/vectorize-is-now-hindsight-ai)

**Contents**

- [Memory Performance & Accuracy](#memory-performance--accuracy)
- [Quick Start](#quick-start) — [server](#1-start-a-server) · [clients](#2-connect-a-client) · [platforms](#supported-platforms) · [embedded](#python-embedded-no-server-required)
- [Adding Hindsight to Your Agent](#adding-hindsight-to-your-agent) — [LLM Wrapper](#llm-wrapper-2-lines-of-code) · [integrations](#integrations) · [coding agents](#coding-agents) · [MCP](#mcp-server)
- [Core Concepts](#core-concepts) — [memory types](#memory-types) · [retain / recall / reflect](#the-three-operations) · [observations](#observations) · [mental models & pages](#mental-models--pages) · [decision models](#decision-models) · [banks](#memory-banks)
- [Use Cases](#use-cases)
- [Running in Production](#running-in-production)
- [Resources](#resources)

---

## Memory Performance & Accuracy

Hindsight is the most accurate agent memory system ever tested according to benchmark performance. It has achieved state-of-the-art performance on the LongMemEval benchmark, widely used to assess memory system performance across a variety of conversational AI scenarios. The current reported performance of Hindsight and other agent memory solutions as of January 2026 is shown here:

![Overview](./hindsight-docs/static/img/hindsight-benchmarks.png)

> Live, continuously updated results — including per-model accuracy, latency and cost — are published at [benchmarks.hindsight.ai](https://benchmarks.hindsight.ai/).

The benchmark performance data for Hindsight has been independently reproduced by research collaborators at the Virginia Tech [Sanghani Center for Artificial Intelligence and Data Analytics](https://sanghani.cs.vt.edu/) and The Washington Post. Other scores are self-reported by software vendors.

Hindsight is being used in production at Fortune 500 enterprises and by a growing number of AI startups.

---

> 🤖 **Using a coding agent?** Install the Hindsight documentation skill for instant access to docs while you code:
> ```bash
> npx skills add https://github.com/hindsightai/hindsight --skill hindsight-docs
> ```
> Works with Claude Code, Cursor, and other AI coding assistants.

---

## Quick Start

### 1. Start a server

#### Docker (recommended)

```bash
export OPENAI_API_KEY=sk-xxx

docker run -it --pull always --name hindsight --restart unless-stopped -p 8888:8888 -p 9999:9999 \
  -e HINDSIGHT_API_LLM_API_KEY=$OPENAI_API_KEY \
  -v hindsight-data:/home/hindsight/.pg0 \
  images.hindsight.ai/hindsight:latest
```

>API: http://localhost:8888
>UI: http://localhost:9999

Hindsight works with **25+ LLM providers** via `HINDSIGHT_API_LLM_PROVIDER` — hosted (`openai`, `anthropic`, `gemini`, `groq`, `bedrock`, `vertexai`, `minimax`, `deepseek`, `atlas`, `meta`, …), fully local (`ollama`, `lmstudio`, `llamacpp`), any OpenAI-compatible endpoint, and gateways (`litellm`, `litellmrouter`) that reach the rest. Existing subscriptions work too: `openai-codex` (ChatGPT Plus/Pro), `claude-code` (Claude Pro/Max), `cursor` (Cursor) and `github-copilot` (GitHub Copilot) need no API key. See [supported models](https://hindsight.ai/oss/developer/models).

#### Docker (external PostgreSQL)

```bash
export OPENAI_API_KEY=sk-xxx
export HINDSIGHT_DB_PASSWORD=choose-a-password
cd docker/docker-compose
docker compose up
```

> Oracle AI Database is also supported for enterprise deployments with full feature parity. See the [storage documentation](https://hindsight.ai/oss/developer/storage) for details.

#### Bare metal (pip)

```bash
pip install hindsight-api
export HINDSIGHT_API_LLM_API_KEY=sk-xxx

hindsight-api
```

#### Kubernetes (Helm)

```bash
helm install hindsight oci://images.hindsight.ai/charts/hindsight \
  --set api.llm.provider=openai \
  --set api.llm.apiKey=sk-xxx \
  --set postgresql.enabled=true
```

#### Managed (no server)

[Hindsight Cloud](https://hindsight.ai/pricing) is the hosted option: managed infrastructure that scales automatically, plus a dashboard, backups, team collaboration and a 99.9% uptime SLA. Billing is usage-based with free credits to start — no fixed monthly or per-seat fee. Point any client at `https://api.hindsight.ai` with your API key and skip the deployment entirely.

[Compare self-hosted, Cloud and Enterprise →](https://hindsight.ai/pricing) · [Sign up →](https://ui.hindsight.ai)

All options, including Windows and air-gapped setups, are covered in the [installation guide](https://hindsight.ai/oss/developer/installation).

### 2. Connect a client

```bash
pip install hindsight-client -U                                  # Python
npm install @vectorize-io/hindsight-client                        # Node.js / TypeScript
go get github.com/vectorize-io/hindsight/hindsight-clients/go     # Go
curl -fsSL https://hindsight.ai/get-cli | bash          # CLI
```

#### Python

```python
from hindsight_client import Hindsight

client = Hindsight(base_url="http://localhost:8888")

# Retain: Store information
client.retain(bank_id="my-bank", content="Alice works at Google as a software engineer")

# Recall: Search memories
client.recall(bank_id="my-bank", query="What does Alice do?")

# Reflect: Generate disposition-aware response
client.reflect(bank_id="my-bank", query="Tell me about Alice")
```

#### Node.js / TypeScript

```javascript
const { HindsightClient } = require('@vectorize-io/hindsight-client');

const main = async () => {
  const client = new HindsightClient({ baseUrl: 'http://localhost:8888' });

  await client.retain('my-bank', 'Alice loves hiking in Yosemite');

  const results = await client.recall('my-bank', 'What does Alice like?');
  console.log(results);
}

main();
```

Full reference: [Python](https://hindsight.ai/oss/sdks/python) · [Node.js](https://hindsight.ai/oss/sdks/nodejs) · [Go](https://hindsight.ai/oss/sdks/go) · [CLI](https://hindsight.ai/oss/sdks/cli) · [REST API](https://hindsight.ai/oss/api-reference)

### Supported Platforms

| Platform | Docker | Bare Metal (pip) | Embedded DB (pg0) |
|----------|--------|------------------|--------------------|
| **Linux** (x86_64, ARM64) | ✅ | ✅ | ✅ |
| **macOS** (Apple Silicon / arm64) | ✅ | ✅ | ✅ |
| **macOS** (Intel / x86_64) | ✅ | ⚠️ | ✅ |
| **Windows** (x86_64) | ✅ | ✅ | ✅ |

⚠️ Intel Macs: use `hindsight-all-slim` — see the [installation guide](https://hindsight.ai/oss/developer/installation#supported-platforms) for details.

### Python Embedded (no server required)

```bash
pip install hindsight-all -U
```

On Intel (x86_64) Macs, install `hindsight-all-slim` instead — see [Supported Platforms](#supported-platforms).

```python
import os
from hindsight import HindsightServer, HindsightClient

with HindsightServer(
    llm_provider="openai",
    llm_model="gpt-6-luna",
    llm_api_key=os.environ["OPENAI_API_KEY"]
) as server:
    client = HindsightClient(base_url=server.url)
    client.retain(bank_id="my-bank", content="Alice works at Google")
    results = client.recall(bank_id="my-bank", query="Where does Alice work?")
```

A [Node.js equivalent](https://hindsight.ai/oss/sdks/hindsight-all-npm) and a [daemon CLI](https://hindsight.ai/oss/sdks/embed) are also available.

---

## Adding Hindsight to Your Agent

### LLM Wrapper (2 lines of code)

The easiest way to add memory to an existing agent is the LLM Wrapper. Swap your LLM client for a wrapped one — memories are then stored and retrieved automatically on every call, with no other changes to your code.

```bash
pip install hindsight-litellm
```

```python
from openai import OpenAI
from hindsight_litellm import wrap_openai

# Wrap your existing LLM client and you're done.
# Defaults to Hindsight Cloud; pass hindsight_api_url for a self-hosted server.
client = wrap_openai(
    OpenAI(),
    bank_id="user-123",
    hindsight_api_url="http://localhost:8888",
)

# Hindsight recalls relevant memories before the call
# and retains the conversation after it.
response = client.chat.completions.create(
    model="gpt-6-luna",
    messages=[{"role": "user", "content": "What do you know about me?"}],
)
```

`wrap_anthropic()` does the same for the Anthropic SDK, and every setting — bank, recall budget, fact types, reflect instead of recall — can be overridden per call with `hindsight_*` kwargs. LiteLLM sits underneath, so the same integration covers **100+ models**. See the [LiteLLM integration](https://hindsight.ai/oss/sdks/integrations/litellm).

If you need explicit control over *when* memories are stored and recalled, use the [SDKs or REST API](#2-connect-a-client) directly instead.

### Integrations

**60+ integrations** — most need no code changes.

| | |
|---|---|
| **Coding agents** | [Claude Code](https://hindsight.ai/oss/sdks/integrations/claude-code) · [Codex](https://hindsight.ai/oss/sdks/integrations/codex) · [Cursor](https://hindsight.ai/oss/sdks/integrations/cursor) · [GitHub Copilot](https://hindsight.ai/oss/sdks/integrations/github-copilot) · [opencode](https://hindsight.ai/oss/sdks/integrations/opencode) · [Cline](https://hindsight.ai/oss/sdks/integrations/cline) · [Aider](https://hindsight.ai/oss/sdks/integrations/aider) · [Zed](https://hindsight.ai/oss/sdks/integrations/zed) · [Continue](https://hindsight.ai/oss/sdks/integrations/continue) · [Roo Code](https://hindsight.ai/oss/sdks/integrations/roo-code) · [OpenHands](https://hindsight.ai/oss/sdks/integrations/openhands) |
| **Agent frameworks** | [LangGraph / LangChain](https://hindsight.ai/oss/sdks/integrations/langgraph) · [LlamaIndex](https://hindsight.ai/oss/sdks/integrations/llamaindex) · [CrewAI](https://hindsight.ai/oss/sdks/integrations/crewai) · [Pydantic AI](https://hindsight.ai/oss/sdks/integrations/pydantic-ai) · [OpenAI Agents SDK](https://hindsight.ai/oss/sdks/integrations/openai-agents) · [Google ADK](https://hindsight.ai/oss/sdks/integrations/google-adk) · [Agno](https://hindsight.ai/oss/sdks/integrations/agno) · [Strands](https://hindsight.ai/oss/sdks/integrations/strands) · [AutoGen](https://hindsight.ai/oss/sdks/integrations/autogen) · [Microsoft Agent Framework](https://hindsight.ai/oss/sdks/integrations/agent-framework) · [Vercel AI SDK](https://hindsight.ai/oss/sdks/integrations/ai-sdk) · [Haystack](https://hindsight.ai/oss/sdks/integrations/haystack) |
| **No-code / low-code** | [n8n](https://hindsight.ai/oss/sdks/integrations/n8n) · [Zapier](https://hindsight.ai/oss/sdks/integrations/zapier) · [Dify](https://hindsight.ai/oss/sdks/integrations/dify) · [Flowise](https://hindsight.ai/oss/sdks/integrations/flowise) |
| **Apps & tools** | [ChatGPT](https://hindsight.ai/oss/sdks/integrations/chatgpt) · [Perplexity](https://hindsight.ai/oss/sdks/integrations/perplexity) · [Obsidian](https://hindsight.ai/oss/sdks/integrations/obsidian) · [Pipecat](https://hindsight.ai/oss/sdks/integrations/pipecat) · [Vapi](https://hindsight.ai/oss/sdks/integrations/vapi) |

👉 [**Browse all integrations**](https://hindsight.ai/oss/integrations)

### Coding Agents

One package gives CLI coding agents long-term project memory: a per-repo bank built automatically from git history and past sessions, injected into the agent as it starts working, plus curated pages covering architecture, conventions and in-flight work.

```bash
npx @vectorize-io/hindsight-coding-agents install all          # every detected agent, wired natively
npx @vectorize-io/hindsight-coding-agents install claude-code  # or just one
```

Supports Claude Code, Codex CLI, Cursor CLI, GitHub Copilot CLI, opencode, Kilo CLI, Cline CLI, Antigravity CLI, Devin CLI, pi, Prime Agent, Amp, Grok Build and DeepSeek Harness. Ingestion is automatic — there is no setup command. See the [coding agents integration](https://hindsight.ai/oss/sdks/integrations/coding-agents).

### MCP Server

Every server ships a built-in [Model Context Protocol](https://modelcontextprotocol.io/) endpoint, one per bank, enabled by default:

```
http://localhost:8888/mcp/{bank_id}/
```

Point any MCP client at it to expose retain, recall and reflect as tools. See the [MCP server docs](https://hindsight.ai/oss/developer/mcp-server).

---

## Core Concepts

![Overview](./hindsight-docs/static/img/hindsight-overview.webp)

### Memory Types

Most agent memory implementations rely on basic vector search or sometimes use a knowledge graph. Hindsight uses biomimetic data structures to organize agent memories in a way that is more like how human memory works:

- **World facts:** facts about the world ("The stove gets hot")
- **Experiences:** the agent's own experiences ("I touched the stove and it really hurt")
- **Observations:** consolidated, evidence-backed beliefs formed from many memories
- **Mental models:** learned understanding of the agent's world, synthesized from observations and facts

Memories live in **banks**. When memories are added, they are pushed into either the world facts or the experiences pathway, then represented as a combination of entities, relationships, and time series with sparse/dense vector representations to aid in later recall.

### The Three Operations

#### Retain

The `retain` operation is used to push new memories into Hindsight. It tells Hindsight to _retain_ the information you pass in as an input.

```python
client.retain(
    bank_id="my-bank",
    content="Alice got promoted to senior engineer",
    context="career update",
    timestamp="2025-06-15T10:00:00Z",
)
```

Behind the scenes, retain uses an LLM to extract key facts, temporal data, entities, and relationships. It passes these through a normalization process to transform extracted data into canonical entities, time series, and search indexes along with metadata. These representations create the pathways for accurate memory retrieval in the recall and reflect operations.

<video src="https://github.com/user-attachments/assets/0555177d-6635-467d-97cb-9dcddb999b15" controls muted></video>

[Retain docs →](https://hindsight.ai/oss/developer/retain)

#### Recall

The recall operation is used to retrieve memories. These memories can come from any of the memory types (world, experiences, etc.)

```python
client.recall(bank_id="my-bank", query="What does Alice do?")
client.recall(bank_id="my-bank", query="What happened in June?")   # temporal
```

Recall performs 4 retrieval strategies in parallel:
- Semantic: Vector similarity
- Keyword: BM25 exact matching
- Graph: Entity/temporal/causal links
- Temporal: Time range filtering

<video src="https://github.com/user-attachments/assets/1c02eac8-1c5a-4e42-9a00-7201d44975a0" controls muted></video>

The individual results are merged, ordered by relevance using reciprocal rank fusion and a cross-encoder reranking model, then trimmed as needed to fit within the token limit.

[Recall docs →](https://hindsight.ai/oss/developer/retrieval)

#### Reflect

The reflect operation performs a more thorough analysis of existing memories. This allows the agent to form new connections between memories and build a more thorough understanding of its world — or to answer a question that needs deep thinking rather than lookup.

```python
client.reflect(bank_id="my-bank", query="What should I know about Alice?")
```

For example, reflect supports use cases such as:

- An **AI Project Manager** reflecting on what risks need to be mitigated on a project.
- A **Sales Agent** reflecting on why certain outreach messages have gotten responses while others haven't.
- A **Support Agent** reflecting on opportunities where customers have questions not answered by current product documentation.

<video src="https://github.com/user-attachments/assets/1dd8aa20-5ad0-4536-823e-0fadf8051d57" controls muted></video>

[Reflect docs →](https://hindsight.ai/oss/developer/reflect)

### Observations

Retained facts don't stay a flat pile. In the background, Hindsight consolidates related facts into **observations** — deduplicated beliefs the bank has built up over time. Each observation keeps its supporting evidence with exact quotes and a proof count, and is *refined* rather than overwritten when new evidence arrives, so new information strengthens, weakens or extends an existing belief instead of silently replacing it.

[Observations docs →](https://hindsight.ai/oss/developer/observations)

### Mental Models & Pages

A **mental model** is a standing answer to a question about a bank ("What are this user's preferences?"). You define the question once; Hindsight writes the answer, stores it, and rewrites it in the background as the bank learns more. Reading one is a database read — no retrieval, no LLM call — so an agent can boot with a page of settled knowledge instead of rediscovering it every session.

**Pages** are mental models with the mechanics hidden: living documents a bank writes about itself, organized in folders like a wiki, searchable, and projectable onto disk as ordinary markdown. Supply a name and a question; every other decision is a default you can override.

[Mental models →](https://hindsight.ai/oss/developer/mental-models) · [Pages →](https://hindsight.ai/oss/developer/pages)

### Decision Models

Most of what a memory system does between storing and recalling is small judgments: is this fact new, which of these memories matter for the question, could this change a page. A **decision model** answers those directly, with a typed answer instead of text to parse, so Hindsight sends far fewer of them to your LLM. Turn it on and recall, consolidation, reflect and pages use it.

| Model | What it does | Size | License |
|---|---|---|---|
| [`hs-decide-1-flash`](https://huggingface.co/hindsight-ai/hs-decide-1-flash) | Decision model: the judgments inside recall, consolidation, reflect and pages | 0.8B | Apache 2.0 |
| [`hs-rerank-1`](https://huggingface.co/hindsight-ai/hs-rerank-1) | Reranker: orders recalled memories by relevance | 114M | MIT |
| [`hs-embed-1`](https://huggingface.co/hindsight-ai/hs-embed-1) | Embeddings: 384-dimensional vectors for search | 112M | MIT |

All three read eight languages. Run them yourself, or use them hosted on Hindsight Inference:

```bash
hindsight-admin cloud login
export HINDSIGHT_API_DECISION_MODEL_PROVIDER=hindsight
```

[Decision models docs →](https://hindsight.ai/oss/developer/decision-models) · [Launch post →](https://hindsight.ai/oss/blog/2026/11/03/hindsight-models)

### Memory Banks

A **bank** is an isolated memory store — one "brain" for one user, agent, or project. Isolation is strict: no cross-bank leakage. Banks carry background context and **disposition traits** (skepticism, literalism, empathy) that shape how reflect reasons over their memories, and can be created from declarative [bank templates](https://hindsight.ai/oss/developer/api/bank-templates).

Two more things worth knowing:

- **Multilingual by default.** Input language is detected and preserved end to end — facts stay in their original language and entities keep their native script (张伟 stays 张伟, not "Zhang Wei"). [Docs →](https://hindsight.ai/oss/developer/multilingual)
- **Memory Defense.** An opt-in, per-bank policy that scans every retain for secrets and PII against 45 patterns and either redacts the match (`[REDACTED:github_token]`) or blocks the item before it reaches storage. [Docs →](https://hindsight.ai/oss/developer/memory-defense)

---

## Use Cases

Hindsight is built to support conversational AI agents as well as agents that are intended to perform tasks autonomously. The ideal use case for Hindsight are agents that require a blend of these features such as AI employees that need to handle open-ended tasks, change behavior based on user feedback, and learn to perform complex tasks to automate work at a level that approximates a human work. Hindsight can be used with simple AI workflows like those built with n8n and other similar tools, but may be overkill for such applications.

### Per-User Memories and Chat History

One of the simpler use cases you can use Hindsight for is to personalize AI chatbots and other conversational agents by storing and recalling memories associated with individual users.

The requirements for this use case usually look something like this:

![Per-User Memories](./hindsight-docs/static/img/per-user-memory-requirements.png)

<video src="https://github.com/user-attachments/assets/4805e8e1-e7d1-47c6-a4f8-2344a5ec8906" controls></video>

Satisfying these requirements in Hindsight is straightforward. When new user inputs and tool calls are ingested into Hindsight using the retain operation, custom metadata can be used to enrich the new memories. Metadata provides a convenient way to isolate memories that need to be restricted to a given user. Once these are fed into the retain operation, any raw memories and mental models that get created can be filtered when retrieving relevant memories.

![Per-User Memories](./hindsight-docs/static/img/per-user-memory-howto.png)

More patterns in the [Cookbook](https://hindsight.ai/oss/cookbook) and [Best Practices](https://hindsight.ai/oss/best-practices).

---

## Running in Production

| | |
|---|---|
| **Storage** | PostgreSQL + pgvector, or Oracle AI Database 23ai with full feature parity — [storage](https://hindsight.ai/oss/developer/storage) |
| **Configuration** | Hierarchical: global env vars → per-tenant → per-bank — [configuration](https://hindsight.ai/oss/developer/configuration) |
| **Monitoring** | Prometheus metrics and dashboards for LLM calls, tokens and latency — [monitoring](https://hindsight.ai/oss/developer/monitoring) |
| **Operations** | Admin CLI for migrations, bank repair and stuck operations — [admin CLI](https://hindsight.ai/oss/developer/admin-cli) |
| **Events** | Webhooks for retain, consolidation and refresh lifecycle events — [webhooks](https://hindsight.ai/oss/developer/api/webhooks) |
| **Extensibility** | Tenant, auth and storage extension points — [extensions](https://hindsight.ai/oss/developer/extensions) |
| **Managed** | Skip all of it with [Hindsight Cloud](https://hindsight.ai/pricing) — managed, usage-based, 99.9% uptime SLA |

---

## Resources

**Documentation:**
- [Docs](https://hindsight.ai/oss) · [FAQ](https://hindsight.ai/oss/faq) · [Best Practices](https://hindsight.ai/oss/best-practices) · [Cookbook](https://hindsight.ai/oss/cookbook) · [Blog](https://hindsight.ai/oss/blog)
- [Paper](https://arxiv.org/abs/2512.12818) · [Benchmarks](https://benchmarks.hindsight.ai/) · [RAG vs Memory](https://hindsight.ai/oss/developer/rag-vs-hindsight)

**Clients:**
- [Python](https://hindsight.ai/oss/sdks/python) · [Node.js](https://hindsight.ai/oss/sdks/nodejs) · [Go](https://hindsight.ai/oss/sdks/go) · [CLI](https://hindsight.ai/oss/sdks/cli) · [REST API](https://hindsight.ai/oss/api-reference)

**Community:**
- [Slack](https://hindsight.ai/slack)
- [GitHub Issues](https://github.com/hindsightai/hindsight/issues)

---

## Star History

[![Star History Chart](https://api.star-history.com/chart?repos=hindsightai/hindsight&type=date&legend=top-left)](https://www.star-history.com/?repos=hindsightai%2Fhindsight&type=date&legend=top-left)

---

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

MIT — see [LICENSE](./LICENSE)

---

Built by [Hindsight AI](https://hindsight.ai) <img src="https://umami-pixel.chris-latimer.workers.dev/?id=a8b043e6-6964-454d-80df-69b69d3f0d50&host=github.com&url=/vectorize-io/hindsight" width="1" height="1" alt="" />


## Hindsight Local Memory

A local-first, air-gap-friendly memory node for agentic systems. The project is designed to run locally with SQLite as the durable source of truth, optional `sqlite-vec` for vector search, and optional FalkorDB Lite as a graph query projection. For connected deployments, the intended server-side direction is compatible with Databricks Agent Bricks: translate local conversation history to Agent Sessions and let the managed memory pipeline produce Agent Memory, while retaining SQLite as the local authority.

### Goals

- Local memory for field units, laptops, labs, edge boxes, and disconnected environments.
- Durable append-only sync log for later translation and delivery to a server-side memory system.
- Deterministic IDs for documents, chunks, entities, claims, embeddings, and graph edges.
- Local vector retrieval through SQLite, with graceful fallback if `sqlite-vec` is unavailable.
- Optional graph projection into FalkorDB Lite.
- Reusable agent and skill specs for other projects.

### Architecture

```text
Field Unit
  SQLite
    documents
    chunks
    embeddings
    entities
    claims
    graph_edges
    sync_events
    tombstones

  Optional sqlite-vec
    vector index tables

  Optional FalkorDB Lite
    graph projection of entities, claims, chunks, and provenance

  Agent Runtime
    ingest -> extract -> embed -> store -> project -> retrieve -> sync bundle
```

### Connected deployment direction

The local node remains independently usable and authoritative when offline.
When connected, a future adapter should translate ordered local conversation
items to Agent Bricks Agent Sessions and use the Agent Bricks memory pipeline
to derive server-side Agent Memory. Do not treat Hindsight documents or raw
events as direct equivalents of managed memory entries, or write directly to
Lakebase tables in place of the supported Agent Bricks interfaces. Keep
delivery retryable and idempotent, and define a single owner for long-term
memory consolidation to avoid duplicate or conflicting memories.

This integration is a design direction, not a feature currently implemented.
See the [sync and Agent Bricks compatibility design](./docs/sync-design.md) and
the [Agent Bricks comparison](./docs/AGENTBRICKS_COMPARISON.md) for the data
mapping, delivery requirements, and implementation gaps.

### Quick Start

```bash
cd hindsight-local-memory
python -m venv .venv
source .venv/bin/activate
pip install -e .[dev]
python scripts/init_db.py --db ./.hindsight/agent-mem.db
python examples/basic_ingest.py
```

The project works without `sqlite-vec` or FalkorDB installed. Those integrations are isolated behind adapters so you can add them later.

### Install From GitHub

Use the installer directly from raw GitHub content:

```bash
curl -fsSL https://raw.githubusercontent.com/calvinvette/hindsight-local-memory/main/scripts/install-hindsight.sh | bash
```

```bash
wget -qO- https://raw.githubusercontent.com/calvinvette/hindsight-local-memory/main/scripts/install-hindsight.sh | bash
```

The installer prompts for:

- Install variant: `node` or `python`.
- Install target: project-local (`npm install`), local virtualenv (`python -m venv` + `pip install`), or global (`npm -g` / system `pip`).
- Memory mode: `project` or `global`.

You can run non-interactively with environment variables:

```bash
HINDSIGHT_INSTALL_VARIANT=python \
HINDSIGHT_INSTALL_TARGET=venv \
HINDSIGHT_MEMORY_MODE=project \
curl -fsSL https://raw.githubusercontent.com/calvinvette/hindsight-local-memory/main/scripts/install-hindsight.sh | bash
```

```bash
HINDSIGHT_INSTALL_VARIANT=node \
HINDSIGHT_INSTALL_TARGET=global \
HINDSIGHT_MEMORY_MODE=global \
wget -qO- https://raw.githubusercontent.com/calvinvette/hindsight-local-memory/main/scripts/install-hindsight.sh | bash
```

Variant command lines:

- Node (project): `npm install --save hindsight-local-memory`
- Node (global): `npm install -g hindsight-local-memory`
- Python wheel (local venv): `python3 -m venv .venv && . .venv/bin/activate && python -m pip install "https://github.com/calvinvette/hindsight-local-memory/releases/download/v0.1.0/hindsight_local_memory-0.1.0-py3-none-any.whl"`
- Python wheel (global): `python3 -m pip install "https://github.com/calvinvette/hindsight-local-memory/releases/download/v0.1.0/hindsight_local_memory-0.1.0-py3-none-any.whl"`

If your wheel URL differs, set `HINDSIGHT_PYTHON_WHL_URL` before running the installer.

### CLI

```bash
agent-mem init --db ./.hindsight/agent-mem.db
agent-mem ingest --db ./.hindsight/agent-mem.db --text "Calvin is designing a local-first memory system."
agent-mem search --db ./.hindsight/agent-mem.db --query "local memory system"
agent-mem export-sync --db ./.hindsight/agent-mem.db --out ./sync-bundle.jsonl
```

### MCP Interface

The package now includes an MCP stdio server binary:

```bash
agent-mem-mcp
```

This server supports the stateless MCP protocol release `2026-07-28`.

- No session handshake is required.
- Clients can optionally call `server/discover` to fetch capabilities and supported protocol versions.
- `tools/list` includes cache hints (`ttlMs` and `cacheScope`).
- Legacy `initialize` is still accepted for backward compatibility.

The MCP tools include:

- `memory_config`
- `memory_init`
- `memory_remember`
- `memory_search`
- `memory_graph_query`
- `memory_capture_editor_state`
- `memory_capture_debugger_state`
- `memory_relate`
- `memory_export_sync`
- `memory_import_sync`

Each tool accepts optional `memory_scope` (`project` or `global`), `project_root`, and `db_path` to support multi-agent setups sharing either one global DB or one DB per project.

Editor captures store typed editor/workspace/session metadata and optional
user-selected text. Debugger captures store typed session state and bounded
stack-frame metadata; variable values and debug-console contents are not
accepted. Capture records are local and can be searched when selected text is
included. Graph queries are read-only and bound traversal depth and result
count.

### Local JSON Bridge

For integrations where MCP is unavailable or disabled by policy, the CLI
provides a separate line-delimited JSON interface over the same HLM library
and SQLite store:

```bash
agent-mem bridge
```

Send one JSON request per line. Each response contains the matching `id`, the
bridge version (`hindsight.json-bridge.v1`), and either `result` or `error`.
Requests may include the same version to fail fast on incompatible versions.
Call `memory.capabilities` first: it returns the bridge and package versions,
the supported method list, and the size limits, so a client can adapt to older
or newer HLM installs. Request lines larger than 2 MiB are rejected without
being buffered.

The supported methods are `memory.capabilities`, `memory.config`,
`memory.search`, `memory.remember`, `memory.relate`, `memory.graph_query`,
`memory.capture_editor_state`, `memory.capture_debugger_state`,
`memory.list_captures`, `memory.get_capture`, `memory.delete_capture`,
`memory.delete_document`, `memory.import_chat_export`,
`memory.list_chat_conversations`, and `memory.delete_chat_conversation`.
Search, list, and get results are truncated per item
(2000 characters by default, adjustable with `max_chars`) and flag
`text_truncated` or `content_truncated`. Deleting a capture or document removes
its chunks, search-index rows, embeddings, graph edges, and the content copies
in the local sync log, and leaves a content-free tombstone and `forget` event so
a later sync can propagate the deletion. Delete and list operations are
intentionally not exposed as MCP tools. For example:

```json
{"id":1,"method":"memory.graph_query","params":{"seed_id":"entity_123","depth":2,"limit":25}}
```

The bridge is a non-MCP local process interface, not a policy bypass. It still
requires authorization to launch the HLM executable and access its configured
local database. Follow the environment's approved extension/process and data
handling policies.

New database files are created readable only by their owner (`0600`) inside
`0700` directories; existing files are never modified, and `memory.config`
reports a `db_permissions` summary so a client can warn about a shared database.

### Importing VS Code chat exports

`agent-mem import-chat --file <export.json>` (or the `memory.import_chat_export`
bridge method) ingests a file written by VS Code's **Chat: Export Chat...**
command. It is user-initiated and reads only that file, which must be inside the
system temp directory or a directory listed in `HINDSIGHT_IMPORT_DIRS`
(`os.pathsep`-separated).

Turns are keyed by their `requestId`, so re-importing a longer export of the
same conversation adds only new turns. Each run reports `new`, `unchanged`,
`revised` (content changed, for example an in-progress final turn), and `missing`
(stored turns absent from this export, which are reported and never deleted).
Use `--dry-run` (or `dry_run` with `preview_chars`) to preview without writing.
Common secret patterns are redacted by default (`--no-redact` disables this);
this is defense in depth, not a guarantee. Reasoning blocks are excluded unless
`--include-thinking` is set, and tool calls are recorded as short summaries
(`--no-tool-calls` omits them). Imported conversations can be removed with
`memory.delete_chat_conversation`.

### VS Code extension

The `extension/` directory holds a TypeScript VS Code extension that talks to
HLM only through the local JSON bridge, so it works where MCP is disabled or
gated by policy. It provides read-only `hlm_memory_search` and confirmed
`hlm_memory_remember` Language Model Tools, commands to save a selection or
note, and an export-and-import flow for Copilot chats (dry-run preview, consent,
redaction). Capture and chat import are off by default.

```bash
cd extension
npm install
npm test                 # build + unit tests (+ real-bridge test if .venv exists)
npx vsce package         # produces a .vsix
```

See [docs/VSCODE_EXTENSION_PLAN.md](docs/VSCODE_EXTENSION_PLAN.md) for design,
settings, and phase status.

### Environment Variables

The CLI and library honor the `HINDSIGHT_DB` environment variable as a convenience for locating the SQLite file. Precedence for the database path is:

- CLI `--db` argument (highest priority)
- `HINDSIGHT_DB` environment variable
- Scope-aware default from `HINDSIGHT_MEMORY_SCOPE`:
  - `project` (default): `./.hindsight/agent-mem.db` under the active project root
  - `global`: `~/.hindsight/agent-mem.db`

Optional scope controls:

- `HINDSIGHT_MEMORY_SCOPE`: `project` or `global`
- `HINDSIGHT_PROJECT_ROOT`: explicit root used when scope is `project`
- `HINDSIGHT_GLOBAL_HOME`: explicit directory used when scope is `global`

Examples:

- Use an environment variable so commands don't need `--db` every time:

```bash
export HINDSIGHT_DB=./.hindsight/agent-mem.db
agent-mem ingest --text "Note saved via env var"
```

- Override the environment with an explicit CLI argument:

```bash
export HINDSIGHT_DB=./.hindsight/agent-mem.db
agent-mem ingest --db ./other/agent-mem.db --text "This goes to other/agent-mem.db"
```

Notes:

- The `agent-mem init` / `agent-mem ingest` / `agent-mem search` and sync commands will resolve the DB path using the precedence above.
- Library classes such as `SQLiteMemoryStore` also fall back to `HINDSIGHT_DB` when a path is not supplied programmatically.

### Optional Integrations: sqlite-vec and FalkorDB

This project ships lightweight adapters for two optional integrations: `sqlite-vec` (local vector indexing) and FalkorDB (graph projection). They are optional extras and are not required for the core functionality.

Install the extras via pip:

```bash
pip install -e .[falkordb]
pip install -e .[sqlite-vec]
```

Notes:

- `sqlite-vec` is an SQLite extension that may require platform-specific build or a prebuilt binary. The code includes a fallback which stores embeddings as JSON in the database and performs a naive in-Python similarity search when the extension is not available.
- FalkorDB projection requires a running FalkorDB instance and the `falkordb` Python client; see the FalkorDB docs for startup instructions. The adapter will raise a helpful error if the client library is not installed.



### Directory Layout

```text
src/hindsight_local/
  ids.py                 deterministic content IDs
  models.py              dataclasses for memory objects
  cli.py                 command line interface
  storage/sqlite_store.py durable local store
  storage/vector_store.py vector abstraction and fallback
  graph/falkordb_projection.py optional graph projection
  sync/events.py         append-only sync event model
  sync/bundles.py        import/export bundles
  agent/memory_agent.py  reusable memory agent façade

agents/
  hindsight-memory-agent.md

skills/hindsight-memory/
  SKILL.md
```

### Design Notes

SQLite is the authoritative local store. FalkorDB Lite should be treated as a projection/index, not the only durable copy of the graph. Sync is event-sourced: field nodes export signed or hash-addressed memory events instead of trying to replicate graph databases directly.

### Next Steps

- Add real embedding provider adapters.
- Add sqlite-vec virtual table support once pinned to your target sqlite-vec version.
- Add FalkorDB Lite connection/runtime bootstrap.
- Add conflict adjudication policies and trust scoring.
- Add master ingest adapters for PostgreSQL/pgvector and Neo4j.
