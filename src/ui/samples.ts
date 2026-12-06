import crate from '../spec/samples/crate.json'
import knight from '../spec/samples/knight.json'
import lamp from '../spec/samples/lamp.json'
import mug from '../spec/samples/mug.json'
import puppy from '../spec/samples/puppy.json'
import robot from '../spec/samples/robot.json'
import rock from '../spec/samples/rock.json'
import tree from '../spec/samples/tree.json'
import { assetSpecSchema, type AssetSpec } from '../spec/schema'

export type SampleKey = 'crate' | 'mug' | 'tree' | 'lamp' | 'rock' | 'knight' | 'robot' | 'puppy'

export const samples: Record<SampleKey, AssetSpec> = {
  crate: assetSpecSchema.parse(crate),
  mug: assetSpecSchema.parse(mug),
  tree: assetSpecSchema.parse(tree),
  lamp: assetSpecSchema.parse(lamp),
  rock: assetSpecSchema.parse(rock),
  knight: assetSpecSchema.parse(knight),
  robot: assetSpecSchema.parse(robot),
  puppy: assetSpecSchema.parse(puppy),
}
