import type { WorldRenderer } from "../core";

export class StubWorldRenderer implements WorldRenderer {
  mount(): void {
    // Renderer implementation lands in spec 004.
  }

  setWorld(): void {
    // Renderer implementation lands in spec 004.
  }

  render(): void {
    // Renderer implementation lands in spec 004.
  }

  resize(): void {
    // Renderer implementation lands in spec 004.
  }

  dispose(): void {
    // Nothing to release in the bootstrap stub.
  }
}
