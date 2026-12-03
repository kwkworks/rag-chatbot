// eval_results/<label>.json 의 Q1~Q9 결과를 화면용 public/demo.json 으로 만든다.
// 사용: node make-demo.mjs [label]   (기본 t0_combo)
import { readFile, writeFile } from "node:fs/promises";

const label = process.argv[2] ?? "t0_combo";
const run = JSON.parse(await readFile(`eval_results/${label}.json`, "utf-8"));
const docs = JSON.parse(await readFile("public/moducon-docs.json", "utf-8"));
const byId = Object.fromEntries(docs.map((d) => [d.id, d]));

const items = run.results.map((r) => ({
  id: r.id, type: r.type, question: r.q, answer: r.answer, weak: r.weak, topVector: r.topVector,
  judge: r.judge, judgeError: r.judgeError,
  hits: r.chunks.map((c) => {
    const [id, method, score] = c.split(":");
    const d = byId[id];
    return { id, method, score: Number(score), section: d.section, text: d.text, url: d.url };
  }),
}));
const demo = {
  recordedAt: "2026-12-03",
  label, model: run.model, embedModel: run.embedModel, opts: run.opts, prompt: run.prompt,
  items,
};
await writeFile("public/demo.json", JSON.stringify(demo));
console.log(`public/demo.json 저장: ${items.length}개 질문 (${label})`);
