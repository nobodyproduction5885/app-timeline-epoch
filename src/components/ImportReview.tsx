import { EpochDialog } from "./EpochDialog";
import { useRef, useState } from "react";
import { CloseIcon, ImportIcon } from "@nobodyworld/ui-icons";
import { Alert, Badge, Button, Checkbox, Inline, Panel, Stack } from "@nobodyworld/ui-react";
import type { EpochDataset, ImportPreview, WorkspaceSnapshot } from "../domain";

interface Props {
  snapshot: WorkspaceSnapshot;
  fileName: string;
  dataset: EpochDataset;
  preview: ImportPreview;
  onCancel: () => void;
  onCommit: (runDiscovery: boolean) => Promise<void>;
}

export function ImportReview({ snapshot, fileName, dataset, preview, onCancel, onCommit }: Props) {
  const [runDiscovery, setRunDiscovery] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const importInFlight = useRef(false);
  const [commitError, setCommitError] = useState("");
  const existingById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const incomingById = new Map(dataset.nodes.map((node) => [node.id, node]));
  const blocked = preview.conflicts.length > 0;
  const handleCommit = async () => {
    if (blocked || importInFlight.current) return;
    setCommitError("");
    importInFlight.current = true;
    setIsImporting(true);
    try { await onCommit(runDiscovery); }
    catch (error) { setCommitError(error instanceof Error ? error.message : String(error)); }
    finally {
      importInFlight.current = false;
      setIsImporting(false);
    }
  };
  const handleCancel = () => {
    if (!importInFlight.current) onCancel();
  };

  return <EpochDialog className="epoch-import-dialog" label="Review EPOCH import" busy={isImporting} onCancel={handleCancel}>
    <Panel className="epoch-import-review" title="Review before importing" description={fileName} padding="sm" actions={<Button size="sm" variant="ghost" leadingIcon={<CloseIcon />} disabled={isImporting} onClick={handleCancel}>Cancel</Button>}>
      <Stack gap={4}>
        <p className="epoch-import-explainer">This will add content to your local EPOCH workspace. You can review the numbers below; nothing changes unless you choose <strong>Import into EPOCH</strong>.</p>
        <div className="epoch-import-summary">
          <div><strong>{preview.incomingNodes}</strong><span>entries</span></div>
          <div><strong>{preview.incomingClaims}</strong><span>connections</span></div>
          <div><strong>{preview.incomingTimelines}</strong><span>timelines</span></div>
          <div><strong>{preview.exactMatches.length}</strong><span>identity matches</span></div>
          <div><strong>{preview.candidateConnections.length}</strong><span>suggestions</span></div>
        </div>
        {blocked ? <Alert variant="error" title={`${preview.conflicts.length} import conflicts`}>Nothing was imported. Correct the source file before continuing.<div className="epoch-import-conflicts">{preview.conflicts.slice(0, 50).map((conflict) => <div key={conflict}>{conflict}</div>)}</div></Alert>
          : <Alert variant="success">Valid EPOCH data. You can add it to this workspace after reviewing any matches below.</Alert>}
        {preview.exactMatches.length || preview.candidateConnections.length ? <details className="epoch-create-details" open>
          <summary>Review identity matches and suggested connections</summary>
          <Stack gap={3}>
            {preview.exactMatches.length ? <Panel title={`Identity matches · ${preview.exactMatches.length}`} description="Matched entities may merge only with corroborating identifiers or context; identical names alone are insufficient." padding="sm">
              <div className="epoch-import-list">{preview.exactMatches.slice(0, 50).map((match) => <div key={`${match.incomingId}:${match.existingId}`} className="epoch-import-row"><div><strong>{match.incomingTitle}</strong><span>from file</span></div><span>→ merge →</span><div><strong>{match.existingTitle}</strong><span>in workspace</span></div><Badge>{match.reason}</Badge></div>)}</div>
            </Panel> : null}
            {preview.candidateConnections.length ? <Panel title={`Reviewable suggestions · ${preview.candidateConnections.length}`} description="Suggested connections are not promoted to claims without your later approval." padding="sm">
              <div className="epoch-import-list">{preview.candidateConnections.slice(0, 50).map((candidate) => <div key={candidate.id} className="epoch-import-row epoch-import-row--candidate"><div><strong>{incomingById.get(candidate.subjectId)?.title ?? candidate.subjectId}</strong><span>from file</span></div><span>↔</span><div><strong>{existingById.get(candidate.objectId)?.title ?? candidate.objectId}</strong><span>in workspace</span></div><Badge variant="warning">{Math.round(candidate.score * 100)}%</Badge><small>{candidate.reason}</small></div>)}</div>
            </Panel> : null}
          </Stack>
        </details> : null}
        {!blocked && dataset.nodes.length >= 2 ? <details className="epoch-create-details"><summary>Optional: discover more possible connections</summary>
          <Checkbox checked={runDiscovery} onCheckedChange={setRunDiscovery} label="Look for additional reviewable suggestions after import" description="Discovery makes pending suggestions only; it never writes causal or other semantic claims automatically. Large imports may take longer." />
        </details> : null}
        {commitError ? <p role="alert">{commitError}</p> : null}
        {isImporting ? <p role="status">Import is in progress. Wait for EPOCH to confirm the result.</p> : null}
        <Inline gap={2}><Button disabled={blocked || isImporting} loading={isImporting} leadingIcon={<ImportIcon />} onClick={() => void handleCommit()}>{blocked ? "Import unavailable" : "Import into EPOCH"}</Button><Button variant="ghost" disabled={isImporting} onClick={handleCancel}>Keep workspace unchanged</Button></Inline>
      </Stack>
    </Panel>
  </EpochDialog>;
}
