import { createContext, useContext, type ReactNode } from "react";
import type { AppEdges } from "../core";

const EdgesContext = createContext<AppEdges | null>(null);

export interface EdgesProviderProps {
  readonly edges: AppEdges;
  readonly children: ReactNode;
}

export function EdgesProvider({ edges, children }: EdgesProviderProps) {
  return <EdgesContext.Provider value={edges}>{children}</EdgesContext.Provider>;
}

export function useEdges(): AppEdges {
  const edges = useContext(EdgesContext);
  if (edges === null) {
    throw new Error("useEdges must be used within an EdgesProvider.");
  }
  return edges;
}
