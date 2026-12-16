import React, { useState, useEffect, useRef } from "react";
import { Action } from "./ui";
import { IAP, User } from "@apps-in-toss/web-framework";

const trial = import.meta.env.DEV && import.meta.env.VITE_PRIVATE_TRIAL === "1";
const origin = import.meta.env.VITE_TOSS_API || "";
export const enabled = trial || origin === "https://toss-api.aiatena.com";
const sku = import.meta.env.VITE_TOSS_SKU;
export async function send(app, op, data) {
  if (!enabled) throw Error("서비스 연결 준비 중이에요.");
  const auth = trial ? {} : await User.createAnonymousKeyAuthCode();
  if (!trial && !auth?.code) throw Error("토스 앱에서 다시 시도해 주세요.");
  const response = await fetch(
    (trial ? "/trial" : origin) + "/v1/" + app + "/" + op,
    {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, code: auth.code }),
      signal: AbortSignal.timeout(95000),
    },
  );
  if (!response.ok)
    throw Error(
      response.status === 429
        ? "다른 요청을 처리 중이에요. 잠시 뒤 다시 시도해 주세요."
        : "연결하지 못했어요. 입력은 그대로 유지돼요.",
    );
  return response.json();
}
export function Report({ app, data, label, notice }) {
  const [out, set] = useState(""),
    [busy, B] = useState(false),
    [product, P] = useState(null),
    [message, M] = useState("");
  const stop = useRef(null);
  useEffect(() => {
    let active = true;
    if (enabled && !trial && sku && app !== "thinkstep")
      IAP.getProductItemList()
        .then((r) => {
          if (active)
            P(
              r?.products?.find(
                (p) => p.sku === sku && p.type === "CONSUMABLE",
              ),
            );
        })
        .catch(() => {});
    return () => {
      active = false;
      stop.current?.();
    };
  }, [app]);
  if (!enabled || (!trial && !product)) return null;
  const grant = async (orderId) => {
    const r = await send(app, "generate", { ...data, consent: true, orderId });
    if (!r.text) return false;
    set(r.text);
    return true;
  };
  const fail = () => {
    B(false);
    M(
      trial ? "시험 분석을 완료하지 못했어요. 잠시 뒤 다시 시도해 주세요." : "처리하지 못했어요. 이미 결제했다면 다시 구매하지 말고 구매 복원을 이용하세요.",
    );
  };
  async function start() {
    B(true);
    M("");
    set("");
    try {
      if (trial) {
        await grant();
        B(false);
        return;
      }
      stop.current?.();
      stop.current = IAP.createOneTimePurchaseOrder({
        options: {
          sku,
          processProductGrant: async ({ orderId }) => {
            try {
              return await grant(orderId);
            } catch {
              fail();
              return false;
            }
          },
        },
        onEvent: () => B(false),
        onError: fail,
      });
    } catch {
      fail();
    }
  }
  async function restore() {
    B(true);
    M("");
    try {
      const pending = await IAP.getPendingOrders();
      const order = pending.orders.find((o) => o.sku === sku);
      if (!order) {
        M("지급 대기 중인 주문이 없어요.");
        return;
      }
      if (
        !(await grant(order.orderId)) ||
        !(await IAP.completeProductGrant({
          params: { orderId: order.orderId },
        }))
      )
        throw Error();
    } catch {
      fail();
    } finally {
      B(false);
    }
  }
  return (
    <section>
      <h2>{label}</h2>
      <p>
        {notice} 입력한 내용을 AI ATENA 서버에서 생성형 AI로 처리해요.
        개인정보는 빼 주세요.
      </p>
      <Action disabled={busy} onClick={start}>
        {busy
          ? "처리 중…"
          : trial
            ? "동의하고 시험 분석하기"
            : product.displayName + " · " + product.displayAmount + " 결제"}
      </Action>
      {!trial && (
        <button className="back" disabled={busy} onClick={restore}>
          구매 복원
        </button>
      )}
      <div role="status">
        {message}
        {out && (
          <article>
            <b>{app === "ptdiary" ? "주간 기록 요약" : "AI 생성 결과"}</b>
            <br />
            {out}
            <small>내용을 확인한 뒤 사용하세요.</small>
          </article>
        )}
      </div>
    </section>
  );
}
