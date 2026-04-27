import { generateText } from "ai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { Pinecone } from "@pinecone-database/pinecone";

const VOYAGE_MODEL = "voyage-3";
const TOP_K = 5;

async function embedQuestion(text) {
  const res = await fetch("https://api.voyageai.com/v1/embeddings", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.VOYAGE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ input: [text], model: VOYAGE_MODEL }),
  });

  if (!res.ok) {
    const msg = await res.text();
    throw new Error(`Voyage API ${res.status}: ${msg}`);
  }

  const json = await res.json();
  return json.data[0].embedding;
}

export async function POST(request) {
  try {
    const { question } = await request.json();

    if (!question?.trim()) {
      return Response.json({ error: "question is required" }, { status: 400 });
    }

    const trimmedQuestion = question.trim();

    // Embed the question using the same Voyage model as ingest
    const queryEmbedding = await embedQuestion(trimmedQuestion);

    // Query Pinecone for top 5 most similar chunks
    const pinecone = new Pinecone({ apiKey: process.env.PINECONE_API_KEY });
    const index = pinecone.index(process.env.PINECONE_INDEX);

    const queryResult = await index.query({
      vector: Array.from(queryEmbedding),
      topK: TOP_K,
      includeMetadata: true,
    });

    const sources = (queryResult.matches ?? [])
      .map((match) => {
        const md = match.metadata ?? {};
        return {
          source: md.source ?? null,
          chunkIndex: typeof md.chunkIndex === "number" ? md.chunkIndex : null,
          score: typeof match.score === "number" ? match.score : null,
          text: md.text ?? "",
        };
      })
      .filter((s) => Boolean(s.text));

    if (sources.length === 0) {
      return Response.json(
        { error: "No relevant context found in knowledge base" },
        { status: 404 },
      );
    }

    // Assemble context from retrieved chunks
    const context = sources
      .map((s, i) => `[${i + 1}] ${s.text}`)
      .join("\n\n");

    // Generate Claude response via Vercel AI SDK
    const anthropic = createAnthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });

    const result = await generateText({
      model: anthropic("claude-opus-4-7"),
      system: `You are a helpful assistant that answers questions based on provided context. Answer only using the context below. If the answer is not found in the context, say so clearly.

Context:
${context}`,
      messages: [{ role: "user", content: trimmedQuestion }],
    });

    return Response.json({ answer: result.text, sources });
  } catch (err) {
    console.error("[query] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
