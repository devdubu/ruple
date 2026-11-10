import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import type { PlaceService } from '@ruple/context-server';
import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { answer, principalOf, type Request } from '../proposals/http';

export const PLACES = Symbol('PlaceService');

class SetLearningDto {
  @ApiProperty({ description: 'true면 이 장소로 학습하지 않습니다.' })
  @IsBoolean() excluded!: boolean;
}

class EvidenceContextQuery {
  @ApiProperty({ description: '트랙 A의 장소 ID' })
  @IsUUID() placeId!: string;

  @ApiPropertyOptional({ description: '서비스 호출에서 대상 사용자. 개발 신원에서만 다른 사용자를 지정할 수 있습니다.' })
  @IsOptional() @IsString() @MaxLength(200) userId?: string;
}

// What the user sees and controls about learned places. Draft contract: contracts/drafts/context-learned-places
@ApiTags('context-places')
@ApiBearerAuth()
@Controller('context')
export class PlacesController {
  constructor(@Inject(PLACES) private readonly places: PlaceService) {}

  // Service-to-service identity is still undecided, so only a development identity may ask about another user.
  @Get('evidence-context')
  evidenceContext(@Req() request: Request, @Query() query: EvidenceContextQuery) {
    const principal = principalOf(request);
    if (query.userId && query.userId !== principal.userId && principal.source !== 'development') throw new NotFoundException();
    return answer(this.places.evidenceContext(query.userId ?? principal.userId, query.placeId));
  }

  @Get('place-options')
  placeOptions(@Req() request: Request) {
    return answer(this.places.options(principalOf(request)));
  }

  @Get('places')
  list(@Req() request: Request) {
    return answer(this.places.list(principalOf(request).userId));
  }

  @Post('places/:placeId/learning')
  @HttpCode(200)
  setLearning(@Req() request: Request, @Param('placeId', new ParseUUIDPipe()) placeId: string, @Body() body: SetLearningDto) {
    return answer(this.places.setLearning(principalOf(request).userId, placeId, body.excluded));
  }

  @Post('places/:placeId/forget')
  @HttpCode(200)
  forget(@Req() request: Request, @Param('placeId', new ParseUUIDPipe()) placeId: string) {
    return answer(this.places.forget(principalOf(request).userId, placeId));
  }

  @Post('proposals/:proposalId/release')
  @HttpCode(200)
  release(@Req() request: Request, @Param('proposalId', new ParseUUIDPipe()) proposalId: string) {
    return answer(this.places.release(principalOf(request), proposalId));
  }
}
