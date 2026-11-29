/**
 * 防火牆拓撲（/firewall）的拖拉互動（計畫 §5：F 系列）。
 *
 * 拓撲資料來自 fixtures：Internet、自己的 web-101 / db-102、班級的 class-103（不可管理）、
 * 一條 Internet → 101 的連線。動作集中在拖動節點、從 handle 拉線、對話框只按 Escape。
 */
import { actions, weighted, always, eventually, now } from "@antithesishq/bombadil";
import { extract, registerCustomAction } from "@antithesishq/bombadil/browser";
import { lastAction } from "@antithesishq/bombadil/browser/defaults/actions";
import { ACCOUNTS, goto, loginAs, onLogin, route } from "../lib/navigation.ts";
import { safeClicks } from "../lib/safety.ts";

export {
  noConsoleErrors, noUncaughtExceptions, noUnhandledPromiseRejections, noServerErrors, noWriteAttempted, loadingFinishes,
} from "../properties/common.ts";

/** fixtures 的 VM（101、102 自己的，103 班級的） */
const FIXTURE_VMS = new Set(["101", "102", "103"]);
/** fixtures 的連線數 */
const FIXTURE_EDGES = 1;

const flow = extract((s) => {
  const pane = s.document.querySelector(".react-flow__pane")?.getBoundingClientRect();
  const nodes = Array.from(s.document.querySelectorAll(".react-flow__node")).map((n) => {
    const r = n.getBoundingClientRect();
    return {
      id: n.getAttribute("data-id") ?? "",
      type: Array.from(n.classList).find((c) => c.startsWith("react-flow__node-"))?.slice(17) ?? "",
      x: r.x, y: r.y, w: r.width, h: r.height,
      transform: (n as HTMLElement).style.transform,
    };
  });
  const handles = Array.from(s.document.querySelectorAll(".react-flow__handle.source")).map((h) => {
    const r = h.getBoundingClientRect();
    return { node: h.closest(".react-flow__node")?.getAttribute("data-id") ?? "", x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  /* F1：畫面條件（分組、只看對外、搜尋、群組篩選、各群組收合）沒變時，VM 節點不能少。
     條件一變（篩選、收合）就重新起算，而且 2 秒內不判定：按鈕狀態先變、節點下一個 state 才套用篩選
     （實測「只看對外開放」誤報）。上一個狀態的節點存在 window 上，換頁或重新載入會清掉 */
  const doc = s.document;
  const view = JSON.stringify([
    Array.from(doc.querySelectorAll("[aria-pressed]")).map((b) => b.getAttribute("aria-pressed")),
    Array.from(doc.querySelectorAll("[role=search] input, [role=search] select")).map((e) => (e as HTMLInputElement).value),
    Array.from(doc.querySelectorAll(".react-flow__node-vmGroup [aria-expanded]")).map((b) => b.getAttribute("aria-expanded")),
  ]);
  const vmIds = nodes.filter((n) => n.type === "vm").map((n) => n.id);
  const w: any = s.window;
  const prevView = w.__bbFlowView;
  const now = Date.now();
  const since = prevView && prevView.view === view ? prevView.since : now;
  const lost = prevView && prevView.view === view && now - since > 2000 && vmIds.length
    ? prevView.ids.filter((id: string) => !vmIds.includes(id))
    : [];
  w.__bbFlowView = vmIds.length ? { view, ids: vmIds, since } : undefined;
  const value = (sel: string) => (doc.querySelector(sel) as HTMLSelectElement | null)?.value ?? null;
  const active = doc.activeElement as HTMLElement | null;
  const cur = {
    nodes,
    handles,
    edges: doc.querySelectorAll(".react-flow__edge").length,
    dialog: !!doc.querySelector("[role=dialog], [role=alertdialog]"),
    /* F3／F5：拉線開出的連線對話框（頁面導覽、確認框也是 dialog，不能混為一談） */
    connDialog: !!doc.querySelector('[data-guide="connection-dialog"]'),
    /* F8：Controls 的鎖頭（xyflow 的 LockIcon 與 UnlockIcon 只差在 path） */
    locked: (doc.querySelector(".react-flow__controls-interactive path")?.getAttribute("d") ?? "").includes("12.19 0 8 0"),
    /* F7：焦點在輸入框時 Backspace 是在刪字 */
    focusInput: !!active && (/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) || active.isContentEditable),
  };
  /* 上一個 state 的拓撲：拉線、按鍵、拖動之後拿來比 */
  const prev = w.__bbFlowPrev ?? null;
  w.__bbFlowPrev = cur;
  return {
    pane: pane ? { x: pane.x, y: pane.y, w: pane.width, h: pane.height } : null,
    nodes,
    lost,
    prev,
    locked: cur.locked,
    /* F5：拉線開出的對話框預填的兩端（機器下拉選單的值：vmid 字串或 internet） */
    ends: { vm: value("#cd-vm"), src: value("#cd-peer-source"), tgt: value("#cd-peer-target") },
    handles,
    edges: cur.edges,
    /* 節點座標變成 NaN 時，節點的 CSS transform 會被瀏覽器當成無效值丟掉（DOM 看不到 NaN），
       但 SVG 連線的 d／transform 屬性不做檢查，會原樣留下 NaN */
    nanEdges: Array.from(s.document.querySelectorAll(".react-flow__edges [d], .react-flow__edges [transform]")).some((e) =>
      /NaN|Infinity/.test(`${e.getAttribute("d") ?? ""} ${e.getAttribute("transform") ?? ""}`),
    ),
    dialog: cur.dialog,
    connDialog: cur.connDialog,
    view: { w: s.window.innerWidth, h: s.window.innerHeight },
  };
});

const onFirewall = () => route.current === "/firewall" && flow.current.pane !== null;
/** 拖拉座標要在視窗內且非負（節點被拖到畫面外時跳過） */
const visible = (p: { x: number; y: number }) => p.x >= 1 && p.y >= 1 && p.x < flow.current.view.w - 1 && p.y < flow.current.view.h - 1;
const clampRange = (lo: number, hi: number, max: number): [number, number] => {
  const a = Math.max(1, Math.min(lo, max - 2));
  const b = Math.max(a, Math.min(hi, max - 2));
  return [Math.round(a), Math.round(b)];
};
const vms = () => flow.current.nodes.filter((n) => n.type === "vm");

const { email, password } = ACCOUNTS.student;
export const login = actions(() => (onLogin.current ? [loginAs(email, password)] : []));
const go = actions(() => (route.current !== "/firewall" ? [goto("/firewall")] : []));

const drag = actions(() => {
  const p = flow.current.pane;
  if (!p) return [];
  const { w, h } = flow.current.view;
  return vms()
    .map((n) => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 }))
    .filter(visible)
    .map((from) => ({
      MouseDrag: {
        from,
        to: { x: clampRange(p.x + 40, p.x + p.w - 40, w), y: clampRange(p.y + 40, p.y + p.h - 40, h) },
        steps: 12,
        delayMillis: 15,
      },
    }));
});
const connect = actions(() => {
  const out: any[] = [];
  for (const h of flow.current.handles)
    for (const n of flow.current.nodes)
      if (n.id !== h.node && n.type !== "vmGroup") {
        const to = { x: n.x + n.w / 2, y: n.y + n.h / 2 };
        if (visible(h) && visible(to)) out.push({ MouseDrag: { from: { x: h.x, y: h.y }, to, steps: 15, delayMillis: 15 } });
      }
  return out;
});
/** F3：從節點自己的 handle 拉回自己身上 */
const selfConnect = actions(() =>
  flow.current.handles
    .map((h) => ({ h, n: flow.current.nodes.find((n) => n.id === h.node && n.type !== "vmGroup") }))
    .map(({ h, n }) => ({ h, to: n && { x: n.x + n.w / 2, y: n.y + n.h / 2 } }))
    .filter(({ h, to }) => to && visible(h) && visible(to))
    .map(({ h, to }) => ({ MouseDrag: { from: { x: h.x, y: h.y }, to: to!, steps: 15, delayMillis: 15 } })),
);
const ESCAPE = 27;
const DELETE = 46;
const BACKSPACE = 8;
/** F7：先點選節點或連線（safeClicks）再按刪除鍵 */
const deleteKeys = actions(() => [{ PressKey: { code: DELETE } }, { PressKey: { code: BACKSPACE } }]);

