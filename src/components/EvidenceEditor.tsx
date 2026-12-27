import { EpochDialog } from "./EpochDialog";
import { useState } from "react";
import { CloseIcon, SaveIcon } from "@nobodyworld/ui-icons";
import { Button, Inline, Input, Panel, Select, Stack, Textarea } from "@nobodyworld/ui-react";
import { evidenceKinds, type CreateEvidenceInput, type Evidence, type UpdateEvidenceInput } from "../domain";

interface Props {
  evidence?: Evidence | undefined;
  onClose: () => void;
  onSave: (input: CreateEvidenceInput | UpdateEvidenceInput) => Promise<void>;
}

function metadataLabel(evidence: Evidence | undefined): string | null {
  if (!evidence) return null;
  const source = typeof evidence.metadata["sourceDataset"] === "string" ? evidence.metadata["sourceDataset"] : null;
  const transport = evidence.metadata["transport"] === "epoch_import" ? "Imported" : null;
  if (transport && source) return `${transport} from ${source}`;
  return transport;
}

export function EvidenceEditor({ evidence, onClose, onSave }: Props) {
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<CreateEvidenceInput["kind"]>(evidence?.kind ?? "citation");
  const [label, setLabel] = useState(evidence?.label ?? "");
  const [url, setUrl] = useState(evidence?.url ?? "");
  const [citation, setCitation] = useState(evidence?.citation ?? "");
  const [quote, setQuote] = useState(evidence?.quote ?? "");
  const [sourceDate, setSourceDate] = useState(evidence?.sourceDate ?? "");
  const [confidence, setConfidence] = useState((evidence?.confidence ?? 0.8).toString());
  const origin = metadataLabel(evidence);

  const submit = async () => {
    setBusy(true);
    try {
      await onSave({
        kind,
        label: label.trim(),
        url: url.trim() || null,
        citation: citation.trim() || null,
        quote: quote.trim() || null,
        sourceDate: sourceDate.trim() || null,
        confidence: Math.max(0, Math.min(1, Number(confidence) || 0)),
      });
      onClose();
    } catch {
      // App controller owns the visible error notice; preserve draft state.
    } finally {
      setBusy(false);
    }
  };

  return <EpochDialog className="epoch-composer" onCancel={onClose} label={evidence ? "Edit evidence" : "Add evidence"}>
    <Panel title={evidence ? "Edit evidence" : "Add evidence"} description="Evidence supports or challenges a claim; it does not automatically establish that claim as true." padding="sm" actions={<Button variant="ghost" size="sm" leadingIcon={<CloseIcon />} onClick={onClose}>Close</Button>}>
      <Stack gap={3}>
        {origin ? <p className="epoch-muted">Transport metadata: {origin}. Editing preserves that import history.</p> : null}
        <Select label="Evidence kind" value={kind} options={evidenceKinds.map((value) => ({ value, label: value }))} onChange={(event) => setKind(event.currentTarget.value as CreateEvidenceInput["kind"])} />
        <Input label="Label" required value={label} onChange={(event) => setLabel(event.currentTarget.value)} />
        <Input label="URL" placeholder="https://… or file://…" value={url} onChange={(event) => setUrl(event.currentTarget.value)} />
        <Textarea label="Citation" value={citation} onChange={(event) => setCitation(event.currentTarget.value)} />
        <Textarea label="Quote / excerpt" value={quote} onChange={(event) => setQuote(event.currentTarget.value)} />
        <Inline gap={2}>
          <Input label="Source date" placeholder="YYYY-MM-DD or source-specific text" value={sourceDate} onChange={(event) => setSourceDate(event.currentTarget.value)} />
          <Input label="Evidence confidence" type="number" min="0" max="1" step="0.05" value={confidence} onChange={(event) => setConfidence(event.currentTarget.value)} />
        </Inline>
        <Button loading={busy} disabled={!label.trim()} leadingIcon={<SaveIcon />} onClick={() => void submit()}>{evidence ? "Save evidence" : "Add evidence"}</Button>
      </Stack>
    </Panel>
  </EpochDialog>;
}
