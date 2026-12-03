import type { ReactNode } from "react";
import type { Judgement } from "./lib/rag.ts";

export interface ViewHit { id: string; method: string; score: number; section: string; text: string; url: string }

// 답변 속 인용 표기([BX-002], (BX-005), [BX-004 | 섹션])를 찾는다.
const CITE = /[[(]\s*(BX-\d{3})(?:\s*\|[^\])]*)?\s*[\])]/g;

export function citedIds(answer: string): string[] {
  return [...new Set([...answer.matchAll(CITE)].map((m) => m[1]))];
}

// 아주 작은 마크다운: **굵게**, `코드`, "- " 목록, 줄바꿈. 인용 표기는 칩으로 바꾼다. (HTML은 쓰지 않아 안전)
function inline(text: string, onCite: (id: string) => void, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  parts.forEach((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      out.push(<strong key={`${key}b${i}`}>{part.slice(2, -2)}</strong>);
    } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      out.push(<code key={`${key}c${i}`}>{part.slice(1, -1)}</code>);
    } else {
      let last = 0;
      for (const m of part.matchAll(CITE)) {
        if (m.index! > last) out.push(part.slice(last, m.index));
        out.push(
          <button key={`${key}t${i}-${m.index}`} className="cite" onClick={() => onCite(m[1])} title="근거 청크 보기">
            {m[1]}
          </button>,
        );
        last = m.index! + m[0].length;
      }
      if (last < part.length) out.push(part.slice(last));
    }
  });
  return out;
}

export function Markdown({ text, onCite }: { text: string; onCite: (id: string) => void }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = (k: number) => {
    if (list.length) {
      blocks.push(<ul key={`ul${k}`}>{list.map((l, i) => <li key={i}>{inline(l, onCite, `l${k}${i}`)}</li>)}</ul>);
      list = [];
    }
  };
  text.split("\n").forEach((line, k) => {
    const m = line.match(/^\s*[-*]\s+(.*)$/);
    if (m) { list.push(m[1]); return; }
    flush(k);
    if (line.trim()) blocks.push(<p key={`p${k}`}>{inline(line, onCite, `p${k}`)}</p>);
  });
  flush(9999);
  return <div className="md">{blocks}</div>;
}

export function AnswerView(props: {
  question?: string; answer: string; note?: string; weak: boolean; topVector?: number; threshold: number;
  hits: ViewHit[]; loading?: string;
}) {
  const { answer, hits, weak } = props;
  const cited = citedIds(answer);
  const citedHits = hits.filter((h) => cited.includes(h.id));
  const otherHits = hits.filter((h) => !cited.includes(h.id));
  const open = (id: string) => {
    const el = document.getElementById(`src-${id}`) as HTMLDetailsElement | null;
    if (el) { el.open = true; el.scrollIntoView({ behavior: "smooth", block: "center" }); }
  };
  const refused = /없습니다|찾을 수 없/.test(answer) && cited.length === 0;

  return (
    <>
      {props.question && <div className="question">Q. {props.question}</div>}
      {weak && (
        <div className="notice warn">
          근거가 약해요. 가장 비슷한 자료도 유사도 {props.topVector !== undefined ? props.topVector.toFixed(2) : ""}
          (기준 {props.threshold} 미만)이라 짧게만 답합니다.
        </div>
      )}
      {(answer || props.loading) && (
        <div className={`answer-card${refused ? " refused" : ""}`}>
          <div className="answer-label">답변{refused && <span className="tag">자료에 없음</span>}</div>
          {answer ? <Markdown text={answer} onCite={open} /> : <div className="muted">{props.loading}</div>}
          {props.note && <div className="muted">{props.note}</div>}
        </div>
      )}
      {citedHits.length > 0 && (
        <div className="sources">
          <div className="section-title">근거 자료 <span className="muted">· 답변에 인용된 {citedHits.length}개</span></div>
          {citedHits.map((h) => <SourceCard key={h.id} h={h} />)}
        </div>
      )}
      {otherHits.length > 0 && (
        <details className="others">
          <summary>
            {refused ? "검색된 청크" : "검색됐지만 답변에 인용되지 않은 청크"} {otherHits.length}개
            <span className="muted"> · 근거로 쓰이지 않았습니다</span>
          </summary>
          {otherHits.map((h) => <SourceCard key={h.id} h={h} dim />)}
        </details>
      )}
    </>
  );
}

function SourceCard({ h, dim }: { h: ViewHit; dim?: boolean }) {
  return (
    <details id={`src-${h.id}`} className={`source${dim ? " dim" : ""}`}>
      <summary>
        <b>{h.id}</b> <span>{h.section}</span>
        <span className="meta">{h.method === "vector" ? "의미 검색" : "키워드 검색"} {h.score.toFixed(2)}</span>
      </summary>
      <p>{h.text}</p>
      <a href={h.url} target="_blank" rel="noreferrer">원문 보기 ↗</a>
    </details>
  );
}

export function JudgeView({ judge, error, judging, actions }: {
  judge: Judgement | null; error?: string; judging?: boolean; actions?: ReactNode;
}) {
  const pill = (ok: boolean, label: string, key: string) => (
    <span className={`pill ${ok ? "yes" : "no"}`} title={key}>{ok ? "✓" : "✗"} {label}</span>
  );
  return (
    <div className="judge-bar">
      <span className="judge-title">자동 판정 <span className="muted">(참고용)</span></span>
      {judging && <span className="muted">판정 중…</span>}
      {error && <span className="bad">판정 실패: {error}</span>}
      {judge && (
        <>
          <span className="score">{judge.score}점</span>
          {pill(judge.grounded, "자료 기반", "grounded")}
          {pill(judge.noHalluc, "지어내지 않음", "noHalluc")}
          {pill(judge.cited, "[ID] 표시", "cited")}
          {pill(judge.refusal, "답을 거절함", "refusal")}
          <div className="judge-comment">{judge.comment}</div>
        </>
      )}
      {actions}
    </div>
  );
}
