import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PreviewApp } from "./PreviewApp";
import "./preview.css";

const root = document.getElementById("root");
if (!root) throw new Error("缺少预览根节点");

createRoot(root).render(
  <StrictMode>
    <PreviewApp />
  </StrictMode>
);
