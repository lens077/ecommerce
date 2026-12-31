import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AppBar from "./AppBar";

const auth = vi.hoisted(() => ({ isAuthenticated: false, loading: true }));
const searchApi = vi.hoisted(() => ({ callUnaryMethod: vi.fn() }));
vi.mock("@/providers/AuthProvider", () => ({
  useAuthState: () => auth,
  useAuthActions: () => ({ login: vi.fn(), logout: vi.fn() }),
}));
vi.mock("@/hooks/useCart", () => ({ useCartBadge: () => 0 }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@ecommerce/ui", () => ({ LocaleSwitcher: () => null }));
vi.mock("@ecommerce/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  useFormat: () => ({ formatCurrency: String }),
}));
vi.mock("@connectrpc/connect-query", () => ({ callUnaryMethod: searchApi.callUnaryMethod }));
vi.mock("@ecommerce/api", () => ({ getPublicTransport: () => ({}) }));
vi.mock("@/gen/api", () => ({ SearchService: { method: { search: "search" } } }));

afterEach(() => {
  cleanup();
  searchApi.callUnaryMethod.mockReset();
});

describe("AppBar auth loading", () => {
  it.each([false, true])(
    "hides both auth controls until identity is known (authenticated=%s)",
    (authenticated) => {
      auth.isAuthenticated = authenticated;
      auth.loading = true;
      const view = render(<AppBar />);

      // 用 hidden: true 断言「DOM 里有没有」，而不是「此刻看不看得见」。
      // AppBar 的桌面/移动两套控件靠 CSS 媒体查询互斥显示（display: {xs, md}），
      // jsdom 不做布局，可见性判定取决于 matchMedia 补丁的具体返回（见 src/test-setup.ts）：
      // 补丁返回 false 时 MUI 输出 display:none 隐藏其中一套，默认查询会把它过滤掉。
      // 本用例要验的是「身份未知时不渲染任何认证入口」，与当前视口宽度无关，故按存在性断言。
      const q = { hidden: true } as const;
      expect(screen.queryAllByRole("button", { name: "common:action.signIn", ...q })).toHaveLength(
        0,
      );
      expect(screen.queryByRole("button", { name: "account of current user", ...q })).toBeNull();
      expect(screen.queryByRole("button", { name: "show more", ...q })).toBeNull();

      auth.loading = false;
      view.rerender(<AppBar />);
      if (authenticated) {
        expect(screen.getByRole("button", { name: "account of current user", ...q })).toBeTruthy();
        expect(screen.getByRole("button", { name: "show more", ...q })).toBeTruthy();
      } else {
        expect(screen.getAllByRole("button", { name: "common:action.signIn", ...q })).toHaveLength(
          2,
        );
      }
    },
  );
});

describe("AppBar 搜索结果（INT-S）", () => {
  it("结果项是真实链接；Escape 关闭面板并把焦点送回输入框", async () => {
    searchApi.callUnaryMethod.mockResolvedValue({
      products: [
        {
          id: "1",
          spuCode: "SPU-1",
          name: "商品A",
          price: "10",
          quantity: 3,
          mainMediaUrl: "",
        },
      ],
    });
    render(<AppBar />);

    const input = screen.getByRole("textbox", { name: "search" });
    fireEvent.change(input, { target: { value: "灯" } });
    fireEvent.keyDown(input, { key: "Enter" });

    const link = await screen.findByRole("link", { name: /商品A/ });
    expect(link.getAttribute("href")).toBe("/product/SPU-1");
    expect(link.getAttribute("tabindex")).toBeNull();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("link", { name: /商品A/ })).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it("Escape 中止在途请求，迟到响应不重开面板", async () => {
    let resolveFirst!: (value: unknown) => void;
    searchApi.callUnaryMethod.mockImplementationOnce(
      () => new Promise((resolve) => (resolveFirst = resolve)),
    );
    render(<AppBar />);

    const input = screen.getByRole("textbox", { name: "search" });
    fireEvent.change(input, { target: { value: "灯" } });
    fireEvent.keyDown(input, { key: "Enter" });

    fireEvent.keyDown(input, { key: "Escape" });
    resolveFirst({ products: [{ id: "1", spuCode: "SPU-1", name: "迟到商品" }] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText(/迟到商品/)).toBeNull();
  });
});

describe("AppBar 搜索状态（F1–F3）", () => {
  it("首次请求等待期间，面板外有唯一常驻状态区；完成后不重复播报", async () => {
    let resolve!: (value: unknown) => void;
    searchApi.callUnaryMethod.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
    render(<AppBar />);
    const input = screen.getByRole("textbox", { name: "search" });
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    fireEvent.change(input, { target: { value: "灯" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(status.textContent).toBe("appBar.searching");
    expect(document.querySelectorAll('[aria-live="polite"], [role="status"]')).toHaveLength(1);
    resolve({ products: [{ id: "1", spuCode: "SPU-1", name: "商品A" }] });
    await screen.findByRole("link", { name: /商品A/ });
    expect(status.textContent).toBe("appBar.searchResultCount");
    expect(document.querySelectorAll('[aria-live="polite"], [role="status"]')).toHaveLength(1);
  });

  it("正常空结果显示空态，服务失败显示独立错误，保留搜索词，重试成功后清除错误", async () => {
    searchApi.callUnaryMethod.mockResolvedValueOnce({ products: [] });
    render(<AppBar />);
    const input = screen.getByRole("textbox", { name: "search" });
    fireEvent.change(input, { target: { value: "灯" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("appBar.searchEmpty"));
    await new Promise((done) => setTimeout(done, 550));
    searchApi.callUnaryMethod.mockRejectedValueOnce(new Error("503"));
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("appBar.searchError"));
    expect(input).toHaveProperty("value", "灯");
    expect(screen.queryByText("appBar.searchEmpty")).toBeNull();
    searchApi.callUnaryMethod.mockResolvedValueOnce({
      products: [{ id: "1", spuCode: "SPU-1", name: "商品A" }],
    });
    fireEvent.click(screen.getByRole("button", { name: "appBar.searchRetry" }));
    await screen.findByRole("link", { name: /商品A/ });
    expect(screen.getByRole("status").textContent).toBe("appBar.searchResultCount");
    expect(screen.queryByText("appBar.searchError")).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it("搜索按钮获得焦点时，Escape 关闭结果并回焦输入框", async () => {
    searchApi.callUnaryMethod.mockResolvedValueOnce({ products: [] });
    render(<AppBar />);
    const input = screen.getByRole("textbox", { name: "search" });
    const button = screen.getByRole("button", { name: "appBar.search" });
    fireEvent.change(input, { target: { value: "灯" } });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("appBar.searchEmpty"));
    button.focus();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.queryByText("appBar.searchEmpty")).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it("Escape 中止在途请求，迟到的失败不显示或播报错误", async () => {
    let reject!: (reason: Error) => void;
    searchApi.callUnaryMethod.mockImplementationOnce(
      () => new Promise((_done, fail) => (reject = fail)),
    );
    render(<AppBar />);
    const input = screen.getByRole("textbox", { name: "search" });
    fireEvent.change(input, { target: { value: "灯" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Escape" });
    reject(new Error("aborted"));
    await new Promise((done) => setTimeout(done, 0));
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.queryByText("appBar.searchError")).toBeNull();
    expect(document.activeElement).toBe(input);
  });
});
