import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

// 입력 모양만 검사합니다. target·schedule·action의 내용은 automation-server의 도메인 검증이 맡습니다.
// 계약 초안: contracts/drafts/automation-routines

export const COMMAND_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export class CreateRoutineDto {
  @ApiProperty({ pattern: COMMAND_REF_PATTERN.source, description: '명령 중복 방지 키. 클라이언트가 만듭니다.' })
  @IsString() @Matches(COMMAND_REF_PATTERN) commandRef!: string;

  @ApiPropertyOptional({ maxLength: 60, description: '비우면 "{장소명}까지 길안내"' })
  @IsOptional() @IsString() @MaxLength(60) name?: string;

  @ApiProperty({ enum: ['movement', 'state'] })
  @IsIn(['movement', 'state']) kind!: 'movement' | 'state';

  @ApiProperty({ type: 'object', additionalProperties: true, description: '이동형: 장소(poiId·name·address). 상태형: { subject }' })
  @IsObject() target!: Record<string, unknown>;

  @ApiProperty({ type: 'object', additionalProperties: true, description: 'weekly·interval·once·state. 시간은 tz와 함께' })
  @IsObject() schedule!: Record<string, unknown>;

  @ApiProperty({ type: 'object', additionalProperties: true, description: '{ type: navigate } 또는 { type: notify, message? }' })
  @IsObject() action!: Record<string, unknown>;

  @ApiProperty({ enum: ['proposal', 'manual'] })
  @IsIn(['proposal', 'manual']) source!: 'proposal' | 'manual';

  @ApiPropertyOptional({ description: '승인한 제안 ID(트랙 A 소유). source가 proposal이면 필수' })
  @IsOptional() @IsString() @MaxLength(128) proposalRef?: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional() @IsInt() @Min(1) proposalVersion?: number;

  @ApiProperty({ enum: ['phone', 'car'] })
  @IsIn(['phone', 'car']) approvedFrom!: 'phone' | 'car';

  @ApiPropertyOptional({ description: '제안을 고쳐서 승인했는지. 직접 등록은 항상 true' })
  @IsOptional() @IsBoolean() userEdited?: boolean;
}

export class UpdateRoutineDto {
  @ApiProperty({ pattern: COMMAND_REF_PATTERN.source })
  @IsString() @Matches(COMMAND_REF_PATTERN) commandRef!: string;

  @ApiProperty({ minimum: 1, description: '사용자가 보고 있던 버전. 현재 버전과 다르면 409' })
  @IsInt() @Min(1) seenVersion!: number;

  @ApiPropertyOptional({ maxLength: 60 })
  @IsOptional() @IsString() @MaxLength(60) name?: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional() @IsObject() target?: Record<string, unknown>;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional() @IsObject() schedule?: Record<string, unknown>;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional() @IsString() @MaxLength(200) changeNote?: string;
}

export class ToggleRoutineDto {
  @ApiProperty({ pattern: COMMAND_REF_PATTERN.source })
  @IsString() @Matches(COMMAND_REF_PATTERN) commandRef!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt() @Min(1) seenVersion!: number;

  @ApiProperty()
  @IsBoolean() active!: boolean;
}

export class DeleteRoutineDto {
  @ApiProperty({ pattern: COMMAND_REF_PATTERN.source })
  @IsString() @Matches(COMMAND_REF_PATTERN) commandRef!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt() @Min(1) seenVersion!: number;
}

export class SkipNextDto {
  @ApiProperty({ pattern: COMMAND_REF_PATTERN.source })
  @IsString() @Matches(COMMAND_REF_PATTERN) commandRef!: string;
}
