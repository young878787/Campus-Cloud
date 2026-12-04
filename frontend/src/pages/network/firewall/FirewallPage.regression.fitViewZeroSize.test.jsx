// @vitest-environment happy-dom
/*
 * 回歸（Bombadil G2 抓到，計畫 §13 B6）：手機寬度進 /firewall 時偶發 React 警告
 * "Received NaN for the cx／cy／r／x／y attribute"（React Flow 的 Background 點陣）。
 * 機制：重建拓撲後的 fitView 帶動畫（duration），d3-zoom 用畫布範圍做縮放插值；畫布 0×0 時插值算出 NaN，
 * 整張圖的 viewport 變成 NaN。原始觸發時序沒能穩定重現，這裡直接重現機制：畫布 0×0 時不能做有動畫的 fitView，
 * 等畫布有大小再補做。
 */
import { act, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import FirewallPage from "./FirewallPage";
import { createTestQueryClient, withQueryClient } from "../../../queries/testing";

const mocks = vi.hoisted(() => ({
  getTopology: vi.fn(),
  fitView: vi.fn(),
  t: (key) => key,
  toast: { success: vi.fn(), error: vi.fn() },
}));

/* 假的 React Flow：掛上後交出 instance，並像真的一樣在節點畫出來後回填 measured 尺寸 */
vi.mock("@xyflow/react", () => {
  const useFlowState = (initial) => {
    const [value, setValue] = useState(initial);
    const onChange = (changes) => setValue((prev) => prev.map((node) => {
      const change = changes.find((c) => c.id === node.id && c.type === "dimensions");
      return change ? { ...node, measured: change.dimensions } : node;
    }));
    return [value, setValue, onChange];
  };
  function ReactFlow({ nodes = [], onInit, onNodesChange, children }) {
    useEffect(() => { onInit?.({ fitView: mocks.fitView }); }, []);
    const unmeasured = nodes.filter((n) => !n.hidden && !n.measured).map((n) => n.id).join(",");
    useEffect(() => {
      if (unmeasured) onNodesChange(unmeasured.split(",").map((id) => ({ id, type: "dimensions", dimensions: { width: 120, height: 48 } })));
    }, [unmeasured]);
    return <div data-testid="flow">{children}</div>;
  }
  return {
    ReactFlow,
    useNodesState: useFlowState,
    useEdgesState: useFlowState,
    Background: () => null,
    BackgroundVariant: { Dots: "dots" },
    Controls: () => null,
    MiniMap: () => null,
    Panel: () => null,
  };
});
vi.mock("@xyflow/react/dist/style.css", () => ({}));
vi.mock("../../../services/firewall", () => ({
  getTopology: mocks.getTopology,
  deleteConnection: vi.fn(),
  saveLayout: vi.fn(() => Promise.resolve({})),
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal(),
  useTranslation: () => ({ t: mocks.t }),
}));
vi.mock("../../../contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("../../../hooks/useToast", () => ({ useToast: () => mocks.toast }));
vi.mock("../../../components/ConfirmDialog/ConfirmProvider", () => ({ useConfirm: () => vi.fn() }));
vi.mock("../../../components/PageHeader/PageHeader", () => ({ default: () => null }));
vi.mock("../../../components/LoadingState/LoadingState", () => ({ default: () => <div data-testid="loading" /> }));
vi.mock("../../../components/EmptyState/EmptyState", () => ({ default: () => null }));
vi.mock("../../../components/RulesPanel/RulesPanel", () => ({ default: () => null }));
vi.mock("../../../components/ConnectionDialog/ConnectionDialog", () => ({ default: () => null }));
vi.mock("./ConnectionDetailPanel", () => ({ default: () => null }));
vi.mock("./nodes/GatewayNode", () => ({ default: () => null }));
vi.mock("./nodes/VMNode", () => ({ default: () => null }));
vi.mock("./nodes/GroupNode", () => ({ default: () => null }));
vi.mock("./edges/ConnectionEdge", () => ({ default: () => null }));

/* 可手動觸發的 ResizeObserver（happy-dom 沒有版面，尺寸由測試指定） */
const observers = [];
class FakeResizeObserver {
  constructor(callback) { this.callback = callback; observers.push(this); }
  observe() {}
  disconnect() {}
}

let root;
let host;
let client;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

function setCanvasSize(width, height) {
  const wrap = host.querySelector('[data-guide="firewall-map"]');
  Object.defineProperty(wrap, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(wrap, "clientHeight", { configurable: true, value: height });
  act(() => observers.forEach((o) => o.callback([])));
}

beforeEach(() => {
  vi.resetAllMocks();
  observers.length = 0;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  mocks.getTopology.mockResolvedValue({
    nodes: [101, 102].map((vmid) => ({
      vmid, name: `vm-${vmid}`, node_type: "vm", position_x: 0, position_y: vmid, ip_address: `10.0.0.${vmid}`,
    })),
    edges: [],
  });
  client = createTestQueryClient();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test("畫布 0×0 時不做有動畫的 fitView，畫布有大小後才補做一次", async () => {
  await act(async () => { root.render(withQueryClient(<FirewallPage />, client)); });
  await flush();

  /* 節點已量到尺寸，但畫布還是 0×0（happy-dom 沒有版面） */
  expect(host.querySelector('[data-guide="firewall-map"]')).toBeTruthy();
  expect(mocks.fitView).not.toHaveBeenCalled();

  setCanvasSize(800, 600);
  await flush();
  expect(mocks.fitView).toHaveBeenCalledTimes(1);
});
