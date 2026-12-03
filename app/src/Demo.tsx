import { useEffect, useState } from "react";
import type { Judgement } from "./lib/rag.ts";

interface DemoHit { id: string; method: string; score: number; section: string; text: string; url: string }
interface DemoItem {
  id: string; type: "in" | "edge" | "out"; question: string; answer: string; weak: boolean; topVector: number;
  judge: Judgement | null; judgeError: string | null; hits: DemoHit[];
}
interface DemoData { recordedAt: string; model: string; embedModel: string; items: DemoItem[] }

const TYPE_LABEL = { in: "자료에 있는 질문", edge: "경계 질문(일부만 답 가능)", out: "자료 밖 질문" } as const;

// 미리 저장된 결과를 보여 주는 화면. 서버 없이 링크만으로 동작한다.
export default function Demo() {
  const [data, setData] = useState<DemoData | null>(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState<string>("Q1");

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}demo.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setData)
      .catch((e: Error) => setError(`데모 데이터를 불러오지 못했습니다: ${e.message}`));
  }, []);

  if (error) return <div className="banner">{error}</div>;
  if (!data) return <div className="muted">불러오는 중…</div>;
  const item = data.items.find((i) => i.id === sel)!;

  return (
    <section className="panel">
      <div className="warn">
        📼 <b>미리 저장된 결과입니다.</b> {data.recordedAt}에 로컬({data.model}, 임베딩 {data.embedModel})에서 실제로 돌린 Q1~Q9의
        답변·출처·자동 판정을 그대로 보여 줍니다. 지금 이 화면에서 새로 생성한 답이 아닙니다. 직접 질문하려면 위의 "직접 질문" 탭을 쓰세요.
      </div>
      {(["in", "edge", "out"] as const).map((t) => (
        <div key={t} className="demo-group">
          <div className="muted">{TYPE_LABEL[t]}</div>
          <div className="row">
            {data.items.filter((i) => i.type === t).map((i) => (
              <button key={i.id} className={i.id === sel ? "on" : ""} onClick={() => setSel(i.id)}>
                {i.id}. {i.question}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="answer"><b>질문</b> {item.question}</div>
      {item.weak && <div className="warn">⚠ 근거가 약합니다: 1위 청크 유사도 {item.topVector.toFixed(3)} (기준 0.75 미만)</div>}
      <div className="answer"><b>답변</b><p>{item.answer}</p></div>
      <div className="judge">
        <b>자동 판정</b>
        {item.judge ? (
          <>
            <div><span className={item.judge.score >= 70 ? "ok" : "bad"}>{item.judge.score}점</span> · {item.judge.comment}</div>
            <div className="flags">
              <span>grounded: {String(item.judge.grounded)}</span> <span>noHalluc: {String(item.judge.noHalluc)}</span>{" "}
              <span>cited: {String(item.judge.cited)}</span> <span>refusal: {String(item.judge.refusal)}</span>
            </div>
          </>
        ) : (
          <span className="bad">judgeError: {item.judgeError}</span>
        )}
        <div className="muted">자동 판정은 같은 소형 모델이 한 참고값입니다. 출처 칩의 원문을 직접 확인하세요.</div>
      </div>
      <div className="chips">
        <b>출처</b>
        {item.hits.map((h) => (
          <details key={h.id} className="chip">
            <summary>{h.id} · {h.method} {h.score.toFixed(3)}</summary>
            <div>{h.section}</div>
            <p>{h.text}</p>
            <a href={h.url} target="_blank" rel="noreferrer">원문 보기</a>
          </details>
        ))}
      </div>
    </section>
  );
}
