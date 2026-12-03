// 하이브리드 검색: 벡터 상위 N개 + (겹치지 않는) BM25 후보 최대 M개. 브라우저와 Node(check-retrieval)가 같이 쓴다.
export interface DocChunk {
  id: string;
  text: string;
  url: string;
  section: string;
  vector: number[];
}
export interface Hit {
  chunk: DocChunk;
  score: number;
  method: "vector" | "bm25";
}
export interface SearchOptions {
  vectorK?: number; // 벡터로 고를 개수 (기본 10)
  bm25K?: number; // BM25로 더할 최대 개수 (기본 5)
  weakThreshold?: number; // 벡터 1위가 이 값보다 낮으면 근거 약함 (교안 0.55)
}
export interface SearchResult {
  hits: Hit[];
  weak: boolean;
  topVectorScore: number;
}

// 질문 문장에 흔한 말은 BM25에서 뺀다.
const STOPWORDS = new Set([
  "어떻게", "어디", "무엇", "뭐야", "있어", "있나요", "해요", "돼요", "되나요", "인가요", "이야", "에서", "에게",
  "그리고", "하는", "하고", "해서", "입니다", "합니다", "있습니다", "the", "and", "for",
]);

export function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^0-9a-z가-힣]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i], 0); // L2 정규화된 벡터 → 코사인

// 질문 토큰과 본문 토큰이 서로 포함 관계면 일치로 센다 ("가입하면" ↔ "가입", "051" ↔ "051-box")
function matches(q: string, d: string) {
  return d.includes(q) || q.includes(d);
}

export function bm25Scores(query: string, docs: DocChunk[], k1 = 1.5, b = 0.75): number[] {
  const qTokens = [...new Set(tokenize(query))];
  const docTokens = docs.map((d) => tokenize(d.text));
  const avgLen = docTokens.reduce((s, t) => s + t.length, 0) / docs.length || 1;
  return docs.map((_, i) => {
    let score = 0;
    for (const q of qTokens) {
      const tf = docTokens[i].filter((t) => matches(q, t)).length;
      if (tf === 0) continue;
      const df = docTokens.filter((toks) => toks.some((t) => matches(q, t))).length;
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
      score += (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * docTokens[i].length) / avgLen));
    }
    return score;
  });
}

export function hybridSearch(
  query: string,
  queryVector: number[],
  docs: DocChunk[],
  opts: SearchOptions = {},
): SearchResult {
  const { vectorK = 10, bm25K = 5, weakThreshold = 0.55 } = opts;
  const byVector = docs
    .map((chunk) => ({ chunk, score: dot(queryVector, chunk.vector) }))
    .sort((a, b) => b.score - a.score);
  const top = byVector.slice(0, vectorK);
  const topIds = new Set(top.map((h) => h.chunk.id));
  const hits: Hit[] = top.map((h) => ({ ...h, method: "vector" as const }));

  const bm = bm25Scores(query, docs);
  const extra = docs
    .map((chunk, i) => ({ chunk, score: bm[i] }))
    .filter((h) => h.score > 0 && !topIds.has(h.chunk.id))
    .sort((a, b) => b.score - a.score)
    .slice(0, bm25K);
  const max = extra[0]?.score ?? 1; // 추가분 중 최고점으로 나눠 최고점이 1점
  for (const h of extra) hits.push({ chunk: h.chunk, score: h.score / max, method: "bm25" });

  const topVectorScore = byVector[0]?.score ?? 0;
  return { hits, weak: topVectorScore < weakThreshold, topVectorScore };
}
