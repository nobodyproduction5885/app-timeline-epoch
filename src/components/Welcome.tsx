import { AddIcon, ImportIcon } from "@nobodyworld/ui-icons";
import { Button } from "@nobodyworld/ui-react";

export type ExampleId = "zero-to-computing" | "competing-origins";

interface Props {
  desktopAvailable: boolean;
  busyExample: ExampleId | null;
  onAddEvent: () => void;
  onImport: () => void;
  onExample: (id: ExampleId) => void;
  onAdvanced: () => void;
}

export const examples: { id: ExampleId; title: string; description: string; detail: string }[] = [
  {
    id: "zero-to-computing",
    title: "From zero to computing",
    description: "An approachable trail through mathematical ideas, logic, and digital technology.",
    detail: "7 entries · 6 relationships · 4 nested timelines",
  },
  {
    id: "competing-origins",
    title: "The many histories of zero",
    description: "Compare independent developments, transmission, and competing historical claims.",
    detail: "8 entries · 9 relationships · 5 evidence items",
  },
];

export function Welcome({ desktopAvailable, busyExample, onAddEvent, onImport, onExample, onAdvanced }: Props) {
  return <main className="epoch-welcome" aria-label="Get started with EPOCH">
    <div className="epoch-welcome__intro">
      <span className="epoch-eyebrow">YOUR HISTORY, CONNECTED</span>
      <h1>Start with a story. Explore how it connects.</h1>
      <p>Add an event, open an example, or import a saved timeline. EPOCH organizes it into a connected, local-first history without requiring you to build the graph by hand.</p>
      <div className="epoch-welcome__actions">
        <Button leadingIcon={<AddIcon />} disabled={!desktopAvailable} onClick={onAddEvent}>Add an event</Button>
        <Button variant="secondary" leadingIcon={<ImportIcon />} disabled={!desktopAvailable} onClick={onImport}>Import JSON timeline</Button>
      </div>
      <p className="epoch-welcome__privacy">Your workspace stays on this computer. Examples open in an import review first; nothing is added without your confirmation.</p>
    </div>
    <section className="epoch-welcome__samples" aria-label="Explore example timelines">
      <div className="epoch-welcome__samples-heading"><div><span className="epoch-eyebrow">EXPLORE FIRST</span><h2>Try a ready-made timeline</h2></div><span>Illustrative data · not historical authority</span></div>
      <div className="epoch-sample-grid">
        {examples.map((example) => <div key={example.id} className="epoch-sample-card">
          <span className="epoch-sample-card__mark" aria-hidden="true">{example.id === "zero-to-computing" ? "01" : "02"}</span>
          <h3>{example.title}</h3>
          <p>{example.description}</p>
          <small>{example.detail}</small>
          <Button size="sm" variant="secondary" disabled={!desktopAvailable || busyExample !== null} loading={busyExample === example.id} onClick={() => onExample(example.id)}>Preview example</Button>
        </div>)}
      </div>
      <details className="epoch-json-help"><summary>How do I import a simple list of events?</summary><p>Save a JSON file with a title and an events array. No graph knowledge required:</p><pre>{`{
  "title": "My milestones",
  "events": [
    { "title": "Started", "year": 2024 },
    { "title": "First release", "year": 2026 }
  ]
}`}</pre><p>You can also import full EPOCH exports. Every import is reviewed before it changes your workspace.</p></details>
      <button className="epoch-link-action" type="button" onClick={onAdvanced}>Explore advanced graph tools <span aria-hidden="true">↗</span></button>
    </section>
  </main>;
}
