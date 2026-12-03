import { useEffect, useState } from "react";
import { AnswerView, JudgeView, type ViewHit } from "./components.tsx";
import type { Judgement } from "./lib/rag.ts";

interface DemoItem {
  id: string; type: "in" | "edge" | "out"; question: string; answer: string; weak: boolean; topVector: number;
  judge: Judgement | null; judgeError: string | null; hits: ViewHit[];
}
interface DemoData { recordedAt: string; model: string; embedModel: string; items: DemoItem[] }

const TYPE_LABEL = { in: "이용 방법 (자료에 있는 질문)", edge: "일부만 답할 수 있는 질문", out: "자료에 없는 질문 (거절하는지 확인)" } as const;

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

  if (error) return <div className="notice bad-box">{error}</div>;
  if (!data) return <div className="muted">불러오는 중…</div>;
  const item = data.items.find((i) => i.id === sel)!;

  return (
    <>
      <div className="notice rec">
        💡 <b>서버 없이 바로 볼 수 있는 자주 묻는 질문 9개</b>입니다. 질문을 누르면 답변·출처·자동 판정이 나옵니다.{" "}
        {data.recordedAt}에 로컬({data.model})에서 미리 돌려 저장한 결과이며, 지금 새로 생성한 답은 아닙니다. 내 질문을 하려면 "직접 질문" 탭을 쓰세요.
      </div>
      <div className="qpicker">
        {(["in", "edge", "out"] as const).map((t) => (
          <div key={t} className="qgroup">
            <div className="qgroup-title">{TYPE_LABEL[t]}</div>
            {data.items.filter((i) => i.type === t).map((i) => (
              <button key={i.id} className={`qbtn${i.id === sel ? " on" : ""}`} onClick={() => setSel(i.id)}>
                <span className="qid">{i.id}</span> {i.question}
              </button>
            ))}
          </div>
        ))}
      </div>
      <section className="result">
        <AnswerView question={item.question} answer={item.answer} weak={item.weak} topVector={item.topVector}
          threshold={0.75} hits={item.hits} />
        <JudgeView judge={item.judge} error={item.judgeError ?? undefined} />
      </section>
    </>
  );
}
