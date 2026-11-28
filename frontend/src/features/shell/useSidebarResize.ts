import { useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";

export const SIDEBAR_MIN_WIDTH = 190;
export const SIDEBAR_MAX_WIDTH = 440;
const SIDEBAR_STORAGE_KEY = "maxiong.sidebarWidth";
const DRAG_THRESHOLD_PX = 6;

function clampSidebarWidth(width: number, minimumWidth: number): number {
  return Math.max(minimumWidth, Math.min(SIDEBAR_MAX_WIDTH, Math.round(width)));
}

function getMinimumSidebarWidth(): number {
  return Math.min(SIDEBAR_MIN_WIDTH, Math.round(getDefaultSidebarWidth()));
}

function getDefaultSidebarWidth(appRoot?: HTMLElement | null): number {
  const navigatorWidth = appRoot
    ?.querySelector<HTMLElement>(".project-navigator")
    ?.getBoundingClientRect().width;
  if (navigatorWidth && Number.isFinite(navigatorWidth)) return navigatorWidth;
  const cssWidth = Number.parseFloat(
    window
      .getComputedStyle(document.documentElement)
      .getPropertyValue("--sidebar-width"),
  );
  if (Number.isFinite(cssWidth)) return cssWidth;
  if (window.innerWidth <= 520) return 190;
  if (window.innerWidth <= 1180) return 252;
  if (window.innerWidth <= 1360) return 292;
  return 300;
}

function readStoredSidebarWidth(): number | null {
  try {
    const width = Number(window.localStorage.getItem(SIDEBAR_STORAGE_KEY));
    const minimumWidth = getMinimumSidebarWidth();
    return Number.isFinite(width) &&
      width >= minimumWidth &&
      width <= SIDEBAR_MAX_WIDTH
      ? width
      : null;
  } catch {
    return null;
  }
}

export function useSidebarResize() {
  const [sidebarWidth, setSidebarWidth] = useState<number | null>(
    readStoredSidebarWidth,
  );
  const appRootRef = useRef<HTMLDivElement>(null);
  const sidebarResizerRef = useRef<HTMLDivElement>(null);
  const liveSidebarWidthRef = useRef<number | null>(sidebarWidth);
  const minimumWidthRef = useRef(getMinimumSidebarWidth());
  const sidebarResizeLeftRef = useRef(0);
  const pointerStartXRef = useRef(0);
  const resizeStartWidthRef = useRef(0);
  const pendingSidebarWidthRef = useRef<number | null>(null);
  const sidebarResizeFrameRef = useRef<number | null>(null);
  const sidebarResizeActiveRef = useRef(false);
  const sidebarDraggingRef = useRef(false);

  const updateLiveWidth = (width: number) => {
    const nextWidth = clampSidebarWidth(width, minimumWidthRef.current);
    liveSidebarWidthRef.current = nextWidth;
    appRootRef.current?.style.setProperty("--sidebar-width", `${nextWidth}px`);
    sidebarResizerRef.current?.setAttribute("aria-valuenow", String(nextWidth));
    return nextWidth;
  };

  const commitWidth = (width: number) =>
    setSidebarWidth(updateLiveWidth(width));

  const persistWidth = () => {
    const width = liveSidebarWidthRef.current;
    if (width === null) return;
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(width));
    } catch {
      // The resizer still works when browser storage is unavailable.
    }
  };

  const applyResizeFrame = () => {
    sidebarResizeFrameRef.current = null;
    const width = pendingSidebarWidthRef.current;
    const resizer = sidebarResizerRef.current;
    if (width === null || !resizer) return;
    // Move only the guide while dragging. Reflowing the entire workspace on
    // every pointer frame is expensive when the navigator and grids are full.
    resizer.style.transform = `translate3d(${width - resizeStartWidthRef.current}px, 0, 0)`;
    resizer.setAttribute("aria-valuenow", String(width));
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const navigatorRect = appRootRef.current
      ?.querySelector<HTMLElement>(".project-navigator")
      ?.getBoundingClientRect();
    sidebarResizeLeftRef.current =
      navigatorRect?.left ||
      appRootRef.current?.getBoundingClientRect().left ||
      0;
    minimumWidthRef.current = getMinimumSidebarWidth();
    const currentWidth = clampSidebarWidth(
      liveSidebarWidthRef.current ??
        navigatorRect?.width ??
        getDefaultSidebarWidth(appRootRef.current),
      minimumWidthRef.current,
    );
    liveSidebarWidthRef.current = currentWidth;
    pointerStartXRef.current = event.clientX;
    resizeStartWidthRef.current = currentWidth;
    pendingSidebarWidthRef.current = currentWidth;
    sidebarResizeActiveRef.current = true;
    sidebarDraggingRef.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      !sidebarResizeActiveRef.current ||
      !event.currentTarget.hasPointerCapture(event.pointerId)
    )
      return;
    if (!sidebarDraggingRef.current) {
      if (
        Math.abs(event.clientX - pointerStartXRef.current) < DRAG_THRESHOLD_PX
      )
        return;
      sidebarDraggingRef.current = true;
      event.currentTarget.classList.add("is-dragging");
      event.currentTarget.style.willChange = "transform";
      appRootRef.current?.classList.add("is-sidebar-resizing");
    }
    pendingSidebarWidthRef.current = clampSidebarWidth(
      event.clientX - sidebarResizeLeftRef.current,
      minimumWidthRef.current,
    );
    if (sidebarResizeFrameRef.current !== null) return;
    sidebarResizeFrameRef.current =
      window.requestAnimationFrame(applyResizeFrame);
  };

  const commitResize = () => {
    if (!sidebarResizeActiveRef.current) return;
    sidebarResizeActiveRef.current = false;
    const wasDragging = sidebarDraggingRef.current;
    sidebarDraggingRef.current = false;
    if (sidebarResizeFrameRef.current !== null) {
      window.cancelAnimationFrame(sidebarResizeFrameRef.current);
      sidebarResizeFrameRef.current = null;
    }
    const width = pendingSidebarWidthRef.current ?? liveSidebarWidthRef.current;
    pendingSidebarWidthRef.current = null;
    if (wasDragging && width !== null) commitWidth(width);
    const resizer = sidebarResizerRef.current;
    if (resizer) {
      resizer.style.transform = "";
      resizer.style.willChange = "";
      resizer.classList.remove("is-dragging");
    }
    appRootRef.current?.classList.remove("is-sidebar-resizing");
    if (wasDragging) persistWidth();
  };

  const finishResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!sidebarResizeActiveRef.current) return;
    if (sidebarDraggingRef.current)
      pendingSidebarWidthRef.current = clampSidebarWidth(
        event.clientX - sidebarResizeLeftRef.current,
        minimumWidthRef.current,
      );
    commitResize();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const resetToDefault = () => {
    if (sidebarResizeFrameRef.current !== null) {
      window.cancelAnimationFrame(sidebarResizeFrameRef.current);
      sidebarResizeFrameRef.current = null;
    }
    pendingSidebarWidthRef.current = null;
    sidebarResizeActiveRef.current = false;
    sidebarDraggingRef.current = false;
    minimumWidthRef.current = getMinimumSidebarWidth();
    commitWidth(getDefaultSidebarWidth());
    const resizer = sidebarResizerRef.current;
    if (resizer) {
      resizer.style.transform = "";
      resizer.style.willChange = "";
      resizer.classList.remove("is-dragging");
    }
    appRootRef.current?.classList.remove("is-sidebar-resizing");
    persistWidth();
  };

  const resizeWithKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const currentWidth =
      liveSidebarWidthRef.current ||
      appRootRef.current
        ?.querySelector<HTMLElement>(".project-navigator")
        ?.getBoundingClientRect().width ||
      getDefaultSidebarWidth(appRootRef.current);
    const nextWidth =
      event.key === "ArrowLeft"
        ? currentWidth - 10
        : event.key === "ArrowRight"
          ? currentWidth + 10
          : event.key === "Home"
            ? getMinimumSidebarWidth()
            : event.key === "End"
              ? SIDEBAR_MAX_WIDTH
              : null;
    if (nextWidth === null) return;
    event.preventDefault();
    minimumWidthRef.current = getMinimumSidebarWidth();
    commitWidth(nextWidth);
    window.setTimeout(persistWidth, 0);
  };

  const rootStyle =
    sidebarWidth === null
      ? undefined
      : ({ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties);

  return {
    appRootRef,
    sidebarResizerRef,
    rootStyle,
    effectiveWidth: sidebarWidth ?? getDefaultSidebarWidth(appRootRef.current),
    minimumWidth: getMinimumSidebarWidth(),
    startResize,
    moveResize,
    finishResize,
    commitResize,
    resetToDefault,
    resizeWithKeyboard,
  };
}
