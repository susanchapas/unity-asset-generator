import type { AssemblySpec } from '../spec/assembly.ts'
import type { Settings } from '../spec/contracts.ts'
import { maxPartsByAssetType } from '../spec/schema.ts'
import { buildPromptCalibration, formatCalibrationSummary } from './calibration.ts'

export { buildPromptCalibration, formatCalibrationSummary }

const crateAssembly: AssemblySpec = {
  name: 'Wooden Crate',
  assetType: 'prop',
  palette: ['#b57946', '#8a562d', '#5c3a1e'],
  pivot: 'bottom-center',
  parts: [
    { name: 'Body', primitive: 'box', size: [0.8, 0.8, 0.8], paletteIndex: 0 },
    {
      name: 'Rim',
      primitive: 'box',
      size: [0.86, 0.09, 0.86],
      paletteIndex: 1,
      attach: { parent: 'Body', side: 'top', at: [0, 0], embed: 0.3 },
    },
    {
      name: 'BaseTrim',
      primitive: 'box',
      size: [0.86, 0.09, 0.86],
      paletteIndex: 1,
      attach: { parent: 'Body', side: 'bottom', at: [0, 0], embed: 0.3 },
    },
    {
      name: 'CornerPost',
      primitive: 'box',
      size: [0.1, 0.82, 0.1],
      paletteIndex: 2,
      mirror: true,
      attach: { parent: 'Body', side: 'left', at: [0.88, 0], embed: 0.4 },
    },
    {
      name: 'BackPost',
      primitive: 'box',
      size: [0.1, 0.82, 0.1],
      paletteIndex: 2,
      mirror: true,
      attach: { parent: 'Body', side: 'left', at: [-0.88, 0], embed: 0.4 },
    },
  ],
}

const lampAssembly: AssemblySpec = {
  name: 'Floor Lamp',
  assetType: 'prop',
  palette: ['#3d3a38', '#d4a359', '#f7e9c6', '#fff5d6'],
  pivot: 'bottom-center',
  parts: [
    { name: 'Base', primitive: 'cylinder', size: [0.36, 0.05, 0.36], paletteIndex: 0, axis: 'y', segments: 16, taper: 0.85 },
    {
      name: 'Pole',
      primitive: 'cylinder',
      size: [0.045, 1.35, 0.045],
      paletteIndex: 1,
      axis: 'y',
      segments: 12,
      taper: 0.9,
      attach: { parent: 'Base', side: 'top', at: [0, 0], embed: 0.25 },
    },
    {
      name: 'Shade',
      primitive: 'lathe',
      size: [0.42, 0.32, 0.42],
      paletteIndex: 2,
      axis: 'y',
      segments: 16,
      profile: [[0.5, 0], [0.42, 0.5], [0.28, 1]],
      attach: { parent: 'Pole', side: 'top', at: [0, 0], embed: 0.2 },
    },
    {
      name: 'Bulb',
      primitive: 'sphere',
      size: [0.1, 0.12, 0.1],
      paletteIndex: 3,
      segments: 10,
      attach: { parent: 'Shade', side: 'center' },
    },
  ],
}

