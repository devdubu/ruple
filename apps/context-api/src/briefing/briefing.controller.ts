import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import type { BriefingService, BriefingSurface } from '@ruple/context-server';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { answer, principalOf, type Request } from '../proposals/http';

export const BRIEFING = Symbol('BriefingService');

class CommuteBriefingQuery {
  @ApiPropertyOptional({ enum: ['phone', 'car'], description: '차량이면 내비가 회사로 안내 중일 때 내비의 예상 시간을 씁니다. 기본은 phone입니다.' })
  @IsOptional() @IsIn(['phone', 'car']) surface?: BriefingSurface;
}

class PlaceSearchQuery {
  @ApiProperty({ description: '찾을 장소 이름. 내용은 서버에 저장되지 않습니다.' })
  @IsString() @Length(1, 50) keyword!: string;
}

// Draft contracts: contracts/drafts/context-commute-briefing, contracts/drafts/context-place-search
@ApiTags('context-briefing')
@ApiBearerAuth()
@Controller('context')
export class BriefingController {
  constructor(@Inject(BRIEFING) private readonly briefing: BriefingService) {}

  @Get('commute-briefing')
  commute(@Req() request: Request, @Query() query: CommuteBriefingQuery) {
    return answer(this.briefing.commute(principalOf(request), query.surface ?? 'phone'));
  }

  // Needs an identity like every route here, but reads nothing of the user's.
  @Get('place-search')
  placeSearch(@Req() request: Request, @Query() query: PlaceSearchQuery) {
    principalOf(request);
    return answer(this.briefing.searchPlaces(query.keyword));
  }
}
