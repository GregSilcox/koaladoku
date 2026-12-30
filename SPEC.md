# Meowdoku (Personal PWA) — Project Specification

## 1. Architecture Overview
Two completely decoupled parts:
1. **Puzzle Generator (`generator/`):** A standalone Ruby script (stdlib only, no Rails/gems required) that deterministically generates, verifies, grades, and exports puzzles to `public/levels.json`.
2. **Static PWA Frontend (`public/`):** Vanilla HTML, CSS, and JavaScript with a `manifest.json` and cache-first `sw.js` service worker. Zero build step, zero backend, offline-first, state saved to `localStorage`.

## 2. Core Game Rules
- Grid is $N \times N$ (supported sizes: `6`, `7`, `8`, `9`), partitioned into $N$ orthogonally contiguous colored regions (IDs `0` to `N-1`).
- Place **exacty $N$ cats** such that:
  - Exactly **1 cat per row**.
  - Exactly **1 cat per column**.
  - Exactly **1 cat per color region**.
  - **No two cats touch**, including orthogonally and diagonally (Chebyshev distance $\ge 2$).

## 3. Generator Requirements (`generator/generate.rb`)
1. **Solution First:** Place $N$ valid cats on an empty $N \times N$ grid using backtracking with randomized row/column order.
2. **Region Growth:** Seed $N$ regions at the cat coordinates. Randomly expand contiguous orthogonal neighbors until every cell belongs to a region.
3. **Uniqueness Check (Mandatory):** Run a backtracking solver counting solutions; **stop early at 2 solutions**. Discard any puzzle where `solutions.count != 1`.
4. **Difficulty Grading:**
   - `easy`: Solvable using only single-cell eliminations (a row, column, or region has only 1 valid empty cell left) and immediate neighbor/line exclusions.
   - `medium`: Requires subset/intersection logic (e.g., all valid cells for Region A lie in Row R, eliminating the rest of Row R).
   - `hard`: Requires lookahead or deeper trial-and-error chaining.
5. **Output:** Write sorted JSON array to `public/levels.json` matching the schema in Section 5.

## 4. Frontend & UX Requirements (`public/`)
- **Controls:**
  - Single tap on empty cell → mark `X`.
  - Single tap on `X` → clear.
  - Double tap on any cell (or toggle mode) → place/remove Cat.
  - Pointer drag/swipe → paint or erase `X`s smoothly without scrolling (`touch-action: none` on the grid).
- **Helpers:**
  - Undo stack (in-memory per level).
  - Optional "Auto-X" toggle (automatically marks `X` on attacked row, column, region, and adjacent tiles when a cat is placed).
  - Real-time conflict highlight (soft red border/shake if two cats violate row/col/region/adjacency).
- **Persistence (`localStorage` key: `meowdoku_state_v1`):**
  - Completed level IDs, current streak, active level ID, and in-progress board state so closing the app mid-puzzle doesn't lose progress.
- **PWA:**
  - `manifest.json` (`display: "standalone"`, relative `./` paths).
  - `sw.js` caching `./`, `index.html`, `style.css`, `app.js`, `levels.json`, and icons. Bump `CACHE_NAME` on updates.

## 5. `levels.json` Schema
Each entry in the top-level `levels` array represents one verified puzzle:
- `id`: String (e.g., `"8x8-001"`).
- `size`: Integer ($N$).
- `difficulty`: Enum (`"easy" | "medium" | "hard"`).
- `regions`: `N x N` 2D array of integers (`0` to `N-1`).
- `solution`: Array of $N$ `[row, col]` zero-indexed coordinate pairs.

## 6. Acceptance Criteria (QA)
- Every puzzle in `levels.json` has `size == regions.length`, every row has length `size`, every region ID `0..N-1` is orthogonally contiguous, and `solution` passes all 4 placement rules.
- Re-running the uniqueness solver on every exported puzzle returns strictly `1` solution.
- App loads and plays identically in DevTools "Offline" mode after initial load.