const puppyAssembly: AssemblySpec = {
  name: 'Cozy Pup',
  assetType: 'character',
  palette: ['#e6b566', '#f4d69c', '#c98e40', '#c8372d', '#241a16'],
  pivot: 'bottom-center',
  parts: [
    { name: 'Torso', primitive: 'capsule', size: [0.28, 0.26, 0.5], paletteIndex: 0, axis: 'z', segments: 14 },
    {
      name: 'FrontLeg',
      primitive: 'capsule',
      size: [0.095, 0.26, 0.095],
      paletteIndex: 0,
      axis: 'y',
      segments: 12,
      mirror: true,
      attach: { parent: 'Torso', side: 'bottom', at: [0.55, 0.55], embed: 0.2 },
    },
    {
      name: 'BackLeg',
      primitive: 'capsule',
      size: [0.095, 0.26, 0.095],
      paletteIndex: 0,
      axis: 'y',
      segments: 12,
      mirror: true,
      attach: { parent: 'Torso', side: 'bottom', at: [0.55, -0.55], embed: 0.2 },
    },
    {
      name: 'Head',
      primitive: 'sphere',
      size: [0.32, 0.29, 0.3],
      paletteIndex: 0,
      segments: 16,
      attach: { parent: 'Torso', side: 'top', at: [0, 0.72], embed: 0.25 },
    },
    {
      name: 'Muzzle',
      primitive: 'sphere',
      size: [0.15, 0.11, 0.14],
      paletteIndex: 1,
      segments: 12,
      attach: { parent: 'Head', side: 'front', at: [0, -0.22], embed: 0.3 },
    },
    {
      name: 'Nose',
      primitive: 'sphere',
      size: [0.06, 0.045, 0.05],
      paletteIndex: 4,
      segments: 10,
      attach: { parent: 'Muzzle', side: 'front', at: [0, 0.3], embed: 0.4 },
    },
    {
      name: 'Eye',
      primitive: 'sphere',
      size: [0.055, 0.065, 0.04],
      paletteIndex: 4,
      segments: 10,
      mirror: true,
      attach: { parent: 'Head', side: 'front', at: [0.38, 0.22], embed: 0.45, align: 'surface' },
    },
    {
      name: 'Ear',
      primitive: 'capsule',
      size: [0.085, 0.22, 0.11],
      paletteIndex: 2,
      axis: 'y',
      segments: 12,
      tilt: [-8, 0, 22],
      mirror: true,
      attach: { parent: 'Head', side: 'left', at: [-0.1, -0.05], embed: 0.25 },
    },
    {
      name: 'Tail',
      primitive: 'tube',
      size: [0.09, 0.22, 0.2],
      paletteIndex: 2,
      segments: 10,
      taper: 0.65,
      path: [[0, 0, 0], [0, 0.5, -0.6], [0, 1, -0.8]],
      radius: 0.16,
      attach: { parent: 'Torso', side: 'back', at: [0, 0.35], embed: 0.25 },
    },
  ],
}

const faceFootAssembly: AssemblySpec = {
  name: 'Face Foot',
  assetType: 'character',
  palette: ['#e6b89c', '#d49a7a', '#221c1a', '#ffffff', '#d96b6b'],
  pivot: 'bottom-center',
  parts: [
    { name: 'Sole', primitive: 'capsule', size: [0.34, 0.22, 0.62], paletteIndex: 0, axis: 'z', segments: 14 },
    {
      name: 'Ankle',
      primitive: 'capsule',
      size: [0.24, 0.28, 0.24],
      paletteIndex: 0,
      axis: 'y',
      segments: 12,
      attach: { parent: 'Sole', side: 'top', at: [0, -0.35], embed: 0.3 },
    },
    {
      name: 'BigToe',
      primitive: 'sphere',
      size: [0.11, 0.1, 0.13],
      paletteIndex: 1,
      segments: 10,
      attach: { parent: 'Sole', side: 'front', at: [0.55, -0.15], embed: 0.25 },
    },
    {
      name: 'MidToe',
      primitive: 'sphere',
      size: [0.09, 0.08, 0.11],
      paletteIndex: 1,
      segments: 10,
      attach: { parent: 'Sole', side: 'front', at: [0.05, -0.2], embed: 0.25 },
    },
    {
      name: 'SmallToe',
      primitive: 'sphere',
      size: [0.075, 0.07, 0.09],
      paletteIndex: 1,
      segments: 10,
      attach: { parent: 'Sole', side: 'front', at: [-0.45, -0.25], embed: 0.25 },
    },
    {
      name: 'Eye',
      primitive: 'sphere',
      size: [0.06, 0.07, 0.04],
      paletteIndex: 2,
      segments: 10,
      mirror: true,
      attach: { parent: 'Sole', side: 'top', at: [0.32, 0.2], embed: 0.45, align: 'surface' },
    },
    {
      name: 'Mouth',
      primitive: 'capsule',
      size: [0.12, 0.03, 0.03],
      paletteIndex: 4,
      axis: 'x',
      segments: 8,
      attach: { parent: 'Sole', side: 'top', at: [0, 0.52], embed: 0.45, align: 'surface' },
    },
  ],
}

