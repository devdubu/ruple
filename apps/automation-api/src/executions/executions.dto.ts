import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { COMMAND_REF_PATTERN } from '../routines/routines.dto';

// 실행 건 명령의 본문. 연기·취소·다시 시도·지금 출발 모두 중복 방지 키만 받습니다.
// 계약 초안: contracts/drafts/automation-executions

/** interaction(M5·M6)이 보내는 보고. 차량 보고 또는 전달 결과. 소유자는 본문의 subjectRef(🚧 서버 사이 신원 결정 전까지 개발 신원에서만). */
export class ExecutionReportDto {
  @ApiProperty({ pattern: COMMAND_REF_PATTERN.source, description: '보고 ID(차량 보고 ID 또는 전달 ID). 같은 값은 한 번만 반영' })
  @IsString() @Matches(COMMAND_REF_PATTERN) reportRef!: string;

  @ApiProperty({ description: '실행 건의 사용자' })
  @IsString() @MaxLength(200) subjectRef!: string;

  @ApiProperty({ enum: ['vehicle_report', 'delivery_receipt'] })
  @IsIn(['vehicle_report', 'delivery_receipt']) kind!: 'vehicle_report' | 'delivery_receipt';

  @ApiProperty({ enum: ['accepted', 'in_progress', 'succeeded', 'failed', 'cancelled', 'delivered', 'undelivered'] })
  @IsIn(['accepted', 'in_progress', 'succeeded', 'failed', 'cancelled', 'delivered', 'undelivered']) status!: string;

  @ApiPropertyOptional({ description: '보고 시각(UTC). 없으면 받은 시각' })
  @IsOptional() @IsString() reportedAt?: string;

  @ApiPropertyOptional({ maxLength: 500, description: '실패 이유·전달 못 한 이유' })
  @IsOptional() @IsString() @MaxLength(500) detail?: string;
}

export class ExecutionCommandDto {
  @ApiProperty({ pattern: COMMAND_REF_PATTERN.source, description: '명령 중복 방지 키. 클라이언트가 만듭니다.' })
  @IsString() @Matches(COMMAND_REF_PATTERN) commandRef!: string;
}
