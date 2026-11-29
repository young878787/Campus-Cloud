/**
 * 登入、路由跳轉與各角色可走的路由清單。
 *
 * Bombadil 只會點畫面上看得到的東西；側欄收在選單裡、或要先有資料才出現的頁面
 * 不容易隨機走到，所以每個角色另外給一組 goto 動作，保證路由涵蓋率。
 */
import { extract, registerCustomAction } from "@antithesishq/bombadil/browser";

export { ACCOUNTS, ADMIN_ONLY, FORBIDDEN, ROUTES, TEACH_ONLY, type Role } from "./routes.ts";

export const route = extract((s) => s.window.location.pathname);

/** 這次瀏覽走過的路徑：每個 state 累加在頁面上（goto 是 SPA 內跳轉，不會清掉），給 goto 挑沒去過的路由 */
export const visitedPaths = extract((s) => {
  const w: any = s.window;
  w.__bbVisited ??= [];
  const p = s.window.location.pathname;
  if (!w.__bbVisited.includes(p)) w.__bbVisited.push(p);
  return w.__bbVisited.slice() as string[];
});

/**
 * 這個路由上還沒選過的分頁（role=tab）的位置。分頁多半是元件狀態、不在網址上，
 * 隨機點擊常漏掉：admin 10 分鐘實測詳情頁的「進階設定」一次都沒點到（計畫 §14.2 A3）。
 * 選過的分頁（aria-selected）記在 window 上，重新載入會清掉。
 */
export const freshTabs = extract((s) => {
  const w: any = s.window;
  w.__bbTabsSeen ??= [];
  const path = s.window.location.pathname;
  const tabs = Array.from(s.document.querySelectorAll("[role=tab]"));
  const key = (el: Element) => `${path}|${el.textContent?.trim()}`;
  for (const el of tabs)
    if (el.getAttribute("aria-selected") === "true" && !w.__bbTabsSeen.includes(key(el))) w.__bbTabsSeen.push(key(el));
  return tabs
    .filter((el) => !w.__bbTabsSeen.includes(key(el)))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })
    .filter((r) => r.w > 0 && r.h > 0);
});

/**
 * 最上層 modal（aria-modal=true）的位置，沒開就是 null。modal 開著時隨機點擊多半落在遮罩上把它關掉，
 * 裡面的按鈕（例如確認框的取消）幾乎點不到：admin 3 分鐘確認框開了 3 次，取消鈕一次都沒按到（計畫 G7）。
 */
export const modalRect = extract((s) => {
  const el = Array.from(s.document.querySelectorAll('[aria-modal="true"]')).pop();
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
});

/**
 * 畫面上有「載入中」（LoadingState：role=status 裡的方塊動畫）。探索遇到時先等它結束，像使用者一樣：
 * 不等的話幾百毫秒就換頁，「載入中一直不結束」永遠觀察不到（計畫 G6；比對規則見 properties/common.ts）。
 */
export const loadingShown = extract((s) =>
  Array.from(s.document.querySelectorAll('[role="status"]')).some(
    (el) => !!el.querySelector('[class*="loader"]') && (el as HTMLElement).getClientRects().length > 0,
  ),
);

export const onLogin = extract(
  (s) => s.window.location.pathname === "/login" && !!s.document.querySelector("form input[type=password]"),
);

/** 畫面上是否是 404 頁（NotFoundPage 的標題，三種語系） */
export const notFound = extract((s) => {
  const titles = Array.from(s.document.querySelectorAll("h1, h2")).map((h) => h.textContent ?? "");
  return titles.some((h) => /找不到這個頁面|Page not found|ページが見つかりません/.test(h));
});

/** React 受控 input 要用原生 setter 再發 input 事件，才會更新 state */
export const loginAs = registerCustomAction("loginAs", async (document, window, email: string, password: string) => {
  const set = (el: HTMLInputElement, v: string) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    setter.call(el, v);
    el.dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  const form = document.querySelector("form") as HTMLFormElement | null;
  if (!form) return;
  const user = form.querySelector("input:not([type=password])") as HTMLInputElement | null;
  const pass = form.querySelector("input[type=password]") as HTMLInputElement | null;
  if (!user || !pass) return;
  set(user, email);
  set(pass, password);
  (form.querySelector("button[type=submit]") as HTMLButtonElement | null)?.click();
  await new Promise((r) => setTimeout(r, 1500));
});

/** 主區有看得到的列表搜尋框（ToolbarSearch：label 裡的放大鏡圖示＋input） */
export const hasListSearch = extract((s) =>
  Array.from(s.document.querySelectorAll("aside ~ main label input")).some(
    (el) =>
      el.parentElement?.querySelector('[class*="material-icons"]')?.textContent?.trim() === "search" &&
      (el as HTMLElement).getClientRects().length > 0,
  ),
);

/**
 * 在列表搜尋框填入關鍵字（A2）。隨機探索要先點中輸入框才會打字，3 分鐘實測 admin 一次都沒搜尋過；
 * 關鍵字有會命中的也有不會命中的，兩種結果畫面都會走到。React 受控 input 的寫法同 loginAs。
 */
export const SEARCH_TERMS = ["UI", "student", "zzz-no-match", ""];
export const typeSearch = registerCustomAction("typeSearch", async (document, window, text: string) => {
  const input = Array.from(document.querySelectorAll("aside ~ main label input")).find(
    (el) =>
      el.parentElement?.querySelector('[class*="material-icons"]')?.textContent?.trim() === "search" &&
      (el as HTMLElement).getClientRects().length > 0,
  ) as HTMLInputElement | undefined;
  if (!input) return;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, text);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
});

/** SPA 內跳轉（不重新載入頁面，L3 防護不會掉） */
export const goto = registerCustomAction("goto", async (_document, window, path: string) => {
  window.history.pushState({}, "", path);
  window.dispatchEvent(new window.PopStateEvent("popstate"));
  await new Promise((r) => setTimeout(r, 1200));
});
