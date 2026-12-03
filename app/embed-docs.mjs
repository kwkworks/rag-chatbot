// chunks.json 에 768차원 vector 를 붙여 moducon-docs.json(=docs 벡터스토어) 으로 저장한다.
// 사용: node embed-docs.mjs   (Ollama 실행 중이어야 함. 주소/모델은 환경변수로 바꿀 수 있음)
import { readFile, writeFile } from "node:fs/promises";

const BASE = process.env.OLLAMA_URL ?? "http://localhost:11434";
const MODEL = process.env.EMBED_MODEL ?? "embeddinggemma-2:270m";
const DIM = 768;

const chunks = JSON.parse(await readFile("public/chunks.json", "utf-8"));
const out = [];
for (const [i, c] of chunks.entries()) {
  const res = await fetch(`${BASE}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL, input: c.text }),
  });
  if (!res.ok) throw new Error(`${c.id}: HTTP ${res.status}`);
  const vector = (await res.json()).embeddings[0];
  if (vector.length !== DIM || !vector.every(Number.isFinite)) throw new Error(`${c.id}: 벡터 이상`);
  const norm = Math.sqrt(vector.reduce((s, x) => s + x * x, 0));
  console.log(`[${i + 1}/${chunks.length}] ${c.id} dim=${vector.length} L2=${norm.toFixed(4)}`);
  out.push({ id: c.id, text: c.text, url: c.url, section: c.section, vector });
}
await writeFile("public/moducon-docs.json", JSON.stringify(out));
console.log(`저장 완료: public/moducon-docs.json (${out.length}개, 모델 ${MODEL})`);
