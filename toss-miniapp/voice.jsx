import React, { useState } from "react";
import { Field, Action, Choices, Back } from "./ui";
import { types, draft } from "./voice.mjs";
import { Report } from "./connect";
export const title = "문의글 도우미",
  color = "#6441bc";
export default function App() {
  const [type, T] = useState("교환·환불"),
    [when, W] = useState(""),
    [facts, F] = useState(""),
    [request, R] = useState(""),
    [tone, S] = useState("정중하게"),
    [out, O] = useState("");
  if (out)
    return (
      <>
        <h1>보내기 전에 다듬어 보세요</h1>
        <p>필요하면 직접 수정하고 길게 눌러 복사하세요.</p>
        <textarea
          aria-label="작성한 문의글"
          className="output"
          value={out}
          onChange={(e) => O(e.target.value)}
        />
        <article>
          <b>함께 준비하면 좋아요</b>
          <br />
          {types[type][2]}
          <br />
          개인정보는 가리고 첨부해 주세요.
        </article>
        <Action
          onClick={(e) => {
            const field = document.querySelector(".output");
            field.focus();
            field.select();
          }}
        >
          전체 선택하기
        </Action>
        {out.length <= 1600 ? (
          <Report
            key={out}
            app="voice"
            label="문의글 다듬기"
            notice="작성한 문의글을 전송해요."
            data={{ text: out }}
          />
        ) : (
          <small>AI 요청은 1,600자까지 가능해요.</small>
        )}
        <Back reset={() => O("")} />
      </>
    );
  return (
    <>
      <h1>어떤 일로 문의하시나요?</h1>
      <p>상황과 원하는 조치를 정리해 한 통의 글로 만들어요.</p>
      <Choices
        items={Object.keys(types)}
        value={type}
        set={(x) => {
          T(x);
          R("");
        }}
      />
      <label>
        언제 있었나요? (선택)
        <input
          value={when}
          maxLength={60}
          placeholder="예) 12월 10일 오후"
          onChange={(e) => W(e.target.value)}
        />
      </label>
      <Field
        label="겪은 일"
        value={facts}
        set={F}
        placeholder={types[type][0]}
      />
      <Field
        label="원하는 조치 (선택)"
        value={request}
        set={R}
        placeholder={types[type][1]}
        max={500}
      />
      <Choices
        items={["정중하게", "간결하게", "분명하게"]}
        value={tone}
        set={S}
      />
      <small>
        이름이나 주문번호는 제외해 주세요. 작성한 글은 자동 전송되지 않아요.
      </small>
      <Action
        disabled={facts.trim().length < 4}
        onClick={() => O(draft(type, when, facts, request, tone))}
      >
        문의글 만들기
      </Action>
    </>
  );
}
