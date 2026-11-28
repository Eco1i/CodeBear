import { useLayoutEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";

export const WORKSPACE_STACK_MIN_RATIO = 0.2;
export const WORKSPACE_STACK_MAX_RATIO = 0.8;
const DEFAULT_TABLE_RATIO = 0.38;
const DEFAULT_TABLE_BODY_HEIGHT = 192;
const DEFAULT_TABLE_PANEL_HEIGHT = 278;
const RATIO_STEP = 0.02;
const DRAG_THRESHOLD_PX = 6;
const WORKSPACE_STACK_STORAGE_KEY = "maxiong.workspaceStackRatio.v2";
const LEGACY_WORKSPACE_STACK_STORAGE_KEY = "maxiong.workspaceStackRatio";

interface StoredWorkspaceLayout {
  tableRatio: number;
  usesDefaultHeight: boolean;
}

function clampWorkspaceRatio(ratio: number): number {
  const clamped = Math.max(
    WORKSPACE_STACK_MIN_RATIO,
    Math.min(WORKSPACE_STACK_MAX_RATIO, ratio),
  );
  return Math.round(clamped * 10000) / 10000;
}

function readStoredWorkspaceLayout(): StoredWorkspaceLayout {
  const defaultLayout = {
    tableRatio: DEFAULT_TABLE_RATIO,
    usesDefaultHeight: true,
  };
  try {
    const storedRatio = window.localStorage.getItem(
      WORKSPACE_STACK_STORAGE_KEY,
    );
    const legacyStoredRatio =
      storedRatio === null
        ? window.localStorage.getItem(LEGACY_WORKSPACE_STACK_STORAGE_KEY)
        : null;
    const value = storedRatio ?? legacyStoredRatio;
    const ratio = value === null ? Number.NaN : Number(value);
    const isValidRatio =
      Number.isFinite(ratio) &&
      ratio >= WORKSPACE_STACK_MIN_RATIO &&
      ratio <= WORKSPACE_STACK_MAX_RATIO;
    if (!isValidRatio) return defaultLayout;

    // Older releases stored 0.38 for the reset-to-default action. Map that
    // legacy value to the new six-row default instead of preserving its ratio.
    const isLegacyDefault =
      storedRatio === null && ratio === DEFAULT_TABLE_RATIO;
    return isLegacyDefault
      ? defaultLayout
      : { tableRatio: ratio, usesDefaultHeight: false };
  } catch {
    return defaultLayout;
  }
}

export function useWorkspaceStackResize() {
  const [initialLayout] = useState(readStoredWorkspaceLayout);
  const [tableRatio, setTableRatio] = useState(initialLayout.tableRatio);
  const [usesDefaultHeight, setUsesDefaultHeight] = useState(
    initialLayout.usesDefaultHeight,
  );
  const workspaceStackRef = useRef<HTMLDivElement>(null);
  const workspaceStackResizerRef = useRef<HTMLDivElement>(null);
  const liveRatioRef = useRef(tableRatio);
  const resizeStartYRef = useRef(0);
  const resizeStartTableHeightRef = useRef(0);
  const resizeAvailableHeightRef = useRef(0);
  const pendingRatioRef = useRef<number | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const resizeActiveRef = useRef(false);
  const resizeDraggingRef = useRef(false);

  useLayoutEffect(() => {
    if (!usesDefaultHeight) return;
    const stack = workspaceStackRef.current;
    const tablePanel = stack?.querySelector<HTMLElement>(".table-panel");
    const fieldPanel = stack?.querySelector<HTMLElement>(".field-panel");
    if (!stack || !tablePanel || !fieldPanel) return;

    const updateEffectiveRatio = () => {
      if (resizeActiveRef.current) return;
      const tableHeight = tablePanel.getBoundingClientRect().height;
      const availableHeight =
        tableHeight + fieldPanel.getBoundingClientRect().height;
      if (availableHeight <= 0) return;
      const ratio = clampWorkspaceRatio(tableHeight / availableHeight);
      liveRatioRef.current = ratio;
      setTableRatio((currentRatio) =>
        currentRatio === ratio ? currentRatio : ratio,
      );
    };

    updateEffectiveRatio();
    const resizeObserver = new ResizeObserver(updateEffectiveRatio);
    resizeObserver.observe(stack);
    return () => resizeObserver.disconnect();
  }, [usesDefaultHeight]);

  const updateLiveRatio = (ratio: number) => {
    const nextRatio = clampWorkspaceRatio(ratio);
    liveRatioRef.current = nextRatio;
    workspaceStackRef.current?.style.setProperty(
      "--workspace-table-track",
      `${nextRatio}fr`,
    );
    workspaceStackRef.current?.style.setProperty(
      "--workspace-field-track",
      `${Math.round((1 - nextRatio) * 10000) / 10000}fr`,
    );
    workspaceStackResizerRef.current?.setAttribute(
      "aria-valuenow",
      String(Math.round(nextRatio * 100)),
    );
    return nextRatio;
  };

  const commitRatio = (ratio: number) => {
    const nextRatio = updateLiveRatio(ratio);
    setTableRatio(nextRatio);
    setUsesDefaultHeight(false);
  };

  const persistRatio = () => {
    try {
      window.localStorage.setItem(
        WORKSPACE_STACK_STORAGE_KEY,
        String(liveRatioRef.current),
      );
    } catch {
      // Resizing remains available when browser storage is unavailable.
    }
  };

  const persistDefaultHeight = () => {
    try {
      window.localStorage.removeItem(WORKSPACE_STACK_STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_WORKSPACE_STACK_STORAGE_KEY);
    } catch {
      // Reset remains available when browser storage is unavailable.
    }
  };

  const applyResizeFrame = () => {
    resizeFrameRef.current = null;
    const ratio = pendingRatioRef.current;
    const resizer = workspaceStackResizerRef.current;
    if (ratio === null || !resizer) return;
    // Preview with a compositor transform; resize the costly table/field
    // layouts only once when the pointer is released.
    const offset =
      ratio * resizeAvailableHeightRef.current -
      resizeStartTableHeightRef.current;
    resizer.style.transform = `translate3d(0, ${offset}px, 0)`;
    resizer.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const stack = workspaceStackRef.current;
    const tablePanel = stack?.querySelector<HTMLElement>(".table-panel");
    const fieldPanel = stack?.querySelector<HTMLElement>(".field-panel");
    if (!tablePanel || !fieldPanel) return;

    const tableHeight = tablePanel.getBoundingClientRect().height;
    const fieldHeight = fieldPanel.getBoundingClientRect().height;
    const availableHeight = tableHeight + fieldHeight;
    if (availableHeight <= 0) return;

    event.preventDefault();
    resizeStartYRef.current = event.clientY;
    resizeStartTableHeightRef.current = tableHeight;
    resizeAvailableHeightRef.current = availableHeight;
    pendingRatioRef.current = clampWorkspaceRatio(
      tableHeight / availableHeight,
    );
    resizeActiveRef.current = true;
    resizeDraggingRef.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const ratioForPointer = (clientY: number) => {
    const availableHeight = resizeAvailableHeightRef.current;
    if (availableHeight <= 0) return liveRatioRef.current;
    const tableHeight =
      resizeStartTableHeightRef.current + clientY - resizeStartYRef.current;
    return clampWorkspaceRatio(tableHeight / availableHeight);
  };

  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      !resizeActiveRef.current ||
      !event.currentTarget.hasPointerCapture(event.pointerId)
    )
      return;
    if (!resizeDraggingRef.current) {
      if (Math.abs(event.clientY - resizeStartYRef.current) < DRAG_THRESHOLD_PX)
        return;
      resizeDraggingRef.current = true;
      event.currentTarget.classList.add("is-dragging");
      event.currentTarget.style.willChange = "transform";
      workspaceStackRef.current
        ?.closest(".app-root")
        ?.classList.add("is-workspace-resizing");
    }
    pendingRatioRef.current = ratioForPointer(event.clientY);
    if (resizeFrameRef.current !== null) return;
    resizeFrameRef.current = window.requestAnimationFrame(applyResizeFrame);
  };

  const commitResize = () => {
    if (!resizeActiveRef.current) return;
    resizeActiveRef.current = false;
    const wasDragging = resizeDraggingRef.current;
    resizeDraggingRef.current = false;
    if (resizeFrameRef.current !== null) {
      window.cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = null;
    }
    const ratio = pendingRatioRef.current ?? liveRatioRef.current;
    pendingRatioRef.current = null;
    if (wasDragging) commitRatio(ratio);
    const resizer = workspaceStackResizerRef.current;
    if (resizer) {
      resizer.style.transform = "";
      resizer.style.willChange = "";
      resizer.classList.remove("is-dragging");
    }
    workspaceStackRef.current
      ?.closest(".app-root")
      ?.classList.remove("is-workspace-resizing");
    if (wasDragging) persistRatio();
  };

  const finishResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeActiveRef.current) return;
    if (resizeDraggingRef.current)
      pendingRatioRef.current = ratioForPointer(event.clientY);
    commitResize();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const resetToDefault = () => {
    if (resizeFrameRef.current !== null) {
      window.cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = null;
    }
    pendingRatioRef.current = null;
    resizeActiveRef.current = false;
    resizeDraggingRef.current = false;
    const resizer = workspaceStackResizerRef.current;
    if (resizer) {
      resizer.style.transform = "";
      resizer.style.willChange = "";
      resizer.classList.remove("is-dragging");
    }
    workspaceStackRef.current
      ?.closest(".app-root")
      ?.classList.remove("is-workspace-resizing");
    if (!usesDefaultHeight) {
      liveRatioRef.current = DEFAULT_TABLE_RATIO;
      setTableRatio(DEFAULT_TABLE_RATIO);
    }
    setUsesDefaultHeight(true);
    persistDefaultHeight();
  };

  const resizeWithKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const nextRatio =
      event.key === "ArrowUp"
        ? liveRatioRef.current - RATIO_STEP
        : event.key === "ArrowDown"
          ? liveRatioRef.current + RATIO_STEP
          : event.key === "Home"
            ? WORKSPACE_STACK_MIN_RATIO
            : event.key === "End"
              ? WORKSPACE_STACK_MAX_RATIO
              : null;
    if (nextRatio === null) return;
    event.preventDefault();
    commitRatio(nextRatio);
    persistRatio();
  };

  const rootStyle = {
    "--workspace-table-track": usesDefaultHeight
      ? `min(${DEFAULT_TABLE_PANEL_HEIGHT}px, 80%)`
      : `${tableRatio}fr`,
    "--workspace-field-track": usesDefaultHeight
      ? "1fr"
      : `${Math.round((1 - tableRatio) * 10000) / 10000}fr`,
    "--workspace-default-table-body-height": `${DEFAULT_TABLE_BODY_HEIGHT}px`,
  } as CSSProperties;

  return {
    workspaceStackRef,
    workspaceStackResizerRef,
    usesDefaultHeight,
    rootStyle,
    effectiveRatio: tableRatio,
    startResize,
    moveResize,
    finishResize,
    commitResize,
    resetToDefault,
    resizeWithKeyboard,
  };
}
