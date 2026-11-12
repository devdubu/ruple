import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import type { BriefingService, BriefingSurface, PlaceCheckAnswer } from '@ruple/context-server';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { answer, principalOf, type Request } from '../proposals/http';

export const BRIEFING = Symbol('BriefingService');

class CommuteBriefingQuery {
  @ApiPropertyOptional({ enum: ['phone', 'car'], description: '차량이면 내비가 회사로 안내 중일 때 내비의 예상 시간을 씁니다. 기본은 phone입니다.' })
  @IsOptional() @IsIn(['phone', 'car']) surface?: BriefingSurface;
}

class PlaceChecksQuery {
  @ApiPropertyOptional({ enum: ['phone', 'car'], description: '차량이면 정차(P단) 중일 때만 묻습니다. 기본은 phone입니다.' })
  @IsOptional() @IsIn(['phone', 'car']) surface?: BriefingSurface;
}

class PlaceSearchQuery {
  @ApiProperty({ description: '찾을 장소 이름. 내용은 서버에 저장되지 않습니다.' })
  @IsString() @Length(1, 50) keyword!: string;
}

class PlaceCheckAnswerDto {
  @ApiProperty({ description: '질문을 받은 방문' })
  @IsUUID() visitId!: string;

  @ApiProperty({ description: '이 장소가 정비소인지' })
  @IsBoolean() isMaintenance!: boolean;

  @ApiPropertyOptional({ enum: ['engine_oil', 'tire', 'other', 'unknown'], description: '정비소일 때 무엇을 정비했는지' })
  @IsOptional() @IsIn(['engine_oil', 'tire', 'other', 'unknown']) itemDone?: PlaceCheckAnswer['itemDone'];
}

// Draft contracts: contracts/drafts/context-commute-briefing, context-place-search, context-place-check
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

  @Get('place-checks')
  placeChecks(@Req() request: Request, @Query() query: PlaceChecksQuery) {
    return answer(this.briefing.placeChecks(principalOf(request), query.surface ?? 'phone'));
  }

  @Post('place-checks/:placeId/answer')
  @HttpCode(200)
  answerPlaceCheck(@Req() request: Request, @Param('placeId', new ParseUUIDPipe()) placeId: string, @Body() body: PlaceCheckAnswerDto) {
    return answer(this.briefing.answerPlaceCheck(principalOf(request), placeId, body));
  }
}
