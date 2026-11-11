import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength, Min, ValidateIf } from 'class-validator';

// 입력 모양만 검사합니다. 값 범위·상태 전이는 interaction-server가 검사합니다. 계약 초안: contracts/drafts/interaction-dispatch

export const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** automation outbox 봉투의 공통 머리. */
class OutboxEnvelopeDto {
  @ApiProperty({ description: 'automation outbox 사건 ID. 재전달을 한 번으로 처리하는 키' })
  @IsString() @Matches(UUID_PATTERN) eventId!: string;

  @ApiProperty() @IsString() @MaxLength(64) eventType!: string;
  @ApiProperty({ description: '사건이 쌓인 시각(UTC)' }) @IsString() occurredAt!: string;
  @ApiProperty() @IsString() @Matches(UUID_PATTERN) executionId!: string;
}

export class VehicleActionRequestDto extends OutboxEnvelopeDto {
  @ApiProperty() @IsString() @Matches(UUID_PATTERN) routineId!: string;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) routineVersion!: number;
  @ApiProperty() @IsString() @MaxLength(200) subjectRef!: string;
  @ApiProperty({ description: '길안내를 받을 차량' }) @IsString() @MaxLength(200) vehicleRef!: string;
  @ApiProperty({ enum: ['test', 'real'] }) @IsIn(['test', 'real']) dataMode!: 'test' | 'real';
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) attempt!: number;
  @ApiProperty() @IsString() dueAt!: string;
  @ApiProperty() @IsString() expiresAt!: string;
  @ApiProperty({ type: 'object', additionalProperties: true }) @IsObject() target!: Record<string, unknown>;
  @ApiProperty({ maxLength: 60 }) @IsString() @MaxLength(60) routineName!: string;
  @ApiProperty({ description: '차량 작업 ID. M4가 만듭니다' }) @IsString() @Matches(UUID_PATTERN) vehicleActionRef!: string;
  @ApiProperty({ type: 'object', additionalProperties: true, description: '{ type: navigate, target }' }) @IsObject() action!: Record<string, unknown>;
}

export class PresentationRequestDto extends OutboxEnvelopeDto {
  @ApiProperty() @IsString() @Matches(UUID_PATTERN) routineId!: string;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) routineVersion!: number;
  @ApiProperty() @IsString() @MaxLength(200) subjectRef!: string;
  @ApiPropertyOptional({ nullable: true }) @ValidateIf((o: PresentationRequestDto) => o.vehicleRef !== null) @IsString() @MaxLength(200) vehicleRef!: string | null;
  @ApiProperty({ enum: ['test', 'real'] }) @IsIn(['test', 'real']) dataMode!: 'test' | 'real';
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) attempt!: number;
  @ApiProperty() @IsString() dueAt!: string;
  @ApiPropertyOptional({ nullable: true }) @ValidateIf((o: PresentationRequestDto) => o.expiresAt !== null) @IsString() expiresAt!: string | null;
  @ApiProperty({ type: 'object', additionalProperties: true }) @IsObject() target!: Record<string, unknown>;
  @ApiProperty({ maxLength: 60 }) @IsString() @MaxLength(60) routineName!: string;
  @ApiProperty({ description: '표시 요청 ID. M4가 만듭니다' }) @IsString() @Matches(UUID_PATTERN) presentationRef!: string;
  @ApiProperty({ enum: ['reminder'] }) @IsIn(['reminder']) kind!: 'reminder';
  @ApiPropertyOptional({ nullable: true, maxLength: 200 }) @ValidateIf((o: PresentationRequestDto) => o.message !== null) @IsString() @MaxLength(200) message!: string | null;
  @ApiProperty({ enum: ['phone', 'car', 'any'] }) @IsIn(['phone', 'car', 'any']) targetPolicy!: 'phone' | 'car' | 'any';
}

export class CancelRequestDto extends OutboxEnvelopeDto {
  @ApiProperty() @IsString() @MaxLength(64) reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(REF_PATTERN) commandRef?: string;
  @ApiPropertyOptional({ nullable: true }) @ValidateIf((o: CancelRequestDto) => o.vehicleActionRef !== null && o.vehicleActionRef !== undefined) @IsString() @Matches(UUID_PATTERN) vehicleActionRef?: string | null;
}

/** 차량 화면(차량 앱 대역)의 보고. */
export class VehicleReportDto {
  @ApiProperty({ description: '보고 ID(UUID). 화면이 만들고 같은 값은 한 번만 반영' })
  @IsString() @Matches(UUID_PATTERN) reportRef!: string;

  @ApiProperty({ enum: ['accepted', 'in_progress', 'succeeded', 'failed', 'cancelled'] })
  @IsIn(['accepted', 'in_progress', 'succeeded', 'failed', 'cancelled']) status!: 'accepted' | 'in_progress' | 'succeeded' | 'failed' | 'cancelled';

  @ApiPropertyOptional({ enum: ['route_started', 'route_guiding', 'route_cancelled', 'destination_arrived'] })
  @IsOptional() @IsIn(['route_started', 'route_guiding', 'route_cancelled', 'destination_arrived']) sdkEvent?: string;

  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) errorDetail?: string;
  @ApiPropertyOptional({ description: '차량 쪽 시각(UTC). 없으면 받은 시각' }) @IsOptional() @IsString() reportedAt?: string;
}
