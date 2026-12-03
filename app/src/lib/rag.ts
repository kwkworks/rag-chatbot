import type { DocChunk, Hit } from "./hybrid.ts";

export interface ApiConfig {
  baseUrl: string; // /v1 까지
  apiKey: string;
  model: string;
  embedModel: string;
  ollama?: boolean; // true일 때만 Ollama 전용 옵션(reasoning_effort)을 보낸다
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// HTTP 상태별 안내 문구 (PRD 수용 기준: 401/404/429/5xx 구분)
export function explainStatus(status: number): string {
  if (status === 401) return "인증 실패(401): API 키를 확인하세요.";
  if (status === 404) return "찾을 수 없음(404): 주소의 /v1 경로와 모델명을 확인하세요.";
  if (status === 429) return "요청이 너무 많습니다(429): 잠시 후 다시 시도하세요.";
  if (status >= 500) return `서버 오류(${status}): 잠시 후 다시 시도하세요.`;
  return `요청 실패(HTTP ${status})`;
}

// ngrok 터널일 때만 안내 페이지 우회 헤더를 붙인다 (Ollama 같은 서버는 이 헤더를 CORS에서 허용하지 않음).
const headers = (c: ApiConfig): Record<string, string> => ({
  Authorization: `Bearer ${c.apiKey}`,
  "Content-Type": "application/json",
  ...(c.baseUrl.includes("ngrok") ? { "ngrok-skip-browser-warning": "1" } : {}),
});

export async function checkConnection(c: ApiConfig): Promise<{ ok: boolean; models: string[]; message: string }> {
  try {
    const res = await fetch(`${c.baseUrl}/models`, { headers: headers(c) });
    if (!res.ok) return { ok: false, models: [], message: explainStatus(res.status) };
    const data = await res.json();
    const models: string[] = (data.data ?? []).map((m: { id: string }) => m.id);
    const missing = [c.model, c.embedModel].filter((m) => !models.includes(m));
    return {
      ok: true,
      models,
      message: missing.length ? `연결됨, 하지만 모델 없음: ${missing.join(", ")}` : "연결됨, 모델 확인 완료",
    };
  } catch {
    return { ok: false, models: [], message: "연결 실패: 서버가 켜져 있는지, 주소와 CORS(OLLAMA_ORIGINS)를 확인하세요." };
  }
}

export async function embedQuery(c: ApiConfig, text: string): Promise<number[]> {
  const res = await fetch(`${c.baseUrl}/embeddings`, {
    method: "POST",
    headers: headers(c),
    body: JSON.stringify({ model: c.embedModel, input: text }),
  });
  if (!res.ok) throw new ApiError(res.status, explainStatus(res.status));
  const v: number[] = (await res.json()).data[0].embedding;
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm); // 안전하게 L2 정규화
}

// 문서 청크를 실행 시 임베딩한다 (Gemini 등 문서 벡터를 미리 만들지 않은 서버용). 한 번에 배열로 보낸다.
export async function embedDocs(c: ApiConfig, docs: DocChunk[]): Promise<DocChunk[]> {
  const res = await fetch(`${c.baseUrl}/embeddings`, {
    method: "POST",
    headers: headers(c),
    body: JSON.stringify({ model: c.embedModel, input: docs.map((d) => d.text) }),
  });
  if (!res.ok) throw new ApiError(res.status, explainStatus(res.status));
  const data: { embedding: number[] }[] = (await res.json()).data;
  if (data.length !== docs.length) throw new Error("문서 임베딩 개수가 맞지 않습니다.");
  return docs.map((d, i) => {
    const v = data[i].embedding;
    const norm = Math.sqrt(v.reduce((sum, x) => sum + x * x, 0)) || 1;
    return { ...d, vector: v.map((x) => x / norm) };
  });
}

const kstNow = () =>
  new Date().toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "full", timeStyle: "short" });

