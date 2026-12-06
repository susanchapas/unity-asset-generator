import { Mesh, PropertyBinding } from 'three'
import type { Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { exportGlb, paintAsset } from './export'
import { installCanvasStubs } from './export/testSupport'
import { buildAsset } from './geometry'
import { defaultSettings, getPlatformBudget, platformBudgets, type Settings } from './spec/contracts'
import { assetSpecSchema } from './spec/schema'

beforeAll(installCanvasStubs)

const samples = import.meta.glob<{ default: unknown }>('./spec/samples/*.json', { eager: true })
const specs = Object.values(samples).map((mod) => assetSpecSchema.parse(mod.default))
const cases = specs.flatMap((spec) =>
  (Object.keys(platformBudgets) as Settings['platform'][]).map((platform) => ({ name: spec.name, spec, platform })),
)

function triangles(root: Object3D) {
  let total = 0
  root.traverse((child) => {
    if (child instanceof Mesh) total += child.geometry.getAttribute('position').count / 3
  })
  return total
}

describe.each(cases)('$name on $platform', ({ spec, platform }) => {
  it('builds under budget and reloads from GLB with every part', async () => {
    const asset = buildAsset(spec, { ...defaultSettings, platform, detail: 1, roundness: 1, jitter: 1 })
    expect(asset.budget).toBe(getPlatformBudget(platform, spec.assetType))
    expect(asset.triangles).toBeLessThanOrEqual(asset.budget)

    const glb = await exportGlb(paintAsset(asset, spec.palette, 'vertexColor'))
    const gltf = await new GLTFLoader().parseAsync(await glb.arrayBuffer(), '')
    const names: string[] = []
    gltf.scene.traverse((child) => names.push(child.name))
    for (const part of spec.parts) expect(names).toContain(PropertyBinding.sanitizeNodeName(part.name))
    expect(triangles(gltf.scene)).toBe(asset.triangles)
  })
})

describe('curved primitives pipeline', () => {
  it('builds and round-trips lathe and tube parts through GLB export', async () => {
    const spec = assetSpecSchema.parse({
      name: 'Curved Vase',
      assetType: 'prop',
      palette: ['#d97757', '#6c9a8b'],
      pivot: 'bottom-center',
      parts: [
        {
          name: 'Vase',
          primitive: 'lathe',
          segments: 12,
          profile: [[0.2, 0], [0.5, 0.4], [0.3, 1]],
          size: [0.5, 0.8, 0.5],
          position: [0, 0.4, 0],
          rotation: [0, 0, 0],
          paletteIndex: 0,
        },
        {
          name: 'Handle',
          primitive: 'tube',
          segments: 12,
          path: [[0, 0.2, 0], [0.25, 0, 0], [0, -0.2, 0]],
          radius: 0.15,
          taper: 0.8,
          size: [0.2, 0.4, 0.1],
          position: [0.28, 0.45, 0],
          rotation: [0, 0, 0],
          paletteIndex: 1,
        },
      ],
    })
    const asset = buildAsset(spec, { ...defaultSettings, platform: 'desktop', roundness: 0.8 })
    const glb = await exportGlb(paintAsset(asset, spec.palette, 'vertexColor'))
    const gltf = await new GLTFLoader().parseAsync(await glb.arrayBuffer(), '')
    expect(triangles(gltf.scene)).toBe(asset.triangles)
  })
})
