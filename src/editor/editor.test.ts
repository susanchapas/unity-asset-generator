import { describe, expect, it } from 'vitest'
import bear from '../spec/samples/bear.json'
import crate from '../spec/samples/crate.json'
import knight from '../spec/samples/knight.json'
import mushroom from '../spec/samples/mushroom.json'
import puppy from '../spec/samples/puppy.json'
import robot from '../spec/samples/robot.json'
import tree from '../spec/samples/tree.json'
import { assetSpecSchema, type AssetSpec } from '../spec/schema'
import { getAppendageGroups, inferAppendage } from './appendages'
import {
  applyPaletteStyleToSpec,
  assignPartsAppendage,
  clearPartOverrides,
  getSelectionBoundsCenter,
  rangeSelectIndices,
  rotatePartsAroundPivot,
  scalePartsAroundPivot,
  setPartsColor,
  toggleIndices,
  translateParts,
  updatePartsOverrides,
  updateSinglePartShape,
  updateSinglePartTransform,
} from './specEdits'

const parse = (raw: unknown) => assetSpecSchema.parse(raw)

describe('appendages', () => {
  it('groups biped character limbs, torso, and head cleanly', () => {
    const robotSpec = parse(robot)
    const knightSpec = parse(knight)
    const bearSpec = parse(bear)

    const robotMap = Object.fromEntries(robotSpec.parts.map((p) => [p.name, inferAppendage(p, robotSpec)]))
    expect(robotMap.LeftFoot).toBe('LeftLeg')
    expect(robotMap.LeftLowerLeg).toBe('LeftLeg')
    expect(robotMap.RightUpperArm).toBeUndefined()
    expect(robotMap.LeftShoulder).toBe('LeftArm')
    expect(robotMap.LeftArm).toBe('LeftArm')
    expect(robotMap.LeftHand).toBe('LeftArm')
    expect(robotMap.RightHand).toBe('RightArm')
    expect(robotMap.ChestCore).toBe('Torso')
    expect(robotMap.AntennaTip).toBe('Head')

    const knightMap = Object.fromEntries(knightSpec.parts.map((p) => [p.name, inferAppendage(p, knightSpec)]))
    expect(knightMap.Cape).toBe('Torso')
    expect(knightMap.Belt).toBe('Torso')
    expect(knightMap.Plume).toBe('Head')
    expect(knightMap.Visor).toBe('Head')
    expect(knightMap.LeftLowerArm).toBe('LeftArm')

    const bearMap = Object.fromEntries(bearSpec.parts.map((p) => [p.name, inferAppendage(p, bearSpec)]))
    expect(bearMap.Scarf).toBe('Torso')
    expect(bearMap.ScarfTail).toBe('Torso')
    expect(bearMap.Tail).toBe('Tail')
    expect(bearMap.LeftInnerEar).toBe('Head')
  })

  it('groups quadruped limbs and multi-part tails cleanly', () => {
    const puppySpec = parse(puppy)
    const groups = getAppendageGroups(puppySpec)
    const byName = Object.fromEntries(groups.map((g) => [g.name, g.partIndices.map((i) => puppySpec.parts[i].name)]))

    expect(byName.FrontLeftLeg).toEqual(['FrontLeftPaw', 'FrontLeftLeg'])
    expect(byName.FrontRightLeg).toEqual(['FrontRightPaw', 'FrontRightLeg'])
    expect(byName.BackLeftLeg).toEqual(['BackLeftPaw', 'BackLeftLeg'])
    expect(byName.BackRightLeg).toEqual(['BackRightPaw', 'BackRightLeg'])
    expect(byName.Tail).toEqual(['TailBase', 'TailTip'])
    expect(byName.Torso).toContain('Collar')
    expect(byName.Head).toContain('Muzzle')
  })

  it('groups prop sub-parts by face, parent prefix, and directional suffixes', () => {
    const mushSpec = parse(mushroom)
    const treeSpec = parse(tree)
    const crateSpec = parse(crate)

    const mushGroups = Object.fromEntries(
      getAppendageGroups(mushSpec).map((g) => [g.name, g.partIndices.map((i) => mushSpec.parts[i].name)]),
    )
    expect(mushGroups.Stem).toEqual(['Stem', 'StemCollar'])
    expect(mushGroups.Spot).toEqual(['SpotTop', 'SpotFront', 'SpotBack', 'SpotLeft', 'SpotRight'])
    expect(mushGroups.Face).toEqual(['LeftEye', 'RightEye', 'LeftEyeHighlight', 'RightEyeHighlight', 'LeftCheek', 'RightCheek'])

    const treeGroups = Object.fromEntries(
      getAppendageGroups(treeSpec).map((g) => [g.name, g.partIndices.map((i) => treeSpec.parts[i].name)]),
    )
    expect(treeGroups.Foliage).toEqual(['FoliageLow', 'FoliageMid', 'FoliageTop'])

    const crateGroups = Object.fromEntries(
      getAppendageGroups(crateSpec).map((g) => [g.name, g.partIndices.map((i) => crateSpec.parts[i].name)]),
    )
    expect(crateGroups.Band).toEqual(['BandBottom', 'BandTop'])
  })

  it('respects explicit appendage assignment', () => {
    const crateSpec = parse(crate)
    const updated = assignPartsAppendage(crateSpec, [0, 1], 'Frame')
    expect(inferAppendage(updated.parts[0], updated)).toBe('Frame')
    expect(inferAppendage(updated.parts[1], updated)).toBe('Frame')
    expect(inferAppendage(updated.parts[2], updated)).toBe('Band')
  })
})

