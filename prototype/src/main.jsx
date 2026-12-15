import React from "react";
import { createRoot } from "react-dom/client";
import { Root } from "./Root.jsx";
import "./styles.css";
import "./overlays.css";
import "./settings.css";
import "./operations.css";
import "./cards.css";
import "./workspace-polish.css";
import "./theme-system.css";
import "./stitch-studio.css";
import "./plans.css";

import { applyDocumentTheme } from "./useTheme.js";

try {
  const hint = localStorage.getItem("workspace-visual-theme-v1:last");
  applyDocumentTheme(hint || "light");
} catch {
  applyDocumentTheme("light");
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
