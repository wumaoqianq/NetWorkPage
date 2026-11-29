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

import { THEME_IDS } from "./useTheme.js";

try {
  const savedTheme = localStorage.getItem("workspace-visual-theme-v1");
  document.documentElement.dataset.theme = THEME_IDS.includes(savedTheme) ? savedTheme : "light";
} catch {
  document.documentElement.dataset.theme = "light";
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
