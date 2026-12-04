import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { registerPwaServiceWorker } from "./lib/mobileBridge";

// Auto-reload once if a background deploy rotated lazy chunk hashes
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  try {
    if (!sessionStorage.getItem("dingzi-chunk-reload")) {
      sessionStorage.setItem("dingzi-chunk-reload", "1");
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

try {
  sessionStorage.removeItem("dingzi-chunk-reload");
} catch {}

void registerPwaServiceWorker();

createRoot(document.getElementById("root")!).render(<App />);
