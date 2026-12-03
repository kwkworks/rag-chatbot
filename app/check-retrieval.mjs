// 질문 몇 개로 코사인 유사도 상위 10개 청크를 출력한다.
// 사용: node check-retrieval.mjs "질문1" "질문2"
import { readFile } from "node:fs/promises";
import { hybridSearch } from "./src/lib/hybrid.ts";

const BASE = process.env.OLLAMA_URL ?? "http://localhost:11434";
const MODEL = process.env.EMBED_MODEL ?? "embeddinggemma-2:270m";
const docs = JSON.parse(await readFile("public/moducon-docs.json", "utf-8"));
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0); // L2 정규화된 벡터의 내적 = 코사인

const args = process.argv.slice(2);
const hybrid = args.includes("--hybrid");
const thrArg = args.find((a) => a.startsWith("--threshold="));
const kArg = args.find((a) => a.startsWith("--vector-k="));
const vectorK = kArg ? Number(kArg.split("=")[1]) : 10;
const threshold = thrArg ? Number(thrArg.split("=")[1]) : 0.55;

for (const q of args.filter((a) => !a.startsWith("--"))) {
  const res = await fetch(`${BASE}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL, input: q }),
  });
  const qv = (await res.json()).embeddings[0];
  if (hybrid) {
    const r = hybridSearch(q, qv, docs, { weakThreshold: threshold, vectorK });
    console.log(`
[hybrid] 질문: ${q}  (벡터 ${vectorK}개, 1위 벡터 ${r.topVectorScore.toFixed(4)}, 임계값 ${threshold}, ${r.weak ? "근거 약함 경고" : "경고 없음"})`);
    r.hits.forEach((h, i) => console.log(`${String(i + 1).padStart(2)}. ${h.chunk.id} ${h.method.padEnd(6)} ${h.score.toFixed(4)}  ${h.chunk.section}`));
    continue;
  }
  const ranked = docs.map((d) => ({ id: d.id, section: d.section, score: dot(qv, d.vector) }))
    .sort((a, b) => b.score - a.score);
  console.log(`\n질문: ${q}`);
  ranked.slice(0, 10).forEach((r, i) => console.log(`${String(i + 1).padStart(2)}. ${r.id} ${r.score.toFixed(4)}  ${r.section}`));
  if (ranked[10]) console.log(`11. ${ranked[10].id} ${ranked[10].score.toFixed(4)}  ${ranked[10].section}`);
}
