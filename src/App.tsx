import { countLabel } from "./lib/countLabel";
import { EpochDialog } from "./components/EpochDialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AddIcon, DeleteIcon, ExportIcon, ImportIcon, SearchIcon } from "@nobodyworld/ui-icons";
import { Alert, AppShell, Badge, Button, EmptyState, Input, LoadingState, Panel, Toolbar, WorkspaceLayout } from "@nobodyworld/ui-react";
import { Composer } from "./components/Composer";
import { Editor, type EditTarget } from "./components/Editor";
import { ImportReview } from "./components/ImportReview";
import { Inspector } from "./components/Inspector";
import { TimelineRail } from "./components/TimelineRail";
import { TrailCanvas } from "./components/TrailCanvas";
import { TrailControls, type TrailSettings } from "./components/TrailControls";
import { Chronology } from "./components/Chronology";
import { Welcome, examples, type ExampleId } from "./components/Welcome";
import computingExampleRaw from "../examples/zero-to-computing.epoch.json?raw";
import originsExampleRaw from "../examples/zero-origins-competing-trails.epoch.json?raw";
import { demoSnapshot, demoTrail } from "./data/demo";
import type {
  ConnectionSuggestion,
  CreateClaimInput,
  CreateEvidenceInput,
  CreateNodeInput,
  CreateTimelineInput,
  DiscoveryReport,
  EpochDataset,
  ImportPreview,
  MergeNodesInput,
  PathStrategy,
  RelationKind,
  TimelineView,
  TrailQuery,
  TrailResult,
  UpdateClaimInput,
  UpdateEvidenceInput,
  UpdateNodeInput,
  UpdateTimelineInput,
  WorkspaceSnapshot,
} from "./domain";
import { backend } from "./lib/backend";
import { getPlatform, isDesktopHost } from "./lib/platform";
import { errorMessage, events, logger } from "./lib/runtime";
import { resolveTimelineSnapshot } from "./lib/timelineResolver";
import { normalizeEpochImport } from "../tools/simple-event-converter.mjs";

interface Notice { variant: "info" | "success" | "warning" | "error"; text: string; }
interface ComposerConfig { initialMode?: "node" | "claim" | "timeline"; timelineSeed?: { title?: string; description?: string; nodeIds?: string[]; timelineIds?: string[]; queryTags?: string[]; featured?: boolean; }; }
interface PendingImport { fileName: string; dataset: EpochDataset; preview: ImportPreview; }
const DEFAULT_TRAIL_SETTINGS: TrailSettings = { relationTypes: [], minConfidence: 0.35, maxDepth: 5 };