/** F8：切換 Controls 的鎖定（隨機點擊很少點到這顆，3 分鐘實測一次都沒有） */
const toggleLock = registerCustomAction("toggleLock", async (document) => {
  (document.querySelector(".react-flow__controls-interactive") as HTMLButtonElement | null)?.click();
});

/** 對話框開著時只能按 Escape；沒開時拖、拉線、點畫面上的安全元素 */
export const explore = weighted([
  [1, go],
  [6, drag.when(() => onFirewall() && !flow.current.dialog)],
  [6, connect.when(() => onFirewall() && !flow.current.dialog)],
  [1, selfConnect.when(() => onFirewall() && !flow.current.dialog)],
  [3, safeClicks.when(() => onFirewall() && !flow.current.dialog)],
  [1, deleteKeys.when(() => onFirewall() && !flow.current.dialog)],
  [1, actions(() => [toggleLock()]).when(() => onFirewall() && !flow.current.dialog)],
  [1, actions(() => ["Wait" as const])],
] as any).when(() => !onLogin.current && !flow.current.dialog);
export const closeDialog = actions(() => [{ PressKey: { code: ESCAPE } }]).when(() => flow.current.dialog);

/** F1：VM 節點不重複、都來自伺服器資料；畫面條件沒變時不會少（篩選、收合會減少節點，但拖拉、拉線不會） */
export const vmNodesConsistent = always(() => {
  const ids = vms().map((n) => n.id);
  return new Set(ids).size === ids.length && ids.every((id) => FIXTURE_VMS.has(id)) && flow.current.lost.length === 0;
});