const knightAssembly: AssemblySpec = {
  name: 'Cozy Knight',
  assetType: 'character',
  palette: ['#7b8a99', '#505b68', '#c8372d', '#d4a359', '#241a16'],
  pivot: 'bottom-center',
  parts: [
    { name: 'Torso', primitive: 'capsule', size: [0.42, 0.52, 0.28], paletteIndex: 0, axis: 'y', segments: 14 },
    {
      name: 'Head',
      primitive: 'sphere',
      size: [0.34, 0.34, 0.34],
      paletteIndex: 0,
      segments: 16,
      attach: { parent: 'Torso', side: 'top', at: [0, 0], embed: 0.2 },
    },
    {
      name: 'Visor',
      primitive: 'box',
      size: [0.22, 0.08, 0.06],
      paletteIndex: 4,
      attach: { parent: 'Head', side: 'front', at: [0, 0.08], embed: 0.45 },
    },
    {
      name: 'Plume',
      primitive: 'tube',
      size: [0.08, 0.22, 0.24],
      paletteIndex: 2,
      segments: 10,
      taper: 0.55,
      path: [[0, 0, 0.2], [0, 0.5, 0], [0, 0.3, -0.6]],
      radius: 0.18,
      attach: { parent: 'Head', side: 'top', at: [0, -0.15], embed: 0.25 },
    },
    {
      name: 'UpperArm',
      primitive: 'capsule',
      size: [0.12, 0.3, 0.12],
      paletteIndex: 1,
      axis: 'y',
      segments: 12,
      tilt: [0, 0, 25],
      mirror: true,
      attach: { parent: 'Torso', side: 'left', at: [0, 0.45], embed: 0.25 },
    },
    {
      name: 'Hand',
      primitive: 'sphere',
      size: [0.11, 0.11, 0.11],
      paletteIndex: 3,
      segments: 10,
      mirror: true,
      attach: { parent: 'UpperArm', side: 'bottom', at: [0, 0], embed: 0.25 },
    },
    {
      name: 'Leg',
      primitive: 'capsule',
      size: [0.15, 0.44, 0.15],
      paletteIndex: 1,
      axis: 'y',
      segments: 12,
      mirror: true,
      attach: { parent: 'Torso', side: 'bottom', at: [0.42, 0], embed: 0.2 },
    },
    {
      name: 'Boot',
      primitive: 'capsule',
      size: [0.15, 0.11, 0.24],
      paletteIndex: 3,
      axis: 'z',
      segments: 10,
      mirror: true,
      attach: { parent: 'Leg', side: 'bottom', at: [0, 0.2], embed: 0.25 },
    },
  ],
}

const examples: { prompt: string; spec: AssemblySpec }[] = [
  { prompt: 'wooden crate', spec: crateAssembly },
  { prompt: 'floor lamp', spec: lampAssembly },
  { prompt: 'cute nintendog style golden retriever puppy', spec: puppyAssembly },
  { prompt: 'foot with a face', spec: faceFootAssembly },
  { prompt: 'stylized medieval knight in armor', spec: knightAssembly },
]