export function App() {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [desktopAvailable, setDesktopAvailable] = useState(true);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [activeTimelineId, setActiveTimelineId] = useState<string | null>(null);
  const [nativeTimelineView, setNativeTimelineView] = useState<{ timelineId: string; view: TimelineView } | null>(null);
  const [trail, setTrail] = useState<TrailResult | null>(null);
  const [trailLabel, setTrailLabel] = useState<string | null>(null);
  const [trailSettings, setTrailSettings] = useState<TrailSettings>(DEFAULT_TRAIL_SETTINGS);
  const [focusedSuggestion, setFocusedSuggestion] = useState<ConnectionSuggestion | null>(null);
  const [query, setQuery] = useState("");
  const [composerConfig, setComposerConfig] = useState<ComposerConfig | null>(null);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const importTrigger = useRef<HTMLElement | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmation, setConfirmation] = useState<{ message: string; label: string } | null>(null);
  const confirmationReply = useRef<((confirmed: boolean) => void) | null>(null);
  const confirmChange = (message: string, label: string) => {
    if (confirmationReply.current) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      confirmationReply.current = resolve;
      setConfirmation({ message, label });
    });
  };
  const finishConfirmation = (confirmed: boolean) => {
    const reply = confirmationReply.current;
    confirmationReply.current = null;
    setConfirmation(null);
    reply?.(confirmed);
  };

  const [workspaceView, setWorkspaceView] = useState<"timeline" | "graph">("timeline");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [lastDiscoveryReport, setLastDiscoveryReport] = useState<DiscoveryReport | null>(null);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const discoveryInFlight = useRef(false);
  const [busyExample, setBusyExample] = useState<ExampleId | null>(null);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDetailsElement>(null);

  const workspaceRequest = useRef(0);
  const loadWorkspace = useCallback(async () => {
    const request = ++workspaceRequest.current;
    setLoading(true);
    setNativeTimelineView(null);
    setStartupError(null);
    try {
      const desktop = await isDesktopHost();
      if (request !== workspaceRequest.current) return;
      if (!desktop) {
        setSnapshot(demoSnapshot);
        setDesktopAvailable(false);
        setComposerConfig(null);
        setEditTarget(null);
        setPendingImport(null);
        // Read-only state is already disclosed in the sidebar/footer. Do not
        // display a persistent floating notice over the example timeline.
        setNotice((current) => current?.variant === "info" && current.text.startsWith("Browser preview mode:") ? null : current);
        return;
      }

      const next = await backend.workspace();
      if (request !== workspaceRequest.current) return;
      setSnapshot(next);
      setDesktopAvailable(true);
      setNotice((current) => current?.variant === "info" && current.text.startsWith("Browser preview mode:") ? null : current);
      setSelectedNodeId((current) => current && next.nodes.some((node) => node.id === current) ? current : null);
      setActiveTimelineId((current) => current && next.timelines.some((timeline) => timeline.id === current) ? current : null);
    } catch (error) {
      if (request !== workspaceRequest.current) return;
      const message = errorMessage(error);
      logger.error("Could not open native EPOCH workspace", error, { message });
      setSnapshot(null);
      setDesktopAvailable(true);
      setStartupError(message);
    } finally { if (request === workspaceRequest.current) setLoading(false); }
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => { void loadWorkspace(); }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [loadWorkspace]);

  // Short-lived success feedback must not permanently consume the workspace.
  // Errors and warnings remain visible until deliberately dismissed.
  useEffect(() => {
    if (notice?.variant !== "success") return;
    const timeoutId = window.setTimeout(() => {
      setNotice((current) => current === notice ? null : current);
    }, 6000);
    return () => window.clearTimeout(timeoutId);
  }, [notice]);

  useEffect(() => {
    if (!desktopAvailable || !snapshot || !activeTimelineId) return;
    let active = true;
    void backend.timelineView(activeTimelineId)
      .then((view) => {
        if (active) setNativeTimelineView({ timelineId: activeTimelineId, view });
      })
      .catch((error) => {
        if (active) setNotice({ variant: "error", text: errorMessage(error) });
      });
    return () => { active = false; };
  }, [activeTimelineId, desktopAvailable, snapshot]);

  const selectedNode = useMemo(() => snapshot?.nodes.find((node) => node.id === selectedNodeId) ?? null, [snapshot, selectedNodeId]);
  const activeTimeline = useMemo(() => snapshot?.timelines.find((timeline) => timeline.id === activeTimelineId) ?? null, [snapshot, activeTimelineId]);
  const timelineView = useMemo<TimelineView | null>(() => {
    if (!snapshot || !activeTimelineId) return null;
    if (!desktopAvailable) return resolveTimelineSnapshot(snapshot, activeTimelineId);
    return nativeTimelineView?.timelineId === activeTimelineId ? nativeTimelineView.view : null;
  }, [activeTimelineId, desktopAvailable, nativeTimelineView, snapshot]);
  const selectNode = (nodeId: string) => { setSelectedNodeId(nodeId); setFocusedSuggestion(null); events.emit("node:selected", { nodeId }); };
  const selectTimeline = (timelineId: string | null) => { setNativeTimelineView(null); setActiveTimelineId(timelineId); setTrail(null); setTrailLabel(null); setFocusedSuggestion(null); };

  const runTrail = async (nodeId: string, direction: TrailQuery["direction"]) => {
    const trailQuery: TrailQuery = { startNodeId: nodeId, direction, ...trailSettings };
    try { const result = desktopAvailable ? await backend.trail(trailQuery) : demoTrail(trailQuery); setTrail(result); setWorkspaceView("graph"); setTrailLabel(`${direction === "forward" ? "Downstream" : direction === "backward" ? "Upstream" : "Connected"} trail`); setSelectedNodeId(nodeId); setFocusedSuggestion(null); setActiveTimelineId(null); events.emit("trail:opened", { startNodeId: nodeId, direction }); }
    catch (error) { setNotice({ variant: "error", text: errorMessage(error) }); }
  };

  const findPath = async (targetNodeId: string, direction: TrailQuery["direction"], strategy: PathStrategy) => {
    if (!selectedNodeId) { setNotice({ variant: "warning", text: "Select a starting node first." }); return; }
    if (!desktopAvailable) { setNotice({ variant: "warning", text: "Path finding uses the Rust graph engine in the desktop host." }); return; }
    try {
      const result = await backend.path({ startNodeId: selectedNodeId, endNodeId: targetNodeId, direction, strategy, ...trailSettings });
      if (!result.found) { setNotice({ variant: "info", text: "No path matched the current relationship, confidence, direction, depth, and trust filters." }); return; }
      setTrail({ startNodeId: result.startNodeId, nodes: result.nodes.map((node, depth) => ({ node, depth })), claims: result.claims });
      setWorkspaceView("graph");
      const target = snapshot?.nodes.find((node) => node.id === targetNodeId)?.title ?? targetNodeId;
      const strategyLabel = strategy === "strongest" ? "Strongest" : "Shortest";
      setTrailLabel(`${strategyLabel} path to ${target} · ${Math.round(result.pathConfidence * 100)}% combined confidence`);
      setActiveTimelineId(null); setFocusedSuggestion(null);
    } catch (error) { setNotice({ variant: "error", text: errorMessage(error) }); }
  };

  const mutate = async (operation: () => Promise<unknown>, success: string) => {
    try { await operation(); events.emit("workspace:changed", { reason: success }); setNotice({ variant: "success", text: success }); await loadWorkspace(); }
    catch (error) { setNotice({ variant: "error", text: errorMessage(error) }); throw error; }
  };

  const createEasyEvent = async (input: CreateNodeInput): Promise<void> => {
    let newNodeId: string | null = null;
    await mutate(async () => { newNodeId = (await backend.createNode(input)).id; }, "Event saved.");
    // The new entry belongs to the canonical graph; do not silently change
    // membership in a currently selected nested timeline.
    setActiveTimelineId(null);
    setWorkspaceView("timeline");
    setSelectedNodeId(newNodeId);
  };

  const createEasyTimeline = async (input: CreateTimelineInput): Promise<void> => {
    let newTimelineId: string | null = null;
    await mutate(async () => { newTimelineId = (await backend.createTimeline(input)).id; }, "Timeline created.");
    setNativeTimelineView(null);
    setActiveTimelineId(newTimelineId);
    setWorkspaceView("timeline");
  };

  const mergeNodes = async (input: MergeNodesInput) => {
    if (!desktopAvailable) { setNotice({ variant: "warning", text: "Identity merging requires the desktop graph authority." }); return; }
    try {
      const report = await backend.mergeNodes(input);
      setSelectedNodeId(report.primaryNode.id);
      setFocusedSuggestion(null);
      setTrail(null);
      setTrailLabel(null);
      setActiveTimelineId(null);
      events.emit("workspace:changed", { reason: "Identity merge" });
      setNotice({ variant: "success", text: `Identity merge complete: ${report.claimsRemapped} claims remapped, ${report.claimsDropped} collapsed self-claims removed, ${report.timelinesUpdated} timelines updated, ${report.suggestionsRemapped} candidates remapped, ${report.suggestionsDropped} redundant candidates removed.` });
      await loadWorkspace();
      setSelectedNodeId(report.primaryNode.id);
    } catch (error) {
      setNotice({ variant: "error", text: errorMessage(error) });
      throw error;
    }
  };

  // Both explicit discovery and the optional post-import step use one
  // synchronous guard. A second click must not queue another native mutation.
  const runDiscoveryRequest = async (minScore: number, maxSuggestions: number): Promise<DiscoveryReport> => {
    if (!desktopAvailable) throw new Error("Connection discovery requires the desktop graph engine.");
    if (discoveryInFlight.current) throw new Error("Connection discovery is already running.");
    discoveryInFlight.current = true;
    setIsDiscovering(true);
    setLastDiscoveryReport(null);
    try {
      const report = await backend.discoverConnections({ minScore, maxSuggestions });
      setLastDiscoveryReport(report);
      return report;
    } finally {
      discoveryInFlight.current = false;
      setIsDiscovering(false);
    }
  };

  const discoverConnections = async (minScore: number, maxSuggestions: number) => {
    if (discoveryInFlight.current) return;
    try {
      const report = await runDiscoveryRequest(minScore, maxSuggestions);
      setNotice({ variant: "success", text: `Discovery added ${report.suggestionsAdded} reviewable candidates. See the last completed discovery report under Advanced.` });
      await loadWorkspace();
    } catch (error) { setNotice({ variant: "error", text: errorMessage(error) }); }
  };

  const importDataset = async () => {
    if (!desktopAvailable) { setNotice({ variant: "warning", text: "Import is available in the Tauri desktop host." }); return; }
    importTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    try {
      const platform = await getPlatform();
      const picked = await platform.files.pickTextFile({ filters: [{ name: "EPOCH dataset", extensions: ["epoch.json", "json"] }], maxBytes: 50_000_000 });
      if (!picked.ok) { setNotice({ variant: "error", text: picked.error.message }); return; }
      if (!picked.value) return;
      const dataset = normalizeEpochImport(JSON.parse(picked.value.text) as unknown, picked.value.name.replace(/\.json$/i, ""));
      const preview = await backend.previewImport(dataset);
      setPendingImport({ fileName: picked.value.name, dataset, preview });
    } catch (error) { setNotice({ variant: "error", text: `Import preview failed: ${errorMessage(error)}` }); }
  };

  const previewExample = async (id: ExampleId) => {
    if (!desktopAvailable || busyExample) return;
    importTrigger.current = examplesOpen ? moreMenuRef.current?.querySelector('summary') ?? null : document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusyExample(id);
    try {
      const raw = id === "zero-to-computing" ? computingExampleRaw : originsExampleRaw;
      const dataset = JSON.parse(raw) as EpochDataset;
      const preview = await backend.previewImport(dataset);
      setPendingImport({ fileName: dataset.title, dataset, preview });
      setExamplesOpen(false);
    } catch (error) {
      setNotice({ variant: "error", text: `Could not preview the example: ${errorMessage(error)}` });
    } finally {
      setBusyExample(null);
    }
  };

  const commitPendingImport = async (runDiscovery: boolean) => {
    if (!pendingImport) return;
    const report = await backend.commitImport(pendingImport.preview.reviewId);

    // Native import has committed: never leave the same review open or report
    // that the import failed because an optional follow-up operation failed.
    events.emit("import:completed", { added: report.nodesAdded, merged: report.nodesMerged });
    setPendingImport(null);
    setTrail(null);
    setTrailLabel(null);
    setActiveTimelineId(null);
    setWorkspaceView("timeline");
    setAdvancedOpen(false);
    setNotice({ variant: "success", text: `Import complete: ${report.nodesAdded} entries added, ${report.claimsAdded} connections, ${report.timelinesAdded} timelines. ${report.nodesMerged} corroborated identity matches merged.` });
    await loadWorkspace();

    if (runDiscovery) {
      try {
        const discovery = await runDiscoveryRequest(0.35, 500);
        setNotice({ variant: "success", text: `Import complete. Discovery added ${discovery.suggestionsAdded} suggestions for later review.` });
        await loadWorkspace();
      } catch (error) {
        setNotice({ variant: "warning", text: `Import completed, but optional connection discovery failed: ${errorMessage(error)}` });
      }
    }
  };

  const saveDataset = async (dataset: EpochDataset, suggestedName: string) => {
    const platform = await getPlatform();
    const saved = await platform.files.saveTextFile({ suggestedName, text: JSON.stringify(dataset, null, 2), filters: [{ name: "EPOCH dataset", extensions: ["epoch.json", "json"] }] });
    if (!saved.ok) throw new Error(saved.error.message); if (saved.value) setNotice({ variant: "success", text: `Exported EPOCH dataset to ${saved.value}.` });
  };

  const backupWorkspace = async () => {
    try {
      const path = await backend.backupWorkspace();
      if (path) setNotice({ variant: "success", text: `Workspace backup saved to ${path}.` });
    } catch (error) { setNotice({ variant: "error", text: errorMessage(error) }); }
  };
  const exportDataset = async () => { if (!desktopAvailable) { setNotice({ variant: "warning", text: "Export is available in the Tauri desktop host." }); return; } try { await saveDataset(await backend.exportDataset(), "epoch-export.epoch.json"); } catch (error) { setNotice({ variant: "error", text: errorMessage(error) }); } };
  const exportTimeline = async (timelineId: string) => { if (!desktopAvailable) return; try { const dataset = await backend.exportTimelineDataset(timelineId); await saveDataset(dataset, `${dataset.title || "timeline"}.epoch.json`); } catch (error) { setNotice({ variant: "error", text: errorMessage(error) }); } };
  const saveTrailAsTimeline = () => {
    if (!desktopAvailable) { setNotice({ variant: "warning", text: "Saving a trail requires the Tauri desktop host." }); return; }
    if (!trail || !snapshot) return;
    const start = snapshot.nodes.find((node) => node.id === trail.startNodeId)?.title ?? "Trail";
    setComposerConfig({ initialMode: "timeline", timelineSeed: { title: `${trailLabel ?? "Trail"} · ${start}`, description: `Saved from EPOCH ${trailLabel ?? "trail"}. The timeline stores the resolved node set so it can be nested, edited, and exported.`, nodeIds: trail.nodes.map((entry) => entry.node.id) } });
  };

  const deleteNode = async (nodeId: string) => { if (!desktopAvailable || !await confirmChange("Delete this node and all claims that depend on it?", "Delete entry")) return; try { await mutate(() => backend.deleteNode(nodeId), "Node deleted."); setSelectedNodeId(null); setTrail(null); setTrailLabel(null); } catch { /* mutate already surfaced the error notice */ } };
  const deleteClaim = async (claimId: string) => { if (!desktopAvailable || !await confirmChange("Delete this claim? Evidence attached to it will also be removed.", "Delete claim")) return; try { await mutate(() => backend.deleteClaim(claimId), "Claim deleted."); } catch { /* mutate already surfaced the error notice */ } };
  const deleteEvidence = async (claimId: string, evidenceId: string) => { if (!desktopAvailable || !await confirmChange("Remove this evidence item from the claim?", "Remove evidence")) return; try { await mutate(() => backend.deleteEvidence(claimId, evidenceId), "Evidence removed."); } catch { /* mutate already surfaced the error notice */ } };
  const deleteTimeline = async (timelineId: string) => { if (!desktopAvailable || !await confirmChange("Delete this timeline? Nodes and claims remain in the global EPOCH graph.", "Delete timeline")) return; try { await mutate(() => backend.deleteTimeline(timelineId), "Timeline deleted."); if (activeTimelineId === timelineId) setActiveTimelineId(null); } catch { /* mutate already surfaced the error notice */ } };
  const acceptSuggestion = async (suggestionId: string, relation: RelationKind, confidence: number) => { if (!desktopAvailable) return; try { await mutate(() => backend.acceptSuggestion(suggestionId, relation, confidence), "Connection accepted as a user-confirmed hypothesis."); setFocusedSuggestion(null); } catch { /* mutate already surfaced the error notice */ } };
  const dismissSuggestion = async (suggestionId: string) => { if (!desktopAvailable) return; try { await mutate(() => backend.dismissSuggestion(suggestionId), "Connection candidate dismissed."); setFocusedSuggestion(null); } catch { /* mutate already surfaced the error notice */ } };

  if (loading && !snapshot) return <LoadingState title="Opening EPOCH" description="Loading the local temporal graph…" />;
  if (!snapshot) return <EmptyState title="EPOCH could not open" description={startupError ? `Native workspace error: ${startupError}` : "No workspace is available."} action={<Button onClick={() => void loadWorkspace()}>Retry</Button>} />;

  const header = <div className="epoch-header">
    <div className="epoch-brand"><span className="epoch-brand__mark">E</span><div><strong>EPOCH</strong><small>Stories connected through time</small></div></div>
    <Toolbar ariaLabel="EPOCH workspace controls">
      <Input className="epoch-search" aria-label="Search EPOCH" placeholder="Search entries…" leading={<SearchIcon />} value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
      <Button size="sm" disabled={!desktopAvailable} leadingIcon={<AddIcon />} onClick={() => setComposerConfig({ initialMode: "node" })}>Add event</Button>
      <Button size="sm" variant="secondary" disabled={!desktopAvailable} leadingIcon={<ImportIcon />} onClick={() => void importDataset()}>Import JSON</Button>
      <Button data-epoch-tab="timeline" size="sm" variant={workspaceView === "timeline" ? "secondary" : "ghost"} onClick={() => { setWorkspaceView("timeline"); setAdvancedOpen(false); setTrail(null); setTrailLabel(null); }}>Timeline</Button>
      <Button data-epoch-tab="graph" size="sm" variant={workspaceView === "graph" ? "secondary" : "ghost"} onClick={() => setWorkspaceView("graph")}>Graph</Button>
      {workspaceView === "graph" ? <Button size="sm" variant="ghost" onClick={() => setAdvancedOpen((value) => !value)}>{advancedOpen ? "Hide tools" : "More tools"}</Button> : null}
      <details className="epoch-toolbar-more" ref={moreMenuRef}>
        <summary>More</summary>
        <div className="epoch-toolbar-more__items">
          <button type="button" disabled={!desktopAvailable} onClick={() => { moreMenuRef.current?.removeAttribute("open"); setExamplesOpen(true); }}>Explore examples</button>
          <button type="button" disabled={!desktopAvailable} onClick={() => { moreMenuRef.current?.removeAttribute("open"); void backupWorkspace(); }}>Back up workspace</button>
          <button type="button" disabled={!desktopAvailable || snapshot.nodes.length === 0} onClick={() => { moreMenuRef.current?.removeAttribute("open"); void exportDataset(); }}>Export JSON</button>
          <button type="button" disabled={!desktopAvailable} onClick={() => { moreMenuRef.current?.removeAttribute("open"); setComposerConfig({ initialMode: "timeline" }); }}>New timeline</button>
        </div>
      </details>
    </Toolbar>
    <div className="epoch-stats" aria-label="Workspace counts"><Badge>{countLabel(snapshot?.stats.nodeCount ?? 0, "entry", "entries")}</Badge><Badge>{countLabel(snapshot?.stats.timelineCount ?? 0, "timeline")}</Badge><Badge>{countLabel(snapshot?.stats.pendingSuggestionCount ?? 0, "suggestion")}</Badge></div>
  </div>;

  return <AppShell header={header} className="epoch-app-shell" data-epoch-host={desktopAvailable ? "native" : "browser-preview"} data-epoch-view={workspaceView}>
    {notice ? <Alert className="epoch-notice" variant={notice.variant} actions={<Button size="sm" variant="ghost" onClick={() => setNotice(null)}>Dismiss</Button>}>{notice.text}</Alert> : null}
    {trail ? <Panel className="epoch-trail-banner" padding="sm" title={trailLabel ?? "Trail mode"} description={`${countLabel(trail.nodes.length, "node")} · ${countLabel(trail.claims.length, "claim")}`} actions={<>{desktopAvailable ? <Button size="sm" variant="secondary" onClick={saveTrailAsTimeline}>Save as timeline</Button> : null}<Button size="sm" variant="ghost" onClick={() => { setTrail(null); setTrailLabel(null); }}>Return</Button></>}><span>Starts at <strong>{snapshot.nodes.find((node) => node.id === trail.startNodeId)?.title ?? trail.startNodeId}</strong>. {desktopAvailable ? "Saved trails become ordinary timelines that can be nested or exported." : "Browser preview is read-only."}</span></Panel> : activeTimeline && timelineView ? <Panel className="epoch-trail-banner" padding="sm" title={activeTimeline.title} description={`${countLabel(timelineView.nodes.length, "resolved node")} · ${countLabel(timelineView.timelines.length, "participating timeline")} · ${countLabel(timelineView.claims.length, "internal claim")}`} actions={desktopAvailable ? <Button size="sm" variant="secondary" leadingIcon={<ExportIcon />} onClick={() => void exportTimeline(activeTimeline.id)}>Export timeline</Button> : undefined}><span>{activeTimeline.description || "This timeline resolves direct nodes, nested timelines, and dynamic tag membership into one connected view."}</span></Panel> : null}
    {desktopAvailable && snapshot.nodes.length === 0 && !advancedOpen && workspaceView === "timeline"
      ? <Welcome desktopAvailable={desktopAvailable} busyExample={busyExample} onAddEvent={() => setComposerConfig({ initialMode: "node" })} onImport={() => void importDataset()} onExample={(id) => void previewExample(id)} onAdvanced={() => { setWorkspaceView("graph"); setAdvancedOpen(true); }} />
      : <WorkspaceLayout className="epoch-workspace" left={<TimelineRail snapshot={snapshot} activeTimelineId={activeTimelineId} query={query} editable={desktopAvailable} onSelectTimeline={selectTimeline} onSelectNode={selectNode} onSelectSuggestion={(suggestion) => { setFocusedSuggestion(suggestion); setSelectedNodeId(suggestion.subjectId); }} onEditTimeline={(id) => setEditTarget({ kind: "timeline", id })} onDeleteTimeline={(id) => void deleteTimeline(id)} showConnections={advancedOpen} />} right={<Inspector snapshot={snapshot} timelineView={timelineView} node={selectedNode} focusedSuggestion={focusedSuggestion} editable={desktopAvailable} advanced={advancedOpen} onTrail={(id, direction) => void runTrail(id, direction)} onEditNode={(id) => setEditTarget({ kind: "node", id })} onDeleteNode={(id) => void deleteNode(id)} onMergeNodes={mergeNodes} onEditClaim={(id) => setEditTarget({ kind: "claim", id })} onDeleteClaim={(id) => void deleteClaim(id)} onCreateEvidence={(claimId: string, input: CreateEvidenceInput) => mutate(() => backend.createEvidence(claimId, input), "Evidence added.").then(() => undefined)} onUpdateEvidence={(claimId: string, evidenceId: string, input: UpdateEvidenceInput) => mutate(() => backend.updateEvidence(claimId, evidenceId, input), "Evidence updated.").then(() => undefined)} onDeleteEvidence={(claimId, evidenceId) => void deleteEvidence(claimId, evidenceId)} onAcceptSuggestion={(id, relation, confidence) => void acceptSuggestion(id, relation, confidence)} onDismissSuggestion={(id) => void dismissSuggestion(id)} />}>
      <div className="epoch-center-stack">
        {workspaceView === "timeline" ? <Chronology nodes={timelineView ? timelineView.nodes : snapshot.nodes} claims={timelineView ? timelineView.claims : snapshot.claims} title={activeTimeline?.title ?? "All entries"} query={query} selectedNodeId={selectedNodeId} onSelectNode={selectNode} onAddEvent={() => setComposerConfig({ initialMode: "node" })} onNewTimeline={() => setComposerConfig({ initialMode: "timeline" })} /> : <>
          {advancedOpen ? <div className="epoch-advanced-controls"><TrailControls snapshot={snapshot} selectedNodeId={selectedNodeId} settings={trailSettings} canDiscover={desktopAvailable} isDiscovering={isDiscovering} lastDiscoveryReport={lastDiscoveryReport} onSettingsChange={setTrailSettings} onTrail={(direction) => selectedNodeId ? void runTrail(selectedNodeId, direction) : setNotice({ variant: "warning", text: "Select a starting entry first." })} onPath={(targetId, direction, strategy) => void findPath(targetId, direction, strategy)} onDiscover={(score, limit) => void discoverConnections(score, limit)} onOpenTimeline={(timelineId) => selectTimeline(timelineId)} onCreateDerivedTimeline={(seed) => desktopAvailable ? setComposerConfig({ initialMode: "timeline", timelineSeed: seed }) : setNotice({ variant: "warning", text: "Creating derived timelines requires the Tauri desktop host." })} /></div> : <div className="epoch-graph-intro"><strong>Connections across time</strong><span>Select an entry to inspect the graph. Advanced tools include path finding, timeline comparison, discovery, and claim filters.</span><button type="button" disabled={!desktopAvailable || snapshot.nodes.length < 2} onClick={() => setComposerConfig({ initialMode: "claim" })}>Connect two entries</button>
            <button type="button" onClick={() => setAdvancedOpen(true)}>More graph tools</button></div>}
          <TrailCanvas snapshot={snapshot} trail={trail} timelineView={timelineView} selectedNodeId={selectedNodeId} onSelectNode={selectNode} />
        </>}
      </div>
    </WorkspaceLayout>
    }
    <div className="epoch-footer-bar"><span>{desktopAvailable ? "Local SQLite workspace" : "Browser demonstration · read-only"}</span><span>{advancedOpen ? "One graph · many timelines · provenance and confidence stay inspectable." : "Your data stays local. Export to JSON whenever you like."}</span>{desktopAvailable && advancedOpen && snapshot.nodes.length > 0 ? <details className="epoch-footer-actions"><summary>Workspace actions</summary><Button variant="danger" size="sm" leadingIcon={<DeleteIcon />} onClick={async () => { if (await confirmChange("Erase the entire local EPOCH dataset? This cannot be undone.", "Erase all data")) void mutate(() => backend.eraseAll(), "Local EPOCH data erased.").then(() => { setTrail(null); setTrailLabel(null); setSelectedNodeId(null); setActiveTimelineId(null); }).catch(() => undefined); }}>Erase all data</Button></details> : null}</div>
    {desktopAvailable && examplesOpen ? <EpochDialog className="epoch-composer" label="Example timelines" onCancel={() => setExamplesOpen(false)}>
      <Panel title="Explore examples" description="Illustrative EPOCH data. Preview first; import only with your confirmation." actions={<Button size="sm" variant="ghost" onClick={() => setExamplesOpen(false)}>Close</Button>}>
        <div className="epoch-sample-grid">{examples.map((example) => <div className="epoch-sample-card" key={example.id}>
          <h3>{example.title}</h3><p>{example.description}</p><small>{example.detail}</small>
          <Button size="sm" variant="secondary" disabled={busyExample !== null} loading={busyExample === example.id} onClick={() => void previewExample(example.id)}>Preview example</Button>
        </div>)}</div>
      </Panel>
    </EpochDialog> : null}
    {desktopAvailable && composerConfig ? <Composer key={JSON.stringify(composerConfig)} snapshot={snapshot} selectedNodeId={selectedNodeId} initialMode={composerConfig.initialMode} timelineSeed={composerConfig.timelineSeed} onClose={() => setComposerConfig(null)} onCreateNode={createEasyEvent} onCreateClaim={(input: CreateClaimInput) => mutate(() => backend.createClaim(input), "Claim created.").then(() => undefined)} onCreateTimeline={createEasyTimeline} /> : null}
    {desktopAvailable && editTarget ? <Editor key={`${editTarget.kind}:${editTarget.id}`} snapshot={snapshot} target={editTarget} onClose={() => setEditTarget(null)} onUpdateNode={(id: string, input: UpdateNodeInput) => mutate(() => backend.updateNode(id, input), "Node updated.").then(() => undefined)} onUpdateClaim={(id: string, input: UpdateClaimInput) => mutate(() => backend.updateClaim(id, input), "Claim updated.").then(() => undefined)} onUpdateTimeline={(id: string, input: UpdateTimelineInput) => mutate(() => backend.updateTimeline(id, input), "Timeline updated.").then(() => undefined)} /> : null}
    {confirmation ? <EpochDialog className="epoch-import-dialog" label="Confirm change" onCancel={() => finishConfirmation(false)}>
      <Panel title={confirmation.label} padding="sm">
        <p>{confirmation.message}</p>
        <div className="epoch-confirm-actions">
          <Button variant="secondary" onClick={() => finishConfirmation(false)}>Cancel</Button>
          <Button variant="danger" onClick={() => finishConfirmation(true)}>{confirmation.label}</Button>
        </div>
      </Panel>
    </EpochDialog> : null}
    {desktopAvailable && pendingImport ? <ImportReview snapshot={snapshot} fileName={pendingImport.fileName} dataset={pendingImport.dataset} preview={pendingImport.preview} onCancel={() => {
      const reviewId = pendingImport.preview.reviewId;
      setPendingImport(null);
      requestAnimationFrame(() => importTrigger.current?.focus());
      void backend.discardImport(reviewId).catch((error: unknown) => setNotice({ variant: "error", text: errorMessage(error) }));
    }} onCommit={commitPendingImport} /> : null}
  </AppShell>;
}