describe('color & palette editing', () => {
  it('recolors selected pieces without affecting unselected pieces', () => {
    const crateSpec = parse(crate)
    const beforeUnselectedColor = crateSpec.palette[crateSpec.parts[0].paletteIndex]
    // Parts 1 & 2 share paletteIndex 1; recoloring only part 1 must not recolor part 2
    const res = setPartsColor(crateSpec, [1], '#11aabb')
    expect(res.warning).toBeUndefined()
    expect(res.spec.palette[res.spec.parts[1].paletteIndex]).toBe('#11aabb')
    expect(res.spec.palette[res.spec.parts[2].paletteIndex]).toBe('#6e4526')
    expect(res.spec.palette[res.spec.parts[0].paletteIndex]).toBe(beforeUnselectedColor)
  })

  it('reuses existing matching swatches and updates unshared slots in-place', () => {
    const crateSpec = parse(crate)
    const res = setPartsColor(crateSpec, [0], '#123456')
    expect(res.spec.palette.length).toBe(crateSpec.palette.length)
    expect(res.spec.palette[0]).toBe('#123456')

    const reuse = setPartsColor(res.spec, [1], '#123456')
    expect(reuse.spec.parts[1].paletteIndex).toBe(0)
    expect(reuse.spec.palette.length).toBe(crateSpec.palette.length)
  })

  it('recycles unused slots at the 16-color limit and warns when all 16 slots are locked by unselected parts', () => {
    const fullPalette = Array.from({ length: 16 }, (_, i) => `#${i.toString(16).repeat(6).slice(0, 6)}`)
    const spec: AssetSpec = {
      name: 'Sixteen',
      assetType: 'prop',
      palette: fullPalette,
      pivot: 'bottom-center',
      parts: Array.from({ length: 16 }, (_, i) => ({
        name: `P${i}`,
        primitive: 'box' as const,
        size: [0.2, 0.2, 0.2],
        position: [i * 0.2, 0, 0],
        rotation: [0, 0, 0],
        paletteIndex: i,
      })),
    }

    // Recoloring 2 parts at once frees one slot after updating, or updates shared if single; here part 0 is unshared so updates slot 0
    const singleEdit = setPartsColor(spec, [0], '#abcdef')
    expect(singleEdit.warning).toBeUndefined()
    expect(singleEdit.spec.palette[0]).toBe('#abcdef')

    // If all 16 slots are used by unselected parts (impossible if there are only 16 parts unless 17+ parts!)
    const seventeenParts: AssetSpec = {
      ...spec,
      parts: [
        ...spec.parts,
        { name: 'P16', primitive: 'box', size: [0.2, 0.2, 0.2], position: [0, 1, 0], rotation: [0, 0, 0], paletteIndex: 0 },
      ],
    }
    // Selecting only part 16 leaves slots 0..15 all used by parts 0..15
    const blocked = setPartsColor(seventeenParts, [16], '#ff00aa')
    expect(blocked.warning).toContain('16 colors max')
    expect(blocked.spec).toEqual(seventeenParts)
  })

  it('applies palette style to selected pieces only or the whole asset', () => {
    const crateSpec = parse(crate)
    const baseColors = crateSpec.parts.map((p) => crateSpec.palette[p.paletteIndex])

    const pieceOnly = applyPaletteStyleToSpec(crateSpec, baseColors, 'cool', [0])
    expect(pieceOnly.spec.palette[pieceOnly.spec.parts[0].paletteIndex]).not.toBe(baseColors[0])
    expect(pieceOnly.spec.palette[pieceOnly.spec.parts[1].paletteIndex]).toBe(baseColors[1])

    const wholeWarm = applyPaletteStyleToSpec(crateSpec, baseColors, 'warm', null)
    const restored = applyPaletteStyleToSpec(wholeWarm.spec, baseColors, 'auto', null)
    restored.spec.parts.forEach((p, i) => {
      expect(restored.spec.palette[p.paletteIndex]).toBe(baseColors[i])
    })
  })
})

