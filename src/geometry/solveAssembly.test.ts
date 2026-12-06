import { Euler, MathUtils, Quaternion, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { AssemblySpec } from '../spec/assembly.ts'
import { defaultSettings } from '../spec/contracts.ts'
import { assetSpecSchema } from '../spec/schema.ts'
import { buildAsset } from './build.ts'
import { solveAssembly } from './solveAssembly.ts'

const faceFoot: AssemblySpec = {
  name: 'Face Foot',
  assetType: 'character',
  palette: ['#e6b89c', '#d49a7a', '#221c1a', '#ffffff', '#d96b6b'],
  pivot: 'bottom-center',
  parts: [
    { name: 'Sole', primitive: 'capsule', axis: 'z', size: [0.34, 0.22, 0.62], paletteIndex: 0, segments: 14 },
    {
      name: 'Ankle',
      primitive: 'capsule',
      axis: 'y',
      size: [0.24, 0.28, 0.24],
      paletteIndex: 0,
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
      axis: 'x',
      size: [0.12, 0.03, 0.03],
      paletteIndex: 4,
      segments: 8,
      attach: { parent: 'Sole', side: 'top', at: [0, 0.52], embed: 0.45, align: 'surface' },
    },
  ],
}

const cozyPup: AssemblySpec = {
  name: 'Cozy Pup',
  assetType: 'character',
  palette: ['#e6b566', '#f4d69c', '#c98e40', '#c8372d', '#241a16'],
  pivot: 'bottom-center',
  parts: [
    { name: 'Torso', primitive: 'capsule', axis: 'z', size: [0.28, 0.26, 0.5], paletteIndex: 0, segments: 14 },
    {
      name: 'FrontLeg',
      primitive: 'capsule',
      axis: 'y',
      size: [0.095, 0.26, 0.095],
      paletteIndex: 0,
      segments: 12,
      mirror: true,
      attach: { parent: 'Torso', side: 'bottom', at: [0.55, 0.55], embed: 0.2 },
    },
    {
      name: 'BackLeg',
      primitive: 'capsule',
      axis: 'y',
      size: [0.095, 0.26, 0.095],
      paletteIndex: 0,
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
      axis: 'y',
      size: [0.085, 0.22, 0.11],
      paletteIndex: 2,
      segments: 12,
      mirror: true,
      tilt: [-8, 0, 22],
      attach: { parent: 'Head', side: 'left', at: [-0.1, -0.05], embed: 0.25 },
    },
    {
      name: 'Tail',
      primitive: 'tube',
      size: [0.09, 0.22, 0.2],
      path: [[0, 0, 0], [0, 0.5, -0.6], [0, 1, -0.8]],
      radius: 0.16,
      taper: 0.65,
      paletteIndex: 2,
      segments: 10,
      attach: { parent: 'Torso', side: 'back', at: [0, 0.35], embed: 0.25 },
    },
  ],
}

describe('solveAssembly', () => {
  it('compiles Face Foot and Cozy Pup into valid AssetSpecs within triangle budgets', () => {
    for (const sample of [faceFoot, cozyPup]) {
      const solved = solveAssembly(sample)
      expect(assetSpecSchema.safeParse(solved).success).toBe(true)
      for (const part of solved.parts) {
        expect(part.position.every(Number.isFinite)).toBe(true)
        expect(part.rotation.every(Number.isFinite)).toBe(true)
      }
      const built = buildAsset(solved, { ...defaultSettings, platform: 'desktop' })
      expect(built.triangles).toBeLessThanOrEqual(built.budget)
    }

    const solvedFoot = solveAssembly(faceFoot)
    expect(solvedFoot.parts.map((p) => p.name)).toContain('LeftEye')
    expect(solvedFoot.parts.map((p) => p.name)).toContain('RightEye')
    expect(solvedFoot.parts).toHaveLength(8)

    const solvedPup = solveAssembly(cozyPup)
    expect(solvedPup.parts).toHaveLength(13)
  })

  it('places eyes flush on curved ellipsoid head surfaces and rotates along the surface normal', () => {
    const solved = solveAssembly(cozyPup)
    const head = solved.parts.find((p) => p.name === 'Head')!
    const leftEye = solved.parts.find((p) => p.name === 'LeftEye')!
    const rightEye = solved.parts.find((p) => p.name === 'RightEye')!

    const dz = leftEye.position[2] - head.position[2]
    expect(dz).toBeGreaterThan(0.11)
    expect(dz).toBeLessThan(head.size[2] / 2)

    const dx = leftEye.position[0] - head.position[0]
    const dy = leftEye.position[1] - head.position[1]
    const normDist = Math.hypot(dx / (head.size[0] / 2), dy / (head.size[1] / 2), dz / (head.size[2] / 2))
    expect(normDist).toBeGreaterThan(0.95)
    expect(normDist).toBeLessThan(1.06)

    expect(leftEye.rotation[0]).toBeLessThan(0)
    expect(leftEye.rotation[1]).toBeGreaterThan(0)
    expect(leftEye.position[0]).toBeCloseTo(-rightEye.position[0], 4)
    expect(leftEye.position[1]).toBeCloseTo(rightEye.position[1], 4)
    expect(leftEye.position[2]).toBeCloseTo(rightEye.position[2], 4)
    expect(leftEye.rotation[0]).toBeCloseTo(rightEye.rotation[0], 4)
    expect(leftEye.rotation[1]).toBeCloseTo(-rightEye.rotation[1], 4)
    expect(leftEye.rotation[2]).toBeCloseTo(-rightEye.rotation[2], 4)
  })

  it('swaps size axes and Euler rotations for z and x oriented primitives', () => {
    const spec: AssemblySpec = {
      name: 'Axes',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'ZCap', primitive: 'capsule', axis: 'z', size: [0.3, 0.2, 0.6], paletteIndex: 0 },
        { name: 'XCyl', primitive: 'cylinder', axis: 'x', size: [0.5, 0.2, 0.2], paletteIndex: 0, taper: 0.4, attach: { parent: 'ZCap', side: 'center' } },
        { name: 'ZRing', primitive: 'torus', axis: 'z', size: [0.4, 0.4, 0.1], paletteIndex: 0, tube: 0.2, attach: { parent: 'ZCap', side: 'center' } },
        { name: 'XRing', primitive: 'torus', axis: 'x', size: [0.1, 0.4, 0.4], paletteIndex: 0, tube: 0.2, attach: { parent: 'ZCap', side: 'center' } },
        { name: 'ZLathe', primitive: 'lathe', axis: 'z', size: [0.3, 0.2, 0.5], profile: [[0.5, 0], [0.2, 1]], paletteIndex: 0, attach: { parent: 'ZCap', side: 'center' } },
      ],
    }

    const solved = solveAssembly(spec)
    const [zCap, xCyl, zRing, xRing, zLathe] = solved.parts
    expect(zCap.size).toEqual([0.3, 0.6, 0.2])
    expect(zCap.rotation).toEqual([90, 0, 0])
    expect(xCyl.size).toEqual([0.2, 0.5, 0.2])
    expect(xCyl.rotation).toEqual([0, 0, -90])
    expect(zRing.size).toEqual([0.4, 0.1, 0.4])
    expect(zRing.rotation).toEqual([90, 0, 0])
    expect(xRing.size).toEqual([0.4, 0.1, 0.4])
    expect(xRing.rotation).toEqual([0, 0, 90])
    expect(zLathe.size).toEqual([0.3, 0.5, 0.2])
    expect(zLathe.rotation).toEqual([90, 0, 0])
  })

  it('expands mirror chains across X = 0 including mirrored tube paths and x-axis parts', () => {
    const spec: AssemblySpec = {
      name: 'Mirrored Chain',
      assetType: 'character',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Torso', primitive: 'box', size: [0.4, 0.5, 0.3], paletteIndex: 0 },
        {
          name: 'Arm',
          primitive: 'capsule',
          axis: 'x',
          size: [0.3, 0.1, 0.1],
          paletteIndex: 0,
          mirror: true,
          tilt: [10, 15, -20],
          attach: { parent: 'Torso', side: 'left', at: [0.2, 0.5], embed: 0.2 },
        },
        {
          name: 'Fin',
          primitive: 'tube',
          size: [0.1, 0.2, 0.2],
          path: [[0, 0, 0], [0.5, 0.5, 0]],
          radius: 0.15,
          taper: 0.5,
          paletteIndex: 0,
          mirror: true,
          attach: { parent: 'Arm', side: 'left', at: [0, 0], embed: 0.2 },
        },
      ],
    }

    const solved = solveAssembly(spec)
    const leftArm = solved.parts.find((p) => p.name === 'LeftArm')!
    const rightArm = solved.parts.find((p) => p.name === 'RightArm')!
    const leftFin = solved.parts.find((p) => p.name === 'LeftFin')!
    const rightFin = solved.parts.find((p) => p.name === 'RightFin')!

    expect(leftArm.position[0]).toBeCloseTo(-rightArm.position[0], 4)
    expect(leftArm.position[1]).toBeCloseTo(rightArm.position[1], 4)
    expect(leftArm.position[2]).toBeCloseTo(rightArm.position[2], 4)

    const qL = new Quaternion().setFromEuler(new Euler(...leftArm.rotation.map(MathUtils.degToRad) as [number, number, number], 'XYZ'))
    const qR = new Quaternion().setFromEuler(new Euler(...rightArm.rotation.map(MathUtils.degToRad) as [number, number, number], 'XYZ'))
    const axisL = new Vector3(0, 1, 0).applyQuaternion(qL)
    const axisR = new Vector3(0, 1, 0).applyQuaternion(qR)
    expect(axisL.x).toBeCloseTo(-axisR.x, 4)
    expect(axisL.y).toBeCloseTo(axisR.y, 4)
    expect(axisL.z).toBeCloseTo(axisR.z, 4)

    expect(leftFin.position[0]).toBeGreaterThan(leftArm.position[0])
    expect(rightFin.position[0]).toBeLessThan(rightArm.position[0])
    expect(leftFin.position[0]).toBeCloseTo(-rightFin.position[0], 4)
    expect(leftFin.position[1]).toBeCloseTo(rightFin.position[1], 4)
    expect(leftFin.position[2]).toBeCloseTo(rightFin.position[2], 4)
    if (leftFin.primitive === 'tube' && rightFin.primitive === 'tube') {
      expect(rightFin.path[1][0]).toBe(-leftFin.path[1][0])
    }
  })

  it('supports box, tapered cylinder, lathe, torus, tube, and center attachments with clamping', () => {
    const spec: AssemblySpec = {
      name: 'Prop Mix',
      assetType: 'prop',
      palette: ['#aaaaaa', '#bbbbbb'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Base', primitive: 'cylinder', axis: 'y', size: [0.6, 0.4, 0.6], paletteIndex: 0, taper: 0.5 },
        { name: 'TopCap', primitive: 'box', size: [0.2, 0.1, 0.2], paletteIndex: 1, attach: { parent: 'Base', side: 'top', at: [2, -2], embed: 0 } },
        { name: 'SideKnob', primitive: 'sphere', size: [0.1, 0.1, 0.1], paletteIndex: 1, attach: { parent: 'Base', side: 'front', at: [0, 0], embed: 0 } },
        { name: 'Vase', primitive: 'lathe', axis: 'y', size: [0.4, 0.4, 0.4], profile: [[0.5, 0], [0.25, 1]], paletteIndex: 0, attach: { parent: 'TopCap', side: 'top', embed: 0.5 } },
        { name: 'VaseTag', primitive: 'box', size: [0.1, 0.1, 0.04], paletteIndex: 1, attach: { parent: 'Vase', side: 'front', at: [0, 0], embed: -1 } },
        { name: 'Ring', primitive: 'torus', axis: 'y', size: [0.5, 0.1, 0.5], tube: 0.2, paletteIndex: 0, attach: { parent: 'Base', side: 'center' } },
        { name: 'Gem', primitive: 'sphere', size: [0.1, 0.1, 0.1], paletteIndex: 1, attach: { parent: 'Ring', side: 'front', at: [0, 0], embed: 0.5 } },
        { name: 'Core', primitive: 'sphere', size: [0.1, 0.1, 0.1], paletteIndex: 1, attach: { parent: 'Ring', side: 'center' } },
        { name: 'Stem', primitive: 'tube', size: [0.2, 0.4, 0.2], path: [[0, 0, 0], [0, 1, 0]], paletteIndex: 0, attach: { parent: 'Base', side: 'center' } },
        { name: 'Leaf', primitive: 'box', size: [0.1, 0.04, 0.1], paletteIndex: 1, attach: { parent: 'Stem', side: 'left', at: [0, 0], embed: 0 } },
      ],
    }

    const solved = solveAssembly(spec)
    const sideKnob = solved.parts.find((p) => p.name === 'SideKnob')!
    const cylNormal = new Vector3(0, 0.25 / 0.2, 1 / 0.3).normalize()
    expect(sideKnob.position[1]).toBeCloseTo(0.05 * cylNormal.y, 3)
    expect(sideKnob.position[2]).toBeCloseTo(0.3 * 0.75 + 0.05 * cylNormal.z, 3)

    const vase = solved.parts.find((p) => p.name === 'Vase')!
    const vaseTag = solved.parts.find((p) => p.name === 'VaseTag')!
    const latheNormal = new Vector3(0, 0.25 / 0.2, 1 / 0.2).normalize()
    const boxHalfThick = Math.abs(latheNormal.y) * 0.05 + Math.abs(latheNormal.z) * 0.02
    expect(vaseTag.position[2]).toBeCloseTo(vase.position[2] + 0.2 * 0.75 + boxHalfThick * latheNormal.z, 3)

    const gem = solved.parts.find((p) => p.name === 'Gem')!
    expect(gem.position[2]).toBeCloseTo(0.25, 4)

    const core = solved.parts.find((p) => p.name === 'Core')!
    expect(core.position).toEqual([0, 0, 0])

    const leaf = solved.parts.find((p) => p.name === 'Leaf')!
    expect(leaf.position[0]).toBeCloseTo(0.15, 4)
  })

  it('rejects unknown parents, duplicate names, mirrored-parent mismatches, cycles, and part cap overflows', () => {
    const base: AssemblySpec = {
      name: 'Invalid',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [{ name: 'A', primitive: 'box', size: [1, 1, 1], paletteIndex: 0 }],
    }

    expect(() =>
      solveAssembly({
        ...base,
        parts: [
          ...base.parts,
          { name: 'B', primitive: 'box', size: [0.5, 0.5, 0.5], paletteIndex: 0, attach: { parent: 'Missing', side: 'top' } },
        ],
      }),
    ).toThrow(/unknown parent/i)

    expect(() =>
      solveAssembly({
        ...base,
        parts: [
          ...base.parts,
          { name: 'A', primitive: 'box', size: [0.5, 0.5, 0.5], paletteIndex: 0 },
        ],
      }),
    ).toThrow(/Duplicate part name/i)

    expect(() =>
      solveAssembly({
        ...base,
        parts: [
          { name: 'Wing', primitive: 'box', size: [0.4, 0.2, 0.2], paletteIndex: 0, mirror: true },
          { name: 'Tip', primitive: 'box', size: [0.1, 0.1, 0.1], paletteIndex: 0, attach: { parent: 'Wing', side: 'top' } },
        ],
      }),
    ).toThrow(/without mirror: true/i)

    expect(() =>
      solveAssembly({
        ...base,
        parts: [{ name: 'A', primitive: 'box', size: [1, 1, 1], paletteIndex: 0, attach: { parent: 'A', side: 'top' } }],
      }),
    ).toThrow(/Circular/i)

    expect(() =>
      solveAssembly({
        ...base,
        parts: [
          { name: 'A', primitive: 'box', size: [1, 1, 1], paletteIndex: 0, attach: { parent: 'B', side: 'top' } },
          { name: 'B', primitive: 'box', size: [1, 1, 1], paletteIndex: 0, attach: { parent: 'A', side: 'top' } },
        ],
      }),
    ).toThrow(/Circular/i)

    expect(() =>
      solveAssembly({
        ...base,
        parts: [
          ...base.parts,
          { name: 'Loose', primitive: 'box', size: [0.5, 0.5, 0.5], paletteIndex: 0 },
        ],
      }),
    ).toThrow(/Only one root part may omit attach/i)

    const overPropParts = Array.from({ length: 17 }, (_, i) => ({
      name: `P${i}`,
      primitive: 'box' as const,
      size: [0.2, 0.2, 0.2] as [number, number, number],
      paletteIndex: 0,
      mirror: true,
      ...(i > 0 ? { attach: { parent: 'P0', side: 'top' as const } } : {}),
    }))
    expect(() => solveAssembly({ ...base, assetType: 'prop', parts: overPropParts })).toThrow(/exceeds limit \(32\)/)

    const overCharParts = Array.from({ length: 33 }, (_, i) => ({
      name: `P${i}`,
      primitive: 'box' as const,
      size: [0.2, 0.2, 0.2] as [number, number, number],
      paletteIndex: 0,
      mirror: true,
      ...(i > 0 ? { attach: { parent: 'P0', side: 'top' as const } } : {}),
    }))
    expect(() => solveAssembly({ ...base, assetType: 'character', parts: overCharParts })).toThrow(/exceeds limit \(64\)/)
  })
})
