import { useCallback, useEffect, useRef, useState } from "react";
import { App as AntApp, Button, Modal, Progress, Tag } from "antd";
import {
  BookOutlined,
  CodeOutlined,
  DeleteOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import { tablesApi } from "./features/tables/api";
import { workspaceApi } from "./features/workspace/api";
import { updatesApi } from "./features/updates/api";
import { UpdateIndicator } from "./features/updates/components/UpdateIndicator";
import type { UpdateState } from "./features/updates/types";
import { ApiError } from "./shared/api/client";
import { FieldPanel } from "./components/FieldPanel";
import type { FieldPanelHandle } from "./components/FieldPanel";
import { ProjectNavigator } from "./components/ProjectNavigator";
import { ProjectGlyph } from "./components/PrototypeGlyphs";
import { PreferencesPopover } from "./features/preferences/components/PreferencesPopover";
import { usePreferences } from "./features/preferences/PreferencesProvider";
import { TablePanel } from "./components/TablePanel";
import { TableDeleteConfirmModal } from "./features/tables/components/TableDeleteConfirmModal";
import {
  loadSearchMemory,
  loadTableTabsState,
  preferredTableIdsForSearch,
  prioritizeTables,
  readSmartSearchPreference,
  recordSearchSelection,
  saveSearchMemory,
  saveTableTabsState,
  searchMemoryKey,
  writeSmartSearchPreference,
} from "./features/tables/model";
import { useAiLayout } from "./features/ai/useAiLayout";
import { LazyFeatureOverlays } from "./features/shell/LazyFeatureOverlays";
import {
  SIDEBAR_MAX_WIDTH,
  useSidebarResize,
} from "./features/shell/useSidebarResize";
import {
  WORKSPACE_STACK_MAX_RATIO,
  WORKSPACE_STACK_MIN_RATIO,
  useWorkspaceStackResize,
} from "./features/shell/useWorkspaceStackResize";
import { TrashModal } from "./features/workspace/components/TrashModal";
import { WorkspaceDialog } from "./features/workspace/components/WorkspaceDialog";
import {
  errorMessage,
  getProjectId,
  normalizeWorkspacePath,
  pathParent,
  projectForNode,
  walkNodes,
} from "./features/workspace/model";
import type { DialogKind, DialogState } from "./features/workspace/model";
import type {
  AiEvidenceTable,
  BackupImportResult,
  FieldDefinition,
  Project,
  SearchMode,
  Settings,
  TableDetail,
  TableDeletePreview,
  TableDeleteTarget,
  TableMetadataUpdate,
  TableSummary,
  TableTab,
  TrashItem,
  WorkspaceNode,
} from "./types";
import type { RefreshProgress } from "./features/workspace/types";

const TABLE_PAGE_SIZE = 100;
const TABLE_PREFETCH_ROWS = 50;
const REFRESH_MODAL_DELAY_MS = 600;
const REFRESH_POLL_INTERVAL_MS = 400;

interface RefreshProgressView {
  force: boolean;
  processed: number;
  total: number;
  currentFile: string;
}

interface TableQuery {
  projectId?: string;
  scopeType: string;
  scopePath: string;
  mode: SearchMode;
  query: string;
  allNodes: boolean;
}

interface TableDeleteDialogState {
  preview: TableDeletePreview;
  targets: TableDeleteTarget[];
}

interface PendingTableClose {
  targetIds: string[];
  dirtyIds: string[];
  preferredId: string | null;
}

const toTableTab = (table: TableSummary): TableTab => ({
  id: table.id,
  name: table.name,
  code: table.code,
  project_id: table.project_id,
  project_name: table.project_name,
  pdm_id: table.pdm_id,
  relative_path: table.relative_path,
});

export default function App() {
  const { message, modal } = AntApp.useApp();
  const { t, themeMode } = usePreferences();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [trees, setTrees] = useState<WorkspaceNode[]>([]);
  const [selectedNode, setSelectedNode] = useState<WorkspaceNode | null>(null);
  const [navigationLoading, setNavigationLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshProgress, setRefreshProgress] =
    useState<RefreshProgressView | null>(null);
  const [tables, setTables] = useState<Array<TableSummary | undefined>>([]);
  const [tableTotal, setTableTotal] = useState(0);
  const [tableFieldTotal, setTableFieldTotal] = useState(0);
  const [tablePdmTotal, setTablePdmTotal] = useState(0);
  const [tableDatasetRevision, setTableDatasetRevision] = useState(0);
  const [storedTableTabs] = useState(() => loadTableTabsState());
  const [selectedTableId, setSelectedTableId] = useState<string | null>(
    () => storedTableTabs.activeTableId,
  );
  const [openTableTabs, setOpenTableTabs] = useState<TableTab[]>(
    () => storedTableTabs.tabs,
  );
  const [dirtyTableIds, setDirtyTableIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [pendingClose, setPendingClose] = useState<PendingTableClose | null>(
    null,
  );
  const [closingTab, setClosingTab] = useState(false);
  const [selectedTableIds, setSelectedTableIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [smartRankingEnabled, setSmartRankingEnabled] = useState(() =>
    readSmartSearchPreference(),
  );
  const [hasSearchMemory, setHasSearchMemory] = useState(
    () => loadSearchMemory().length > 0,
  );
  const [preferredTableIds, setPreferredTableIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [searchMemoryRevision, setSearchMemoryRevision] = useState(0);
  const [deletingTables, setDeletingTables] = useState(false);
  const [tableDeleteDialog, setTableDeleteDialog] =
    useState<TableDeleteDialogState | null>(null);
  const [navigatorLocateRevision, setNavigatorLocateRevision] = useState(0);
  const [tableLoading, setTableLoading] = useState(false);
  const [detail, setDetail] = useState<TableDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchMode, setSearchMode] = useState<SearchMode>("table");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchRevision, setSearchRevision] = useState(0);
  const [allNodes, setAllNodes] = useState(false);
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<DialogState>({ kind: null });
  const [dialogValue, setDialogValue] = useState("");
  const [dialogBusy, setDialogBusy] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [backupFeatureLoaded, setBackupFeatureLoaded] = useState(false);
  const [ddlExportOpen, setDdlExportOpen] = useState(false);
  const [ddlFeatureLoaded, setDdlFeatureLoaded] = useState(false);
  const [dictionaryOpen, setDictionaryOpen] = useState(false);
  const [dictionaryFeatureLoaded, setDictionaryFeatureLoaded] = useState(false);
  const [dictionaryBindingRevision, setDictionaryBindingRevision] = useState(0);
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [updateFeatureLoaded, setUpdateFeatureLoaded] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [relationOpen, setRelationOpen] = useState(false);
  const [relationFeatureLoaded, setRelationFeatureLoaded] = useState(false);
  const {
    open: aiAssistantOpen,
    loaded: aiFeatureLoaded,
    mode: aiLayoutMode,
    lastNonFullscreenModeRef: lastNonFullscreenAiModeRef,
    changeMode: changeAiLayoutMode,
    changeOpen: changeAiAssistantOpen,
    openAssistant: openAiAssistant,
  } = useAiLayout();
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const {
    appRootRef,
    sidebarResizerRef,
    rootStyle: appRootStyle,
    effectiveWidth: effectiveSidebarWidth,
    minimumWidth: effectiveSidebarMinimumWidth,
    startResize: startSidebarResize,
    moveResize: moveSidebarResize,
    finishResize: finishSidebarResize,
    commitResize: commitSidebarResize,
    resetToDefault: resetSidebarResize,
    resizeWithKeyboard: resizeSidebarWithKeyboard,
  } = useSidebarResize();
  const {
    workspaceStackRef,
    workspaceStackResizerRef,
    usesDefaultHeight: workspaceStackUsesDefaultHeight,
    rootStyle: workspaceStackStyle,
    effectiveRatio: workspaceStackRatio,
    startResize: startWorkspaceStackResize,
    moveResize: moveWorkspaceStackResize,
    finishResize: finishWorkspaceStackResize,
    commitResize: commitWorkspaceStackResize,
    resetToDefault: resetWorkspaceStackResize,
    resizeWithKeyboard: resizeWorkspaceStackWithKeyboard,
  } = useWorkspaceStackResize();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importTargetRef = useRef<WorkspaceNode | null>(null);
  const tableQueryRef = useRef<TableQuery | null>(null);
  const tableGenerationRef = useRef(0);
  const loadedTablePagesRef = useRef<Set<number>>(new Set());
  const pendingTablePagesRef = useRef<Set<number>>(new Set());
  const tableAbortControllersRef = useRef<Set<AbortController>>(new Set());
  const pendingAiTableIdRef = useRef<string | null>(null);
  const discardConfirmOpenRef = useRef(false);
  const workspaceChangeConfirmOpenRef = useRef(false);
  const allowForcedReloadRef = useRef(false);
  const fieldPanelRef = useRef<FieldPanelHandle>(null);
  const hasUnsavedChanges = Boolean(
    selectedTableId && dirtyTableIds.has(selectedTableId),
  );
  const hasDirtyTabs = dirtyTableIds.size > 0;

  useEffect(() => {
    saveTableTabsState({ tabs: openTableTabs, activeTableId: selectedTableId });
  }, [openTableTabs, selectedTableId]);

  const addTableTab = useCallback((table: TableSummary | TableTab) => {
    const tab = "source_hash" in table ? toTableTab(table) : table;
    setOpenTableTabs((current) =>
      current.some((item) => item.id === tab.id) ? current : [...current, tab],
    );
  }, []);

  const rememberTableSelection = useCallback(
    (query: TableQuery | null, tableId: string) => {
      if (!smartRankingEnabled || !query?.query.trim()) return;
      const key = searchMemoryKey(query);
      const nextMemory = recordSearchSelection(
        loadSearchMemory(),
        key,
        tableId,
      );
      saveSearchMemory(nextMemory);
      setHasSearchMemory(nextMemory.length > 0);
      setPreferredTableIds(
        new Set(preferredTableIdsForSearch(nextMemory, key)),
      );
    },
    [smartRankingEnabled],
  );

  const activateTableTab = useCallback((tableId: string) => {
    setSelectedTableId(tableId);
  }, []);

  const loadWorkspace = useCallback(
    async (preferred?: WorkspaceNode | null) => {
      setNavigationLoading(true);
      try {
        const [nextSettings, nextProjects] = await Promise.all([
          workspaceApi.settings(),
          workspaceApi.projects(),
        ]);
        const nextTrees = await Promise.all(
          nextProjects.map((project) => workspaceApi.tree(project.id)),
        );
        setSettings(nextSettings);
        setProjects(nextProjects);
        setTrees(nextTrees);
        setSelectedNode((current) => {
          const target = preferred || current;
          if (target) {
            const targetProjectId = getProjectId(target);
            const matched = walkNodes(
              nextTrees,
              (node) =>
                (node.id === target.id ||
                  (node.type === target.type &&
                    node.relative_path === target.relative_path)) &&
                getProjectId(node) === targetProjectId,
            );
            if (matched) return matched;
          }
          return nextTrees[0] || null;
        });
      } catch (error) {
        message.error(errorMessage(error));
      } finally {
        setNavigationLoading(false);
      }
    },
    [message],
  );

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    updatesApi
      .check()
      .then(setUpdateState)
      .catch(() => {
        // 更新检查失败保持未知状态，不打扰用户。
      });
    const params = new URLSearchParams(window.location.search);
    if (params.has("update")) {
      window.history.replaceState(null, "", window.location.pathname);
      setUpdateFeatureLoaded(true);
      setUpdateOpen(true);
    }
  }, []);

  const openUpdatePanel = () => {
    setUpdateFeatureLoaded(true);
    setUpdateOpen(true);
  };

  const openRelations = () => {
    if (!detail) {
      message.info(t("message.selectTableFirst"));
      return;
    }
    setRelationFeatureLoaded(true);
    setRelationOpen(true);
  };

  const relationTable = detail
    ? {
        id: detail.id,
        name: detail.name,
        code: detail.code,
        comment: detail.comment || "",
      }
    : null;

  const jumpRelationTable = (tableId: string) => {
    const table = tables.find((item): item is TableSummary =>
      Boolean(item?.id === tableId),
    );
    if (table) {
      addTableTab(table);
    } else if (!openTableTabs.some((item) => item.id === tableId)) {
      addTableTab({
        id: tableId,
        name: tableId,
        code: tableId,
        project_id: detail?.project_id || "",
        project_name: detail?.project_name || "",
        pdm_id: detail?.pdm_id || "",
        relative_path: detail?.relative_path || "",
      });
    }
    activateTableTab(tableId);
  };

  const refreshUpdates = async () => {
    setUpdateChecking(true);
    try {
      setUpdateState(await updatesApi.refresh());
    } catch {
      // 保留原有状态。
    } finally {
      setUpdateChecking(false);
    }
  };

  const ignoreUpdate = async (version: string) => {
    try {
      setUpdateState(await updatesApi.ignore(version));
    } catch {
      // 保留原有状态。
    }
  };

  const handleExternalWorkspaceChange = useCallback(
    (nextSettings: Settings): boolean => {
      if (
        !settings ||
        normalizeWorkspacePath(settings.workspace_root) ===
          normalizeWorkspacePath(nextSettings.workspace_root)
      ) {
        return false;
      }

      if (!hasDirtyTabs) {
        window.location.reload();
        return true;
      }
      if (workspaceChangeConfirmOpenRef.current) return true;

      workspaceChangeConfirmOpenRef.current = true;
      modal.confirm({
        title: t("confirm.workspaceChangedTitle"),
        content: t("confirm.workspaceChangedContent", {
          path: nextSettings.workspace_root,
        }),
        okText: t("confirm.discardAndReload"),
        cancelText: t("message.workspaceReloadLater"),
        okButtonProps: { danger: true },
        onOk: () => {
          allowForcedReloadRef.current = true;
          window.location.reload();
        },
        onCancel: () => {
          workspaceChangeConfirmOpenRef.current = false;
        },
        afterClose: () => {
          workspaceChangeConfirmOpenRef.current = false;
        },
      });
      return true;
    },
    [hasDirtyTabs, modal, settings, t],
  );

  useEffect(() => {
    let active = true;
    let checking = false;

    const syncWorkspace = async () => {
      if (checking || document.visibilityState === "hidden") return;
      checking = true;
      try {
        const nextSettings = await workspaceApi.settings();
        if (!active) return;
        if (!settings) {
          setSettings(nextSettings);
          return;
        }
        if (handleExternalWorkspaceChange(nextSettings)) return;
        setSettings(nextSettings);
      } catch {
        // The local service may still be restarting; the next focus will retry.
      } finally {
        checking = false;
      }
    };

    const handleFocus = () => void syncWorkspace();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void syncWorkspace();
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [handleExternalWorkspaceChange, settings]);

  const requestTablePage = useCallback(
    async (
      query: TableQuery,
      page: number,
      generation: number,
      initial = false,
    ) => {
      if (
        generation !== tableGenerationRef.current ||
        loadedTablePagesRef.current.has(page) ||
        pendingTablePagesRef.current.has(page)
      ) {
        return;
      }

      pendingTablePagesRef.current.add(page);
      const controller = new AbortController();
      tableAbortControllersRef.current.add(controller);
      if (initial) setTableLoading(true);

      try {
        const offset = page * TABLE_PAGE_SIZE;
        const rankingKey = searchMemoryKey(query);
        const rankingRecords = smartRankingEnabled ? loadSearchMemory() : [];
        const result = await tablesApi.search({
          ...query,
          limit: TABLE_PAGE_SIZE,
          offset,
          preferredTableIds: preferredTableIdsForSearch(
            rankingRecords,
            rankingKey,
          ),
          signal: controller.signal,
        });
        if (generation !== tableGenerationRef.current) return;

        loadedTablePagesRef.current.add(page);
        const ranking = smartRankingEnabled
          ? prioritizeTables(result.items, rankingRecords, rankingKey, {
              mode: query.mode,
              query: query.query,
            })
          : { items: result.items, preferredIds: [] };
        setTables((current) => {
          const next: Array<TableSummary | undefined> =
            current.length === result.total
              ? current.slice()
              : new Array(result.total);
          ranking.items.forEach((table, index) => {
            next[offset + index] = table;
          });
          return next;
        });
        if (page === 0) setPreferredTableIds(new Set(ranking.preferredIds));
        setTableTotal(result.total);
        setTableFieldTotal(result.field_total);
        setTablePdmTotal(result.pdm_total);
        if (page === 0) {
          const preferredTableId = pendingAiTableIdRef.current;
          if (preferredTableId) {
            const firstTable =
              ranking.items.find((table) => table.id === preferredTableId) ||
              ranking.items[0];
            if (firstTable) {
              addTableTab(firstTable);
              setSelectedTableId(firstTable.id);
            }
            pendingAiTableIdRef.current = null;
          }
        }
      } catch (error) {
        if (
          controller.signal.aborted ||
          generation !== tableGenerationRef.current
        )
          return;
        if (initial) {
          setTables([]);
          setTableTotal(0);
          setTableFieldTotal(0);
          setTablePdmTotal(0);
          pendingAiTableIdRef.current = null;
        }
        message.error(errorMessage(error));
      } finally {
        pendingTablePagesRef.current.delete(page);
        tableAbortControllersRef.current.delete(controller);
        if (initial && generation === tableGenerationRef.current)
          setTableLoading(false);
      }
    },
    [addTableTab, message, smartRankingEnabled],
  );

  const requestTableRange = useCallback(
    (startIndex: number, endIndex: number) => {
      const query = tableQueryRef.current;
      if (!query || endIndex <= startIndex) return;
      const generation = tableGenerationRef.current;
      const firstPage = Math.floor(
        Math.max(0, startIndex - TABLE_PREFETCH_ROWS) / TABLE_PAGE_SIZE,
      );
      const lastPage = Math.floor(
        Math.max(startIndex, endIndex + TABLE_PREFETCH_ROWS - 1) /
          TABLE_PAGE_SIZE,
      );
      for (let page = firstPage; page <= lastPage; page += 1) {
        void requestTablePage(query, page, generation);
      }
    },
    [requestTablePage],
  );

  useEffect(() => {
    const generation = tableGenerationRef.current + 1;
    tableGenerationRef.current = generation;
    tableAbortControllersRef.current.forEach((controller) =>
      controller.abort(),
    );
    tableAbortControllersRef.current.clear();
    loadedTablePagesRef.current.clear();
    pendingTablePagesRef.current.clear();
    tableQueryRef.current = null;
    setTables([]);
    setTableTotal(0);
    setTableFieldTotal(0);
    setTablePdmTotal(0);
    setSelectedTableIds(new Set());
    setPreferredTableIds(new Set());
    setTableDatasetRevision((value) => value + 1);

    const projectId = getProjectId(selectedNode);
    if (!allNodes && !projectId) {
      setTableLoading(false);
      return;
    }

    const query: TableQuery = {
      projectId,
      scopeType: selectedNode?.type || "project",
      scopePath: selectedNode?.relative_path || "",
      mode: searchMode,
      query: searchQuery,
      allNodes,
    };
    tableQueryRef.current = query;
    void requestTablePage(query, 0, generation, true);
  }, [
    selectedNode?.id,
    selectedNode?.type,
    selectedNode?.relative_path,
    searchMode,
    searchQuery,
    searchRevision,
    allNodes,
    revision,
    searchMemoryRevision,
    requestTablePage,
  ]);

  useEffect(
    () => () => {
      tableAbortControllersRef.current.forEach((controller) =>
        controller.abort(),
      );
    },
    [],
  );

  useEffect(() => {
    if (!selectedTableId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    tablesApi
      .detail(selectedTableId)
      .then((result) => {
        if (cancelled) return;
        setDetail(result);
        setOpenTableTabs((current) => {
          const tab = toTableTab(result);
          return current.some((item) => item.id === tab.id)
            ? current.map((item) => (item.id === tab.id ? tab : item))
            : [...current, tab];
        });
      })
      .catch((error) => {
        if (!cancelled) {
          setDetail(null);
          message.error(errorMessage(error));
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTableId, message]);

  const handleTabDirtyChange = useCallback(
    (tableId: string, dirty: boolean) => {
      setDirtyTableIds((current) => {
        const next = new Set(current);
        if (dirty) next.add(tableId);
        else next.delete(tableId);
        return next;
      });
    },
    [],
  );

  const handleDirtyChange = useCallback((_dirty: boolean) => {
    // The tab-aware callback below owns dirty state; this callback preserves FieldPanel's legacy contract.
  }, []);

  const requestContextChange = useCallback(
    (
      action: () => void,
      copy?: { title: string; content: string; okText: string },
    ) => {
      if (!hasUnsavedChanges) {
        action();
        return;
      }
      if (discardConfirmOpenRef.current) return;
      discardConfirmOpenRef.current = true;
      modal.confirm({
        title: copy?.title || t("confirm.discardTitle"),
        content: copy?.content || t("confirm.discardContent"),
        okText: copy?.okText || t("confirm.discardAndSwitch"),
        cancelText: t("confirm.keepEditing"),
        okButtonProps: { danger: true },
        onOk: () => {
          discardConfirmOpenRef.current = false;
          fieldPanelRef.current?.discard();
          if (selectedTableId) {
            setDirtyTableIds((current) => {
              const next = new Set(current);
              next.delete(selectedTableId);
              return next;
            });
          }
          action();
        },
        onCancel: () => {
          discardConfirmOpenRef.current = false;
        },
        afterClose: () => {
          discardConfirmOpenRef.current = false;
        },
      });
    },
    [hasUnsavedChanges, modal, selectedTableId, t],
  );

  useEffect(() => {
    if (!hasDirtyTabs) return;
    const preventAccidentalExit = (event: BeforeUnloadEvent) => {
      if (allowForcedReloadRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventAccidentalExit);
    return () =>
      window.removeEventListener("beforeunload", preventAccidentalExit);
  }, [hasDirtyTabs]);

  const selectNode = (node: WorkspaceNode) => {
    if (selectedNode?.id === node.id) return;
    requestContextChange(() => setSelectedNode(node));
  };

  const selectTable = (table: TableSummary) => {
    rememberTableSelection(tableQueryRef.current, table.id);
    if (selectedTableId === table.id) return;
    addTableTab(table);
    setSelectedTableId(table.id);
  };

  const removeTableTabs = useCallback(
    (tableIds: string[], preferredId: string | null) => {
      const closingIds = new Set(tableIds);
      if (!closingIds.size) return;
      const remainingTabs = openTableTabs.filter(
        (tab) => !closingIds.has(tab.id),
      );
      const nextSelectedId =
        preferredId && remainingTabs.some((tab) => tab.id === preferredId)
          ? preferredId
          : selectedTableId &&
              !closingIds.has(selectedTableId) &&
              remainingTabs.some((tab) => tab.id === selectedTableId)
            ? selectedTableId
            : remainingTabs[0]?.id || null;
      setOpenTableTabs(remainingTabs);
      setDirtyTableIds((current) => {
        const next = new Set(current);
        closingIds.forEach((id) => next.delete(id));
        return next;
      });
      setSelectedTableId(nextSelectedId);
    },
    [openTableTabs, selectedTableId],
  );

  const requestCloseTableTabs = useCallback(
    (tableIds: string[], preferredId: string | null) => {
      const targetIds = Array.from(new Set(tableIds)).filter((id) =>
        openTableTabs.some((tab) => tab.id === id),
      );
      if (!targetIds.length) return;
      const dirtyIds = targetIds.filter((id) => dirtyTableIds.has(id));
      if (dirtyIds.length) {
        setPendingClose({ targetIds, dirtyIds, preferredId });
        if (selectedTableId !== dirtyIds[0]) setSelectedTableId(dirtyIds[0]);
        return;
      }
      removeTableTabs(targetIds, preferredId);
    },
    [dirtyTableIds, openTableTabs, removeTableTabs, selectedTableId],
  );

  const closeTableTab = useCallback(
    (tableId: string) => {
      const tabIndex = openTableTabs.findIndex((tab) => tab.id === tableId);
      if (tabIndex < 0) return;
      const replacement =
        openTableTabs[tabIndex + 1] || openTableTabs[tabIndex - 1] || null;
      const preferredId =
        selectedTableId === tableId ? replacement?.id || null : selectedTableId;
      requestCloseTableTabs([tableId], preferredId);
    },
    [openTableTabs, requestCloseTableTabs, selectedTableId],
  );

  const closeOtherTableTabs = useCallback(
    (tableId: string) => {
      requestCloseTableTabs(
        openTableTabs.filter((tab) => tab.id !== tableId).map((tab) => tab.id),
        tableId,
      );
    },
    [openTableTabs, requestCloseTableTabs],
  );

  const closeTableTabsToLeft = useCallback(
    (tableId: string) => {
      const tabIndex = openTableTabs.findIndex((tab) => tab.id === tableId);
      if (tabIndex < 0) return;
      requestCloseTableTabs(
        openTableTabs.slice(0, tabIndex).map((tab) => tab.id),
        tableId,
      );
    },
    [openTableTabs, requestCloseTableTabs],
  );

  const closeTableTabsToRight = useCallback(
    (tableId: string) => {
      const tabIndex = openTableTabs.findIndex((tab) => tab.id === tableId);
      if (tabIndex < 0) return;
      requestCloseTableTabs(
        openTableTabs.slice(tabIndex + 1).map((tab) => tab.id),
        tableId,
      );
    },
    [openTableTabs, requestCloseTableTabs],
  );

  const advancePendingClose = useCallback(() => {
    const current = pendingClose;
    if (!current) return;
    const remainingDirtyIds = current.dirtyIds.slice(1);
    if (remainingDirtyIds.length) {
      setPendingClose({ ...current, dirtyIds: remainingDirtyIds });
      setSelectedTableId(remainingDirtyIds[0]);
      return;
    }
    setPendingClose(null);
    removeTableTabs(current.targetIds, current.preferredId);
  }, [pendingClose, removeTableTabs]);

  const handleCloseTabDiscard = useCallback(() => {
    if (!pendingClose?.dirtyIds.length) return;
    fieldPanelRef.current?.discard();
    advancePendingClose();
  }, [advancePendingClose, pendingClose]);

  const handleCloseTabSave = useCallback(async () => {
    const tableId = pendingClose?.dirtyIds[0];
    if (!tableId || detail?.id !== tableId || detailLoading) return;
    setClosingTab(true);
    try {
      const saved = await fieldPanelRef.current?.save();
      if (saved) advancePendingClose();
    } catch {
      // 保存失败时保留标签和编辑稿，错误已由保存流程提示。
    } finally {
      setClosingTab(false);
    }
  }, [advancePendingClose, detail?.id, detailLoading, pendingClose]);

  const changeSmartRanking = (enabled: boolean) => {
    writeSmartSearchPreference(enabled);
    setSmartRankingEnabled(enabled);
    setPreferredTableIds(new Set());
  };

  const clearSearchMemory = () => {
    saveSearchMemory([]);
    setHasSearchMemory(false);
    setPreferredTableIds(new Set());
    setSearchMemoryRevision((value) => value + 1);
  };

  const locateSelectedTable = () => {
    if (!detail) {
      message.info(t("message.selectTableFirst"));
      return;
    }
    const pdmNode = walkNodes(
      trees,
      (node) =>
        node.type === "pdm" &&
        getProjectId(node) === detail.project_id &&
        (node.pdm_id === detail.pdm_id ||
          node.relative_path === detail.relative_path),
    );
    if (!pdmNode) {
      message.warning(t("message.pdmNotFound"));
      return;
    }
    requestContextChange(() => {
      setSelectedNode(pdmNode);
      setNavigatorLocateRevision((value) => value + 1);
    });
  };

  const openAiEvidenceTable = (
    evidence: AiEvidenceTable,
    options?: { exitFullscreen?: boolean },
  ) => {
    requestContextChange(() => {
      const pdmNode = walkNodes(
        trees,
        (node) =>
          node.type === "pdm" &&
          getProjectId(node) === evidence.project_id &&
          node.relative_path === evidence.relative_path,
      );
      pendingAiTableIdRef.current = evidence.table_id;
      if (pdmNode) setSelectedNode(pdmNode);
      setSearchMode("table");
      setSearchQuery(evidence.table_code || evidence.table_name);
      setAllNodes(false);
      setSearchRevision((value) => value + 1);
      if (options?.exitFullscreen && aiLayoutMode === "fullscreen") {
        changeAiLayoutMode(lastNonFullscreenAiModeRef.current);
      }
    });
  };

  const activeProject = projectForNode(projects, selectedNode);
  const scopeTitle = allNodes
    ? t("scope.allProjects")
    : selectedNode?.name || t("app.workspace");
  const scopeDescription = allNodes
    ? t("scope.globalSearch")
    : selectedNode?.type === "pdm"
      ? t("scope.currentPdm")
      : selectedNode?.type === "folder"
        ? t("scope.currentFolder")
        : t("scope.currentProject");
  const submitTableSearch = (
    mode: SearchMode,
    query: string,
    searchAllNodes: boolean,
  ) => {
    requestContextChange(() => {
      setSelectedTableIds(new Set());
      setSearchMode(mode);
      setSearchQuery(query.trim());
      setAllNodes(searchAllNodes);
      setSearchRevision((value) => value + 1);
    });
  };

  const refreshAfterMutation = async (preferred?: WorkspaceNode | null) => {
    await loadWorkspace(preferred);
    setRevision((value) => value + 1);
  };

  const toggleTableSelection = useCallback(
    (table: TableSummary, checked: boolean) => {
      setSelectedTableIds((current) => {
        const next = new Set(current);
        if (checked) next.add(table.id);
        else next.delete(table.id);
        return next;
      });
    },
    [],
  );

  const clearTableSelection = useCallback(() => {
    setSelectedTableIds(new Set());
  }, []);

  const confirmTableDeletion = async (candidates: TableSummary[]) => {
    const tablesById = new Map(candidates.map((table) => [table.id, table]));
    const targetTables = [...tablesById.values()];
    if (targetTables.length === 0) return;

    const targets = targetTables.map((table) => ({
      id: table.id,
      expected_hash: table.source_hash,
    }));
    setDeletingTables(true);
    try {
      const preview = await tablesApi.previewDelete(targets);
      setTableDeleteDialog({ preview, targets });
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setDeletingTables(false);
    }
  };

  const confirmPendingTableDeletion = async () => {
    if (!tableDeleteDialog) return;
    setDeletingTables(true);
    try {
      const result = await tablesApi.deleteTables(tableDeleteDialog.targets);
      const deletedIds = new Set(result.deleted_ids);
      setTableDeleteDialog(null);
      setSelectedTableIds(new Set());
      const deletedActiveTab = selectedTableId
        ? deletedIds.has(selectedTableId)
        : false;
      const remainingTabs = openTableTabs.filter(
        (tab) => !deletedIds.has(tab.id),
      );
      setOpenTableTabs(remainingTabs);
      setDirtyTableIds((current) => {
        const next = new Set(current);
        deletedIds.forEach((id) => next.delete(id));
        return next;
      });
      if (deletedActiveTab) {
        const activeIndex = openTableTabs.findIndex(
          (tab) => tab.id === selectedTableId,
        );
        const replacement =
          openTableTabs[activeIndex + 1] ||
          openTableTabs[activeIndex - 1] ||
          null;
        setSelectedTableId(replacement?.id || null);
        if (!replacement) setDetail(null);
      }
      await refreshAfterMutation(selectedNode);
      message.success(
        result.table_count === 1
          ? t("message.tableDeleted")
          : t("message.tablesDeleted", { count: result.table_count }),
      );
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setDeletingTables(false);
    }
  };

  const requestTableDeletion = (candidates: TableSummary[]) => {
    requestContextChange(() => void confirmTableDeletion(candidates), {
      title: t("confirm.deleteTitle"),
      content: t("confirm.deleteContent"),
      okText: t("confirm.discardAndContinue"),
    });
  };

  const handleBackupImported = async (_result: BackupImportResult) => {
    fieldPanelRef.current?.discard();
    setDirtyTableIds(new Set());
    setPendingClose(null);
    setOpenTableTabs([]);
    setSelectedTableId(null);
    setDetail(null);
    await refreshAfterMutation(null);
  };

  const openDialog = (
    kind: Exclude<DialogKind, null>,
    node?: WorkspaceNode,
  ) => {
    setDialog({ kind, node });
    setDialogValue(kind === "rename" ? node?.name || "" : "");
  };

  const openSettingsDialog = async () => {
    try {
      const nextSettings = await workspaceApi.settings();
      if (handleExternalWorkspaceChange(nextSettings)) return;
      setSettings(nextSettings);
      setDialogValue(nextSettings.workspace_root);
      setDialog({ kind: "settings" });
    } catch (error) {
      message.error(errorMessage(error));
    }
  };

  const closeDialog = () => {
    if (dialogBusy) return;
    setDialog({ kind: null });
    setDialogValue("");
  };

  const submitDialog = async () => {
    const value = dialogValue.trim();
    if (!value) {
      message.warning(t("dialog.enterName"));
      return;
    }
    setDialogBusy(true);
    try {
      if (dialog.kind === "project") {
        const project = await workspaceApi.createProject(value);
        await refreshAfterMutation({
          id: `project:${project.id}`,
          project_id: project.id,
          type: "project",
          name: project.name,
          relative_path: "",
        });
        message.success(t("message.projectCreated", { name: project.name }));
      } else if (dialog.kind === "folder" && dialog.node) {
        const node = dialog.node;
        const projectId = getProjectId(node)!;
        const parent =
          node.type === "folder"
            ? node.relative_path
            : node.type === "pdm"
              ? pathParent(node.relative_path)
              : "";
        await workspaceApi.createFolder(projectId, parent, value);
        await refreshAfterMutation(node);
        message.success(t("message.folderCreated"));
      } else if (dialog.kind === "rename" && dialog.node) {
        const node = dialog.node;
        const projectId = getProjectId(node)!;
        await workspaceApi.renameNode(projectId, node.relative_path, value);
        await refreshAfterMutation(null);
        message.success(t("message.nodeRenamed"));
      } else if (dialog.kind === "settings") {
        const updated = await workspaceApi.updateWorkspace(value);
        setSettings(updated);
        await refreshAfterMutation(null);
        message.success(t("message.workspaceUpdated"));
      }
      setDialog({ kind: null });
      setDialogValue("");
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setDialogBusy(false);
    }
  };

  const triggerImport = (node: WorkspaceNode | null) => {
    const target = node || selectedNode || trees[0] || null;
    if (!target) {
      message.info(t("message.createProjectFirst"));
      return;
    }
    importTargetRef.current = target;
    fileInputRef.current?.click();
  };

  const uploadFiles = async (
    files: File[],
    target: WorkspaceNode,
    overwrite: boolean,
  ) => {
    const projectId = getProjectId(target);
    if (!projectId) throw new Error(t("message.cannotIdentifyProject"));
    const parentPath =
      target.type === "folder"
        ? target.relative_path
        : target.type === "pdm"
          ? pathParent(target.relative_path)
          : "";
    const result = await workspaceApi.importPdm(
      projectId,
      parentPath,
      files,
      overwrite,
    );
    await refreshAfterMutation(target);
    if (result.imported.length) {
      message.success(
        t("message.imported", {
          count: result.imported.length,
          tables: result.imported.reduce(
            (sum, item) => sum + item.table_count,
            0,
          ),
        }),
      );
    }
    if (result.errors.length) {
      modal.warning({
        title: t("message.importPartialTitle"),
        content: result.errors
          .map((item) => `${item.name}：${item.error}`)
          .join("；"),
      });
    }
  };

  const handleFileSelection = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(event.target.files || []);
    const target = importTargetRef.current;
    event.target.value = "";
    if (!files.length || !target) return;
    const key = "pdm-import";
    message.loading({
      key,
      content: t("message.copyingAndParsing", { count: files.length }),
      duration: 0,
    });
    try {
      await uploadFiles(files, target, false);
      message.destroy(key);
    } catch (error) {
      message.destroy(key);
      if (error instanceof ApiError && error.code === "import_conflict") {
        const data = error.data as { conflicts?: string[] } | undefined;
        modal.confirm({
          title: t("message.importConflictTitle"),
          content: t("message.importConflictContent", {
            files: data?.conflicts?.join(", ") || t("common.table"),
          }),
          okText: t("message.overwriteImport"),
          cancelText: t("common.cancel"),
          onOk: async () => {
            message.loading({
              key,
              content: t("message.backupAndParsing"),
              duration: 0,
            });
            try {
              await uploadFiles(files, target, true);
            } finally {
              message.destroy(key);
            }
          },
        });
      } else {
        message.error(errorMessage(error));
      }
    }
  };

  const runProjectRefresh = async (
    node: WorkspaceNode | null,
    force: boolean,
  ) => {
    const projectId = getProjectId(node) || projects[0]?.id;
    if (!projectId) return;
    setRefreshing(true);
    const pending: RefreshProgressView = {
      force,
      processed: 0,
      total: 0,
      currentFile: "",
    };
    const refreshPromise = workspaceApi.refresh(projectId, force);
    const pollProgress = () => {
      workspaceApi
        .refreshProgress(projectId)
        .then((progress: RefreshProgress) => {
          pending.processed = progress.processed ?? pending.processed;
          pending.total = progress.total ?? pending.total;
          pending.currentFile = progress.current_file ?? "";
          setRefreshProgress((current) => (current ? { ...pending } : current));
        })
        .catch(() => {
          // 进度轮询失败不阻塞刷新主流程
        });
    };
    const showTimer = window.setTimeout(() => {
      setRefreshProgress({ ...pending });
      pollProgress();
    }, REFRESH_MODAL_DELAY_MS);
    pollProgress();
    const pollTimer = window.setInterval(
      pollProgress,
      REFRESH_POLL_INTERVAL_MS,
    );
    try {
      const result = await refreshPromise;
      window.clearTimeout(showTimer);
      window.clearInterval(pollTimer);
      setRefreshProgress(null);
      await refreshAfterMutation(node);
      let summary: string;
      if (force) {
        summary = t("message.refreshForceComplete", {
          indexed: result.indexed,
          skipped: result.skipped,
          errors: result.errors.length,
        });
      } else if (result.pdm_count === 0) {
        summary = t("message.refreshEmpty");
      } else {
        summary = t("message.refreshComplete", {
          indexed: result.indexed,
          unchanged: result.unchanged,
          errors: result.errors.length,
        });
      }
      const notify = result.errors.length ? message.warning : message.success;
      notify({ content: summary, duration: 4 });
    } catch (error) {
      window.clearTimeout(showTimer);
      window.clearInterval(pollTimer);
      setRefreshProgress(null);
      message.error(errorMessage(error));
    } finally {
      setRefreshing(false);
    }
  };

  const refreshNode = (node: WorkspaceNode | null) => {
    if (refreshing) return;
    requestContextChange(() => void runProjectRefresh(node, false));
  };

  const forceRefreshNode = (node: WorkspaceNode | null) => {
    if (refreshing) return;
    const projectId = getProjectId(node) || projects[0]?.id;
    if (!projectId) return;
    const projectName =
      projects.find((project) => project.id === projectId)?.name ||
      t("scope.currentProject");
    modal.confirm({
      title: t("message.forceRefreshConfirmTitle"),
      content: t("message.forceRefreshConfirmContent", {
        project: projectName,
      }),
      okText: t("message.forceRefreshAction"),
      cancelText: t("common.cancel"),
      onOk: () =>
        requestContextChange(() => void runProjectRefresh(node, true)),
    });
  };

  const moveNode = async (source: WorkspaceNode, target: WorkspaceNode) => {
    try {
      await workspaceApi.moveNode(
        getProjectId(source)!,
        source.relative_path,
        target.relative_path,
      );
      await refreshAfterMutation(target);
      message.success(t("message.nodeMoved"));
    } catch (error) {
      message.error(errorMessage(error));
    }
  };

  const trashNode = (node: WorkspaceNode) => {
    modal.confirm({
      title: t("message.trashConfirmTitle", { name: node.name }),
      icon: <DeleteOutlined style={{ color: "#e25c5c" }} />,
      content:
        node.type === "project"
          ? t("message.trashProjectContent")
          : t("message.trashNodeContent"),
      okText: t("nav.moveToTrash"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        await workspaceApi.trashNode(getProjectId(node)!, node.relative_path);
        await refreshAfterMutation(null);
        message.success(t("message.nodeTrashed"));
      },
    });
  };

  const openTrash = async () => {
    setTrashOpen(true);
    setTrashLoading(true);
    try {
      setTrashItems(await workspaceApi.trash());
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setTrashLoading(false);
    }
  };

  const restoreTrash = async (item: TrashItem) => {
    try {
      await workspaceApi.restoreTrash(item.id);
      setTrashItems((current) =>
        current.filter((candidate) => candidate.id !== item.id),
      );
      await refreshAfterMutation(null);
      message.success(t("message.nodeRestored", { name: item.name }));
    } catch (error) {
      message.error(errorMessage(error));
    }
  };

  const pendingCloseTableId = pendingClose?.dirtyIds[0] || null;
  const pendingCloseTab = pendingCloseTableId
    ? openTableTabs.find((tab) => tab.id === pendingCloseTableId) || null
    : null;
  const closeTabDialogReady = Boolean(
    pendingCloseTab &&
      selectedTableId === pendingCloseTab.id &&
      detail?.id === pendingCloseTab.id &&
      !detailLoading,
  );

  const saveDictionary = async (
    table: TableMetadataUpdate,
    fields: FieldDefinition[],
  ) => {
    if (!detail) return;
    const previousFieldCount = detail.field_count;
    setSaving(true);
    try {
      const updated = await tablesApi.saveDictionary(
        detail.id,
        detail.source_hash,
        table,
        fields,
      );
      setDetail(updated);
      setOpenTableTabs((current) =>
        current.map((tab) =>
          tab.id === updated.id ? toTableTab(updated) : tab,
        ),
      );
      setDirtyTableIds((current) => {
        const next = new Set(current);
        next.delete(updated.id);
        return next;
      });
      setTables((current) =>
        current.map((item) => {
          if (!item || item.pdm_id !== updated.pdm_id) return item;
          if (item.id !== updated.id)
            return { ...item, source_hash: updated.source_hash };
          return {
            ...item,
            name: updated.name,
            code: updated.code,
            comment: updated.comment,
            field_count: updated.field_count,
            source_hash: updated.source_hash,
          };
        }),
      );
      setTableFieldTotal((current) =>
        Math.max(0, current + updated.field_count - previousFieldCount),
      );
      message.success(t("message.dictionarySaved"));
    } catch (error) {
      message.error(errorMessage(error));
      throw error;
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      ref={appRootRef}
      className={`app-root${aiAssistantOpen ? ` ai-assistant-open ai-mode-${aiLayoutMode}` : ""}`}
      style={appRootStyle}
    >
      <header className="app-header">
        <div className="brand-block">
          <PreferencesPopover>
            <button
              type="button"
              className="brand-preferences-trigger"
              aria-label={t("preferences.open")}
              title={t("preferences.open")}
            >
              <img
                className="brand-mark"
                src="/codebear-icon-v3.png"
                alt=""
                aria-hidden="true"
              />
            </button>
          </PreferencesPopover>
          <span className="brand-copy">
            <span>
              <strong>码熊</strong>
              <b>CODE BEAR</b>
            </span>
            <small>{t("app.brandSubtitle")}</small>
          </span>
        </div>
        <div className="header-context">
          <span>{t("app.workspace")}</span>
          <i>/</i>
          <strong>{activeProject?.name || t("app.welcome")}</strong>
          <Tag color="blue">{t("app.localWorkspace")}</Tag>
        </div>
        <div className="header-actions">
          <Button
            icon={<SafetyCertificateOutlined />}
            onClick={() => {
              setBackupFeatureLoaded(true);
              setBackupOpen(true);
            }}
          >
            {t("header.backupMigration")}
          </Button>
          <Button
            icon={<CodeOutlined />}
            disabled={!activeProject || activeProject.table_count === 0}
            onClick={() => {
              setDdlFeatureLoaded(true);
              setDdlExportOpen(true);
            }}
          >
            {t("header.exportSql")}
          </Button>
          <Button
            icon={<BookOutlined />}
            onClick={() => {
              setDictionaryFeatureLoaded(true);
              setDictionaryOpen(true);
            }}
          >
            {t("header.dictionaryCenter")}
          </Button>
          <UpdateIndicator state={updateState} onClick={openUpdatePanel} />
        </div>
      </header>
      <div className="app-body">
        <ProjectNavigator
          trees={trees}
          selectedNode={selectedNode}
          settings={settings}
          loading={navigationLoading || refreshing}
          locateNode={
            detail
              ? {
                  projectId: detail.project_id,
                  pdmId: detail.pdm_id,
                  relativePath: detail.relative_path,
                }
              : null
          }
          locateRevision={navigatorLocateRevision}
          onLocate={locateSelectedTable}
          onSelect={selectNode}
          onCreateProject={() => openDialog("project")}
          onImport={triggerImport}
          onCreateFolder={(node) => openDialog("folder", node)}
          onRefresh={refreshNode}
          onForceRefresh={forceRefreshNode}
          onRename={(node) => openDialog("rename", node)}
          onTrash={trashNode}
          onMove={moveNode}
          onOpenTrash={openTrash}
          onOpenSettings={() => void openSettingsDialog()}
        />
        <div
          ref={sidebarResizerRef}
          className="sidebar-resizer"
          role="separator"
          aria-label={t("nav.adjustDirectoryWidth")}
          aria-orientation="vertical"
          aria-valuemin={effectiveSidebarMinimumWidth}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          aria-valuenow={Math.round(effectiveSidebarWidth)}
          tabIndex={0}
          title={t("nav.dragResizeDirectory")}
          onDoubleClick={resetSidebarResize}
          onPointerDown={startSidebarResize}
          onPointerMove={moveSidebarResize}
          onPointerUp={finishSidebarResize}
          onPointerCancel={commitSidebarResize}
          onLostPointerCapture={commitSidebarResize}
          onKeyDown={resizeSidebarWithKeyboard}
        />
        <main className="workspace-main">
          <section className="scope-header">
            <span className="scope-icon" aria-hidden="true">
              <ProjectGlyph />
            </span>
            <span className="scope-copy">
              <strong>{scopeTitle}</strong>
              <small>{scopeDescription}</small>
            </span>
            <div className="scope-stats">
              <span>
                <b>{tableTotal}</b> {t("common.tables")}
              </span>
              <span>
                <b>{tableFieldTotal}</b> {t("common.fields")}
              </span>
              <span>
                <b>{tablePdmTotal}</b> {t("common.pdms")}
              </span>
            </div>
          </section>
          <div
            ref={workspaceStackRef}
            className={`workspace-stack${workspaceStackUsesDefaultHeight ? " is-default-height" : ""}`}
            style={workspaceStackStyle}
          >
            <TablePanel
              tables={tables}
              total={tableTotal}
              datasetRevision={tableDatasetRevision}
              selectedTableId={selectedTableId}
              selectedTableIds={selectedTableIds}
              loading={tableLoading}
              deleting={deletingTables}
              mode={searchMode}
              query={searchQuery}
              allNodes={allNodes}
              onSearch={submitTableSearch}
              onSelect={selectTable}
              onToggleSelection={toggleTableSelection}
              onClearSelection={clearTableSelection}
              onDelete={requestTableDeletion}
              onRequestRange={requestTableRange}
              smartRankingEnabled={smartRankingEnabled}
              hasSearchMemory={hasSearchMemory}
              preferredTableIds={preferredTableIds}
              onSmartRankingChange={changeSmartRanking}
              onClearSearchMemory={clearSearchMemory}
            />
            <div
              ref={workspaceStackResizerRef}
              className="workspace-stack-resizer"
              role="separator"
              aria-label={t("nav.adjustWorkspacePanelHeight")}
              aria-orientation="horizontal"
              aria-valuemin={Math.round(WORKSPACE_STACK_MIN_RATIO * 100)}
              aria-valuemax={Math.round(WORKSPACE_STACK_MAX_RATIO * 100)}
              aria-valuenow={Math.round(workspaceStackRatio * 100)}
              tabIndex={0}
              title={t("nav.dragResizeWorkspacePanels")}
              onDoubleClick={resetWorkspaceStackResize}
              onPointerDown={startWorkspaceStackResize}
              onPointerMove={moveWorkspaceStackResize}
              onPointerUp={finishWorkspaceStackResize}
              onPointerCancel={commitWorkspaceStackResize}
              onLostPointerCapture={commitWorkspaceStackResize}
              onKeyDown={resizeWorkspaceStackWithKeyboard}
            />
            <FieldPanel
              ref={fieldPanelRef}
              detail={detail}
              loading={detailLoading}
              saving={saving}
              highlightQuery={searchMode === "field" ? searchQuery : ""}
              onSave={saveDictionary}
              onDirtyChange={handleDirtyChange}
              onTabDirtyChange={handleTabDirtyChange}
              tabs={openTableTabs}
              activeTableId={selectedTableId}
              dirtyTableIds={dirtyTableIds}
              onSelectTab={activateTableTab}
              onCloseTab={closeTableTab}
              onCloseOtherTabs={closeOtherTableTabs}
              onCloseTabsToLeft={closeTableTabsToLeft}
              onCloseTabsToRight={closeTableTabsToRight}
              bindingRevision={dictionaryBindingRevision}
              onOpenRelations={openRelations}
            />
          </div>
        </main>
      </div>

      <input
        ref={fileInputRef}
        className="hidden-file-input"
        type="file"
        accept=".pdm,application/xml,text/xml"
        multiple
        onChange={handleFileSelection}
      />

      <WorkspaceDialog
        dialog={dialog}
        value={dialogValue}
        busy={dialogBusy}
        projects={projects}
        onValueChange={setDialogValue}
        onSubmit={submitDialog}
        onClose={closeDialog}
      />

      <TrashModal
        open={trashOpen}
        loading={trashLoading}
        items={trashItems}
        onClose={() => setTrashOpen(false)}
        onRestore={restoreTrash}
      />

      <TableDeleteConfirmModal
        open={tableDeleteDialog !== null}
        preview={tableDeleteDialog?.preview || null}
        confirming={deletingTables}
        onCancel={() => {
          if (!deletingTables) setTableDeleteDialog(null);
        }}
        onConfirm={() => void confirmPendingTableDeletion()}
      />

      <LazyFeatureOverlays
        trees={trees}
        selectedNode={selectedNode}
        selectedTable={detail}
        activeProject={activeProject}
        hasUnsavedChanges={hasUnsavedChanges}
        backupLoaded={backupFeatureLoaded}
        backupOpen={backupOpen}
        ddlLoaded={ddlFeatureLoaded}
        ddlOpen={ddlExportOpen}
        dictionaryLoaded={dictionaryFeatureLoaded}
        dictionaryOpen={dictionaryOpen}
        updateLoaded={updateFeatureLoaded}
        updateOpen={updateOpen}
        updateState={updateState}
        updateChecking={updateChecking}
        relationLoaded={relationFeatureLoaded}
        relationOpen={relationOpen}
        relationTable={relationTable}
        aiLoaded={aiFeatureLoaded}
        aiOpen={aiAssistantOpen}
        aiMode={aiLayoutMode}
        aiAssistantName={settings?.assistant_name}
        aiAssistantAccessory={settings?.assistant_accessory}
        onCloseBackup={() => setBackupOpen(false)}
        onBackupImported={handleBackupImported}
        onCloseDdl={() => setDdlExportOpen(false)}
        onCloseDictionary={() => setDictionaryOpen(false)}
        onDictionaryBindingsChanged={() =>
          setDictionaryBindingRevision((current) => current + 1)
        }
        onCloseUpdate={() => setUpdateOpen(false)}
        onRefreshUpdate={() => void refreshUpdates()}
        onIgnoreUpdate={(version: string) => void ignoreUpdate(version)}
        onCloseRelation={() => setRelationOpen(false)}
        onRelationJump={jumpRelationTable}
        onRequestContextChange={requestContextChange}
        onOpenAi={openAiAssistant}
        onAiOpenChange={changeAiAssistantOpen}
        onAiModeChange={changeAiLayoutMode}
        onOpenAiTable={openAiEvidenceTable}
      />

      <Modal
        open={closeTabDialogReady}
        title={t("confirm.closeTabTitle")}
        onCancel={() => {
          if (!closingTab) setPendingClose(null);
        }}
        closable={!closingTab}
        maskClosable={!closingTab}
        keyboard={!closingTab}
        okButtonProps={{ loading: closingTab }}
        footer={[
          <Button
            key="cancel"
            onClick={() => setPendingClose(null)}
            disabled={closingTab}
          >
            {t("confirm.keepEditing")}
          </Button>,
          <Button
            key="discard"
            danger
            onClick={handleCloseTabDiscard}
            disabled={closingTab}
          >
            {t("confirm.discardChanges")}
          </Button>,
          <Button
            key="save"
            type="primary"
            loading={closingTab}
            onClick={() => void handleCloseTabSave()}
          >
            {t("confirm.saveAndClose")}
          </Button>,
        ]}
      >
        <p>
          {t("confirm.closeTabContent", {
            name:
              pendingCloseTab?.name ||
              pendingCloseTab?.code ||
              t("common.table"),
          })}
        </p>
        <div className="table-tab-close-summary">
          <strong>
            {pendingCloseTab?.name ||
              pendingCloseTab?.code ||
              t("common.table")}
          </strong>
          {pendingCloseTab?.code ? <code>{pendingCloseTab.code}</code> : null}
          <span>{t("confirm.chooseAction")}</span>
        </div>
      </Modal>

      <Modal
        open={refreshProgress !== null}
        title={
          refreshProgress?.force
            ? t("refresh.forceTitle")
            : t("refresh.scanTitle")
        }
        footer={null}
        closable={false}
        maskClosable={false}
        keyboard={false}
        centered
        width={460}
      >
        <Progress
          percent={
            refreshProgress && refreshProgress.total > 0
              ? Math.min(
                  100,
                  Math.round(
                    (refreshProgress.processed / refreshProgress.total) * 100,
                  ),
                )
              : 0
          }
          status="active"
          strokeColor={{
            from: themeMode === "dark" ? "#c1c7ce" : "#347ee8",
            to: themeMode === "dark" ? "#e0e4e7" : "#23b99a",
          }}
        />
        <div className="refresh-progress-copy">
          {refreshProgress?.currentFile
            ? t("refresh.parsing", { file: refreshProgress.currentFile })
            : t("refresh.preparing")}
          <span className="refresh-progress-count">
            {t("refresh.count", {
              processed: refreshProgress?.processed ?? 0,
              total: refreshProgress?.total ?? 0,
            })}
          </span>
        </div>
      </Modal>
    </div>
  );
}
