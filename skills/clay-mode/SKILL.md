---
name: clay-mode
description: Turns a three.js game into stop-motion claymation. Swaps every material for soft plasticine (wrap lighting, a little sheen, saturated colours), makes surfaces lumpy and hand-made with procedural fingerprints, holds poses at 12 fps with a shimmering "boil", lights it like a tabletop set and turns explosions into squishy clay blobs, with a key to toggle it on and off. Use when the user types /clay-mode or asks to make their game look like clay, plasticine, claymation or stop-motion. For other engines (Unity, Godot, Unreal, Babylon, PlayCanvas) it explains how to get the same look.
argument-hint: "[toggle key, default C]"
---

# clay-mode

Make the user's game look like a stop-motion clay film while it stays fully playable at 60 fps.
Only the look changes: never touch game rules, physics, collisions, input or timing.

The engine is in [clay.js](clay.js) next to this file (three.js r155 or newer; it imports only `three`). What it does:

- **Plasticine material.** `MeshPhysicalMaterial`, roughness 0.55, sheen 0.25. Wrap lighting lets light bleed softly round the terminator. Colours are rich and saturated.
- **Hand-made surfaces.** Geometry is rounded and evenly tessellated: boxes become rounded boxes, and anything else is subdivided and Taubin-smoothed. Low-frequency vertex noise means nothing is straight, scaled down on small parts so pupils and buttons stay put.
- **Fingerprints.** Concentric, warped ridges are pressed into surfaces as normal detail at seeded spots, mapped triplanar so they work on any mesh.
- **Stop-motion.** Every moving object's visual pose is held for 1/12 s while game logic keeps running at full rate. The camera stays smooth unless `stepCamera: true`. Meshes spawned between steps pop in on the next step.
- **Boil.** On every 12 fps step the noise seed is nudged a tiny amount, so everything shimmers as if hands moved it between frames.
- **Tabletop lighting.** A warm key light with soft shadows, a cool fill from the front right, a sky/ground bounce and a painted gradient backdrop.
- **Clay effects.** `clay.burst()` is a squishy clay explosion: blobs pop in, splat and squash. `clay.puff()` is a single clay smoke puff.
- **Quality.** It steps down automatically if the frame rate drops, and a toggle key switches it on and off.

`$ARGUMENTS` may name the toggle key (for example `K` or `F2`). Default: `C`.

## 0. Check the engine

Look at `package.json`, imports and project files.

- **three.js** (including React Three Fiber, Threlte or TresJS on top of three): continue below.
- **Anything else** (Unity, Godot, Unreal, Babylon.js, PlayCanvas, Bevy, a 2D engine): do not edit code. Read [engines.md](engines.md) and give the user the recipe for their engine, adapted to what you see in their project. Then stop.

## 1. Read the game first

Find and note:

