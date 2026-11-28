import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceStackResize } from "./useWorkspaceStackResize";

const STORAGE_KEY = "maxiong.workspaceStackRatio.v2";
const LEGACY_STORAGE_KEY = "maxiong.workspaceStackRatio";

function createRect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    right: 900,
    bottom: top + height,
    left: 0,
    width: 900,
    height,
    toJSON: () => ({}),
  };
}

function dispatchPointerEvent(
  element: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  options: { pointerId: number; clientY: number; button?: number },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: options.button ?? 0,
    clientY: options.clientY,
  });
  Object.defineProperty(event, "pointerId", { value: options.pointerId });
  fireEvent(element, event);
}

function WorkspaceStackResizeHarness({ onRender }: { onRender?: () => void }) {
  onRender?.();
  const resize = useWorkspaceStackResize();
  return (
    <div
      ref={resize.workspaceStackRef}
      className={`app-root workspace-stack${resize.usesDefaultHeight ? " is-default-height" : ""}`}
      style={resize.rootStyle}
      data-testid="workspace-stack"
    >
      <section className="table-panel" data-testid="table-panel" />
      <div
        ref={resize.workspaceStackResizerRef}
        role="separator"
        aria-valuenow={Math.round(resize.effectiveRatio * 100)}
        data-testid="resizer"
        onPointerDown={resize.startResize}
        onPointerMove={resize.moveResize}
        onPointerUp={resize.finishResize}
        onPointerCancel={resize.commitResize}
        onLostPointerCapture={resize.commitResize}
        onKeyDown={resize.resizeWithKeyboard}
        onDoubleClick={resize.resetToDefault}
      />
      <section className="field-panel" data-testid="field-panel" />
    </div>
  );
}