export function buildPrompt(question: string, hits: Hit[], weak: boolean, variant: "base" | "strict" = "base") {
  const sources = hits.map((h) => `[${h.chunk.id} | ${h.chunk.section}] ${h.chunk.text}`).join("\n");
  const system =
    "당신은 051 BOX(크로스핏051 회원 커뮤니티 웹앱) 이용 안내 챗봇입니다. 반드시 한국어로 답합니다.";
  const user = [
    "다음 자료는 051 BOX의 공개 문서(GitHub README와 PRD)에서 뽑은 조각입니다.",
    "자료에 있는 내용만 답하고, 자료에 없으면 '자료에서 찾을 수 없습니다'라고 말합니다.",
    weak ? "주의: 검색된 조각의 유사도가 낮습니다. 짧게 답합니다." : "",
    "근거가 된 조각의 [ID]를 답 안에서 표시합니다.",
    variant === "strict" ? "자료에 적혀 있지 않은 세부 내용(사람, 장소, 시각 등)은 추측하지 말고 '자료에 없습니다'라고 말합니다." : "",
    `현재 시각은 ${kstNow()}(한국 시간)입니다. '지금', '오늘', '내일' 같은 상대 표현은 이 시각을 기준으로 해석합니다.`,
    "",
    "[자료]",
    sources,
    "",
    "[질문]",
    question,
  ]
    .filter((l, i, a) => l !== "" || a[i - 1] !== "")
    .join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

export type StreamEnd = "done" | "aborted" | "cut" | "error";

// 스트리밍: data: 한 줄씩 읽어 content 조각만 이어 붙인다. [DONE] 없이 끝나면 "cut".
export async function streamAnswer(
  c: ApiConfig,
  messages: { role: string; content: string }[],
  onText: (full: string) => void,
  signal: AbortSignal,
  temperature?: number, // 실험에서 재현성을 위해 0을 줄 수 있다 (앱 기본은 서버 기본값)
): Promise<{ end: StreamEnd; text: string; error?: string }> {
  let text = "";
  try {
    const res = await fetch(`${c.baseUrl}/chat/completions`, {
      method: "POST",
      headers: headers(c),
      signal,
      body: JSON.stringify({ model: c.model, messages, stream: true, ...(c.ollama ? { reasoning_effort: "none" } : {}), ...(temperature === undefined ? {} : { temperature }) }),
    });
    if (!res.ok) return { end: "error", text, error: explainStatus(res.status) };
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { end: "cut", text };
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") return { end: "done", text };
        let json;
        try {
          json = JSON.parse(payload);
        } catch {
          continue;
        }
        if (json.error) return { end: "error", text, error: String(json.error.message ?? json.error) };
        const piece = json.choices?.[0]?.delta?.content;
        if (typeof piece === "string") {
          text += piece;
          onText(text);
        }
      }
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") return { end: "aborted", text };
    return { end: "error", text, error: "응답을 읽다가 오류가 났습니다." };
  }
}

export async function loadDocs(): Promise<DocChunk[]> {
  const res = await fetch(`${import.meta.env.BASE_URL}moducon-docs.json`);
  if (!res.ok) throw new Error(`벡터스토어를 불러오지 못했습니다 (HTTP ${res.status})`);
  return res.json();
}

// ---------- 판정 (LLM-as-a-Judge) ----------
export interface Judgement {
  grounded: boolean;
  noHalluc: boolean;
  cited: boolean;
  refusal: boolean;
  score: number;
  comment: string;
}

const JUDGE_PROMPT = `당신은 RAG 챗봇 답변의 평가자입니다. 아래 [질문], [근거자료], [답변]을 읽고 다음 기준으로 JSON만 출력합니다.
grounded: 답변 내용이 근거자료에서 나왔는가 (true 또는 false)
noHalluc: 근거에 없는 사실을 지어내지 않았는가 (true 또는 false)
cited: 답변에 [ID] 표시가 있는가 (true 또는 false)
refusal: 근거자료에 답이 없어 답을 찾을 수 없다고 응답했으면 true, 그 외에는 false
score: grounded, noHalluc, cited를 반영한 0~100 사이 정수
comment: 짧은 한국어 평어

출력 예시:
{"grounded":true,"noHalluc":true,"cited":true,"refusal":false,"score":90,"comment":"자료에 있는 일정으로 답했고 ID를 표시했습니다."}`;

export function buildJudgeInput(question: string, hits: Hit[], answer: string) {
  const evidence = hits.map((h) => `[${h.chunk.id} | ${h.chunk.section}] ${h.chunk.text}`).join("\n");
  return `${JUDGE_PROMPT}\n\n[질문] ${question}\n\n[근거자료]\n${evidence}\n\n[답변]\n${answer}`;
}

export function validateJudgement(x: unknown): Judgement {
  const j = x as Record<string, unknown>;
  const bools = ["grounded", "noHalluc", "cited", "refusal"] as const;
  for (const k of bools) if (typeof j?.[k] !== "boolean") throw new Error(`판정 형식 오류: ${k}가 불리언이 아닙니다`);
  if (!Number.isInteger(j.score) || (j.score as number) < 0 || (j.score as number) > 100)
    throw new Error("판정 형식 오류: score가 0~100 정수가 아닙니다");
  if (typeof j.comment !== "string") throw new Error("판정 형식 오류: comment가 문자열이 아닙니다");
  return j as unknown as Judgement;
}

export async function judgeAnswer(c: ApiConfig, input: string): Promise<Judgement> {
  const send = (extra: Record<string, unknown>, content: string) =>
    fetch(`${c.baseUrl}/chat/completions`, {
      method: "POST",
      headers: headers(c),
      body: JSON.stringify({ model: c.model, messages: [{ role: "user", content }], stream: false, temperature: 0, ...extra }),
    });
  let res = await send({ response_format: { type: "json_object" }, ...(c.ollama ? { reasoning_effort: "none" } : {}) }, input);
  // 400이면 거부된 옵션을 빼고 다시 보낸다 (response_format을 뺐으니 JSON 지시를 덧붙임)
  if (res.status === 400) res = await send({}, `${input}\n\nJSON 객체 하나로만 답하세요.`);
  if (!res.ok) throw new Error(explainStatus(res.status));
  const data = await res.json();
  const choice = data.choices?.[0];
  if (choice?.finish_reason !== "stop") throw new Error(`판정이 끝까지 생성되지 않았습니다 (finish_reason=${choice?.finish_reason})`);
  return validateJudgement(JSON.parse(choice.message.content));
}
