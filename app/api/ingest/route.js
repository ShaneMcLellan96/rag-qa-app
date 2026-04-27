import { NextResponse } from 'next/server';
import { PDFParse } from 'pdf-parse';
import { Pinecone } from '@pinecone-database/pinecone';

const CHUNK_SIZE = 500;
const CHUNK_OVERLAP = 50;
const VOYAGE_MODEL = 'voyage-3';
const UPSERT_BATCH_SIZE = 100;

function chunkText(text) {
  const chunks = [];
  const stride = CHUNK_SIZE - CHUNK_OVERLAP;
  for (let i = 0; i < text.length; i += stride) {
    chunks.push(text.slice(i, i + CHUNK_SIZE));
    if (i + CHUNK_SIZE >= text.length) break;
  }
  return chunks;
}

async function embedBatch(texts) {
  const res = await fetch('https://api.voyageai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.VOYAGE_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ input: texts, model: VOYAGE_MODEL }),
  });

  if (!res.ok) {
    const msg = await res.text();
    throw new Error(`Voyage API ${res.status}: ${msg}`);
  }

  const json = await res.json();
  return json.data.map((item) => item.embedding);
}

export async function POST(request) {
  try {
    console.log('[ingest] Request received');

    const formData = await request.formData();
    const file = formData.get('file');
    if (!file) {
      return NextResponse.json({ error: 'No file field in form data' }, { status: 400 });
    }

    console.log(`[ingest] File: "${file.name}" (${file.size} bytes)`);

    // Convert Web API File → Buffer for pdf-parse
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Extract text
    console.log('[ingest] Parsing PDF...');
    const parser = new PDFParse({ data: buffer });
    const { text } = await parser.getText();
    await parser.destroy();
    console.log(`[ingest] Extracted ${text.length} characters`);

    if (!text.trim()) {
      return NextResponse.json({ error: 'No text found in PDF' }, { status: 422 });
    }

    // Split into overlapping chunks
    const chunks = chunkText(text.trim());
    console.log(`[ingest] Split into ${chunks.length} chunks (~${CHUNK_SIZE} chars, ${CHUNK_OVERLAP} overlap)`);

    // Embed — Voyage allows up to 128 inputs per request, batch conservatively at 50
    const EMBED_BATCH = 50;
    const allEmbeddings = [];
    for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
      const batch = chunks.slice(i, i + EMBED_BATCH);
      console.log(`[ingest] Embedding chunks ${i + 1}–${i + batch.length} of ${chunks.length}...`);
      const embeddings = await embedBatch(batch);
      allEmbeddings.push(...embeddings);
    }
    console.log(`[ingest] Generated ${allEmbeddings.length} embeddings (dim=${allEmbeddings[0].length})`);

    // Build Pinecone records
    const sourceName = file.name;
    const records = chunks.map((chunk, i) => ({
      id: `${sourceName}-chunk-${i}`,
      values: allEmbeddings[i],
      metadata: { text: chunk, source: sourceName, chunkIndex: i },
    }));

    // Upsert in batches
    const pinecone = new Pinecone({ apiKey: process.env.PINECONE_API_KEY });
    const index = pinecone.index(process.env.PINECONE_INDEX);

    console.log('[ingest] Sample record:', JSON.stringify(records[0], null, 2));

    for (let i = 0; i < records.length; i += UPSERT_BATCH_SIZE) {
      const batch = records.slice(i, i + UPSERT_BATCH_SIZE).map(r => ({
  id: r.id,
  values: Array.from(r.values),
  metadata: r.metadata
}));
console.log('[ingest] Batch length:', batch.length);
console.log('[ingest] values is array:', Array.isArray(batch[0].values));
await index.upsert(batch);
    }

    console.log(`[ingest] Done. Upserted ${records.length} vectors for "${sourceName}"`);
    return NextResponse.json({ success: true, file: sourceName, chunks: records.length });

  } catch (err) {
    console.error('[ingest] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
