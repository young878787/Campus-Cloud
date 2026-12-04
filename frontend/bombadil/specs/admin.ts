/** 管理員角色的唯讀探索（計畫 §5：G 系列） */
import { exploration } from "../lib/explore.ts";

export * from "../properties/common.ts";
// M3 不適用管理員（不受配額限制）
export { powerMenuMatchesStatus, detailTabsNoError, sharedMachineNoOwnerTabs } from "../properties/machine.ts";
export * from "../properties/lists.ts";

export const { login, explore, settle } = exploration("admin");
