import type { LngLat } from './geo';

export type Mode = 'tram' | 'bus' | 'sbahn' | 'train' | 'ferry' | 'cable' | 'taxi' | 'walk' | 'bike' | 'wait' | 'other';
export type Occupancy = 'low' | 'medium' | 'high';

export interface Place { id: string; name: string; city: string; kind: 'stop' | 'address' | 'poi'; pos: LngLat; lines?: string }

export interface Departure {
  tripId: string; line: string; mode: Mode; direction: string;
  planned: number; real?: number; platform?: string; occupancy?: Occupancy;
  cancelled: boolean; reasons: string[]; changes: string[];
}

export interface StopTime {
  id: string; name: string; pos: LngLat; platform?: string;
  arr: number; dep: number; arrReal?: number; depReal?: number;
  cancelled: boolean; occupancy?: Occupancy;
}

export interface Leg {
  mode: Mode; minutes: number; path: LngLat[]; stops: StopTime[];
  line: string; direction: string; tripId: string; operator: string;
  infos: string[]; changes: string[]; next: number[]; stairs?: boolean; climb?: number; elevation?: number[];
}

export interface Route {
  id: string; legs: Leg[]; start: number; end: number; changes: number;
  price?: number; dayPrice?: number; zones?: string;
}

export interface Trip { stops: StopTime[]; path: LngLat[] }

export interface Disruption {
  id: string; title: string; text: string; lines: { name: string; mode: Mode }[];
  periods: [number, number][]; planned: boolean;
}

export interface TripQuery {
  from: Place; to: Place; time: number; arrive: boolean;
  maxChanges: 'Unlimited' | 'Two' | 'One' | 'None';
  speed: 'VerySlow' | 'Slow' | 'Normal' | 'Fast' | 'VeryFast';
  stepFree: boolean; modes: Mode[];
}

export interface TripResult { routes: Route[]; more(direction: 'earlier' | 'later'): Promise<Route[]> }

/** Ein Verkehrsverbund. Weitere Verbünde implementieren nur diese Schnittstelle. */
export interface Provider {
  name: string; attribution: string;
  search(query: string): Promise<Place[]>;
  near(pos: LngLat): Promise<Place[]>;
  departures(stopId: string, time?: number): Promise<Departure[]>;
  trips(query: TripQuery): Promise<TripResult>;
  /** Kompletter Fahrtverlauf mit Echtzeit, auch vor dem eigenen Einstieg. */
  trip(tripId: string, stopId: string, plannedDeparture: number): Promise<Trip>;
  disruptions(): Promise<Disruption[]>;
}
