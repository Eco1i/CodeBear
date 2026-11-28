import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSidebarResize } from "./useSidebarResize";

function dispatchPointerEvent(
  element: Element,
  type: "pointerdown" | "pointermove" | "pointerup" | "lostpointercapture",
  options: { pointerId: number; clientX: number; button?: number },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: options.button ?? 0,
    clientX: options.clientX,
  });
  Object.defineProperty(event, "pointerId", { value: options.pointerId });
  fireEvent(element, event);
}

function SidebarResizeHarness({ onRender }: { onRender?: () => void }) {
  onRender?.();
  const resize = useSidebarResize();
  return (
    <div
      ref={resize.appRootRef}
      style={resize.rootStyle}
      data-testid="app-root"
    >
      <aside className="project-navigator" data-testid="navigator" />
      <div
        ref={resize.sidebarResizerRef}
        role="separator"
        aria-valuenow={resize.effectiveWidth}
        data-testid="resizer"
        onPointerDown={resize.startResize}
        onPointerMove={resize.moveResize}
        onPointerUp={resize.finishResize}
        onPointerCancel={resize.commitResize}
        onLostPointerCapture={resize.commitResize}
        onDoubleClick={resize.resetToDefault}
      />
    </div>
  );
}

describe("useSidebarResize", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.style.setProperty("--sidebar-width", "300px");
  });

  afterEach(() => {
    document.documentElement.style.removeProperty("--sidebar-width");
  });

  it("moves only a compositor guide during dragging and lays out once on release", () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      animationFrames.push(callback);
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(
      () => undefined,
    );

    const onRender = vi.fn();
    render(<SidebarResizeHarness onRender={onRender} />);
    const root = screen.getByTestId("app-root");
    const navigator = screen.getByTestId("navigator");
    const resizer = screen.getByTestId("resizer") as HTMLDivElement;
    vi.spyOn(navigator, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 326,
      bottom: 700,
      width: 326,
      height: 700,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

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
      clientX: 326,
    });
    expect(resizer).not.toHaveClass("is-dragging");
    expect(root).not.toHaveClass("is-sidebar-resizing");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeDrag);
    const computedStyle = vi.spyOn(window, "getComputedStyle");
    dispatchPointerEvent(resizer, "pointermove", {
      pointerId: 7,
      clientX: 330,
    });
    expect(animationFrames).toHaveLength(0);
    expect(resizer.style.transform).toBe("");
    dispatchPointerEvent(resizer, "pointermove", {
      pointerId: 7,
      clientX: 400,
    });
    expect(resizer).toHaveClass("is-dragging");
    expect(root).toHaveClass("is-sidebar-resizing");
    expect(animationFrames).toHaveLength(1);
    animationFrames[0](0);

    expect(root.style.getPropertyValue("--sidebar-width")).toBe("");
    expect(resizer.style.transform).toBe("translate3d(74px, 0, 0)");
    expect(resizer).toHaveAttribute("aria-valuenow", "400");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeDrag);
    expect(computedStyle).not.toHaveBeenCalled();

    dispatchPointerEvent(resizer, "pointerup", {
      pointerId: 7,
      clientX: 400,
    });

    expect(root.style.getPropertyValue("--sidebar-width")).toBe("400px");
    expect(resizer).not.toHaveClass("is-dragging");
    expect(root).not.toHaveClass("is-sidebar-resizing");
    expect(resizer.style.transform).toBe("");
    expect(resizer.style.willChange).toBe("");
    expect(window.localStorage.getItem("maxiong.sidebarWidth")).toBe("400");
  });

  it("ignores minor pointer motion while clicking before a double-click", () => {
    window.localStorage.setItem("maxiong.sidebarWidth", "383");
    const onRender = vi.fn();
    render(<SidebarResizeHarness onRender={onRender} />);
    const root = screen.getByTestId("app-root");
    const resizer = screen.getByTestId("resizer") as HTMLDivElement;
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
      pointerId: 7,
      clientX: 383,
    });
    dispatchPointerEvent(resizer, "pointermove", {
      pointerId: 7,
      clientX: 386,
    });
    dispatchPointerEvent(resizer, "pointerup", {
      pointerId: 7,
      clientX: 386,
    });
    expect(resizer.style.transform).toBe("");
    expect(resizer).not.toHaveClass("is-dragging");
    expect(root.style.getPropertyValue("--sidebar-width")).toBe("383px");
    expect(window.localStorage.getItem("maxiong.sidebarWidth")).toBe("383");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeClick);

    fireEvent.doubleClick(resizer);
    expect(root.style.getPropertyValue("--sidebar-width")).toBe("300px");
    expect(window.localStorage.getItem("maxiong.sidebarWidth")).toBe("300");
  });

  it("restores the responsive default width on double-click and persists it", () => {
    window.localStorage.setItem("maxiong.sidebarWidth", "190");
    render(<SidebarResizeHarness />);

    const root = screen.getByTestId("app-root");
    const resizer = screen.getByTestId("resizer");
    expect(root.style.getPropertyValue("--sidebar-width")).toBe("190px");

    fireEvent.doubleClick(resizer);

    expect(root.style.getPropertyValue("--sidebar-width")).toBe("300px");
    expect(resizer).toHaveAttribute("aria-valuenow", "300");
    expect(window.localStorage.getItem("maxiong.sidebarWidth")).toBe("300");

    document.documentElement.style.setProperty("--sidebar-width", "190px");
    fireEvent.doubleClick(resizer);
    expect(root.style.getPropertyValue("--sidebar-width")).toBe("190px");
    expect(window.localStorage.getItem("maxiong.sidebarWidth")).toBe("190");
  });
});
