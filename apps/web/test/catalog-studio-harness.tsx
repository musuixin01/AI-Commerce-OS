import React from "react";
import { createRoot } from "react-dom/client";
import CatalogStudio from "../src/CatalogStudio";
import "../src/styles.css";
import "../src/employee.css";
import "../src/midnight.css";

// Test-only harness: no login, business data or live model calls.
// All API results are intentionally intercepted in the UI smoke spec.
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CatalogStudio onSaved={async () => {}} />
  </React.StrictMode>,
);
