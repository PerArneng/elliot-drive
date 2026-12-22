import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { AppEdges } from "./core";
import { WebAudioEngineSound } from "./edges/audio";
import { BrowserFrameScheduler, SystemClock } from "./edges/clock";
import { CombinedInputSource } from "./edges/input/index";
import { ThreeWorldRenderer } from "./edges/renderer/three-renderer";
import { createSimulationEngine } from "./edges/simulation";
import { App } from "./ui/App";
import { EdgesProvider } from "./ui/EdgesContext";

async function bootstrap(): Promise<void> {
  const rootElement = document.getElementById("root");
  if (rootElement === null) {
    throw new Error("Missing #root element.");
  }

  const engine = await createSimulationEngine("/elliot_wasm.wasm");
  const input = new CombinedInputSource();
  const renderer = new ThreeWorldRenderer();
  const clock = new SystemClock();
  const scheduler = new BrowserFrameScheduler();
  const audio = new WebAudioEngineSound();

  const edges: AppEdges = {
    engine,
    input,
    renderer,
    clock,
    scheduler,
    audio,
  };

  window.addEventListener(
    "beforeunload",
    () => {
      audio.dispose();
      input.dispose();
      engine.dispose?.();
    },
    { once: true },
  );

  createRoot(rootElement).render(
    <StrictMode>
      <EdgesProvider edges={edges}>
        <App />
      </EdgesProvider>
    </StrictMode>,
  );
}

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

void bootstrap();
