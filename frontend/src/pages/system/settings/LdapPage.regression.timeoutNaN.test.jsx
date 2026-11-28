// @vitest-environment happy-dom
/*
 * 回歸重現（Bombadil G2 抓到，計畫 §13 B3）：連線逾時欄位清空時 onChange 拿 valueAsNumber 得到 NaN，
 * 表單 state 變成 NaN：React 警告 "Received NaN for the `value` attribute"，存檔時 payload 也帶著 NaN。
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createQueryClient } from "../../../queries/queryClient";
import { withQueryClient } from "../../../queries/testing";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  t: (key) => key,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../../../services/ldapConfig", () => ({
  LdapConfigService: { get: mocks.get, update: mocks.update, test: vi.fn() },
}));
vi.mock("../../../hooks/useToast", () => ({ useToast: () => mocks.toast }));
vi.mock("../../../contexts/UnsavedChangesContext", () => ({ useUnsavedChangesGuard: () => {} }));
vi.mock("../../../components/PageHeader/PageHeader", () => ({ default: () => null }));
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal(),
  useTranslation: () => ({ t: mocks.t }),
}));

const { default: LdapPage } = await import("./LdapPage");

const CONFIG = {
  enabled: true,
  server_uri: "ldaps://ldap.example.edu",
  use_starttls: false,
  bind_dn: "cn=svc",
  has_bind_password: true,
  user_search_base: "ou=people",
  user_filter_template: "(uid={username})",
  email_attribute: "mail",
  name_attribute: "cn",
  teacher_group_dn: "",
  admin_group_dn: "",
  auto_create_users: true,
  connect_timeout_seconds: 5,
};

let host;
let root;
let client;
let consoleError;

beforeEach(() => {
  vi.resetAllMocks();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  client = createQueryClient({ queries: { retry: false, refetchInterval: false } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  consoleError.mockRestore();
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

function timeoutInput() {
  const label = [...host.querySelectorAll("label")]
    .find((el) => el.textContent.includes("LdapTab.connectTimeoutSeconds"));
  return label?.querySelector("input");
}

test("clearing the connect timeout never puts NaN into the form or the saved payload", async () => {
  mocks.get.mockResolvedValue(CONFIG);
  mocks.update.mockResolvedValue(CONFIG);
  await act(async () => root.render(withQueryClient(<LdapPage />, client)));
  await flush();

  const input = timeoutInput();
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  await act(async () => {
    input.focus();
    setValue.call(input, "");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.blur());
  await act(async () => host.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await flush();

  const nanWarnings = consoleError.mock.calls.filter((args) => String(args[0]).includes("NaN"));
  expect(nanWarnings).toEqual([]);
  expect(mocks.update).toHaveBeenCalledTimes(1);
  expect(Number.isNaN(mocks.update.mock.calls[0][0].connect_timeout_seconds)).toBe(false);
});
