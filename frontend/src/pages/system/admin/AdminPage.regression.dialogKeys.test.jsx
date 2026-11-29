// @vitest-environment happy-dom
/*
 * 回歸重現（Bombadil G2 抓到，計畫 §13 B5）：UserModal 跟 RegistrationSettingsDialog 是同一層的兄弟，
 * key 都用各自從 1 起算的開啟序號。「註冊設定」關閉的離場動畫（150ms）還沒播完就按「編輯」，
 * 兩個對話框同時在，key 都是 1：React 警告 "Encountered two children with the same key"。
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import AdminPage from "./AdminPage";
import { withQueryClient } from "../../../queries/testing";

const mocks = vi.hoisted(() => ({
  listAll: vi.fn(),
  getRegistrationPolicy: vi.fn(),
  listPendingRegistrations: vi.fn(),
  confirm: vi.fn(),
  t: (key) => key,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../../../services/users", () => ({
  UsersService: {
    listAll: mocks.listAll,
    getRegistrationPolicy: mocks.getRegistrationPolicy,
    listPendingRegistrations: mocks.listPendingRegistrations,
  },
}));
vi.mock("../../../services/userGroups", () => ({
  UserGroupsService: { list: () => Promise.resolve({ data: [], count: 0 }), members: () => Promise.resolve({ data: [], count: 0 }) },
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal(),
  useTranslation: () => ({ t: mocks.t }),
}));
vi.mock("../../../contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("../../../hooks/useToast", () => ({ useToast: () => mocks.toast }));
vi.mock("../../../components/ConfirmDialog/ConfirmProvider", () => ({ useConfirm: () => mocks.confirm }));
vi.mock("../../../components/LoadingState/LoadingState", () => ({ default: () => <div data-testid="loading" /> }));

let root;
let host;
let consoleError;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getRegistrationPolicy.mockResolvedValue({ signup_enabled: true, approval_required: false, google_signup_enabled: true });
  mocks.listPendingRegistrations.mockResolvedValue({ data: [] });
  mocks.listAll.mockResolvedValue([
    { id: "me", email: "me@example.edu", full_name: "user-me", role: "admin", is_active: true, created_at: "2026-09-01T00:00:00Z" },
    { id: "s1", email: "s1@example.edu", full_name: "student-1", role: "student", is_active: true, created_at: "2026-09-01T00:00:00Z" },
  ]);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  consoleError.mockRestore();
});

const buttonByText = (text) => [...host.querySelectorAll("button")].find((button) => button.textContent.includes(text));

test("「註冊設定」離場動畫還沒播完就開「編輯」，不會出現重複的 key", async () => {
  await act(async () => { root.render(withQueryClient(<AdminPage />)); });
  await flush();

  await act(async () => { buttonByText("AdminPage.registrationSettingsTitle").click(); });
  expect(document.body.querySelector("[role='dialog']")).toBeTruthy();
  /* Esc 關閉，不等 150ms 離場動畫就開第一次的編輯對話框（兩邊序號都是 1） */
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  await act(async () => { host.querySelector('[data-guide="admin-user-edit"]').click(); });

  expect(document.body.querySelectorAll("[role='dialog']").length).toBe(2);
  const keyWarnings = consoleError.mock.calls.filter((args) => String(args[0]).includes("same key"));
  expect(keyWarnings).toEqual([]);
});
