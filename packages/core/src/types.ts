export type Coordinate = {
  lat: number;
  lon: number;
};

export type UnitSystem = 'imperial' | 'metric';

export type WeatherKind =
  | 'clear'
  | 'partly-cloudy'
  | 'overcast'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'snow'
  | 'storm';

export type SunDirection = 'Ahead' | 'Behind' | 'Driver side' | 'Passenger side';

export type WindRelation =
  | 'Headwind'
  | 'Tailwind'
  | 'Driver-side crosswind'
  | 'Passenger-side crosswind';

export type GeocodeResult = {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  admin1?: string;
  country?: string;
  timezone?: string;
};

export type RoutePoint = Coordinate & {
  label: string;
  distanceMiles: number;
  eta: Date;
  durationMinutes: number;
  bearing: number;
};

export type RawHourlySeries = {
  elevationMeters: number;
  timeUtcMs: number[];
  temperatureF: number[];
  apparentTemperatureF: number[];
  precipitationProbability: number[];
  precipitationInches: number[];
  snowfallInches: number[];
  cloudCover: number[];
  isDay: number[];
  shortwaveRadiation: number[];
  windSpeedMph: number[];
  windGustsMph: number[];
  windDirectionDeg: number[];
  visibilityMeters: number[];
  weatherCode: number[];
};

export type WeatherPoint = RoutePoint & {
  temperature: number;
  apparentTemperature: number;
  precipitationProbability: number;
  precipitation: number;
  snowfall: number;
  cloudCover: number;
  isDay: boolean;
  shortwaveRadiation: number;
  sunExposure: number;
  sunAzimuth: number;
  sunElevation: number;
  sunDirection: SunDirection;
  sunRelativeAngle: number;
  glareRisk: number;
  windSpeed: number;
  windGusts: number;
  windDirection: number;
  windRelativeAngle: number;
  windRelation: WindRelation;
  crosswindSpeed: number;
  visibilityMeters: number;
  elevationFeet: number;
  weatherCode: number;
  weatherKind: WeatherKind;
  weatherLabel: string;
  skyColors: [string, string];
  freezingRisk: boolean;
  segmentHigh: number;
  segmentLow: number;
};

export type DepartureOption = {
  offsetHours: number;
  departAt: Date;
  score: number;
  peakPrecip: number;
  peakGlare: number;
  peakWind: number;
  minTemp: number;
  maxTemp: number;
  dominantKind: WeatherKind;
  isRecommended: boolean;
};

export type TripCalloutSeverity = 'good' | 'info' | 'caution' | 'alert';

export type TripCalloutKind =
  | 'summary'
  | 'rain'
  | 'snow'
  | 'glare'
  | 'wind'
  | 'freeze'
  | 'fog'
  | 'timing';

export type TripCallout = {
  id: string;
  severity: TripCalloutSeverity;
  kind: TripCalloutKind;
  title: string;
  detail: string;
  pointIndex?: number;
  recommendedOffsetHours?: number;
  recommendedDepartAt?: Date;
};

export type ForecastCoverage = 'full' | 'partial' | 'out-of-range';

export type CachedRouteBase = {
  fromLabel: string;
  toLabel: string;
  fromCoord: Coordinate;
  toCoord: Coordinate;
  originTimeZone?: string;
  totalMiles: number;
  totalMinutes: number;
  geometry: Coordinate[];
  samplePoints: Array<Omit<RoutePoint, 'eta'>>;
  forecasts: RawHourlySeries[];
  fetchedAtMs: number;
};

export type RouteWeather = {
  fromLabel: string;
  toLabel: string;
  fromCoord: Coordinate;
  toCoord: Coordinate;
  departAt: Date;
  totalMiles: number;
  totalMinutes: number;
  geometry: Coordinate[];
  points: WeatherPoint[];
  callouts: TripCallout[];
  departureOptions: DepartureOption[];
  forecastCoverage: ForecastCoverage;
  base: CachedRouteBase;
};

export type SavedTrip = {
  id: string;
  name: string;
  from: string;
  to: string;
  createdAtMs: number;
};

export type MapLayer = 'temp' | 'precip' | 'glare' | 'wind';
