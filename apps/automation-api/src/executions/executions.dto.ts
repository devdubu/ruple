import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import { COMMAND_REF_PATTERN } from '../routines/routines.dto';

// 실행 건 명령의 본문. 연기·취소·다시 시도·지금 출발 모두 중복 방지 키만 받습니다.
// 계약 초안: contracts/drafts/automation-executions

export class ExecutionCommandDto {
  @ApiProperty({ pattern: COMMAND_REF_PATTERN.source, description: '명령 중복 방지 키. 클라이언트가 만듭니다.' })
  @IsString() @Matches(COMMAND_REF_PATTERN) commandRef!: string;
}
