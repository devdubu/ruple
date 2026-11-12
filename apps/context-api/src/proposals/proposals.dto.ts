import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { proposalStatuses, routineReactions, type ProposalStatus, type RoutineReactionKind } from '@ruple/context-server';
import { Type } from 'class-transformer';
import {
  ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsUUID, Matches, Max, Min, Validate, ValidateIf, ValidateNested,
  ValidatorConstraint, type ValidatorConstraintInterface,
} from 'class-validator';

// Shape checks only. Which change fits which proposal kind is decided by the context server.
// Draft contracts: contracts/drafts/context-routine-proposal, contracts/drafts/context-proposal-response

const responseKinds = ['approved', 'approved_modified', 'rejected', 'postponed'] as const;

/** Optional means left out; the contracts do not allow null. */
const IfPresent = () => ValidateIf((_object, value) => value !== undefined);

@ValidatorConstraint({ name: 'hasChange' })
class HasChange implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return typeof value === 'object' && value !== null && Object.values(value).some((field) => field !== undefined);
  }
}

export class ListProposalsQuery {
  @ApiPropertyOptional({ enum: proposalStatuses, default: 'proposed' })
  @IfPresent() @IsIn(proposalStatuses) status?: ProposalStatus;

  @ApiPropertyOptional({ enum: ['phone', 'car'], description: '보는 기기. 주면 지금 보여 줄 만한 추천만 고릅니다. 차량은 주행 중이면 비고, 정차 중이면 방금 다녀온 곳의 추천이 먼저 옵니다. 휴대폰은 출근 시각 전후 1시간에 그 출근 추천을 뺍니다.' })
  @IfPresent() @IsIn(['phone', 'car']) surface?: 'phone' | 'car';
}

export class ModificationDto {
  @ApiPropertyOptional({ description: 'Asia/Seoul 현지 시각 HH:MM' })
  @IfPresent() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) departureLocalTime?: string;

  @ApiPropertyOptional({ type: [Number], description: 'ISO 요일(1=월 … 7=일)' })
  @IfPresent() @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true })
  weekdays?: number[];

  @ApiPropertyOptional({ minimum: 14, maximum: 365, description: '장주기 방문 간격(일)' })
  @IfPresent() @IsInt() @Min(14) @Max(365) intervalDays?: number;
}

export class RespondToProposalDto {
  @ApiProperty({ format: 'uuid', description: '중복 방지 키. 응답 한 번마다 새로 만들고 다시 보낼 때는 같은 값을 씁니다.' })
  @IsUUID() commandId!: string;

  @ApiProperty({ minimum: 1, description: '사용자가 본 후보 판' })
  @IsInt() @Min(1) version!: number;

  @ApiProperty({ enum: responseKinds })
  @IsIn(responseKinds) response!: (typeof responseKinds)[number];

  @ApiPropertyOptional({ type: ModificationDto, description: 'approved_modified일 때만 보냅니다.' })
  @IfPresent() @Validate(HasChange) @ValidateNested() @Type(() => ModificationDto) modification?: ModificationDto;
}

export class RecordRoutineReactionDto {
  @ApiProperty({ format: 'uuid', description: '중복 방지 키. 다시 보낼 때는 같은 값을 씁니다.' })
  @IsUUID() eventId!: string;

  @ApiProperty({ format: 'uuid', description: '트랙 B가 돌려준 루틴 ID' })
  @IsUUID() routineId!: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IfPresent() @IsInt() @Min(1) routineVersion?: number;

  @ApiProperty({ enum: routineReactions })
  @IsIn(routineReactions) reaction!: RoutineReactionKind;

  @ApiProperty({ description: 'UTC RFC 3339 시각' })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|\+00:00)$/) occurredAt!: string;
}