1. Where `WebGLRenderer`, `Scene` and the main camera are created.
2. The render call (`renderer.render(scene, camera)`, an `EffectComposer`, or R3F's automatic render).
3. How objects are named or built: mesh names, parent groups, factory functions, GLTF node names. You will colour by role.
4. Every visual effect: particles, explosions, smoke, dust, sparks, muzzle flashes, hit flashes. Note the spawn functions.
5. Which keys the game already uses. The toggle key must be free; if `C` is taken, pick a free one and tell the user.
6. The world scale. Is a character about 1.5–2 units tall? If the game uses centimetres or pixels, set `worldScale` (metres per unit: 0.01 for centimetres). Note the floor height too, for `ground`.

## 2. Take the "before" screenshot

Use [scripts/shoot.mjs](scripts/shoot.mjs). It opens the game in headless Chrome on a virtual clock. The game advances exactly the time you ask for, and `Math.random` is seeded, so before and after match frame for frame. Random-driven extras like camera shake can still differ slightly, because new objects use up random numbers.

```bash
# once, if Playwright is missing (it uses the installed Google Chrome when there is one):
npm i -D playwright            # and, only if Chrome is not installed: npx playwright install chromium
# start the dev server in the background on a free port (e.g. npx vite --port 5400 --strictPort), then:
mkdir -p clay-shots
node "${CLAUDE_SKILL_DIR}/scripts/shoot.mjs" --url "http://localhost:PORT/" --out clay-shots/before.png --t 2
```

- **Pick a good moment.** It should show the game at its best: characters on screen and moving, the boss visible, an effect going off. Try a few `--t` values and keep the best. Use whatever the game offers, such as a demo or attract mode, URL flags, or `--keys "0.2:KeyW:down,1.0:Space,1.4:KeyE"` to play it.
- **URL flags.** Add the game's own flags (a demo mode, `?capture` to hide the HUD); when combining flags use `&`, e.g. `?demo&capture&clay=0`.
- **Sizes.** Stills default to 960x540 and GIFs to 480 px wide.
- **Errors.** The script prints page errors, console errors and warnings (WebGL ones included) and failed requests. Their absence means a clean run.
- **Keep the command fixed.** Use `--size 960x540` (the default) and exactly the same command for the after shot.
- **Reloads.** The script loads the page, waits, then reloads once, so a dev server re-optimising new imports can't spoil the shot.
- **Look at it.** Look at `before.png` yourself before you move on.

## 3. Install

Copy `"${CLAUDE_SKILL_DIR}/clay.js"` into the project's source folder, e.g. `src/clay.js`. It only imports `three`.

## 4. Wire it up

```js
import { ClayMode, CLAY_PALETTE as P } from './clay.js';

const clay = new ClayMode(renderer, scene, camera, { colorFor });   // after renderer, scene, camera exist
if (new URLSearchParams(location.search).get('clay') !== '0') clay.enable();
clay.bindKey('KeyC');                                               // the toggle key
if (new URLSearchParams(location.search).has('fps')) clay.showFps();

// in the loop, replace  renderer.render(scene, camera)  with:
clay.render(scene, camera);
```

- **EffectComposer or several passes:** `clay.beginFrame(scene, camera); composer.render(); clay.endFrame();`
- **React Three Fiber:** create it in a component with `useThree()`. Use `useFrame((_, dt) => { clay.beginFrame(scene, camera); gl.render(scene, camera); clay.endFrame(); }, 1)`, which takes over rendering.
- **Spawned objects:** meshes added later (enemies, pickups, debris) are converted on the next 12 fps step automatically.
- **The game's own lights and background:** leave them. While clay is on it hides the game's directional, ambient and hemisphere lights (point and spot lights are dimmed) and swaps the background for its backdrop, then restores them all on `disable()`.
- **Leaving things alone:** custom `ShaderMaterial`s (sky, water), additive glows and see-through effect meshes are skipped by default. For anything else, pass `skip: (obj) => …`. A mesh with `userData.clayDone = true` is treated as already clay.
- **Runtime material changes:** if the game changes materials at runtime (hit flash, team colour), apply the same change to `clay.materialOf(mesh)` while clay is on.

## 5. Choose clay colours by role

Write `colorFor(mesh, originalMaterial)`, returning a hex colour or `null` (null keeps the game's own colour, saturated). Decide by name, parent group or factory. Most prototypes are grey, so this step is what makes it look like a real clay set. Use the `CLAY_PALETTE` names:

| Role | Clay |
|---|---|
| Hero / player | a warm, bright body (`honey` 0xe6ba6d or `bubblegum`), darker feet (`cocoa`), a contrasting hat or clothes (`cobalt`, `plum`). Avoid `tangerine`, `sunflower` and `tomato` for the hero, the default explosion colours |
| Eyes | `bone` whites, `charcoal` pupils (never pure black or white) |
| Boss / monster | a strong colour (`moss`, `plum`, `teal`), a lighter belly (`sunflower`, `cream`), horns, teeth and claws in `bone`, a mouth inside in deep red 0x8a1f2b |
| Ground, grass | `leaf`; paths and sand `cream`; water `sky` or `teal` |
| Buildings | walls vary per building (`cream`, `bubblegum`, `sky`, `sunflower`), roofs `tomato`, `terracotta`, `cobalt`, `plum`, doors `cocoa`, windows `sky` |
| Trees and plants | leaves `leaf` or `moss`, trunks `cocoa` |
| Metal, props | `slate`, `charcoal`, with a `sunflower` light bulb |

All palette names: `honey tomato terracotta tangerine sunflower leaf moss mint teal sky cobalt plum bubblegum cream cocoa slate charcoal bone` (hex values in `CLAY_PALETTE` at the top of clay.js). Vary neighbours (no two adjacent houses the same colour) and keep characters the brightest things on screen. When many meshes share a name, pick by their parent group:

```js
const WALLS = [P.cream, P.bubblegum, P.sky, P.sunflower];
function groupIndex(mesh, name) {          // 0, 1, 2… for each group of that name, e.g. each house
  let g = mesh.parent;
  while (g && g.name !== name) g = g.parent;
  return g && g.parent ? g.parent.children.filter((c) => c.name === name).indexOf(g) : 0;
}
// in colorFor:  if (mesh.name === 'house-walls') return WALLS[groupIndex(mesh, 'house') % WALLS.length];
```

Textured or vertex-coloured models keep their colours, saturated by `saturation` (1.35).

## 6. Turn effects into clay

Clay never glows or fades. It pops in, squashes and shrinks away. For every effect you found in step 1, keep its trigger, sound, damage and camera shake, but when `clay.enabled` swap the visuals:

```js
function explode(pos) {
  if (clay.enabled) clay.burst(pos, { size: 1 });   // big blobs pop, chunks fly and splat, puffs rise
  else spawnOriginalExplosion(pos);
}
// dust, smoke trails, footstep poofs, muzzle smoke:
if (clay.enabled) clay.puff(pos, { size: 0.4, color: P.cream });
```

- **`burst` options:** `size` (1 is about 3 m wide), `count` (chunks, default 18), `power`, and `colors` (an array of hex; the default is tangerine, sunflower and tomato).
- **`puff` options:** `size`, `color`, `rise`, `life`.
- **Floor height:** chunks splat on `ground` (an option, default y = 0).
- **Glow:** hide `Points`, sprites and additive flashes while clay is on, because clay has no light of its own.
- **Effects already playing at toggle time:** an original effect that is mid-play when the user turns clay on should be hidden, e.g. `effectGroup.visible = !clay.enabled` each frame. (Clay bursts still playing when clay is turned off are removed by `disable()`.)

## 7. Options

| Option | Default | What it does |
|---|---|---|
| `fps` | 12 | Visual pose updates per second (stop-motion rate) |
| `stepCamera` | false | Camera also moves in steps (very stop-motion, harder to play) |
| `boil` | 1 | Shimmer between steps, 0 = still |
| `lumpiness` | 1.4 | Vertex-noise amount. Small parts get less automatically |
| `prints`, `printSize`, `printDensity` | 1.3, 1.15, 0.5 | Fingerprint depth, size and how often they appear |
| `wrap` | 0.5 | How far light wraps past the shadow line |
| `roughness`, `sheen` | 0.55, 0.25 | The plasticine surface |
| `saturation` | 1.35 | For colours taken from the game |
| `lights`, `backdrop`, `shadows` | true | The tabletop rig, the painted backdrop, soft shadows |
| `track` | whole scene | Roots that get stop-motion (pass `[player, enemies]` in huge scenes) |
| `quality` | `'auto'` | `'auto'` steps down below ~55 fps; or `'high'`, `'medium'`, `'low'` |
| `worldScale`, `ground` | 1, 0 | Metres per world unit; floor height for bursts |
| `clock` | `performance.now` | `() => seconds`, for replays or frame-exact video capture |

## 8. Take the "after" shots and look at them

Run exactly the same command as the before shot, then a 4-second GIF with a contact sheet of its frames:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/shoot.mjs" --url "http://localhost:PORT/" --out clay-shots/after.png --t 2
node "${CLAUDE_SKILL_DIR}/scripts/shoot.mjs" --url "http://localhost:PORT/" --gif clay-shots/after.gif --sheet clay-shots/after-sheet.png --t 1 --seconds 4 --fps 12
for f in before after; do ffmpeg -y -loglevel error -i clay-shots/$f.png -vf scale=360:-1 clay-shots/$f-phone.png; done
```

Open `before.png`, `after.png`, both `-phone.png` copies and `after-sheet.png` with the Read tool. The phone copies are 360 px wide, which is how most people will see it. The Read tool shows one frame of a GIF; the sheet shows 12. The after shot must be obviously clay at phone size, and better and funnier than the before. Check:

- Everything reads as plasticine: saturated colours, soft rounded edges, lumpy silhouettes, fingerprints visible on big surfaces close to the camera.
- No flicker or z-fighting, nothing missing or black, eyes and faces still readable.
- Effects are clay blobs, not glowing particles.
- The sheet shows the effect popping and splatting. Each GIF frame at 12 fps is one stop-motion step.
- To prove poses hold between steps, pick a moment with no camera shake, shoot `--gif clay-shots/hold.gif --fps 60 --seconds 0.5`, then run `ffmpeg -loglevel error -i clay-shots/hold.gif -f framemd5 - | grep -v '^#' | awk -F', ' '{print $6}' | uniq -c`. The counts should be mostly 5s, one pose per 1/12 s.
- Moving characters can sit a little behind where they are in the before shot (up to 1/12 s), because clay shows their last held pose.

If it isn't there yet, fix it and shoot again. Common fixes:

- Colours too dull or too similar: rework `colorFor`.
- Prints invisible: raise `prints` to 1.6, or `printSize`.
- Too smooth: raise `lumpiness` to 1.8.
- Effects still glowing: finish step 6.

## 9. Check the frame rate

```bash
node "${CLAUDE_SKILL_DIR}/scripts/shoot.mjs" --url "http://localhost:PORT/" --perf 6 --size 1920x1080
node "${CLAUDE_SKILL_DIR}/scripts/shoot.mjs" --url "http://localhost:PORT/?clay=0" --perf 6 --size 1920x1080
```

This prints the uncapped frame rate with clay on and off. 60 fps needs under 16.7 ms per frame; leave plenty of headroom, because a normal laptop GPU can be several times slower than yours. For reference, clay costs about 1.5 ms per frame at 1080p on an Apple M4. `quality: 'auto'` also steps down by itself in a real browser (shadow map 2048 → 1024, fingerprints on near objects only, pixel ratio 1.25, then no shadows) and logs `[clay] … stepped down`. If it's slow, reduce `shadowSize`, pass `track` or simplify heavy meshes, rather than shipping a slow game.

## 10. Show the user

Show `clay-shots/before.png` and `clay-shots/after.png` (and the GIF), say which key toggles clay, and list anything you could not convert (for example custom shaders that were skipped).
