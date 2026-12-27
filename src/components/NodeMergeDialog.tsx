import { EpochDialog } from "./EpochDialog";
import { useMemo, useState } from "react";
import { CloseIcon } from "@nobodyworld/ui-icons";
import { Alert, Button, Panel, Select, Stack } from "@nobodyworld/ui-react";
import type { MergeNodesInput, WorkspaceSnapshot } from "../domain";

interface Props {
  snapshot: WorkspaceSnapshot;
  initialNodeId: string;
  onClose: () => void;
  onMerge: (input: MergeNodesInput) => Promise<void>;
}

export function NodeMergeDialog({ snapshot, initialNodeId, onClose, onMerge }: Props) {
  const [primaryNodeId, setPrimaryNodeId] = useState(initialNodeId);
  const [duplicateNodeId, setDuplicateNodeId] = useState("");
  const [busy, setBusy] = useState(false);
  const options = useMemo(() => snapshot.nodes.map((node) => ({ value: node.id, label: `${node.title} · ${node.kind}${node.yearStart === null ? "" : ` · ${node.yearStart}`}` })), [snapshot.nodes]);
  const primary = snapshot.nodes.find((node) => node.id === primaryNodeId);
  const duplicate = snapshot.nodes.find((node) => node.id === duplicateNodeId);
  const affectedClaims = duplicate ? snapshot.claims.filter((claim) => claim.subjectId === duplicate.id || claim.objectId === duplicate.id).length : 0;
  const affectedTimelines = duplicate ? snapshot.timelines.filter((timeline) => timeline.nodeIds.includes(duplicate.id)).length : 0;

  const submit = async () => {
    if (!primaryNodeId || !duplicateNodeId || primaryNodeId === duplicateNodeId) return;
    setBusy(true);
    try {
      await onMerge({ primaryNodeId, duplicateNodeId });
      onClose();
    } catch {
      // App controller owns visible error reporting.
    } finally {
      setBusy(false);
    }
  };

  return <EpochDialog className="epoch-composer" onCancel={onClose} label="Merge duplicate nodes">
    <Panel title="Merge duplicate nodes" description="Use only when two nodes represent the same real entity/concept. This is not the same as connecting related nodes." padding="sm" actions={<Button size="sm" variant="ghost" leadingIcon={<CloseIcon />} onClick={onClose}>Close</Button>}>
      <Stack gap={3}>
        <Alert variant="warning" title="Primary node wins conflicts">The primary node keeps its ID, title, kind, and conflicting values. Missing fields, aliases, tags, and stronger temporal certainty may be filled from the duplicate. The duplicate snapshot is retained in merge-history metadata.</Alert>
        <Select label="Keep primary node" value={primaryNodeId} options={options.filter((entry) => entry.value !== duplicateNodeId)} onChange={(event) => setPrimaryNodeId(event.currentTarget.value)} />
        <Select label="Merge duplicate into primary" placeholder="Choose duplicate node" value={duplicateNodeId} options={options.filter((entry) => entry.value !== primaryNodeId)} onChange={(event) => setDuplicateNodeId(event.currentTarget.value)} />
        {primary && duplicate ? <div className="epoch-merge-summary">
          <strong>{duplicate.title}</strong><span>will be folded into</span><strong>{primary.title}</strong>
          <small>{affectedClaims} touching claims · {affectedTimelines} direct timeline memberships will be reconciled.</small>
        </div> : null}
        <Button variant="danger" loading={busy} disabled={!primaryNodeId || !duplicateNodeId || primaryNodeId === duplicateNodeId} onClick={() => void submit()}>Confirm identity merge</Button>
      </Stack>
    </Panel>
  </EpochDialog>;
}
