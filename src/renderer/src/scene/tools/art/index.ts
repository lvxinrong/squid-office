// 全部美术资源的汇总。

import type { SheetDef, SpriteDef } from "../registry";
import { CAT_SHEETS, CAT_SPRITES } from "./cat";
import { FLOOR_SPRITES } from "./floor";
import { FX_SPRITES } from "./fx";
import { FURNITURE_SPRITES } from "./furniture";
import { PEOPLE_SHEETS, PEOPLE_SPRITES } from "./people";
import { PLANT_SPRITES } from "./plants";
import { WALL_ITEM_SPRITES } from "./wallitems";
import { WALL_SPRITES } from "./walls";

export const SPRITES: readonly SpriteDef[] = [
  ...FLOOR_SPRITES,
  ...WALL_SPRITES,
  ...WALL_ITEM_SPRITES,
  ...FURNITURE_SPRITES,
  ...PLANT_SPRITES,
  ...PEOPLE_SPRITES,
  ...CAT_SPRITES,
  ...FX_SPRITES
];

export const SHEETS: readonly SheetDef[] = [...PEOPLE_SHEETS, ...CAT_SHEETS];
