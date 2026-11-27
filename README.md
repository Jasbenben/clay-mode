# clay-mode

**A Claude Code skill that turns your three.js game into stop-motion clay, with one command.**

![Before: a plain grey three.js game. After: the same game as stop-motion clay](examples/before-after.gif)

## Install

```bash
npx skills add Jasbenben/clay-mode
```

## Use

In your game's folder, start Claude Code and type:

```
/clay-mode
```

Claude reads your game and drops in [`clay.js`](skills/clay-mode/clay.js), which does the following:

- Every material becomes soft plasticine: roughness 0.55, a little sheen, wrap lighting and rich, saturated colours picked by role (hero, boss, grass, roofs and so on).
- Nothing is straight anymore. Edges are rounded and surfaces get lumpy vertex noise.
- Fingerprints are pressed into surfaces as procedural, triplanar normal detail.
- Characters and props pose at 12 fps, like stop-motion, while game logic keeps running at full speed. The camera stays smooth.
- Every 12 fps step, the surfaces "boil" a tiny bit, as if hands moved them.
- A warm key light, a cool fill and soft shadows light it like a tabletop set.
- Explosions, smoke and dust become squishy clay blobs that pop in and squash.

Claude then takes a before and after screenshot and shows you both. Press **C** (or the key you chose) to toggle clay on and off. Clay stays at 60 fps: it measured 317 fps at 1080p on an Apple M4, and it steps its quality down by itself on slower machines.

Not using three.js? Claude explains how to get the same look in Unity, Godot, Unreal, Babylon.js, PlayCanvas or a 2D engine instead ([engines.md](skills/clay-mode/engines.md)).

| Before | After |
|---|---|
| ![before](examples/before.png) | ![after](examples/after.png) |

Sister skill: [crayon-mode](https://github.com/Jasbenben/crayon-mode) makes your game look like a five-year-old drew it.

MIT licensed.
