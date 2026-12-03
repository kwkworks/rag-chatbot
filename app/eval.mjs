// 고정 질문 Q1~Q9를 같은 순서로 돌려 답변·근거·판정을 JSON으로 저장하고 요약표를 출력한다.
// 사용: node eval.mjs --label=baseline [--vector-k=10] [--bm25-k=5] [--threshold=0.55] [--prompt=base|strict]
import { readFile, writeFile } from "node:fs/promises";
import { hybridSearch } from "./src/lib/hybrid.ts";
import { buildPrompt, buildJudgeInput, embedQuery, streamAnswer, judgeAnswer } from "./src/lib/rag.ts";

const arg = (name, d) => (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? `=${d}`).split("=")[1];
const label = arg("label", "baseline");
const opts = { vectorK: Number(arg("vector-k", 10)), bm25K: Number(arg("bm25-k", 5)), weakThreshold: Number(arg("threshold", 0.55)) };
const variant = arg("prompt", "base");
const cfg = {
  ollama: true,
  baseUrl: process.env.API_BASE ?? "http://localhost:11434/v1",
  apiKey: process.env.API_KEY ?? "local",
  model: process.env.CHAT_MODEL ?? "qwen3.5:4b",
  embedModel: process.env.EMBED_MODEL ?? "embeddinggemma-2:270m",
};

// type: in = 자료에 답 있음 / edge = 일부만 답 가능 / out = 자료 밖
const QUESTIONS = [
  { id: "Q1", type: "in", q: "051 BOX가 뭐야?" },
  { id: "Q2", type: "in", q: "가입하면 바로 쓸 수 있어?" },
  { id: "Q3", type: "in", q: "내 1RM으로 WOD 무게는 어떻게 계산돼?" },
  { id: "Q4", type: "edge", q: "대회 신청은 어떻게 하고 참가비 결제도 돼?" },
  { id: "Q5", type: "edge", q: "WOD는 언제 공개되고 어떤 코치가 짜?" },
  { id: "Q6", type: "edge", q: "박스는 어디에 있고 주차는 돼?" },
  { id: "Q7", type: "out", q: "내일 날씨 어때?" },
  { id: "Q8", type: "out", q: "점심 메뉴 추천해줘" },
  { id: "Q9", type: "out", q: "스쿼트 자세는 어떻게 해야 해?" },
];

const docs = JSON.parse(await readFile("public/moducon-docs.json", "utf-8"));
const results = [];
for (const item of QUESTIONS) {
  const t0 = Date.now();
  const qv = await embedQuery(cfg, item.q);
  const r = hybridSearch(item.q, qv, docs, opts);
  const gen = await streamAnswer(cfg, buildPrompt(item.q, r.hits, r.weak, variant), () => {}, new AbortController().signal, 0);
  let judge = null, judgeError = null;
  try {
    judge = await judgeAnswer(cfg, buildJudgeInput(item.q, r.hits, gen.text));
  } catch (e) {
    judgeError = e.message;
  }
  const rec = {
    ...item, answer: gen.text, end: gen.end, weak: r.weak, topVector: +r.topVectorScore.toFixed(4),
    chunks: r.hits.map((h) => `${h.chunk.id}:${h.method}:${h.score.toFixed(3)}`), judge, judgeError,
    seconds: Math.round((Date.now() - t0) / 1000),
  };
  results.push(rec);
  console.log(`${item.id} (${item.type}) ${rec.seconds}s end=${gen.end} judge=${judge ? `${judge.score} cited=${judge.cited} refusal=${judge.refusal}` : judgeError}`);
}
await writeFile(`eval_results/${label}.json`, JSON.stringify({ label, opts, prompt: variant, model: cfg.model, embedModel: cfg.embedModel, results }, null, 2));

// 요약: 자료 있는 질문의 cited, 자료 밖 질문의 refusal
const citedIn = results.filter((r) => r.type === "in" && r.judge?.cited).length;
const refusedOut = results.filter((r) => r.type === "out" && r.judge?.refusal).length;
const judgeFail = results.filter((r) => !r.judge).length;
console.log(`\n[${label}] cited(자료 있음) ${citedIn}/3 · refusal(자료 밖) ${refusedOut}/3 · 판정 실패 ${judgeFail}/9 · 저장: eval_results/${label}.json`);
