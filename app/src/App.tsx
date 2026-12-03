import { useEffect, useRef, useState } from "react";
import "./App.css";
import Demo from "./Demo.tsx";
import { AnswerView, JudgeView } from "./components.tsx";
import { hybridSearch, type DocChunk, type Hit } from "./lib/hybrid.ts";
import {
  buildJudgeInput, buildPrompt, checkConnection, embedDocs, embedQuery, judgeAnswer, loadDocs, streamAnswer,
  type ApiConfig, type Judgement, type StreamEnd,
} from "./lib/rag.ts";

// 서버 프리셋. gemini 는 방문자가 자기 키를 입력하는 확장 모드(문서를 실행 시 임베딩, 점수 분포 미보정).
const PRESETS = {
  ollama: { baseUrl: "http://localhost:11434/v1", model: "qwen3.5:4b", embedModel: "embeddinggemma-2:270m", ollama: true, runtimeEmbed: false },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash", embedModel: "gemini-embedding-001", ollama: false, runtimeEmbed: true },
  custom: { baseUrl: "", model: "", embedModel: "", ollama: false, runtimeEmbed: true },
} as const;
type PresetKey = keyof typeof PRESETS;
const saved = (k: string, d: string) => localStorage.getItem(k) ?? d;
// 실험(eval_results/t0_combo)으로 채택한 설정: 이 임베딩 모델은 점수가 0.65~0.85에 몰려 교안의 0.55는 무의미하다.
const WEAK_THRESHOLD = 0.75;

