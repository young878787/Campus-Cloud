/**
 * 各角色共用的探索動作組合。
 *
 * 在登入頁時只做登入；登入後依權重隨機點擊、輸入、捲動、返上一頁、
 * 跳到角色路由（保證路由涵蓋），以及少量權限探測（跳到不該進的路由）。
 * 版面還在動時只等待（settle），等停下來再探索：不然點擊會被 safeClicks 濾掉，
 * 空出來的步數全變成跳頁與返回，點擊數減半、探索變淺（實測 3 分鐘 340 → 140 次）。
 * 畫面上有「載入中」時也只等待，才觀察得到載入卡住（G6）。
 */
import { actions, weighted } from "@antithesishq/bombadil";
import { isAction } from "@antithesishq/bombadil/actions";
import { back, scroll } from "@antithesishq/bombadil/browser/defaults/actions";
import {
  ACCOUNTS, FORBIDDEN, ROUTES, SEARCH_TERMS, freshTabs, goto, hasListSearch, loadingShown, loginAs, modalRect, onLogin, typeSearch,
  visitedPaths, type Role,
} from "./navigation.ts";
import { danger, safeClicks, safeInputs } from "./safety.ts";

export function exploration(role: Role) {
  const { email, password } = ACCOUNTS[role];
  const login = actions(() => (onLogin.current ? [loginAs(email, password)] : []));
  /* 先跳還沒去過的路由，全部去過後再隨機：admin 有 36 條，純隨機 5 分鐘內常漏 1–2 條（短校準 5 次有 2 次） */
  const routes = actions(() => {
    const todo = ROUTES[role].filter((p) => !visitedPaths.current.includes(p));
    return (todo.length ? todo : ROUTES[role]).map((p) => goto(p));
  });
  const probeGroups = FORBIDDEN[role].map((group) => [1, actions(() => group.map((p) => goto(p)))]);
  const wait = actions(() => ["Wait" as const]);
  /* A2：列表頁的搜尋框填關鍵字 */
  const search = actions(() => SEARCH_TERMS.map((t) => typeSearch(t))).when(() => hasListSearch.current);
  /* G8：偶爾切換視窗大小（桌面為主，平板、手機各少量），手機寬度由 noHorizontalOverflow 檢查 */
  const viewport = weighted([
    [4, actions(() => [{ SetViewport: { width: 1280, height: 800 } }])],
    [1, actions(() => [{ SetViewport: { width: 768, height: 900 } }])],
    [1, actions(() => [{ SetViewport: { width: 390, height: 844 } }])],
  ] as any);
  /* 還沒選過的分頁優先點（仍經過 safeClicks 的危險過濾） */
  const tabs = safeClicks
    .filter((a) => isAction(a, "Click") && freshTabs.current.some((r) =>
      a.Click.point.x >= r.x && a.Click.point.x <= r.x + r.w && a.Click.point.y >= r.y && a.Click.point.y <= r.y + r.h))
    .when(() => freshTabs.current.length > 0);
  /* modal 開著時優先點 modal 裡面（仍經過 safeClicks 的危險過濾） */
  const inModal = safeClicks
    .filter((a) => {
      const r = modalRect.current;
      return !!r && isAction(a, "Click") &&
        a.Click.point.x >= r.x && a.Click.point.x <= r.x + r.w && a.Click.point.y >= r.y && a.Click.point.y <= r.y + r.h;
    })
    .when(() => modalRect.current !== null);
  const explore = weighted([
    [12, safeClicks],
    [4, tabs],
    [8, inModal],
    [4, safeInputs],
    [1, search],
    [2, scroll],
    [1, back],
    [3, routes],
    ...(probeGroups.length ? [[1, weighted(probeGroups as any)]] : []),
    [1, wait],
    [1, viewport],
  ] as any).when(() => !onLogin.current && danger.current.settled && !loadingShown.current);
  const settle = wait.when(() => !onLogin.current && (!danger.current.settled || loadingShown.current));
  return { login, explore, settle };
}