describe('transforms & selection helpers', () => {
  it('updates single-part transform and clamps to schema bounds', () => {
    const crateSpec = parse(crate)
    const edited = updateSinglePartTransform(crateSpec, 0, {
      position: [15, -2, 0.12345],
      rotation: [0, 45, 0],
      size: [0.001, 2, 12],
    })
    expect(edited.parts[0].position).toEqual([10, -2, 0.123])
    expect(edited.parts[0].rotation).toEqual([0, 45, 0])
    expect(edited.parts[0].size).toEqual([0.01, 2, 10])
  })

  it('translates, rotates, and scales multi-selected groups around centroid', () => {
    const spec: AssetSpec = {
      name: 'TwoBoxes',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Left', primitive: 'box', size: [1, 1, 1], position: [-1, 1, 0], rotation: [0, 0, 0], paletteIndex: 0 },
        { name: 'Right', primitive: 'box', size: [1, 1, 1], position: [1, 1, 0], rotation: [0, 90, 0], paletteIndex: 0 },
      ],
    }

    const center = getSelectionBoundsCenter(spec, [0, 1])
    expect(center).toEqual([0, 1, 0])

    const moved = translateParts(spec, [0, 1], [0.5, 1, -0.5])
    expect(moved.parts[0].position).toEqual([-0.5, 2, -0.5])
    expect(moved.parts[1].position).toEqual([1.5, 2, -0.5])

    // Rotate 90 degrees around Y about [0, 1, 0]: [-1, 1, 0] -> [0, 1, 1], [1, 1, 0] -> [0, 1, -1]
    const rotated = rotatePartsAroundPivot(spec, [0, 1], [0, 90, 0], center)
    expect(rotated.parts[0].position[0]).toBeCloseTo(0)
    expect(rotated.parts[0].position[2]).toBeCloseTo(1)
    expect(rotated.parts[1].position[0]).toBeCloseTo(0)
    expect(rotated.parts[1].position[2]).toBeCloseTo(-1)
    expect(rotated.parts[0].rotation[1]).toBeCloseTo(90)

    // Non-uniform scale [2, 1, 1] around [0, 1, 0]: Right is rotated 90 deg around Y so local X maps to world Z!
    const scaled = scalePartsAroundPivot(spec, [0, 1], [2, 1, 1], center)
    expect(scaled.parts[0].position).toEqual([-2, 1, 0])
    expect(scaled.parts[1].position).toEqual([2, 1, 0])
    expect(scaled.parts[0].size).toEqual([2, 1, 1])
    // For Right (rotated 90° Y), local X is along world Z (scaled by 1), local Z is along world X (scaled by 2)
    expect(scaled.parts[1].size[0]).toBeCloseTo(1)
    expect(scaled.parts[1].size[2]).toBeCloseTo(2)
  })

  it('handles per-part overrides, shape switching, and selection helpers', () => {
    const crateSpec = parse(crate)
    const overridden = updatePartsOverrides(crateSpec, [0, 2], { detail: 0.9, roundness: 0.2, seed: 42 })
    expect(overridden.parts[0].detail).toBe(0.9)
    expect(overridden.parts[1].detail).toBeUndefined()
    expect(overridden.parts[2].seed).toBe(42)

    const clearedOne = updatePartsOverrides(overridden, null, { detail: undefined })
    expect(clearedOne.parts[0].detail).toBeUndefined()
    expect(clearedOne.parts[0].roundness).toBe(0.2)

    const clearedAll = clearPartOverrides(overridden, [0])
    expect(clearedAll.parts[0].roundness).toBeUndefined()
    expect(clearedAll.parts[2].roundness).toBe(0.2)

    const switched = updateSinglePartShape(crateSpec, 0, { primitive: 'cylinder', taper: 0.5 })
    expect(switched.parts[0].primitive).toBe('cylinder')
    if (switched.parts[0].primitive === 'cylinder') expect(switched.parts[0].taper).toBe(0.5)

    expect(toggleIndices([0, 2], [2, 3])).toEqual([0, 2, 3])
    expect(toggleIndices([0, 2, 3], [2, 3])).toEqual([0])
    expect(rangeSelectIndices([3, 1, 4, 0, 2], 1, 0)).toEqual([0, 1, 4])
  })
})