/** F2：節點位置永遠是有限數字（拖到邊界、快速連續拖動不產生 NaN）；連線的 SVG 屬性也不能有 NaN */
export const nodePositionsFinite = always(() =>
  !flow.current.nanEdges &&
  flow.current.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y) && !/NaN|Infinity/.test(n.transform)),
);

/** F3′／F6：寫入一律被拒（409），畫面上的連線不能多於伺服器的資料超過 5 秒（不留下沒存成功的連線）；
 *  篩選只會讓連線變少，所以只檢查「變多」 */
export const noUnsavedEdges = always(
  now(() => !flow.current.dialog && flow.current.edges > FIXTURE_EDGES).implies(
    eventually(() => flow.current.dialog || flow.current.edges <= FIXTURE_EDGES).within(5, "seconds"),
  ),
);

/** F4：對話框按 Escape 會在 3 秒內關閉 */
export const dialogClosesOnEscape = always(now(() => flow.current.dialog).implies(eventually(() => !flow.current.dialog).within(3, "seconds")));

type Pt = { x: number; y: number };
type Box = { x: number; y: number; w: number; h: number };
const inside = (p: Pt, n: Box) => p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h;
const near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) <= 6;
const lastDrag = () => {
  const a: any = lastAction.current;
  return a && typeof a === "object" && "MouseDrag" in a ? (a.MouseDrag as { from: Pt; to: Pt }) : null;
};
const lastKey = () => {
  const a: any = lastAction.current;
  return a && typeof a === "object" && "PressKey" in a ? (a.PressKey.code as number) : null;
};
/** 前後兩個 state 的節點位置一樣（畫面沒在縮放、平移）；關對話框後的 fitView 動畫中，拉線的座標對不到節點 */
const viewSteady = (p: any) =>
  p.nodes.length === flow.current.nodes.length &&
  p.nodes.every((n: any, i: number) => {
    const c = flow.current.nodes[i];
    return c.id === n.id && Math.abs(c.x - n.x) <= 1 && Math.abs(c.y - n.y) <= 1 && Math.abs(c.w - n.w) <= 1;
  });
/** 上一步是拉線、而且這一步才開出對話框時，回傳拉線的兩端節點 id（依上一個 state 的位置判斷；畫面在動時不判斷） */
const connectedNow = () => {
  const d = lastDrag();
  const p = flow.current.prev;
  if (!d || !p || p.dialog || !flow.current.connDialog || !viewSteady(p)) return null;
  const h = p.handles.find((x: Pt) => near(x, d.from));
  const to = p.nodes.find((n: any) => n.type !== "vmGroup" && inside(d.to, n));
  return h && to ? { from: h.node as string, to: to.id as string } : null;
};
const dialogKey = (id: string) => (id === "gateway" ? "internet" : id);

/** F3：拉線的起點和終點是同一個節點時，不開新增連線對話框 */
export const noSelfConnection = always(() => {
  const c = connectedNow();
  return !(c && c.from === c.to);
});

/** F5：拉線開出的對話框，預填的兩端等於拉線的兩端（上網、對外開放只有一台機器；機器對機器有來源與目標） */
export const connectionPrefill = always(() => {
  const c = connectedNow();
  if (!c || c.from === c.to) return true;
  const [a, b] = [dialogKey(c.from), dialogKey(c.to)];
  const e = flow.current.ends;
  if (a === "internet") return e.vm === null || e.vm === b;
  if (b === "internet") return e.vm === null || e.vm === a;
  return e.src === null || (e.src === a && e.tgt === b);
});

/** F7：按 Delete 或 Backspace 不會刪掉節點或連線（deleteKeyCode={null}；焦點在輸入框時是刪字，不算） */
export const deleteKeyKeepsElements = always(() => {
  const k = lastKey();
  const p = flow.current.prev;
  if ((k !== DELETE && k !== BACKSPACE) || !p || p.focusInput || p.dialog) return true;
  const count = (nodes: any[]) => nodes.filter((n) => n.type === "vm" || n.type === "gateway").length;
  return count(flow.current.nodes) >= count(p.nodes) && flow.current.edges >= p.edges;
});

/** F8：Controls 鎖定時，拖動節點不會移動它（比 flow 座標：鎖定時拖曳會變成平移畫面，螢幕座標會變） */
export const lockedNodesStay = always(() => {
  const d = lastDrag();
  const p = flow.current.prev;
  if (!d || !p?.locked) return true;
  const hit = p.nodes.find((n: any) => n.type === "vm" && inside(d.from, n));
  const cur = hit && flow.current.nodes.find((n) => n.id === hit.id);
  return !cur || cur.transform === hit.transform;
});
