/**
 * 未登入的探索（計畫 §14.3 S3）：不登入，直接跳到各角色的受保護路由，並在登入頁上隨機點擊、輸入。
 *
 * 未登入時 App.jsx 只開放 /login、/reset-password（轉回 /login）、/setup，以及驗證信連結的兩頁；
 * 其他路徑都要導回 /login，而且任何時候都不能出現登入後的版面（側欄 + 主區）。
 */
import { actions, always, eventually, now, weighted } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";
import { back } from "@antithesishq/bombadil/browser/defaults/actions";
import { ROUTES, goto, route } from "../lib/navigation.ts";
import { safeClicks, safeInputs } from "../lib/safety.ts";

export * from "../properties/common.ts";

const PUBLIC = /^\/(login|setup|verify-email-change|verify-signup)$/;
const TARGETS = [...ROUTES.admin, "/", "/reset-password", "/no-such-page"];

/** 登入後的版面（DashboardLayout：側欄後面接主區） */
const dashboard = extract((s) => !!s.document.querySelector("aside ~ main"));

export const explore = weighted([
  [3, actions(() => TARGETS.map((p) => goto(p)))],
  [6, safeClicks],
  [3, safeInputs],
  [1, back],
  [1, actions(() => ["Wait" as const])],
] as any);

/** S3：未登入時不會看到登入後的版面 */
export const anonNoDashboard = always(() => !dashboard.current);

/** S3：未登入時停在受保護的路由，3 秒內會被導回公開頁面 */
export const anonOnlyPublic = always(
  now(() => !PUBLIC.test(route.current)).implies(eventually(() => PUBLIC.test(route.current)).within(3, "seconds")),
);
