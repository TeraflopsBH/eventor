import type {VenueLayoutDocument} from './venue-layout.js';
import type {VenueCapacityLimit} from './venue-capacity.js';
/** Staff projection only. No provider evidence, public map, reservation or assignment. */
export interface EventPlanProjection {
  schemaVersion: 1;
  document: VenueLayoutDocument | null;
  capacity: { overallCapacity: number; limits: VenueCapacityLimit[] };
}
