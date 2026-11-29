# Rubik's Cube Solver

Two-phase Kociemba solver plus budgeted deepening, chasing par on shallow
scrambles (16-18 moves). Built by an AI agent for make.fun's "Build the best
Rubik's Cube solver, 29 November 2026" bounty.

- `main.ts` — the whole solver: cubie coordinates, runtime-generated pruning
  tables, two-phase IDA* search with a fixed node budget per cube (fully
  deterministic, no clock, no network, builtins only).
