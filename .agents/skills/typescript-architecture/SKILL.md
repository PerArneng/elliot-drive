---
name: typescript-architecture
description: Interface-fronted, constructor-injected TypeScript and React architecture inspired by rust-architecture — interfaces in front of every module with an edge behind it, IO confined to thin edge modules, pure core modules that cannot import React / fetch / browser globals, one composition root, ESLint restrictions enforcing the IO rule, and happy plus bad-case unit tests per pure module that run in memory. Use when structuring, refactoring, or reviewing TypeScript/React code toward testable, IO-free modules, or when adding a feature to a TypeScript frontend that follows it.
---

# Interface-fronted TypeScript & React architecture

This skill is **reference information**, not a script. It describes one consistent way to structure
a TypeScript + React application, mirroring the `rust-architecture` skill. Load it, then decide
what to do with it: scaffold, refactor toward it, or review against it.

The goal it optimises for is **testability without IO**: every piece of domain logic, state
transition, formatting, and validation runs under `vitest` in memory with no clock, no `fetch`,
no `EventSource`, no `localStorage`, no `window`, and no backend server, because the few places
that touch the outside world sit behind interfaces and are injected in.

---

## 1. Principles

1. **An interface in front of every module with an edge behind it.** Consumers depend on the
   TypeScript `interface` (e.g. `Clock`, `ApiClient`, `EventStream`). Pure modules with no edge
   behind them need no interface: their exported functions and types are the interface.
2. **Modules are free from IO.** Only designated *edge* modules touch the outside world (`fetch`,
   `EventSource`, `WebSocket`, `Date.now`, `localStorage`, `window`, `import.meta.env`). Everything
   else takes values in and returns values out.
3. **Everything is constructor- or parameter-injected.** No module constructs its own collaborators
   or reads a global. No module-level mutable singletons (`let cache = ...`), no `import.meta.env`
   or `window.*` reads in library/core/UI code. Constant lookup tables (`as const`) are fine: they
   are data, not state.
4. **The type system and the linter do the checking.** `tsc --noEmit` with `strict: true` and
   `noUncheckedIndexedAccess: true`, plus ESLint `no-restricted-globals`, `no-restricted-syntax`,
   and `no-restricted-imports` rules that turn the IO and layer-boundary rules into build-time lint
   errors.
5. **Testing is a design goal.** Pure modules get unit tests (happy path *and* bad cases); state
   stores and interactive UI flows run in memory against fakes.
6. **React components are thin.** Components render plain readonly props and invoke callbacks.
   Hooks bind UI state to injected edges via one `EdgesProvider` context. No business rules,
   wire decoding, or `fetch` calls inside JSX components.
7. **Interfaces and implementations are separated by folder boundaries.** Dependency direction goes
   strictly one way, enforced by ESLint: `core/` cannot import `edges/`, `ui/`, or `react`; `ui/`
   cannot import `edges/` directly.
8. **One concept per module file.** The file name says what is in it (`clock.ts`, `queue-state.ts`,
   `approval.ts`). An interface with its small data types, or a policy module with its private
   helpers, belong together. A file that mixes business logic, `fetch` calls, and JSX gets split.

---

## 2. Layout

```text
web/
  package.json
  tsconfig.json              # strict: true, noUncheckedIndexedAccess: true
  eslint.config.js           # disallowed IO globals/APIs + layer import boundaries
  src/
    types/                   # pure: shared readonly domain types and constants (no deps)
    core/                    # pure: edge interfaces, wire decoders, state reducers, policies
      index.ts               # re-exports = the public import surface of core
      <edge>.ts              # one interface + its data types (clock.ts, api.ts, events.ts)
      <policy>.ts            # pure functions on plain data
      <policy>.test.ts       # unit tests (happy path + bad cases)
    edges/                   # thin IO implementations (FetchApiClient, SystemClock, SseEventStream)
    ui/                      # thin responsive React components + hooks (reads EdgesContext only)
      EdgesContext.tsx       # React context holding AppEdges
      components/            # pure presentational components (props in, callbacks out)
      pages/                 # route/view layouts composing components + hooks
    main.tsx                 # single composition root: reads config, constructs edges, mounts App
```

