/**
 * 所有角色共用的性質（G 系列，見計畫 §5）。
 */
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";
import { guard, http4xx, http5xx } from "../lib/guard.ts";

/* G2：沒有 console error。2026-11-27 基準（4 個 spec × 5 次 × 5 分鐘）一筆都沒有，白名單是空的 */
export { noConsoleErrors, noUncaughtExceptions, noUnhandledPromiseRejections } from "@antithesishq/bombadil/browser/defaults/properties";

/** G1：唯讀探索不應碰到任何寫入請求；被 L3 擋下代表 L4 標記有漏（該補 data-bombadil） */
export const noWriteAttempted = always(() => guard.current.writes === 0);

/** G2：/api 不回 5xx（沒有 PVE 的端點由 fixtures 補上） */
export const noServerErrors = always(() => http5xx.current.length === 0);

/**
 * G4 的 4xx 白名單（Q4：每一筆都要列出來源與理由，經使用者核准才加）
 * - 400 /cloudflare/zones：測試環境沒設定 Cloudflare，網域頁顯示「尚未設定」是正常行為（2026-11-27 核准）
 */
const ALLOWED_4XX = [/^400 \/api\/v1\/cloudflare\/zones$/];

/** G4：/api 的 4xx 只能是白名單裡的 */
export const noUnexpectedClientErrors = always(() => http4xx.current.every((e) => ALLOWED_4XX.some((r) => r.test(e))));

/** 畫面文字裡的壞值：undefined / NaN / [object Object]，或沒翻譯到的 i18n key（Page.someKey 形式） */
const brokenText = extract((s) => {
  const text = s.document.body?.innerText ?? "";
  const bad = text.match(/\bundefined\b|\bNaN\b|\[object Object\]|\b[A-Z][A-Za-z]+(Page|Dialog|Panel|Tab|Card|Section|Menu|Form)\.[a-z][A-Za-z0-9]+\b/g);
  return bad ? Array.from(new Set(bad)).slice(0, 5) : [];
});

/** G5：畫面上不出現壞值或未翻譯的 key */
export const noBrokenText = always(() => brokenText.current.length === 0);

/**
 * 「載入中」（LoadingState：role=status 裡的方塊動畫）在同一頁連續出現多久了。
 * 用 window 記開始時間，換路由或消失就重算；不用 eventually，免得換頁後另一個載入接上時被當成同一個。
 * 探索看到載入中會先等（explore.ts 的 settle），所以載不完的頁面會一直停在這裡直到超過門檻。
 */
const loading = extract((s) => {
  const w: any = s.window;
  const shown = Array.from(s.document.querySelectorAll('[role="status"]')).some(
    (el) => !!el.querySelector('[class*="loader"]') && (el as HTMLElement).getClientRects().length > 0,
  );
  const key = shown ? s.window.location.pathname : "";
  const now = Date.now();
  if (w.__bbLoading?.key !== key) w.__bbLoading = { key, since: now };
  return { key, ms: key ? now - w.__bbLoading.since : 0 };
});

/** G6（含 M2）：「載入中」出現後 10 秒內消失（Q3：2026-11-27 決定 10 秒） */
export const loadingFinishes = always(() => loading.current.ms <= 10_000);

/**
 * 確認框（ConfirmProvider 的 role=alertdialog）。確認鈕標了 danger，探索只會按取消、Esc 或點遮罩關掉，
 * 所以從開啟到關閉後 2 秒內 L3 不應該多出寫入。開啟時記下寫入數，關閉後拿來比；頁面重新載入後計數歸零，不會誤判。
 */
const confirmDialog = extract((s) => {
  const w: any = s.window;
  const open = !!s.document.querySelector('[role="alertdialog"]');
  const writes = w.__bbGuard?.writes ?? 0;
  const now = Date.now();
  const st = (w.__bbConfirm ??= { open: false, since: 0, writesOpen: 0, closedAt: 0 });
  // 開啟當下記寫入數：關閉動畫期間 alertdialog 還在 DOM 裡，按確認送出的寫入會發生在「還開著」的 state
  if (open && !st.open) {
    st.since = now;
    st.writesOpen = writes;
  }
  if (!open && st.open) st.closedAt = now;
  st.open = open;
  return {
    openMs: open ? now - st.since : 0,
    wroteAfterCancel: !open && st.closedAt > 0 && now - st.closedAt <= 2000 && writes > st.writesOpen,
  };
});

/** G7：確認框不會一直卡著（30 秒內關閉；探索會點到取消） */
export const confirmDialogCloses = always(() => confirmDialog.current.openMs <= 30_000);
/** G7：按取消（或 Esc）關掉確認框之後沒有新的寫入 */
export const confirmCancelNoWrite = always(() => !confirmDialog.current.wroteAfterCancel);

/**
 * 視窗寬度與整頁的捲動寬度，以及在同一路由連續溢出多久了。
 * 頁面進出場、導覽卡出現時的縮放動畫會短暫撐開捲動寬度（實測 1–4 個 state），持續 1 秒以上才算。
 */
const viewport = extract((s) => {
  const ww: any = s.window;
  const w = s.window.innerWidth;
  const sw = s.document.documentElement.scrollWidth;
  const key = w <= 400 && sw > w ? s.window.location.pathname : "";
  if (ww.__bbOverflow?.key !== key) ww.__bbOverflow = { key, since: Date.now() };
  /* 溢出時記下右緣超出視窗的元素（最多 5 個，給違反報告看是誰撐開的） */
  const wide =
    w <= 400 && sw > w
      ? Array.from(s.document.body.querySelectorAll("*"))
          .filter((el) => el.getBoundingClientRect().right > w + 0.5)
          .slice(-5)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} r=${Math.round(el.getBoundingClientRect().right)}`)
      : [];
  return { w, sw, wide, ms: key ? Date.now() - ww.__bbOverflow.since : 0 };
});

/** G8：手機寬度（≤ 400px，探索會切到 390px）時整頁沒有水平溢出 */
export const noHorizontalOverflow = always(() => viewport.current.ms <= 1000);
