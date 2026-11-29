/**
 * 列表的性質（A2，見計畫 §14.3）：搜尋或篩選之後，清單區不會變成一片空白。
 */
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

/**
 * 主區有填了字的列表搜尋框（ToolbarSearch：label 裡的放大鏡圖示＋input）時，工具列之後還有沒有看得到的內容：
 * 有資料列、EmptyState 或載入中，文字都不會是空的。同一路由連續 2 個 state 空白才算（換頁、篩選後重畫的一瞬間不算）；
 * 不用秒數：探索搜尋完通常一兩百毫秒就去做別的事，跟 M3 一樣累積不到 1 秒；mutation 實測搜尋後只停 2 個 state 就離開，所以不能要求 3 個。
 */
const blankAfterSearch = extract((s) => {
  const w: any = s.window;
  const main = s.document.querySelector("aside ~ main");
  const input = main
    ? Array.from(main.querySelectorAll<HTMLInputElement>("label input")).find(
        (el) => el.value.trim() !== "" &&
          el.parentElement?.querySelector('[class*="material-icons"]')?.textContent?.trim() === "search" &&
          el.getClientRects().length > 0,
      )
    : undefined;
  const toolbar = input?.closest('[class*="toolbar"]') ?? input?.parentElement;
  /* 只看到頁面本身結束：main 裡頁面之後還有版面的頁尾（SkyLab · 2026）與 AI 助理，算進去就永遠不是空白 */
  const page = toolbar?.closest('[class*="pageColumn"] > *');
  let blank = false;
  if (toolbar && page) {
    const range = s.document.createRange();
    range.setStartAfter(toolbar);
    range.setEndAfter(page);
    blank = range.toString().trim() === "";
  }
  const key = blank ? s.window.location.pathname : "";
  w.__bbBlank = { key, states: key && w.__bbBlank?.key === key ? w.__bbBlank.states + 1 : key ? 1 : 0 };
  return w.__bbBlank as { key: string; states: number };
});

/** A2：搜尋或篩選後，不是有資料就是顯示 EmptyState，不會出現空白畫面 */
export const listNotBlankAfterSearch = always(() => blankAfterSearch.current.states < 2);