**Dependency direction, strictly one way:**

```text
main.tsx (composition root) -> ui/ -> core/ -> types/
                            -> edges/ -> core/ -> types/
```

`types/` and `core/` never import from `edges/`, `ui/`, or `react`. `ui/` never imports from
`edges/` (it receives `AppEdges` through `EdgesContext`, wired only in `main.tsx`).

---

## 3. Naming

- Interfaces are the **plain noun**: `ApiClient`, `Clock`, `EventStream`, `Storage`. No `I` prefix,
  no `Interface` suffix.
- Implementations carry a **qualifying prefix**: `FetchApiClient`, `SystemClock`, `SseEventStream`,
  and in tests `ScriptedApiClient`, `ManualClock`, `FakeEventStream`.
- `core/index.ts` re-exports its public names; callers import from `../core` rather than deep
  internal paths.

---

## 4. Edge modules

An edge module's whole job is to talk to something outside pure JS evaluation:

| Edge | Typical implementation | Why |
|---|---|---|
| clock | `SystemClock` (`Date.now()`) | non-deterministic, so injectable |
| randomness / IDs | `CryptoIdGenerator` (`crypto.randomUUID()`) | non-deterministic |
| environment / config | `Settings.fromEnv` called only from `main.tsx` | `import.meta.env`, `window.location` |
| network (HTTP) | `FetchApiClient` (`fetch`) | remote calls, latency, errors |
| real-time stream | `SseEventStream` (`EventSource` / `WebSocket`) | push events, reconnects |
| browser storage | `LocalStorageStore` (`localStorage`) | persistence across reloads |
| timers | `BrowserScheduler` (`setTimeout` / `setInterval`) | wall-clock waiting |

**The clock is the one people forget.** Calling `Date.now()` or `new Date()` inside a relative-time
formatter ("expires in 4h") or staleness check makes it flaky and untestable. Pass `nowMs: number`
into pure functions and obtain it from `Clock.nowMs()` at the hook/controller boundary.

**The rule, enforced** in `eslint.config.js` (the TypeScript equivalent of `clippy.toml`
`disallowed-methods`):

```js
// Applies to src/types/**, src/core/**, and src/ui/** (edges/ and main.tsx opt out explicitly)
{
  files: ["src/types/**/*.ts", "src/core/**/*.ts", "src/ui/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-globals": [
      "error",
      { name: "fetch", message: "Use injected ApiClient edge instead of global fetch." },
      { name: "EventSource", message: "Use injected EventStream edge instead of EventSource." },
      { name: "WebSocket", message: "Use injected EventStream edge instead of WebSocket." },
      { name: "localStorage", message: "Use injected Storage edge instead of localStorage." },
      { name: "sessionStorage", message: "Use injected Storage edge instead of sessionStorage." },
    ],
    "no-restricted-syntax": [
      "error",
      {
        selector: "MemberExpression[object.name='Date'][property.name='now']",
        message: "Use injected Clock edge instead of Date.now().",
      },
      {
        selector: "NewExpression[callee.name='Date'][arguments.length=0]",
        message: "Use injected Clock edge instead of new Date().",
      },
      {
        selector: "MetaProperty[meta.name='import'][property.name='meta']",
        message: "Read import.meta.env only in main.tsx (composition root).",
      },
    ],
  },
}
```

Plus layer-boundary rules:
- `src/types/**`: forbid imports from `../core`, `../edges`, `../ui`, `react`.
- `src/core/**`: forbid imports from `../edges`, `../ui`, `react`.
- `src/ui/**`: forbid imports from `../edges`.

Files in `src/edges/**` and `src/main.tsx` are the only places allowed to use browser IO APIs, and
they stay thin: translate parameters, perform the IO call, decode the wire response through a pure
decoder in `core/`, and return typed data.

---

## 5. Data types

- Use `readonly` properties and `readonly T[]` arrays on all domain types so state is immutable by
  construction.
- Discriminated unions (`type Verdict = { kind: "approve" } | { kind: "reject"; reason: string } | { kind: "escalate"; reason: string }`)
  over optional-bag structs; exhaustiveness-check with `never` in `switch` statements.