describe("useWorkspaceStackResize", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("previews the split without resizing grids until release", () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      animationFrames.push(callback);
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(
      () => undefined,
    );

    const onRender = vi.fn();
    render(<WorkspaceStackResizeHarness onRender={onRender} />);
    const stack = screen.getByTestId("workspace-stack");
    const tablePanel = screen.getByTestId("table-panel");
    const fieldPanel = screen.getByTestId("field-panel");
    const resizer = screen.getByTestId("resizer") as HTMLDivElement;
    vi.spyOn(tablePanel, "getBoundingClientRect").mockReturnValue(
      createRect(0, 276),
    );
    vi.spyOn(fieldPanel, "getBoundingClientRect").mockReturnValue(
      createRect(286, 400),
    );

    let capturedPointer: number | null = null;
    resizer.setPointerCapture = (pointerId) => {
      capturedPointer = pointerId;
    };
    resizer.hasPointerCapture = (pointerId) => capturedPointer === pointerId;
    resizer.releasePointerCapture = (pointerId) => {
      if (capturedPointer === pointerId) capturedPointer = null;
    };

    const rendersBeforeDrag = onRender.mock.calls.length;
    dispatchPointerEvent(resizer, "pointerdown", {
      pointerId: 7,
      clientY: 281,
    });
    expect(resizer).not.toHaveClass("is-dragging");
    expect(stack).not.toHaveClass("is-workspace-resizing");
    expect(stack).toHaveClass("is-default-height");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeDrag);
    dispatchPointerEvent(resizer, "pointermove", {
      pointerId: 7,
      clientY: 285,
    });
    expect(animationFrames).toHaveLength(0);
    expect(resizer.style.transform).toBe("");
    dispatchPointerEvent(resizer, "pointermove", {
      pointerId: 7,
      clientY: 361,
    });
    expect(resizer).toHaveClass("is-dragging");
    expect(stack).toHaveClass("is-workspace-resizing");
    expect(animationFrames).toHaveLength(1);
    animationFrames[0](0);

    expect(stack.style.getPropertyValue("--workspace-table-track")).toBe(
      "min(278px, 80%)",
    );
    expect(stack).toHaveClass("is-default-height");
    expect(
      Number.parseFloat(resizer.style.transform.split(", ")[1]),
    ).toBeCloseTo(80, 0);
    expect(resizer).toHaveAttribute("aria-valuenow", "53");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeDrag);

    dispatchPointerEvent(resizer, "pointerup", {
      pointerId: 7,
      clientY: 361,
    });

    expect(stack.style.getPropertyValue("--workspace-table-track")).toBe(
      "0.5266fr",
    );
    expect(stack.style.getPropertyValue("--workspace-field-track")).toBe(
      "0.4734fr",
    );
    expect(stack).not.toHaveClass("is-default-height");
    expect(resizer).not.toHaveClass("is-dragging");
    expect(resizer.style.transform).toBe("");
    expect(resizer.style.willChange).toBe("");
    expect(stack).not.toHaveClass("is-workspace-resizing");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("0.5266");
  });

  it("does not resize for slight pointer movement during a click", () => {
    window.localStorage.setItem(STORAGE_KEY, "0.67");
    const onRender = vi.fn();
    render(<WorkspaceStackResizeHarness onRender={onRender} />);
    const stack = screen.getByTestId("workspace-stack");
    const resizer = screen.getByTestId("resizer") as HTMLDivElement;
    vi.spyOn(
      screen.getByTestId("table-panel"),
      "getBoundingClientRect",
    ).mockReturnValue(createRect(0, 440));
    vi.spyOn(
      screen.getByTestId("field-panel"),
      "getBoundingClientRect",
    ).mockReturnValue(createRect(450, 216));
    let capturedPointer: number | null = null;
    resizer.setPointerCapture = (pointerId) => {
      capturedPointer = pointerId;
    };
    resizer.hasPointerCapture = (pointerId) => capturedPointer === pointerId;
    resizer.releasePointerCapture = () => {
      capturedPointer = null;
    };

    const rendersBeforeClick = onRender.mock.calls.length;
    dispatchPointerEvent(resizer, "pointerdown", {
      pointerId: 3,
      clientY: 445,
    });
    dispatchPointerEvent(resizer, "pointermove", {
      pointerId: 3,
      clientY: 448,
    });
    dispatchPointerEvent(resizer, "pointerup", {
      pointerId: 3,
      clientY: 448,
    });
    expect(resizer.style.transform).toBe("");
    expect(resizer).not.toHaveClass("is-dragging");
    expect(stack.style.getPropertyValue("--workspace-table-track")).toBe(
      "0.67fr",
    );
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("0.67");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeClick);

    fireEvent.doubleClick(resizer);
    expect(stack).toHaveClass("is-default-height");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("supports keyboard resizing and keeps the split within its limits", () => {
    render(<WorkspaceStackResizeHarness />);
    const stack = screen.getByTestId("workspace-stack");
    const resizer = screen.getByTestId("resizer");

    fireEvent.keyDown(resizer, { key: "ArrowDown" });
    expect(stack.style.getPropertyValue("--workspace-table-track")).toBe(
      "0.4fr",
    );
    expect(resizer).toHaveAttribute("aria-valuenow", "40");

    fireEvent.keyDown(resizer, { key: "Home" });
    expect(stack.style.getPropertyValue("--workspace-table-track")).toBe(
      "0.2fr",
    );
    fireEvent.keyDown(resizer, { key: "ArrowUp" });
    expect(stack.style.getPropertyValue("--workspace-table-track")).toBe(
      "0.2fr",
    );

    fireEvent.keyDown(resizer, { key: "End" });
    expect(stack.style.getPropertyValue("--workspace-table-track")).toBe(
      "0.8fr",
    );
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("0.8");
  });

  it("resets to the default split on double-click and persists it", () => {
    window.localStorage.setItem(STORAGE_KEY, "0.67");

    render(<WorkspaceStackResizeHarness />);
    const stack = screen.getByTestId("workspace-stack");
    const resizer = screen.getByTestId("resizer");

    fireEvent.doubleClick(resizer);

    expect(stack).toHaveClass("is-default-height");
    expect(stack.style.getPropertyValue("--workspace-table-track")).toBe(
      "min(278px, 80%)",
    );
    expect(stack.style.getPropertyValue("--workspace-field-track")).toBe("1fr");
    expect(
      stack.style.getPropertyValue("--workspace-default-table-body-height"),
    ).toBe("192px");
    expect(resizer).toHaveAttribute("aria-valuenow", "38");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });

  it("uses the six-row default for the legacy default ratio", () => {
    window.localStorage.setItem(LEGACY_STORAGE_KEY, "0.38");

    render(<WorkspaceStackResizeHarness />);

    expect(screen.getByTestId("workspace-stack")).toHaveClass(
      "is-default-height",
    );
  });

  it("restores a valid saved split ratio", () => {
    window.localStorage.setItem(STORAGE_KEY, "0.67");

    render(<WorkspaceStackResizeHarness />);

    expect(
      screen
        .getByTestId("workspace-stack")
        .style.getPropertyValue("--workspace-table-track"),
    ).toBe("0.67fr");
  });
});