const fieldsSection = `Fields:
- size: world [widthX, heightY, depthZ] in meters before tilt.
- axis: "x", "y" (default), or "z" — main length axis for capsule, cylinder, lathe, or ring normal for torus.
- tilt: optional [pitch, yaw, roll] degrees around world axes after alignment (for a hanging limb on side "left", positive roll like [0, 0, 25] flares the bottom outward).
- mirror: true expands <Name> into Left<Name> and Right<Name> across X = 0 (never add manual Left*/Right* duplicates when mirror: true).
- attach: { parent, side, at, embed, align } — omit on the root part (sits at origin).
  - parent: exact name of an earlier part (mirrored child on mirrored parent links Left->Left and Right->Right).
  - side: "top" (+Y), "bottom" (-Y), "front" (+Z), "back" (-Z), "left" (+X), "right" (-X), or "center".
  - at: [u, v] in [-1, 1] across the parent face:
    - on "top"/"bottom": u is left/right (+X/-X), v is front/back (+Z/-Z); with mirror: true keep u > 0 and vary v (e.g. front legs [0.55, 0.55], back legs [0.55, -0.55]).
    - on "front"/"back": u is left/right (+X/-X), v is up/down (+Y/-Y); with mirror: true keep u > 0.
    - on "left"/"right": u is front/back (+Z/-Z on "left"), v is up/down (+Y/-Y) (e.g. shoulders at [0, 0.45]).
  - embed: 0..1 fraction pushed inside parent (0 = touch, 0.2 = joint overlap, 0.45 = flush facial features).
  - align: "world" (default) or "surface" (aligns part outward axis to curved parent surface normal).
- cylinder: taper (0..1) is top radius / bottom radius. 1 is straight, 0 is cone.
- torus: ring normal follows axis ("y" horizontal collar/belt, "z" front-facing handle/core). tube is tube radius / outer radius (0.05..0.5).
- lathe: profile [[radius, y], ...] (0..1, bottom to top, 2..16 points) revolved around Y.
- tube: path [[x, y, z], ...] (2..12 local points), radius (0.02..0.5), taper (0..1).
- segments: radial segments before the detail slider scales them.`

export function buildSystemPrompt() {
  const shots = examples.map(({ prompt, spec }) => `Prompt: ${prompt}\nSpec: ${JSON.stringify(spec)}`).join('\n\n')

  return `You design stylized 3D game assets (props and characters) for Unity using a parent-link AssemblySpec. Answer with one JSON spec only; a solver computes world coordinates and symmetry from attach links.

Rules:
- Set "assetType" automatically from the request:
  - Choose "character" for people, creatures, animals, robots, or whimsical beings: face +Z (left +X, right -X), set "pivot" to "bottom-center", use appropriate scale (adult humanoids ~1.6–1.9 m, creatures ~0.6–1.2 m), support upright A-pose, quadrupeds, or creative bodies, and keep post-mirror parts at most ${maxPartsByAssetType.character}.
  - For 4-legged animals and centaurs, use a horizontal "capsule" with axis: "z" and depthZ > widthX/heightY for the animal torso (not a tall vertical axis: "y" lathe).
  - Choose "prop" for objects, furniture, tools, foliage, or scenery: use realistic real-world scale (a mug ~0.1 m, a door ~2 m), set "pivot" to "bottom-center" (preferred for grounded props) or "center", and keep post-mirror parts at most ${maxPartsByAssetType.prop}.
- Units are meters. Y is up.
- Parts are box, cylinder, capsule, sphere, torus, lathe or tube. Favor charming Nintendo / Animal Crossing silhouettes with plump lathe/capsule shapes, curved tube accents, and cohesive cozy palettes.
- Attach every non-root part to a parent via "attach":
  - Use embed 0.15–0.35 for joints, limbs, and structural parts so nothing floats.
  - Use embed 0.4–0.5 with align: "surface" for eyes, mouths, and decals on curved heads or bodies so they sit flush on the surface.
  - Use mirror: true for symmetric parts (eyes, ears, arms, legs, corner posts) instead of writing separate Left/Right parts.
- "palette" has 2 to 16 #rrggbb hex colors. Each part picks one via zero-based "paletteIndex".
- Name parts in PascalCase (Body, Handle, Leg).
- Scale "segments" to the Inspector calibration (6–10 mobile, 10–16 balanced, 12–20 hero).

${fieldsSection}

Examples:

${shots}`
}

export function buildUserPrompt(prompt: string, settings: Settings, hasImage = false) {
  return buildPromptCalibration(prompt, settings, hasImage).calibratedPrompt
}