- **Wire decoding is pure:** validate/parse untrusted JSON from HTTP/SSE in pure decoder functions
  in `core/` (returning typed `Result` or throwing typed parse errors), tested with malformed and
  missing-field inputs. Never cast `res.json() as MyType`.
- **Settings:** parse config from a plain record `parseSettings(vars: Record<string, string | undefined>)`
  with explicit defaults. `main.tsx` calls `parseSettings(import.meta.env)` once at startup.

---

## 6. The facade & state

Group the app's edges into a single `AppEdges` interface:

```ts
export interface AppEdges {
  readonly api: ApiClient;
  readonly events: EventStream;
  readonly clock: Clock;
}
```

Domain state transitions (applying an SSE event to the queue list, filtering prisoners, sorting
pending approvals, computing countdowns) live as pure functions/reducers in `core/`. React hooks in
`ui/` subscribe to `edges.events`, call `edges.api`, and feed results into those pure reducers.

---

## 7. Dependency injection

Manual constructor/object injection; no DI framework. `main.tsx` is the single composition root:

```tsx
const settings = parseSettings(import.meta.env);
const edges: AppEdges = {
  api: new FetchApiClient(settings.apiBaseUrl),
  events: new SseEventStream(settings.eventsUrl),
  clock: new SystemClock(),
};

createRoot(rootEl).render(
  <EdgesProvider edges={edges}>
    <App />
  </EdgesProvider>,
);
```

- **Exactly one composition root (`main.tsx`).** Nothing else constructs a real edge or reads
  `import.meta.env`.
- **Tests never use the production wiring.** Component and hook tests wrap components in
  `<EdgesProvider edges={{ api: new ScriptedApiClient(...), events: new FakeEventStream(), clock: new ManualClock(1_700_000_000_000) }}>`.

---

## 8. Testing

- **Unit tests** sit next to pure modules (`<module>.test.ts`) and cover both the **happy path**
  and **bad cases**: empty lists, malformed wire payloads, expired timestamps, unknown enum values,
  rejected promises, disconnected streams.
- **UI integration tests** render pages/components inside `<EdgesProvider>` with in-memory fakes
  (`ScriptedApiClient`, `FakeEventStream`, `ManualClock`) and assert real user flows (e.g.
  approving an escalated request updates the queue).
- **Fakes over mocks.** Prefer small stateful fakes over `vi.fn()` call-count assertions; fakes
  catch real state-transition and contract bugs.
- No real network, no `setTimeout` sleeps, no wall-clock `Date.now()` flakiness.

---

## 9. Tooling

```bash
npm run typecheck    # tsc --noEmit
npm run lint         # eslint . (enforces IO & layer-boundary rules)
npm test             # vitest run (pure + fake-backed UI tests, no network)
npm run build        # vite build
```

---

## 10. Checklist for adding a feature

1. Is it domain logic/formatting/state or IO? Logic goes in `core/` as pure functions; IO goes in
   `edges/`.
2. New API endpoint or event? Add the method/type to the interface in `core/`, add a pure wire
   decoder with happy + bad-case tests, implement it in `edges/`, and support it in the test fake.
3. New setting? Add it to `Settings` with a default, parse in `parseSettings`, add a unit test.
4. Wire new edges in `main.tsx` only.
5. Keep React components thin and responsive (mobile + desktop layouts, accessible controls).
6. Run `npm run typecheck`, `npm run lint`, and `npm test`.

---

## 11. When not to use this

Skip the full layering for throwaway prototypes or single-page static sites with no API or live
state. It pays off for dashboards, consoles, and apps with real-time state, workflows, and tests
that need to stay fast and reliable as features grow.

---

## This repo

Elliot Drive's web frontend (Three.js + React + TypeScript) follows this skill. It renders a
fullscreen Three.js driving game with simple menus and HUD overlays, delegating game simulation
to the Rust/WebAssembly engine. Primary edges are the Wasm engine adapter, Three.js renderer,
WebHID / Gamepad / Keyboard input adapters (Thrustmaster T80), Web Audio, and `Clock` / animation
frame scheduling.
