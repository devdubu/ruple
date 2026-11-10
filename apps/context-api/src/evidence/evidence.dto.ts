import { BadRequestException } from '@nestjs/common';
import { vehicleMetrics, type IngestRequest } from '@ruple/context-server';
import { plainToInstance, Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsString, IsUUID, Length, Matches, Min, Validate, ValidateIf, ValidateNested,
  ValidatorConstraint, validateSync, type ValidationArguments, type ValidatorConstraintInterface,
} from 'class-validator';

// Shape checks for the car collector. Draft contract: contracts/drafts/context-evidence-ingest
// The body depends on `kind`, so the class is chosen here rather than by the global pipe.

const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|\+00:00)$/;
const IfPresent = () => ValidateIf((_object, value) => value !== undefined);
const outcomes = ['received', 'unsupported', 'fetch_failed'] as const;
export const dataOrigins = ['emulator_live', 'vehicle_live'] as const;

@ValidatorConstraint({ name: 'matchesOutcome' })
class MatchesOutcome implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const received = (args.object as { outcome?: string }).outcome === 'received';
    return args.property === 'items' ? received === (value !== undefined) : received === (value === undefined);
  }
}

/** Checked when the outcome calls for the field or the field was sent, so both a missing and an extra one fail. */
const IfRelevant = (field: 'items' | 'errorDetail') => ValidateIf((object: { outcome?: string; items?: unknown; errorDetail?: unknown }) =>
  (field === 'items' ? object.outcome === 'received' : object.outcome !== 'received') || object[field] !== undefined);

class Common {
  @IsUUID() eventId!: string;
  @IsIn(dataOrigins) dataOrigin!: string;
  @Matches(UTC) deviceReceivedAt!: string;
}

class PlaceItemDto {
  @IsString() name!: string;
  @IsString() address!: string;
  @IsNumber() latitude!: number;
  @IsNumber() longitude!: number;
  @IsString() poiId!: string;
  @ValidateIf((_object, value) => value !== null) @IsString() poiSubId!: string | null;
  @IsString() poiProvider!: string;
}
class BookmarkItemDto extends PlaceItemDto {
  @IsIn(['HOME', 'OFFICE', 'EV_CHARGING_STATION', 'DEFAULT']) category!: string;
}

class PlaceList extends Common {
  @IsBoolean() firstSinceAppStart!: boolean;
  @IsIn(outcomes) outcome!: string;
  @IfRelevant('errorDetail') @Validate(MatchesOutcome) @Length(1, 1000) errorDetail?: string;
}
class BookmarkListDto extends PlaceList {
  @IsIn(['bookmark_list']) kind!: string;
  @IfRelevant('items') @Validate(MatchesOutcome) @IsArray() @ValidateNested({ each: true }) @Type(() => BookmarkItemDto) items?: BookmarkItemDto[];
}
class RecentDestinationListDto extends PlaceList {
  @IsIn(['recent_destination_list']) kind!: string;
  @IfRelevant('items') @Validate(MatchesOutcome) @IsArray() @ValidateNested({ each: true }) @Type(() => PlaceItemDto) items?: PlaceItemDto[];
}
class GeofenceTransitionDto extends Common {
  @IsIn(['geofence_transition']) kind!: string;
  @IfPresent() @Matches(UTC) observedAt?: string;
  @IsUUID() geofenceId!: string;
  @Length(1, 100) alertId!: string;
  @IsIn(['ENTER', 'EXIT']) transition!: string;
}
class DestinationIntentDto extends Common {
  @IsIn(['destination_intent']) kind!: string;
  @IsIn(['route_started', 'route_cancelled', 'destination_read']) event!: string;
  @IfPresent() @IsString() destinationName?: string;
  @IfPresent() @IsInt() @Min(0) plannedDurationS?: number;
  @IfPresent() @IsInt() @Min(0) plannedDistanceM?: number;
  @IfPresent() @ValidateNested() @Type(() => PlaceItemDto) destination?: PlaceItemDto;
}
class VehicleStateDto extends Common {
  @IsIn(['vehicle_state']) kind!: string;
  @IsIn(vehicleMetrics) metric!: string;
  @IsIn(outcomes) outcome!: string;
  @IfPresent() @IsNumber() valueNumber?: number;
  @IfPresent() @Length(1, 100) valueText?: string;
  @IfPresent() @Length(1, 20) unit?: string;
  @IfRelevant('errorDetail') @Validate(MatchesOutcome) @Length(1, 1000) errorDetail?: string;
}

const byKind: Record<string, new () => object> = {
  bookmark_list: BookmarkListDto, recent_destination_list: RecentDestinationListDto, geofence_transition: GeofenceTransitionDto,
  destination_intent: DestinationIntentDto, vehicle_state: VehicleStateDto,
};

export function parseEvidence(body: unknown): IngestRequest {
  const kind = typeof body === 'object' && body !== null ? (body as { kind?: unknown }).kind : undefined;
  const Dto = typeof kind === 'string' ? byKind[kind] : undefined;
  if (!Dto) throw new BadRequestException();
  const errors = validateSync(plainToInstance(Dto, body), { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length) throw new BadRequestException();
  return body as IngestRequest;
}

export class GeofencesQuery {
  @IsIn(dataOrigins) dataOrigin!: (typeof dataOrigins)[number];
}
