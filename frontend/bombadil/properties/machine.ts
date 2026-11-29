/**
 * 機器頁面的性質（M 系列，見計畫 §14.3）。資料來自 lib/fixtures.ts：101 running、102 stopped、104 被分享。
 */
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";
import { FIXTURES } from "../lib/fixtures.ts";

const fixtureBody = (path: string): any => FIXTURES.find((f) => f.method === "GET" && f.path.test(path))?.body;

/** 規則判斷的結果在同一路由上連續不成立多久（ms）。資料剛載入、畫面還沒跟上的瞬間不算 */
function badFor(w: any, name: string, bad: boolean): number {
  const st = (w.__bbBadSince ??= {});
  const key = `${name}|${w.location.pathname}`;
  if (!bad) {
    delete st[key];
    return 0;
  }
  st[key] ??= Date.now();
  return Date.now() - st[key];
}
const GRACE_MS = 1000;

/** 規則判斷的結果在同一路由上連續幾個 state 不成立 */
function badStates(w: any, name: string, bad: boolean): number {
  const st = (w.__bbBadStates ??= {});
  const key = `${name}|${w.location.pathname}`;
  st[key] = bad ? (st[key] ?? 0) + 1 : 0;
  return st[key];
}

/**
 * 電源選單（PowerMenu 預設的五個動作）可按的項目。用圖示名稱辨認（MIcon 的 ligature 文字）；
 * 呼叫端自帶 items 的選單（整組機器）沒有 replay，不在此列。
 */
const powerMenu = extract((s) => {
  const menu = s.document.querySelector('[data-guide="resource-power-menu"]');
  if (!menu) return null;
  const enabled: Record<string, boolean> = {};
  for (const b of Array.from(menu.querySelectorAll('button[role="menuitem"]'))) {
    const icon = b.querySelector('[class*="material-icons"]')?.textContent?.trim() ?? "";
    enabled[icon] = !(b as HTMLButtonElement).disabled;
  }
  return "replay" in enabled ? enabled : null;
});

/**
 * M1：電源選單只開放符合機器狀態的動作。開機（play_arrow）只在 stopped／paused 可按，
 * 強制停止（stop）在 running／starting、關機／重設／重開在 running 才可按，所以開機不會跟其他四個同時可按。
 * 不用讀機器狀態：狀態對應錯誤時一定會出現兩邊同時可按（running 時開機可按，或 stopped 時重開可按）。
 */
export const powerMenuMatchesStatus = always(() => {
  const en = powerMenu.current;
  return !en || !(en.play_arrow && (en.stop || en.power_settings_new || en.restart_alt || en.replay));
});

/** 詳情頁（個人與管理員）上看得到的錯誤狀態（ErrorState：EmptyState 加 error_outline 圖示） */
const detailError = extract((s) => {
  if (!/^\/(my-resources|resource-mgmt)\/\d+$/.test(s.window.location.pathname)) return false;
  return Array.from(s.document.querySelectorAll("[data-empty-state]")).some(
    (el) => el.querySelector('[class*="material-icons"]')?.textContent?.trim() === "error_outline" &&
      (el as HTMLElement).getClientRects().length > 0,
  );
});

/** M2：機器詳情各分頁沒有錯誤狀態（10 秒內載完由 G6 loadingFinishes 負責） */
export const detailTabsNoError = always(() => !detailError.current);

/** 規格表單（SpecificationsTab）三條滑桿的範圍；fixture 的規格與配額 → 預期範圍，在頁面裡比對 */
const QUOTA = fixtureBody("/api/v1/quotas/my-usage");
const SPECS = fixtureBody("/api/v1/resources/101/specs");
const left = (max: number, used: number) => (max > 0 ? Math.max(0, max - used) : Infinity);
/* 兩個 fixture 有一個不在（例如 mutation 拿掉 specs 的 fixture）就不檢查，畫面上的數字來自真後端 */
const SPEC_LIMITS = QUOTA && SPECS
  ? {
      coresMax: SPECS.cpu_cores + left(QUOTA.quota.max_cpu_cores, QUOTA.used_cpu_cores),
      memoryMax: SPECS.memory_mb + left(QUOTA.quota.max_memory_mb, QUOTA.used_memory_mb),
      diskMin: SPECS.disk_gb,
      diskMax: SPECS.disk_gb + left(QUOTA.quota.max_disk_gb, QUOTA.used_disk_gb),
    }
  : null;

const specSliders = extract((s) => {
  const range = (id: string) => {
    const el = s.document.querySelector(`input[type="range"]#${id}`) as HTMLInputElement | null;
    return el ? { min: Number(el.min), max: Number(el.max) } : null;
  };
  const cores = range("spec-cores");
  const memory = range("spec-memory");
  const disk = range("spec-disk");
  const wrong: string[] = [];
  if (!SPEC_LIMITS) return { wrong, states: 0 };
  if (cores && cores.max > SPEC_LIMITS.coresMax) wrong.push(`cores.max ${cores.max} > ${SPEC_LIMITS.coresMax}`);
  if (memory && memory.max > SPEC_LIMITS.memoryMax) wrong.push(`memory.max ${memory.max} > ${SPEC_LIMITS.memoryMax}`);
  if (disk && disk.min !== SPEC_LIMITS.diskMin) wrong.push(`disk.min ${disk.min} != ${SPEC_LIMITS.diskMin}`);
  if (disk && disk.max > SPEC_LIMITS.diskMax) wrong.push(`disk.max ${disk.max} > ${SPEC_LIMITS.diskMax}`);
  return { wrong, states: badStates(s.window, "specSliders", wrong.length > 0) };
});

/**
 * M3：規格表單的上限不超過「目前值＋剩餘配額」，磁碟下限等於目前大小（只能放大）。
 * 只適用非管理員（管理員不受配額限制）。配額比規格晚到的一瞬間會超過，所以連續 2 個 state 不符才算：
 * 不能用 1 秒寬限，探索在規格分頁通常只停 2 個 state（約 150ms），mutation 實測 6 分鐘都累積不到 1 秒；
 * 沒改壞時 12 輪探索一次都沒出現過不符。
 */
export const specSlidersWithinQuota = always(() => specSliders.current.states < 2);

/** 被分享給測試帳號的機器（fixture 的 access_role=shared） */
const SHARED_VMIDS: number[] = (fixtureBody("/api/v1/resources/my") as any[])
  .filter((r) => r.access_role === "shared")
  .map((r) => r.vmid);
/** 擁有者才看得到的分頁（ResourceDetailPage 的 TABS 中 sharedOnly=false 者） */
const OWNER_TABS = ["specifications", "snapshots", "backups", "auditLogs"];

const sharedOwnerTabs = extract((s) => {
  const m = s.window.location.pathname.match(/^\/my-resources\/(\d+)$/);
  const shown = m && SHARED_VMIDS.includes(Number(m[1]))
    ? OWNER_TABS.filter((k) => s.document.querySelector(`[data-guide-tab="resource-${k}"]`))
    : [];
  return { shown, ms: badFor(s.window, "sharedOwnerTabs", shown.length > 0) };
});

/** M4：被分享的機器不顯示擁有者才有的管理分頁（身分查詢回來前的一瞬間不算） */
export const sharedMachineNoOwnerTabs = always(() => sharedOwnerTabs.current.ms <= GRACE_MS);
