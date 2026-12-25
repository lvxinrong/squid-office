import type { EmployeeId, EmployeeSnapshot } from "../../../shared/world";
import { EMPLOYEE_IDS } from "../../../shared/world";
import { advanceCat } from "./cat";
import { isoToTile } from "./coordinates";
import { REST_FACING, WORKSTATIONS } from "./layout";
import { walkFacingAt, walkPositionAt, type EmployeeMotion } from "./motion";
import { employeeSnapshotsEqual, nextWorldSnapshot, type WorldState } from "./state";

/**
 * Advance continuous movement and the cat to `now` without consuming any
 * session event. This is the tick entry point used by the simulation loop.
 *
 * One call builds at most one next snapshot and bumps revision at most once,
 * even when several employees and the cat changed together. If nothing
 * visibly changed the previous snapshot and revision are reused.
 */
export function advanceWorldState(state: WorldState, now: number): WorldState {
  const at = Math.max(now, state.now);
  const current = state.snapshot;
  const employeeUpdates = new Map<EmployeeId, EmployeeSnapshot>();
  const motionUpdates = new Map<EmployeeId, EmployeeMotion | null>();

  for (const id of EMPLOYEE_IDS) {
    const motion = state.motions[id];
    if (motion === null) continue;
    const employee = current.employees[id];
    let nextEmployee: EmployeeSnapshot;
    let nextMotion: EmployeeMotion | null = motion;

    if (at >= motion.walk.arrivalAt) {
      nextMotion = null;
      const destination = motion.walk.destination;
      const position = { x: destination.x, y: destination.y, z: 0 };
      const reached = {
        ...employee,
        position,
        tile: { x: destination.x, y: destination.y },
        target: null
      };

      if (motion.purpose === "workstation") {
        nextEmployee =
          employee.sessionState === "working"
            ? { ...reached, activity: "working", facing: WORKSTATIONS[id].facing }
            : reached;
      } else {
        nextEmployee =
          employee.sessionState === "finished"
            ? { ...reached, activity: "resting", facing: REST_FACING }
            : reached;
      }
    } else {
      const position = walkPositionAt(motion.walk, at);
      const destination = motion.walk.destination;
      nextEmployee = {
        ...employee,
        position,
        tile: isoToTile(position),
        target: { x: destination.x, y: destination.y },
        facing: walkFacingAt(motion.walk, at) ?? employee.facing,
        activity: "walking"
      };
    }

    if (!employeeSnapshotsEqual(employee, nextEmployee)) {
      employeeUpdates.set(id, nextEmployee);
    }
    if (nextMotion !== motion) {
      motionUpdates.set(id, nextMotion);
    }
  }

  let employees: Readonly<Record<EmployeeId, EmployeeSnapshot>> = current.employees;
  if (employeeUpdates.size > 0) {
    const record: Record<EmployeeId, EmployeeSnapshot> = { ...current.employees };
    for (const [id, snapshot] of employeeUpdates) record[id] = snapshot;
    employees = record;
  }

  let motions = state.motions;
  if (motionUpdates.size > 0) {
    const record: Record<EmployeeId, EmployeeMotion | null> = { ...state.motions };
    for (const [id, motion] of motionUpdates) record[id] = motion;
    motions = record;
  }

  let catSnapshot = current.cat;
  let catRuntime = state.catRuntime;
  if (state.catEnabled) {
    const cat = advanceCat(current.cat, state.catRuntime, at, employees);
    catSnapshot = cat.snapshot;
    catRuntime = cat.runtime;
  }

  const snapshotChanged = employees !== current.employees || catSnapshot !== current.cat;
  const nextSnapshot = snapshotChanged
    ? nextWorldSnapshot(current, at, { employees, cat: catSnapshot })
    : current;

  if (
    at === state.now &&
    !snapshotChanged &&
    motions === state.motions &&
    catRuntime === state.catRuntime
  ) {
    return state;
  }

  return {
    ...state,
    now: at,
    snapshot: nextSnapshot,
    motions,
    catRuntime
  };
}
