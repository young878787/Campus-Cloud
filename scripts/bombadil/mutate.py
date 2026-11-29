#!/usr/bin/env python3
"""規則有效性驗證（計畫 P5）：刻意改壞一處，確認對應的規則或稽核會抓到。

每個 mutation：改檔 → 跑 run.sh（--exit-on-violation）→ 讀 summary.json 判定 → 一定還原檔案。
vite dev server 會熱更新，改前端程式不用重啟；改 fixtures 會在下一輪 bombadil 啟動時讀到。

用法（repo 根目錄，先 stack.sh up）：
    scripts/bombadil/mutate.py [名稱...] [--time 3m]
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


@dataclass
class Mutation:
    name: str
    rule: str  # 預期抓到的性質名稱；"audit" 表示 L6 寫入稽核
    spec: str
    file: str
    old: str
    new: str
    why: str
    # 其他規則可能先違反（例如管理頁本身就有管理員連結）；要確認指定規則也會觸發時設 False
    exit_early: bool = True
    # 要先走到特定畫面才觸發的 mutation 給較長的時間（預設用 --time）
    time: str | None = None
    # 同一個檔案裡還要一起改的地方 [(old, new), ...]
    extra: list[tuple[str, str]] = field(default_factory=list)


MUTATIONS = [
    Mutation(
        "admin-routes-open", "adminRoutesShowNotFound", "student", "frontend/src/App.jsx",
        "          {/* 系統管理 */}\n          {isAdmin && (",
        "          {/* 系統管理 */}\n          {true && (",
        "系統管理路由對所有角色開放（前端守衛拿掉）",
        exit_early=False,
    ),
    Mutation(
        "teach-route-open", "teachRoutesRedirectStudent", "student", "frontend/src/App.jsx",
        'element={canTeach ? <ClassManagementPage /> : <Navigate to="/dashboard" replace />}',
        'element={<ClassManagementPage />}',
        "班級管理頁對學生開放（拿掉 canTeach 導向）",
        exit_early=False,
    ),
    Mutation(
        "admin-link-leak", "noAdminLinks", "student", "frontend/src/components/Sidebar/Sidebar.jsx",
        '            <span className={styles.brandText}>SkyLab</span>',
        '            <span className={styles.brandText}>SkyLab</span><a href="/admin">admin</a>',
        "側欄對學生露出管理員入口",
    ),
    Mutation(
        "broken-text", "noBrokenText", "student", "frontend/src/components/Sidebar/Sidebar.jsx",
        '            <span className={styles.brandText}>SkyLab</span>',
        '            <span className={styles.brandText}>SkyLab {String(undefined)}</span>',
        "畫面出現 undefined",
    ),
    Mutation(
        "unmarked-write", "noWriteAttempted", "student", "frontend/src/pages/personal/dashboard/MachineCard.jsx",
        '<button type="button" data-bombadil="danger" className={styles.launchButton}',
        '<button type="button" className={styles.launchButton}',
        "首頁機器卡的「啟動並進入」漏標 data-bombadil（點了就送出 POST /resources/102/start；L4 漏網，由 L3 擋下並回報）",
        # 原本用 AI 浮動助手的建議問題鈕，要先打開助手才點得到，6 分鐘內仍會漏（2026-11-27 完整執行 1 次漏抓）；
        # 改用首頁一步就點得到的鈕。執行中的 101 會開主控台（502，noServerErrors 先違反），所以不提早結束
        exit_early=False,
    ),
    Mutation(
        "missing-fixture", "noServerErrors", "student", "frontend/bombadil/lib/fixtures.ts",
        '  { method: "GET", path: /^\\/api\\/v1\\/quotas\\/my-usage$/,',
        '  { method: "GET", path: /^\\/api\\/v1\\/quotas\\/my-usage-disabled$/,',
        "拿掉 /quotas/my-usage 的 fixture，後端沒有 PVE 會 502",
    ),
    Mutation(
        "guard-leak", "audit", "student", "frontend/bombadil/lib/guard.ts",
        "const QUERY_POST_ALLOW = /^\\/api\\/v1\\/(",
        "const QUERY_POST_ALLOW = /^\\/api\\/v1\\/(users\\/me\\/user-guides\\/[^/]+\\/seen|",
        "L3 誤把會寫資料庫的端點放行（導覽已看過），L6 稽核要抓到",
    ),
    Mutation(
        "guide-no-escape", "dialogClosesOnEscape", "firewall", "frontend/src/components/UserGuide/UserGuide.jsx",
        "      completeRef.current?.({ dismissed: true });",
        "      void completeRef;",
        "頁面導覽按 Esc 不會關（還原 70f91bcd 之前的行為）",
        # 防火牆導覽不會自動打開，要隨機點到「頁面導覽」鈕：3 分鐘實測 5 次中 1 次漏抓、1 次 155 秒才抓到
        time="6m",
    ),
    Mutation(
        "component-throw", "noUncaughtExceptions", "student", "frontend/src/components/Sidebar/Sidebar.jsx",
        '            <span className={styles.brandText}>SkyLab</span>',
        '            <span ref={() => setTimeout(() => { throw new Error("mutation: component-throw"); })}'
        ' className={styles.brandText}>SkyLab</span>',
        "側欄掛載後丟出未捕捉的例外（G1）",
    ),
    Mutation(
        "teach-link-leak", "noTeachLinks", "student", "frontend/src/components/Sidebar/Sidebar.jsx",
        '            <span className={styles.brandText}>SkyLab</span>',
        '            <span className={styles.brandText}>SkyLab</span><a href="/class-management">teach</a>',
        "側欄對學生露出教學入口",
    ),
    Mutation(
        "drag-drops-node", "vmNodesConsistent", "firewall", "frontend/src/pages/network/firewall/FirewallPage.jsx",
        "    setNodes((prev) => applyMoves(prev, moves));\n    mergePendingLayout",
        "    setNodes((prev) => applyMoves(prev, moves).filter((n, _, all) => n.id !== all.find((m) => m.type === \"vm\")?.id));\n"
        "    mergePendingLayout",
        "拖完節點後少了一台 VM（F1）",
    ),
    Mutation(
        "drag-nan", "nodePositionsFinite", "firewall", "frontend/src/pages/network/firewall/FirewallPage.jsx",
        "    setNodes((prev) => applyMoves(prev, moves));\n    mergePendingLayout",
        "    setNodes((prev) => applyMoves(prev, moves).map((n) => (n.type === \"vm\" ? { ...n, position: { ...n.position, x: NaN } } : n)));\n"
        "    mergePendingLayout",
        "拖完節點後座標變成 NaN（F2′）",
    ),
    Mutation(
        "edge-kept", "noUnsavedEdges", "firewall", "frontend/src/pages/network/firewall/FirewallPage.jsx",
        "    setDialogPreset({ source: toDialogKey(conn.source), target: toDialogKey(conn.target) });",
        # 複製一條既有連線（帶完整 data）：只給 id／source／target 的連線會讓「連線標籤」切換時整張圖崩潰
        "    setEdges((prev) => (prev.length ? [...prev, { ...prev[0], id: \"mutation-edge\" }] : prev));\n"
        "    setDialogPreset({ source: toDialogKey(conn.source), target: toDialogKey(conn.target) });",
        "拉線後先畫上連線，寫入沒成功（取消或被拒）也不移除（F3′／F6）",
    ),
    Mutation(
        "missing-download-fixture", "noUnexpectedClientErrors", "student", "frontend/bombadil/lib/fixtures.ts",
        "/template-manual\\/[^\\/]+\\/download$/",
        "/template-manual\\/[^\\/]+\\/download-disabled$/",
        "拿掉範本手冊下載的 fixture，打到真後端回 403（G4）",
        time="6m",  # 要走到機器詳情頁、點到手冊的下載鈕
    ),
    Mutation(
        "self-connect", "noSelfConnection", "firewall", "frontend/src/pages/network/firewall/FirewallPage.jsx",
        "    (conn) => Boolean(conn?.source && conn?.target && conn.source !== conn.target),",
        "    (conn) => Boolean(conn?.source && conn?.target),",
        "拉線允許自己連自己（拿掉 isValidConnection 的判斷，F3）",
        # onConnect 裡還有同樣的判斷：只拿掉 isValidConnection 時對話框不會開，要兩處一起拿掉
        extra=[("    if (!conn?.source || !conn?.target || conn.source === conn.target) return;",
                "    if (!conn?.source || !conn?.target) return;")],
    ),
    Mutation(
        "prefill-swapped", "connectionPrefill", "firewall", "frontend/src/pages/network/firewall/FirewallPage.jsx",
        "    setDialogPreset({ source: toDialogKey(conn.source), target: toDialogKey(conn.target) });",
        "    setDialogPreset({ source: toDialogKey(conn.target), target: toDialogKey(conn.source) });",
        "拉線開出的對話框把來源與目標對調（F5）",
    ),
    Mutation(
        "delete-key", "deleteKeyKeepsElements", "firewall", "frontend/src/pages/network/firewall/FirewallPage.jsx",
        "              deleteKeyCode={null}",
        '              deleteKeyCode={["Delete", "Backspace"]}',
        "按 Delete／Backspace 會刪掉選取的節點或連線（F7）",
    ),
    Mutation(
        "lock-ignored", "lockedNodesStay", "firewall", "frontend/src/pages/network/firewall/FirewallPage.jsx",
        "    setNodes(nextNodes);",
        "    setNodes(nextNodes.map((n) => ({ ...n, draggable: true })));",
        "每個節點都設 draggable: true，Controls 鎖定後仍拖得動（F8）",
    ),
    Mutation(
        "console-error", "noConsoleErrors", "student", "frontend/src/components/Sidebar/Sidebar.jsx",
        '            <span className={styles.brandText}>SkyLab</span>',
        '            <span ref={() => console.error("mutation: console-error")} className={styles.brandText}>SkyLab</span>',
        "側欄掛載時寫一筆 console.error（G2）",
    ),
    Mutation(
        "loading-forever", "loadingFinishes", "student", "frontend/bombadil/lib/guard.ts",
        '            return json(typeof f.body === "function" ? f.body(url) : f.body, 200);',
        '            if (url.pathname === "/api/v1/resources/my") return new w.Promise(() => {});\n'
        '            return json(typeof f.body === "function" ? f.body(url) : f.body, 200);',
        "「我的機器」的 fixture 永遠不回應，頁面一直停在載入中（G6）",
    ),
    Mutation(
        "cancel-confirms", "confirmCancelNoWrite", "admin", "frontend/src/components/ConfirmDialog/ConfirmProvider.jsx",
        '<button type="button" className={styles.btnSecondary} onClick={() => close(false)}>',
        '<button type="button" className={styles.btnSecondary} onClick={() => close(true)}>',
        "確認框的取消鈕變成確認（G7）",
        exit_early=False,  # 送出的寫入也會讓 noWriteAttempted 違反；跑滿時間確認 G7 也有抓到
    ),
    Mutation(
        "anon-dashboard", "anonNoDashboard", "anon", "frontend/src/App.jsx",
        "      {user ? (",
        "      {true ? (",
        "未登入也進得了登入後的版面（拿掉 App.jsx 的登入分支，S3）",
        exit_early=False,  # 沒有使用者資料時頁面可能先丟例外；跑滿時間確認 S3 也有抓到
    ),
    Mutation(
        "page-overflow", "noHorizontalOverflow", "student", "frontend/src/components/PageHeader/PageHeader.jsx",
        "    <div className={styles.pageHeader}>",
        "    <div className={styles.pageHeader} style={{ minWidth: 600 }}>",
        "頁首固定至少 600px 寬，手機寬度會出現水平捲動（G8）",
        time="6m",  # 要等隨機切到手機寬度
    ),
    Mutation(
        "power-menu-status", "powerMenuMatchesStatus", "student", "frontend/src/components/PowerMenu/PowerMenu.jsx",
        'needs: "stopped", tone: "ok"',
        'needs: "poweredOn", tone: "ok"',
        "電源選單的開機改成開機中也能按（M1）",
        time="6m",
    ),
    Mutation(
        "detail-tab-error", "detailTabsNoError", "student", "frontend/bombadil/lib/fixtures.ts",
        r"\/specs$/,",
        r"\/specs-disabled$/,",
        "拿掉規格分頁的 fixture，分頁顯示錯誤狀態（M2）",
        exit_early=False,  # 打到真後端的錯誤回應會先讓 5xx／4xx 規則違反
        time="6m",
    ),
    Mutation(
        "quota-uncapped", "specSlidersWithinQuota", "student", "frontend/src/pages/personal/resources/detail/SpecificationsTab.jsx",
        "const quotaLeft = quotaRemaining(quotaUsage);",
        "const quotaLeft = quotaRemaining(null);",
        "規格滑桿不受剩餘配額限制（M3）",
        time="6m",
    ),
    Mutation(
        "disk-shrinkable", "specSlidersWithinQuota", "student", "frontend/src/pages/personal/resources/detail/SpecificationsTab.jsx",
        "const diskMin = currentDisk || 1;",
        "const diskMin = 1;",
        "磁碟滑桿下限改成 1，可以縮小（M3）",
        time="6m",
    ),
    Mutation(
        "shared-manageable", "sharedMachineNoOwnerTabs", "student", "frontend/src/pages/personal/resources/detail/ResourceDetailPage.jsx",
        'const isShared = access?.access_role === "shared";',
        "const isShared = false;",
        "被分享的機器當成自己的，顯示規格、操作紀錄等擁有者分頁（M4）",
        time="6m",
    ),
    Mutation(
        "search-blank", "listNotBlankAfterSearch", "admin", "frontend/src/pages/system/admin/AdminPage.jsx",
        ") : visibleUsers.length === 0 ? (\n          <EmptyState",
        ") : visibleUsers.length === 0 ? (query.trim() ? null :\n          <EmptyState",
        "使用者清單搜尋不到時不顯示 EmptyState，清單區一片空白（A2）",
        time="6m",
    ),
]


def run(m: Mutation, time: str) -> dict:
    path = REPO / m.file
    original = path.read_text(encoding="utf-8")
    pairs = [(m.old, m.new), *m.extra]
    if any(original.count(old) != 1 for old, _ in pairs):
        return {"name": m.name, "result": "ERROR", "detail": f"{m.file} 找不到唯一的替換點"}
    mutated = original
    for old, new in pairs:
        mutated = mutated.replace(old, new)
    try:
        path.write_text(mutated, encoding="utf-8")
        args = [str(REPO / "scripts/bombadil/run.sh"), m.spec, m.time or time]
        if m.rule != "audit" and m.exit_early:
            args.append("--exit-on-violation")
        proc = subprocess.run(args, cwd=REPO, capture_output=True, text=True)
    finally:
        path.write_text(original, encoding="utf-8")
        # 還原這一輪可能漏進資料庫的狀態（guard-leak 會寫入「導覽已看過」），不影響下一個 mutation
        subprocess.run([str(REPO / "scripts/bombadil/stack.sh"), "reset-state"], cwd=REPO, check=True)
    out_dir = next((line.split("out=", 1)[1].strip() for line in proc.stderr.splitlines() if "out=" in line), None)
    summary = json.loads((Path(out_dir) / "summary.json").read_text(encoding="utf-8")) if out_dir else {}
    if m.rule == "audit":
        caught = bool(summary.get("audit_failed"))
    else:
        caught = m.rule in summary.get("violations", {})
    return {
        "name": m.name,
        "why": m.why,
        "rule": m.rule,
        "result": "CAUGHT" if caught else "MISSED",
        "exit": proc.returncode,
        "violations": summary.get("violations"),
        "first": summary.get("first_violation", {}).get(m.rule),
        "audit_failed": summary.get("audit_failed"),
        "run": out_dir,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*")
    ap.add_argument("--time", default="3m")
    a = ap.parse_args()
    selected = [m for m in MUTATIONS if not a.names or m.name in a.names]
    results = []
    for m in selected:
        r = run(m, a.time)
        results.append(r)
        print(json.dumps(r, ensure_ascii=False), flush=True)
    missed = [r["name"] for r in results if r["result"] != "CAUGHT"]
    print(f"caught {len(results) - len(missed)}/{len(results)}" + (f"；未抓到：{', '.join(missed)}" if missed else ""))
    return 1 if missed else 0


if __name__ == "__main__":
    sys.exit(main())
