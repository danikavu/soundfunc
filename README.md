# SoundFunc

Get func-y. Explore and create loops with math. Jam it out, mutate, and export wav, midi + automations.

For recreational purposes.

![SoundFunc playing two rave presets: the score above, both channels written as math in Func View below](docs/soundfunc.gif)

See the [walkthrough](WALKTHROUGH.md) for a screenshot tour of every part of the app, and [USAGE.md](USAGE.md) for the full reference.

TODO: MPE support

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # engine tests
npm run build
```


## Structure

```
src/engine/   framework-free core (unit-tested)
  expr.ts       safe expression parser → one compiled JS function per formula (closures as fallback), math/music function library
  graph.ts      node definitions + graph compiler (topological, cycle-safe)
  music.ts      scales (incl. Hirajōshi, In Sen, Iwato, Yo), degree/semitone mapping
  project.ts    tracks, songs, note generation
  audio.ts      Web Audio scheduler + synth voices (bell FM, koto pluck, pad, shakuhachi…)
  midi.ts       Standard MIDI File writer (notes, GM drums, pitch-bend glides) + CSV export
  timbre.ts     formula → one-cycle waveform → Fourier harmonics
  mutate.ts     the randomizer: role-aware parameter & formula mutation + musical fitness
  mutatePool.ts runs Mutate in Web Workers (mutate.worker.ts), a channel per worker, so the page never waits
  symbolic.ts   graph → closed-form expression → LaTeX / SoundFunc / JavaScript / Python
  importMath.ts LaTeX / Desmos / plain math → SoundFunc expression (piecewise → velocity gate)
  graphEdit.ts  explode, collapse, blocks, audition — pure graph transforms
  blocks.ts     built-in blocks
  presets.ts    default functions
  llmGuide.ts   builds docs/llm — the guide for writing kits and channels with an LLM
src/state/    zustand store (persisted, undo/redo)
src/components/ React UI (React Flow node editor, canvas visualizer)
```

Adding a node type is just a new entry in `NODE_DEFS` in `graph.ts`. The UI, palette and evaluator pick it up automatically. Then run `npx vitest run llmGuide -u` so the LLM guide lists it too (the tests fail until it does).

## Writing kits with an LLM

[`docs/llm/SOUNDFUNC_LLM_GUIDE.md`](docs/llm/SOUNDFUNC_LLM_GUIDE.md) explains everything a language model needs to write SoundFunc rhythm kits and channels — the file formats, every node with its settings and ports, the formula language, timing, harmony, voices and sound design — with a checked example kit and functions file beside it. Give it to the model with what you want; import the JSON it writes under **Rhythm kits → My kits** (or **My functions**).

## Notes

Made with the assistance of [Claude Code](https://claude.com/claude-code)
