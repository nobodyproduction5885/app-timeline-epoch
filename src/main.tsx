import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@nobodyworld/ui-react/styles.css";
import "./styles.css";
import "./features.css";
import "./compare.css";
import "./trail-reader.css";
import "./diagnostics.css";
import { ErrorBoundary } from "@nobodyworld/ui-react";
import { App } from "./App";
import { logger } from "./lib/runtime";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary onError={(error) => logger.error("Unhandled React error", error)}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