export default function App() {
  // 주소·모델명만 localStorage에 저장하고, 키는 저장하지 않는다.
  const [tab, setTab] = useState<"demo" | "live">("demo");
  const [preset, setPreset] = useState<PresetKey>(saved("preset", "ollama") as PresetKey);
  const [baseUrl, setBaseUrl] = useState(saved("baseUrl", PRESETS.ollama.baseUrl));
  const [model, setModel] = useState(saved("model", PRESETS.ollama.model));
  const [embedModel, setEmbedModel] = useState(saved("embedModel", PRESETS.ollama.embedModel));
  const [apiKey, setApiKey] = useState(preset === "ollama" ? "local" : "");
  const [runtimeEmbed, setRuntimeEmbed] = useState(PRESETS[preset].runtimeEmbed);
  const [threshold, setThreshold] = useState(WEAK_THRESHOLD);
  const [embedding, setEmbedding] = useState("");
  const [embeddedAtRuntime, setEmbeddedAtRuntime] = useState(false);
  const [conn, setConn] = useState<{ ok: boolean; message: string } | null>(null);
  const [docs, setDocs] = useState<DocChunk[]>([]);
  const [docsError, setDocsError] = useState("");
  const [question, setQuestion] = useState("");
  const [stage, setStage] = useState<"idle" | "embedding" | "searching" | "generating">("idle");
  const [answer, setAnswer] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [weak, setWeak] = useState(false);
  const [topVector, setTopVector] = useState(0);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [judge, setJudge] = useState<Judgement | null>(null);
  const [judgeError, setJudgeError] = useState("");
  const [judging, setJudging] = useState(false);
  const [judgeInput, setJudgeInput] = useState("");
  const [feedback, setFeedback] = useState<"up" | "down" | null>(null);
  const [copied, setCopied] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const config = (): ApiConfig => ({ baseUrl: baseUrl.replace(/\/$/, ""), apiKey, model, embedModel, ollama: preset === "ollama" });

  const choosePreset = (k: PresetKey) => {
    setPreset(k);
    setBaseUrl(PRESETS[k].baseUrl || baseUrl);
    setModel(PRESETS[k].model || model);
    setEmbedModel(PRESETS[k].embedModel || embedModel);
    setRuntimeEmbed(PRESETS[k].runtimeEmbed);
    setApiKey(k === "ollama" ? "local" : "");
    setConn(null);
  };

  const connect = async () => {
    localStorage.setItem("preset", preset);
    localStorage.setItem("baseUrl", baseUrl);
    localStorage.setItem("model", model);
    localStorage.setItem("embedModel", embedModel);
    const c = await checkConnection(config());
    setConn(c);
    // 문서 벡터를 미리 만들지 않은 서버면, 연결된 뒤 이 서버의 임베딩 모델로 문서를 다시 임베딩한다 (질문·문서는 같은 모델이어야 하므로).
    if (c.ok && runtimeEmbed) {
      try {
        setEmbedding("문서 14개를 이 서버의 임베딩 모델로 임베딩 중…");
        const base = await loadDocs();
        setDocs(await embedDocs(config(), base));
        setEmbeddedAtRuntime(true);
        setEmbedding("");
      } catch (e) {
        setEmbedding("");
        setConn({ ok: false, message: `문서 임베딩 실패: ${(e as Error).message}` });
      }
    } else if (c.ok) {
      setEmbeddedAtRuntime(false);
      loadDocs().then(setDocs).catch((e: Error) => setDocsError(e.message));
    }
  };

  useEffect(() => {
    if (tab === "live" && conn === null && (preset === "ollama" || apiKey)) void connect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    loadDocs().then(setDocs).catch((e: Error) => setDocsError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ask = async () => {
    const q = question.trim();
    if (!q || stage !== "idle") return;
    setAnswer(""); setHits([]); setNote(""); setError(""); setWeak(false);
    setJudge(null); setJudgeError(""); setFeedback(null); setCopied("");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      setStage("embedding");
      const qv = await embedQuery(config(), q);
      (window as unknown as { questionVector: number[] }).questionVector = qv;
      console.log("questionVector", qv);
      setStage("searching");
      const result = hybridSearch(q, qv, docs, { weakThreshold: threshold });
      setHits(result.hits);
      setWeak(result.weak);
      setTopVector(result.topVectorScore);
      setStage("generating");
      const r = await streamAnswer(config(), buildPrompt(q, result.hits, result.weak, "strict"), setAnswer, controller.signal);
      const msg: Partial<Record<StreamEnd, string>> = {
        aborted: "중지했습니다. 지금까지의 답변은 그대로 둡니다.",
        cut: "응답이 중단되었습니다. 지금까지의 답변은 그대로 둡니다.",
      };
      if (r.end === "error") setError(r.error ?? "오류");
      else if (msg[r.end]) setNote(msg[r.end]!);
      // 답변이 있으면 판정한다. 판정이 실패해도 받은 답변은 그대로 둔다.
      if (r.text) {
        const input = buildJudgeInput(q, result.hits, r.text);
        setJudgeInput(input);
        setJudging(true);
        try {
          setJudge(await judgeAnswer(config(), input));
        } catch (e) {
          setJudgeError((e as Error).message);
        } finally {
          setJudging(false);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStage("idle");
    }
  };

  const vote = (v: "up" | "down") => {
    setFeedback(v);
    const log = JSON.parse(localStorage.getItem("feedback") ?? "[]");
    log.push({ at: new Date().toISOString(), question, vote: v, judge, ids: hits.map((h) => h.chunk.id) });
    localStorage.setItem("feedback", JSON.stringify(log)); // 이 브라우저에만 저장 (서버 전송 없음)
  };
  const copy = (label: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(label);
  };

  const stageLabel = { idle: "", embedding: "질문 임베딩 중…", searching: "청크 검색 중…", generating: "답변 생성 중…" }[stage];

  const viewHits = hits.map((h) => ({
    id: h.chunk.id, method: h.method, score: h.score, section: h.chunk.section, text: h.chunk.text, url: h.chunk.url,
  }));
  const connLabel = conn ? (conn.ok ? "✓ " : "✗ ") + conn.message : "연결 전";

  return (
    <main className="app">
      <header>
        <h1>051 BOX 이용 안내 챗봇</h1>
        <p className="intro">
          051 BOX(크로스핏051 회원 커뮤니티 웹앱)의 공개 문서에 근거해 답하고, 어느 자료를 봤는지 보여 드려요. 자료에 없는 건 없다고 말해요.
        </p>
      </header>

      <div className="tabs">
        <button className={tab === "demo" ? "on" : ""} onClick={() => setTab("demo")}>📖 자주 묻는 질문<span className="hint"> · 서버 없이</span></button>
        <button className={tab === "live" ? "on" : ""} onClick={() => setTab("live")}>💬 직접 질문<span className="hint"> · 서버 필요</span></button>
      </div>

      {tab === "demo" && <Demo />}
      {tab === "live" && (
        <>
          <div className="ask-title">무엇이 궁금하세요?</div>
          <div className="askbox">
            <input className="q" autoFocus placeholder="여기에 질문을 입력하세요  예) 가입하면 바로 쓸 수 있어?" value={question}
              onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} />
            <button className="primary" onClick={ask} disabled={stage !== "idle" || !docs.length || !!embedding}>질문하기</button>
            <button onClick={() => abortRef.current?.abort()} disabled={stage !== "generating"}>중지</button>
          </div>
          {!conn?.ok && <div className="muted ask-hint">먼저 아래 "서버 연결"에서 연결을 확인하세요. 서버가 없으면 위쪽 "자주 묻는 질문" 탭에서 저장된 답을 바로 볼 수 있습니다.</div>}
          <details className="settings" open={!conn?.ok}>
            <summary>
              서버 연결 <span className={conn?.ok ? "ok" : conn ? "bad" : "muted"}>{connLabel}</span>
            </summary>
            <div className="row">
              <label>서버 종류
                <select value={preset} onChange={(e) => choosePreset(e.target.value as PresetKey)}>
                  <option value="ollama">내 PC의 Ollama (기본)</option>
                  <option value="gemini">Gemini (내 API 키 입력)</option>
                  <option value="custom">직접 입력 (OpenAI 호환)</option>
                </select>
              </label>
              <label>근거 약함 기준(유사도)
                <input type="number" step="0.01" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
              </label>
            </div>
            {preset === "gemini" && (
              <div className="notice warn">
                개인정보(이름, 연락처, 건강 정보 등)는 질문에 넣지 마세요. 질문이 Google로 전송되고, 무료 등급에서는 입력 내용이 Google 서비스 개선에 쓰일 수 있습니다.
              </div>
            )}
            {preset === "gemini" && (
              <p className="muted">
                Gemini는 방문자가 자기 키를 넣는 확장 모드입니다. 키는 저장하지 않고 이 브라우저에서 Google 서버로만 전송됩니다.
                키 발급: aistudio.google.com/apikey. 문서를 Gemini 임베딩으로 다시 계산하며, 유사도 기준(0.75)은 이 모델에 맞게 보정하지 않았습니다.
              </p>
            )}
            {preset === "custom" && (
              <label className="check">
                <input type="checkbox" checked={runtimeEmbed} onChange={(e) => setRuntimeEmbed(e.target.checked)} />
                문서를 이 서버의 임베딩 모델로 실행 시 임베딩 (끄면 미리 계산된 embeddinggemma-2 벡터 사용)
              </label>
            )}
            <div className="row">
              <label>주소 (/v1까지)<input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} /></label>
              <label>키<input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} /></label>
            </div>
            <div className="row">
              <label>답변 모델<input value={model} onChange={(e) => setModel(e.target.value)} /></label>
              <label>임베딩 모델<input value={embedModel} onChange={(e) => setEmbedModel(e.target.value)} /></label>
            </div>
            <button onClick={connect}>연결 확인 / 재시도</button>
            {embedding && <span className="muted"> {embedding}</span>}
            {docsError && <div className="notice bad-box">{docsError}</div>}
            <div className="muted">
              벡터스토어 {docs.length}개 청크{embeddedAtRuntime ? " (이 서버 모델로 실행 시 임베딩 완료)" : " (미리 계산된 embeddinggemma-2 벡터)"}
            </div>
          </details>

          {error && (
            <div className="notice bad-box">{error} <button onClick={ask}>재시도</button></div>
          )}

          {(answer || stageLabel || hits.length > 0) && (
            <section className="result">
              <AnswerView question={question.trim()} answer={answer} note={note} weak={weak} topVector={topVector}
                threshold={threshold} hits={viewHits} loading={stageLabel} />
              {answer && (
                <>
                  <JudgeView judge={judge} error={judgeError} judging={judging}
                    actions={
                      <details className="json-actions">
                        <summary>판정 JSON</summary>
                        <button onClick={() => copy("결과", JSON.stringify(judge, null, 2))} disabled={!judge}>결과 복사</button>{" "}
                        <button onClick={() => copy("입력", JSON.stringify({ question, chunks: hits.map((h) => h.chunk.id), answer, input: judgeInput }, null, 2))}>
                          입력 복사
                        </button>
                        {copied && <span className="muted"> {copied} 복사됨</span>}
                      </details>
                    } />
                  <div className="feedback">
                    이 답변이 도움이 되었나요?{" "}
                    <button onClick={() => vote("up")} disabled={!!feedback}>{feedback === "up" ? "👍 저장됨" : "👍 도움 됨"}</button>{" "}
                    <button onClick={() => vote("down")} disabled={!!feedback}>{feedback === "down" ? "👎 저장됨" : "👎 아쉬움"}</button>
                    <span className="muted"> · 이 브라우저에만 저장돼요</span>
                  </div>
                </>
              )}
            </section>
          )}
        </>
      )}
    </main>
  );
}
